const db = require('../db');
const { systemSettingsRepository } = require('../repositories');
const { getKesRate, describe } = require('../services/exchangeRate');
const { parseUsdt, toUsdtString } = require('../utils/money');
const {
  BSC_CHAIN_ID,
  BSC_NETWORK,
  BSC_USDT_DECIMALS,
  DEFAULT_BSC_USDT_CONTRACT,
} = require('../services/bscVerification');
const { validateBscAddress } = require('../utils/bscAddress');
const logger = require('../utils/logger');

const MIN_WITHDRAWAL_FLOOR_MICRO = parseUsdt('15.000000');

function fxView(fx) {
  return fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, demo: fx.demo, approximate: true } : null;
}

function getEffectiveMinWithdrawalStr(settings) {
  let configured = null;
  if (settings?.usdt_min_withdrawal !== null && settings?.usdt_min_withdrawal !== undefined) {
    try {
      configured = parseUsdt(String(settings.usdt_min_withdrawal));
    } catch (_) {}
  }
  const effective = configured !== null && configured > MIN_WITHDRAWAL_FLOOR_MICRO ? configured : MIN_WITHDRAWAL_FLOOR_MICRO;
  return toUsdtString(effective);
}

function isWithdrawalsEnabled() {
  const mode = process.env.PAYMENTS_MODE || 'manual';
  if (mode === 'production' && process.env.WITHDRAWALS_ENABLED === 'false') {
    return false;
  }
  return process.env.WITHDRAWALS_ENABLED !== 'false' || mode === 'demo';
}

