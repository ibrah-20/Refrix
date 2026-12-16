const db = require('../db');
const {
  userRepository,
  withdrawalRepository,
  systemSettingsRepository,
  walletTransactionRepository,
  notificationRepository,
} = require('../repositories');
const { SettingNotConfiguredError } = require('../services/pricing');
const { getUsdtCompanyAccounting } = require('../services/accounting');
const { getKesRate, describe } = require('../services/exchangeRate');
const {
  BSC_CHAIN_ID,
  BSC_NETWORK,
  DEFAULT_BSC_USDT_CONTRACT,
  getExplorerUrl,
} = require('../services/bscVerification');
const { parseUsdt, toUsdtString, formatUsdt } = require('../utils/money');
const { validateBscAddress } = require('../utils/bscAddress');
const emailService = require('../services/emailService');
const logger = require('../utils/logger');

const MIN_USDT_WITHDRAWAL_MICRO = parseUsdt('15.000000'); // Mandatory $15 USDT minimum

const fail = (code, message, status = 400) => Object.assign(new Error(code), { code, userMessage: message, status });

function resolveMinWithdrawalMicro(settings) {
  let configured = null;
  if (settings && settings.usdt_min_withdrawal !== null && settings.usdt_min_withdrawal !== undefined) {
    try {
      configured = parseUsdt(String(settings.usdt_min_withdrawal));
    } catch (_) {}
  }
  return configured !== null && configured > MIN_USDT_WITHDRAWAL_MICRO ? configured : MIN_USDT_WITHDRAWAL_MICRO;
}

/**
 * USDT (BEP20 — BNB Smart Chain) withdrawal request. Recorded as PENDING only;
 * admin reviews, marks processing, sends on-chain BEP20 USDT, and verifies TXID to mark Paid.
 * All amounts are BigInt micro-USDT; balances are reserved atomically under a row lock.
 */
