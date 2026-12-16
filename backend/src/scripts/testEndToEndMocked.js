/**
 * End-to-end mocked verification (no live DB or network needed).
 * Run from backend/: node src/scripts/testEndToEndMocked.js
 */
const assert = require('assert');
const axios = require('axios');

process.env.PAYMENTS_MODE = 'demo';
process.env.WITHDRAWALS_ENABLED = 'false';
process.env.BSC_AUTO_VERIFY_ENABLED = 'false';

const db = require('../db');
const {
  userRepository,
  referralRepository,
  transactionRepository,
  walletTransactionRepository,
  notificationRepository,
  systemSettingsRepository,
  cryptoPaymentRepository,
  fraudFlagRepository,
  withdrawalRepository,
  adminLogRepository,
  emailNotificationRepository,
} = require('../repositories');

const { getRegistrationFeeUsdt, SettingNotConfiguredError } = require('../services/pricing');
const exchangeRate = require('../services/exchangeRate');
const { processCommissions } = require('../services/commission');
const { settleTransfer } = require('../services/paymentSettlement');
const withdrawalController = require('../controllers/withdrawalController');
const realAuthController = require('../controllers/authController');
const adminController = require('../controllers/adminController');
const { DEFAULT_BSC_RECEIVING_ADDRESS, DEFAULT_BSC_USDT_CONTRACT, BSC_CHAIN_ID, BSC_NETWORK } = require('../services/bscVerification');
const { toChecksumAddress } = require('../utils/bscAddress');
const { parseUsdt, toUsdtString } = require('../utils/money');

const CONTRACT = DEFAULT_BSC_USDT_CONTRACT;
const DEPOSIT = toChecksumAddress('0x' + '77'.repeat(20));
const USER_PAYOUT = toChecksumAddress('0x' + '99'.repeat(20));

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  return res;
}

