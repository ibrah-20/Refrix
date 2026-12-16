const db = require('../db');
const {
  userRepository, transactionRepository, cryptoPaymentRepository,
  fraudFlagRepository, notificationRepository,
} = require('../repositories');
const { processCommissions } = require('./commission');
const { parseUsdt } = require('../utils/money');
const { validateBscAddress, isSameBscAddress } = require('../utils/bscAddress');
const { BSC_CHAIN_ID, BSC_NETWORK, BSC_USDT_DECIMALS, DEFAULT_BSC_USDT_CONTRACT } = require('./bscVerification');
const logger = require('../utils/logger');

const TERMINAL = new Set(['completed', 'expired', 'failed', 'refunded', 'underpaid', 'overpaid', 'suspicious']);

/**
 * Pure verification of an observed BSC (BEP20) transfer against a payment session.
 * Every check must pass before a registration may be activated.
 * @returns {{status: string, reason: string|null}}
 */
function evaluateTransfer(session, transfer, { contract, confirmationsRequired, simulated, now = new Date() }) {
  if (!simulated) {
    if (!contract) return { status: 'failed', reason: 'BSC_USDT_CONTRACT_ADDRESS is not configured' };
    if (!isSameBscAddress(transfer.tokenContract, contract)) {
      return { status: 'suspicious', reason: `Wrong token contract: ${transfer.tokenContract}` };
    }
    if (String(transfer.network || BSC_NETWORK).toUpperCase() !== BSC_NETWORK) {
      return { status: 'suspicious', reason: `Wrong network: ${transfer.network}` };
    }
    if (transfer.chainId !== undefined && transfer.chainId !== null && Number(transfer.chainId) !== BSC_CHAIN_ID) {
      return { status: 'suspicious', reason: `Wrong chainId: ${transfer.chainId}` };
    }
    if (!isSameBscAddress(transfer.toAddress, session.deposit_address)) {
      return { status: 'suspicious', reason: 'Payment sent to a different address than the session deposit address' };
    }
  }
  let paid;
  let expected;
  try {
    paid = parseUsdt(transfer.amount);
    expected = parseUsdt(String(session.expected_amount));
  } catch (e) {
    return { status: 'suspicious', reason: 'Unparseable amount' };
  }
  const when = transfer.timestamp ? new Date(transfer.timestamp) : now;
  if (when > new Date(session.expires_at)) return { status: 'expired', reason: 'Payment observed after session expiry' };
  if (paid < expected) return { status: 'underpaid', reason: `Received ${transfer.amount}, expected ${session.expected_amount}` };
  if (paid > expected) return { status: 'overpaid', reason: `Received ${transfer.amount}, expected ${session.expected_amount}` };
  if ((transfer.confirmations || 0) < confirmationsRequired) return { status: 'confirming', reason: null };
  return { status: 'completed', reason: null };
}

/**
 * Atomically record an observed transfer and, only if fully verified, activate the user and pay commissions.
 * Idempotent: tx_hash is unique, session row is locked, and users.is_paid is re-checked under lock.
 * @param {{sessionId:string, transfer:object, simulated?:boolean}} p
 */
