export const OFFICIAL_SUPPORT_EMAIL = 'refrixworld@gmail.com';

export const SUPPORT_CATEGORIES = [
  { value: 'account_access', label: 'Account access' },
  { value: 'registration_payment', label: 'Registration payment' },
  { value: 'payment_verification', label: 'Payment verification' },
  { value: 'withdrawal', label: 'Withdrawal' },
  { value: 'wallet_balance', label: 'Wallet balance' },
  { value: 'referral_commissions', label: 'Referral and commissions' },
  { value: 'technical_problem', label: 'Technical problem' },
  { value: 'other_inquiry', label: 'Other inquiry' },
];

export const NOTIFICATION_TYPE_LABELS = {
  account_created: 'Account Created',
  email_verification: 'Email Verification',
  welcome: 'Welcome & Activated',
  password_reset: 'Password Reset',
  password_changed: 'Password Changed',
  payment_submitted: 'Payment Proof Submitted',
  payment_resubmitted: 'Payment Proof Resubmitted',
  payment_verified: 'Payment Verified',
  payment_rejected: 'Payment Rejected',
  withdrawal_submitted: 'Withdrawal Submitted',
  withdrawal_approved: 'Withdrawal Approved',
  withdrawal_processing: 'Withdrawal Processing',
  withdrawal_rejected: 'Withdrawal Rejected',
  withdrawal_completed: 'Withdrawal Completed',
  support_ticket_company: 'Support Inquiry (Internal)',
  support_ticket_confirmation: 'Support Confirmation',
};

export const SUPPORT_STATUS_META = {
  open: { label: 'Open', badge: 'badge-yellow' },
  in_progress: {
    label: 'In Progress',
    badge: 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-500/10 text-blue-400 border border-blue-500/20',
  },
  resolved: { label: 'Resolved', badge: 'badge-green' },
  closed: {
    label: 'Closed',
    badge: 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-700/60 text-slate-300 border border-slate-600',
  },
};