exports.requestWithdrawal = async (req, res) => {
  try {
    const user = req.user;
    const userId = user.id;

    // Respect kill-switch when WITHDRAWALS_ENABLED=false outside demo mode
    const mode = process.env.PAYMENTS_MODE || 'manual';
    if (process.env.WITHDRAWALS_ENABLED === 'false' && mode !== 'demo') {
      return res.status(403).json({ success: false, code: 'WITHDRAWALS_DISABLED', message: 'Withdrawals are currently disabled.' });
    }

    if (user.role !== 'admin' && (user.accountStatus !== 'active' || !user.isPaid)) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_NOT_ACTIVATED',
        message: 'Your account must be activated before requesting a withdrawal.',
      });
    }

    const reqNetwork = req.body && req.body.network !== undefined && req.body.network !== null
      ? String(req.body.network).trim().toUpperCase()
      : '';
    const reqRail = req.body && req.body.rail !== undefined && req.body.rail !== null
      ? String(req.body.rail).trim().toLowerCase()
      : '';
    if ((reqNetwork && reqNetwork !== 'BEP20') || (reqRail && reqRail !== 'usdt_bep20')) {
      return res.status(400).json({
        success: false,
        code: 'NETWORK_NOT_SUPPORTED',
        message: 'Only BNB Smart Chain (BEP20) withdrawals are supported. TRON (TRC20) has been retired.',
      });
    }

    const idempotencyKey =
      (req.headers['idempotency-key'] && String(req.headers['idempotency-key']).trim().slice(0, 128)) ||
      (req.body.idempotencyKey && String(req.body.idempotencyKey).trim().slice(0, 128)) ||
      null;

    if (idempotencyKey) {
      const existingByKey = await withdrawalRepository.findByIdempotencyKey(userId, idempotencyKey);
      if (existingByKey) {
        const fx = await getKesRate();
        return res.status(200).json({
          success: true,
          idempotentReplay: true,
          message: 'Withdrawal request already recorded.',
          withdrawal: withdrawalView(existingByKey, fx),
        });
      }
    }

    let reqMicro;
    try {
      reqMicro = parseUsdt(req.body.amount);
    } catch (_) {
      return res.status(400).json({ success: false, message: 'Enter a valid USDT amount (up to 6 decimals).' });
    }
    if (reqMicro <= 0n) return res.status(400).json({ success: false, message: 'Amount must be greater than zero.' });

    const settings = await systemSettingsRepository.getSettings();
    const minWithdrawal = resolveMinWithdrawalMicro(settings);
    if (reqMicro < minWithdrawal) {
      return res.status(400).json({
        success: false,
        code: 'BELOW_MINIMUM_WITHDRAWAL',
        message: `Minimum withdrawal is ${formatUsdt(minWithdrawal)} USDT.`,
      });
    }

    const feeMicro = settings.usdt_withdrawal_fee !== null && settings.usdt_withdrawal_fee !== undefined
      ? parseUsdt(String(settings.usdt_withdrawal_fee))
      : null;
    if (feeMicro !== null && reqMicro <= feeMicro) {
      return res.status(400).json({
        success: false,
        code: 'AMOUNT_TOO_LOW_FOR_FEE',
        message: `Amount must exceed the network fee of ${formatUsdt(feeMicro)} USDT.`,
      });
    }

    const isAdmin = user.role === 'admin';
    const maxPerDay = parseInt(settings.max_withdrawals_per_day, 10) || 3;
    const minReferrals = parseInt(settings.min_qualified_referrals, 10) || 0;
    const minBalance = settings.usdt_min_withdrawal_balance !== null && settings.usdt_min_withdrawal_balance !== undefined
      ? parseUsdt(String(settings.usdt_min_withdrawal_balance))
      : null;
    const maxDaily = settings.usdt_max_daily_withdrawal !== null && settings.usdt_max_daily_withdrawal !== undefined
      ? parseUsdt(String(settings.usdt_max_daily_withdrawal))
      : null;

    const outcome = await db.withTransaction(async (client) => {
      const locked = await userRepository.findByIdForUpdate(userId, client); // serializes concurrent requests per user
      if (!locked) throw fail('USER_NOT_FOUND', 'User not found.', 404);

      if (idempotencyKey) {
        const replay = await withdrawalRepository.findByIdempotencyKey(userId, idempotencyKey, client);
        if (replay) return { withdrawal: replay, replay: true };
      }

      const address = locked.payout_address;
      if (!address) throw fail('PAYOUT_ADDRESS_REQUIRED', 'Set your BNB Smart Chain (BEP20) payout address first.');
      const addrCheck = validateBscAddress(address);
      if (!addrCheck.valid) {
        throw fail(
          'PAYOUT_ADDRESS_UPDATE_REQUIRED',
          'Your saved payout address is not a valid BNB Smart Chain (BEP20) address. Please update your withdrawal wallet address.'
        );
      }
      const checksumAddress = addrCheck.normalized;

      const balance = parseUsdt(String(locked.wallet_balance));

      if (!isAdmin) {
        if (!locked.is_paid || locked.account_status !== 'active') {
          throw fail('ACCOUNT_NOT_ACTIVATED', 'Your account must be activated before requesting a withdrawal.', 403);
        }
        if (parseInt(locked.qualified_referrals_count, 10) < minReferrals) {
          throw fail('NOT_ELIGIBLE', `Cannot withdraw yet. You need at least ${minReferrals} qualified referrals.`);
        }
        if (minBalance !== null && balance < minBalance) {
          throw fail('MIN_BALANCE', `A balance of at least ${formatUsdt(minBalance)} USDT is required to withdraw.`);
        }
      }

      // Prevent duplicate or concurrent withdrawals while pending/approved/processing
      const existing = await withdrawalRepository.findByUser(userId, 50, client);
      if (existing.some((w) => ['pending', 'approved', 'processing'].includes(w.status))) {
        throw fail('ACTIVE_WITHDRAWAL_EXISTS', 'You already have an active withdrawal request being processed.', 409);
      }

      const daily = await withdrawalRepository.getDailyWithdrawalStats(userId, client);
      if (daily.dailyCount + 1 > maxPerDay) {
        throw fail('MAX_DAILY_WITHDRAWALS_EXCEEDED', 'Maximum daily withdrawal count reached.');
      }
      if (maxDaily !== null) {
        const used = parseUsdt(String(daily.dailyTotalExact));
        if (used + reqMicro > maxDaily) {
          throw fail('MAX_DAILY_AMOUNT_EXCEEDED', 'Maximum daily withdrawal amount exceeded.');
        }
      }

      // Funding: members withdraw only from earned available referral wallet balance.
      // Admins preserve existing dual-fund capability (referral wallet + company revenue).
      let fromReferral = reqMicro;
      let fromCompany = 0n;
      if (isAdmin) {
        const acct = await getUsdtCompanyAccounting(client);
        if (reqMicro > balance + acct.companyRevenueBalanceMicro) {
          throw fail('INSUFFICIENT_BUSINESS_FUNDS', 'Insufficient total business funds available.');
        }
        fromReferral = reqMicro <= balance ? reqMicro : balance;
        fromCompany = reqMicro - fromReferral;
      } else if (reqMicro > balance) {
        throw fail('INSUFFICIENT_BALANCE', 'Insufficient available wallet balance.');
      }

      let updated = locked;
      if (fromReferral > 0n) {
        updated = await userRepository.updateWalletBalance(userId, toUsdtString(-fromReferral), 0, 0, client);
      }

      const tokenContract =
        (settings.bsc_usdt_contract && validateBscAddress(settings.bsc_usdt_contract).valid && settings.bsc_usdt_contract) ||
        process.env.BSC_USDT_CONTRACT_ADDRESS ||
        DEFAULT_BSC_USDT_CONTRACT;

      const w = await withdrawalRepository.create(
        {
          userId,
          amount: toUsdtString(reqMicro),
          rail: 'usdt_bep20',
          network: BSC_NETWORK,
          tokenContract,
          chainId: BSC_CHAIN_ID,
          currency: 'USDT',
          payoutAddressSnapshot: checksumAddress,
          status: 'pending',
          sourceReferralAmount: toUsdtString(fromReferral),
          sourceCompanyAmount: toUsdtString(fromCompany),
          networkFee: feeMicro !== null ? toUsdtString(feeMicro) : null,
          idempotencyKey,
        },
        client
      );

      await walletTransactionRepository.create(
        {
          userId,
          type: 'withdrawal',
          amount: toUsdtString(-fromReferral),
          description: isAdmin
            ? `Admin business withdrawal (Referral: ${formatUsdt(fromReferral)} USDT, Company: ${formatUsdt(fromCompany)} USDT)`
            : 'USDT (BEP20) withdrawal request created',
          reference: `wd_${w.id}`,
          status: 'pending',
          balanceAfter: updated.wallet_balance,
          currency: 'USDT',
          relatedWithdrawalId: w.id,
        },
        client
      );

      await notificationRepository.create(
        {
          userId,
          type: 'withdrawal_requested',
          title: 'Withdrawal Requested',
          message: `Your withdrawal request of ${formatUsdt(reqMicro)} USDT (BEP20) has been received and is pending review.`,
          metadata: { withdrawalId: w.id, amount: toUsdtString(reqMicro), payoutAddress: checksumAddress, network: BSC_NETWORK },
        },
        client
      );

      return { withdrawal: w, replay: false };
    });

    if (!outcome.replay) {
      await emailService.sendWithdrawalSubmittedEmail(user, outcome.withdrawal);
    }

    const fx = await getKesRate();
    res.status(outcome.replay ? 200 : 201).json({
      success: true,
      idempotentReplay: outcome.replay || undefined,
      message: outcome.replay
        ? 'Withdrawal request already recorded.'
        : 'Withdrawal request submitted. It is pending admin approval.',
      withdrawal: withdrawalView(outcome.withdrawal, fx),
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        code: 'ACTIVE_WITHDRAWAL_EXISTS',
        message: 'You already have an active withdrawal request being processed.',
      });
    }
    if (error.code && error.userMessage) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.userMessage });
    }
    if (error instanceof SettingNotConfiguredError) {
      return res.status(503).json({
        success: false,
        code: error.code,
        message: 'Withdrawals are not available yet: minimum withdrawal configuration is missing.',
      });
    }
    logger.error('Withdrawal request error:', error);
    res.status(500).json({ success: false, message: 'Withdrawal request failed.' });
  }
};

