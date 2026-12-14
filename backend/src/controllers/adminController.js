const { nanoid } = require('nanoid');
const db = require('../db');
const {
  userRepository,
  transactionRepository,
  withdrawalRepository,
  adminLogRepository,
  walletTransactionRepository,
  notificationRepository,
  fraudFlagRepository,
  systemSettingsRepository,
  registrationPaymentRepository,
  cryptoPaymentRepository,
  emailNotificationRepository,
  supportTicketRepository,
} = require('../repositories');
const logger = require('../utils/logger');
const emailService = require('../services/emailService');
const { getSupportEmail, SUPPORT_CATEGORY_LABELS } = require('../services/emailTemplates');
const { getUsdtCompanyAccounting } = require('../services/accounting');
const { processCommissions } = require('../services/commission');
const { getKesRate, describe } = require('../services/exchangeRate');
const { readEvidence } = require('../services/evidenceStorage');
const {
  DEFAULT_USDT_TRC20_CONTRACT,
  DEFAULT_PLATFORM_DEPOSIT_ADDRESS,
  isValidTronTxHash,
  getTronExplorerUrl,
  validateVerificationChecklist,
  verifyOnChainIfConfigured,
} = require('../services/tronVerification');
const { parseUsdt, toUsdtString, formatUsdt } = require('../utils/money');
const { validateTronAddress } = require('../utils/tronAddress');
const { getAppUrl } = require('../utils/appUrl');
const { isValidUuid } = require('../utils/validators');

const logAction = async (
  adminId,
  action,
  details,
  ip,
  targetUserId = null,
  targetWithdrawalId = null,
  dbClient = db,
  targetPaymentId = null
) => {
  try {
    await adminLogRepository.create(
      {
        adminId,
        action,
        details,
        ipAddress: ip,
        targetUserId,
        targetWithdrawalId,
        targetPaymentId,
      },
      dbClient
    );
  } catch (err) {
    logger.error('Failed to log admin action:', err);
  }
};

function generateReferralCode() {
  return nanoid(8).toUpperCase();
}

function adminPaymentView(row, fx) {
  return {
    id: row.id,
    _id: row.id,
    userId: row.user_id,
    transactionId: row.transaction_id,
    amount: describe(String(row.amount), fx),
    rawAmount: formatUsdt(String(row.amount)),
    currency: row.currency,
    network: row.network,
    depositAddress: row.deposit_address,
    tokenContract: row.token_contract,
    txHash: row.tx_hash,
    explorerUrl: getTronExplorerUrl(row.tx_hash),
    evidenceUrl: `/admin/payments/${row.id}/evidence`,
    evidenceMimeType: row.evidence_mime_type,
    evidenceSizeBytes: row.evidence_size_bytes,
    status: row.status,
    verificationMethod: row.verification_method,
    verificationChecklist: row.verification_checklist || null,
    onchainVerificationData: row.onchain_verification_data || null,
    adminNote: row.admin_note || null,
    rejectionReason: row.rejection_reason || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    user: {
      id: row.user_id,
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      accountStatus: row.account_status,
      isPaid: !!row.is_paid,
      referralCode: row.referral_code || null,
      createdAt: row.user_created_at || null,
    },
    reviewer: row.reviewer_name
      ? { fullName: row.reviewer_name, email: row.reviewer_email }
      : null,
  };
}

// Dashboard stats
exports.getDashboardStats = async (req, res) => {
  try {
    const adminId = req.user?.id || req.user?._id;

    const [
      totalUsersRes,
      paidUsersRes,
      regTxsRes,
      l1CommRes,
      l2CommRes,
      pendingWdRes,
      totalWdRes,
      suspiciousRes,
      pendingPayRes,
      recentTxRes,
      adminUserRes,
      adminPendingRefRes,
      openSupportRes,
      failedEmailRes,
    ] = await Promise.all([
      db.query("SELECT COUNT(*) FROM users WHERE role = 'user'"),
      db.query("SELECT COUNT(*) FROM users WHERE role = 'user' AND is_paid = true"),
      db.query("SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS gross FROM transactions WHERE type = 'registration' AND status = 'completed' AND rail = 'usdt_trc20'"),
      db.query("SELECT COALESCE(SUM(wt.amount), 0) AS total FROM wallet_transactions wt JOIN referrals r ON r.id = wt.related_commission_id WHERE wt.type = 'referral_reward' AND wt.currency = 'USDT' AND wt.status = 'completed' AND r.level = 1"),
      db.query("SELECT COALESCE(SUM(wt.amount), 0) AS total FROM wallet_transactions wt JOIN referrals r ON r.id = wt.related_commission_id WHERE wt.type = 'referral_reward' AND wt.currency = 'USDT' AND wt.status = 'completed' AND r.level = 2"),
      db.query("SELECT COUNT(*) FROM withdrawals WHERE status IN ('pending', 'approved', 'processing')"),
      db.query("SELECT COALESCE(SUM(amount), 0) AS total FROM withdrawals WHERE status IN ('paid', 'processed') AND currency = 'USDT'"),
      db.query("SELECT COUNT(*) FROM users WHERE is_suspicious = true"),
      db.query("SELECT COUNT(*) FROM registration_payments WHERE status = 'pending_review'"),
      db.query(`
        SELECT t.*, u.full_name, u.email, u.phone
        FROM transactions t
        JOIN users u ON t.user_id = u.id
        WHERE t.type = 'registration'
        ORDER BY t.created_at DESC
        LIMIT 10
      `),
      adminId ? userRepository.findById(adminId) : Promise.resolve(null),
      adminId ? db.query("SELECT COUNT(*) FROM referrals WHERE referrer_id = $1 AND status = 'pending'", [adminId]) : Promise.resolve({ rows: [{ count: 0 }] }),
      db.query("SELECT COUNT(*) FROM support_tickets WHERE status IN ('open', 'in_progress')").catch(() => ({ rows: [{ count: 0 }] })),
      db.query("SELECT COUNT(*) FROM email_notifications WHERE status = 'failed'").catch(() => ({ rows: [{ count: 0 }] })),
    ]);

    const totalUsers = parseInt(totalUsersRes.rows[0].count, 10);
    const paidUsers = parseInt(paidUsersRes.rows[0].count, 10);
    const successfulRegistrations = parseInt(regTxsRes.rows[0].count, 10);
    const fx = await getKesRate();
    const acct = await getUsdtCompanyAccounting();
    const D = (v) => describe(String(v), fx);
    const grossRevenue = String(regTxsRes.rows[0].gross);

    const totalLevel1Commissions = String(l1CommRes.rows[0].total);
    const totalLevel2Commissions = String(l2CommRes.rows[0].total);

    const companyRevenueGenerated = acct.companyRevenueGenerated;
    const companyRevenueWithdrawn = acct.companyRevenueWithdrawn;
    const companyRevenueBalance = acct.companyRevenueBalance;

    const pendingWithdrawals = parseInt(pendingWdRes.rows[0].count, 10);
    const totalWithdrawals = String(totalWdRes.rows[0].total);
    const suspiciousAccounts = parseInt(suspiciousRes.rows[0].count, 10);
    const pendingRegistrationPayments = parseInt(pendingPayRes.rows[0].count, 10);

    const adminUser = adminUserRes;
    const adminReferralEarnings = adminUser ? String(adminUser.total_earned) : '0';
    const adminReferralWalletBalance = adminUser ? String(adminUser.wallet_balance) : '0';
    const adminReferralWithdrawals = adminUser ? String(adminUser.total_withdrawn) : '0';

    const totalBusinessFunds = toUsdtString(parseUsdt(adminReferralWalletBalance) + parseUsdt(companyRevenueBalance));

    const baseUrl = getAppUrl();
    const adminReferralCode = adminUser ? (adminUser.referral_code || '') : '';
    const adminReferralLink = adminReferralCode ? `${baseUrl}/auth/register?ref=${adminReferralCode}` : '';

    const recentTransactions = recentTxRes.rows.map((t) => ({
      id: t.id,
      _id: t.id,
      amount: t.rail === 'usdt_trc20' ? D(t.amount) : describe(String(t.amount), null),
      rail: t.rail,
      currency: t.rail === 'usdt_trc20' ? 'USDT' : 'KES',
      type: t.type,
      status: t.status,
      txHash: t.tx_hash || null,
      createdAt: t.created_at,
      user: {
        fullName: t.full_name,
        email: t.email,
        phone: t.phone,
      },
    }));

    res.json({
      success: true,
      stats: {
        totalUsers,
        paidUsers,
        unpaidUsers: totalUsers - paidUsers,
        successfulRegistrations,
        pendingRegistrationPayments,
        accountingCurrency: 'USDT',
        includesSimulatedPayments: acct.simulatedRegistrations > 0,
        fx: fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, approximate: true } : null,
        grossRevenue: D(grossRevenue),
        totalLevel1Commissions: D(totalLevel1Commissions),
        totalLevel2Commissions: D(totalLevel2Commissions),
        companyRevenueGenerated: D(companyRevenueGenerated),
        companyRevenueWithdrawn: D(companyRevenueWithdrawn),
        companyRevenueBalance: D(companyRevenueBalance),
        adminReferralEarnings: D(adminReferralEarnings),
        adminReferralWithdrawals: D(adminReferralWithdrawals),
        adminReferralWalletBalance: D(adminReferralWalletBalance),
        totalBusinessFunds: D(totalBusinessFunds),
        totalRevenue: D(grossRevenue),
        pendingWithdrawals,
        totalWithdrawals: D(totalWithdrawals),
        suspiciousAccounts,
        openSupportTickets: parseInt(openSupportRes?.rows?.[0]?.count || 0, 10),
        failedEmailNotifications: parseInt(failedEmailRes?.rows?.[0]?.count || 0, 10),
        recentTransactions,
        adminPersonal: {
          referralCode: adminReferralCode,
          referralLink: adminReferralLink,
          walletBalance: D(adminReferralWalletBalance),
          totalEarned: D(adminReferralEarnings),
          totalWithdrawn: D(adminReferralWithdrawals),
          qualifiedReferralsCount: adminUser ? parseInt(adminUser.qualified_referrals_count, 10) : 0,
          pendingReferralsCount: parseInt(adminPendingRefRes.rows[0].count, 10),
        },
      },
    });
  } catch (error) {
    logger.error('Admin dashboard error:', error);
    res.status(500).json({ success: false, message: 'Failed to load stats.' });
  }
};

