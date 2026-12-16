/**
 * Comprehensive verification suite for Registration Payment Verification,
 * Admin Verification Workflow, Member Withdrawal Wallet ($15 USDT minimum),
 * Concurrency/Idempotency, Auth Guards, and RLS/Migration Integrity.
 *
 * Run from backend/: node src/scripts/testPaymentAndWithdrawalFlows.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_offline_verification_12345';
process.env.PAYMENTS_MODE = 'manual';
process.env.WITHDRAWALS_ENABLED = 'true';
process.env.EVIDENCE_STORAGE_MODE = 'local';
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
  withdrawalRepository,
  adminLogRepository,
  registrationPaymentRepository,
  emailNotificationRepository,
} = require('../repositories');

const { parseMultipartBuffer } = require('../middleware/uploadEvidence');
const { requireActivated, restrictTo } = require('../middleware/auth');
const authController = require('../controllers/authController');
const paymentController = require('../controllers/paymentController');
const referralController = require('../controllers/referralController');
const withdrawalController = require('../controllers/withdrawalController');
const adminController = require('../controllers/adminController');
const { toChecksumAddress } = require('../utils/bscAddress');
const { parseUsdt, toUsdtString } = require('../utils/money');
const { DEFAULT_BSC_USDT_CONTRACT, DEFAULT_BSC_RECEIVING_ADDRESS } = require('../services/bscVerification');

const DEPOSIT_ADDR = DEFAULT_BSC_RECEIVING_ADDRESS;
const PAYOUT_ADDR_1 = toChecksumAddress('0x' + '44'.repeat(20));
const PAYOUT_ADDR_2 = toChecksumAddress('0x' + '55'.repeat(20));

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

function mockRes() {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.send = (d) => { res.body = d; return res; };
  return res;
}

function buildMultipart(fields, file) {
  const boundary = '----RefrixTestBoundary12345';
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.filename}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`
      )
    );
    parts.push(file.buffer);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    buffer: Buffer.concat(parts),
  };
}

(async () => {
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
      bsc_deposit_address: DEPOSIT_ADDR,
      bsc_usdt_contract: DEFAULT_BSC_USDT_CONTRACT,
      bsc_confirmation_requirement: 15,
      platform_deposit_address: DEPOSIT_ADDR,
      usdt_token_contract: DEFAULT_BSC_USDT_CONTRACT,
      payment_instructions: null,
      crypto_confirmation_requirement: 15,
      fx_cache_ttl_seconds: 300,
      fx_max_stale_seconds: 86400,
    },
  };

  // Pre-seed an active referrer and an admin
  state.users.admin1 = {
    id: 'admin1',
    full_name: 'Refrix Admin',
    email: 'admin@refrix.test',
    phone: '254700000001',
    role: 'admin',
    is_paid: true,
    is_banned: false,
    account_status: 'active',
    referral_code: 'ADMIN001',
    referred_by_id: null,
    wallet_balance: '50.000000',
    total_earned: '50.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 5,
    payout_address: PAYOUT_ADDR_2,
    created_at: new Date(),
  };

  state.users.ref1 = {
    id: 'ref1',
    full_name: 'Active Referrer',
    email: 'ref1@refrix.test',
    phone: '254711111111',
    role: 'user',
    is_paid: true,
    is_banned: false,
    account_status: 'active',
    referral_code: 'ACTIVE01',
    referred_by_id: null,
    wallet_balance: '10.000000',
    total_earned: '10.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 3,
    payout_address: null,
    created_at: new Date(),
  };

  // Wire repository mocks
  let idSeq = 1;
  const nextId = (prefix) => `${prefix}_${idSeq++}`;

  const mockClient = {
    async query(sql, params = []) {
      if (sql.includes('UPDATE wallet_transactions')) {
        for (const row of state.ledger) {
          if (row.relatedWithdrawalId === params[0] && row.type === 'withdrawal' && row.status === 'pending') {
            row.status = sql.includes("'completed'") ? 'completed' : 'reversed';
          }
        }
        return { rows: [] };
      }
      if (sql.includes('FROM withdrawals WHERE user_id') && sql.includes('status IN')) {
        const has = Object.values(state.withdrawals).some(
          (w) => w.user_id === params[0] && ['pending', 'approved', 'processing'].includes(w.status)
        );
        return { rows: has ? [{ '?column?': 1 }] : [] };
      }
      if (sql.includes('INSERT INTO payout_address_changes')) return { rows: [] };
      return { rows: [] };
    },
  };

  db.withTransaction = async (fn) => fn(mockClient);
  systemSettingsRepository.getSettings = async () => state.settings;

  userRepository.findById = async (id) => state.users[id] || null;
  userRepository.findByIdForUpdate = async (id) => state.users[id] || null;
  userRepository.findByEmail = async (e) => Object.values(state.users).find((u) => u.email === e.toLowerCase().trim()) || null;
  userRepository.findByPhone = async (p) => Object.values(state.users).find((u) => u.phone === p.trim()) || null;
  userRepository.findByReferralCode = async (c) =>
    Object.values(state.users).find((u) => (u.referral_code || '').toUpperCase() === String(c).toUpperCase()) || null;
  userRepository.findByPayoutAddress = async (a) => Object.values(state.users).find((u) => u.payout_address === a) || null;
  userRepository.setPayoutAddress = async (id, addr) => {
    state.users[id].payout_address = addr;
    return state.users[id];
  };
  userRepository.create = async (d) => {
    const id = nextId('user');
    const row = {
      id,
      full_name: d.fullName,
      email: d.email,
      phone: d.phone,
      password_hash: d.passwordHash,
      referral_code: d.referralCode || null,
      referred_by_id: d.referredById || null,
      role: d.role || 'user',
      is_paid: !!d.isPaid,
      is_banned: false,
      account_status: d.accountStatus || 'pending_payment',
      activated_at: d.activatedAt || null,
      wallet_balance: '0.000000',
      total_earned: '0.000000',
      total_withdrawn: '0.000000',
      qualified_referrals_count: 0,
      payout_address: null,
      created_at: new Date(),
    };
    state.users[id] = row;
    return row;
  };
  let forcedCodeAttempt = 0;
  userRepository.activateWithUniqueReferralCode = async (id, genFn) => {
    const u = state.users[id];
    if (!u) return null;
    if (u.is_paid && u.account_status === 'active' && u.referral_code) return u;
    for (let i = 0; i < 10; i++) {
      // Simulate collision on first attempt to verify retry logic
      const candidate = forcedCodeAttempt++ === 0 ? 'ACTIVE01' : genFn();
      const collision = Object.values(state.users).find((x) => x.referral_code === candidate && x.id !== id);
      if (collision) continue;
      u.is_paid = true;
      u.account_status = 'active';
      u.activated_at = new Date();
      u.referral_code = candidate;
      return u;
    }
    throw new Error('Unique referral code collision');
  };
  userRepository.updateWalletBalance = async (id, dBal, dEarned, dWithdrawn) => {
    const u = state.users[id];
    const parseSigned = (v) => {
      const s = String(v);
      return s.startsWith('-') ? -parseUsdt(s.slice(1)) : parseUsdt(s);
    };
    u.wallet_balance = toUsdtString(parseUsdt(u.wallet_balance) + parseSigned(dBal));
    u.total_earned = toUsdtString(parseUsdt(u.total_earned) + parseSigned(dEarned));
    u.total_withdrawn = toUsdtString(parseUsdt(u.total_withdrawn) + parseSigned(dWithdrawn));
    return u;
  };
  userRepository.incrementQualifiedReferrals = async (id) => {
    state.users[id].qualified_referrals_count += 1;
  };

  referralRepository.create = async (rId, eId, level) => {
    const row = { id: nextId('ref'), referrer_id: rId, referee_id: eId, level, status: 'pending', commission_paid: false, commission_amount: '0.000000' };
    state.referrals.push(row);
    return row;
  };
  referralRepository.findPair = async (rId, eId) => state.referrals.find((r) => r.referrer_id === rId && r.referee_id === eId) || null;
  referralRepository.markQualified = async (id, amt) => {
    const r = state.referrals.find((x) => x.id === id);
    if (!r || r.status === 'qualified') return null;
    r.status = 'qualified';
    r.commission_paid = true;
    r.commission_amount = amt;
    return r;
  };

  transactionRepository.create = async (d) => {
    const row = { id: nextId('tx'), ...d, tx_hash: d.txHash || null };
    state.txs[row.id] = row;
    return row;
  };
  transactionRepository.updateStatus = async (id, status, details = {}) => {
    const tx = state.txs[id];
    if (!tx) return null;
    tx.status = status;
    if (details.txHash) tx.tx_hash = details.txHash;
    return tx;
  };
  transactionRepository.findCompletedByTxHash = async (h) =>
    Object.values(state.txs).find((t) => (t.tx_hash || '').toLowerCase() === String(h).toLowerCase() && t.status === 'completed') || null;

  cryptoPaymentRepository.createTransfer = async (d) => {
    const key = d.txHash.toLowerCase();
    if (state.transfers[key]) return null;
    const row = { id: nextId('tr'), ...d, tx_hash: key };
    state.transfers[key] = row;
    return row;
  };
  cryptoPaymentRepository.findTransferByTxHash = async (h) => state.transfers[String(h).toLowerCase()] || null;

  registrationPaymentRepository.create = async (d) => {
    const id = d.id || nextId('pay');
    const row = {
      id,
      user_id: d.userId,
      transaction_id: d.transactionId,
      amount: d.amount,
      currency: d.currency || 'USDT',
      network: d.network || 'BEP20',
      deposit_address: d.depositAddress,
      token_contract: d.tokenContract,
      tx_hash: d.txHash.toLowerCase(),
      evidence_storage_provider: d.evidenceStorageProvider,
      evidence_path: d.evidencePath,
      evidence_mime_type: d.evidenceMimeType,
      evidence_size_bytes: d.evidenceSizeBytes,
      evidence_sha256: d.evidenceSha256,
      status: d.status || 'pending_review',
      verification_method: d.verificationMethod || 'manual',
      verification_checklist: null,
      onchain_verification_data: null,
      admin_note: null,
      rejection_reason: null,
      reviewed_by_id: null,
      reviewed_at: null,
      idempotency_key: d.idempotencyKey || null,
      created_at: new Date(),
      updated_at: new Date(),
    };
    state.payments[id] = row;
    return row;
  };
  registrationPaymentRepository.findById = async (id) => state.payments[id] || null;
  registrationPaymentRepository.findByIdForUpdate = async (id) => state.payments[id] || null;
  registrationPaymentRepository.findByTxHash = async (h) =>
    Object.values(state.payments).find((p) => p.tx_hash === String(h).toLowerCase()) || null;
  registrationPaymentRepository.findByIdempotencyKey = async (uid, key) =>
    Object.values(state.payments).find((p) => p.user_id === uid && p.idempotency_key === key) || null;
  registrationPaymentRepository.findPendingByUser = async (uid) =>
    Object.values(state.payments).find((p) => p.user_id === uid && p.status === 'pending_review') || null;
  registrationPaymentRepository.findByUser = async (uid) =>
    Object.values(state.payments).filter((p) => p.user_id === uid);
  registrationPaymentRepository.updateReview = async (id, fields) => {
    const p = state.payments[id];
    if (!p) return null;
    p.status = fields.status;
    p.reviewed_by_id = fields.reviewedById;
    p.reviewed_at = new Date();
    if (fields.verificationChecklist) p.verification_checklist = fields.verificationChecklist;
    if (fields.adminNote !== undefined) p.admin_note = fields.adminNote;
    if (fields.rejectionReason !== undefined) p.rejection_reason = fields.rejectionReason;
    return p;
  };

  withdrawalRepository.create = async (d) => {
    const id = nextId('wd');
    const row = {
      id,
      user_id: d.userId,
      amount: d.amount,
      rail: d.rail,
      currency: d.currency,
      payout_address_snapshot: d.payoutAddressSnapshot,
      network_fee: d.networkFee,
      status: d.status || 'pending',
      source_referral_amount: d.sourceReferralAmount,
      source_company_amount: d.sourceCompanyAmount,
      idempotency_key: d.idempotencyKey || null,
      tx_hash: null,
      rejection_reason: null,
      admin_note: null,
      created_at: new Date(),
    };
    state.withdrawals[id] = row;
    return row;
  };
  withdrawalRepository.findByIdForUpdate = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.findByUser = async (uid) => Object.values(state.withdrawals).filter((w) => w.user_id === uid);
  withdrawalRepository.findByIdempotencyKey = async (uid, key) =>
    Object.values(state.withdrawals).find((w) => w.user_id === uid && w.idempotency_key === key) || null;
  withdrawalRepository.findByTxHash = async (h) =>
    Object.values(state.withdrawals).find((w) => (w.tx_hash || '').toLowerCase() === String(h).toLowerCase()) || null;
  withdrawalRepository.getDailyWithdrawalStats = async () => ({ dailyCount: 0, dailyTotal: 0, dailyTotalExact: '0' });
  withdrawalRepository.updateStatus = async (id, status, adminId, note, _mpesa, _client, txHash, rejReason) => {
    const w = state.withdrawals[id];
    if (!w) return null;
    w.status = status;
    w.processed_by_id = adminId;
    if (note) w.admin_note = note;
    if (txHash) w.tx_hash = txHash;
    if (rejReason) w.rejection_reason = rejReason;
    return w;
  };

  walletTransactionRepository.create = async (d) => { state.ledger.push(d); return d; };
  notificationRepository.create = async (d) => { state.notifs.push(d); return d; };
  emailNotificationRepository.create = async (d) => ({ id: nextId('em'), ...d });
  emailNotificationRepository.updateStatus = async (_id, s) => ({ id: _id, status: s });
  adminLogRepository.create = async (d) => { state.adminLogs.push(d); return d; };

  // =========================================================================
  // TEST 1: Registration -> pending_payment, NO referral code, referral/withdraw locked
  // =========================================================================
  const regRes = mockRes();
  await authController.register(
    {
      body: {
        fullName: 'Alice Member',
        email: 'alice@refrix.test',
        phone: '0722000001',
        password: 'Password123!',
        referralCode: 'ACTIVE01',
      },
      ip: '127.0.0.1',
      headers: {},
    },
    regRes
  );
  assert.strictEqual(regRes.statusCode, 201);
  assert.strictEqual(regRes.body.user.accountStatus, 'pending_payment');
  assert.strictEqual(regRes.body.user.isPaid, false);
  assert.strictEqual(regRes.body.user.referralCode, null, 'Pending user must NOT receive a referral code');

  const aliceId = regRes.body.user.id;
  const alicePendingReqUser = { id: aliceId, role: 'user', isPaid: false, accountStatus: 'pending_payment', referralCode: null };

  // Referral link & requireActivated middleware must block pending user
  let nextCalled = false;
  const guardRes = mockRes();
  requireActivated({ user: alicePendingReqUser }, guardRes, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(guardRes.statusCode, 403);
  assert.strictEqual(guardRes.body.code, 'ACCOUNT_NOT_ACTIVATED');

  const linkBlocked = mockRes();
  await referralController.getReferralLink({ user: alicePendingReqUser }, linkBlocked);
  assert.strictEqual(linkBlocked.statusCode, 403);

  // Admin exemption: requireActivated allows admin even without member payment
  let adminNext = false;
  requireActivated({ user: { id: 'admin1', role: 'admin', isPaid: true, accountStatus: 'active' } }, mockRes(), () => { adminNext = true; });
  assert.strictEqual(adminNext, true);

  // =========================================================================
  // TEST 2: Evidence upload validation (magic bytes + spoof rejection) & TXID uniqueness
  // =========================================================================
  const badUpload = buildMultipart(
    { txHash: '0x' + '1'.repeat(64) },
    { fieldName: 'screenshot', filename: 'evil.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload=alert(1)>') }
  );
  assert.throws(() => parseMultipartBuffer(badUpload.buffer, badUpload.contentType), /Unsupported screenshot format/);

  const goodUpload = buildMultipart(
    { txHash: '0x' + '1'.repeat(64) },
    { fieldName: 'screenshot', filename: 'proof.png', mimeType: 'image/png', buffer: VALID_PNG }
  );
  const parsedGood = parseMultipartBuffer(goodUpload.buffer, goodUpload.contentType);
  assert.strictEqual(parsedGood.uploadedFile.mimeType, 'image/png');
  assert.strictEqual(parsedGood.fields.txHash, '0x' + '1'.repeat(64));

  // Missing screenshot rejected
  const noImgRes = mockRes();
  await paymentController.submitRegistrationPayment(
    { user: alicePendingReqUser, body: { txHash: '0x' + 'b'.repeat(64) }, headers: {}, uploadedFile: null, ip: '127.0.0.1' },
    noImgRes
  );
  assert.strictEqual(noImgRes.statusCode, 400);

  // Valid submission by Alice (ignores any frontend-supplied amount)
  const txHash1 = '0x' + 'b'.repeat(64);
  const sub1Res = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: alicePendingReqUser,
      body: { txHash: txHash1, amount: '0.01', idempotencyKey: 'idem-pay-1' },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'abc' },
      ip: '127.0.0.1',
    },
    sub1Res
  );
  assert.strictEqual(sub1Res.statusCode, 201);
  assert.strictEqual(sub1Res.body.payment.rawAmount, '4.00', 'Must enforce server-side configured 4.00 USDT fee');
  assert.strictEqual(sub1Res.body.payment.status, 'pending_review');
  const payment1Id = sub1Res.body.payment.id;

  // Idempotent replay with same key returns existing payment without duplicating
  const subReplay = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: alicePendingReqUser,
      body: { txHash: txHash1, idempotencyKey: 'idem-pay-1' },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'abc' },
      ip: '127.0.0.1',
    },
    subReplay
  );
  assert.strictEqual(subReplay.statusCode, 200);
  assert.strictEqual(subReplay.body.idempotentReplay, true);

  // Another user submitting the SAME TXID must be rejected (409 DUPLICATE_TXID)
  const bob = await userRepository.create({
    fullName: 'Bob Member',
    email: 'bob@refrix.test',
    phone: '254722000002',
    passwordHash: 'hash',
    isPaid: false,
    accountStatus: 'pending_payment',
  });
  const dupTxRes = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: { id: bob.id, role: 'user', isPaid: false, accountStatus: 'pending_payment' },
      body: { txHash: txHash1.toUpperCase() },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'abc' },
      ip: '127.0.0.1',
    },
    dupTxRes
  );
  assert.strictEqual(dupTxRes.statusCode, 409);
  assert.strictEqual(dupTxRes.body.code, 'DUPLICATE_TXID');

  // =========================================================================
  // TEST 3: Unauthorized admin action blocked + Payment review checklist + Resubmission + Atomic Approval
  // =========================================================================
  let adminBlocked = false;
  const unauthRes = mockRes();
  restrictTo('admin')({ user: alicePendingReqUser }, unauthRes, () => { adminBlocked = true; });
  assert.strictEqual(adminBlocked, false);
  assert.strictEqual(unauthRes.statusCode, 403);

  // Admin requests resubmission on payment1 (account stays pending_payment)
  const resubRes = mockRes();
  await adminController.requestRegistrationPaymentResubmission(
    { params: { paymentId: payment1Id }, body: { reason: 'Screenshot cropped, please upload full confirmation.' }, user: { id: 'admin1' }, ip: '127.0.0.1' },
    resubRes
  );
  assert.strictEqual(resubRes.statusCode, 200);
  assert.strictEqual(state.payments[payment1Id].status, 'resubmission_requested');
  assert.strictEqual(state.users[aliceId].is_paid, false);
  assert.strictEqual(state.users[aliceId].referral_code, null);

  // Alice submits new TXID after resubmission
  const txHash2 = '0x' + 'c'.repeat(64);
  const sub2Res = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: alicePendingReqUser,
      body: { txHash: txHash2 },
      headers: {},
      uploadedFile: { buffer: VALID_PNG, mimeType: 'image/png', ext: 'png', sizeBytes: VALID_PNG.length, sha256: 'def' },
      ip: '127.0.0.1',
    },
    sub2Res
  );
  assert.strictEqual(sub2Res.statusCode, 201);
  const payment2Id = sub2Res.body.payment.id;

  // Screenshot alone / incomplete checklist cannot approve payment
  const badChecklistRes = mockRes();
  await adminController.approveRegistrationPayment(
    {
      params: { paymentId: payment2Id },
      body: { verificationChecklist: { contractVerified: true, networkVerified: true } },
      user: { id: 'admin1' },
      ip: '127.0.0.1',
    },
    badChecklistRes
  );
  assert.strictEqual(badChecklistRes.statusCode, 400);
  assert.strictEqual(badChecklistRes.body.code, 'CHECKLIST_INCOMPLETE');
  assert.strictEqual(state.users[aliceId].is_paid, false);

  // Complete 6-point checklist approves payment, activates user, assigns unique referral code (with collision retry), pays L1 commission
  const fullChecklist = {
    contractVerified: true,
    networkVerified: true,
    amountVerified: true,
    recipientVerified: true,
    statusAndConfirmationsVerified: true,
    notPreviouslyCredited: true,
  };
  const approvePayRes = mockRes();
  await adminController.approveRegistrationPayment(
    {
      params: { paymentId: payment2Id },
      body: { verificationChecklist: fullChecklist, adminNote: 'Verified on BscScan' },
      user: { id: 'admin1' },
      ip: '127.0.0.1',
    },
    approvePayRes
  );
  assert.strictEqual(approvePayRes.statusCode, 200);
  assert.strictEqual(state.payments[payment2Id].status, 'approved');
  assert.strictEqual(state.users[aliceId].account_status, 'active');
  assert.strictEqual(state.users[aliceId].is_paid, true);
  assert.ok(state.users[aliceId].referral_code && state.users[aliceId].referral_code !== 'ACTIVE01');
  assert.strictEqual(state.users.ref1.wallet_balance, '12.500000', 'L1 referrer should receive 2.50 USDT');
  assert.ok(state.adminLogs.some((l) => l.action === 'APPROVE_REGISTRATION_PAYMENT'));

  // =========================================================================
  // TEST 4: Withdrawal Rules ($15 min, balance, concurrency, payout address, admin lifecycle)
  // =========================================================================
  // Give Alice 20.00 USDT earned balance and 3 qualified referrals
  state.users[aliceId].wallet_balance = '20.000000';
  state.users[aliceId].total_earned = '20.000000';
  state.users[aliceId].qualified_referrals_count = 3;

  const aliceActiveUser = {
    id: aliceId,
    role: 'user',
    isPaid: true,
    accountStatus: 'active',
    referralCode: state.users[aliceId].referral_code,
  };

  // Reject invalid BEP20 address (such as TRON address) & platform deposit address
  const invalidAddrRes = mockRes();
  await authController.setPayoutAddress({ user: aliceActiveUser, body: { address: 'TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26' }, ip: '127.0.0.1' }, invalidAddrRes);
  assert.strictEqual(invalidAddrRes.statusCode, 400);

  const platAddrRes = mockRes();
  await authController.setPayoutAddress({ user: aliceActiveUser, body: { address: DEPOSIT_ADDR }, ip: '127.0.0.1' }, platAddrRes);
  assert.strictEqual(platAddrRes.statusCode, 400);

  // Save valid BEP20 address
  const saveAddrRes = mockRes();
  await authController.setPayoutAddress({ user: aliceActiveUser, body: { address: PAYOUT_ADDR_1 }, ip: '127.0.0.1' }, saveAddrRes);
  assert.strictEqual(saveAddrRes.statusCode, 200);
  assert.strictEqual(state.users[aliceId].payout_address, PAYOUT_ADDR_1);

  // Reject withdrawal below $15 USDT
  const belowMinRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: aliceActiveUser, body: { amount: '14.99' }, headers: {} }, belowMinRes);
  assert.strictEqual(belowMinRes.statusCode, 400);
  assert.strictEqual(belowMinRes.body.code, 'BELOW_MINIMUM_WITHDRAWAL');

  // Admin settings cannot lower min withdrawal below $15 USDT
  const lowerMinRes = mockRes();
  await adminController.updateSettings({ user: { id: 'admin1' }, body: { usdtMinWithdrawal: '10.00' }, ip: '127.0.0.1' }, lowerMinRes);
  assert.strictEqual(lowerMinRes.statusCode, 400);

  // Reject withdrawal exceeding available balance
  const overBalRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: aliceActiveUser, body: { amount: '25.00' }, headers: {} }, overBalRes);
  assert.strictEqual(overBalRes.statusCode, 400);
  assert.strictEqual(overBalRes.body.code, 'INSUFFICIENT_BALANCE');

  // Valid $15 USDT withdrawal reserves funds atomically
  const wd1Res = mockRes();
  await withdrawalController.requestWithdrawal(
    { user: aliceActiveUser, body: { amount: '15.00', idempotencyKey: 'wd-idem-1' }, headers: {} },
    wd1Res
  );
  assert.strictEqual(wd1Res.statusCode, 201);
  assert.strictEqual(state.users[aliceId].wallet_balance, '5.000000');
  const wd1Id = wd1Res.body.withdrawal.id;

  // Duplicate/concurrent withdrawal blocked while active
  const wdConcurrentRes = mockRes();
  await withdrawalController.requestWithdrawal({ user: aliceActiveUser, body: { amount: '15.00' }, headers: {} }, wdConcurrentRes);
  assert.strictEqual(wdConcurrentRes.statusCode, 409);
  assert.strictEqual(wdConcurrentRes.body.code, 'ACTIVE_WITHDRAWAL_EXISTS');

  // Admin lifecycle: pending -> approved -> processing -> paid (with TXID + confirmation)
  const wdApproveRes = mockRes();
  await adminController.approveWithdrawal({ params: { withdrawalId: wd1Id }, body: {}, user: { id: 'admin1' }, ip: '127.0.0.1' }, wdApproveRes);
  assert.strictEqual(wdApproveRes.statusCode, 200);
  assert.strictEqual(state.withdrawals[wd1Id].status, 'approved');

  const wdProcRes = mockRes();
  await adminController.markWithdrawalProcessing({ params: { withdrawalId: wd1Id }, body: {}, user: { id: 'admin1' }, ip: '127.0.0.1' }, wdProcRes);
  assert.strictEqual(wdProcRes.statusCode, 200);
  assert.strictEqual(state.withdrawals[wd1Id].status, 'processing');

  // Cannot mark paid without confirmation flag
  const wdPayNoConfirm = mockRes();
  await adminController.markWithdrawalPaid(
    { params: { withdrawalId: wd1Id }, body: { txHash: '0x' + 'd'.repeat(64), paymentConfirmed: false }, user: { id: 'admin1' }, ip: '127.0.0.1' },
    wdPayNoConfirm
  );
  assert.strictEqual(wdPayNoConfirm.statusCode, 400);

  const wdPayRes = mockRes();
  await adminController.markWithdrawalPaid(
    { params: { withdrawalId: wd1Id }, body: { txHash: '0x' + 'd'.repeat(64), paymentConfirmed: true }, user: { id: 'admin1' }, ip: '127.0.0.1' },
    wdPayRes
  );
  assert.strictEqual(wdPayRes.statusCode, 200);
  assert.strictEqual(state.withdrawals[wd1Id].status, 'paid');
  assert.strictEqual(state.users[aliceId].total_withdrawn, '15.000000');

  // Rejecting a second withdrawal refunds funds atomically + notifies member
  state.users[aliceId].wallet_balance = '20.000000';
  const wd2Res = mockRes();
  await withdrawalController.requestWithdrawal({ user: aliceActiveUser, body: { amount: '16.00' }, headers: {} }, wd2Res);
  assert.strictEqual(wd2Res.statusCode, 201);
  assert.strictEqual(state.users[aliceId].wallet_balance, '4.000000');
  const wd2Id = wd2Res.body.withdrawal.id;

  const wdRejectRes = mockRes();
  await adminController.rejectWithdrawal(
    { params: { withdrawalId: wd2Id }, body: { reason: 'Address flagged for verification' }, user: { id: 'admin1' }, ip: '127.0.0.1' },
    wdRejectRes
  );
  assert.strictEqual(wdRejectRes.statusCode, 200);
  assert.strictEqual(state.withdrawals[wd2Id].status, 'rejected');
  assert.strictEqual(state.users[aliceId].wallet_balance, '20.000000', 'Rejected withdrawal must refund balance');
  assert.ok(state.notifs.some((n) => n.type === 'withdrawal_paid'));
  assert.ok(state.notifs.some((n) => n.type === 'withdrawal_rejected'));

  // =========================================================================
  // TEST 5: Migration 004 RLS, Constraints & Frontend Secret Hygiene Checks
  // =========================================================================
  const migSql = fs.readFileSync(
    path.join(__dirname, '../config/migrations/004_payment_verification_and_withdrawals.sql'),
    'utf8'
  );
  const expectedRlsTables = [
    'users', 'system_settings', 'referrals', 'transactions', 'withdrawals',
    'wallet_transactions', 'fraud_flags', 'notifications', 'otp_verifications',
    'admin_logs', 'payout_address_changes', 'crypto_payment_sessions',
    'crypto_transfers', 'registration_payments',
  ];
  for (const tbl of expectedRlsTables) {
    assert.ok(migSql.includes(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY;`), `Missing RLS enable on ${tbl}`);
  }
  assert.ok(migSql.includes('idx_registration_payments_tx_hash_unique'));
  assert.ok(migSql.includes('idx_withdrawals_one_active_per_user'));
  assert.ok(migSql.includes('amount >= 15.000000'));
  assert.ok(migSql.includes('TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26'), 'Migration 004 historical seed preserved');
  assert.ok(
    migSql.indexOf('ADD COLUMN IF NOT EXISTS paid_at') < migSql.indexOf("SET status = 'paid'"),
    'paid_at column must be added before UPDATE withdrawals SET status = paid'
  );

  // Verify Migration 004 & Migration 006 constraints and platform deposit defaults
  const mig006Sql = fs.readFileSync(
    path.join(__dirname, '../config/migrations/006_migrate_trc20_to_bep20.sql'),
    'utf8'
  );
  assert.ok(mig006Sql.includes(DEFAULT_BSC_RECEIVING_ADDRESS), 'Migration 006 must set official BEP20 receiving address');
  assert.ok(mig006Sql.includes(DEFAULT_BSC_USDT_CONTRACT), 'Migration 006 must set BSC USDT contract');

  const prevEnvDeposit = process.env.BSC_USDT_RECEIVING_ADDRESS;
  delete process.env.BSC_USDT_RECEIVING_ADDRESS;
  const resolvedDefault = paymentController.resolveDepositConfig({});
  assert.strictEqual(resolvedDefault.depositAddressConfigured, true);
  assert.strictEqual(resolvedDefault.depositAddress, DEFAULT_BSC_RECEIVING_ADDRESS);
  const overrideAddr = toChecksumAddress('0x' + '88'.repeat(20));
  const resolvedOverride = paymentController.resolveDepositConfig({ bsc_deposit_address: overrideAddr });
  assert.strictEqual(resolvedOverride.depositAddress, overrideAddr);
  if (prevEnvDeposit !== undefined) process.env.BSC_USDT_RECEIVING_ADDRESS = prevEnvDeposit;

  // Ensure no service role key, private key, or secret key references in frontend source
  const frontendDir = path.join(__dirname, '../../../frontend');
  const checkFrontendFiles = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) checkFrontendFiles(full);
      else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
        const txt = fs.readFileSync(full, 'utf8');
        assert.strictEqual(/SERVICE_ROLE|SUPABASE_SECRET_KEY|PRIVATE_KEY|SEED_PHRASE|MNEMONIC/i.test(txt), false, `Secret reference found in ${full}`);
      }
    }
  };
  checkFrontendFiles(frontendDir);

  console.log('All payment verification, withdrawal wallet, security & RLS checks passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