function withdrawalView(w, fx) {
  const fee = w.network_fee !== null && w.network_fee !== undefined ? parseUsdt(String(w.network_fee)) : null;
  const gross = parseUsdt(String(w.amount));
  const resolvedNetwork = w.network || (w.rail === 'usdt_trc20' ? 'TRC20' : w.rail === 'usdt_bep20' ? 'BEP20' : null);
  return {
    id: w.id,
    _id: w.id,
    user: w.user_id,
    currency: w.currency,
    rail: w.rail,
    network: resolvedNetwork,
    chainId: w.chain_id || (resolvedNetwork === 'BEP20' ? BSC_CHAIN_ID : null),
    tokenContract: w.token_contract || null,
    amount: describe(String(w.amount), w.currency === 'USDT' ? fx : null),
    fee: fee !== null ? describe(toUsdtString(fee), fx) : null,
    netAmount: describe(toUsdtString(fee !== null ? gross - fee : gross), fx),
    payoutAddress: w.payout_address_snapshot || null,
    phoneNumber: w.phone_number || null,
    status: w.status,
    txHash: w.tx_hash || null,
    explorerUrl: w.tx_hash ? getExplorerUrl(w.tx_hash, resolvedNetwork) : null,
    onchainVerificationData: w.onchain_verification_data || null,
    adminNote: w.admin_note || null,
    rejectionReason: w.rejection_reason || null,
    approvedAt: w.approved_at || null,
    processingAt: w.processing_at || null,
    paidAt: w.paid_at || null,
    rejectedAt: w.rejected_at || null,
    processedAt: w.processed_at || null,
    createdAt: w.created_at,
  };
}
exports.withdrawalView = withdrawalView;
exports.MIN_USDT_WITHDRAWAL_MICRO = MIN_USDT_WITHDRAWAL_MICRO;

exports.getMyWithdrawals = async (req, res) => {
  try {
    const fx = await getKesRate();
    const raw = await withdrawalRepository.findByUser(req.user.id, 50);
    res.json({ success: true, withdrawals: raw.map((w) => withdrawalView(w, fx)) });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch withdrawals.' });
  }
};
