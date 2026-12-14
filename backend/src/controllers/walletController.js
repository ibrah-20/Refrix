const db = require('../db');
const { systemSettingsRepository, withdrawalRepository } = require('../repositories');
const { getKesRate, describe } = require('../services/exchangeRate');
const { formatUsdt } = require('../utils/money');
const logger = require('../utils/logger');

const nn = (v) => (v === null || v === undefined ? null : formatUsdt(String(v)));

function fxView(fx) {
  return fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, demo: fx.demo, approximate: true } : null;
}

// GET /api/wallet/config  (public: fees and rewards are not secrets)
exports.getPublicConfig = async (req, res) => {
  try {
    const [s, fx] = await Promise.all([systemSettingsRepository.getSettings(), getKesRate()]);
    res.json({
      success: true,
      accountingCurrency: 'USDT',
      network: 'TRC20',
      paymentsMode: process.env.PAYMENTS_MODE || 'demo',
      registrationFee: describe(s.usdt_entry_amount, fx),
      level1Reward: describe(s.usdt_level1_reward, fx),
      level2Reward: describe(s.usdt_level2_reward, fx),
      minWithdrawal: describe(s.usdt_min_withdrawal, fx), // null until owner approves
      withdrawalFee: describe(s.usdt_withdrawal_fee, fx),
      minWithdrawalBalance: describe(s.usdt_min_withdrawal_balance, fx),
      minQualifiedReferrals: parseInt(s.min_qualified_referrals, 10),
      fx: fxView(fx),
    });
  } catch (error) {
    logger.error('Public config error:', error);
    res.status(500).json({ success: false, message: 'Failed to load configuration.' });
  }
};

// GET /api/wallet/summary
exports.getSummary = async (req, res) => {
  try {
    const u = req.user;
    const [fx, lv, pend, recent, legacy] = await Promise.all([
      getKesRate(),
      db.query(
        `SELECT r.level, COALESCE(SUM(wt.amount),0) AS total
         FROM wallet_transactions wt JOIN referrals r ON r.id = wt.related_commission_id
         WHERE wt.user_id = $1 AND wt.type = 'referral_reward' AND wt.currency = 'USDT' AND wt.status = 'completed'
         GROUP BY r.level`, [u.id]),
      db.query(`SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count FROM withdrawals
                WHERE user_id = $1 AND status = 'pending' AND currency = 'USDT'`, [u.id]),
      db.query(`SELECT id, type, amount, currency, description, status, balance_after, created_at
                FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`, [u.id]),
      db.query(`SELECT 1 FROM wallet_transactions WHERE user_id = $1 AND currency = 'KES' LIMIT 1`, [u.id]),
    ]);
    const byLevel = Object.fromEntries(lv.rows.map((r) => [r.level, r.total]));
    res.json({
      success: true,
      accountingCurrency: 'USDT',
      balance: describe(String(u.wallet_balance), fx),            // KES part is display only
      totalEarned: describe(String(u.total_earned), fx),
      totalWithdrawn: describe(String(u.total_withdrawn), fx),
      pendingWithdrawals: { ...describe(String(pend.rows[0].total), fx), count: parseInt(pend.rows[0].count, 10) },
      level1Earnings: describe(String(byLevel[1] || '0'), fx),
      level2Earnings: describe(String(byLevel[2] || '0'), fx),
      recentTransactions: recent.rows.map((t) => ({
        id: t.id, type: t.type, currency: t.currency, status: t.status, description: t.description, createdAt: t.created_at,
        amount: { ...describe(String(t.amount).replace('-', ''), t.currency === 'USDT' ? fx : null), negative: String(t.amount).startsWith('-') },
      })),
      hasLegacyKesHistory: legacy.rows.length > 0,
      fx: fxView(fx),
    });
  } catch (error) {
    logger.error('Wallet summary error:', error);
    res.status(500).json({ success: false, message: 'Failed to load wallet.' });
  }
};
