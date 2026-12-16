const axios = require('axios');
const { emailNotificationRepository } = require('../repositories');
const { formatUsdt } = require('../utils/money');
const { getExplorerUrl } = require('./bscVerification');
const logger = require('../utils/logger');
const {
  ALLOWED_NOTIFICATION_TYPES,
  getSupportEmail,
  getAppUrl,
  renderTemplate,
} = require('./emailTemplates');

const RESEND_API_URL = 'https://api.resend.com/emails';
const CONSUMER_EMAIL_DOMAINS = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com']);

function extractEmailAddress(fromHeader) {
  const s = String(fromHeader || '').trim();
  const match = s.match(/<([^>]+)>/);
  return (match ? match[1] : s).trim().toLowerCase();
}

function validateResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.EMAIL_FROM || '').trim();

  if (!apiKey || apiKey.includes('your_resend') || apiKey === 're_xxxxxxxxx') {
    const err = new Error('RESEND_API_KEY is not configured.');
    err.permanent = true;
    throw err;
  }

  if (!from || from.includes('yourdomain.com') || from.includes('example.com')) {
    const err = new Error('EMAIL_FROM is not configured with a verified Resend sender domain.');
    err.permanent = true;
    throw err;
  }

  const addr = extractEmailAddress(from);
  const domain = addr.split('@')[1] || '';
  if (CONSUMER_EMAIL_DOMAINS.has(domain) && process.env.ALLOW_UNVERIFIED_FROM !== 'true') {
    const err = new Error(
      `EMAIL_FROM (${addr}) uses an unverified consumer domain. Verify a custom domain in Resend for EMAIL_FROM and use ${getSupportEmail()} as COMPANY_EMAIL / reply-to.`
    );
    err.permanent = true;
    throw err;
  }

  return { apiKey, from };
}

async function resendTransport({ to, subject, html, text, replyTo, idempotencyKey }) {
  const { apiKey, from } = validateResendConfig();
  const payload = {
    from,
    to: [to],
    subject,
    html,
    text,
  };
  if (replyTo) {
    payload.reply_to = replyTo;
  }

  try {
    const res = await axios.post(RESEND_API_URL, payload, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 255) } : {}),
      },
      timeout: 10000,
    });
    return { providerMessageId: res.data?.id || null };
  } catch (err) {
    const status = err.response?.status;
    const providerMsg = err.response?.data?.message || err.response?.data?.error || err.message || 'Resend request failed';
    const wrapped = new Error(status ? `Resend HTTP ${status}: ${providerMsg}` : providerMsg);
    if (status && status >= 400 && status < 500 && status !== 429) {
      wrapped.permanent = true;
    }
    throw wrapped;
  }
}

let activeTransport = resendTransport;

function setEmailTransport(fn) {
  activeTransport = typeof fn === 'function' ? fn : resendTransport;
}

