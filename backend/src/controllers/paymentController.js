const crypto = require('crypto');
const db = require('../db');
const {
  userRepository,
  transactionRepository,
  cryptoPaymentRepository,
  registrationPaymentRepository,
  systemSettingsRepository,
  notificationRepository,
} = require('../repositories');
const {
  BSC_CHAIN_ID,
  BSC_NETWORK,
  BSC_USDT_DECIMALS,
  DEFAULT_BSC_USDT_CONTRACT,
  DEFAULT_BSC_RECEIVING_ADDRESS,
  DEFAULT_BSC_EXPLORER_BASE_URL,
  isValidBscTxHash,
  getExplorerUrl,
  verifyBscUsdtTransfer,
  usdtDecimalToWei,
} = require('../services/bscVerification');
const { validateBscAddress, isSameBscAddress } = require('../utils/bscAddress');
const { settleTransfer } = require('../services/paymentSettlement');
const { getRegistrationFeeUsdt, SettingNotConfiguredError } = require('../services/pricing');
const { getKesRate, describe } = require('../services/exchangeRate');
const { parseUsdt, formatUsdt } = require('../utils/money');
const { uploadEvidence, readEvidence, deleteEvidence } = require('../services/evidenceStorage');
const { walletTransactionRepository } = require('../repositories');
const { processCommissions } = require('../services/commission');
const emailService = require('../services/emailService');
const logger = require('../utils/logger');

const mode = () => process.env.PAYMENTS_MODE || 'manual';

const DEFAULT_INSTRUCTIONS =
  'Ensure the Refrix official receiving wallet receives the exact registration fee NET in USDT (Binance-Peg BSC-USD) on BNB Smart Chain (BEP20). Exchanges such as Binance may deduct their withdrawal fee from the amount entered — add the exchange withdrawal fee shown on your screen so the Receive Amount equals the full registration fee net. After sending, copy your 0x blockchain transaction hash (TXID) and upload your confirmation screenshot.';

