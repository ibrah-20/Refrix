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
} = require('../repositories');
const logger = require('../utils/logger');
const { getUsdtCompanyAccounting } = require('../services/accounting');
const { getKesRate, describe } = require('../services/exchangeRate');
const { parseUsdt, toUsdtString, formatUsdt } = require('../utils/money');

const logAction = async (adminId, action, details, ip, targetUserId = null, targetWithdrawalId = null) => {
  try {
    await adminLogRepository.create({
      adminId,
      action,
      details,
      ipAddress: ip,
      targetUserId,
      targetWithdrawalId,
    });
  } catch (err) {
    logger.error('Failed to log admin action:', err);
  }
};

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
      recentTxRes,
      adminUserRes,
      adminPendingRefRes,
    ] = await Promise.all([
      db.query("SELECT COUNT(*) FROM users WHERE role = 'user'"),
      db.query("SELECT COUNT(*) FROM users WHERE role = 'user' AND is_paid = true"),
      db.query("SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS gross FROM transactions WHERE type = 'registration' AND status = 'completed' AND rail = 'usdt_trc20'"),
      db.query("SELECT COALESCE(SUM(wt.amount), 0) AS total FROM wallet_transactions wt JOIN referrals r ON r.id = wt.related_commission_id WHERE wt.type = 'referral_reward' AND wt.currency = 'USDT' AND wt.status = 'completed' AND r.level = 1"),
      db.query("SELECT COALESCE(SUM(wt.amount), 0) AS total FROM wallet_transactions wt JOIN referrals r ON r.id = wt.related_commission_id WHERE wt.type = 'referral_reward' AND wt.currency = 'USDT' AND wt.status = 'completed' AND r.level = 2"),
      db.query("SELECT COUNT(*) FROM withdrawals WHERE status = 'pending'"),
      db.query("SELECT COALESCE(SUM(amount), 0) AS total FROM withdrawals WHERE status IN ('approved', 'processed') AND currency = 'USDT'"),
      db.query("SELECT COUNT(*) FROM users WHERE is_suspicious = true"),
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
    ]);

    const totalUsers = parseInt(totalUsersRes.rows[0].count, 10);
    const paidUsers = parseInt(paidUsersRes.rows[0].count, 10);
    const successfulRegistrations = parseInt(regTxsRes.rows[0].count, 10);
    const fx = await getKesRate();
    const acct = await getUsdtCompanyAccounting();
    const D = (v) => describe(String(v), fx); // { usdt, kesApprox } (KES is display-only)
    const grossRevenue = String(regTxsRes.rows[0].gross);

    const totalLevel1Commissions = String(l1CommRes.rows[0].total);
    const totalLevel2Commissions = String(l2CommRes.rows[0].total);

    const companyRevenueGenerated = acct.companyRevenueGenerated;
    const companyRevenueWithdrawn = acct.companyRevenueWithdrawn;
    const companyRevenueBalance = acct.companyRevenueBalance;

    const pendingWithdrawals = parseInt(pendingWdRes.rows[0].count, 10);
    const totalWithdrawals = String(totalWdRes.rows[0].total);
    const suspiciousAccounts = parseInt(suspiciousRes.rows[0].count, 10);

    const adminUser = adminUserRes;
    const adminReferralEarnings = adminUser ? String(adminUser.total_earned) : '0';
    const adminReferralWalletBalance = adminUser ? String(adminUser.wallet_balance) : '0';
    const adminReferralWithdrawals = adminUser ? String(adminUser.total_withdrawn) : '0';

    const totalBusinessFunds = toUsdtString(parseUsdt(adminReferralWalletBalance) + parseUsdt(companyRevenueBalance));

    const baseUrl = process.env.FRONTEND_URL || 'https://refrix.com';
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
        totalRevenue: D(grossRevenue), // backward compatibility
        pendingWithdrawals,
        totalWithdrawals: D(totalWithdrawals),
        suspiciousAccounts,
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

    await logAction(adminId, 'UNBAN_USER', {}, req.ip, userId);

    res.json({ success: true, message: `User ${user.email} unbanned.` });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to unban user.' });
  }
};