// ---- Registration Payment Verification (Admin) ------------------------------

exports.getRegistrationPayments = async (req, res) => {
  try {
    const { status = 'pending_review', search = '', page = 1, limit = 20 } = req.query;
    const [result, counts, fx] = await Promise.all([
      registrationPaymentRepository.listForAdmin({ status, search, page, limit }),
      registrationPaymentRepository.getStatusCounts(),
      getKesRate(),
    ]);

    res.json({
      success: true,
      payments: result.rows.map((r) => adminPaymentView(r, fx)),
      total: result.total,
      page: result.page,
      pages: result.pages,
      counts,
    });
  } catch (error) {
    logger.error('Admin getRegistrationPayments error:', error);
    res.status(500).json({ success: false, message: 'Failed to load registration payments.' });
  }
};

exports.getRegistrationPaymentEvidence = async (req, res) => {
  try {
    const payment = await registrationPaymentRepository.findById(req.params.paymentId);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Registration payment not found.' });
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
    logger.error('Admin getRegistrationPaymentEvidence error:', error);
    res.status(500).json({ success: false, message: 'Failed to load payment screenshot.' });
  }
};

exports.verifyRegistrationPaymentOnChain = async (req, res) => {
  try {
    const payment = await registrationPaymentRepository.findById(req.params.paymentId);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Registration payment not found.' });
    }

    const settings = await systemSettingsRepository.getSettings();
    const requiredConfirmations = parseInt(settings.crypto_confirmation_requirement || 19, 10);

    const report = await verifyOnChainIfConfigured(payment.tx_hash, {
      expectedContract: payment.token_contract || settings.usdt_token_contract || DEFAULT_USDT_TRC20_CONTRACT,
      expectedRecipient: payment.deposit_address,
      expectedAmount: String(payment.amount),
      requiredConfirmations,
    });

    if (report.automatedAvailable) {
      await registrationPaymentRepository.saveOnChainVerification(payment.id, report);
    }

    await logAction(
      req.user.id || req.user._id,
      'CHECK_PAYMENT_ONCHAIN',
      { txHash: payment.tx_hash, automatedAvailable: report.automatedAvailable, verifiedAll: !!report.verifiedAll },
      req.ip,
      payment.user_id,
      null,
      db,
      payment.id
    );

    res.json({ success: true, report });
  } catch (error) {
    logger.error('Admin verifyRegistrationPaymentOnChain error:', error);
    res.status(500).json({ success: false, message: 'Failed to check TRON transaction.' });
  }
};