function generateReferralCode() {
  return `RFX${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function resolveDepositConfig(settings) {
  const candidates = [
    settings && settings.bsc_deposit_address && settings.bsc_deposit_address.trim(),
    process.env.BSC_USDT_RECEIVING_ADDRESS && process.env.BSC_USDT_RECEIVING_ADDRESS.trim(),
    settings && settings.platform_deposit_address && validateBscAddress(settings.platform_deposit_address.trim()).valid
      ? settings.platform_deposit_address.trim()
      : null,
    DEFAULT_BSC_RECEIVING_ADDRESS,
  ].filter(Boolean);

  const configured = candidates[0] || DEFAULT_BSC_RECEIVING_ADDRESS;
  const depositCheck = validateBscAddress(configured);
  const depositAddressValid = depositCheck.valid;

  const contractCandidates = [
    settings && settings.bsc_usdt_contract && settings.bsc_usdt_contract.trim(),
    process.env.BSC_USDT_CONTRACT_ADDRESS && process.env.BSC_USDT_CONTRACT_ADDRESS.trim(),
    settings && settings.usdt_token_contract && validateBscAddress(settings.usdt_token_contract.trim()).valid
      ? settings.usdt_token_contract.trim()
      : null,
    DEFAULT_BSC_USDT_CONTRACT,
  ].filter(Boolean);

  const rawContract = contractCandidates[0] || DEFAULT_BSC_USDT_CONTRACT;
  const contractCheck = validateBscAddress(rawContract);

  const instructions =
    (settings && settings.payment_instructions && settings.payment_instructions.trim() && !/tron|trc20/i.test(settings.payment_instructions))
      ? settings.payment_instructions.trim()
      : DEFAULT_INSTRUCTIONS;

  return {
    network: BSC_NETWORK,
    networkName: 'BNB Smart Chain (BEP20)',
    chainId: BSC_CHAIN_ID,
    tokenSymbol: 'USDT',
    tokenDisplayNote: 'USDT (Binance-Peg BSC-USD)',
    tokenDecimals: BSC_USDT_DECIMALS,
    depositAddress: depositAddressValid ? depositCheck.normalized : null,
    depositAddressConfigured: depositAddressValid,
    tokenContract: contractCheck.valid ? contractCheck.normalized : DEFAULT_BSC_USDT_CONTRACT,
    instructions,
    explorerBaseUrl: process.env.BSC_EXPLORER_BASE_URL || DEFAULT_BSC_EXPLORER_BASE_URL,
  };
}

function registrationPaymentView(p, fx) {
  if (!p) return null;
  return {
    id: p.id,
    userId: p.user_id,
    transactionId: p.transaction_id,
    amount: describe(String(p.amount), fx),
    rawAmount: formatUsdt(String(p.amount)),
    currency: p.currency,
    network: p.network || BSC_NETWORK,
    chainId: p.chain_id || (p.network === 'TRC20' ? null : BSC_CHAIN_ID),
    tokenDecimals: p.token_decimals || (p.network === 'TRC20' ? 6 : BSC_USDT_DECIMALS),
    depositAddress: p.deposit_address,
    tokenContract: p.token_contract,
    txHash: p.tx_hash,
    explorerUrl: getExplorerUrl(p.tx_hash, p.network),
    onchainVerificationData: p.onchain_verification_data || null,
    evidenceUrl: `/payments/registration/${p.id}/evidence`,
    evidenceMimeType: p.evidence_mime_type,
    evidenceSizeBytes: p.evidence_size_bytes,
    status: p.status,
    verificationMethod: p.verification_method,
    adminNote: p.admin_note || null,
    rejectionReason: p.rejection_reason || null,
    reviewedAt: p.reviewed_at || null,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

function sessionView(session, fx) {
  const simulated = !!session.simulated;
  return {
    reference: session.reference,
    status: session.status,
    network: session.network,
    token: 'USDT',
    tokenContract: session.token_contract || null,
    depositAddress: session.deposit_address,
    amount: describe(session.expected_amount, fx),
    expectedAmount: formatUsdt(session.expected_amount),
    receivedAmount: session.received_amount ? formatUsdt(session.received_amount) : null,
    expiresAt: session.expires_at,
    simulated,
    notice: simulated ? 'SIMULATED demo session (auto-activation disabled).' : null,
    fx: fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, approximate: true } : null,
  };
}

function handleKnownErrors(res, error) {
  if (error instanceof SettingNotConfiguredError) {
    return res.status(503).json({ success: false, code: error.code, message: error.message });
  }
  if (/not implemented/i.test(error.message || '')) {
    return res.status(503).json({ success: false, code: 'PROVIDER_NOT_IMPLEMENTED', message: 'Crypto payment provider integration is not implemented yet.' });
  }
  return null;
}

// GET /api/payments/registration-info
exports.getRegistrationPaymentInfo = async (req, res) => {
  try {
    const [settings, fx, history] = await Promise.all([
      systemSettingsRepository.getSettings(),
      getKesRate(),
      registrationPaymentRepository.findByUser(req.user.id, 20),
    ]);

    const fee = await getRegistrationFeeUsdt();
    const dep = resolveDepositConfig(settings);
    const paymentHistory = history.map((p) => registrationPaymentView(p, fx));

    res.json({
      success: true,
      registrationFee: describe(fee, fx),
      currency: 'USDT',
      network: dep.network,
      networkName: dep.networkName,
      chainId: dep.chainId,
      tokenSymbol: dep.tokenSymbol,
      tokenDisplayNote: dep.tokenDisplayNote,
      tokenDecimals: dep.tokenDecimals,
      depositAddress: dep.depositAddress,
      depositAddressConfigured: dep.depositAddressConfigured,
      tokenContract: dep.tokenContract,
      explorerBaseUrl: dep.explorerBaseUrl,
      instructions: dep.instructions,
      accountStatus: req.user.accountStatus,
      isPaid: !!req.user.isPaid,
      isAdmin: req.user.role === 'admin',
      latestPayment: paymentHistory[0] || null,
      paymentHistory,
      fx: fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, demo: fx.demo, approximate: true } : null,
    });
  } catch (error) {
    if (handleKnownErrors(res, error)) return;
    logger.error('Get registration payment info error:', error);
    res.status(500).json({ success: false, message: 'Failed to load registration payment information.' });
  }
};

// POST /api/payments/registration/submit
exports.submitRegistrationPayment = async (req, res) => {
  let uploaded = null;
  try {
    const user = req.user;
    if (user.role === 'admin') {
      return res.status(400).json({ success: false, message: 'Administrators do not require registration payment.' });
    }
    if (user.isPaid && user.accountStatus === 'active') {
      return res.status(400).json({ success: false, message: 'Your account is already activated.' });
    }

    const idempotencyKey =
      (req.headers['idempotency-key'] && String(req.headers['idempotency-key']).trim().slice(0, 128)) ||
      (req.body.idempotencyKey && String(req.body.idempotencyKey).trim().slice(0, 128)) ||
      null;

    if (idempotencyKey) {
      const existingByKey = await registrationPaymentRepository.findByIdempotencyKey(user.id, idempotencyKey);
      if (existingByKey) {
        const fx = await getKesRate();
        return res.status(200).json({
          success: true,
          idempotentReplay: true,
          message: 'Registration payment already submitted and awaiting admin verification.',
          payment: registrationPaymentView(existingByKey, fx),
        });
      }
    }

    const txCheck = isValidBscTxHash(req.body.txHash);
    if (!txCheck.valid) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TXID',
        message: 'Enter a valid 66-character BNB Smart Chain (BEP20) transaction hash starting with 0x.',
      });
    }
    const normalizedTxHash = txCheck.normalized;

    const file = req.uploadedFile;
    if (!file) {
      return res.status(400).json({
        success: false,
        code: 'SCREENSHOT_REQUIRED',
        message: 'Please upload a payment confirmation screenshot (PNG, JPEG, or WebP, max 5 MB).',
      });
    }

    const settings = await systemSettingsRepository.getSettings();
    const dep = resolveDepositConfig(settings);
    if (!dep.depositAddressConfigured) {
      return res.status(503).json({
        success: false,
        code: 'DEPOSIT_ADDRESS_NOT_CONFIGURED',
        message: 'Platform deposit wallet address is not configured yet. Please contact support.',
      });
    }

    const feeUsdt = await getRegistrationFeeUsdt();
    const requiredConfirmations = parseInt(settings.bsc_confirmation_requirement || process.env.BSC_CONFIRMATION_REQUIREMENT || 15, 10);

    // Optional automated BNB Smart Chain verification (rejects definitive mismatches / failed TXs immediately;
    // falls back safely to manual admin review if RPC is unavailable or tx is still confirming).
    let onchainReport = null;
    if (process.env.BSC_AUTO_VERIFY_ENABLED !== 'false') {
      onchainReport = await verifyBscUsdtTransfer(normalizedTxHash, {
        expectedContract: dep.tokenContract,
        expectedRecipient: dep.depositAddress,
        expectedAmount: feeUsdt,
        requiredConfirmations,
        expectedDecimals: BSC_USDT_DECIMALS,
      });

      const hardRejectCodes = new Set([
        'WRONG_TOKEN_CONTRACT',
        'WRONG_RECIPIENT',
        'AMOUNT_MISMATCH',
        'WRONG_NETWORK',
        'INVALID_TOKEN_DECIMALS',
        'TX_FAILED',
        'NO_TRANSFER_EVENT',
      ]);
      if (onchainReport.automatedAvailable && !onchainReport.verifiedAll && hardRejectCodes.has(onchainReport.failureCode)) {
        return res.status(400).json({
          success: false,
          code: onchainReport.failureCode,
          message: onchainReport.message,
          report: onchainReport,
        });
      }
    }

    const autoActivate =
      process.env.BSC_AUTO_ACTIVATE_ON_VERIFIED === 'true' &&
      onchainReport &&
      onchainReport.automatedAvailable &&
      onchainReport.verifiedAll === true;

    // Fast pre-checks before storing evidence bytes
    const [pendingExisting, dupReg, dupTransfer, dupCompletedTx, priorSubmissions] = await Promise.all([
      registrationPaymentRepository.findPendingByUser(user.id),
      registrationPaymentRepository.findByTxHash(normalizedTxHash),
      cryptoPaymentRepository.findTransferByTxHash(normalizedTxHash),
      transactionRepository.findCompletedByTxHash(normalizedTxHash),
      registrationPaymentRepository.findByUser(user.id, 5).catch(() => []),
    ]);
    const isResubmission = Array.isArray(priorSubmissions)
      && priorSubmissions.some((p) => ['rejected', 'resubmission_requested'].includes(p.status));

    if (pendingExisting) {
      return res.status(409).json({
        success: false,
        code: 'PAYMENT_ALREADY_PENDING',
        message: 'You already have a registration payment pending admin verification.',
      });
    }
    if (dupReg || dupTransfer || dupCompletedTx) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_TXID',
        message: 'This transaction ID (TXID) has already been submitted.',
      });
    }

    const paymentId = crypto.randomUUID();
    uploaded = await uploadEvidence({
      userId: user.id,
      paymentId,
      buffer: file.buffer,
      mimeType: file.mimeType,
      ext: file.ext,
    });

    const createdPayment = await db.withTransaction(async (client) => {
      const lockedUser = await userRepository.findByIdForUpdate(user.id, client);
      if (!lockedUser) {
        throw Object.assign(new Error('USER_NOT_FOUND'), { status: 404, code: 'USER_NOT_FOUND', userMessage: 'User not found.' });
      }
      if (lockedUser.is_paid && lockedUser.account_status === 'active') {
        throw Object.assign(new Error('ALREADY_ACTIVE'), { status: 400, code: 'ALREADY_ACTIVE', userMessage: 'Your account is already activated.' });
      }

      if (idempotencyKey) {
        const replay = await registrationPaymentRepository.findByIdempotencyKey(user.id, idempotencyKey, client);
        if (replay) return { payment: replay, replay: true };
      }

      const pendingInTx = await registrationPaymentRepository.findPendingByUser(user.id, client);
      if (pendingInTx) {
        throw Object.assign(new Error('PAYMENT_ALREADY_PENDING'), {
          status: 409,
          code: 'PAYMENT_ALREADY_PENDING',
          userMessage: 'You already have a registration payment pending admin verification.',
        });
      }

      const [txDupReg, txDupTransfer, txDupCompleted] = await Promise.all([
        registrationPaymentRepository.findByTxHash(normalizedTxHash, client),
        cryptoPaymentRepository.findTransferByTxHash(normalizedTxHash, client),
        transactionRepository.findCompletedByTxHash(normalizedTxHash, client),
      ]);

      if (txDupReg || txDupTransfer || txDupCompleted) {
        throw Object.assign(new Error('DUPLICATE_TXID'), {
          status: 409,
          code: 'DUPLICATE_TXID',
          userMessage: 'This transaction ID (TXID) has already been submitted.',
        });
      }

      const ledgerTx = await transactionRepository.create(
        {
          userId: user.id,
          type: 'registration',
          amount: feeUsdt,
          status: autoActivate ? 'completed' : 'pending',
          rail: 'usdt_bep20',
          network: BSC_NETWORK,
          tokenContract: dep.tokenContract,
          chainId: BSC_CHAIN_ID,
          txHash: normalizedTxHash,
          description: `Registration fee submission (USDT BEP20) - TXID ${normalizedTxHash}`,
          ipAddress: req.ip,
          deviceFingerprint: req.headers['x-device-fingerprint'],
          rawCallbackData: { registrationPaymentId: paymentId, txHash: normalizedTxHash, network: BSC_NETWORK, chainId: BSC_CHAIN_ID },
        },
        client
      );

      if (autoActivate) {
        const transferInsert = await cryptoPaymentRepository.createTransfer(
          {
            sessionId: null,
            txHash: normalizedTxHash,
            network: BSC_NETWORK,
            chainId: BSC_CHAIN_ID,
            fromAddress: onchainReport.observed?.from || null,
            toAddress: dep.depositAddress,
            tokenContract: dep.tokenContract,
            amount: feeUsdt,
            rawAmountWei: usdtDecimalToWei(feeUsdt, BSC_USDT_DECIMALS).toString(),
            tokenDecimals: BSC_USDT_DECIMALS,
            confirmations: onchainReport.confirmations || requiredConfirmations,
            blockNumber: onchainReport.observed?.blockNumber || null,
            rawPayload: { registrationPaymentId: paymentId, verifiedAutomatically: true, onchainReport },
            matchedAt: new Date(),
          },
          client
        );
        if (!transferInsert) {
          throw Object.assign(new Error('DUPLICATE_TXID'), {
            status: 409,
            code: 'DUPLICATE_TXID',
            userMessage: 'This transaction ID (TXID) has already been credited.',
          });
        }
      }

      const payment = await registrationPaymentRepository.create(
        {
          id: paymentId,
          userId: user.id,
          transactionId: ledgerTx.id,
          amount: feeUsdt,
          currency: 'USDT',
          network: BSC_NETWORK,
          chainId: BSC_CHAIN_ID,
          tokenDecimals: BSC_USDT_DECIMALS,
          depositAddress: dep.depositAddress,
          tokenContract: dep.tokenContract,
          txHash: normalizedTxHash,
          evidenceStorageProvider: uploaded.provider,
          evidencePath: uploaded.path,
          evidenceMimeType: file.mimeType,
          evidenceSizeBytes: file.sizeBytes,
          evidenceSha256: file.sha256,
          status: autoActivate ? 'approved' : 'pending_review',
          verificationMethod: autoActivate ? 'automated_bsc' : 'manual',
          verificationChecklist: autoActivate ? { ...onchainReport.checks, notPreviouslyCredited: true } : null,
          onchainVerificationData: onchainReport,
          reviewedAt: autoActivate ? new Date() : null,
          idempotencyKey,
          ipAddress: (req.ip || '').slice(0, 45),
          deviceFingerprint: req.headers['x-device-fingerprint'] || null,
        },
        client
      );

      let activatedUser = null;
      if (autoActivate) {
        activatedUser = await userRepository.activateWithUniqueReferralCode(
          lockedUser.id,
          generateReferralCode,
          client
        );
        await processCommissions(lockedUser.id, client);
        await notificationRepository.create(
          {
            userId: lockedUser.id,
            type: 'payment_success',
            title: 'Account Activated!',
            message: `Your BEP20 registration payment was verified on BNB Smart Chain. Your referral code is ${activatedUser.referral_code}.`,
            metadata: {
              paymentId: payment.id,
              txHash: normalizedTxHash,
              referralCode: activatedUser.referral_code,
              network: BSC_NETWORK,
            },
          },
          client
        );
        return { payment, activatedUser, replay: false, autoActivated: true };
      }

      await notificationRepository.create(
        {
          userId: user.id,
          type: 'payment_submitted',
          title: 'Registration Payment Submitted',
          message: `Your payment of ${formatUsdt(feeUsdt)} USDT (BNB Smart Chain BEP20) has been submitted for verification.`,
          metadata: { paymentId: payment.id, txHash: normalizedTxHash, amount: feeUsdt, network: BSC_NETWORK },
        },
        client
      );

      return { payment, replay: false, autoActivated: false };
    });

    if (createdPayment.replay) {
      await deleteEvidence(uploaded);
    } else if (createdPayment.autoActivated) {
      await emailService.sendPaymentVerifiedEmail(createdPayment.activatedUser || user, createdPayment.payment);
      await emailService.sendWelcomeEmail(createdPayment.activatedUser || user, { accountActivated: true });
    } else {
      await emailService.sendPaymentSubmittedEmail(user, createdPayment.payment, { isResubmission });
    }

    const fx = await getKesRate();
    res.status(createdPayment.replay ? 200 : 201).json({
      success: true,
      autoActivated: createdPayment.autoActivated || undefined,
      message: createdPayment.autoActivated
        ? 'BNB Smart Chain payment verified and your account is now active!'
        : 'Payment evidence submitted successfully. An administrator will verify your BNB Smart Chain (BEP20) transaction shortly.',
      payment: registrationPaymentView(createdPayment.payment, fx),
    });
  } catch (error) {
    if (uploaded) {
      await deleteEvidence(uploaded);
    }
    if (error.code === '23505') {
      const detail = String(error.detail || error.constraint || '');
      const isPending = /one_pending/i.test(detail) || /one_pending/i.test(error.message || '');
      return res.status(409).json({
        success: false,
        code: isPending ? 'PAYMENT_ALREADY_PENDING' : 'DUPLICATE_TXID',
        message: isPending
          ? 'You already have a registration payment pending admin verification.'
          : 'This transaction ID (TXID) has already been submitted.',
      });
    }
    if (error.status && error.userMessage) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.userMessage });
    }
    if (handleKnownErrors(res, error)) return;
    logger.error('Submit registration payment error:', error);
    res.status(500).json({ success: false, message: 'Failed to submit registration payment.' });
  }
};

// GET /api/payments/registration/:paymentId/evidence
exports.getRegistrationPaymentEvidence = async (req, res) => {
  try {
    const payment = await registrationPaymentRepository.findById(req.params.paymentId);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found.' });
    }
    if (req.user.role !== 'admin' && payment.user_id !== req.user.id) {
      return res.status(403).json({ success: false, message: 'You do not have permission to view this payment evidence.' });
    }

    const buf = await readEvidence({
      provider: payment.evidence_storage_provider,
      path: payment.evidence_path,
    });

    res.setHeader('Content-Type', payment.evidence_mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', buf.length);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  } catch (error) {
    if (error.code === 'ENOENT' || error.response?.status === 404) {
      return res.status(404).json({ success: false, message: 'Evidence file not found.' });
    }
    logger.error('Fetch evidence error:', error);
    res.status(500).json({ success: false, message: 'Failed to load payment evidence.' });
  }
};

// POST /api/payments/crypto/initiate (retained for backward compatibility; never auto-confirms)
exports.initiateCryptoPayment = async (req, res) => {
  try {
    const user = req.user;
    if (user.isPaid && user.accountStatus === 'active') {
      return res.status(400).json({ success: false, message: 'Payment already completed.' });
    }

    const fx = await getKesRate();
    const open = await cryptoPaymentRepository.findOpenSessionByUser(user.id);
    if (open) return res.json({ success: true, session: sessionView(open, fx) });

    const settings = await systemSettingsRepository.getSettings();
    const amount = await getRegistrationFeeUsdt();
    const expiryMinutes = parseInt(settings.crypto_payment_expiry_minutes || 30, 10);
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
    const reference = `RFX-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

    const dep = resolveDepositConfig(settings);
    if (!dep.depositAddressConfigured) {
      return res.status(503).json({
        success: false,
        code: 'DEPOSIT_ADDRESS_NOT_CONFIGURED',
        message: 'Platform deposit wallet address is not configured yet.',
      });
    }

    const session = await db.withTransaction(async (client) => {
      const tx = await transactionRepository.create(
        {
          userId: user.id,
          type: 'registration',
          amount,
          status: 'pending',
          rail: 'usdt_bep20',
          network: BSC_NETWORK,
          tokenContract: dep.tokenContract,
          chainId: BSC_CHAIN_ID,
          description: 'Registration fee (USDT BEP20)',
          ipAddress: req.ip,
          deviceFingerprint: req.headers['x-device-fingerprint'],
        },
        client
      );
      return cryptoPaymentRepository.createSession(
        {
          userId: user.id,
          transactionId: tx.id,
          reference,
          network: BSC_NETWORK,
          chainId: BSC_CHAIN_ID,
          depositAddress: dep.depositAddress,
          expectedAmount: amount,
          provider: 'manual',
          expiresAt,
          tokenContract: dep.tokenContract,
          simulated: false,
          quotedKesPerUsdt: fx ? fx.kesPerUsdt : null,
          rateSource: fx ? fx.source : null,
          rateQuotedAt: fx ? fx.fetchedAt : null,
        },
        client
      );
    });

    res.status(201).json({ success: true, session: sessionView(session, fx) });
  } catch (error) {
    if (handleKnownErrors(res, error)) return;
    logger.error('Initiate crypto payment error:', error);
    res.status(500).json({ success: false, message: 'Payment initiation failed.' });
  }
};