async function settleTransfer({ sessionId, transfer, simulated = false }) {
  const confirmationsRequired = parseInt(process.env.BSC_CONFIRMATION_REQUIREMENT || '15', 10);
  const contract = process.env.BSC_USDT_CONTRACT_ADDRESS || DEFAULT_BSC_USDT_CONTRACT;
  if (contract && !validateBscAddress(contract).valid) {
    throw new Error('BSC_USDT_CONTRACT_ADDRESS is not a valid BNB Smart Chain address');
  }

  return db.withTransaction(async (client) => {
    const session = await cryptoPaymentRepository.findByIdForUpdate(sessionId, client);
    if (!session) return { outcome: 'session_not_found' };
    if (session.status === 'completed') return { outcome: 'already_completed', session };

    let row = await cryptoPaymentRepository.createTransfer(
      {
        sessionId: session.id,
        txHash: String(transfer.txHash || '').toLowerCase(),
        fromAddress: transfer.fromAddress,
        toAddress: transfer.toAddress,
        tokenContract: transfer.tokenContract,
        amount: transfer.amount,
        confirmations: transfer.confirmations || 0,
        blockNumber: transfer.blockNumber,
        rawPayload: simulated ? { simulated: true } : transfer.raw,
        matchedAt: new Date(),
        network: BSC_NETWORK,
        chainId: BSC_CHAIN_ID,
        rawAmountWei: transfer.rawAmountWei || null,
        tokenDecimals: BSC_USDT_DECIMALS,
      },
      client
    );

    if (!row) {
      const existing = await cryptoPaymentRepository.findTransferByTxHash(transfer.txHash, client);
      if (!existing || existing.session_id !== session.id) {
        await fraudFlagRepository.create(
          {
            userId: session.user_id,
            type: 'other',
            riskStatus: 'review',
            description: `Replay: tx_hash ${transfer.txHash} already used by another session`,
            relatedTransactionId: session.transaction_id,
          },
          client
        );
        return { outcome: 'duplicate_other_session' };
      }
      if (TERMINAL.has(session.status)) return { outcome: 'duplicate', session };
      row = await cryptoPaymentRepository.updateTransferConfirmations(existing.id, transfer.confirmations || 0, client);
      transfer = { ...transfer, confirmations: row.confirmations };
    }

    const verdict = evaluateTransfer(session, transfer, { contract, confirmationsRequired, simulated });

    if (verdict.status === 'confirming') {
      await cryptoPaymentRepository.updateStatus(session.id, 'confirming', transfer.amount, client);
      return { outcome: 'confirming' };
    }

    if (verdict.status !== 'completed') {
      await cryptoPaymentRepository.updateStatus(session.id, verdict.status, transfer.amount, client);
      if (session.transaction_id) {
        await transactionRepository.updateStatus(
          session.transaction_id,
          'suspicious',
          {
            isSuspicious: true,
            suspiciousReason: `${verdict.status}: ${verdict.reason}`,
            rawCallbackData: { txHash: transfer.txHash, simulated },
          },
          client
        );
      }
      await fraudFlagRepository.create(
        {
          userId: session.user_id,
          type: 'other',
          riskStatus: 'review',
          description: `Crypto payment ${verdict.status}: ${verdict.reason}`,
          relatedTransactionId: session.transaction_id,
          metadata: { txHash: transfer.txHash, reference: session.reference },
        },
        client
      );
      logger.warn(`Crypto payment ${session.reference} => ${verdict.status}: ${verdict.reason}`);
      return { outcome: verdict.status };
    }

    // ---- Fully verified: activate + commissions, atomically ----
    const lockedUser = await userRepository.findByIdForUpdate(session.user_id, client);
    await cryptoPaymentRepository.updateStatus(session.id, 'completed', transfer.amount, client);
    if (session.transaction_id) {
      await transactionRepository.updateStatus(
        session.transaction_id,
        'completed',
        {
          txHash: transfer.txHash,
          rawCallbackData: { txHash: transfer.txHash, simulated },
        },
        client
      );
    }
    if (lockedUser && !lockedUser.is_paid) {
      await client.query("UPDATE users SET is_paid = true, account_status = 'active', activated_at = COALESCE(activated_at, NOW()), updated_at = NOW() WHERE id = $1", [lockedUser.id]);
      await notificationRepository.create(
        {
          userId: lockedUser.id,
          type: 'payment_success',
          channel: 'in_app',
          title: 'Payment Received',
          message: simulated
            ? 'Your SIMULATED demo registration payment was confirmed.'
            : `Your registration payment of ${session.expected_amount} USDT (BEP20) has been verified.`,
        },
        client
      );
      await processCommissions(lockedUser.id, client);
    }
    return { outcome: 'completed', simulated };
  });
}

module.exports = { evaluateTransfer, settleTransfer };
