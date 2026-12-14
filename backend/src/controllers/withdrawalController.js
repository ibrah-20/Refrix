const db = require('../db');
const {
  userRepository,
  withdrawalRepository,
  systemSettingsRepository,
  walletTransactionRepository,
  notificationRepository,
} = require('../repositories');
const { requireUsdtSetting, SettingNotConfiguredError } = require('../services/pricing');
const { getUsdtCompanyAccounting } = require('../services/accounting');
const { getKesRate, describe } = require('../services/exchangeRate');
const { parseUsdt, toUsdtString, formatUsdt } = require('../utils/money');
const { validateTronAddress } = require('../utils/tronAddress');
const logger = require('../utils/logger');

const fail = (code, message, status = 400) => Object.assign(new Error(code), { code, userMessage: message, status });

/**
 * USDT (TRC20) withdrawal request. Recorded as PENDING only: no automated on-chain payout exists.
 * All amounts are BigInt micro-USDT; balances are debited under a row lock.
 */
exports.requestWithdrawal = async (req, res) => {
  try {
    const user = req.user;
    const userId = user.id;

    // Real-money guard: outside demo mode, requests are refused unless explicitly enabled.
    if ((process.env.PAYMENTS_MODE || 'demo') !== 'demo' && process.env.WITHDRAWALS_ENABLED !== 'true') {
      return res.status(403).json({ success: false, message: 'Withdrawals are currently disabled.' });
    }

    let reqMicro;
    try { reqMicro = parseUsdt(req.body.amount); } catch (_) {
      return res.status(400).json({ success: false, message: 'Enter a valid USDT amount (up to 6 decimals).' });
    }
    if (reqMicro <= 0n) return res.status(400).json({ success: false, message: 'Amount must be greater than zero.' });

    const settings = await systemSettingsRepository.getSettings();
    const minWithdrawal = parseUsdt(requireUsdtSetting(settings, 'usdt_min_withdrawal')); // throws if not approved yet
    if (reqMicro < minWithdrawal) {
      return res.status(400).json({ success: false, message: `Minimum withdrawal is ${formatUsdt(minWithdrawal)} USDT.` });
    }
    const feeMicro = settings.usdt_withdrawal_fee !== null ? parseUsdt(String(settings.usdt_withdrawal_fee)) : null;
    if (feeMicro !== null && reqMicro <= feeMicro) {
      return res.status(400).json({ success: false, message: `Amount must exceed the network fee of ${formatUsdt(feeMicro)} USDT.` });
    }

    const isAdmin = user.role === 'admin';
    const maxPerDay = parseInt(settings.max_withdrawals_per_day, 10);
    const minReferrals = parseInt(settings.min_qualified_referrals, 10);
    const minBalance = settings.usdt_min_withdrawal_balance !== null ? parseUsdt(String(settings.usdt_min_withdrawal_balance)) : null;
    const maxDaily = settings.usdt_max_daily_withdrawal !== null ? parseUsdt(String(settings.usdt_max_daily_withdrawal)) : null;

    const withdrawal = await db.withTransaction(async (client) => {
      const locked = await userRepository.findByIdForUpdate(userId, client); // serialises concurrent requests per user
      if (!locked) throw fail('USER_NOT_FOUND', 'User not found.', 404);

      const address = locked.payout_address;
      if (!address) throw fail('PAYOUT_ADDRESS_REQUIRED', 'Set your TRON (TRC20) payout address first.');
      if (!validateTronAddress(address).valid) throw fail('PAYOUT_ADDRESS_INVALID', 'Your payout address is invalid. Update it first.');

      const balance = parseUsdt(String(locked.wallet_balance));

      if (!isAdmin) {
        if (!locked.is_paid || parseInt(locked.qualified_referrals_count, 10) < minReferrals) {
          throw fail('NOT_ELIGIBLE', `Cannot withdraw yet. You need at least ${minReferrals} qualified referrals.`);
        }
        if (minBalance !== null && balance < minBalance) {
          throw fail('MIN_BALANCE', `A balance of at least ${formatUsdt(minBalance)} USDT is required to withdraw.`);
        }
      }

      const existing = await withdrawalRepository.findByUser(userId, 50, client);
      if (existing.some((w) => w.status === 'pending')) throw fail('PENDING_WITHDRAWAL_EXISTS', 'You have a pending withdrawal request.');

      const daily = await withdrawalRepository.getDailyWithdrawalStats(userId, client);
      if (daily.dailyCount + 1 > maxPerDay) throw fail('MAX_DAILY_WITHDRAWALS_EXCEEDED', 'Maximum daily withdrawal count reached.');
      if (maxDaily !== null) {
        const used = parseUsdt(String(daily.dailyTotalExact));
        if (used + reqMicro > maxDaily) throw fail('MAX_DAILY_AMOUNT_EXCEEDED', 'Maximum daily withdrawal amount exceeded.');
      }

      // Funding: members use their referral wallet; admins may also draw on company revenue (existing dual-fund rule).
      let fromReferral = reqMicro;
      let fromCompany = 0n;
      if (isAdmin) {
        const acct = await getUsdtCompanyAccounting(client);
        if (reqMicro > balance + acct.companyRevenueBalanceMicro) throw fail('INSUFFICIENT_BUSINESS_FUNDS', 'Insufficient total business funds available.');
        fromReferral = reqMicro <= balance ? reqMicro : balance;
        fromCompany = reqMicro - fromReferral;
      } else if (reqMicro > balance) {
        throw fail('INSUFFICIENT_BALANCE', 'Insufficient wallet balance.');
      }

      let updated = locked;
      if (fromReferral > 0n) {
        updated = await userRepository.updateWalletBalance(userId, toUsdtString(-fromReferral), 0, 0, client);
      }

      const w = await withdrawalRepository.create({
        userId, amount: toUsdtString(reqMicro), rail: 'usdt_trc20', currency: 'USDT', payoutAddressSnapshot: address,
        status: 'pending', sourceReferralAmount: toUsdtString(fromReferral), sourceCompanyAmount: toUsdtString(fromCompany),
        networkFee: feeMicro !== null ? toUsdtString(feeMicro) : null,
      }, client);

      await walletTransactionRepository.create({
        userId, type: 'withdrawal', amount: toUsdtString(-fromReferral),
        description: isAdmin
          ? `Admin business withdrawal (Referral: ${formatUsdt(fromReferral)} USDT, Company: ${formatUsdt(fromCompany)} USDT)`
          : 'USDT withdrawal request created',
        reference: `wd_${w.id}`, status: 'pending', balanceAfter: updated.wallet_balance, currency: 'USDT', relatedWithdrawalId: w.id,
      }, client);

      await notificationRepository.create({
        userId, type: 'withdrawal_requested', title: 'Withdrawal Requested',
        message: `Your withdrawal request of ${formatUsdt(reqMicro)} USDT (TRC20) has been received.`,
        metadata: { withdrawalId: w.id, amount: toUsdtString(reqMicro) },
      }, client);
      return w;
    });

    const fx = await getKesRate();
    res.status(201).json({
      success: true,
      message: 'Withdrawal request submitted. It is pending admin approval.',
      withdrawal: withdrawalView(withdrawal, fx),
    });
  } catch (error) {
    if (error.code && error.userMessage) return res.status(error.status).json({ success: false, code: error.code, message: error.userMessage });
    if (error instanceof SettingNotConfiguredError) return res.status(503).json({ success: false, code: error.code, message: 'Withdrawals are not available yet: the minimum withdrawal has not been configured.' });
    logger.error('Withdrawal request error:', error);
    res.status(500).json({ success: false, message: 'Withdrawal request failed.' });
  }
};

