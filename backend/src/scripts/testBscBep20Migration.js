/**
 * Comprehensive verification suite for Refrix TRC20 -> BEP20 (BNB Smart Chain) migration.
 * Exercises all 15 migration scenarios using deterministic mocked BSC JSON-RPC responses
 * and mocked PostgreSQL repositories (plus static SQL/frontend/QR integrity checks).
 *
 * Run from backend/: node src/scripts/testBscBep20Migration.js
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_bsc_migration_suite_12345';
process.env.PAYMENTS_MODE = 'manual';
process.env.WITHDRAWALS_ENABLED = 'true';
process.env.EVIDENCE_STORAGE_MODE = 'local';
process.env.BSC_AUTO_VERIFY_ENABLED = 'true';
process.env.BSC_AUTO_ACTIVATE_ON_VERIFIED = 'false';
process.env.BSC_VERIFY_WITHDRAWALS = 'true';

const db = require('../db');
const {
  userRepository,
  referralRepository,
  transactionRepository,
  walletTransactionRepository,
  notificationRepository,
  systemSettingsRepository,
  cryptoPaymentRepository,
  withdrawalRepository,
  adminLogRepository,
  registrationPaymentRepository,
  emailNotificationRepository,
  fraudFlagRepository,
} = require('../repositories');

const realWithdrawalCreate = withdrawalRepository.create;
const realCreateSession = cryptoPaymentRepository.createSession;
const realCreateTransfer = cryptoPaymentRepository.createTransfer;
const realRegPaymentCreate = registrationPaymentRepository.create;
const realTxCreate = transactionRepository.create;

const { keccak256Hex } = require('../utils/keccak256');
const { toChecksumAddress, validateBscAddress, isSameBscAddress } = require('../utils/bscAddress');
const { parseUsdt, toUsdtString } = require('../utils/money');
const {
  BSC_CHAIN_ID,
  BSC_CHAIN_ID_HEX,
  BSC_NETWORK,
  BSC_USDT_DECIMALS,
  DEFAULT_BSC_USDT_CONTRACT,
  DEFAULT_BSC_RECEIVING_ADDRESS,
  TRANSFER_EVENT_TOPIC,
  usdtDecimalToWei,
  weiToUsdtDecimal,
  getExplorerUrl,
  verifyBscUsdtTransfer,
  setRpcTransport,
  resetRpcTransport,
  resetMetadataCache,
} = require('../services/bscVerification');
const { evaluateTransfer, settleTransfer } = require('../services/paymentSettlement');
const { getUsdtCompanyAccounting } = require('../services/accounting');
const { renderTemplate } = require('../services/emailTemplates');
const authController = require('../controllers/authController');
const paymentController = require('../controllers/paymentController');
const withdrawalController = require('../controllers/withdrawalController');
const adminController = require('../controllers/adminController');

const OFFICIAL_WALLET = '0xc118DF41d3091CE5080D9824A00CE93F10d7f9D9';
const OFFICIAL_CONTRACT = '0x55d398326f99059fF775485246999027B3197955';
const FAKE_CONTRACT = toChecksumAddress('0x' + 'aa'.repeat(20));
const SENDER_WALLET = toChecksumAddress('0x' + '11'.repeat(20));
const WRONG_RECIPIENT = toChecksumAddress('0x' + '22'.repeat(20));
const MEMBER_PAYOUT_1 = toChecksumAddress('0x' + '33'.repeat(20));
const MEMBER_PAYOUT_2 = toChecksumAddress('0x' + '44'.repeat(20));

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

const padTopicAddress = (addr) => '0x000000000000000000000000' + addr.replace(/^0x/i, '').toLowerCase();
const encodeUint256 = (valBigInt) => '0x' + valBigInt.toString(16).padStart(64, '0');
const mkHash = (ch) => '0x' + String(ch).repeat(64);

function mockRes() {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.send = (d) => { res.body = d; return res; };
  return res;
}

(async () => {
  // ---- A. Cryptographic primitives & 18-decimal precision checks -----------
  assert.strictEqual(
    keccak256Hex(''),
    'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
    'Keccak-256 empty string vector must match'
  );
  assert.strictEqual(
    '0x' + keccak256Hex('Transfer(address,address,uint256)'),
    TRANSFER_EVENT_TOPIC,
    'BEP20 Transfer topic must match Keccak-256 signature'
  );
  assert.strictEqual(validateBscAddress(OFFICIAL_WALLET).valid, true);
  assert.strictEqual(validateBscAddress(OFFICIAL_WALLET).normalized, OFFICIAL_WALLET);
  assert.strictEqual(validateBscAddress(OFFICIAL_CONTRACT).valid, true);
  assert.strictEqual(validateBscAddress(OFFICIAL_CONTRACT).normalized, OFFICIAL_CONTRACT);
  assert.strictEqual(validateBscAddress('TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26').valid, false, 'TRON address must fail BSC check');
  assert.strictEqual(validateBscAddress('0x0000000000000000000000000000000000000000').valid, false);
  assert.strictEqual(validateBscAddress('0x000000000000000000000000000000000000dEaD').valid, false);
  assert.strictEqual(validateBscAddress('0xC118df41d3091ce5080d9824a00ce93f10d7f9d9').valid, false, 'Bad EIP-55 mixed case must fail');
  assert.ok(isSameBscAddress(OFFICIAL_WALLET.toLowerCase(), OFFICIAL_WALLET));

  // 18-decimal conversion math: 4.00 USDT = 4 * 10^18, never 4 * 10^6!
  const fourUsdtWei = usdtDecimalToWei('4.000000', 18);
  assert.strictEqual(fourUsdtWei, 4000000000000000000n);
  assert.strictEqual(weiToUsdtDecimal(fourUsdtWei, 18), '4.00');
  assert.notStrictEqual(fourUsdtWei, 4000000n, 'Must never confuse 18-decimal BSC wei with 6-decimal TRC20');

  // ---- B. Mocked BSC RPC Scenarios (Tests 1-8) -----------------------------
  const rpcFixtures = {};
  const LATEST_BLOCK_HEX = '0x' + (50000020).toString(16);
  const CONFIRMED_BLOCK_HEX = '0x' + (50000000).toString(16); // 21 confirmations
  const LOW_CONF_BLOCK_HEX = '0x' + (50000018).toString(16);  // 3 confirmations

  const HASH_VALID_REG = mkHash('a');
  const HASH_WRONG_CONTRACT = mkHash('b');
  const HASH_WRONG_RECIPIENT = mkHash('c');
  const HASH_UNDERPAID = mkHash('d');
  const HASH_6DEC_CONFUSED = mkHash('e');
  const HASH_PENDING = mkHash('f');
  const HASH_FAILED = mkHash('1');
  const HASH_LOW_CONF = mkHash('2');
  const HASH_WITHDRAWAL_OK = mkHash('3');
  const HASH_WITHDRAWAL_BAD_RECIP = mkHash('4');

  const regLog = (contract, to, weiAmount) => ({
    address: contract.toLowerCase(),
    topics: [TRANSFER_EVENT_TOPIC, padTopicAddress(SENDER_WALLET), padTopicAddress(to)],
    data: encodeUint256(weiAmount),
  });

  rpcFixtures[HASH_VALID_REG] = {
    tx: { hash: HASH_VALID_REG, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, OFFICIAL_WALLET, fourUsdtWei)] },
  };
  rpcFixtures[HASH_WRONG_CONTRACT] = {
    tx: { hash: HASH_WRONG_CONTRACT, from: SENDER_WALLET, to: FAKE_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(FAKE_CONTRACT, OFFICIAL_WALLET, fourUsdtWei)] },
  };
  rpcFixtures[HASH_WRONG_RECIPIENT] = {
    tx: { hash: HASH_WRONG_RECIPIENT, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, WRONG_RECIPIENT, fourUsdtWei)] },
  };
  rpcFixtures[HASH_UNDERPAID] = {
    tx: { hash: HASH_UNDERPAID, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, OFFICIAL_WALLET, usdtDecimalToWei('3.99', 18))] },
  };
  rpcFixtures[HASH_6DEC_CONFUSED] = {
    tx: { hash: HASH_6DEC_CONFUSED, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, OFFICIAL_WALLET, 4000000n)] },
  };
  rpcFixtures[HASH_PENDING] = {
    tx: { hash: HASH_PENDING, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: null,
  };
  rpcFixtures[HASH_FAILED] = {
    tx: { hash: HASH_FAILED, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x0', blockNumber: CONFIRMED_BLOCK_HEX, logs: [] },
  };
  rpcFixtures[HASH_LOW_CONF] = {
    tx: { hash: HASH_LOW_CONF, from: SENDER_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: LOW_CONF_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, OFFICIAL_WALLET, fourUsdtWei)] },
  };
  rpcFixtures[HASH_WITHDRAWAL_OK] = {
    tx: { hash: HASH_WITHDRAWAL_OK, from: OFFICIAL_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, MEMBER_PAYOUT_1, usdtDecimalToWei('15.00', 18))] },
  };
  rpcFixtures[HASH_WITHDRAWAL_BAD_RECIP] = {
    tx: { hash: HASH_WITHDRAWAL_BAD_RECIP, from: OFFICIAL_WALLET, to: OFFICIAL_CONTRACT },
    receipt: { status: '0x1', blockNumber: CONFIRMED_BLOCK_HEX, logs: [regLog(OFFICIAL_CONTRACT, WRONG_RECIPIENT, usdtDecimalToWei('15.00', 18))] },
  };

  let mockChainIdHex = BSC_CHAIN_ID_HEX;
  let forceRpcError = null;
  setRpcTransport(async (method, params) => {
    if (forceRpcError) {
      const e = new Error(forceRpcError);
      e.code = 'ECONNABORTED';
      throw e;
    }
    if (method === 'eth_chainId') return mockChainIdHex;
    if (method === 'eth_blockNumber') return LATEST_BLOCK_HEX;
    if (method === 'eth_call') {
      const target = (params[0]?.to || '').toLowerCase();
      if (target === OFFICIAL_CONTRACT.toLowerCase() || target === FAKE_CONTRACT.toLowerCase()) {
        return '0x' + (18).toString(16).padStart(64, '0');
      }
      return '0x' + (6).toString(16).padStart(64, '0');
    }
    if (method === 'eth_getTransactionByHash') {
      return rpcFixtures[String(params[0]).toLowerCase()]?.tx || null;
    }
    if (method === 'eth_getTransactionReceipt') {
      return rpcFixtures[String(params[0]).toLowerCase()]?.receipt || null;
    }
    return null;
  });

  // 1. Correct BSC USDT payment
  const okReport = await verifyBscUsdtTransfer(HASH_VALID_REG, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(okReport.automatedAvailable, true);
  assert.strictEqual(okReport.verifiedAll, true);
  assert.strictEqual(okReport.confirmations, 21);
  assert.strictEqual(okReport.observed.amountUsdt, '4.000000');

  // 2. Incorrect token contract
  const badTokenReport = await verifyBscUsdtTransfer(HASH_WRONG_CONTRACT, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(badTokenReport.verifiedAll, false);
  assert.strictEqual(badTokenReport.failureCode, 'WRONG_TOKEN_CONTRACT');

  // 3. Incorrect recipient address
  const badRecipReport = await verifyBscUsdtTransfer(HASH_WRONG_RECIPIENT, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(badRecipReport.verifiedAll, false);
  assert.strictEqual(badRecipReport.failureCode, 'WRONG_RECIPIENT');

  // 4. Wrong network (chainId 1 Ethereum instead of 56 BSC)
  mockChainIdHex = '0x1';
  const wrongNetReport = await verifyBscUsdtTransfer(HASH_VALID_REG, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(wrongNetReport.verifiedAll, false);
  assert.strictEqual(wrongNetReport.failureCode, 'WRONG_NETWORK');
  mockChainIdHex = BSC_CHAIN_ID_HEX;

  // 5. Incorrect payment amount (3.99 USDT & 6-decimal confusion)
  const underpaidReport = await verifyBscUsdtTransfer(HASH_UNDERPAID, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(underpaidReport.verifiedAll, false);
  assert.strictEqual(underpaidReport.failureCode, 'AMOUNT_MISMATCH');
  assert.strictEqual(underpaidReport.observed.underpaid, true);
  assert.ok(/3\.99/.test(underpaidReport.message) && /net/i.test(underpaidReport.message), 'Underpaid error must explain net received');

  const confused6Dec = await verifyBscUsdtTransfer(HASH_6DEC_CONFUSED, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(confused6Dec.verifiedAll, false);
  assert.strictEqual(confused6Dec.failureCode, 'AMOUNT_MISMATCH');

  // 7. Pending & low confirmation transactions
  const pendingReport = await verifyBscUsdtTransfer(HASH_PENDING, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(pendingReport.verifiedAll, false);
  assert.strictEqual(pendingReport.failureCode, 'TX_PENDING');

  const lowConfReport = await verifyBscUsdtTransfer(HASH_LOW_CONF, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(lowConfReport.verifiedAll, false);
  assert.strictEqual(lowConfReport.failureCode, 'INSUFFICIENT_CONFIRMATIONS');

  // 8. Failed transaction (status 0x0)
  const failedReport = await verifyBscUsdtTransfer(HASH_FAILED, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(failedReport.verifiedAll, false);
  assert.strictEqual(failedReport.failureCode, 'TX_FAILED');

  // ---- C. Wire Controller/Repository Mocks for Full Flows (Tests 6, 9-13) -
  const state = {
    users: {},
    referrals: [],
    payments: {},
    txs: {},
    transfers: {},
    withdrawals: {},
    ledger: [],
    notifs: [],
    adminLogs: [],
    settings: {
      usdt_entry_amount: '4.000000',
      usdt_level1_reward: '2.500000',
      usdt_level2_reward: '1.000000',
      usdt_min_withdrawal: '15.000000',
      usdt_withdrawal_fee: null,
      usdt_min_withdrawal_balance: null,
      usdt_max_daily_withdrawal: null,
      max_reward_level: 2,
      min_qualified_referrals: 3,
      max_withdrawals_per_day: 3,
      active_network: 'BEP20',
      bsc_deposit_address: OFFICIAL_WALLET,
      bsc_usdt_contract: OFFICIAL_CONTRACT,
      bsc_confirmation_requirement: 15,
      platform_deposit_address: OFFICIAL_WALLET,
      usdt_token_contract: OFFICIAL_CONTRACT,
      crypto_confirmation_requirement: 15,
    },
  };

  state.users.admin = {
    id: 'admin',
    full_name: 'Admin',
    email: 'admin@refrix.test',
    role: 'admin',
    is_paid: true,
    account_status: 'active',
    referral_code: 'ADMIN01',
    wallet_balance: '0.000000',
    total_earned: '0.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 5,
    payout_address: MEMBER_PAYOUT_2,
  };
  state.users.l2ref = {
    id: 'l2ref',
    full_name: 'Level 2 Referrer',
    email: 'l2@refrix.test',
    role: 'user',
    is_paid: true,
    account_status: 'active',
    referral_code: 'L2CODE',
    referred_by_id: null,
    wallet_balance: '0.000000',
    total_earned: '0.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 0,
  };
  state.users.l1ref = {
    id: 'l1ref',
    full_name: 'Level 1 Referrer',
    email: 'l1@refrix.test',
    role: 'user',
    is_paid: true,
    account_status: 'active',
    referral_code: 'L1CODE',
    referred_by_id: 'l2ref',
    wallet_balance: '0.000000',
    total_earned: '0.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 0,
  };
  state.users.member1 = {
    id: 'member1',
    full_name: 'BEP20 Member',
    email: 'member1@refrix.test',
    role: 'user',
    is_paid: false,
    account_status: 'pending_payment',
    referral_code: null,
    referred_by_id: 'l1ref',
    wallet_balance: '0.000000',
    total_earned: '0.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 0,
    payout_address: null,
  };
  state.users.member2 = {
    id: 'member2',
    full_name: 'Second Member',
    email: 'member2@refrix.test',
    role: 'user',
    is_paid: false,
    account_status: 'pending_payment',
    referral_code: null,
    referred_by_id: null,
    wallet_balance: '0.000000',
    total_earned: '0.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 0,
  };

  let seq = 1;
  const mockClient = {
    async query(sql, params = []) {
      if (sql.includes('UPDATE wallet_transactions')) return { rows: [] };
      if (sql.includes('FROM withdrawals WHERE user_id')) return { rows: [] };
      if (sql.includes('INSERT INTO payout_address_changes')) return { rows: [] };
      return { rows: [] };
    },
  };
  db.withTransaction = async (fn) => fn(mockClient);
  systemSettingsRepository.getSettings = async () => state.settings;
  userRepository.findById = async (id) => state.users[id] || null;
  userRepository.findByIdForUpdate = async (id) => state.users[id] || null;
  userRepository.findByPayoutAddress = async (a) => Object.values(state.users).find((u) => isSameBscAddress(u.payout_address || '', a)) || null;
  userRepository.setPayoutAddress = async (id, addr, net) => {
    state.users[id].payout_address = addr;
    state.users[id].payout_address_network = net;
    return state.users[id];
  };
  userRepository.findByReferralCode = async (c) =>
    Object.values(state.users).find((u) => (u.referral_code || '').toUpperCase() === String(c).toUpperCase()) || null;
  userRepository.activateWithUniqueReferralCode = async (id, genFn) => {
    const u = state.users[id];
    u.is_paid = true;
    u.account_status = 'active';
    u.referral_code = u.referral_code || genFn();
    return u;
  };
  userRepository.updateWalletBalance = async (id, dBal, dEarned, dWithdrawn) => {
    const u = state.users[id];
    const pSigned = (v) => (String(v).startsWith('-') ? -parseUsdt(String(v).slice(1)) : parseUsdt(String(v)));
    u.wallet_balance = toUsdtString(parseUsdt(u.wallet_balance) + pSigned(dBal));
    u.total_earned = toUsdtString(parseUsdt(u.total_earned) + pSigned(dEarned));
    u.total_withdrawn = toUsdtString(parseUsdt(u.total_withdrawn) + pSigned(dWithdrawn));
    return u;
  };
  userRepository.incrementQualifiedReferrals = async (id) => { state.users[id].qualified_referrals_count += 1; };
  referralRepository.findPair = async (r, e) => state.referrals.find((x) => x.referrer_id === r && x.referee_id === e) || null;
  referralRepository.create = async (r, e, lvl) => {
    const row = { id: `ref_${seq++}`, referrer_id: r, referee_id: e, level: lvl, status: 'pending', commission_paid: false };
    state.referrals.push(row);
    return row;
  };
  referralRepository.markQualified = async (id, amt) => {
    const r = state.referrals.find((x) => x.id === id);
    if (!r || r.status === 'qualified') return null;
    r.status = 'qualified';
    r.commission_paid = true;
    r.commission_amount = amt;
    return r;
  };
  transactionRepository.create = async (d) => {
    const row = { id: `tx_${seq++}`, ...d, tx_hash: d.txHash || null };
    state.txs[row.id] = row;
    return row;
  };
  transactionRepository.updateStatus = async (id, st, extra = {}) => {
    if (state.txs[id]) Object.assign(state.txs[id], { status: st }, extra.txHash ? { tx_hash: extra.txHash } : {});
    return state.txs[id];
  };
  transactionRepository.findCompletedByTxHash = async (h) =>
    Object.values(state.txs).find((t) => (t.tx_hash || '').toLowerCase() === String(h).toLowerCase() && t.status === 'completed') || null;
  cryptoPaymentRepository.createTransfer = async (d) => {
    const k = d.txHash.toLowerCase();
    if (state.transfers[k]) return null;
    const row = { id: `tr_${seq++}`, ...d, tx_hash: k };
    state.transfers[k] = row;
    return row;
  };
  cryptoPaymentRepository.findTransferByTxHash = async (h) => state.transfers[String(h).toLowerCase()] || null;
  registrationPaymentRepository.create = async (d) => {
    const row = {
      id: d.id,
      user_id: d.userId,
      transaction_id: d.transactionId,
      amount: d.amount,
      currency: 'USDT',
      network: d.network || BSC_NETWORK,
      chain_id: d.chainId || BSC_CHAIN_ID,
      token_decimals: d.tokenDecimals || BSC_USDT_DECIMALS,
      deposit_address: d.depositAddress,
      token_contract: d.tokenContract,
      tx_hash: d.txHash.toLowerCase(),
      status: d.status,
      onchain_verification_data: d.onchainVerificationData || null,
      created_at: new Date(),
    };
    state.payments[row.id] = row;
    return row;
  };
  registrationPaymentRepository.findById = async (id) => state.payments[id] || null;
  registrationPaymentRepository.findByIdForUpdate = async (id) => state.payments[id] || null;
  registrationPaymentRepository.findByTxHash = async (h) =>
    Object.values(state.payments).find((p) => p.tx_hash === String(h).toLowerCase()) || null;
  registrationPaymentRepository.findPendingByUser = async (uid) =>
    Object.values(state.payments).find((p) => p.user_id === uid && p.status === 'pending_review') || null;
  registrationPaymentRepository.findByUser = async (uid) =>
    Object.values(state.payments).filter((p) => p.user_id === uid);
  registrationPaymentRepository.saveOnChainVerification = async (id, report) => {
    if (state.payments[id]) state.payments[id].onchain_verification_data = report;
    return state.payments[id];
  };
  registrationPaymentRepository.updateReview = async (id, upd) => {
    Object.assign(state.payments[id], {
      status: upd.status,
      reviewed_by_id: upd.reviewedById,
      verification_checklist: upd.verificationChecklist,
      verification_method: upd.verificationMethod,
    });
    return state.payments[id];
  };
  withdrawalRepository.create = async (d) => {
    const row = {
      id: `wd_${seq++}`,
      user_id: d.userId,
      amount: d.amount,
      rail: d.rail,
      network: d.network,
      token_contract: d.tokenContract,
      chain_id: d.chainId,
      currency: d.currency,
      payout_address_snapshot: d.payoutAddressSnapshot,
      network_fee: d.networkFee,
      status: 'pending',
      tx_hash: null,
      created_at: new Date(),
    };
    state.withdrawals[row.id] = row;
    return row;
  };
  withdrawalRepository.findById = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.findByIdForUpdate = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.findByUser = async (uid) => Object.values(state.withdrawals).filter((w) => w.user_id === uid);
  withdrawalRepository.findByTxHash = async (h) =>
    Object.values(state.withdrawals).find((w) => (w.tx_hash || '').toLowerCase() === String(h).toLowerCase()) || null;
  withdrawalRepository.getDailyWithdrawalStats = async () => ({ dailyCount: 0, dailyTotalExact: '0' });
  withdrawalRepository.updateStatus = async (id, st, _admin, _note, _mpesa, _cl, txHash, _rej, onchainData) => {
    const w = state.withdrawals[id];
    w.status = st;
    if (txHash) w.tx_hash = txHash;
    if (onchainData) w.onchain_verification_data = onchainData;
    return w;
  };
  walletTransactionRepository.create = async (d) => { state.ledger.push(d); return d; };
  notificationRepository.create = async (d) => { state.notifs.push(d); return d; };
  emailNotificationRepository.create = async (d) => ({ id: `em_${seq++}`, ...d });
  emailNotificationRepository.updateStatus = async (_id, s) => ({ id: _id, status: s });
  adminLogRepository.create = async (d) => { state.adminLogs.push(d); return d; };

  const member1Req = { id: 'member1', role: 'user', isPaid: false, accountStatus: 'pending_payment', email: 'member1@refrix.test', full_name: 'BEP20 Member' };
  const adminReq = { id: 'admin', role: 'admin', isPaid: true, accountStatus: 'active' };

  // Reject invalid / wrong-contract payment at submission time when RPC rejects it
  const rejectWrongContractRes = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: member1Req,
      body: { txHash: HASH_WRONG_CONTRACT },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'x1' },
      ip: '127.0.0.1',
    },
    rejectWrongContractRes
  );
  assert.strictEqual(rejectWrongContractRes.statusCode, 400);
  assert.strictEqual(rejectWrongContractRes.body.code, 'WRONG_TOKEN_CONTRACT');

  // Reject 3.99 USDT net received (e.g. Binance user entered 4.00 without adding 0.01 withdrawal fee)
  const rejectUnderpaidRes = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: member1Req,
      body: { txHash: HASH_UNDERPAID },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'x_underpaid' },
      ip: '127.0.0.1',
    },
    rejectUnderpaidRes
  );
  assert.strictEqual(rejectUnderpaidRes.statusCode, 400);
  assert.strictEqual(rejectUnderpaidRes.body.code, 'AMOUNT_MISMATCH');
  assert.strictEqual(state.users.member1.is_paid, false);

  // Pending tx submitted -> must NEVER activate registration
  const pendingSubRes = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: { ...member1Req, id: 'member2', email: 'm2@refrix.test' },
      body: { txHash: HASH_PENDING },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'x2' },
      ip: '127.0.0.1',
    },
    pendingSubRes
  );
  assert.strictEqual(pendingSubRes.statusCode, 201);
  assert.strictEqual(state.users.member2.is_paid, false);
  // Admin cannot approve a pending tx while BSC RPC says TX_PENDING
  const approvePendingBlocked = mockRes();
  await adminController.approveRegistrationPayment(
    {
      params: { paymentId: pendingSubRes.body.payment.id },
      body: {
        verificationChecklist: {
          contractVerified: true,
          networkVerified: true,
          amountVerified: true,
          recipientVerified: true,
          statusAndConfirmationsVerified: true,
          notPreviouslyCredited: true,
        },
      },
      user: adminReq,
      ip: '127.0.0.1',
    },
    approvePendingBlocked
  );
  assert.strictEqual(approvePendingBlocked.statusCode, 400);
  assert.strictEqual(approvePendingBlocked.body.code, 'TX_PENDING');
  assert.strictEqual(state.users.member2.is_paid, false);

  // 9 & 10. Valid BSC payment submission -> admin approval -> activation + referral code + 2.50 L1 + 1.00 L2
  const validSubRes = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: member1Req,
      body: { txHash: HASH_VALID_REG },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'x3' },
      ip: '127.0.0.1',
    },
    validSubRes
  );
  assert.strictEqual(validSubRes.statusCode, 201);
  assert.strictEqual(validSubRes.body.payment.network, 'BEP20');
  assert.strictEqual(validSubRes.body.payment.chainId, 56);
  const validPayId = validSubRes.body.payment.id;

  // 6. Duplicate transaction hash rejected
  const dupHashRes = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: { ...member1Req, id: 'admin_other', email: 'other@refrix.test' },
      body: { txHash: HASH_VALID_REG.toUpperCase() },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'x4' },
      ip: '127.0.0.1',
    },
    dupHashRes
  );
  assert.strictEqual(dupHashRes.statusCode, 409);
  assert.strictEqual(dupHashRes.body.code, 'DUPLICATE_TXID');

  const approveOkRes = mockRes();
  await adminController.approveRegistrationPayment(
    {
      params: { paymentId: validPayId },
      body: {
        verificationChecklist: {
          contractVerified: true,
          networkVerified: true,
          amountVerified: true,
          recipientVerified: true,
          statusAndConfirmationsVerified: true,
          notPreviouslyCredited: true,
        },
      },
      user: adminReq,
      ip: '127.0.0.1',
    },
    approveOkRes
  );
  assert.strictEqual(approveOkRes.statusCode, 200);
  assert.strictEqual(state.users.member1.is_paid, true);
  assert.strictEqual(state.users.member1.account_status, 'active');
  assert.ok(state.users.member1.referral_code);
  assert.strictEqual(state.payments[validPayId].verification_method, 'automated_bsc');
  assert.strictEqual(state.users.l1ref.wallet_balance, '2.500000', 'L1 referrer must receive 2.50 USDT');
  assert.strictEqual(state.users.l2ref.wallet_balance, '1.000000', 'L2 referrer must receive 1.00 USDT');

  // 11. Withdrawal validation: reject TRON address, reject official platform wallet, enforce $15 min, accept BEP20
  state.users.member1.wallet_balance = '20.000000';
  state.users.member1.qualified_referrals_count = 3;
  const activeM1 = { ...member1Req, isPaid: true, accountStatus: 'active' };

  const tronPayoutRes = mockRes();
  await authController.setPayoutAddress({ user: activeM1, body: { address: 'TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26' }, ip: '127.0.0.1' }, tronPayoutRes);
  assert.strictEqual(tronPayoutRes.statusCode, 400);

  const platPayoutRes = mockRes();
  await authController.setPayoutAddress({ user: activeM1, body: { address: OFFICIAL_WALLET }, ip: '127.0.0.1' }, platPayoutRes);
  assert.strictEqual(platPayoutRes.statusCode, 400);

  const okPayoutRes = mockRes();
  await authController.setPayoutAddress({ user: activeM1, body: { address: MEMBER_PAYOUT_1 }, ip: '127.0.0.1' }, okPayoutRes);
  assert.strictEqual(okPayoutRes.statusCode, 200);
  assert.strictEqual(state.users.member1.payout_address_network, 'BEP20');

  const belowMinRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: activeM1, body: { amount: '14.99' }, headers: {} }, belowMinRes);
  assert.strictEqual(belowMinRes.statusCode, 400);
  assert.strictEqual(belowMinRes.body.code, 'BELOW_MINIMUM_WITHDRAWAL');

  const wdReqRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: activeM1, body: { amount: '15.00' }, headers: {} }, wdReqRes);
  assert.strictEqual(wdReqRes.statusCode, 201);
  assert.strictEqual(wdReqRes.body.withdrawal.network, 'BEP20');
  const wdId = wdReqRes.body.withdrawal.id;

  // 12. Admin approves -> processing -> wrong-recipient payout blocked -> verified BSC payout marks paid
  await adminController.approveWithdrawal({ params: { withdrawalId: wdId }, body: {}, user: adminReq, ip: '127.0.0.1' }, mockRes());
  await adminController.markWithdrawalProcessing({ params: { withdrawalId: wdId }, body: {}, user: adminReq, ip: '127.0.0.1' }, mockRes());

  const badPayoutTxRes = mockRes();
  await adminController.markWithdrawalPaid(
    { params: { withdrawalId: wdId }, body: { txHash: HASH_WITHDRAWAL_BAD_RECIP, paymentConfirmed: true }, user: adminReq, ip: '127.0.0.1' },
    badPayoutTxRes
  );
  assert.strictEqual(badPayoutTxRes.statusCode, 400);
  assert.strictEqual(badPayoutTxRes.body.code, 'WRONG_RECIPIENT');
  assert.strictEqual(state.withdrawals[wdId].status, 'processing');

  const goodPayoutTxRes = mockRes();
  await adminController.markWithdrawalPaid(
    { params: { withdrawalId: wdId }, body: { txHash: HASH_WITHDRAWAL_OK, paymentConfirmed: true }, user: adminReq, ip: '127.0.0.1' },
    goodPayoutTxRes
  );
  assert.strictEqual(goodPayoutTxRes.statusCode, 200);
  assert.strictEqual(state.withdrawals[wdId].status, 'paid');
  assert.strictEqual(state.withdrawals[wdId].tx_hash, HASH_WITHDRAWAL_OK);

  // 13. RPC Unavailable fallback: never auto-activates; verify-onchain returns manualRequired=true
  forceRpcError = 'Simulated RPC timeout';
  const rpcDownReport = await verifyBscUsdtTransfer(HASH_VALID_REG, {
    expectedContract: OFFICIAL_CONTRACT,
    expectedRecipient: OFFICIAL_WALLET,
    expectedAmount: '4.000000',
    requiredConfirmations: 15,
  });
  assert.strictEqual(rpcDownReport.automatedAvailable, false);
  assert.strictEqual(rpcDownReport.manualRequired, true);
  assert.strictEqual(rpcDownReport.verifiedAll, false);
  forceRpcError = null;
  resetRpcTransport();
  resetMetadataCache();

  // ---- D. Historical TRC20 Preservation & Accounting (Tests 14 & 15) -------
  // 14a. Explorer routing preserves TronScan for historical TRC20 and uses BscScan for BEP20
  const legacyTronHash = 'f'.repeat(64);
  assert.strictEqual(getExplorerUrl(legacyTronHash, 'TRC20'), `https://tronscan.org/#/transaction/${legacyTronHash}`);
  assert.strictEqual(getExplorerUrl(HASH_VALID_REG, 'BEP20'), `https://bscscan.com/tx/${HASH_VALID_REG}`);

  // 14b. Email templates preserve historical TRC20 vs new BEP20 wording
  const legacyEmail = renderTemplate('withdrawal_completed', {
    user_name: 'Legacy User',
    amount: '20.00 USDT',
    network: 'TRC20',
    wallet_address: 'TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26',
    withdrawal_reference: 'wd_legacy',
    transaction_id: legacyTronHash,
  });
  assert.ok(legacyEmail.html.includes('tronscan.org'));
  const bepEmail = renderTemplate('withdrawal_completed', {
    user_name: 'New User',
    amount: '20.00 USDT',
    network: 'BEP20',
    wallet_address: MEMBER_PAYOUT_1,
    withdrawal_reference: 'wd_bep20',
    transaction_id: HASH_WITHDRAWAL_OK,
  });
  assert.ok(bepEmail.html.includes('bscscan.com'));
  assert.ok(bepEmail.html.includes('BNB Smart Chain (BEP20)'));

  // 14c. Accounting preserves both usdt_trc20 and usdt_bep20 without touching KES
  const origQuery = db.query;
  let accountingSqlSeen = '';
  db.query = async (sql) => {
    if (String(sql).includes("type='registration'")) {
      accountingSqlSeen = String(sql);
      return { rows: [{ count: '2', total: '8.000000', simulated_count: '0' }] };
    }
    if (String(sql).includes("type='referral_reward'")) {
      return { rows: [{ total: '3.500000' }] };
    }
    return { rows: [{ total: '0.000000' }] };
  };
  const acct = await getUsdtCompanyAccounting(db);
  db.query = origQuery;
  assert.ok(accountingSqlSeen.includes('usdt_trc20') && accountingSqlSeen.includes('usdt_bep20'));
  assert.strictEqual(acct.collected, '8.000000');
  assert.strictEqual(acct.companyRevenueBalance, '4.500000');

  // 14d. Historical evaluateTransfer session backward-compat check
  const bepSession = { deposit_address: OFFICIAL_WALLET, expected_amount: '4.000000', expires_at: new Date(Date.now() + 60000) };
  assert.strictEqual(
    evaluateTransfer(bepSession, {
      txHash: HASH_VALID_REG,
      network: 'BEP20',
      chainId: 56,
      tokenContract: OFFICIAL_CONTRACT,
      toAddress: OFFICIAL_WALLET,
      amount: '4.000000',
      confirmations: 15,
    }, { contract: OFFICIAL_CONTRACT, confirmationsRequired: 15, simulated: false }).status,
    'completed'
  );

  // 14e. Migration 006 hardening assertions: preserves historical mpesa/TRC20, safe defaults, fail-fast duplicate check, index verification, no nested BEGIN/COMMIT
  const mig006Sql = fs.readFileSync(
    path.join(__dirname, '../config/migrations/006_migrate_trc20_to_bep20.sql'),
    'utf8'
  );
  assert.ok(mig006Sql.includes("WHERE rail = 'usdt_trc20'"), 'Migration 006 must preserve usdt_trc20 network backfill');
  assert.ok(mig006Sql.includes("WHERE rail = 'mpesa'"), 'Migration 006 must keep mpesa withdrawals network NULL');
  assert.ok(mig006Sql.includes('WHERE tx_hash IS NOT NULL'), 'Migration 006 duplicate check must exclude NULL tx_hash rows');
  assert.ok(mig006Sql.includes('ALTER TABLE withdrawals ALTER COLUMN network SET DEFAULT NULL'), 'Migration 006 must keep withdrawals.network default NULL');
  assert.strictEqual(/ALTER TABLE withdrawals ALTER COLUMN network SET DEFAULT\s+'BEP20'/i.test(mig006Sql), false, 'Migration 006 must not default withdrawals.network to BEP20');
  assert.ok(mig006Sql.includes('withdrawals_network_rail_check'), 'Migration 006 must enforce rail/network consistency');
  assert.ok(/withdrawals_destination_required[\s\S]*?NOT VALID/i.test(mig006Sql), 'Migration 006 destination constraint must be NOT VALID');
  assert.ok(mig006Sql.includes('pg_get_indexdef'), 'Migration 006 must verify unique index expression via pg_get_indexdef');
  assert.strictEqual(/EXCEPTION WHEN unique_violation/i.test(mig006Sql), false, 'Migration 006 must fail fast rather than swallow unique_violation');
  const trimmedSqlLines = mig006Sql
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('--'));
  assert.notStrictEqual(trimmedSqlLines[0], 'BEGIN;', 'Migration 006 file must not start with BEGIN;');
  assert.notStrictEqual(trimmedSqlLines[trimmedSqlLines.length - 1], 'COMMIT;', 'Migration 006 file must not end with COMMIT;');

  // 16. withdrawalRepository.create derives mpesa/usdt_bep20 safely and rejects retired usdt_trc20
  const capturedWithdrawals = [];
  const mockWithdrawalDb = {
    query: async (sql, params) => {
      capturedWithdrawals.push({ sql, params });
      return {
        rows: [{
          id: 'w-test',
          rail: params[7],
          network: params[8],
          chain_id: params[10],
        }],
      };
    },
  };
  await realWithdrawalCreate({
    userId: 'u1',
    amount: '15.00',
    phoneNumber: '254700000000',
    rail: 'mpesa',
    currency: 'KES',
  }, mockWithdrawalDb);
  await realWithdrawalCreate({
    userId: 'u1',
    amount: '15.00',
    phoneNumber: '254700000000',
    rail: 'mpesa',
    network: 'BEP20',
    chainId: 56,
    currency: 'KES',
  }, mockWithdrawalDb);
  await realWithdrawalCreate({
    userId: 'u1',
    amount: '15.00',
    rail: 'usdt_bep20',
    payoutAddressSnapshot: MEMBER_PAYOUT_1,
  }, mockWithdrawalDb);

  await assert.rejects(
    realWithdrawalCreate({
      userId: 'u1',
      amount: '15.00',
      rail: 'usdt_trc20',
      payoutAddressSnapshot: MEMBER_PAYOUT_1,
    }, mockWithdrawalDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );
  await assert.rejects(
    realWithdrawalCreate({
      userId: 'u1',
      amount: '15.00',
      rail: 'usdt_bep20',
      network: 'TRC20',
      payoutAddressSnapshot: MEMBER_PAYOUT_1,
    }, mockWithdrawalDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );

  assert.strictEqual(capturedWithdrawals.length, 3);
  assert.strictEqual(capturedWithdrawals[0].params[7], 'mpesa');
  assert.strictEqual(capturedWithdrawals[0].params[8], null, 'mpesa withdrawal must store network = NULL');
  assert.strictEqual(capturedWithdrawals[0].params[10], null, 'mpesa withdrawal must store chainId = NULL');
  assert.strictEqual(capturedWithdrawals[1].params[8], null, 'mpesa withdrawal must force network = NULL even if overridden');
  assert.strictEqual(capturedWithdrawals[1].params[10], null, 'mpesa withdrawal must force chainId = NULL even if overridden');
  assert.strictEqual(capturedWithdrawals[2].params[7], 'usdt_bep20');
  assert.strictEqual(capturedWithdrawals[2].params[8], 'BEP20');
  assert.strictEqual(capturedWithdrawals[2].params[10], 56);

  // 17. cryptoPaymentRepository.createTransfer uses generic ON CONFLICT DO NOTHING & lowercases hash
  let capturedTransferInsert = null;
  const mockTransferDb = {
    query: async (sql, params) => {
      capturedTransferInsert = { sql, params };
      return { rows: [] };
    },
  };
  const mixedCaseHash = '0x' + 'AB'.repeat(32);
  const transferConflictResult = await realCreateTransfer({
    sessionId: 'sess-1',
    txHash: mixedCaseHash,
    amount: '4.000000',
  }, mockTransferDb);
  assert.strictEqual(transferConflictResult, null);
  assert.ok(
    /ON CONFLICT DO NOTHING RETURNING \*/i.test(capturedTransferInsert.sql),
    'createTransfer must use generic ON CONFLICT DO NOTHING RETURNING * to catch functional LOWER(tx_hash) conflicts'
  );
  assert.strictEqual(capturedTransferInsert.sql.includes('ON CONFLICT (tx_hash)'), false);
  assert.strictEqual(capturedTransferInsert.params[1], mixedCaseHash.toLowerCase());

  // 18. adminController.approveRegistrationPayment returns HTTP 409 on PostgreSQL 23505 unique violation
  const origWithTx = db.withTransaction;
  const origGetSettings = systemSettingsRepository.getSettings;
  const origRegFindById = registrationPaymentRepository.findById;
  const origAutoVerifyEnv = process.env.BSC_AUTO_VERIFY_ENABLED;
  let userActivatedDuring23505 = false;
  try {
    process.env.BSC_AUTO_VERIFY_ENABLED = 'false';
    systemSettingsRepository.getSettings = async () => ({ bsc_confirmation_requirement: 15 });
    registrationPaymentRepository.findById = async () => null;
    db.withTransaction = async () => {
      const pgErr = new Error('duplicate key value violates unique constraint "idx_crypto_transfers_tx_hash_lower_unique"');
      pgErr.code = '23505';
      throw pgErr;
    };

    const req23505 = {
      params: { paymentId: 'pay-23505' },
      body: {
        verificationChecklist: {
          contractVerified: true,
          networkVerified: true,
          amountVerified: true,
          recipientVerified: true,
          statusAndConfirmationsVerified: true,
          notPreviouslyCredited: true,
        },
      },
      user: { id: 'admin-1' },
      ip: '127.0.0.1',
    };
    const res23505 = {
      statusCode: 200,
      payload: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.payload = body; return this; },
    };
    await adminController.approveRegistrationPayment(req23505, res23505);
    assert.strictEqual(res23505.statusCode, 409);
    assert.strictEqual(res23505.payload.code, 'TXID_ALREADY_CREDITED');
    assert.strictEqual(userActivatedDuring23505, false);
  } finally {
    process.env.BSC_AUTO_VERIFY_ENABLED = origAutoVerifyEnv;
    db.withTransaction = origWithTx;
    systemSettingsRepository.getSettings = origGetSettings;
    registrationPaymentRepository.findById = origRegFindById;
  }

  // 19. paymentSettlement.settleTransfer flags replay without crediting balances on duplicate transfer
  const origSettleWithTx = db.withTransaction;
  const origSessForUpdate = cryptoPaymentRepository.findByIdForUpdate;
  const origCreateTransfer = cryptoPaymentRepository.createTransfer;
  const origFindTransferByTx = cryptoPaymentRepository.findTransferByTxHash;
  const origFraudCreate = fraudFlagRepository.create;
  const origUserFindForUpdate = userRepository.findByIdForUpdate;
  const origTxCreate = transactionRepository.create;
  let fraudCreatedPayload = null;
  let creditedUserOrTx = false;
  try {
    db.withTransaction = async (fn) => fn({ query: async () => ({ rows: [] }) });
    cryptoPaymentRepository.findByIdForUpdate = async () => ({
      id: 'sess-current',
      user_id: 'user-replay',
      status: 'pending',
      transaction_id: 'tx-pending',
      deposit_address: OFFICIAL_WALLET,
      expected_amount: '4.000000',
      expires_at: new Date(Date.now() + 60000),
    });
    cryptoPaymentRepository.createTransfer = async () => null;
    cryptoPaymentRepository.findTransferByTxHash = async () => ({
      id: 'tr-existing',
      session_id: 'sess-other',
    });
    fraudFlagRepository.create = async (payload) => {
      fraudCreatedPayload = payload;
      return payload;
    };
    userRepository.findByIdForUpdate = async () => {
      creditedUserOrTx = true;
      return null;
    };
    transactionRepository.create = async () => {
      creditedUserOrTx = true;
      return null;
    };

    const settleRes = await settleTransfer({
      sessionId: 'sess-current',
      transfer: {
        txHash: HASH_VALID_REG,
        fromAddress: SENDER_WALLET,
        toAddress: OFFICIAL_WALLET,
        tokenContract: OFFICIAL_CONTRACT,
        amount: '4.000000',
        confirmations: 15,
      },
    });
    assert.strictEqual(settleRes.outcome, 'duplicate_other_session');
    assert.ok(fraudCreatedPayload && fraudCreatedPayload.userId === 'user-replay');
    assert.strictEqual(creditedUserOrTx, false, 'Replay transfer must never credit balances or commissions');
  } finally {
    db.withTransaction = origSettleWithTx;
    cryptoPaymentRepository.findByIdForUpdate = origSessForUpdate;
    cryptoPaymentRepository.createTransfer = origCreateTransfer;
    cryptoPaymentRepository.findTransferByTxHash = origFindTransferByTx;
    fraudFlagRepository.create = origFraudCreate;
    userRepository.findByIdForUpdate = origUserFindForUpdate;
    transactionRepository.create = origTxCreate;
  }

  // 15. QR matrix check for 42-char BSC receiving address & frontend TRC20-address/secret scan
  const qrPath = path.join(__dirname, '../../../frontend/lib/qr.js');
  const qrSource = fs.readFileSync(qrPath, 'utf8').replace(/^\/\/.*\n/gm, '').replace(/export function makeQrMatrix/, 'function makeQrMatrix');
  const qrMod = { exports: {} };
  new Function('module', `${qrSource}\nmodule.exports = { makeQrMatrix };`)(qrMod);
  const qrMatrix = qrMod.exports.makeQrMatrix(OFFICIAL_WALLET);
  assert.strictEqual(qrMatrix.length, 29, '42-char BSC address must fit Version 3 (29x29) QR matrix');

  const frontendDir = path.join(__dirname, '../../../frontend');
  const scanFrontend = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scanFrontend(full);
      else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
        const txt = fs.readFileSync(full, 'utf8');
        assert.strictEqual(/TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26|TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t/.test(txt), false, `Old TRON address/contract found in ${full}`);
        assert.strictEqual(/SERVICE_ROLE|SUPABASE_SECRET_KEY|PRIVATE_KEY|SEED_PHRASE|MNEMONIC/i.test(txt), false, `Secret reference found in ${full}`);
      }
    }
  };
  scanFrontend(frontendDir);

  // 20. Final Network Policy: TRON/TRC20 retired across repos, controllers, admin actions, SQL & file tree
  const noopDb = { query: async () => ({ rows: [] }) };
  await assert.rejects(
    realRegPaymentCreate({
      userId: 'u1',
      amount: '4.000000',
      network: 'TRC20',
      depositAddress: OFFICIAL_WALLET,
      tokenContract: OFFICIAL_CONTRACT,
      txHash: HASH_VALID_REG,
      evidencePath: 'a.png',
      evidenceMimeType: 'image/png',
      evidenceSizeBytes: 10,
    }, noopDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );
  await assert.rejects(
    realCreateSession({
      userId: 'u1',
      reference: 'RFX-TRC',
      network: 'TRC20',
      chainId: 56,
      depositAddress: OFFICIAL_WALLET,
      expectedAmount: '4.000000',
      expiresAt: new Date(Date.now() + 60000),
    }, noopDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );
  await assert.rejects(
    realCreateSession({
      userId: 'u1',
      reference: 'RFX-WRONG-CHAIN',
      network: 'BEP20',
      chainId: 1,
      depositAddress: OFFICIAL_WALLET,
      expectedAmount: '4.000000',
      expiresAt: new Date(Date.now() + 60000),
    }, noopDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );
  await assert.rejects(
    realCreateTransfer({
      sessionId: 'sess-1',
      txHash: HASH_VALID_REG,
      network: 'TRC20',
      amount: '4.000000',
    }, noopDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );
  await assert.rejects(
    realTxCreate({
      userId: 'u1',
      type: 'registration',
      amount: '4.000000',
      rail: 'usdt_trc20',
    }, noopDb),
    (e) => e.code === 'NETWORK_RETIRED'
  );

  // Controller-level rejection when client sends TRC20 / usdt_trc20
  const ctrlRes = () => {
    const r = { statusCode: 200, body: null };
    r.status = (c) => { r.statusCode = c; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
  };
  const payoutsRes = ctrlRes();
  await authController.setPayoutAddress(
    { user: { id: 'u1' }, body: { address: MEMBER_PAYOUT_1, network: 'TRC20' }, ip: '127.0.0.1' },
    payoutsRes
  );
  assert.strictEqual(payoutsRes.statusCode, 400);
  assert.strictEqual(payoutsRes.body.code, 'NETWORK_NOT_SUPPORTED');

  const initRes = ctrlRes();
  await paymentController.initiateCryptoPayment(
    { user: { id: 'u1', isPaid: false, accountStatus: 'pending_payment' }, body: { network: 'TRC20' } },
    initRes
  );
  assert.strictEqual(initRes.statusCode, 400);
  assert.strictEqual(initRes.body.code, 'NETWORK_NOT_SUPPORTED');

  const subRes = ctrlRes();
  await paymentController.submitRegistrationPayment(
    { user: { id: 'u1', role: 'user', isPaid: false, accountStatus: 'pending_payment' }, headers: {}, body: { network: 'TRC20', txHash: HASH_VALID_REG } },
    subRes
  );
  assert.strictEqual(subRes.statusCode, 400);
  assert.strictEqual(subRes.body.code, 'NETWORK_NOT_SUPPORTED');

  const wdRes = ctrlRes();
  await withdrawalController.requestWithdrawal(
    { user: { id: 'u1', role: 'user', isPaid: true, accountStatus: 'active' }, headers: {}, body: { amount: '15.00', rail: 'usdt_trc20' } },
    wdRes
  );
  assert.strictEqual(wdRes.statusCode, 400);
  assert.strictEqual(wdRes.body.code, 'NETWORK_NOT_SUPPORTED');

  // Admin endpoints block verification/approval/payout on historical TRC20 rows while keeping records intact
  const prevRegFind = registrationPaymentRepository.findById;
  const prevWdFind = withdrawalRepository.findById;
  const prevWdFindForUpdate = withdrawalRepository.findByIdForUpdate;
  const prevWithTx = db.withTransaction;
  const prevGetSettingsAdmin = systemSettingsRepository.getSettings;
  const prevAutoVerify = process.env.BSC_AUTO_VERIFY_ENABLED;
  try {
    process.env.BSC_AUTO_VERIFY_ENABLED = 'true';
    systemSettingsRepository.getSettings = async () => ({ bsc_confirmation_requirement: 15 });
    registrationPaymentRepository.findById = async () => ({
      id: 'leg-pay-1',
      network: 'TRC20',
      tx_hash: 'a'.repeat(64),
      status: 'pending_review',
    });
    const verifyLegacyRes = ctrlRes();
    await adminController.verifyRegistrationPaymentOnChain({ params: { paymentId: 'leg-pay-1' }, user: { id: 'admin-1' }, ip: '127.0.0.1' }, verifyLegacyRes);
    assert.strictEqual(verifyLegacyRes.statusCode, 400);
    assert.strictEqual(verifyLegacyRes.body.code, 'NETWORK_RETIRED');

    const approveLegacyRes = ctrlRes();
    await adminController.approveRegistrationPayment({
      params: { paymentId: 'leg-pay-1' },
      body: {
        verificationChecklist: {
          contractVerified: true,
          networkVerified: true,
          amountVerified: true,
          recipientVerified: true,
          statusAndConfirmationsVerified: true,
          notPreviouslyCredited: true,
        },
      },
      user: { id: 'admin-1' },
      ip: '127.0.0.1',
    }, approveLegacyRes);
    assert.strictEqual(approveLegacyRes.statusCode, 400);
    assert.strictEqual(approveLegacyRes.body.code, 'NETWORK_RETIRED');

    withdrawalRepository.findById = async () => ({
      id: 'leg-wd-1',
      rail: 'usdt_trc20',
      network: 'TRC20',
      status: 'processing',
    });
    withdrawalRepository.findByIdForUpdate = async () => ({
      id: 'leg-wd-1',
      rail: 'usdt_trc20',
      network: 'TRC20',
      status: 'pending',
    });
    db.withTransaction = async (fn) => fn({ query: async () => ({ rows: [] }) });

    const verifyWdLegacyRes = ctrlRes();
    await adminController.verifyWithdrawalPayoutOnChain({ params: { withdrawalId: 'leg-wd-1' }, body: { txHash: HASH_VALID_REG }, user: { id: 'admin-1' } }, verifyWdLegacyRes);
    assert.strictEqual(verifyWdLegacyRes.statusCode, 400);
    assert.strictEqual(verifyWdLegacyRes.body.code, 'NETWORK_RETIRED');

    const payWdLegacyRes = ctrlRes();
    await adminController.markWithdrawalPaid({ params: { withdrawalId: 'leg-wd-1' }, body: { paymentConfirmed: true, txHash: HASH_VALID_REG }, user: { id: 'admin-1' }, ip: '127.0.0.1' }, payWdLegacyRes);
    assert.strictEqual(payWdLegacyRes.statusCode, 400);
    assert.strictEqual(payWdLegacyRes.body.code, 'NETWORK_RETIRED');

    const approveWdLegacyRes = ctrlRes();
    await adminController.approveWithdrawal({ params: { withdrawalId: 'leg-wd-1' }, body: {}, user: { id: 'admin-1' }, ip: '127.0.0.1' }, approveWdLegacyRes);
    assert.strictEqual(approveWdLegacyRes.statusCode, 400);
    assert.strictEqual(approveWdLegacyRes.body.code, 'NETWORK_RETIRED');
  } finally {
    process.env.BSC_AUTO_VERIFY_ENABLED = prevAutoVerify;
    registrationPaymentRepository.findById = prevRegFind;
    withdrawalRepository.findById = prevWdFind;
    withdrawalRepository.findByIdForUpdate = prevWdFindForUpdate;
    db.withTransaction = prevWithTx;
    systemSettingsRepository.getSettings = prevGetSettingsAdmin;
  }

  // Migration 006 SQL & deleted obsolete files checks
  assert.ok(mig006Sql.includes("CHECK (active_network = 'BEP20')"), 'Migration 006 must lock active_network to BEP20');
  assert.ok(mig006Sql.includes('reject_new_trc20_records'), 'Migration 006 must block new TRC20 inserts via trigger');
  const obsoletePaths = [
    path.join(__dirname, '../services/tronVerification.js'),
    path.join(__dirname, '../services/usdtTrc20.js'),
    path.join(__dirname, '../utils/tronAddress.js'),
    path.join(__dirname, '../../../frontend/lib/tron.js'),
  ];
  for (const p of obsoletePaths) {
    assert.strictEqual(fs.existsSync(p), false, `Obsolete TRON file must remain deleted: ${p}`);
  }

  console.log('All 20 BSC BEP20 migration checks passed');
})().catch((err) => {
  resetRpcTransport();
  resetMetadataCache();
  console.error(err);
  process.exit(1);
});