// GET /api/payments/crypto/status/:reference (never auto-activates or mocks confirmations)
exports.getCryptoPaymentStatus = async (req, res) => {
  try {
    let session = await cryptoPaymentRepository.findByReference(req.params.reference);
    if (!session || session.user_id !== req.user.id) {
      return res.status(404).json({ success: false, message: 'Payment session not found.' });
    }

    if (['pending', 'detected', 'confirming'].includes(session.status)) {
      if (new Date(session.expires_at) < new Date()) {
        session = await cryptoPaymentRepository.updateStatus(session.id, 'expired');
      }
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
 */
exports.cryptoWebhook = async (req, res) => {
  try {
    if (mode() === 'demo') {
      return res.status(409).json({ success: false, message: 'Webhook is disabled in demo mode.' });
    }
    const raw = req.body;
    const valid = false;
    if (!valid) {
      logger.warn('Crypto webhook: legacy webhook disabled/unauthorized for BEP20');
      return res.status(503).json({ success: false, message: 'Automated webhook is not configured. Use BSC RPC verification.' });
    }

    let p;
    try {
      p = JSON.parse(raw.toString('utf8'));
    } catch (_) {
      return res.status(400).json({ success: false, message: 'Invalid JSON.' });
    }
    const amount = typeof p.amount === 'number' ? String(p.amount) : p.amount;
    try {
      parseUsdt(amount);
    } catch (_) {
      return res.status(400).json({ success: false, message: 'Invalid amount.' });
    }
    if (!p.reference || !p.txHash || typeof p.txHash !== 'string' || p.txHash.length > 128) {
      return res.status(400).json({ success: false, message: 'reference and txHash are required.' });
    }

    const session = await cryptoPaymentRepository.findByReference(String(p.reference));
    if (!session) return res.status(200).json({ success: true, outcome: 'unknown_reference' });
    if (session.simulated) return res.status(200).json({ success: true, outcome: 'ignored_simulated_session' });

    const result = await settleTransfer({
      sessionId: session.id,
      transfer: {
        txHash: p.txHash,
        network: p.network,
        tokenContract: p.tokenContract,
        fromAddress: p.fromAddress,
        toAddress: p.toAddress,
        amount,
        confirmations: parseInt(p.confirmations || 0, 10),
        blockNumber: p.blockNumber || null,
        timestamp: p.timestamp || null,
        raw: p,
      },
    });
    res.json({ success: true, outcome: result.outcome });
  } catch (error) {
    logger.error('Crypto webhook error:', error);
    res.status(500).json({ success: false, message: 'Webhook processing failed.' });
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
      const currency = t.rail === 'usdt_trc20' || t.rail === 'usdt_bep20' ? 'USDT' : 'KES';
      const network = t.network || (t.rail === 'usdt_trc20' ? 'TRC20' : t.rail === 'usdt_bep20' ? 'BEP20' : null);
      return {
        ...t,
        currency,
        network,
        explorerUrl: t.tx_hash ? getExplorerUrl(t.tx_hash, network) : null,
        displayAmount: describe(String(t.amount), currency === 'USDT' ? fx : null),
      };
    });
    res.json({ success: true, transactions, total: transactions.length });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch transactions.' });
  }
};

exports.resolveDepositConfig = resolveDepositConfig;
exports.registrationPaymentView = registrationPaymentView;