// Get pending withdrawals
exports.getWithdrawals = async (req, res) => {
  try {
    const { status = 'pending', page = 1, limit = 20 } = req.query;
    const limitNum = parseInt(limit, 10);
    const offset = (parseInt(page, 10) - 1) * limitNum;

    const countRes = await db.query('SELECT COUNT(*) FROM withdrawals WHERE status = $1', [status]);
    const total = parseInt(countRes.rows[0].count, 10);

    const withdrawalsRes = await db.query(
      `
      SELECT w.*, u.full_name, u.email, u.phone, u.wallet_balance
      FROM withdrawals w
      JOIN users u ON w.user_id = u.id
      WHERE w.status = $1
      ORDER BY w.created_at ASC
      LIMIT $2 OFFSET $3
    `,
      [status, limitNum, offset]
    );

    const fxW = await getKesRate();
    const withdrawals = withdrawalsRes.rows.map((w) => ({
      id: w.id,
      _id: w.id,
      amount: describe(String(w.amount), w.currency === 'USDT' ? fxW : null),
      currency: w.currency,
      rail: w.rail,
      payoutAddress: w.payout_address_snapshot || null,
      networkFee: w.network_fee !== null ? describe(String(w.network_fee), fxW) : null,
      txHash: w.tx_hash || null,
      phoneNumber: w.phone_number, // legacy rows only
      status: w.status,
      adminNote: w.admin_note,
      processedAt: w.processed_at,
      createdAt: w.created_at,
      user: {
        id: w.user_id,
        fullName: w.full_name,
        email: w.email,
        phone: w.phone,
        walletBalance: describe(String(w.wallet_balance), fxW),
      },
    }));

    res.json({ success: true, withdrawals, total });
  } catch (error) {
    logger.error('Admin getWithdrawals error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch withdrawals.' });
  }
};

// Approve withdrawal
exports.approveWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const { txHash } = req.body;
    const adminId = req.user.id || req.user._id;

    // A withdrawal is only marked completed with the on-chain tx hash of the outgoing USDT transfer.
    // NOTE: the hash is admin-attested; Refrix cannot verify it on-chain until a provider is integrated.
    if (typeof txHash !== 'string' || !/^[0-9a-fA-F]{64}$/.test(txHash.trim())) {
      return res.status(400).json({ success: false, message: 'A valid 64-hex-character TRON transaction hash (txHash) is required to complete a withdrawal.' });
    }

    await db.withTransaction(async (client) => {
      const withdrawal = await withdrawalRepository.findByIdForUpdate(withdrawalId, client);
      if (!withdrawal) {
        throw new Error('WITHDRAWAL_NOT_FOUND');
      }
      if (withdrawal.status !== 'pending') {
        throw new Error('WITHDRAWAL_ALREADY_PROCESSED');
      }

      await withdrawalRepository.updateStatus(
        withdrawalId,
        'approved',
        adminId,
        null,
        null,
        client,
        txHash.trim().toLowerCase()
      );

      // Total withdrawn delta = +amount (exact string, no float)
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
          type: 'withdrawal_completed',
          title: 'Withdrawal Approved',
          message: `Your withdrawal of ${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency} has been sent. Tx: ${txHash.trim()}`,
          metadata: { withdrawalId, amount: String(withdrawal.amount), txHash: txHash.trim() },
        },
        client
      );

      await logAction(adminId, 'APPROVE_WITHDRAWAL', { amount: String(withdrawal.amount), txHash: txHash.trim() }, req.ip, withdrawal.user_id, withdrawalId);
    });

    res.json({ success: true, message: 'Withdrawal approved.' });
  } catch (error) {
    if (error.message === 'WITHDRAWAL_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (error.message === 'WITHDRAWAL_ALREADY_PROCESSED') {
      return res.status(400).json({ success: false, message: 'Withdrawal already processed.' });
    }
    if (error.code === '23505') {
      return res.status(400).json({ success: false, message: 'This transaction hash has already been recorded for another withdrawal.' });
    }
    logger.error('Approve withdrawal error:', error);
    res.status(500).json({ success: false, message: 'Failed to approve withdrawal.' });
  }
};