(async () => {
  // ---- 1. Pricing: exact 4.00 USDT and fail-loud when NULL ----
  const origGetSettings = systemSettingsRepository.getSettings;
  let mockSettings = {
    usdt_entry_amount: '4.000000',
    usdt_level1_reward: '2.500000',
    usdt_level2_reward: '1.000000',
    usdt_min_withdrawal: null,
    usdt_withdrawal_fee: null,
    usdt_min_withdrawal_balance: null,
    usdt_max_daily_withdrawal: null,
    max_reward_level: 2,
    min_qualified_referrals: 3,
    max_withdrawals_per_day: 3,
    fx_cache_ttl_seconds: 300,
    fx_max_stale_seconds: 86400,
    fx_rate_kes_per_usdt: null,
    fx_rate_source: null,
    fx_rate_fetched_at: null,
  };
  systemSettingsRepository.getSettings = async () => mockSettings;
  assert.strictEqual(await getRegistrationFeeUsdt(), '4.000000');
  mockSettings.usdt_entry_amount = null;
  await assert.rejects(() => getRegistrationFeeUsdt(), SettingNotConfiguredError);
  mockSettings.usdt_entry_amount = '4.000000';

  // ---- 2. ExchangeRate: live fetch, cache, deviation guard, stale fallback ----
  const origAxiosGet = axios.get;
  const origUpdateFx = systemSettingsRepository.updateFxRate;
  let fxPersisted = null;
  systemSettingsRepository.updateFxRate = async (data) => { fxPersisted = data; return mockSettings; };
  process.env.FX_RATE_URL = 'https://fx.example.test/latest';
  process.env.FX_RATE_JSON_PATH = 'rates.KES';
  let axiosCalls = 0;
  axios.get = async () => { axiosCalls++; return { data: { rates: { KES: 130 } } }; };
  exchangeRate.resetCache();

  const fx1 = await exchangeRate.getKesRate();
  assert.strictEqual(fx1.kesPerUsdt, '130.000000');
  assert.strictEqual(fx1.stale, false);
  assert.ok(fxPersisted && fxPersisted.kesPerUsdt === '130.000000');
  // cached
  const fx2 = await exchangeRate.getKesRate();
  assert.strictEqual(axiosCalls, 1);
  assert.strictEqual(fx2.kesPerUsdt, '130.000000');
  // KES changes must never change USDT amounts
  assert.strictEqual(exchangeRate.describe('4.000000', fx2).usdt, '4.00');
  assert.strictEqual(exchangeRate.describe('4.000000', fx2).kesApprox, 520);

  // reject >25% deviation and fall back to stored rate
  mockSettings.fx_rate_kes_per_usdt = '130.000000';
  mockSettings.fx_rate_source = 'fx.example.test';
  mockSettings.fx_rate_fetched_at = new Date().toISOString();
  exchangeRate.resetCache();
  axios.get = async () => ({ data: { rates: { KES: 250 } } });
  const fxFallback = await exchangeRate.getKesRate();
  assert.strictEqual(fxFallback.stale, true);
  assert.strictEqual(fxFallback.kesPerUsdt, '130.000000');

  // expired stale rate -> null
  mockSettings.fx_rate_fetched_at = new Date(Date.now() - 200000 * 1000).toISOString();
  exchangeRate.resetCache();
  assert.strictEqual(await exchangeRate.getKesRate(), null);

  delete process.env.FX_RATE_URL;
  axios.get = origAxiosGet;
  systemSettingsRepository.updateFxRate = origUpdateFx;

  // ---- 3. Commissions: exact 2.50 L1, 1.00 L2, no L3, no self-referral, idempotent, unset fails ----
  const state = {
    users: {
      u3: { id: 'u3', referred_by_id: 'u2', is_paid: false, wallet_balance: '0.000000', total_earned: '0.000000', total_withdrawn: '0.000000', qualified_referrals_count: 0, payout_address: USER_PAYOUT },
      u2: { id: 'u2', referred_by_id: 'u1', is_paid: true, wallet_balance: '0.000000', total_earned: '0.000000', total_withdrawn: '0.000000', qualified_referrals_count: 0 },
      u1: { id: 'u1', referred_by_id: 'u0', is_paid: true, wallet_balance: '0.000000', total_earned: '0.000000', total_withdrawn: '0.000000', qualified_referrals_count: 0 },
      u0: { id: 'u0', referred_by_id: null, is_paid: true, wallet_balance: '0.000000', total_earned: '0.000000', total_withdrawn: '0.000000', qualified_referrals_count: 0 },
    },
    referrals: [],
    ledger: [],
    txs: [],
    notifs: [],
    flags: [],
    sessions: {},
    transfers: {},
    withdrawals: {},
  };

  const mockClient = {
    async query(sql, params = []) {
      if (sql.includes('UPDATE users SET is_paid = true')) {
        state.users[params[0]].is_paid = true;
        return { rows: [state.users[params[0]]] };
      }
      if (sql.includes('FROM withdrawals WHERE user_id') && sql.includes("status = 'pending'")) {
        const has = Object.values(state.withdrawals).some((w) => w.user_id === params[0] && w.status === 'pending');
        return { rows: has ? [{ '?column?': 1 }] : [] };
      }
      if (sql.includes('INSERT INTO payout_address_changes')) return { rows: [] };
      if (sql.includes('UPDATE wallet_transactions')) return { rows: [] };
      return { rows: [] };
    },
  };

  db.withTransaction = async (fn) => fn(mockClient);
  userRepository.findById = async (id) => state.users[id] || null;
  userRepository.findByIdForUpdate = async (id) => state.users[id] || null;
  userRepository.findByPayoutAddress = async (addr) => Object.values(state.users).find((u) => u.payout_address === addr) || null;
  userRepository.setPayoutAddress = async (id, addr) => { state.users[id].payout_address = addr; return state.users[id]; };
  userRepository.updateWalletBalance = async (id, dBal, dEarned, dWithdrawn) => {
    const u = state.users[id];
    u.wallet_balance = toUsdtString(parseUsdt(u.wallet_balance) + BigInt(Math.round(Number(dBal) * 1e6)));
    u.total_earned = toUsdtString(parseUsdt(u.total_earned) + BigInt(Math.round(Number(dEarned) * 1e6)));
    u.total_withdrawn = toUsdtString(parseUsdt(u.total_withdrawn) + BigInt(Math.round(Number(dWithdrawn) * 1e6)));
    return u;
  };
  userRepository.incrementQualifiedReferrals = async (id) => { state.users[id].qualified_referrals_count += 1; };
  referralRepository.findPair = async (rId, eId) => state.referrals.find((r) => r.referrer_id === rId && r.referee_id === eId) || null;
  referralRepository.create = async (rId, eId, level) => {
    const r = { id: `ref_${rId}_${eId}`, referrer_id: rId, referee_id: eId, level, status: 'pending', commission_paid: false, commission_amount: '0.000000' };
    state.referrals.push(r);
    return r;
  };
  referralRepository.markQualified = async (id, amt) => {
    const r = state.referrals.find((x) => x.id === id);
    if (!r || r.status === 'qualified') return null;
    r.status = 'qualified';
    r.commission_paid = true;
    r.commission_amount = amt;
    return r;
  };
  transactionRepository.create = async (d) => { const tx = { id: `tx_${state.txs.length + 1}`, ...d }; state.txs.push(tx); return tx; };
  transactionRepository.updateStatus = async () => ({});
  walletTransactionRepository.create = async (d) => { state.ledger.push(d); return d; };
  notificationRepository.create = async (d) => { state.notifs.push(d); return d; };
  emailNotificationRepository.create = async (d) => ({ id: 'em_1', ...d });
  emailNotificationRepository.updateStatus = async (_id, s) => ({ id: _id, status: s });
  fraudFlagRepository.create = async (d) => { state.flags.push(d); return d; };

  await processCommissions('u3', mockClient);
  assert.strictEqual(state.users.u2.wallet_balance, '2.500000'); // L1 exact
  assert.strictEqual(state.users.u1.wallet_balance, '1.000000'); // L2 exact
  assert.strictEqual(state.users.u0.wallet_balance, '0.000000'); // NO L3
  assert.strictEqual(state.ledger.every((l) => l.currency === 'USDT'), true);

  // Idempotent replay
  await processCommissions('u3', mockClient);
  assert.strictEqual(state.users.u2.wallet_balance, '2.500000');
  assert.strictEqual(state.users.u1.wallet_balance, '1.000000');

  // Unset reward refuses to credit
  mockSettings.usdt_level1_reward = null;
  state.users.u4 = { id: 'u4', referred_by_id: 'u2' };
  await assert.rejects(() => processCommissions('u4', mockClient), SettingNotConfiguredError);
  mockSettings.usdt_level1_reward = '2.500000';

  // ---- 4. Payment Settlement: verification, fraud flags, replay guard, activation ----
  process.env.BSC_USDT_CONTRACT_ADDRESS = CONTRACT;
  process.env.BSC_CONFIRMATION_REQUIREMENT = '15';
  cryptoPaymentRepository.findByIdForUpdate = async (id) => state.sessions[id] || null;
  cryptoPaymentRepository.updateStatus = async (id, status, received) => {
    state.sessions[id].status = status;
    if (received) state.sessions[id].received_amount = received;
    return state.sessions[id];
  };
  cryptoPaymentRepository.createTransfer = async (d) => {
    if (state.transfers[d.txHash]) return null;
    const row = { id: `tr_${Object.keys(state.transfers).length + 1}`, session_id: d.sessionId, tx_hash: d.txHash, ...d };
    state.transfers[d.txHash] = row;
    return row;
  };
  cryptoPaymentRepository.findTransferByTxHash = async (h) => state.transfers[h] || null;
  cryptoPaymentRepository.updateTransferConfirmations = async (id, c) => {
    const tr = Object.values(state.transfers).find((x) => x.id === id);
    tr.confirmations = Math.max(tr.confirmations, c);
    return tr;
  };

  // Fresh unpaid user u5 referred by u2
  state.users.u5 = { id: 'u5', referred_by_id: 'u2', is_paid: false, wallet_balance: '0.000000', total_earned: '0.000000', total_withdrawn: '0.000000', qualified_referrals_count: 0 };
  state.sessions.s1 = { id: 's1', user_id: 'u5', transaction_id: 'tx_s1', reference: 'RFX-1', deposit_address: DEPOSIT, expected_amount: '4.000000', status: 'pending', expires_at: new Date(Date.now() + 600000) };

  // Wrong contract -> suspicious + fraud flag + user stays unpaid
  const badContract = await settleTransfer({
    sessionId: 's1',
    transfer: { txHash: '0x' + '1'.repeat(64), network: BSC_NETWORK, chainId: BSC_CHAIN_ID, tokenContract: DEPOSIT, toAddress: DEPOSIT, amount: '4.000000', confirmations: 16 },
  });
  assert.strictEqual(badContract.outcome, 'suspicious');
  assert.strictEqual(state.users.u5.is_paid, false);
  assert.strictEqual(state.flags.length, 1);

  // Confirming then completed on new session s2
  state.sessions.s2 = { id: 's2', user_id: 'u5', transaction_id: 'tx_s2', reference: 'RFX-2', deposit_address: DEPOSIT, expected_amount: '4.000000', status: 'pending', expires_at: new Date(Date.now() + 600000) };
  const c1 = await settleTransfer({
    sessionId: 's2',
    transfer: { txHash: '0x' + '2'.repeat(64), network: BSC_NETWORK, chainId: BSC_CHAIN_ID, tokenContract: CONTRACT, toAddress: DEPOSIT, amount: '4.000000', confirmations: 5 },
  });
  assert.strictEqual(c1.outcome, 'confirming');
  assert.strictEqual(state.users.u5.is_paid, false);

  const c2 = await settleTransfer({
    sessionId: 's2',
    transfer: { txHash: '0x' + '2'.repeat(64), network: BSC_NETWORK, chainId: BSC_CHAIN_ID, tokenContract: CONTRACT, toAddress: DEPOSIT, amount: '4.000000', confirmations: 16 },
  });
  assert.strictEqual(c2.outcome, 'completed');
  assert.strictEqual(state.users.u5.is_paid, true);
  assert.strictEqual(state.users.u2.wallet_balance, '5.000000'); // +2.50 from u5

  // Replay hash_good on another session s3 -> blocked + fraud flag
  state.sessions.s3 = { id: 's3', user_id: 'u5', transaction_id: 'tx_s3', reference: 'RFX-3', deposit_address: DEPOSIT, expected_amount: '4.000000', status: 'pending', expires_at: new Date(Date.now() + 600000) };
  const replay = await settleTransfer({
    sessionId: 's3',
    transfer: { txHash: '0x' + '2'.repeat(64), network: BSC_NETWORK, chainId: BSC_CHAIN_ID, tokenContract: CONTRACT, toAddress: DEPOSIT, amount: '4.000000', confirmations: 16 },
  });
  assert.strictEqual(replay.outcome, 'duplicate_other_session');

  // ---- 5. Payout address & Withdrawals & Admin approval/paid lifecycle ----
  // Reject platform official deposit address as user payout address
  const badAddrRes = mockRes();
  await realAuthController.setPayoutAddress({ user: { id: 'u3' }, body: { address: DEFAULT_BSC_RECEIVING_ADDRESS }, ip: '127.0.0.1' }, badAddrRes);
  assert.strictEqual(badAddrRes.statusCode, 400);

  // Accept valid BEP20 address
  const goodAddrRes = mockRes();
  await realAuthController.setPayoutAddress({ user: { id: 'u3' }, body: { address: USER_PAYOUT }, ip: '127.0.0.1' }, goodAddrRes);
  assert.strictEqual(goodAddrRes.statusCode, 200);
  assert.strictEqual(goodAddrRes.body.payoutAddress, USER_PAYOUT);

  // Minimum withdrawal enforces $15.00 USDT floor even if usdt_min_withdrawal is NULL
  state.users.u2.is_paid = true;
  state.users.u2.account_status = 'active';
  state.users.u2.qualified_referrals_count = 3;
  state.users.u2.wallet_balance = '25.000000';
  state.users.u2.payout_address = toChecksumAddress('0x' + '11'.repeat(20));
  const wdBelowMin = mockRes();
  await withdrawalController.requestWithdrawal({ user: { id: 'u2', role: 'user', isPaid: true, accountStatus: 'active' }, body: { amount: '14.99' }, headers: {} }, wdBelowMin);
  assert.strictEqual(wdBelowMin.statusCode, 400);

  // Test production-mode WITHDRAWALS_ENABLED=false lock
  mockSettings.usdt_min_withdrawal = '15.000000';
  process.env.PAYMENTS_MODE = 'production';
  const wdDisabledRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: { id: 'u2', role: 'user', isPaid: true, accountStatus: 'active' }, body: { amount: '16.00' }, headers: {} }, wdDisabledRes);
  assert.strictEqual(wdDisabledRes.statusCode, 403);
  process.env.PAYMENTS_MODE = 'demo';

  withdrawalRepository.findByUser = async (uid) => Object.values(state.withdrawals).filter((w) => w.user_id === uid);
  withdrawalRepository.findByTxHash = async (txHash) => Object.values(state.withdrawals).find((w) => (w.tx_hash || '').toLowerCase() === String(txHash || '').toLowerCase()) || null;
  withdrawalRepository.getDailyWithdrawalStats = async () => ({ dailyCount: 0, dailyTotal: 0, dailyTotalExact: '0' });
  withdrawalRepository.create = async (d) => {
    const w = { id: 'wd_1', user_id: d.userId, amount: d.amount, rail: d.rail, currency: d.currency, payout_address_snapshot: d.payoutAddressSnapshot, network_fee: d.networkFee, status: d.status, source_referral_amount: d.sourceReferralAmount, source_company_amount: d.sourceCompanyAmount, created_at: new Date() };
    state.withdrawals[w.id] = w;
    return w;
  };
  withdrawalRepository.findById = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.findByIdForUpdate = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.updateStatus = async (id, status, _admin, _note, _mpesa, _client, txHash) => {
    state.withdrawals[id].status = status;
    if (txHash) state.withdrawals[id].tx_hash = txHash;
    return state.withdrawals[id];
  };
  adminLogRepository.create = async () => ({});

  const wdOkRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: { id: 'u2', role: 'user', isPaid: true, accountStatus: 'active' }, body: { amount: '15.00' }, headers: {} }, wdOkRes);
  assert.strictEqual(wdOkRes.statusCode, 201);
  assert.strictEqual(state.users.u2.wallet_balance, '10.000000'); // 25.00 - 15.00
  assert.strictEqual(wdOkRes.body.withdrawal.status, 'pending');

  // Admin approves -> processing -> mark paid requires valid 64-hex txHash + confirmation
  const approveStep = mockRes();
  await adminController.approveWithdrawal({ params: { withdrawalId: 'wd_1' }, body: {}, user: { id: 'admin1' }, ip: '127.0.0.1' }, approveStep);
  assert.strictEqual(approveStep.statusCode, 200);
  assert.strictEqual(state.withdrawals.wd_1.status, 'approved');

  const appBad = mockRes();
  await adminController.markWithdrawalPaid({ params: { withdrawalId: 'wd_1' }, body: { txHash: 'not-a-hash', paymentConfirmed: true }, user: { id: 'admin1' }, ip: '127.0.0.1' }, appBad);
  assert.strictEqual(appBad.statusCode, 400);

  const validHash = '0x' + 'a'.repeat(64);
  const appGood = mockRes();
  await adminController.markWithdrawalPaid({ params: { withdrawalId: 'wd_1' }, body: { txHash: validHash, paymentConfirmed: true }, user: { id: 'admin1' }, ip: '127.0.0.1' }, appGood);
  assert.strictEqual(appGood.statusCode, 200);
  assert.strictEqual(state.withdrawals.wd_1.status, 'paid');
  assert.strictEqual(state.withdrawals.wd_1.tx_hash, validHash);
  assert.strictEqual(state.users.u2.total_withdrawn, '15.000000');

  systemSettingsRepository.getSettings = origGetSettings;
  console.log('All end-to-end mocked checks passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});