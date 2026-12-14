const db = require('../db');
const {
  userRepository, transactionRepository, cryptoPaymentRepository,
  fraudFlagRepository, notificationRepository,
} = require('../repositories');
const { processCommissions } = require('./commission');
const { parseUsdt } = require('../utils/money');
const { validateTronAddress } = require('../utils/tronAddress');
const emailService = require('./emailService');
const logger = require('../utils/logger');

const TERMINAL = new Set(['completed', 'expired', 'failed', 'refunded', 'underpaid', 'overpaid', 'suspicious']);

function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a === b; // base58 is case-sensitive
}

/**
 * Pure verification of an observed transfer against a payment session.
 * Every check must pass before a registration may be activated.
 * @returns {{status: string, reason: string|null}}
 */
function evaluateTransfer(session, transfer, { contract, confirmationsRequired, simulated, now = new Date() }) {
  if (!simulated) {
    if (!contract) return { status: 'failed', reason: 'USDT_TRON_CONTRACT_ADDRESS is not configured' };
    if (!sameAddress(transfer.tokenContract, contract)) return { status: 'suspicious', reason: `Wrong token contract: ${transfer.tokenContract}` };
    if (String(transfer.network || 'TRC20').toUpperCase() !== 'TRC20') return { status: 'suspicious', reason: `Wrong network: ${transfer.network}` };
    if (!sameAddress(transfer.toAddress, session.deposit_address)) return { status: 'suspicious', reason: 'Payment sent to a different address than the session deposit address' };
  }
  let paid; let expected;
  try { paid = parseUsdt(transfer.amount); expected = parseUsdt(String(session.expected_amount)); } catch (e) {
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
  const confirmationsRequired = parseInt(process.env.CRYPTO_CONFIRMATION_REQUIREMENT || '19', 10);
  const contract = process.env.USDT_TRON_CONTRACT_ADDRESS || null;
  if (contract && !validateTronAddress(contract).valid) throw new Error('USDT_TRON_CONTRACT_ADDRESS is not a valid TRON address');

  const txOutcome = await db.withTransaction(async (client) => {
    const session = await cryptoPaymentRepository.findByIdForUpdate(sessionId, client);
    if (!session) return { outcome: 'session_not_found' };
    if (session.status === 'completed') return { outcome: 'already_completed', session };

    let row = await cryptoPaymentRepository.createTransfer({
      sessionId: session.id, txHash: transfer.txHash, fromAddress: transfer.fromAddress, toAddress: transfer.toAddress,
      tokenContract: transfer.tokenContract, amount: transfer.amount, confirmations: transfer.confirmations || 0,
      blockNumber: transfer.blockNumber, rawPayload: simulated ? { simulated: true } : transfer.raw,
      matchedAt: new Date(),
    }, client);

    if (!row) {
      const existing = await cryptoPaymentRepository.findTransferByTxHash(transfer.txHash, client);
      if (!existing || existing.session_id !== session.id) {
        // Same tx_hash replayed against a different session: never credit, flag for review.
        await fraudFlagRepository.create({
          userId: session.user_id, type: 'other', riskStatus: 'review',
          description: `Replay: tx_hash ${transfer.txHash} already used by another session`, relatedTransactionId: session.transaction_id,
        }, client);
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
        await transactionRepository.updateStatus(session.transaction_id, 'suspicious', {
          isSuspicious: true, suspiciousReason: `${verdict.status}: ${verdict.reason}`,
          rawCallbackData: { txHash: transfer.txHash, simulated },
        }, client);
      }
      await fraudFlagRepository.create({
        userId: session.user_id, type: 'other', riskStatus: 'review',
        description: `Crypto payment ${verdict.status}: ${verdict.reason}`, relatedTransactionId: session.transaction_id,
        metadata: { txHash: transfer.txHash, reference: session.reference },
      }, client);
      logger.warn(`Crypto payment ${session.reference} => ${verdict.status}: ${verdict.reason}`);
      return { outcome: verdict.status };
    }

    // ---- Fully verified: activate + commissions, atomically ----
    const lockedUser = await userRepository.findByIdForUpdate(session.user_id, client);
    await cryptoPaymentRepository.updateStatus(session.id, 'completed', transfer.amount, client);
    if (session.transaction_id) {
      await transactionRepository.updateStatus(session.transaction_id, 'completed', {
        rawCallbackData: { txHash: transfer.txHash, simulated },
      }, client);
    }
    let newlyActivatedUser = null;
    if (lockedUser && !lockedUser.is_paid) {
      await client.query('UPDATE users SET is_paid = true, updated_at = NOW() WHERE id = $1', [lockedUser.id]);
      await notificationRepository.create({
        userId: lockedUser.id, type: 'payment_success', channel: 'in_app', title: 'Payment Received',
        message: simulated
          ? 'Your SIMULATED demo registration payment was confirmed.'
          : `Your registration payment of ${session.expected_amount} USDT (TRC20) has been verified.`,
      }, client);
      await processCommissions(lockedUser.id, client);
      newlyActivatedUser = lockedUser;
    }
    return { outcome: 'completed', simulated, newlyActivatedUser, session, txHash: transfer.txHash };
  });

  if (txOutcome.outcome === 'completed' && !txOutcome.simulated && txOutcome.newlyActivatedUser) {
    const paymentSnapshot = {
      id: txOutcome.session.id,
      amount: txOutcome.session.expected_amount,
      currency: 'USDT',
      tx_hash: txOutcome.txHash,
      reviewed_at: new Date().toISOString(),
    };
    await emailService.sendPaymentVerifiedEmail(txOutcome.newlyActivatedUser, paymentSnapshot);
    await emailService.sendWelcomeEmail(txOutcome.newlyActivatedUser);
  }

  return { outcome: txOutcome.outcome, simulated: txOutcome.simulated, session: txOutcome.session };
}

module.exports = { evaluateTransfer, settleTransfer };
