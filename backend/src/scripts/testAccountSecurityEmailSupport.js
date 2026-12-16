/**
 * Comprehensive verification suite for:
 * 1. Account Security (Forgot Password, Token Validation, Expiry, Single-Use, Reset, Password-Change Invalidation)
 * 2. Automated Account Emails (Account Created, Email Verification, Welcome — accurate pending vs active wording)
 * 3. Registration Payment Emails (Submitted, Rejected + Reason, Resubmission, Verified + Idempotent no-duplicate)
 * 4. Withdrawal Lifecycle Emails (Submitted, Approved != Completed, Processing, Paid with TXID, Rejected + Refund)
 * 5. Customer Support System (Ticket Creation, refrixworld@gmail.com Routing, XSS Escaping, Ownership & Admin Triage)
 * 6. Email Outbox Reliability (Failure Logging, Admin Retry, Idempotency Deduplication, Honest Unconfigured Failure, RLS SQL)
 *
 * Run from backend/: node src/scripts/testAccountSecurityEmailSupport.js
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_offline_verification_12345';
process.env.PAYMENTS_MODE = 'manual';
process.env.WITHDRAWALS_ENABLED = 'true';
process.env.EVIDENCE_STORAGE_MODE = 'local';
process.env.COMPANY_EMAIL = 'refrixworld@gmail.com';
process.env.FRONTEND_URL = 'https://refrix.example.com';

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
  authTokenRepository,
  emailNotificationRepository,
  supportTicketRepository,
} = require('../repositories');

const emailService = require('../services/emailService');
const { protect } = require('../middleware/auth');
const authController = require('../controllers/authController');
const paymentController = require('../controllers/paymentController');
const withdrawalController = require('../controllers/withdrawalController');
const adminController = require('../controllers/adminController');
const notificationController = require('../controllers/notificationController');
const supportController = require('../controllers/supportController');
const { getAppUrl } = require('../utils/appUrl');
const { toChecksumAddress } = require('../utils/bscAddress');
const { parseUsdt, toUsdtString } = require('../utils/money');
const { DEFAULT_BSC_USDT_CONTRACT, DEFAULT_BSC_RECEIVING_ADDRESS } = require('../services/bscVerification');

process.env.BSC_AUTO_VERIFY_ENABLED = 'false';

const DEPOSIT_ADDR = DEFAULT_BSC_RECEIVING_ADDRESS;
const PAYOUT_ADDR_1 = toChecksumAddress('0x' + '77'.repeat(20));

function mockRes() {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => { res.body = data; return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.send = (d) => { res.body = d; return res; };
  return res;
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
    authTokens: {},
    emailLogs: {},
    supportTickets: {},
    settings: {
      usdt_entry_amount: '4.000000',
      usdt_level1_reward: '2.500000',
      usdt_level2_reward: '1.000000',
      usdt_min_withdrawal: '15.000000',
      usdt_withdrawal_fee: '1.000000',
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

  let idSeq = 1;
  const nextId = () => crypto.randomUUID();
  const adminUuid = '00000000-0000-4000-8000-000000000001';

  state.users[adminUuid] = {
    id: adminUuid,
    full_name: 'Refrix Admin',
    email: 'admin@refrix.test',
    phone: '254700000001',
    password_hash: 'unused',
    role: 'admin',
    is_paid: true,
    is_banned: false,
    email_verified: true,
    account_status: 'active',
    referral_code: 'ADMIN001',
    referred_by_id: null,
    wallet_balance: '0.000000',
    total_earned: '0.000000',
    total_withdrawn: '0.000000',
    qualified_referrals_count: 0,
    payout_address: PAYOUT_ADDR_1,
    created_at: new Date(),
  };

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
      return { rows: [] };
    },
  };

  db.withTransaction = async (fn) => fn(mockClient);
  systemSettingsRepository.getSettings = async () => state.settings;

  // User repository mocks
  userRepository.findById = async (id) => state.users[id] || null;
  userRepository.findByIdForUpdate = async (id) => state.users[id] || null;
  userRepository.findByEmail = async (e) =>
    Object.values(state.users).find((u) => u.email === String(e).toLowerCase().trim()) || null;
  userRepository.findByPhone = async (p) =>
    Object.values(state.users).find((u) => u.phone === String(p).trim()) || null;
  userRepository.findByReferralCode = async (c) =>
    Object.values(state.users).find((u) => (u.referral_code || '').toUpperCase() === String(c).toUpperCase()) || null;
  userRepository.create = async (d) => {
    const id = nextId('user');
    const row = {
      id,
      full_name: d.fullName,
      email: d.email,
      phone: d.phone,
      password_hash: d.passwordHash,
      referral_code: d.referralCode,
      referred_by_id: d.referredById,
      role: 'user',
      is_paid: !!d.isPaid,
      is_banned: false,
      email_verified: false,
      email_verified_at: null,
      password_changed_at: null,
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
  userRepository.activateWithUniqueReferralCode = async (id, genFn) => {
    const u = state.users[id];
    if (!u) return null;
    if (!u.referral_code) u.referral_code = genFn();
    u.is_paid = true;
    u.account_status = 'active';
    u.activated_at = u.activated_at || new Date();
    return u;
  };
  userRepository.updateWalletBalance = async (id, amtDelta, earnedDelta = 0, wdDelta = 0) => {
    const parseSigned = (v) => {
      const s = String(v || '0').trim();
      return s.startsWith('-') ? -parseUsdt(s.slice(1)) : parseUsdt(s);
    };
    const u = state.users[id];
    const nextBal = parseSigned(u.wallet_balance) + parseSigned(amtDelta);
    if (nextBal < 0n) throw new Error('Negative balance');
    u.wallet_balance = toUsdtString(nextBal);
    u.total_earned = toUsdtString(parseSigned(u.total_earned) + parseSigned(earnedDelta));
    u.total_withdrawn = toUsdtString(parseSigned(u.total_withdrawn) + parseSigned(wdDelta));
    return u;
  };
  userRepository.incrementQualifiedReferrals = async (id) => {
    state.users[id].qualified_referrals_count += 1;
    return state.users[id];
  };
  userRepository.updateLastLogin = async (id) => state.users[id];
  userRepository.updatePassword = async (id, passwordHash) => {
    state.users[id].password_hash = passwordHash;
    state.users[id].password_changed_at = new Date();
    return state.users[id];
  };
  userRepository.markEmailVerified = async (id) => {
    state.users[id].email_verified = true;
    state.users[id].email_verified_at = state.users[id].email_verified_at || new Date();
    return state.users[id];
  };

  // Auth token repository mocks
  authTokenRepository.create = async ({ userId, purpose, tokenHash, expiresAt, requestedIp }) => {
    const id = nextId('tok');
    const row = { id, user_id: userId, purpose, token_hash: tokenHash, expires_at: expiresAt, used_at: null, requested_ip: requestedIp, created_at: new Date() };
    state.authTokens[id] = row;
    return row;
  };
  authTokenRepository.invalidateActiveForUser = async (userId, purpose) => {
    let count = 0;
    for (const t of Object.values(state.authTokens)) {
      if (t.user_id === userId && t.purpose === purpose && !t.used_at) {
        t.used_at = new Date();
        count++;
      }
    }
    return count;
  };
  authTokenRepository.findByTokenHash = async (tokenHash, purpose) =>
    Object.values(state.authTokens).find((t) => t.token_hash === tokenHash && t.purpose === purpose) || null;
  authTokenRepository.findByTokenHashForUpdate = authTokenRepository.findByTokenHash;
  authTokenRepository.markUsed = async (id) => {
    const t = state.authTokens[id];
    if (!t || t.used_at) return null;
    t.used_at = new Date();
    return t;
  };

  // Email notification repository mocks
  emailNotificationRepository.createOutbox = async (data) => {
    const dup = Object.values(state.emailLogs).find((e) => e.idempotency_key === data.idempotencyKey);
    if (dup) return null;
    const id = nextId('email');
    const row = {
      id,
      user_id: data.userId || null,
      recipient_email: String(data.recipientEmail).toLowerCase().trim(),
      notification_type: data.notificationType,
      subject: data.subject,
      reference_id: data.referenceId || null,
      idempotency_key: data.idempotencyKey,
      template_data: data.templateData || {},
      reply_to: data.replyTo || null,
      can_retry: data.canRetry !== false,
      status: 'pending',
      provider: data.provider || 'resend',
      provider_message_id: null,
      error_message: null,
      attempts: 0,
      last_attempt_at: null,
      sent_at: null,
      created_at: new Date(),
      updated_at: new Date(),
    };
    state.emailLogs[id] = row;
    return row;
  };
  emailNotificationRepository.findById = async (id) => state.emailLogs[id] || null;
  emailNotificationRepository.markSent = async (id, { providerMessageId, attempts }) => {
    const row = state.emailLogs[id];
    row.status = 'sent';
    row.provider_message_id = providerMessageId;
    row.error_message = null;
    row.attempts = attempts;
    row.last_attempt_at = new Date();
    row.sent_at = row.sent_at || new Date();
    return row;
  };
  emailNotificationRepository.claimForRetry = async (id) => {
    const row = state.emailLogs[id];
    if (!row || row.status !== 'failed' || row.can_retry === false) return null;
    row.status = 'pending';
    row.attempts = (Number(row.attempts) || 0) + 1;
    row.last_attempt_at = new Date();
    return row;
  };
  emailNotificationRepository.markFailed = async (id, { errorMessage, attempts }) => {
    const row = state.emailLogs[id];
    if (!row || row.status === 'sent') return null;
    row.status = 'failed';
    row.error_message = errorMessage;
    row.attempts = attempts;
    row.last_attempt_at = new Date();
    return row;
  };
  emailNotificationRepository.findByUser = async (userId) =>
    Object.values(state.emailLogs).filter((e) => e.user_id === userId).reverse();
  emailNotificationRepository.listForAdmin = async ({ status = 'all', type = 'all', search = '' }) => {
    let rows = Object.values(state.emailLogs).slice().reverse();
    if (status && status !== 'all') rows = rows.filter((r) => r.status === status);
    if (type && type !== 'all') rows = rows.filter((r) => r.notification_type === type);
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter((r) => r.recipient_email.includes(q) || r.subject.toLowerCase().includes(q));
    }
    return { rows, total: rows.length, page: 1, pages: 1 };
  };
  emailNotificationRepository.getStatusCounts = async () => {
    const all = Object.values(state.emailLogs);
    return {
      total: all.length,
      sent: all.filter((e) => e.status === 'sent').length,
      failed: all.filter((e) => e.status === 'failed').length,
      pending: all.filter((e) => e.status === 'pending').length,
    };
  };

  // Support ticket repository mocks
  supportTicketRepository.create = async (data) => {
    const id = nextId('sup');
    const row = {
      id,
      ticket_number: data.ticketNumber,
      user_id: data.userId || null,
      name: data.name,
      email: data.email,
      category: data.category,
      subject: data.subject,
      message: data.message,
      transaction_reference: data.transactionReference || null,
      status: 'open',
      admin_notes: null,
      assigned_admin_id: null,
      resolved_at: null,
      created_at: new Date(),
      updated_at: new Date(),
    };
    state.supportTickets[id] = row;
    return row;
  };
  supportTicketRepository.findById = async (id) => state.supportTickets[id] || null;
  supportTicketRepository.findByUser = async (userId) =>
    Object.values(state.supportTickets).filter((t) => t.user_id === userId).reverse();
  supportTicketRepository.listForAdmin = async ({ status = 'all' }) => {
    let rows = Object.values(state.supportTickets).slice().reverse();
    if (status && status !== 'all') rows = rows.filter((t) => t.status === status);
    return { rows, total: rows.length, page: 1, pages: 1 };
  };
  supportTicketRepository.getStatusCounts = async () => {
    const all = Object.values(state.supportTickets);
    return {
      total: all.length,
      open: all.filter((t) => t.status === 'open').length,
      in_progress: all.filter((t) => t.status === 'in_progress').length,
      resolved: all.filter((t) => t.status === 'resolved').length,
      closed: all.filter((t) => t.status === 'closed').length,
    };
  };
  supportTicketRepository.updateStatusAndNotes = async (id, { status, adminNotes, assignedAdminId }) => {
    const t = state.supportTickets[id];
    t.status = status;
    if (adminNotes !== undefined) t.admin_notes = adminNotes;
    if (assignedAdminId) t.assigned_admin_id = assignedAdminId;
    t.resolved_at = ['resolved', 'closed'].includes(status) ? new Date() : null;
    t.updated_at = new Date();
    return t;
  };

  // Financial & referral repository mocks
  referralRepository.findByReferee = async (refereeId) => state.referrals.filter((r) => r.referee_id === refereeId);
  referralRepository.findByReferrerAndReferee = async (rid, eid) =>
    state.referrals.find((r) => r.referrer_id === rid && r.referee_id === eid) || null;
  referralRepository.markQualified = async (id, amt) => {
    const r = state.referrals.find((x) => x.id === id);
    if (!r || r.status !== 'pending' || r.commission_paid) return null;
    r.status = 'qualified';
    r.commission_paid = true;
    r.commission_amount = amt;
    return r;
  };
  transactionRepository.create = async (d) => {
    const id = nextId('tx');
    const row = { id, ...d, tx_hash: d.txHash || null, created_at: new Date() };
    state.txs[id] = row;
    return row;
  };
  transactionRepository.findCompletedByTxHash = async (h) =>
    Object.values(state.txs).find((t) => t.status === 'completed' && (t.tx_hash || '').toLowerCase() === h.toLowerCase()) || null;
  transactionRepository.updateStatus = async (id, status, extra = {}) => {
    if (state.txs[id]) Object.assign(state.txs[id], { status, ...extra });
    return state.txs[id];
  };
  walletTransactionRepository.create = async (d) => {
    const row = { id: nextId('wtx'), ...d, created_at: new Date() };
    state.ledger.push(row);
    return row;
  };
  notificationRepository.create = async (d) => {
    const row = { id: nextId('notif'), ...d, read: false, created_at: new Date() };
    state.notifs.push(row);
    return row;
  };
  adminLogRepository.create = async (d) => {
    const row = { id: nextId('alog'), ...d, created_at: new Date() };
    state.adminLogs.push(row);
    return row;
  };
  cryptoPaymentRepository.createTransfer = async (d) => {
    const k = d.txHash.toLowerCase();
    if (state.transfers[k]) return null;
    state.transfers[k] = { id: nextId('tr'), ...d };
    return state.transfers[k];
  };
  cryptoPaymentRepository.findTransferByTxHash = async (h) => state.transfers[h.toLowerCase()] || null;
  registrationPaymentRepository.create = async (d) => {
    const id = d.id || nextId('pay');
    const row = {
      id,
      user_id: d.userId,
      transaction_id: d.transactionId,
      amount: d.amount,
      currency: 'USDT',
      network: d.network || 'BEP20',
      deposit_address: d.depositAddress,
      token_contract: d.tokenContract,
      tx_hash: d.txHash.toLowerCase(),
      evidence_storage_provider: d.evidenceStorageProvider,
      evidence_path: d.evidencePath,
      evidence_mime_type: d.evidenceMimeType,
      evidence_size_bytes: d.evidenceSizeBytes,
      status: d.status || 'pending_review',
      created_at: new Date(),
    };
    state.payments[id] = row;
    return row;
  };
  registrationPaymentRepository.findById = async (id) => state.payments[id] || null;
  registrationPaymentRepository.findByIdForUpdate = async (id) => state.payments[id] || null;
  registrationPaymentRepository.findByTxHash = async (h) =>
    Object.values(state.payments).find((p) => p.tx_hash === h.toLowerCase()) || null;
  registrationPaymentRepository.findByIdempotencyKey = async (u, k) =>
    Object.values(state.payments).find((p) => p.user_id === u && p.idempotencyKey === k) || null;
  registrationPaymentRepository.findByUser = async (u) =>
    Object.values(state.payments).filter((p) => p.user_id === u).reverse();
  registrationPaymentRepository.findPendingByUser = async (u) =>
    Object.values(state.payments).find((p) => p.user_id === u && p.status === 'pending_review') || null;
  registrationPaymentRepository.updateReview = async (id, f) => {
    Object.assign(state.payments[id], {
      status: f.status,
      reviewed_by_id: f.reviewedById,
      rejection_reason: f.rejectionReason || null,
      reviewed_at: new Date(),
    });
    return state.payments[id];
  };
  withdrawalRepository.create = async (d) => {
    const id = nextId('wd');
    const row = {
      id,
      user_id: d.userId,
      amount: d.amount,
      rail: d.rail || 'usdt_bep20',
      network: d.network || 'BEP20',
      currency: 'USDT',
      payout_address_snapshot: d.payoutAddressSnapshot,
      network_fee: d.networkFee,
      status: 'pending',
      source_referral_amount: d.sourceReferralAmount,
      source_company_amount: d.sourceCompanyAmount,
      tx_hash: null,
      created_at: new Date(),
    };
    state.withdrawals[id] = row;
    return row;
  };
  withdrawalRepository.findById = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.findByIdForUpdate = async (id) => state.withdrawals[id] || null;
  withdrawalRepository.findByIdempotencyKey = async () => null;
  withdrawalRepository.findByUser = async (u) => Object.values(state.withdrawals).filter((w) => w.user_id === u);
  withdrawalRepository.findByTxHash = async (h) =>
    Object.values(state.withdrawals).find((w) => (w.tx_hash || '').toLowerCase() === h.toLowerCase()) || null;
  withdrawalRepository.getDailyWithdrawalStats = async () => ({ dailyTotal: 0, dailyTotalExact: '0', dailyCount: 0 });
  withdrawalRepository.updateStatus = async (id, status, adminId, adminNote, _mpesa, _c, txHash = null, rej = null) => {
    const w = state.withdrawals[id];
    w.status = status;
    if (txHash) w.tx_hash = txHash;
    if (rej) w.rejection_reason = rej;
    if (status === 'approved') w.approved_at = new Date();
    if (status === 'processing') w.processing_at = new Date();
    if (status === 'paid') w.paid_at = new Date();
    if (status === 'rejected') w.rejected_at = new Date();
    return w;
  };

  // Capture delivered emails via custom test transport
  const sentEmails = [];
  let shouldFailTransport = false;
  emailService.setEmailTransport(async (payload) => {
    if (shouldFailTransport) {
      const err = new Error('Simulated Resend 503 outage');
      throw err;
    }
    const id = `re_msg_${sentEmails.length + 1}`;
    sentEmails.push({ ...payload, id });
    return { providerMessageId: id };
  });

  // ---- 1. Registration & Account Emails (pending vs active wording) --------
  const regRes = mockRes();
  await authController.register(
    {
      body: { fullName: 'Alice Security', email: 'alice@refrix.test', phone: '0712345678', password: 'Password123' },
      ip: '127.0.0.1',
      headers: {},
    },
    regRes
  );
  assert.strictEqual(regRes.statusCode, 201);
  const alice = state.users[regRes.body.user.id];
  const initialJwt = regRes.body.token;
  assert.strictEqual(alice.email_verified, false);
  assert.strictEqual(alice.account_status, 'pending_payment');

  const acctEmail = sentEmails.find((e) => e.to === 'alice@refrix.test' && e.subject.includes('Account Created'));
  assert(acctEmail, 'account_created email must be sent on registration');
  assert(acctEmail.html.includes('NOT activated yet') || acctEmail.text.includes('NOT activated yet'), 'account_created must clarify account is not activated yet');

  const verifyEmail = sentEmails.find((e) => e.to === 'alice@refrix.test' && e.subject.includes('Confirm Your Refrix Email'));
  assert(verifyEmail, 'email_verification email must be sent on registration');
  const verifyMatch = verifyEmail.text.match(/token=([a-f0-9]{64})/i);
  assert(verifyMatch, 'email_verification link must contain 64-hex token');

  // Verify email updates email_verified without activating paid status
  const verifyRes = mockRes();
  await authController.verifyEmail({ body: { token: verifyMatch[1] }, query: {} }, verifyRes);
  assert.strictEqual(verifyRes.statusCode, 200);
  assert.strictEqual(alice.email_verified, true);
  assert.strictEqual(alice.account_status, 'pending_payment', 'email verification must NOT activate unpaid account');

  // Re-submitting / refreshing with the same verification token is idempotent (200 alreadyVerified)
  const verifyReloadRes = mockRes();
  await authController.verifyEmail({ body: { token: verifyMatch[1] }, query: {} }, verifyReloadRes);
  assert.strictEqual(verifyReloadRes.statusCode, 200);
  assert.strictEqual(verifyReloadRes.body.alreadyVerified, true);
  assert.strictEqual(alice.account_status, 'pending_payment');

  // ---- 2. Forgot Password & Reset Password Flow ----------------------------
  // Non-existing email still gets neutral 200
  const fpUnknown = mockRes();
  await authController.forgotPassword({ body: { email: 'nobody@refrix.test' }, ip: '127.0.0.1', headers: {} }, fpUnknown);
  assert.strictEqual(fpUnknown.statusCode, 200);

  const fpValid = mockRes();
  await authController.forgotPassword({ body: { email: 'alice@refrix.test' }, ip: '127.0.0.1', headers: {} }, fpValid);
  assert.strictEqual(fpValid.statusCode, 200);
  assert.strictEqual(fpUnknown.body.message, fpValid.body.message, 'Must prevent email enumeration');

  // Wait briefly for setImmediate async password-reset dispatch to complete
  await new Promise((r) => setTimeout(r, 40));

  const resetEmail = sentEmails.filter((e) => e.subject.includes('Reset Your Refrix Password')).pop();
  assert(resetEmail, 'password_reset email must be sent');
  const resetTokenMatch = resetEmail.text.match(/token=([a-f0-9]{64})/i);
  assert(resetTokenMatch);
  const resetToken = resetTokenMatch[1];

  // Validate good, invalid, and expired tokens
  const valGood = mockRes();
  await authController.validateResetToken({ query: { token: resetToken } }, valGood);
  assert.strictEqual(valGood.statusCode, 200);

  const valBad = mockRes();
  await authController.validateResetToken({ query: { token: 'bad_token' } }, valBad);
  assert.strictEqual(valBad.statusCode, 400);

  // Weak password rejected
  const weakRes = mockRes();
  await authController.resetPassword({ body: { token: resetToken, password: 'weak', confirmPassword: 'weak' } }, weakRes);
  assert.strictEqual(weakRes.statusCode, 400);

  // Successful reset
  const resetRes = mockRes();
  await authController.resetPassword(
    { body: { token: resetToken, password: 'NewStrongPass99', confirmPassword: 'NewStrongPass99' } },
    resetRes
  );
  assert.strictEqual(resetRes.statusCode, 200);
  assert(sentEmails.some((e) => e.subject.includes('Password Was Changed') && e.to === 'alice@refrix.test'));

  // Replay of used token rejected
  const replayResetRes = mockRes();
  await authController.resetPassword(
    { body: { token: resetToken, password: 'AnotherPass99', confirmPassword: 'AnotherPass99' } },
    replayResetRes
  );
  assert.strictEqual(replayResetRes.statusCode, 400);

  // Expired token rejected
  const expRaw = crypto.randomBytes(32).toString('hex');
  await authTokenRepository.create({
    userId: alice.id,
    purpose: 'password_reset',
    tokenHash: crypto.createHash('sha256').update(expRaw).digest('hex'),
    expiresAt: new Date(Date.now() - 60000),
  });
  const expRes = mockRes();
  await authController.validateResetToken({ query: { token: expRaw } }, expRes);
  assert.strictEqual(expRes.statusCode, 400);
  assert.strictEqual(expRes.body.code, 'TOKEN_EXPIRED');

  // Old JWT invalidated after password change (simulate iat 1s before password_changed_at)
  const oldIatSec = Math.floor(alice.password_changed_at.getTime() / 1000) - 1;
  const staleJwt = jwt.sign({ id: alice.id, iat: oldIatSec }, process.env.JWT_SECRET, { expiresIn: '7d' });
  const staleRes = mockRes();
  let nextCalled = false;
  await protect({ headers: { authorization: `Bearer ${staleJwt}` } }, staleRes, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false, 'JWT issued before password change must be rejected');
  assert.strictEqual(staleRes.statusCode, 401);

  // Login works with new password and fails with old password
  const badLogin = mockRes();
  await authController.login({ body: { email: 'alice@refrix.test', password: 'Password123' }, ip: '127.0.0.1', headers: {} }, badLogin);
  assert.strictEqual(badLogin.statusCode, 401);

  const goodLogin = mockRes();
  await authController.login({ body: { email: 'alice@refrix.test', password: 'NewStrongPass99' }, ip: '127.0.0.1', headers: {} }, goodLogin);
  assert.strictEqual(goodLogin.statusCode, 200);

  // ---- 3. Payment Proof, Rejection, Resubmission, Approval & Failure Isolation
  const txHash1 = '0x' + 'a'.repeat(64);
  const sub1 = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: { ...alice, accountStatus: alice.account_status, isPaid: alice.is_paid },
      body: { txHash: txHash1 },
      headers: {},
      ip: '127.0.0.1',
      uploadedFile: { buffer: Buffer.from([1, 2, 3]), mimeType: 'image/png', ext: 'png', sizeBytes: 3, sha256: 'abc' },
    },
    sub1
  );
  assert.strictEqual(sub1.statusCode, 201);
  assert(sentEmails.some((e) => e.subject.includes('Payment Proof Received')));

  const rejPay = mockRes();
  await adminController.rejectRegistrationPayment(
    { user: state.users[adminUuid], params: { paymentId: sub1.body.payment.id }, body: { reason: 'TXID screenshot blurry' }, ip: '127.0.0.1' },
    rejPay
  );
  assert.strictEqual(rejPay.statusCode, 200);
  const rejEmail = sentEmails.find((e) => e.subject.includes('Payment Rejected'));
  assert(rejEmail && rejEmail.text.includes('TXID screenshot blurry'), 'Rejection email must include reason');

  // Resubmission
  const txHash2 = '0x' + 'b'.repeat(64);
  const sub2 = mockRes();
  await paymentController.submitRegistrationPayment(
    {
      user: { ...alice, accountStatus: alice.account_status, isPaid: alice.is_paid },
      body: { txHash: txHash2 },
      headers: {},
      ip: '127.0.0.1',
      uploadedFile: { buffer: Buffer.from([1, 2, 3]), mimeType: 'image/png', ext: 'png', sizeBytes: 3, sha256: 'def' },
    },
    sub2
  );
  assert.strictEqual(sub2.statusCode, 201);
  assert(sentEmails.some((e) => e.subject.includes('Payment Proof Resubmitted')));

  // Simulate email outage during payment approval -> financial approval MUST still commit!
  shouldFailTransport = true;
  const fullChecklist = {
    contractVerified: true,
    networkVerified: true,
    amountVerified: true,
    recipientVerified: true,
    statusAndConfirmationsVerified: true,
    notPreviouslyCredited: true,
  };
  const appPay = mockRes();
  await adminController.approveRegistrationPayment(
    { user: state.users[adminUuid], params: { paymentId: sub2.body.payment.id }, body: { verificationChecklist: fullChecklist }, ip: '127.0.0.1' },
    appPay
  );
  assert.strictEqual(appPay.statusCode, 200, 'Payment approval must succeed even when email provider fails');
  assert.strictEqual(alice.is_paid, true);
  assert.strictEqual(alice.account_status, 'active');

  const failedPaymentEmail = Object.values(state.emailLogs).find(
    (e) => e.notification_type === 'payment_verified' && e.status === 'failed'
  );
  assert(failedPaymentEmail, 'Failed payment_verified email must be logged');

  // Concurrent admin retries on the same failed email: only ONE send executes, second gets 409
  shouldFailTransport = false;
  const retryCountBefore = sentEmails.length;
  emailService.setEmailTransport(async (payload) => {
    await new Promise((r) => setTimeout(r, 25));
    const id = `re_msg_${sentEmails.length + 1}`;
    sentEmails.push({ ...payload, id });
    return { providerMessageId: id };
  });
  const retryRes1 = mockRes();
  const retryRes2 = mockRes();
  await Promise.all([
    adminController.retryEmailNotification(
      { user: state.users[adminUuid], params: { notificationId: failedPaymentEmail.id }, ip: '127.0.0.1' },
      retryRes1
    ),
    adminController.retryEmailNotification(
      { user: state.users[adminUuid], params: { notificationId: failedPaymentEmail.id }, ip: '127.0.0.1' },
      retryRes2
    ),
  ]);
  const statuses = [retryRes1.statusCode, retryRes2.statusCode].sort();
  assert.deepStrictEqual(statuses, [200, 409], 'Concurrent retry must succeed once and reject duplicate with 409');
  assert.strictEqual(sentEmails.length, retryCountBefore + 1, 'Concurrent retry must only send one email');
  assert.strictEqual(failedPaymentEmail.status, 'sent');

  // markFailed must never overwrite an already-sent row
  const overwriteRes = await emailNotificationRepository.markFailed(failedPaymentEmail.id, {
    errorMessage: 'Late failure should be ignored',
    attempts: 99,
  });
  assert.strictEqual(overwriteRes, null);
  assert.strictEqual(failedPaymentEmail.status, 'sent');

  // Restore fast test transport
  emailService.setEmailTransport(async (payload) => {
    if (shouldFailTransport) {
      throw new Error('Simulated Resend 503 outage');
    }
    const id = `re_msg_${sentEmails.length + 1}`;
    sentEmails.push({ ...payload, id });
    return { providerMessageId: id };
  });

  // Duplicate approval attempt rejected, zero extra emails
  const beforeCount = sentEmails.length;
  const dupApp = mockRes();
  await adminController.approveRegistrationPayment(
    { user: state.users[adminUuid], params: { paymentId: sub2.body.payment.id }, body: { verificationChecklist: fullChecklist }, ip: '127.0.0.1' },
    dupApp
  );
  assert.strictEqual(dupApp.statusCode, 400);
  assert.strictEqual(sentEmails.length, beforeCount);

  // ---- 4. Withdrawal Lifecycle Emails (Approved != Completed, Paid has TXID) -
  alice.wallet_balance = '30.000000';
  alice.qualified_referrals_count = 3;
  alice.payout_address = PAYOUT_ADDR_1;

  const wdReq = mockRes();
  await withdrawalController.requestWithdrawal(
    { user: { ...alice, accountStatus: 'active', isPaid: true, payoutAddress: PAYOUT_ADDR_1 }, body: { amount: '20.00' }, headers: {} },
    wdReq
  );
  assert.strictEqual(wdReq.statusCode, 201);
  const wdId = wdReq.body.withdrawal.id;
  assert(sentEmails.some((e) => e.subject.includes('Withdrawal Request Received')));

  const wdApprove = mockRes();
  await adminController.approveWithdrawal({ user: state.users[adminUuid], params: { withdrawalId: wdId }, body: {}, ip: '127.0.0.1' }, wdApprove);
  assert.strictEqual(wdApprove.statusCode, 200);
  const wdApproveEmail = sentEmails.find((e) => e.subject.includes('Withdrawal Approved'));
  assert(wdApproveEmail);
  assert(
    wdApproveEmail.text.includes('not final payout completion') || wdApproveEmail.html.includes('Funds Not Sent Yet'),
    'Approved email must explicitly clarify funds are not yet sent'
  );

  const wdProc = mockRes();
  await adminController.markWithdrawalProcessing({ user: state.users[adminUuid], params: { withdrawalId: wdId }, body: {}, ip: '127.0.0.1' }, wdProc);
  assert.strictEqual(wdProc.statusCode, 200);
  assert(sentEmails.some((e) => e.subject.includes('Withdrawal Processing')));

  const payoutTxid = '0x' + 'c'.repeat(64);
  const wdPaid = mockRes();
  await adminController.markWithdrawalPaid(
    { user: state.users[adminUuid], params: { withdrawalId: wdId }, body: { paymentConfirmed: true, txHash: payoutTxid }, ip: '127.0.0.1' },
    wdPaid
  );
  assert.strictEqual(wdPaid.statusCode, 200);
  const wdPaidEmail = sentEmails.find((e) => e.subject.includes('Withdrawal Completed'));
  assert(wdPaidEmail && wdPaidEmail.text.includes(payoutTxid), 'Completed email must include actual TXID');
  assert(wdPaidEmail.text.includes(`${PAYOUT_ADDR_1.slice(0, 6)}...${PAYOUT_ADDR_1.slice(-4)}`), 'Completed email must mask wallet address');

  // Second withdrawal rejected -> triggers withdrawal_rejected email
  alice.wallet_balance = '20.000000';
  const wdReq2Funded = mockRes();
  await withdrawalController.requestWithdrawal(
    { user: { ...alice, accountStatus: 'active', isPaid: true, payoutAddress: PAYOUT_ADDR_1 }, body: { amount: '15.00' }, headers: {} },
    wdReq2Funded
  );
  assert.strictEqual(wdReq2Funded.statusCode, 201);
  const wdReject = mockRes();
  await adminController.rejectWithdrawal(
    { user: state.users[adminUuid], params: { withdrawalId: wdReq2Funded.body.withdrawal.id }, body: { reason: 'Verify wallet tag' }, ip: '127.0.0.1' },
    wdReject
  );
  assert.strictEqual(wdReject.statusCode, 200);
  const wdRejEmail = sentEmails.find((e) => e.subject.includes('Withdrawal Rejected'));
  assert(wdRejEmail && wdRejEmail.text.includes('Verify wallet tag'));

  // ---- 5. Customer Support System & XSS Escaping & Email Lock & Ownership ---
  const supRes = mockRes();
  await supportController.submitTicket(
    {
      user: { id: alice.id, fullName: alice.full_name, email: alice.email },
      body: {
        name: alice.full_name,
        email: 'spoofed-victim@external.test', // must be ignored in favor of req.user.email
        category: 'withdrawal',
        subject: 'Checking withdrawal status',
        transactionReference: payoutTxid,
        message: 'Hello <script>alert("xss")</script> please check my withdrawal.',
      },
      ip: '127.0.0.1',
      headers: {},
    },
    supRes
  );
  assert.strictEqual(supRes.statusCode, 201);
  const ticket = supRes.body.ticket;
  assert(ticket.ticketNumber.startsWith('RFX-SUP-'));
  assert.strictEqual(ticket.email, alice.email, 'Authenticated ticket must lock email to req.user.email');

  const companyEmail = sentEmails.find((e) => e.to === 'refrixworld@gmail.com' && e.subject.includes(ticket.ticketNumber));
  assert(companyEmail, 'Company support email must route to refrixworld@gmail.com');
  assert.strictEqual(companyEmail.replyTo, alice.email);
  assert(!companyEmail.html.includes('<script>alert'), 'HTML email must escape script tags');
  assert(companyEmail.html.includes('&lt;script&gt;'), 'Escaped script tag must be safe text');

  const userConfEmail = sentEmails.find((e) => e.to === alice.email && e.subject.includes(ticket.ticketNumber));
  assert(userConfEmail, 'User confirmation email must be sent');
  assert(!sentEmails.some((e) => e.to === 'spoofed-victim@external.test'), 'Must never email spoofed address');

  // Unauthorized user cannot access Alice's ticket
  const bobTicketRes = mockRes();
  await supportController.getMyTicketById({ user: { id: 'bob_other_user' }, params: { ticketId: ticket.id } }, bobTicketRes);
  assert.strictEqual(bobTicketRes.statusCode, 404);

  // Malformed UUID path parameters return 400 (never 500)
  for (const [fn, reqObj] of [
    [supportController.getMyTicketById, { user: { id: alice.id }, params: { ticketId: 'not-a-uuid' } }],
    [notificationController.markNotificationRead, { user: { id: alice.id }, params: { notifId: 'not-a-uuid' } }],
    [adminController.getEmailNotificationDetail, { user: state.users[adminUuid], params: { notificationId: 'not-a-uuid' } }],
    [adminController.retryEmailNotification, { user: state.users[adminUuid], params: { notificationId: 'not-a-uuid' } }],
    [adminController.updateSupportTicket, { user: state.users[adminUuid], params: { ticketId: 'not-a-uuid' }, body: { status: 'resolved' } }],
  ]) {
    const r = mockRes();
    await fn(reqObj, r);
    assert.strictEqual(r.statusCode, 400, 'Malformed UUID param must return HTTP 400');
  }

  // getAppUrl strips trailing slashes cleanly
  const prevFrontendUrl = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://refrix.vercel.app///';
  assert.strictEqual(getAppUrl(), 'https://refrix.vercel.app');
  process.env.FRONTEND_URL = prevFrontendUrl;

  // Admin updates support ticket status
  const admSupUpdate = mockRes();
  await adminController.updateSupportTicket(
    { user: state.users[adminUuid], params: { ticketId: ticket.id }, body: { status: 'resolved', adminNotes: 'Verified on BscScan' }, ip: '127.0.0.1' },
    admSupUpdate
  );
  assert.strictEqual(admSupUpdate.statusCode, 200);
  assert.strictEqual(admSupUpdate.body.ticket.status, 'resolved');

  // ---- 6. Outbox Deduplication, Secret Email Retry Guard & Unconfigured Resend
  const dupBefore = sentEmails.length;
  const dupOutbox = await emailService.sendWelcomeEmail(alice);
  assert.strictEqual(dupOutbox.status, 'duplicate');
  assert.strictEqual(sentEmails.length, dupBefore, 'Duplicate idempotency key must not send second email');

  // Secret-bearing password reset row cannot be retried via admin retry
  const resetLogRow = Object.values(state.emailLogs).find((e) => e.notification_type === 'password_reset');
  resetLogRow.status = 'failed';
  await assert.rejects(() => emailService.retryNotification(resetLogRow.id), /sensitive single-use link/i);

  // Real Resend transport fails honestly when RESEND_API_KEY / EMAIL_FROM are unconfigured
  emailService.resetEmailTransport();
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  const unconf = await emailService.dispatchNotification({
    userId: alice.id,
    recipientEmail: alice.email,
    notificationType: 'password_changed',
    idempotencyKey: 'unconfigured_test_1',
    templateData: { user_name: alice.full_name, user_email: alice.email },
  });
  assert.strictEqual(unconf.status, 'failed');
  assert(/RESEND_API_KEY/i.test(unconf.error));

  // Verify user email history only returns Alice's records
  const aliceEmailsRes = mockRes();
  await notificationController.getMyEmailHistory({ user: { id: alice.id }, query: {} }, aliceEmailsRes);
  assert.strictEqual(aliceEmailsRes.statusCode, 200);
  assert(aliceEmailsRes.body.emails.every((e) => e.recipientEmail === alice.email));

  // Verify SQL migration 005 contains required tables and RLS policies
  const mig005 = fs.readFileSync(
    path.join(__dirname, '../config/migrations/005_account_security_email_support.sql'),
    'utf8'
  );
  for (const snippet of [
    'CREATE TABLE IF NOT EXISTS auth_tokens',
    'CREATE TABLE IF NOT EXISTS email_notifications',
    'CREATE TABLE IF NOT EXISTS support_tickets',
    'ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY',
    'ALTER TABLE email_notifications ENABLE ROW LEVEL SECURITY',
    'ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY',
    'CREATE POLICY email_notifications_select_own',
    'CREATE POLICY support_tickets_select_own',
  ]) {
    assert(mig005.includes(snippet), `Migration 005 missing: ${snippet}`);
  }

  console.log('All account security, email notification & customer support checks passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