// Reject withdrawal
exports.rejectWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const { reason } = req.body;
    const adminId = req.user.id || req.user._id;

    await db.withTransaction(async (client) => {
      const withdrawal = await withdrawalRepository.findByIdForUpdate(withdrawalId, client);
      if (!withdrawal) {
        throw new Error('WITHDRAWAL_NOT_FOUND');
      }
      if (withdrawal.status !== 'pending') {
        throw new Error('WITHDRAWAL_ALREADY_PROCESSED');
      }

      // Refund wallet: only refund the portion that was deducted from wallet_balance (source_referral_amount)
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

      await withdrawalRepository.updateStatus(withdrawalId, 'rejected', adminId, reason || null, null, client);

      await client.query(
        `UPDATE wallet_transactions
         SET status = 'reversed', updated_at = NOW()
         WHERE related_withdrawal_id = $1 AND type = 'withdrawal' AND status = 'pending'`,
        [withdrawalId]
      );

      // Ledger refund record
      await walletTransactionRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'refund',
          amount: refundWalletAmount,
          description: `Withdrawal rejected: ${reason || 'Admin rejected'}`,
          reference: `refund_wd_${withdrawalId}`,
          status: 'completed',
          balanceAfter: updatedUser ? updatedUser.wallet_balance : '0',
          currency: withdrawal.currency || 'KES',
          relatedWithdrawalId: withdrawalId,
        },
        client
      );

      await logAction(adminId, 'REJECT_WITHDRAWAL', { reason }, req.ip, withdrawal.user_id, withdrawalId);

      await notificationRepository.create(
        {
          userId: withdrawal.user_id,
          type: 'withdrawal_failed',
          title: 'Withdrawal Rejected',
          message: `Your withdrawal request of ${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'} was rejected and refunded. Reason: ${reason || 'Admin rejected'}`,
          metadata: { withdrawalId, amount: String(withdrawal.amount), reason },
        },
        client
      );
    });

    res.json({ success: true, message: 'Withdrawal rejected and amount refunded to wallet.' });
  } catch (error) {
    if (error.message === 'WITHDRAWAL_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (error.message === 'WITHDRAWAL_ALREADY_PROCESSED') {
      return res.status(400).json({ success: false, message: 'Withdrawal already processed.' });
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
    usdtMinWithdrawal: fmtOpt(s.usdt_min_withdrawal),
    usdtWithdrawalFee: fmtOpt(s.usdt_withdrawal_fee),
    usdtMinWithdrawalBalance: fmtOpt(s.usdt_min_withdrawal_balance),
    usdtMaxDailyWithdrawal: fmtOpt(s.usdt_max_daily_withdrawal),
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
    // Read-only legacy KES columns preserved for reference only (never used as USDT defaults)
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

    const parseDecimalField = (key, { allowZero = false, nullable = false }) => {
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
      parseDecimalField('usdtMinWithdrawal', { allowZero: false, nullable: true });
      parseDecimalField('usdtWithdrawalFee', { allowZero: true, nullable: true });
      parseDecimalField('usdtMinWithdrawalBalance', { allowZero: true, nullable: true });
      parseDecimalField('usdtMaxDailyWithdrawal', { allowZero: false, nullable: true });
      parseIntField('maxRewardLevel', 0, 2); // never allow a 3rd reward level
      parseIntField('minQualifiedReferrals', 0, 1000);
      parseIntField('maxWithdrawalsPerDay', 1, 100);
      parseIntField('withdrawalCooldownMinutes', 0, 43200);
      parseIntField('cryptoPaymentExpiryMinutes', 5, 1440);
      parseIntField('cryptoConfirmationRequirement', 1, 500);
      parseIntField('fxCacheTtlSeconds', 30, 86400);
      parseIntField('fxMaxStaleSeconds', 60, 604800);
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