function withdrawalView(w, fx) {
  const fee = w.network_fee !== null && w.network_fee !== undefined ? parseUsdt(String(w.network_fee)) : null;
  const gross = parseUsdt(String(w.amount));
  return {
    id: w.id,
    _id: w.id,
    user: w.user_id,
    currency: w.currency,
    rail: w.rail,
    network: w.rail === 'usdt_trc20' ? 'TRC20' : null,
    amount: describe(String(w.amount), w.currency === 'USDT' ? fx : null),
    fee: fee !== null ? describe(toUsdtString(fee), fx) : null,
    netAmount: describe(toUsdtString(fee !== null ? gross - fee : gross), fx),
    payoutAddress: w.payout_address_snapshot || null,
    phoneNumber: w.phone_number || null, // legacy rows only
    status: w.status,
    txHash: w.tx_hash || null,
    adminNote: w.admin_note,
    processedAt: w.processed_at,
    createdAt: w.created_at,
  };
}
exports.withdrawalView = withdrawalView;

exports.getMyWithdrawals = async (req, res) => {
  try {
    const fx = await getKesRate();
    const raw = await withdrawalRepository.findByUser(req.user.id, 50);
    res.json({ success: true, withdrawals: raw.map((w) => withdrawalView(w, fx)) });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch withdrawals.' });
  }
};
