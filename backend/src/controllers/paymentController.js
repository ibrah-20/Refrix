const crypto = require('crypto');
const db = require('../db');
const { transactionRepository, cryptoPaymentRepository, systemSettingsRepository } = require('../repositories');
const usdtTrc20 = require('../services/usdtTrc20');
const { settleTransfer } = require('../services/paymentSettlement');
const { getRegistrationFeeUsdt, SettingNotConfiguredError } = require('../services/pricing');
const { getKesRate, describe } = require('../services/exchangeRate');
const { validateTronAddress } = require('../utils/tronAddress');
const { parseUsdt, formatUsdt } = require('../utils/money');
const logger = require('../utils/logger');

const mode = () => process.env.PAYMENTS_MODE || 'demo';

function sessionView(session, fx) {
  const simulated = !!session.simulated;
  return {
    reference: session.reference,
    status: session.status,
    network: session.network,
    token: 'USDT',
    tokenContract: session.token_contract || null,
    depositAddress: session.deposit_address,
    amount: describe(session.expected_amount, fx), // { usdt: '4.00', kesApprox }
    expectedAmount: formatUsdt(session.expected_amount),
    receivedAmount: session.received_amount ? formatUsdt(session.received_amount) : null,
    expiresAt: session.expires_at,
    simulated,
    notice: simulated ? 'SIMULATED demo payment. This address is fake. Do not send real funds.' : null,
    fx: fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, approximate: true } : null,
  };
}

function handleKnownErrors(res, error) {
  if (error instanceof SettingNotConfiguredError) {
    return res.status(503).json({ success: false, code: error.code, message: error.message });
  }
  if (error instanceof usdtTrc20.ProviderNotConfiguredError) {
    return res.status(503).json({ success: false, code: error.code, message: 'Crypto payments are not available yet: provider not configured.' });
  }
  if (/not implemented/i.test(error.message || '')) {
    return res.status(503).json({ success: false, code: 'PROVIDER_NOT_IMPLEMENTED', message: 'Crypto payment provider integration is not implemented yet.' });
  }
  return null;
}

