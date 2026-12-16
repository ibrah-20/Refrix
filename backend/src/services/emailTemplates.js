const { getAppUrl } = require('../utils/appUrl');

const COMPANY_NAME = 'Refrix';
const DEFAULT_SUPPORT_EMAIL = 'refrixworld@gmail.com';

const ALLOWED_NOTIFICATION_TYPES = new Set([
  'account_created',
  'email_verification',
  'welcome',
  'password_reset',
  'password_changed',
  'payment_submitted',
  'payment_resubmitted',
  'payment_verified',
  'payment_rejected',
  'withdrawal_submitted',
  'withdrawal_approved',
  'withdrawal_processing',
  'withdrawal_rejected',
  'withdrawal_completed',
  'support_ticket_company',
  'support_ticket_confirmation',
]);

const SUPPORT_CATEGORY_LABELS = {
  account_access: 'Account access',
  registration_payment: 'Registration payment',
  payment_verification: 'Payment verification',
  withdrawal: 'Withdrawal',
  wallet_balance: 'Wallet balance',
  referral_commissions: 'Referral and commissions',
  technical_problem: 'Technical problem',
  other_inquiry: 'Other inquiry',
};

function getSupportEmail() {
  return (process.env.COMPANY_EMAIL || DEFAULT_SUPPORT_EMAIL).trim();
}

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeText(value, fallback = '') {
  if (value === null || value === undefined) return fallback;
  const s = String(value).trim();
  return s || fallback;
}