function resetEmailTransport() {
  activeTransport = resendTransport;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attemptDelivery(payload, maxAttempts = 2) {
  let lastError = null;
  let attemptsUsed = 0;

  for (let i = 1; i <= maxAttempts; i++) {
    attemptsUsed = i;
    try {
      const result = await activeTransport(payload);
      return { ok: true, providerMessageId: result?.providerMessageId || null, attemptsUsed };
    } catch (err) {
      lastError = err;
      if (err.permanent || i >= maxAttempts) {
        break;
      }
      await sleep(250);
    }
  }

  return {
    ok: false,
    errorMessage: lastError ? lastError.message : 'Email delivery failed',
    attemptsUsed,
  };
}

/**
 * Outbox-backed transactional email dispatcher.
 * Never throws into callers so financial / auth state cannot be corrupted by email failures.
 */
async function dispatchNotification({
  userId = null,
  recipientEmail,
  notificationType,
  referenceId = null,
  idempotencyKey,
  templateData = {},
  secretTemplateData = null,
  replyTo = undefined,
  canRetry = true,
}) {
  try {
    if (!ALLOWED_NOTIFICATION_TYPES.has(notificationType)) {
      logger.warn(`[EMAIL] Ignored unsupported notificationType=${notificationType}`);
      return { status: 'ignored', reason: 'UNSUPPORTED_TYPE' };
    }

    const cleanRecipient = String(recipientEmail || '').toLowerCase().trim();
    if (!cleanRecipient) {
      logger.warn(`[EMAIL] Missing recipientEmail for ${notificationType}`);
      return { status: 'ignored', reason: 'MISSING_RECIPIENT' };
    }

    const effectiveReplyTo = replyTo === undefined ? getSupportEmail() : replyTo;
    const renderInput = {
      ...templateData,
      ...(secretTemplateData || {}),
      support_email: templateData.support_email || getSupportEmail(),
    };
    const rendered = renderTemplate(notificationType, renderInput);

    const outbox = await emailNotificationRepository.createOutbox({
      userId,
      recipientEmail: cleanRecipient,
      notificationType,
      subject: rendered.subject,
      referenceId,
      idempotencyKey,
      templateData, // secrets are intentionally excluded from DB storage
      replyTo: effectiveReplyTo,
      canRetry,
      provider: 'resend',
    });

    if (!outbox) {
      return { status: 'duplicate', skipped: true };
    }

    const delivery = await attemptDelivery({
      to: cleanRecipient,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      replyTo: effectiveReplyTo,
      idempotencyKey: outbox.idempotency_key,
    });

    if (delivery.ok) {
      const updated = await emailNotificationRepository.markSent(outbox.id, {
        providerMessageId: delivery.providerMessageId,
        attempts: delivery.attemptsUsed,
      });
      return { status: 'sent', notification: updated || outbox };
    }

    const failedRow = await emailNotificationRepository.markFailed(outbox.id, {
      errorMessage: delivery.errorMessage,
      attempts: delivery.attemptsUsed,
    });
    logger.warn(`[EMAIL] Delivery failed (${notificationType} -> ${cleanRecipient}): ${delivery.errorMessage}`);
    return { status: 'failed', error: delivery.errorMessage, notification: failedRow || outbox };
  } catch (err) {
    logger.error(`[EMAIL] Unexpected dispatcher error (${notificationType}): ${err.message}`);
    return { status: 'failed', error: err.message };
  }
}

async function retryNotification(notificationId) {
  const row = await emailNotificationRepository.findById(notificationId);
  if (!row) {
    const err = new Error('Email notification record not found.');
    err.status = 404;
    throw err;
  }
  if (row.status === 'sent') {
    const err = new Error('This notification has already been sent.');
    err.status = 400;
    throw err;
  }
  if (row.can_retry === false) {
    const err = new Error(
      'This security email contains a sensitive single-use link that is not stored for replay. Ask the user to request a fresh link.'
    );
    err.status = 400;
    throw err;
  }
  if (row.status === 'pending') {
    const err = new Error('A delivery attempt for this notification is already in progress.');
    err.status = 409;
    throw err;
  }

  // Atomically claim the failed row so concurrent admin retry clicks cannot double-send.
  const claimed = await emailNotificationRepository.claimForRetry(notificationId);
  if (!claimed) {
    const err = new Error('This notification was already sent or is currently being retried.');
    err.status = 409;
    throw err;
  }

  const parsedData =
    claimed.template_data && typeof claimed.template_data === 'string'
      ? JSON.parse(claimed.template_data)
      : claimed.template_data || {};

  const rendered = renderTemplate(claimed.notification_type, {
    ...parsedData,
    support_email: parsedData.support_email || getSupportEmail(),
  });

  const currentAttemptNumber = Number(claimed.attempts) || 1;
  const delivery = await attemptDelivery(
    {
      to: claimed.recipient_email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      replyTo: claimed.reply_to || getSupportEmail(),
      idempotencyKey: `${claimed.idempotency_key}:retry:${currentAttemptNumber}`,
    },
    1
  );

  if (delivery.ok) {
    const updated = await emailNotificationRepository.markSent(claimed.id, {
      providerMessageId: delivery.providerMessageId,
      attempts: currentAttemptNumber,
    });
    return { status: 'sent', notification: updated || claimed };
  }

  const updated = await emailNotificationRepository.markFailed(claimed.id, {
    errorMessage: delivery.errorMessage,
    attempts: currentAttemptNumber,
  });
  return { status: 'failed', error: delivery.errorMessage, notification: updated || claimed };
}

// ---- Domain Event Helpers ---------------------------------------------------

async function sendAccountCreatedEmail(user) {
  if (!user || !user.email) return null;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'account_created',
    referenceId: user.id,
    idempotencyKey: `account_created:${user.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      date: user.created_at || new Date().toISOString(),
      payment_url: `${getAppUrl()}/payment`,
    },
  });
}

async function sendEmailVerificationEmail(user, { tokenId, rawToken, expiresMinutes = 1440 }) {
  if (!user || !user.email || !rawToken) return null;
  const appUrl = getAppUrl();
  const actionUrl = `${appUrl}/auth/verify-email?token=${encodeURIComponent(rawToken)}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'email_verification',
    referenceId: tokenId || user.id,
    idempotencyKey: `email_verification:${tokenId || `${user.id}:${Date.now()}`}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      expires_minutes: expiresMinutes,
      date: new Date().toISOString(),
    },
    secretTemplateData: { action_url: actionUrl },
    canRetry: false,
  });
}

async function sendWelcomeEmail(user) {
  if (!user || !user.email) return null;
  const appUrl = getAppUrl();
  const code = user.referral_code || user.referralCode || '';
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'welcome',
    referenceId: user.id,
    idempotencyKey: `welcome:${user.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      referral_code: code,
      referral_link: code ? `${appUrl}/auth/register?ref=${code}` : '',
      dashboard_url: `${appUrl}/dashboard`,
      date: user.activated_at || new Date().toISOString(),
    },
  });
}