exports.approveRegistrationPayment = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { verificationChecklist, adminNote } = req.body || {};
    const adminId = req.user.id || req.user._id;

    // A screenshot alone is never sufficient: admin must explicitly attest all 6 on-chain checks.
    const checklistValidation = validateVerificationChecklist(verificationChecklist);
    if (!checklistValidation.valid) {
      return res.status(400).json({
        success: false,
        code: 'CHECKLIST_INCOMPLETE',
        missing: checklistValidation.missing,
        message: 'All 6 TRON blockchain verification checks must be confirmed before approving a payment.',
      });
    }

    const result = await db.withTransaction(async (client) => {
      const payment = await registrationPaymentRepository.findByIdForUpdate(paymentId, client);
      if (!payment) {
        throw Object.assign(new Error('PAYMENT_NOT_FOUND'), { status: 404, userMessage: 'Registration payment not found.' });
      }
      if (payment.status !== 'pending_review') {
        throw Object.assign(new Error('PAYMENT_ALREADY_REVIEWED'), {
          status: 400,
          userMessage: `Payment cannot be approved from status '${payment.status}'.`,
        });
      }

      const lockedUser = await userRepository.findByIdForUpdate(payment.user_id, client);
      if (!lockedUser) {
        throw Object.assign(new Error('USER_NOT_FOUND'), { status: 404, userMessage: 'User not found.' });
      }
      if (lockedUser.is_paid && lockedUser.account_status === 'active') {
        throw Object.assign(new Error('USER_ALREADY_ACTIVE'), { status: 400, userMessage: 'User account is already active.' });
      }

      // Ensure TXID has not been previously credited (atomic idempotency guard)
      const transferInsert = await cryptoPaymentRepository.createTransfer(
        {
          sessionId: null,
          txHash: payment.tx_hash.toLowerCase(),
          fromAddress: null,
          toAddress: payment.deposit_address,
          tokenContract: payment.token_contract,
          amount: String(payment.amount),
          confirmations: 19,
          rawPayload: {
            registrationPaymentId: payment.id,
            verifiedByAdminId: adminId,
            checklist: verificationChecklist,
          },
          matchedAt: new Date(),
        },
        client
      );
      if (!transferInsert) {
        throw Object.assign(new Error('TXID_ALREADY_CREDITED'), {
          status: 409,
          code: 'TXID_ALREADY_CREDITED',
          userMessage: 'This blockchain transaction ID has already been credited.',
        });
      }

      const existingCompletedTx = await transactionRepository.findCompletedByTxHash(payment.tx_hash, client);
      if (existingCompletedTx && existingCompletedTx.id !== payment.transaction_id) {
        throw Object.assign(new Error('TXID_ALREADY_CREDITED'), {
          status: 409,
          code: 'TXID_ALREADY_CREDITED',
          userMessage: 'This transaction ID has already been credited to a completed transaction.',
        });
      }

      const updatedPayment = await registrationPaymentRepository.updateReview(
        payment.id,
        {
          status: 'approved',
          reviewedById: adminId,
          verificationChecklist,
          adminNote: typeof adminNote === 'string' && adminNote.trim() ? adminNote.trim() : null,
          verificationMethod: 'manual',
        },
        client
      );

      if (payment.transaction_id) {
        await transactionRepository.updateStatus(
          payment.transaction_id,
          'completed',
          {
            txHash: payment.tx_hash,
            rawCallbackData: {
              registrationPaymentId: payment.id,
              verifiedByAdminId: adminId,
              verificationChecklist,
            },
          },
          client
        );
      } else {
        await transactionRepository.create(
          {
            userId: lockedUser.id,
            type: 'registration',
            amount: String(payment.amount),
            status: 'completed',
            rail: 'usdt_trc20',
            txHash: payment.tx_hash,
            description: `Verified USDT (TRC20) registration fee - TXID ${payment.tx_hash}`,
          },
          client
        );
      }

      // Atomically activate account and assign a guaranteed-unique referral code
      const activatedUser = await userRepository.activateWithUniqueReferralCode(
        lockedUser.id,
        generateReferralCode,
        client
      );

      // Pay Level 1 & Level 2 commissions atomically inside the same transaction
      await processCommissions(lockedUser.id, client);

      await notificationRepository.create(
        {
          userId: lockedUser.id,
          type: 'payment_success',
          title: 'Account Activated!',
          message: `Your registration payment of ${formatUsdt(String(payment.amount))} USDT (TRC20) has been verified. Your referral code is ${activatedUser.referral_code}.`,
          metadata: {
            paymentId: payment.id,
            txHash: payment.tx_hash,
            referralCode: activatedUser.referral_code,
          },
        },
        client
      );

      await logAction(
        adminId,
        'APPROVE_REGISTRATION_PAYMENT',
        {
          amount: String(payment.amount),
          txHash: payment.tx_hash,
          referralCode: activatedUser.referral_code,
          verificationChecklist,
          adminNote: adminNote || null,
        },
        req.ip,
        lockedUser.id,
        null,
        client,
        payment.id
      );

      return { payment: updatedPayment, user: activatedUser };
    });

    await emailService.sendPaymentVerifiedEmail(result.user, result.payment);
    await emailService.sendWelcomeEmail(result.user);

    const baseUrl = getAppUrl();
    const fx = await getKesRate();
    res.json({
      success: true,
      message: 'Registration payment verified and user account activated.',
      payment: adminPaymentView(
        {
          ...result.payment,
          full_name: result.user.full_name,
          email: result.user.email,
          phone: result.user.phone,
          account_status: result.user.account_status,
          is_paid: result.user.is_paid,
          referral_code: result.user.referral_code,
        },
        fx
      ),
      user: {
        id: result.user.id,
        accountStatus: result.user.account_status,
        isPaid: !!result.user.is_paid,
        referralCode: result.user.referral_code,
        referralLink: `${baseUrl}/auth/register?ref=${result.user.referral_code}`,
      },
    });
  } catch (error) {
    if (error.status && error.userMessage) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.userMessage });
    }
    logger.error('Approve registration payment error:', error);
    res.status(500).json({ success: false, message: 'Failed to approve registration payment.' });
  }
};

exports.rejectRegistrationPayment = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { reason, adminNote } = req.body || {};
    const adminId = req.user.id || req.user._id;

    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ success: false, message: 'A rejection reason is required.' });
    }
    const cleanReason = reason.trim();

    const result = await db.withTransaction(async (client) => {
      const payment = await registrationPaymentRepository.findByIdForUpdate(paymentId, client);
      if (!payment) {
        throw Object.assign(new Error('PAYMENT_NOT_FOUND'), { status: 404, userMessage: 'Registration payment not found.' });
      }
      if (payment.status !== 'pending_review') {
        throw Object.assign(new Error('PAYMENT_ALREADY_REVIEWED'), {
          status: 400,
          userMessage: `Payment cannot be rejected from status '${payment.status}'.`,
        });
      }

      const updatedPayment = await registrationPaymentRepository.updateReview(
        payment.id,
        {
          status: 'rejected',
          reviewedById: adminId,
          rejectionReason: cleanReason,
          adminNote: typeof adminNote === 'string' && adminNote.trim() ? adminNote.trim() : null,
        },
        client
      );

      if (payment.transaction_id) {
        await transactionRepository.updateStatus(
          payment.transaction_id,
          'failed',
          {
            suspiciousReason: cleanReason,
            rawCallbackData: { registrationPaymentId: payment.id, rejectedBy: adminId, reason: cleanReason },
          },
          client
        );
      }

      await notificationRepository.create(
        {
          userId: payment.user_id,
          type: 'payment_failed',
          title: 'Registration Payment Rejected',
          message: `Your registration payment submission was rejected. Reason: ${cleanReason}`,
          metadata: { paymentId: payment.id, txHash: payment.tx_hash, reason: cleanReason },
        },
        client
      );

      await logAction(
        adminId,
        'REJECT_REGISTRATION_PAYMENT',
        { txHash: payment.tx_hash, reason: cleanReason, adminNote: adminNote || null },
        req.ip,
        payment.user_id,
        null,
        client,
        payment.id
      );

      const user = await userRepository.findById(payment.user_id, client);
      return { payment: updatedPayment || payment, user };
    });

    if (result?.user) {
      await emailService.sendPaymentRejectedEmail(result.user, result.payment, {
        reason: cleanReason,
        isResubmissionRequest: false,
      });
    }

    res.json({ success: true, message: 'Registration payment rejected.' });
  } catch (error) {
    if (error.status && error.userMessage) {
      return res.status(error.status).json({ success: false, message: error.userMessage });
    }
    logger.error('Reject registration payment error:', error);
    res.status(500).json({ success: false, message: 'Failed to reject registration payment.' });
  }
};

exports.requestRegistrationPaymentResubmission = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { reason, adminNote } = req.body || {};
    const adminId = req.user.id || req.user._id;

    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ success: false, message: 'Please explain what the member needs to resubmit.' });
    }
    const cleanReason = reason.trim();

    const result = await db.withTransaction(async (client) => {
      const payment = await registrationPaymentRepository.findByIdForUpdate(paymentId, client);
      if (!payment) {
        throw Object.assign(new Error('PAYMENT_NOT_FOUND'), { status: 404, userMessage: 'Registration payment not found.' });
      }
      if (payment.status !== 'pending_review') {
        throw Object.assign(new Error('PAYMENT_ALREADY_REVIEWED'), {
          status: 400,
          userMessage: `Resubmission cannot be requested from status '${payment.status}'.`,
        });
      }

      const updatedPayment = await registrationPaymentRepository.updateReview(
        payment.id,
        {
          status: 'resubmission_requested',
          reviewedById: adminId,
          rejectionReason: cleanReason,
          adminNote: typeof adminNote === 'string' && adminNote.trim() ? adminNote.trim() : null,
        },
        client
      );

      if (payment.transaction_id) {
        await transactionRepository.updateStatus(
          payment.transaction_id,
          'failed',
          {
            rawCallbackData: { registrationPaymentId: payment.id, resubmissionRequestedBy: adminId, reason: cleanReason },
          },
          client
        );
      }

      await notificationRepository.create(
        {
          userId: payment.user_id,
          type: 'payment_resubmission_requested',
          title: 'Payment Resubmission Requested',
          message: `An administrator requested updated payment proof. Details: ${cleanReason}`,
          metadata: { paymentId: payment.id, txHash: payment.tx_hash, reason: cleanReason },
        },
        client
      );

      await logAction(
        adminId,
        'REQUEST_PAYMENT_RESUBMISSION',
        { txHash: payment.tx_hash, reason: cleanReason, adminNote: adminNote || null },
        req.ip,
        payment.user_id,
        null,
        client,
        payment.id
      );

      const user = await userRepository.findById(payment.user_id, client);
      return { payment: updatedPayment || payment, user };
    });

    if (result?.user) {
      await emailService.sendPaymentRejectedEmail(result.user, result.payment, {
        reason: cleanReason,
        isResubmissionRequest: true,
      });
    }

    res.json({ success: true, message: 'Resubmission requested from member.' });
  } catch (error) {
    if (error.status && error.userMessage) {
      return res.status(error.status).json({ success: false, message: error.userMessage });
    }
    logger.error('Request payment resubmission error:', error);
    res.status(500).json({ success: false, message: 'Failed to request resubmission.' });
  }
};