// POST /api/payments/crypto/initiate
exports.initiateCryptoPayment = async (req, res) => {
  try {
    const user = req.user;
    if (user.isPaid) return res.status(400).json({ success: false, message: 'Payment already completed.' });

    const fx = await getKesRate();

    // Idempotent: reuse an open session instead of creating several deposit addresses.
    const open = await cryptoPaymentRepository.findOpenSessionByUser(user.id);
    if (open) return res.json({ success: true, session: sessionView(open, fx) });

    const settings = await systemSettingsRepository.getSettings();
    const amount = await getRegistrationFeeUsdt(); // exactly system_settings.usdt_entry_amount (4.00)
    const expiryMinutes = parseInt(settings.crypto_payment_expiry_minutes || 30, 10);
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
    const reference = `RFX-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

    const contract = process.env.USDT_TRON_CONTRACT_ADDRESS || null;
    if (mode() !== 'demo' && (!contract || !validateTronAddress(contract).valid)) {
      return res.status(503).json({ success: false, code: 'PROVIDER_NOT_CONFIGURED', message: 'USDT_TRON_CONTRACT_ADDRESS is not configured.' });
    }

    const providerSession = await usdtTrc20.createPaymentSession({ reference, expectedAmount: amount, expiresAt });
    if (!validateTronAddress(providerSession.depositAddress).valid) throw new Error('Provider returned an invalid deposit address');

    const session = await db.withTransaction(async (client) => {
      const tx = await transactionRepository.create({
        userId: user.id, type: 'registration', amount, status: 'pending', rail: 'usdt_trc20',
        description: providerSession.simulated ? 'Registration fee (SIMULATED demo payment)' : 'Registration fee (USDT TRC20)',
        ipAddress: req.ip, deviceFingerprint: req.headers['x-device-fingerprint'],
      }, client);
      return cryptoPaymentRepository.createSession({
        userId: user.id, transactionId: tx.id, reference, depositAddress: providerSession.depositAddress,
        expectedAmount: amount, provider: providerSession.provider, expiresAt,
        tokenContract: contract, simulated: !!providerSession.simulated,
        quotedKesPerUsdt: fx ? fx.kesPerUsdt : null, rateSource: fx ? fx.source : null, rateQuotedAt: fx ? fx.fetchedAt : null,
      }, client);
    });

    res.status(201).json({ success: true, session: sessionView(session, fx) });
  } catch (error) {
    if (handleKnownErrors(res, error)) return;
    logger.error('Initiate crypto payment error:', error);
    res.status(500).json({ success: false, message: 'Payment initiation failed.' });
  }
};

// GET /api/payments/crypto/status/:reference
exports.getCryptoPaymentStatus = async (req, res) => {
  try {
    let session = await cryptoPaymentRepository.findByReference(req.params.reference);
    if (!session || session.user_id !== req.user.id) {
      return res.status(404).json({ success: false, message: 'Payment session not found.' });
    }

    if (['pending', 'detected', 'confirming'].includes(session.status)) {
      if (new Date(session.expires_at) < new Date()) {
        session = await cryptoPaymentRepository.updateStatus(session.id, 'expired');
      } else if (session.simulated) {
        const obs = await usdtTrc20.checkPaymentStatus({
          reference: session.reference, createdAt: session.created_at, expectedAmount: String(session.expected_amount),
        });
        if (obs.status === 'completed') {
          await settleTransfer({
            sessionId: session.id, simulated: true,
            transfer: { txHash: obs.txHash, fromAddress: null, toAddress: session.deposit_address, tokenContract: null, amount: obs.receivedAmount, confirmations: obs.confirmations },
          });
          session = await cryptoPaymentRepository.findByReference(session.reference);
        }
      }
      // Non-simulated sessions are advanced only by the verified provider webhook / provider polling (not implemented yet).
    }

    const fx = await getKesRate();
    res.json({ success: true, session: sessionView(session, fx), isPaid: session.status === 'completed' });
  } catch (error) {
    logger.error('Crypto status error:', error);
    res.status(500).json({ success: false, message: 'Status check failed.' });
  }
};

/**
 * POST /api/payments/crypto/webhook  (raw body; mounted before express.json)
 * Expected normalized payload (adapt per provider): { reference, txHash, network, tokenContract,
 * fromAddress, toAddress, amount (decimal string), confirmations, blockNumber, timestamp }.
 */
exports.cryptoWebhook = async (req, res) => {
  try {
    if (mode() === 'demo') {
      return res.status(409).json({ success: false, message: 'Webhook is disabled in demo mode.' });
    }
    const raw = req.body;
    let valid = false;
    try {
      valid = usdtTrc20.verifyWebhookSignature(raw, req.headers['x-webhook-signature']);
    } catch (e) {
      if (e instanceof usdtTrc20.ProviderNotConfiguredError) return res.status(503).json({ success: false, message: 'Webhook not configured.' });
      throw e;
    }
    if (!valid) {
      logger.warn('Crypto webhook: invalid signature');
      return res.status(401).json({ success: false, message: 'Invalid signature.' });
    }

    let p;
    try { p = JSON.parse(raw.toString('utf8')); } catch (_) { return res.status(400).json({ success: false, message: 'Invalid JSON.' }); }
    const amount = typeof p.amount === 'number' ? String(p.amount) : p.amount;
    try { parseUsdt(amount); } catch (_) { return res.status(400).json({ success: false, message: 'Invalid amount.' }); }
    if (!p.reference || !p.txHash || typeof p.txHash !== 'string' || p.txHash.length > 128) {
      return res.status(400).json({ success: false, message: 'reference and txHash are required.' });
    }

    const session = await cryptoPaymentRepository.findByReference(String(p.reference));
    if (!session) return res.status(200).json({ success: true, outcome: 'unknown_reference' }); // ack so provider stops retrying
    if (session.simulated) return res.status(200).json({ success: true, outcome: 'ignored_simulated_session' });

    const result = await settleTransfer({
      sessionId: session.id,
      transfer: {
        txHash: p.txHash, network: p.network, tokenContract: p.tokenContract, fromAddress: p.fromAddress,
        toAddress: p.toAddress, amount, confirmations: parseInt(p.confirmations || 0, 10),
        blockNumber: p.blockNumber || null, timestamp: p.timestamp || null, raw: p,
      },
    });
    res.json({ success: true, outcome: result.outcome });
  } catch (error) {
    logger.error('Crypto webhook error:', error);
    res.status(500).json({ success: false, message: 'Webhook processing failed.' }); // provider retries; tx_hash idempotency protects us
  }
};

// GET /api/payments/my-transactions
exports.getMyTransactions = async (req, res) => {
  try {
    const { limit = 20 } = req.query;
    const [rawTxs, fx] = await Promise.all([
      transactionRepository.findByUser(req.user.id, Math.min(parseInt(limit, 10) || 20, 100)),
      getKesRate(),
    ]);
    const transactions = rawTxs.map((t) => {
      const currency = t.rail === 'usdt_trc20' ? 'USDT' : 'KES';
      return {
        ...t,
        currency,
        displayAmount: describe(String(t.amount), currency === 'USDT' ? fx : null),
      };
    });
    res.json({ success: true, transactions, total: transactions.length });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch transactions.' });
  }
};