async function sendPasswordResetEmail(user, { tokenId, rawToken, expiresMinutes = 30 }) {
  if (!user || !user.email || !rawToken) return null;
  const appUrl = getAppUrl();
  const actionUrl = `${appUrl}/auth/reset-password?token=${encodeURIComponent(rawToken)}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'password_reset',
    referenceId: tokenId || user.id,
    idempotencyKey: `password_reset:${tokenId || `${user.id}:${Date.now()}`}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      expires_minutes: expiresMinutes,
      date: new Date().toISOString(),
    },
    secretTemplateData: { action_url: actionUrl },
    canRetry: false,
  });
}

async function sendPasswordChangedEmail(user, { eventId } = {}) {
  if (!user || !user.email) return null;
  const key = eventId ? `password_changed:${eventId}` : `password_changed:${user.id}:${Date.now()}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'password_changed',
    referenceId: eventId || user.id,
    idempotencyKey: key,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      date: new Date().toISOString(),
      login_url: `${getAppUrl()}/auth/login`,
    },
  });
}

async function sendPaymentSubmittedEmail(user, payment, { isResubmission = false } = {}) {
  if (!user || !user.email || !payment) return null;
  const type = isResubmission ? 'payment_resubmitted' : 'payment_submitted';
  const amountStr = `${formatUsdt(String(payment.amount))} ${payment.currency || 'USDT'}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: type,
    referenceId: payment.id,
    idempotencyKey: `${type}:${payment.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      payment_reference: payment.tx_hash || payment.id,
      network: payment.network || 'BEP20',
      date: payment.created_at || new Date().toISOString(),
      payment_url: `${getAppUrl()}/payment`,
    },
  });
}

async function sendPaymentVerifiedEmail(user, payment) {
  if (!user || !user.email || !payment) return null;
  const amountStr = `${formatUsdt(String(payment.amount))} ${payment.currency || 'USDT'}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'payment_verified',
    referenceId: payment.id,
    idempotencyKey: `payment_verified:${payment.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      payment_reference: payment.tx_hash || payment.id,
      network: payment.network || 'BEP20',
      referral_code: user.referral_code || user.referralCode || '',
      date: payment.reviewed_at || new Date().toISOString(),
      dashboard_url: `${getAppUrl()}/dashboard`,
    },
  });
}

async function sendPaymentRejectedEmail(user, payment, { reason, isResubmissionRequest = false } = {}) {
  if (!user || !user.email || !payment) return null;
  const amountStr = `${formatUsdt(String(payment.amount))} ${payment.currency || 'USDT'}`;
  const statusTag = isResubmissionRequest ? 'resubmission_requested' : 'rejected';
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'payment_rejected',
    referenceId: payment.id,
    idempotencyKey: `payment_rejected:${payment.id}:${statusTag}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      payment_reference: payment.tx_hash || payment.id,
      rejection_reason: reason || payment.rejection_reason || 'Submitted proof could not be verified.',
      is_resubmission_requested: isResubmissionRequest,
      date: payment.reviewed_at || new Date().toISOString(),
      payment_url: `${getAppUrl()}/payment`,
    },
  });
}

async function sendWithdrawalSubmittedEmail(user, withdrawal) {
  if (!user || !user.email || !withdrawal) return null;
  const amountStr = `${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'withdrawal_submitted',
    referenceId: withdrawal.id,
    idempotencyKey: `withdrawal_submitted:${withdrawal.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      withdrawal_reference: withdrawal.id,
      network: withdrawal.network || (withdrawal.rail === 'usdt_trc20' ? 'TRC20' : 'BEP20'),
      wallet_address: withdrawal.payout_address_snapshot || user.payout_address || user.payoutAddress || '',
      date: withdrawal.created_at || new Date().toISOString(),
    },
  });
}

async function sendWithdrawalApprovedEmail(user, withdrawal) {
  if (!user || !user.email || !withdrawal) return null;
  const amountStr = `${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'withdrawal_approved',
    referenceId: withdrawal.id,
    idempotencyKey: `withdrawal_approved:${withdrawal.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      withdrawal_reference: withdrawal.id,
      network: withdrawal.network || (withdrawal.rail === 'usdt_trc20' ? 'TRC20' : 'BEP20'),
      wallet_address: withdrawal.payout_address_snapshot || user.payout_address || '',
      date: withdrawal.approved_at || new Date().toISOString(),
    },
  });
}