// List users
exports.getUsers = async (req, res) => {
  try {
    const { page = 1, limit = 20, search, status } = req.query;
    const limitNum = parseInt(limit, 10);
    const offset = (parseInt(page, 10) - 1) * limitNum;

    let whereClauses = ["u.role = 'user'"];
    let params = [];
    let paramIdx = 1;

    if (search) {
      whereClauses.push(`(u.full_name ILIKE $${paramIdx} OR u.email ILIKE $${paramIdx} OR u.phone ILIKE $${paramIdx})`);
      params.push(`%${search}%`);
      paramIdx++;
    }
    if (status === 'suspicious') whereClauses.push('u.is_suspicious = true');
    if (status === 'banned') whereClauses.push('u.is_banned = true');
    if (status === 'paid') whereClauses.push('u.is_paid = true');

    const whereSql = whereClauses.join(' AND ');
    const countRes = await db.query(`SELECT COUNT(*) FROM users u WHERE ${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    const usersRes = await db.query(
      `
      SELECT u.*, r.full_name AS referrer_name, r.email AS referrer_email
      FROM users u
      LEFT JOIN users r ON u.referred_by_id = r.id
      WHERE ${whereSql}
      ORDER BY u.created_at DESC
      LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
    `,
      [...params, limitNum, offset]
    );

    const fxU = await getKesRate();
    const users = usersRes.rows.map((u) => ({
      id: u.id,
      _id: u.id,
      fullName: u.full_name,
      email: u.email,
      phone: u.phone,
      payoutAddress: u.payout_address || null,
      referralCode: u.referral_code,
      isPaid: u.is_paid,
      accountStatus: u.account_status || (u.is_paid ? 'active' : 'pending_payment'),
      walletBalance: describe(String(u.wallet_balance), fxU),
      totalEarned: describe(String(u.total_earned), fxU),
      totalWithdrawn: describe(String(u.total_withdrawn), fxU),
      qualifiedReferralsCount: parseInt(u.qualified_referrals_count, 10),
      isSuspicious: u.is_suspicious,
      isBanned: u.is_banned,
      banReason: u.ban_reason,
      role: u.role,
      createdAt: u.created_at,
      referredBy: u.referrer_name
        ? { fullName: u.referrer_name, email: u.referrer_email }
        : null,
    }));

    res.json({ success: true, users, total, page: parseInt(page, 10), pages: Math.ceil(total / limitNum) });
  } catch (error) {
    logger.error('Admin getUsers error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch users.' });
  }
};

// Ban user
exports.banUser = async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;
    const adminId = req.user.id || req.user._id;

    const user = await userRepository.updateBanStatus(userId, true, reason || 'Banned by admin');
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    await db.query("UPDATE users SET account_status = 'banned', updated_at = NOW() WHERE id = $1", [userId]);

    await logAction(adminId, 'BAN_USER', { reason }, req.ip, userId);

    await notificationRepository.create({
      userId,
      type: 'account_warning',
      title: 'Account Warning / Status Update',
      message: `Your account status has been updated: Banned. Reason: ${reason || 'Violation of terms.'}`,
      metadata: { reason },
    });

    res.json({ success: true, message: `User ${user.email} banned.` });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to ban user.' });
  }
};

// Unban user
exports.unbanUser = async (req, res) => {
  try {
    const { userId } = req.params;
    const adminId = req.user.id || req.user._id;

    const user = await userRepository.updateBanStatus(userId, false, null);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    const restoredStatus = user.is_paid || user.role === 'admin' ? 'active' : 'pending_payment';
    await db.query('UPDATE users SET account_status = $2, updated_at = NOW() WHERE id = $1', [userId, restoredStatus]);

    await logAction(adminId, 'UNBAN_USER', {}, req.ip, userId);

    res.json({ success: true, message: `User ${user.email} unbanned.` });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to unban user.' });
  }
};

// ---- Withdrawal Management (Admin) -----------------------------------------

exports.getWithdrawals = async (req, res) => {
  try {
    const { status = 'pending', search = '', page = 1, limit = 20 } = req.query;
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    const where = [];
    const params = [];
    let idx = 1;

    if (status && status !== 'all') {
      where.push(`w.status = $${idx++}`);
      params.push(status);
    }
    if (search && search.trim()) {
      where.push(`(u.full_name ILIKE $${idx} OR u.email ILIKE $${idx} OR w.payout_address_snapshot ILIKE $${idx} OR w.tx_hash ILIKE $${idx})`);
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [countRes, withdrawalsRes, countsRes, fxW] = await Promise.all([
      db.query(`SELECT COUNT(*) FROM withdrawals w JOIN users u ON w.user_id = u.id ${whereSql}`, params),
      db.query(
        `SELECT w.*, u.full_name, u.email, u.phone, u.wallet_balance
         FROM withdrawals w
         JOIN users u ON w.user_id = u.id
         ${whereSql}
         ORDER BY w.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limitNum, offset]
      ),
      db.query('SELECT status, COUNT(*)::int AS count FROM withdrawals GROUP BY status'),
      getKesRate(),
    ]);

    const total = parseInt(countRes.rows[0].count, 10);
    const counts = { pending: 0, approved: 0, processing: 0, paid: 0, rejected: 0 };
    for (const r of countsRes.rows) {
      if (r.status === 'processed') {
        counts.paid += r.count;
      } else if (Object.prototype.hasOwnProperty.call(counts, r.status)) {
        counts[r.status] = r.count;
      }
    }

    const withdrawals = withdrawalsRes.rows.map((w) => ({
      id: w.id,
      _id: w.id,
      amount: describe(String(w.amount), w.currency === 'USDT' ? fxW : null),
      currency: w.currency,
      rail: w.rail,
      payoutAddress: w.payout_address_snapshot || null,
      networkFee: w.network_fee !== null ? describe(String(w.network_fee), fxW) : null,
      txHash: w.tx_hash || null,
      explorerUrl: w.tx_hash ? getTronExplorerUrl(w.tx_hash) : null,
      phoneNumber: w.phone_number,
      status: w.status,
      adminNote: w.admin_note || null,
      rejectionReason: w.rejection_reason || null,
      approvedAt: w.approved_at || null,
      processingAt: w.processing_at || null,
      paidAt: w.paid_at || null,
      rejectedAt: w.rejected_at || null,
      processedAt: w.processed_at || null,
      createdAt: w.created_at,
      user: {
        id: w.user_id,
        fullName: w.full_name,
        email: w.email,
        phone: w.phone,
        walletBalance: describe(String(w.wallet_balance), fxW),
      },
    }));

    res.json({
      success: true,
      withdrawals,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
      counts,
    });
  } catch (error) {
    logger.error('Admin getWithdrawals error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch withdrawals.' });
  }
};