function maskWalletAddress(address) {
  const clean = safeText(address, '');
  if (!clean) return 'Not provided';
  if (clean.length <= 12) return clean;
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

function formatDisplayDate(dateInput) {
  if (!dateInput) {
    return new Date().toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

const TONE_STYLES = {
  success: { bg: '#dcfce7', text: '#166534', border: '#bbf7d0' },
  warning: { bg: '#fef9c3', text: '#854d0e', border: '#fde68a' },
  danger: { bg: '#fee2e2', text: '#991b1b', border: '#fecaca' },
  info: { bg: '#dbeafe', text: '#1e40af', border: '#bfdbfe' },
};

function renderDetailsRowsHtml(rows = []) {
  const filtered = rows.filter((r) => r && r.label && safeText(r.value, '') !== '');
  if (!filtered.length) return '';

  const trs = filtered
    .map(
      (r) => `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:13px;font-weight:600;width:42%;vertical-align:top;">
            ${escapeHtml(r.label)}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:500;word-break:break-word;vertical-align:top;${r.mono ? 'font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;' : ''}">
            ${escapeHtml(r.value)}
          </td>
        </tr>`
    )
    .join('');

  return `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;overflow:hidden;background:#f8fafc;">
      ${trs}
    </table>`;
}

function renderDetailsRowsText(rows = []) {
  const filtered = rows.filter((r) => r && r.label && safeText(r.value, '') !== '');
  if (!filtered.length) return '';
  return filtered.map((r) => `- ${r.label}: ${safeText(r.value)}`).join('\n');
}

function renderBaseLayout({
  preheader = '',
  badgeText = '',
  badgeTone = 'info',
  title,
  greeting,
  intro,
  bodyHtml = '',
  detailsRows = [],
  ctaLabel = '',
  ctaUrl = '',
  noteHtml = '',
  supportEmail = getSupportEmail(),
}) {
  const tone = TONE_STYLES[badgeTone] || TONE_STYLES.info;
  const safeSupport = escapeHtml(supportEmail);
  const year = new Date().getUTCFullYear();

  const ctaHtml =
    ctaLabel && ctaUrl
      ? `<div style="margin:24px 0;">
           <a href="${escapeHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer"
              style="display:inline-block;background-color:#16a34a;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:8px;">
             ${escapeHtml(ctaLabel)}
           </a>
         </div>
         <p style="margin:8px 0 0;font-size:12px;color:#64748b;word-break:break-all;">
           If the button does not work, copy and paste this link into your browser:<br />
           <a href="${escapeHtml(ctaUrl)}" style="color:#16a34a;">${escapeHtml(ctaUrl)}</a>
         </p>`
      : '';

  const noteBlockHtml = noteHtml
    ? `<div style="margin:20px 0 0;padding:14px 16px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13px;line-height:1.55;color:#334155;">
         ${noteHtml}
       </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 14px rgba(15,23,42,0.06);">
          <tr>
            <td style="background-color:#0f172a;padding:20px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td>
                    <span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;background-color:#22c55e;color:#ffffff;font-weight:800;border-radius:6px;font-size:15px;vertical-align:middle;margin-right:8px;">R</span>
                    <span style="color:#ffffff;font-size:20px;font-weight:800;vertical-align:middle;">Ref<span style="color:#4ade80;">rix</span></span>
                  </td>
                  <td align="right" style="color:#94a3b8;font-size:12px;font-weight:500;">
                    USDT (BEP20) Platform
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px 24px;">
              ${badgeText ? `<div style="margin-bottom:14px;"><span style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;background-color:${tone.bg};color:${tone.text};border:1px solid ${tone.border};">${escapeHtml(badgeText)}</span></div>` : ''}
              <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;color:#0f172a;font-weight:700;">${escapeHtml(title)}</h1>
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(greeting)}</p>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(intro)}</p>
              ${bodyHtml}
              ${renderDetailsRowsHtml(detailsRows)}
              ${ctaHtml}
              ${noteBlockHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:20px 24px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#64748b;">
              <p style="margin:0 0 6px;">
                Need assistance? Contact ${COMPANY_NAME} Support at
                <a href="mailto:${safeSupport}" style="color:#16a34a;font-weight:600;text-decoration:none;">${safeSupport}</a>
                or visit our <a href="${escapeHtml(getAppUrl())}/support" style="color:#16a34a;text-decoration:none;">Support Center</a>.
              </p>
              <p style="margin:0;color:#94a3b8;">
                &copy; ${year} ${COMPANY_NAME}. All rights reserved. This is an automated transactional message.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildTextEmail({ title, greeting, intro, bodyLines = [], detailsRows = [], ctaLabel = '', ctaUrl = '', noteText = '', supportEmail = getSupportEmail() }) {
  const sections = [
    `${COMPANY_NAME.toUpperCase()} — ${title}`,
    '='.repeat(Math.min(60, title.length + 12)),
    '',
    greeting,
    '',
    intro,
  ];
  if (bodyLines.length) {
    sections.push('', ...bodyLines.filter(Boolean));
  }
  const detailsText = renderDetailsRowsText(detailsRows);
  if (detailsText) {
    sections.push('', 'Details:', detailsText);
  }
  if (ctaLabel && ctaUrl) {
    sections.push('', `${ctaLabel}: ${ctaUrl}`);
  }
  if (noteText) {
    sections.push('', noteText);
  }
  sections.push('', `Support: ${supportEmail}`, `${COMPANY_NAME} Support Center: ${getAppUrl()}/support`);
  return sections.join('\n');
}

function renderTemplate(notificationType, rawData = {}) {
  if (!ALLOWED_NOTIFICATION_TYPES.has(notificationType)) {
    throw new Error(`Unsupported email notification type: ${notificationType}`);
  }

  const appUrl = getAppUrl();
  const supportEmail = safeText(rawData.support_email, getSupportEmail());
  const userName = safeText(rawData.user_name, 'Member');
  const userEmail = safeText(rawData.user_email, '');
  const dashboardUrl = safeText(rawData.dashboard_url, `${appUrl}/dashboard`);
  const paymentUrl = safeText(rawData.payment_url, `${appUrl}/payment`);
  const loginUrl = safeText(rawData.login_url, `${appUrl}/auth/login`);
  const dateDisplay = formatDisplayDate(rawData.date);

  switch (notificationType) {
    case 'account_created': {
      const subject = 'Refrix Account Created — Registration Payment Pending';
      const detailsRows = [
        { label: 'Account Name', value: userName },
        { label: 'Registered Email', value: userEmail },
        { label: 'Email Verification', value: 'Pending confirmation' },
        { label: 'Account Status', value: 'Pending Registration Payment (Not Activated Yet)' },
        { label: 'Created On', value: dateDisplay },
      ];
      const intro =
        'Your Refrix account has been created, but your account is NOT activated yet. Complete email confirmation and submit your USDT (BEP20 — BNB Smart Chain) registration payment for verification to unlock your referral code and wallet.';
      const noteText =
        'Important: Your account and referral earnings remain locked until your email is confirmed and your registration payment is verified on BNB Smart Chain (BEP20).';
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Account created. Submit registration payment to activate.',
          badgeText: 'Account Created · Payment Pending',
          badgeTone: 'warning',
          title: 'Your Refrix Account Has Been Created',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Go to Registration Payment',
          ctaUrl: paymentUrl,
          noteHtml: `<strong>Next steps:</strong> Confirm your email using the separate verification message we sent, then submit your USDT (BEP20) registration payment at <a href="${escapeHtml(paymentUrl)}" style="color:#16a34a;">Refrix Payment Verification</a>.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Complete Registration Payment',
          ctaUrl: paymentUrl,
          noteText,
          supportEmail,
        }),
      };
    }

    case 'email_verification': {
      const subject = 'Confirm Your Refrix Email Address';
      const actionUrl = safeText(rawData.action_url, `${appUrl}/auth/verify-email`);
      const expiresMinutes = Number(rawData.expires_minutes || 1440);
      const expiresText = expiresMinutes >= 60 ? `${Math.round(expiresMinutes / 60)} hours` : `${expiresMinutes} minutes`;
      const detailsRows = [
        { label: 'Account Email', value: userEmail },
        { label: 'Link Expires In', value: expiresText },
        { label: 'Requested On', value: dateDisplay },
      ];
      const intro =
        'Please confirm your email address so we can protect your Refrix account and keep you updated on payments, withdrawals, and support inquiries.';
      const noteText =
        'Confirming your email verifies your inbox only. If you have not completed registration payment verification yet, your account will remain in pending payment status until an admin verifies your payment.';
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Verify your email address for Refrix.',
          badgeText: 'Email Confirmation',
          badgeTone: 'info',
          title: 'Confirm Your Email Address',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Verify Email Address',
          ctaUrl: actionUrl,
          noteHtml: `<strong>Note:</strong> ${escapeHtml(noteText)}`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Verify Email Address',
          ctaUrl: actionUrl,
          noteText,
          supportEmail,
        }),
      };
    }

    case 'welcome': {
      const subject = 'Welcome to Refrix — Your Account Is Now Active';
      const referralCode = safeText(rawData.referral_code, '');
      const referralLink = safeText(rawData.referral_link, '');
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Account Status', value: 'Active (Verified)' },
        { label: 'Your Referral Code', value: referralCode, mono: true },
        { label: 'Your Referral Link', value: referralLink },
        { label: 'Activated On', value: dateDisplay },
      ];
      const intro =
        'Welcome to Refrix! Your registration payment has been verified and your account is officially activated. You can now share your referral link, track Level 1 & Level 2 commissions, and request USDT (BEP20) withdrawals once eligible.';
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Your Refrix account is activated. Start referring!',
          badgeText: 'Account Activated',
          badgeTone: 'success',
          title: 'Welcome to Refrix!',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Open Your Dashboard',
          ctaUrl: dashboardUrl,
          noteHtml: `Keep your BNB Smart Chain (BEP20) payout address updated in your dashboard before requesting withdrawals.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Open Dashboard',
          ctaUrl: dashboardUrl,
          supportEmail,
        }),
      };
    }

    case 'password_reset': {
      const subject = 'Reset Your Refrix Password';
      const actionUrl = safeText(rawData.action_url, `${appUrl}/auth/reset-password`);
      const expiresMinutes = Number(rawData.expires_minutes || 30);
      const detailsRows = [
        { label: 'Account Email', value: userEmail },
        { label: 'Link Validity', value: `${expiresMinutes} minutes (single use)` },
        { label: 'Requested On', value: dateDisplay },
      ];
      const intro =
        'We received a request to reset the password for your Refrix account. Click the button below to choose a new password.';
      const noteText =
        `If you did not request a password reset, you can safely ignore this email—your existing password has not changed. If you suspect unauthorized access, contact ${supportEmail} immediately.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Reset your Refrix account password.',
          badgeText: 'Password Recovery',
          badgeTone: 'info',
          title: 'Reset Your Password',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Reset Password',
          ctaUrl: actionUrl,
          noteHtml: `<strong>Security Notice:</strong> ${escapeHtml(noteText)}`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Reset Password',
          ctaUrl: actionUrl,
          noteText,
          supportEmail,
        }),
      };
    }

    case 'password_changed': {
      const subject = 'Refrix Security Alert: Your Password Was Changed';
      const detailsRows = [
        { label: 'Account Email', value: userEmail },
        { label: 'Changed On', value: dateDisplay },
        { label: 'Security Status', value: 'Password updated & older sessions invalidated' },
      ];
      const intro =
        'Your Refrix account password was recently changed. You can now sign in using your new password.';
      const noteText =
        `If you did NOT make this change, contact ${supportEmail} immediately so our team can secure your account.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Your Refrix password was changed.',
          badgeText: 'Security Notification',
          badgeTone: 'success',
          title: 'Password Successfully Changed',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Sign In to Refrix',
          ctaUrl: loginUrl,
          noteHtml: `<strong>Didn&apos;t make this change?</strong> Contact <a href="mailto:${escapeHtml(supportEmail)}" style="color:#dc2626;font-weight:700;">${escapeHtml(supportEmail)}</a> immediately.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Sign In',
          ctaUrl: loginUrl,
          noteText,
          supportEmail,
        }),
      };
    }

    case 'payment_submitted':
    case 'payment_resubmitted': {
      const isResub = notificationType === 'payment_resubmitted';
      const subject = isResub
        ? 'Refrix Payment Proof Resubmitted — Awaiting Review'
        : 'Refrix Payment Proof Received — Pending Verification';
      const amount = safeText(rawData.amount, '4.00 USDT');
      const paymentRef = safeText(rawData.payment_reference, '');
      const netLabel = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Payment Amount', value: amount },
        { label: 'Network', value: netLabel },
        { label: 'Payment Reference / TX Hash', value: paymentRef, mono: true },
        { label: 'Status', value: 'Pending Verification' },
        { label: 'Submitted On', value: dateDisplay },
      ];
      const intro = isResub
        ? `We have received your updated registration payment evidence. Our verification team will review your ${netLabel} transaction shortly.`
        : `We have received your registration payment proof and placed it in our verification queue. Your account remains in pending payment status until your transaction is verified on ${netLabel}.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Your registration payment proof is awaiting verification.',
          badgeText: isResub ? 'Resubmission Received' : 'Payment Proof Received',
          badgeTone: 'warning',
          title: isResub ? 'Updated Payment Proof Received' : 'Payment Proof Submitted',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Check Verification Status',
          ctaUrl: paymentUrl,
          noteHtml: `You will receive an email update as soon as our team completes on-chain verification. For questions, email <a href="mailto:${escapeHtml(supportEmail)}" style="color:#16a34a;">${escapeHtml(supportEmail)}</a>.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Check Payment Status',
          ctaUrl: paymentUrl,
          supportEmail,
        }),
      };
    }

    case 'payment_verified': {
      const subject = 'Refrix Registration Payment Verified — Account Activated';
      const amount = safeText(rawData.amount, '4.00 USDT');
      const paymentRef = safeText(rawData.payment_reference, '');
      const referralCode = safeText(rawData.referral_code, '');
      const netLabel = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Verified Amount', value: amount },
        { label: 'Network', value: netLabel },
        { label: 'Payment Reference / TX Hash', value: paymentRef, mono: true },
        { label: 'Payment Status', value: 'Verified & Approved' },
        { label: 'Account Status', value: 'Active' },
        { label: 'Referral Code', value: referralCode, mono: true },
        { label: 'Verification Date', value: dateDisplay },
      ];
      const intro =
        `Your registration payment has been verified on ${netLabel} and your Refrix account is now active.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Registration payment verified and account activated.',
          badgeText: 'Payment Verified · Active',
          badgeTone: 'success',
          title: 'Registration Payment Verified',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Go to Dashboard',
          ctaUrl: dashboardUrl,
          noteHtml: '<strong>Next steps:</strong> Share your referral link from your dashboard and save your BNB Smart Chain (BEP20) payout address when ready to withdraw.',
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Open Dashboard',
          ctaUrl: dashboardUrl,
          supportEmail,
        }),
      };
    }

    case 'payment_rejected': {
      const isResubReq = Boolean(rawData.is_resubmission_requested);
      const subject = isResubReq
        ? 'Refrix Action Required: Please Resubmit Registration Payment Proof'
        : 'Refrix Registration Payment Rejected';
      const amount = safeText(rawData.amount, '4.00 USDT');
      const paymentRef = safeText(rawData.payment_reference, '');
      const reason = safeText(rawData.rejection_reason, 'Submitted proof could not be verified on-chain.');
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Submitted Amount', value: amount },
        { label: 'Payment Reference / TXID', value: paymentRef, mono: true },
        { label: 'Payment Status', value: isResubReq ? 'Resubmission Requested' : 'Rejected' },
        { label: 'Account Status', value: 'Pending Payment (Not Activated)' },
        { label: 'Reviewed On', value: dateDisplay },
        { label: 'Reason', value: reason },
      ];
      const intro = isResubReq
        ? 'An administrator reviewed your registration payment submission and requested updated proof before your account can be activated.'
        : 'Your registration payment submission could not be verified and was rejected. Your account remains in pending payment status.';
      const noteText =
        `How to fix this: Sign in to Refrix, open the Registration Payment page (${paymentUrl}), verify you sent the exact USDT (BEP20) fee on BNB Smart Chain to the official receiving address, and submit a valid 0x... BSC transaction hash with a clear payment confirmation screenshot. Need help? Email ${supportEmail}.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Registration payment could not be verified. Review details and resubmit.',
          badgeText: isResubReq ? 'Resubmission Requested' : 'Payment Rejected',
          badgeTone: isResubReq ? 'warning' : 'danger',
          title: isResubReq ? 'Updated Payment Evidence Needed' : 'Registration Payment Rejected',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Submit Corrected Payment Proof',
          ctaUrl: paymentUrl,
          noteHtml: `<strong>How to resubmit:</strong> Open the <a href="${escapeHtml(paymentUrl)}" style="color:#16a34a;">Registration Payment page</a>, upload a clear transfer screenshot, and enter the valid 0x... BNB Smart Chain (BEP20) transaction hash. If you believe this is an error, contact <a href="mailto:${escapeHtml(supportEmail)}" style="color:#16a34a;">${escapeHtml(supportEmail)}</a>.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Submit Corrected Proof',
          ctaUrl: paymentUrl,
          noteText,
          supportEmail,
        }),
      };
    }

    case 'withdrawal_submitted': {
      const subject = 'Refrix Withdrawal Request Received — Pending Review';
      const amount = safeText(rawData.amount, '');
      const wdRef = safeText(rawData.withdrawal_reference, '');
      const maskedAddr = maskWalletAddress(rawData.wallet_address);
      const wdNet = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Withdrawal Amount', value: amount },
        { label: 'Network', value: wdNet },
        { label: 'Destination Wallet', value: maskedAddr, mono: true },
        { label: 'Withdrawal Reference', value: wdRef, mono: true },
        { label: 'Current Status', value: 'Pending Review' },
        { label: 'Requested On', value: dateDisplay },
      ];
      const intro =
        `Your USDT (${rawData.network || 'BEP20'}) withdrawal request has been received and the requested amount has been reserved from your available wallet balance while an administrator reviews it.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Your USDT withdrawal request has been submitted.',
          badgeText: 'Withdrawal Submitted',
          badgeTone: 'info',
          title: 'Withdrawal Request Received',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'View Withdrawal Status',
          ctaUrl: `${appUrl}/withdraw`,
          noteHtml: 'We will notify you by email as your request is approved, processed, and completed on-chain.',
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'View Withdrawal Status',
          ctaUrl: `${appUrl}/withdraw`,
          supportEmail,
        }),
      };
    }

    case 'withdrawal_approved': {
      const subject = 'Refrix Withdrawal Approved — Queued for Payout';
      const amount = safeText(rawData.amount, '');
      const wdRef = safeText(rawData.withdrawal_reference, '');
      const maskedAddr = maskWalletAddress(rawData.wallet_address);
      const wdNet = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Withdrawal Amount', value: amount },
        { label: 'Network', value: wdNet },
        { label: 'Destination Wallet', value: maskedAddr, mono: true },
        { label: 'Withdrawal Reference', value: wdRef, mono: true },
        { label: 'Current Status', value: 'Approved (Queued — Funds Not Sent Yet)' },
        { label: 'Approved On', value: dateDisplay },
      ];
      const intro =
        `Your withdrawal request has been approved by an administrator and queued for ${wdNet} settlement. Please note that funds have not been broadcast to the blockchain yet—you will receive a final completion email with your TXID once the transfer is sent.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Withdrawal approved and queued for on-chain payout.',
          badgeText: 'Approved · Queued for Payout',
          badgeTone: 'info',
          title: 'Withdrawal Request Approved',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Track Withdrawal',
          ctaUrl: `${appUrl}/withdraw`,
          noteHtml: `<strong>Important:</strong> Approval means your request passed review. Your USDT transfer is not complete until you receive the payout completion email containing the blockchain TXID.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Track Withdrawal',
          ctaUrl: `${appUrl}/withdraw`,
          noteText: 'Important: Approval is not final payout completion. You will receive another email with your TXID once funds are actually sent.',
          supportEmail,
        }),
      };
    }

    case 'withdrawal_processing': {
      const wdNet = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const subject = `Refrix Withdrawal Processing on ${wdNet}`;
      const amount = safeText(rawData.amount, '');
      const wdRef = safeText(rawData.withdrawal_reference, '');
      const maskedAddr = maskWalletAddress(rawData.wallet_address);
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Withdrawal Amount', value: amount },
        { label: 'Network', value: wdNet },
        { label: 'Destination Wallet', value: maskedAddr, mono: true },
        { label: 'Withdrawal Reference', value: wdRef, mono: true },
        { label: 'Current Status', value: 'Processing On-Chain Transfer' },
        { label: 'Updated On', value: dateDisplay },
      ];
      const intro =
        `Your USDT (${rawData.network || 'BEP20'}) withdrawal is currently being processed for payout. Once the blockchain transfer is confirmed, we will send your transaction ID (TXID).`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Your withdrawal is currently processing.',
          badgeText: 'Withdrawal Processing',
          badgeTone: 'warning',
          title: 'Withdrawal Currently Processing',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'View Withdrawal History',
          ctaUrl: `${appUrl}/withdraw`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'View Withdrawal History',
          ctaUrl: `${appUrl}/withdraw`,
          supportEmail,
        }),
      };
    }

    case 'withdrawal_rejected': {
      const subject = 'Refrix Withdrawal Rejected — Funds Refunded to Wallet';
      const amount = safeText(rawData.amount, '');
      const wdRef = safeText(rawData.withdrawal_reference, '');
      const maskedAddr = maskWalletAddress(rawData.wallet_address);
      const reason = safeText(rawData.rejection_reason, 'Request could not be fulfilled.');
      const wdNet = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Withdrawal Amount', value: amount },
        { label: 'Network', value: wdNet },
        { label: 'Destination Wallet', value: maskedAddr, mono: true },
        { label: 'Withdrawal Reference', value: wdRef, mono: true },
        { label: 'Current Status', value: 'Rejected (Refunded to Wallet Balance)' },
        { label: 'Rejection Reason', value: reason },
        { label: 'Updated On', value: dateDisplay },
      ];
      const intro =
        'Your withdrawal request was rejected and the reserved amount has been refunded to your available Refrix wallet balance.';
      return {
        subject,
        html: renderBaseLayout({
          preheader: 'Withdrawal rejected and funds refunded to your wallet.',
          badgeText: 'Withdrawal Rejected',
          badgeTone: 'danger',
          title: 'Withdrawal Request Rejected',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Review Wallet & Withdrawals',
          ctaUrl: `${appUrl}/withdraw`,
          noteHtml: `If you have questions about this rejection, please contact <a href="mailto:${escapeHtml(supportEmail)}" style="color:#16a34a;">${escapeHtml(supportEmail)}</a> with reference <strong>${escapeHtml(wdRef)}</strong>.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Review Wallet & Withdrawals',
          ctaUrl: `${appUrl}/withdraw`,
          supportEmail,
        }),
      };
    }

    case 'withdrawal_completed': {
      const wdNet = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TRON (TRC20)' : 'BNB Smart Chain (BEP20)';
      const explorerName = String(rawData.network || 'BEP20').toUpperCase() === 'TRC20' ? 'TronScan' : 'BscScan';
      const subject = 'Refrix Withdrawal Completed — USDT Sent';
      const amount = safeText(rawData.amount, '');
      const wdRef = safeText(rawData.withdrawal_reference, '');
      const maskedAddr = maskWalletAddress(rawData.wallet_address);
      const txid = safeText(rawData.transaction_id, '');
      const fallbackUrl = txid
        ? (explorerName === 'TronScan' ? `https://tronscan.org/#/transaction/${txid}` : `https://bscscan.com/tx/${txid}`)
        : '';
      const explorerUrl = safeText(rawData.explorer_url, fallbackUrl);
      const detailsRows = [
        { label: 'Member Name', value: userName },
        { label: 'Withdrawal Amount', value: amount },
        { label: 'Network', value: wdNet },
        { label: 'Destination Wallet', value: maskedAddr, mono: true },
        { label: 'Withdrawal Reference', value: wdRef, mono: true },
        { label: 'Current Status', value: 'Completed / Paid' },
        { label: 'Transaction Hash / TXID', value: txid, mono: true },
        { label: 'Completed On', value: dateDisplay },
      ];
      const intro =
        `Your USDT (${rawData.network || 'BEP20'}) withdrawal has been sent to your saved ${wdNet} wallet address. You can verify the transfer on ${explorerName} using the transaction hash below.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: `Your ${amount} withdrawal has been sent on ${wdNet}.`,
          badgeText: 'Completed · Funds Sent',
          badgeTone: 'success',
          title: 'Withdrawal Completed & Sent',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: explorerUrl ? `View Transaction on ${explorerName}` : 'View Withdrawal History',
          ctaUrl: explorerUrl || `${appUrl}/withdraw`,
          noteHtml: `If your wallet does not display the transfer after network confirmations, verify the TXID above or contact <a href="mailto:${escapeHtml(supportEmail)}" style="color:#16a34a;">${escapeHtml(supportEmail)}</a>.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: explorerUrl ? `View on ${explorerName}` : 'View Withdrawal History',
          ctaUrl: explorerUrl || `${appUrl}/withdraw`,
          supportEmail,
        }),
      };
    }

    case 'support_ticket_company': {
      const ticketNumber = safeText(rawData.ticket_number, '');
      const ticketSubject = safeText(rawData.ticket_subject, 'Support Inquiry');
      const categoryKey = safeText(rawData.category, 'other_inquiry');
      const categoryLabel = SUPPORT_CATEGORY_LABELS[categoryKey] || categoryKey;
      const txRef = safeText(rawData.transaction_reference, '');
      const cleanMessage = safeText(rawData.message, '');
      const subject = `[Refrix Support ${ticketNumber}] ${categoryLabel}: ${ticketSubject}`.slice(0, 240);
      const detailsRows = [
        { label: 'Ticket Reference', value: ticketNumber, mono: true },
        { label: 'User Name', value: userName },
        { label: 'User Email', value: userEmail },
        { label: 'Category', value: categoryLabel },
        { label: 'Subject', value: ticketSubject },
        ...(txRef ? [{ label: 'Transaction Reference', value: txRef, mono: true }] : []),
        { label: 'Submitted On', value: dateDisplay },
      ];
      const safeMessageHtml = escapeHtml(cleanMessage).replace(/\r\n|\r|\n/g, '<br />');
      const bodyHtml = `
        <div style="margin:16px 0;padding:16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;color:#475569;">Customer Message</p>
          <div style="font-size:14px;line-height:1.6;color:#0f172a;word-break:break-word;">${safeMessageHtml}</div>
        </div>`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: `New Refrix support inquiry ${ticketNumber} from ${userName}`,
          badgeText: `Support Ticket · ${categoryLabel}`,
          badgeTone: 'info',
          title: `New Support Ticket ${ticketNumber}`,
          greeting: 'Refrix Support Team,',
          intro: 'A user has submitted a new support inquiry through the Refrix Support Center. Reply directly to this email to respond to the user.',
          bodyHtml,
          detailsRows,
          ctaLabel: 'Open Admin Support Queue',
          ctaUrl: `${appUrl}/admin`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: 'Refrix Support Team,',
          intro: 'A new support inquiry was submitted:',
          bodyLines: ['Message:', cleanMessage],
          detailsRows,
          ctaLabel: 'Open Admin Panel',
          ctaUrl: `${appUrl}/admin`,
          supportEmail,
        }),
      };
    }

    case 'support_ticket_confirmation': {
      const ticketNumber = safeText(rawData.ticket_number, '');
      const ticketSubject = safeText(rawData.ticket_subject, 'Support Inquiry');
      const categoryKey = safeText(rawData.category, 'other_inquiry');
      const categoryLabel = SUPPORT_CATEGORY_LABELS[categoryKey] || categoryKey;
      const txRef = safeText(rawData.transaction_reference, '');
      const subject = `Refrix Support Ticket Received (${ticketNumber})`;
      const detailsRows = [
        { label: 'Ticket Reference', value: ticketNumber, mono: true },
        { label: 'Category', value: categoryLabel },
        { label: 'Subject', value: ticketSubject },
        ...(txRef ? [{ label: 'Transaction Reference', value: txRef, mono: true }] : []),
        { label: 'Status', value: 'Open' },
        { label: 'Submitted On', value: dateDisplay },
      ];
      const intro =
        `Thank you for contacting Refrix. We have received your inquiry and logged it under ticket ${ticketNumber}. Our support team will review your request and reply to this email address.`;
      return {
        subject,
        html: renderBaseLayout({
          preheader: `Refrix received your support ticket ${ticketNumber}.`,
          badgeText: 'Support Ticket Received',
          badgeTone: 'success',
          title: 'We Received Your Support Request',
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'View Support Center',
          ctaUrl: `${appUrl}/support`,
          noteHtml: `Keep your ticket reference (<strong>${escapeHtml(ticketNumber)}</strong>) handy if you follow up via <a href="mailto:${escapeHtml(supportEmail)}" style="color:#16a34a;">${escapeHtml(supportEmail)}</a>.`,
          supportEmail,
        }),
        text: buildTextEmail({
          title: subject,
          greeting: `Hello ${userName},`,
          intro,
          detailsRows,
          ctaLabel: 'Support Center',
          ctaUrl: `${appUrl}/support`,
          supportEmail,
        }),
      };
    }

    default:
      throw new Error(`Unhandled template type: ${notificationType}`);
  }
}

module.exports = {
  COMPANY_NAME,
  DEFAULT_SUPPORT_EMAIL,
  ALLOWED_NOTIFICATION_TYPES,
  SUPPORT_CATEGORY_LABELS,
  getSupportEmail,
  getAppUrl,
  escapeHtml,
  maskWalletAddress,
  formatDisplayDate,
  renderTemplate,
};