async function sendWithdrawalProcessingEmail(user, withdrawal) {
  if (!user || !user.email || !withdrawal) return null;
  const amountStr = `${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'withdrawal_processing',
    referenceId: withdrawal.id,
    idempotencyKey: `withdrawal_processing:${withdrawal.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      withdrawal_reference: withdrawal.id,
      network: withdrawal.network || (withdrawal.rail === 'usdt_trc20' ? 'TRC20' : 'BEP20'),
      wallet_address: withdrawal.payout_address_snapshot || user.payout_address || '',
      date: withdrawal.processing_at || new Date().toISOString(),
    },
  });
}

async function sendWithdrawalRejectedEmail(user, withdrawal, { reason } = {}) {
  if (!user || !user.email || !withdrawal) return null;
  const amountStr = `${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'}`;
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'withdrawal_rejected',
    referenceId: withdrawal.id,
    idempotencyKey: `withdrawal_rejected:${withdrawal.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      withdrawal_reference: withdrawal.id,
      network: withdrawal.network || (withdrawal.rail === 'usdt_trc20' ? 'TRC20' : 'BEP20'),
      wallet_address: withdrawal.payout_address_snapshot || user.payout_address || '',
      rejection_reason: reason || withdrawal.rejection_reason || 'Withdrawal request rejected.',
      date: withdrawal.rejected_at || new Date().toISOString(),
    },
  });
}

async function sendWithdrawalCompletedEmail(user, withdrawal, { txHash } = {}) {
  if (!user || !user.email || !withdrawal) return null;
  const finalTx = txHash || withdrawal.tx_hash || '';
  if (!finalTx) {
    logger.warn(`[EMAIL] Refused withdrawal_completed without TXID for withdrawal ${withdrawal.id}`);
    return null;
  }
  const amountStr = `${formatUsdt(String(withdrawal.amount))} ${withdrawal.currency || 'USDT'}`;
  const wdNetwork = withdrawal.network || (withdrawal.rail === 'usdt_trc20' ? 'TRC20' : 'BEP20');
  return dispatchNotification({
    userId: user.id,
    recipientEmail: user.email,
    notificationType: 'withdrawal_completed',
    referenceId: withdrawal.id,
    idempotencyKey: `withdrawal_completed:${withdrawal.id}`,
    templateData: {
      user_name: user.full_name || user.fullName,
      user_email: user.email,
      amount: amountStr,
      network: wdNetwork,
      withdrawal_reference: withdrawal.id,
      wallet_address: withdrawal.payout_address_snapshot || user.payout_address || '',
      transaction_id: finalTx,
      explorer_url: getExplorerUrl(finalTx, wdNetwork),
      date: withdrawal.paid_at || new Date().toISOString(),
    },
  });
}

async function sendSupportTicketEmails(ticket) {
  if (!ticket) return { company: null, user: null };
  const supportEmail = getSupportEmail();
  const sharedData = {
    ticket_number: ticket.ticket_number,
    user_name: ticket.name,
    user_email: ticket.email,
    category: ticket.category,
    ticket_subject: ticket.subject,
    message: ticket.message,
    transaction_reference: ticket.transaction_reference || '',
    date: ticket.created_at || new Date().toISOString(),
  };

  const [companyResult, userResult] = await Promise.all([
    dispatchNotification({
      userId: null,
      recipientEmail: supportEmail,
      notificationType: 'support_ticket_company',
      referenceId: ticket.ticket_number,
      idempotencyKey: `support_ticket_company:${ticket.id}`,
      templateData: sharedData,
      replyTo: ticket.email,
    }),
    dispatchNotification({
      userId: ticket.user_id || null,
      recipientEmail: ticket.email,
      notificationType: 'support_ticket_confirmation',
      referenceId: ticket.ticket_number,
      idempotencyKey: `support_ticket_confirmation:${ticket.id}`,
      templateData: sharedData,
      replyTo: supportEmail,
    }),
  ]);

  return { company: companyResult, user: userResult };
}

module.exports = {
  setEmailTransport,
  resetEmailTransport,
  dispatchNotification,
  retryNotification,
  sendAccountCreatedEmail,
  sendEmailVerificationEmail,
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendPasswordChangedEmail,
  sendPaymentSubmittedEmail,
  sendPaymentVerifiedEmail,
  sendPaymentRejectedEmail,
  sendWithdrawalSubmittedEmail,
  sendWithdrawalApprovedEmail,
  sendWithdrawalProcessingEmail,
  sendWithdrawalRejectedEmail,
  sendWithdrawalCompletedEmail,
  sendSupportTicketEmails,
};