// Approve withdrawal request (pending -> approved)
exports.approveWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const { adminNote } = req.body || {};
    const adminId = req.user.id || req.user._id;

    const result = await db.withTransaction(async (client) => {
      const withdrawal = await withdrawalRepository.findByIdForUpdate(withdrawalId, client);
      if (!withdrawal) throw new Error('WITHDRAWAL_NOT_FOUND');
      if (withdrawal.status !== 'pending') throw new Error('INVALID_TRANSITION');

      const updatedWithdrawal = await withdrawalRepository.updateStatus(
        withdrawalId,
        'approved',
        adminId,
        typeof adminNote === 'string' && adminNote.trim() ? adminNote.trim() : null,
        null,
        client
      );

      await notificationRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'withdrawal_approved',
          title: 'Withdrawal Approved',
          message: `Your withdrawal request of ${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency} has been approved and queued for payout.`,
          metadata: { withdrawalId, amount: String(withdrawal.amount) },
        },
        client
      );

      await logAction(
        adminId,
        'APPROVE_WITHDRAWAL',
        { amount: String(withdrawal.amount), adminNote: adminNote || null },
        req.ip,
        withdrawal.user_id,
        withdrawalId,
        client
      );

      const user = await userRepository.findById(withdrawal.user_id, client);
      return { withdrawal: updatedWithdrawal || withdrawal, user };
    });

    if (result?.user) {
      await emailService.sendWithdrawalApprovedEmail(result.user, result.withdrawal);
    }

    res.json({ success: true, message: 'Withdrawal request approved.' });
  } catch (error) {
    if (error.message === 'WITHDRAWAL_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (error.message === 'INVALID_TRANSITION') {
      return res.status(400).json({ success: false, message: 'Only pending withdrawals can be approved.' });
    }
    logger.error('Approve withdrawal error:', error);
    res.status(500).json({ success: false, message: 'Failed to approve withdrawal.' });
  }
};

// Mark withdrawal as processing (pending or approved -> processing)
exports.markWithdrawalProcessing = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const { adminNote } = req.body || {};
    const adminId = req.user.id || req.user._id;

    const result = await db.withTransaction(async (client) => {
      const withdrawal = await withdrawalRepository.findByIdForUpdate(withdrawalId, client);
      if (!withdrawal) throw new Error('WITHDRAWAL_NOT_FOUND');
      if (!['pending', 'approved'].includes(withdrawal.status)) throw new Error('INVALID_TRANSITION');

      const updatedWithdrawal = await withdrawalRepository.updateStatus(
        withdrawalId,
        'processing',
        adminId,
        typeof adminNote === 'string' && adminNote.trim() ? adminNote.trim() : null,
        null,
        client
      );

      await notificationRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'withdrawal_processing',
          title: 'Withdrawal Processing',
          message: `Your withdrawal of ${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency} is now being processed on TRON (TRC20).`,
          metadata: { withdrawalId, amount: String(withdrawal.amount) },
        },
        client
      );

      await logAction(
        adminId,
        'MARK_WITHDRAWAL_PROCESSING',
        { amount: String(withdrawal.amount), adminNote: adminNote || null },
        req.ip,
        withdrawal.user_id,
        withdrawalId,
        client
      );

      const user = await userRepository.findById(withdrawal.user_id, client);
      return { withdrawal: updatedWithdrawal || withdrawal, user };
    });

    if (result?.user) {
      await emailService.sendWithdrawalProcessingEmail(result.user, result.withdrawal);
    }

    res.json({ success: true, message: 'Withdrawal marked as processing.' });
  } catch (error) {
    if (error.message === 'WITHDRAWAL_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (error.message === 'INVALID_TRANSITION') {
      return res.status(400).json({ success: false, message: 'Only pending or approved withdrawals can be marked processing.' });
    }
    logger.error('Mark withdrawal processing error:', error);
    res.status(500).json({ success: false, message: 'Failed to update withdrawal.' });
  }
};

// Record payout TXID and mark withdrawal as Paid (approved or processing -> paid)
exports.markWithdrawalPaid = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const { txHash, paymentConfirmed, adminNote } = req.body || {};
    const adminId = req.user.id || req.user._id;

    if (paymentConfirmed !== true) {
      return res.status(400).json({
        success: false,
        code: 'PAYMENT_CONFIRMATION_REQUIRED',
        message: 'Confirm that the USDT (TRC20) payout has actually been sent before marking as paid.',
      });
    }

    const txCheck = isValidTronTxHash(txHash);
    if (!txCheck.valid) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TXID',
        message: 'A valid 64-hex-character TRON payout transaction hash (txHash) is required.',
      });
    }
    const cleanTxHash = txCheck.normalized;

    const result = await db.withTransaction(async (client) => {
      const withdrawal = await withdrawalRepository.findByIdForUpdate(withdrawalId, client);
      if (!withdrawal) throw new Error('WITHDRAWAL_NOT_FOUND');
      if (!['approved', 'processing'].includes(withdrawal.status)) {
        throw new Error('INVALID_TRANSITION');
      }

      const existingTx = await withdrawalRepository.findByTxHash(cleanTxHash, client);
      if (existingTx && existingTx.id !== withdrawal.id) {
        const dupErr = new Error('DUPLICATE_TX_HASH');
        dupErr.code = '23505';
        throw dupErr;
      }

      const updatedWithdrawal = await withdrawalRepository.updateStatus(
        withdrawalId,
        'paid',
        adminId,
        typeof adminNote === 'string' && adminNote.trim() ? adminNote.trim() : null,
        null,
        client,
        cleanTxHash
      );

      // Update user's lifetime total_withdrawn (exact string)
      await userRepository.updateWalletBalance(withdrawal.user_id, 0, 0, String(withdrawal.amount), client);

      await client.query(
        `UPDATE wallet_transactions
         SET status = 'completed', updated_at = NOW()
         WHERE related_withdrawal_id = $1 AND type = 'withdrawal' AND status = 'pending'`,
        [withdrawalId]
      );

      await notificationRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'withdrawal_paid',
          title: 'Withdrawal Paid',
          message: `Your withdrawal of ${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency} has been paid. TXID: ${cleanTxHash}`,
          metadata: {
            withdrawalId,
            amount: String(withdrawal.amount),
            txHash: cleanTxHash,
            explorerUrl: getTronExplorerUrl(cleanTxHash),
          },
        },
        client
      );

      await logAction(
        adminId,
        'MARK_WITHDRAWAL_PAID',
        { amount: String(withdrawal.amount), txHash: cleanTxHash, adminNote: adminNote || null },
        req.ip,
        withdrawal.user_id,
        withdrawalId,
        client
      );

      const user = await userRepository.findById(withdrawal.user_id, client);
      return { withdrawal: updatedWithdrawal || withdrawal, user };
    });

    if (result?.user) {
      await emailService.sendWithdrawalCompletedEmail(result.user, result.withdrawal, { txHash: cleanTxHash });
    }

    res.json({ success: true, message: 'Withdrawal marked as paid and TXID recorded.' });
  } catch (error) {
    if (error.message === 'WITHDRAWAL_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (error.message === 'INVALID_TRANSITION') {
      return res.status(400).json({
        success: false,
        message: 'Withdrawal must be approved or processing before recording payout TXID.',
      });
    }
    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        message: 'This transaction hash has already been recorded for another withdrawal.',
      });
    }
    logger.error('Mark withdrawal paid error:', error);
    res.status(500).json({ success: false, message: 'Failed to mark withdrawal as paid.' });
  }
};