// GET /api/wallet/config (public: fees and rewards are not secrets)
exports.getPublicConfig = async (req, res) => {
  try {
    const [s, fx] = await Promise.all([systemSettingsRepository.getSettings(), getKesRate()]);
    const effectiveMin = getEffectiveMinWithdrawalStr(s);
    res.json({
      success: true,
      accountingCurrency: 'USDT',
      network: BSC_NETWORK,
      networkName: 'BNB Smart Chain (BEP20)',
      chainId: BSC_CHAIN_ID,
      tokenDecimals: BSC_USDT_DECIMALS,
      paymentsMode: process.env.PAYMENTS_MODE || 'manual',
      withdrawalsEnabled: isWithdrawalsEnabled(),
      usdtTokenContract:
        s.bsc_usdt_contract ||
        process.env.BSC_USDT_CONTRACT_ADDRESS ||
        (s.usdt_token_contract && validateBscAddress(s.usdt_token_contract).valid ? s.usdt_token_contract : null) ||
        DEFAULT_BSC_USDT_CONTRACT,
      registrationFee: describe(s.usdt_entry_amount, fx),
      level1Reward: describe(s.usdt_level1_reward, fx),
      level2Reward: describe(s.usdt_level2_reward, fx),
      minWithdrawal: describe(effectiveMin, fx),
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
    const [fx, settings, lv, pend, comp, recent, legacy] = await Promise.all([
      getKesRate(),
      systemSettingsRepository.getSettings(),
      db.query(
        `SELECT r.level, COALESCE(SUM(wt.amount),0) AS total
         FROM wallet_transactions wt JOIN referrals r ON r.id = wt.related_commission_id
         WHERE wt.user_id = $1 AND wt.type = 'referral_reward' AND wt.currency = 'USDT' AND wt.status = 'completed'
         GROUP BY r.level`,
        [u.id]
      ),
      db.query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM withdrawals
         WHERE user_id = $1 AND status IN ('pending', 'approved', 'processing') AND currency = 'USDT'`,
        [u.id]
      ),
      db.query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM withdrawals
         WHERE user_id = $1 AND status IN ('paid', 'processed') AND currency = 'USDT'`,
        [u.id]
      ),
      db.query(
        `SELECT id, type, amount, currency, description, status, balance_after, created_at
         FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
        [u.id]
      ),
      db.query(`SELECT 1 FROM wallet_transactions WHERE user_id = $1 AND currency = 'KES' LIMIT 1`, [u.id]),
    ]);

    const byLevel = Object.fromEntries(lv.rows.map((r) => [r.level, r.total]));
    const effectiveMinStr = getEffectiveMinWithdrawalStr(settings);
    const effectiveMinMicro = parseUsdt(effectiveMinStr);
    const balanceMicro = parseUsdt(String(u.wallet_balance || '0'));
    const minRefs = parseInt(settings.min_qualified_referrals, 10) || 0;
    const userRefs = parseInt(u.qualified_referrals_count, 10) || 0;
    const activeWdCount = parseInt(pend.rows[0].count, 10) || 0;
    const isAdmin = u.role === 'admin';
    const withdrawalsEnabled = isWithdrawalsEnabled();

    const reasons = [];
    if (!withdrawalsEnabled) reasons.push('Withdrawals are currently disabled by platform administrators.');
    if (!isAdmin) {
      if (u.accountStatus !== 'active' || !u.isPaid) reasons.push('Your account must be activated before withdrawing.');
      if (userRefs < minRefs) reasons.push(`You need at least ${minRefs} qualified referrals (${userRefs}/${minRefs} completed).`);
      if (balanceMicro < effectiveMinMicro) reasons.push(`Minimum withdrawal is 15.00 USDT (your available balance is ${Number(u.wallet_balance || 0).toFixed(2)} USDT).`);
      if (settings.usdt_min_withdrawal_balance !== null && settings.usdt_min_withdrawal_balance !== undefined) {
        const minBalMicro = parseUsdt(String(settings.usdt_min_withdrawal_balance));
        if (balanceMicro < minBalMicro) reasons.push(`A minimum wallet balance of ${Number(settings.usdt_min_withdrawal_balance).toFixed(2)} USDT is required.`);
      }
    }
    const payoutCheck = u.payoutAddress ? validateBscAddress(u.payoutAddress) : { valid: false };
    if (!u.payoutAddress) {
      reasons.push('Save your BNB Smart Chain (BEP20) USDT payout address first.');
    } else if (!payoutCheck.valid) {
      reasons.push('Update your payout address to a valid BNB Smart Chain (BEP20) 0x wallet address.');
    }
    if (activeWdCount > 0) reasons.push('You already have an active withdrawal request in progress.');

    res.json({
      success: true,
      accountingCurrency: 'USDT',
      accountStatus: u.accountStatus,
      payoutAddress: u.payoutAddress || null,
      withdrawalsEnabled,
      minWithdrawal: describe(effectiveMinStr, fx),
      balance: describe(String(u.wallet_balance), fx),
      totalEarned: describe(String(u.total_earned), fx),
      totalWithdrawn: describe(String(u.total_withdrawn), fx),
      pendingWithdrawals: { ...describe(String(pend.rows[0].total), fx), count: activeWdCount },
      completedWithdrawals: { ...describe(String(comp.rows[0].total), fx), count: parseInt(comp.rows[0].count, 10) },
      level1Earnings: describe(String(byLevel[1] || '0'), fx),
      level2Earnings: describe(String(byLevel[2] || '0'), fx),
      withdrawalEligibility: {
        canWithdraw: reasons.length === 0,
        reasons,
        minWithdrawalUsdt: effectiveMinStr,
        minQualifiedReferrals: minRefs,
        qualifiedReferralsCount: userRefs,
      },
      recentTransactions: recent.rows.map((t) => ({
        id: t.id,
        type: t.type,
        currency: t.currency,
        status: t.status,
        description: t.description,
        createdAt: t.created_at,
        amount: {
          ...describe(String(t.amount).replace('-', ''), t.currency === 'USDT' ? fx : null),
          negative: String(t.amount).startsWith('-'),
        },
      })),
      hasLegacyKesHistory: legacy.rows.length > 0,
      fx: fxView(fx),
    });
  } catch (error) {
    logger.error('Wallet summary error:', error);
    res.status(500).json({ success: false, message: 'Failed to load wallet.' });
  }
};