// Reject withdrawal (pending, approved, or processing -> rejected + atomic wallet refund)
exports.rejectWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const { reason } = req.body || {};
    const adminId = req.user.id || req.user._id;

    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ success: false, message: 'A rejection reason is required.' });
    }
    const cleanReason = reason.trim();

    const result = await db.withTransaction(async (client) => {
      const withdrawal = await withdrawalRepository.findByIdForUpdate(withdrawalId, client);
      if (!withdrawal) throw new Error('WITHDRAWAL_NOT_FOUND');
      if (!['pending', 'approved', 'processing'].includes(withdrawal.status)) {
        throw new Error('WITHDRAWAL_ALREADY_PROCESSED');
      }

      const refundWalletAmount =
        withdrawal.source_referral_amount !== undefined && withdrawal.source_referral_amount !== null
          ? String(withdrawal.source_referral_amount)
          : String(withdrawal.amount);

      let updatedUser = null;
      if (parseUsdt(refundWalletAmount) > 0n) {
        updatedUser = await userRepository.updateWalletBalance(
          withdrawal.user_id,
          refundWalletAmount,
          0,
          0,
          client
        );
      }

      const updatedWithdrawal = await withdrawalRepository.updateStatus(
        withdrawalId,
        'rejected',
        adminId,
        cleanReason,
        null,
        client,
        null,
        cleanReason
      );

      await client.query(
        `UPDATE wallet_transactions
         SET status = 'reversed', updated_at = NOW()
         WHERE related_withdrawal_id = $1 AND type = 'withdrawal' AND status = 'pending'`,
        [withdrawalId]
      );

      await walletTransactionRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'refund',
          amount: refundWalletAmount,
          description: `Withdrawal rejected: ${cleanReason}`,
          reference: `refund_wd_${withdrawalId}`,
          status: 'completed',
          balanceAfter: updatedUser ? updatedUser.wallet_balance : '0',
          currency: withdrawal.currency || 'USDT',
          relatedWithdrawalId: withdrawalId,
        },
        client
      );

      await logAction(
        adminId,
        'REJECT_WITHDRAWAL',
        { reason: cleanReason, refundedAmount: refundWalletAmount },
        req.ip,
        withdrawal.user_id,
        withdrawalId,
        client
      );

      await notificationRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'withdrawal_rejected',
          title: 'Withdrawal Rejected',
          message: `Your withdrawal request of ${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'} was rejected and refunded. Reason: ${cleanReason}`,
          metadata: { withdrawalId, amount: String(withdrawal.amount), reason: cleanReason },
        },
        client
      );

      const user = updatedUser || (await userRepository.findById(withdrawal.user_id, client));
      return { withdrawal: updatedWithdrawal || withdrawal, user };
    });

    if (result?.user) {
      await emailService.sendWithdrawalRejectedEmail(result.user, result.withdrawal, { reason: cleanReason });
    }

    res.json({ success: true, message: 'Withdrawal rejected and amount refunded to wallet.' });
  } catch (error) {
    if (error.message === 'WITHDRAWAL_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (error.message === 'WITHDRAWAL_ALREADY_PROCESSED') {
      return res.status(400).json({ success: false, message: 'Paid or already rejected withdrawals cannot be rejected.' });
    }
    logger.error('Reject withdrawal error:', error);
    res.status(500).json({ success: false, message: 'Failed to reject withdrawal.' });
  }
};

// Get all transactions (admin)
exports.getTransactions = async (req, res) => {
  try {
    const { page = 1, limit = 20, status, type } = req.query;
    const limitNum = parseInt(limit, 10);
    const offset = (parseInt(page, 10) - 1) * limitNum;

    let whereClauses = [];
    let params = [];
    let paramIdx = 1;

    if (status) {
      whereClauses.push(`t.status = $${paramIdx}`);
      params.push(status);
      paramIdx++;
    }
    if (type) {
      whereClauses.push(`t.type = $${paramIdx}`);
      params.push(type);
      paramIdx++;
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countRes = await db.query(`SELECT COUNT(*) FROM transactions t ${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    const txRes = await db.query(
      `
      SELECT t.*, u.full_name, u.email, u.phone
      FROM transactions t
      JOIN users u ON t.user_id = u.id
      ${whereSql}
      ORDER BY t.created_at DESC
      LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
    `,
      [...params, limitNum, offset]
    );

    const fxT = await getKesRate();
    const transactions = txRes.rows.map((t) => ({
      id: t.id,
      _id: t.id,
      amount: describe(String(t.amount), t.rail === 'usdt_trc20' ? fxT : null),
      currency: t.rail === 'usdt_trc20' ? 'USDT' : 'KES',
      rail: t.rail,
      type: t.type,
      status: t.status,
      txHash: t.tx_hash || null,
      description: t.description,
      createdAt: t.created_at,
      user: {
        id: t.user_id,
        fullName: t.full_name,
        email: t.email,
        phone: t.phone,
      },
    }));

    res.json({ success: true, transactions, total });
  } catch (error) {
    logger.error('Admin getTransactions error:', error);
    res.status(500).json({ success: false, message: 'Failed.' });
  }
};

// Admin logs
exports.getAdminLogs = async (req, res) => {
  try {
    const logsRes = await db.query(`
      SELECT l.*, a.full_name AS admin_name, a.email AS admin_email,
             tu.full_name AS target_user_name, tu.email AS target_user_email
      FROM admin_logs l
      JOIN users a ON l.admin_id = a.id
      LEFT JOIN users tu ON l.target_user_id = tu.id
      ORDER BY l.created_at DESC
      LIMIT 100
    `);

    const logs = logsRes.rows.map((l) => ({
      id: l.id,
      _id: l.id,
      action: l.action,
      details: l.details,
      ipAddress: l.ip_address,
      targetWithdrawalId: l.target_withdrawal_id || null,
      targetPaymentId: l.target_payment_id || null,
      createdAt: l.created_at,
      admin: {
        fullName: l.admin_name,
        email: l.admin_email,
      },
      targetUser: l.target_user_name
        ? { fullName: l.target_user_name, email: l.target_user_email }
        : null,
    }));

    res.json({ success: true, logs });
  } catch (error) {
    logger.error('Admin getAdminLogs error:', error);
    res.status(500).json({ success: false, message: 'Failed.' });
  }
};

// Get fraud flags
exports.getFraudFlags = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const limitNum = parseInt(limit, 10);
    const offset = (parseInt(page, 10) - 1) * limitNum;

    let whereClauses = [];
    let params = [];
    let paramIdx = 1;

    if (status) {
      whereClauses.push(`f.risk_status = $${paramIdx}`);
      params.push(status);
      paramIdx++;
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countRes = await db.query(`SELECT COUNT(*) FROM fraud_flags f ${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    const flagsRes = await db.query(
      `
      SELECT f.*, u.full_name, u.email, u.phone
      FROM fraud_flags f
      JOIN users u ON f.user_id = u.id
      ${whereSql}
      ORDER BY f.created_at DESC
      LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
    `,
      [...params, limitNum, offset]
    );

    const flags = flagsRes.rows.map((f) => ({
      id: f.id,
      _id: f.id,
      userId: f.user_id,
      type: f.type,
      riskStatus: f.risk_status,
      description: f.description,
      relatedTransactionId: f.related_transaction_id,
      relatedWithdrawalId: f.related_withdrawal_id,
      metadata: f.metadata,
      reviewedById: f.reviewed_by_id,
      reviewNote: f.review_note,
      reviewedAt: f.reviewed_at,
      createdAt: f.created_at,
      updatedAt: f.updated_at,
      user: {
        id: f.user_id,
        fullName: f.full_name,
        email: f.email,
        phone: f.phone,
      },
    }));

    res.json({ success: true, flags, total, page: parseInt(page, 10), pages: Math.ceil(total / limitNum) });
  } catch (error) {
    logger.error('Admin getFraudFlags error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch fraud flags.' });
  }
};

// Update fraud flag status
exports.updateFraudFlagStatus = async (req, res) => {
  try {
    const { flagId } = req.params;
    const { status, note } = req.body;
    const adminId = req.user.id || req.user._id;

    if (!['clear', 'review', 'block', 'flagged', 'under_review', 'resolved', 'dismissed'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid risk status.' });
    }

    const updatedFlag = await fraudFlagRepository.updateRiskStatus(flagId, status, adminId, note || null);
    if (!updatedFlag) {
      return res.status(404).json({ success: false, message: 'Fraud flag not found.' });
    }

    await logAction(
      adminId,
      'UPDATE_FRAUD_FLAG_STATUS',
      { newStatus: status, note },
      req.ip,
      updatedFlag.user_id
    );

    res.json({ success: true, message: `Fraud flag status updated to ${status}.`, flag: updatedFlag });
  } catch (error) {
    logger.error('Admin updateFraudFlagStatus error:', error);
    res.status(500).json({ success: false, message: 'Failed to update fraud flag status.' });
  }
};

function formatAdminSettings(s, fx) {
  const fmtOpt = (v) => (v === null || v === undefined ? null : formatUsdt(String(v)));
  return {
    accountingCurrency: s.accounting_currency || 'USDT',
    displayCurrency: s.display_currency || 'KES',
    usdtEntryAmount: fmtOpt(s.usdt_entry_amount),
    usdtLevel1Reward: fmtOpt(s.usdt_level1_reward),
    usdtLevel2Reward: fmtOpt(s.usdt_level2_reward),
    usdtMinWithdrawal: fmtOpt(s.usdt_min_withdrawal) || '15.00',
    usdtWithdrawalFee: fmtOpt(s.usdt_withdrawal_fee),
    usdtMinWithdrawalBalance: fmtOpt(s.usdt_min_withdrawal_balance),
    usdtMaxDailyWithdrawal: fmtOpt(s.usdt_max_daily_withdrawal),
    platformDepositAddress:
      s.platform_deposit_address ||
      process.env.CRYPTO_DEPOSIT_ADDRESS ||
      DEFAULT_PLATFORM_DEPOSIT_ADDRESS,
    usdtTokenContract: s.usdt_token_contract || process.env.USDT_TRON_CONTRACT_ADDRESS || DEFAULT_USDT_TRC20_CONTRACT,
    paymentInstructions: s.payment_instructions || null,
    maxRewardLevel: parseInt(s.max_reward_level, 10),
    minQualifiedReferrals: parseInt(s.min_qualified_referrals, 10),
    maxWithdrawalsPerDay: parseInt(s.max_withdrawals_per_day, 10),
    withdrawalCooldownMinutes: parseInt(s.withdrawal_cooldown_minutes, 10),
    cryptoPaymentExpiryMinutes: parseInt(s.crypto_payment_expiry_minutes || 30, 10),
    cryptoConfirmationRequirement: parseInt(s.crypto_confirmation_requirement || 19, 10),
    fxCacheTtlSeconds: parseInt(s.fx_cache_ttl_seconds || 300, 10),
    fxMaxStaleSeconds: parseInt(s.fx_max_stale_seconds || 86400, 10),
    fxRateKesPerUsdt: s.fx_rate_kes_per_usdt !== null && s.fx_rate_kes_per_usdt !== undefined ? String(s.fx_rate_kes_per_usdt) : null,
    fxRateSource: s.fx_rate_source || null,
    fxRateFetchedAt: s.fx_rate_fetched_at || null,
    fx: fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, demo: fx.demo, approximate: true } : null,
    legacyMinWithdrawal: s.min_withdrawal !== null && s.min_withdrawal !== undefined ? String(s.min_withdrawal) : null,
    legacyMinWithdrawalBalance: s.min_withdrawal_balance !== null && s.min_withdrawal_balance !== undefined ? String(s.min_withdrawal_balance) : null,
    updatedAt: s.updated_at,
  };
}

// GET /api/admin/settings
exports.getSettings = async (req, res) => {
  try {
    const [settings, fx] = await Promise.all([systemSettingsRepository.getSettings(), getKesRate()]);
    res.json({ success: true, settings: formatAdminSettings(settings, fx) });
  } catch (error) {
    logger.error('Admin getSettings error:', error);
    res.status(500).json({ success: false, message: 'Failed to load settings.' });
  }
};

// PATCH /api/admin/settings
exports.updateSettings = async (req, res) => {
  try {
    const body = req.body || {};
    const update = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

    const parseDecimalField = (key, { allowZero = false, nullable = false, minMicro = null }) => {
      if (!has(key)) return;
      const raw = body[key];
      if (raw === null || raw === '') {
        if (!nullable) throw new Error(`${key} cannot be empty.`);
        update[key] = null;
        return;
      }
      let micro;
      try {
        micro = parseUsdt(String(raw));
      } catch (_) {
        throw new Error(`${key} must be a valid decimal with up to 6 decimal places.`);
      }
      if (allowZero ? micro < 0n : micro <= 0n) {
        throw new Error(`${key} must be ${allowZero ? 'zero or positive' : 'greater than zero'}.`);
      }
      if (minMicro !== null && micro < minMicro) {
        throw new Error(`${key} cannot be less than ${formatUsdt(minMicro)} USDT.`);
      }
      update[key] = toUsdtString(micro);
    };

    const parseIntField = (key, min, max = Number.MAX_SAFE_INTEGER) => {
      if (!has(key)) return;
      const n = Number(body[key]);
      if (!Number.isInteger(n) || n < min || n > max) {
        throw new Error(`${key} must be an integer between ${min} and ${max}.`);
      }
      update[key] = n;
    };

    try {
      parseDecimalField('usdtEntryAmount', { allowZero: false, nullable: false });
      parseDecimalField('usdtLevel1Reward', { allowZero: true, nullable: false });
      parseDecimalField('usdtLevel2Reward', { allowZero: true, nullable: false });
      parseDecimalField('usdtMinWithdrawal', { allowZero: false, nullable: false, minMicro: parseUsdt('15.000000') });
      parseDecimalField('usdtWithdrawalFee', { allowZero: true, nullable: true });
      parseDecimalField('usdtMinWithdrawalBalance', { allowZero: true, nullable: true });
      parseDecimalField('usdtMaxDailyWithdrawal', { allowZero: false, nullable: true });
      parseIntField('maxRewardLevel', 0, 2);
      parseIntField('minQualifiedReferrals', 0, 1000);
      parseIntField('maxWithdrawalsPerDay', 1, 100);
      parseIntField('withdrawalCooldownMinutes', 0, 43200);
      parseIntField('cryptoPaymentExpiryMinutes', 5, 1440);
      parseIntField('cryptoConfirmationRequirement', 1, 500);
      parseIntField('fxCacheTtlSeconds', 30, 86400);
      parseIntField('fxMaxStaleSeconds', 60, 604800);

      if (has('usdtTokenContract')) {
        const contract = typeof body.usdtTokenContract === 'string' ? body.usdtTokenContract.trim() : '';
        const chk = validateTronAddress(contract);
        if (!chk.valid) throw new Error(`Invalid USDT TRC20 contract address: ${chk.reason}`);
        update.usdtTokenContract = contract;
      }

      if (has('platformDepositAddress')) {
        const addr = body.platformDepositAddress === null ? '' : String(body.platformDepositAddress).trim();
        if (!addr) {
          update.platformDepositAddress = null;
        } else {
          const chk = validateTronAddress(addr);
          if (!chk.valid) throw new Error(`Invalid platform TRON deposit address: ${chk.reason}`);
          const contractToCompare = update.usdtTokenContract || DEFAULT_USDT_TRC20_CONTRACT;
          if (addr === contractToCompare || addr === DEFAULT_USDT_TRC20_CONTRACT) {
            throw new Error('Platform deposit address cannot be the USDT token contract address.');
          }
          update.platformDepositAddress = addr;
        }
      }

      if (has('paymentInstructions')) {
        const text = body.paymentInstructions === null ? '' : String(body.paymentInstructions).trim();
        update.paymentInstructions = text ? text.slice(0, 2000) : null;
      }
    } catch (validationErr) {
      return res.status(400).json({ success: false, message: validationErr.message });
    }

    const adminId = req.user.id || req.user._id;
    const saved = await systemSettingsRepository.updateUsdtSettings(update, adminId);
    await logAction(adminId, 'UPDATE_SETTINGS', update, req.ip);
    const fx = await getKesRate();
    res.json({ success: true, message: 'Settings updated.', settings: formatAdminSettings(saved, fx) });
  } catch (error) {
    logger.error('Admin updateSettings error:', error);
    res.status(500).json({ success: false, message: 'Failed to update settings.' });
  }
};

// ---- Email Notification Logs & Retries (Admin) ------------------------------

function adminEmailView(row) {
  return {
    id: row.id,
    userId: row.user_id || null,
    userName: row.user_full_name || null,
    recipientEmail: row.recipient_email,
    notificationType: row.notification_type,
    subject: row.subject,
    referenceId: row.reference_id || null,
    status: row.status,
    provider: row.provider,
    providerMessageId: row.provider_message_id || null,
    errorMessage: row.error_message || null,
    attempts: parseInt(row.attempts || 0, 10),
    canRetry: row.can_retry !== false,
    replyTo: row.reply_to || null,
    lastAttemptAt: row.last_attempt_at || null,
    sentAt: row.sent_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

exports.getEmailNotifications = async (req, res) => {
  try {
    const { status = 'all', type = 'all', search = '', page = 1, limit = 20 } = req.query;
    const [result, counts] = await Promise.all([
      emailNotificationRepository.listForAdmin({ status, type, search, page, limit }),
      emailNotificationRepository.getStatusCounts(),
    ]);

    res.json({
      success: true,
      notifications: result.rows.map(adminEmailView),
      total: result.total,
      page: result.page,
      pages: result.pages,
      counts,
    });
  } catch (error) {
    logger.error('Admin getEmailNotifications error:', error);
    res.status(500).json({ success: false, message: 'Failed to load email notification logs.' });
  }
};

exports.getEmailNotificationDetail = async (req, res) => {
  try {
    if (!isValidUuid(req.params.notificationId)) {
      return res.status(400).json({ success: false, message: 'Invalid email notification ID.' });
    }
    const row = await emailNotificationRepository.findById(req.params.notificationId);
    if (!row) {
      return res.status(404).json({ success: false, message: 'Email notification record not found.' });
    }
    res.json({
      success: true,
      notification: {
        ...adminEmailView(row),
        templateData: row.template_data || {},
        idempotencyKey: row.idempotency_key,
      },
    });
  } catch (error) {
    logger.error('Admin getEmailNotificationDetail error:', error);
    res.status(500).json({ success: false, message: 'Failed to load email notification details.' });
  }
};

exports.retryEmailNotification = async (req, res) => {
  try {
    const { notificationId } = req.params;
    if (!isValidUuid(notificationId)) {
      return res.status(400).json({ success: false, message: 'Invalid email notification ID.' });
    }
    const adminId = req.user.id || req.user._id;
    const result = await emailService.retryNotification(notificationId);

    await logAction(
      adminId,
      'RETRY_EMAIL_NOTIFICATION',
      {
        notificationId,
        outcome: result.status,
        error: result.error || null,
      },
      req.ip,
      result.notification?.user_id || null
    );

    if (result.status !== 'sent') {
      return res.status(502).json({
        success: false,
        message: result.error || 'Email delivery retry failed.',
        notification: adminEmailView(result.notification),
      });
    }

    res.json({
      success: true,
      message: 'Email notification retried and delivered.',
      notification: adminEmailView(result.notification),
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    logger.error('Admin retryEmailNotification error:', error);
    res.status(500).json({ success: false, message: 'Failed to retry email notification.' });
  }
};

// ---- Customer Support Ticket Management (Admin) -----------------------------

function adminSupportTicketView(t) {
  return {
    id: t.id,
    ticketNumber: t.ticket_number,
    userId: t.user_id || null,
    name: t.name,
    email: t.email,
    category: t.category,
    categoryLabel: SUPPORT_CATEGORY_LABELS[t.category] || t.category,
    subject: t.subject,
    message: t.message,
    transactionReference: t.transaction_reference || null,
    status: t.status,
    adminNotes: t.admin_notes || null,
    assignedAdminId: t.assigned_admin_id || null,
    assignedAdminName: t.assigned_admin_name || null,
    resolvedAt: t.resolved_at || null,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  };
}

exports.getSupportTickets = async (req, res) => {
  try {
    const { status = 'all', category = 'all', search = '', page = 1, limit = 20 } = req.query;
    const [result, counts] = await Promise.all([
      supportTicketRepository.listForAdmin({ status, category, search, page, limit }),
      supportTicketRepository.getStatusCounts(),
    ]);

    res.json({
      success: true,
      tickets: result.rows.map(adminSupportTicketView),
      total: result.total,
      page: result.page,
      pages: result.pages,
      counts,
      supportEmail: getSupportEmail(),
    });
  } catch (error) {
    logger.error('Admin getSupportTickets error:', error);
    res.status(500).json({ success: false, message: 'Failed to load support tickets.' });
  }
};

exports.updateSupportTicket = async (req, res) => {
  try {
    const { ticketId } = req.params;
    if (!isValidUuid(ticketId)) {
      return res.status(400).json({ success: false, message: 'Invalid support ticket ID.' });
    }
    const { status, adminNotes } = req.body || {};
    const adminId = req.user.id || req.user._id;

    if (!['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid support ticket status.' });
    }

    const existing = await supportTicketRepository.findById(ticketId);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Support ticket not found.' });
    }

    const cleanNotes =
      adminNotes === undefined
        ? undefined
        : adminNotes === null
        ? null
        : String(adminNotes).trim().slice(0, 2000) || null;

    const updated = await supportTicketRepository.updateStatusAndNotes(ticketId, {
      status,
      adminNotes: cleanNotes,
      assignedAdminId: adminId,
    });

    if (existing.user_id && existing.status !== status) {
      try {
        await notificationRepository.create({
          userId: existing.user_id,
          type: 'support_ticket_updated',
          title: `Support Ticket ${existing.ticket_number} Updated`,
          message: `Your support inquiry "${existing.subject}" is now marked as ${status.replace('_', ' ')}.`,
          metadata: { ticketId: existing.id, ticketNumber: existing.ticket_number, status },
        });
      } catch (notifErr) {
        logger.warn(`Failed to create support update notification: ${notifErr.message}`);
      }
    }

    await logAction(
      adminId,
      'UPDATE_SUPPORT_TICKET',
      { ticketNumber: existing.ticket_number, previousStatus: existing.status, newStatus: status },
      req.ip,
      existing.user_id || null
    );

    res.json({
      success: true,
      message: 'Support ticket updated.',
      ticket: adminSupportTicketView(updated || existing),
    });
  } catch (error) {
    logger.error('Admin updateSupportTicket error:', error);
    res.status(500).json({ success: false, message: 'Failed to update support ticket.' });
  }
};
