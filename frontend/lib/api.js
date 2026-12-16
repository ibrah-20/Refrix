import axios from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

// Attach token from localStorage
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('rc_token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
    const fp = localStorage.getItem('rc_fp') || Math.random().toString(36).slice(2);
    localStorage.setItem('rc_fp', fp);
    config.headers['x-device-fingerprint'] = fp;
  }
  return config;
});

// Handle 401 globally (skip forced redirect on public auth/support flows)
api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401 && typeof window !== 'undefined') {
      const path = window.location.pathname || '';
      const isPublicAuthRoute = path.startsWith('/auth/') || path === '/support' || path === '/';
      localStorage.removeItem('rc_token');
      localStorage.removeItem('rc_user');
      if (!isPublicAuthRoute) {
        window.location.href = '/auth/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;

// Auth
export const authAPI = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  getMe: () => api.get('/auth/me'),
  setPayoutAddress: (address) => api.post('/auth/payout-address', { address }),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  validateResetToken: (token) => api.get('/auth/reset-password/validate', { params: { token } }),
  resetPassword: (data) => api.post('/auth/reset-password', data),
  verifyEmail: (token) => api.post('/auth/verify-email', { token }),
  resendVerification: () => api.post('/auth/resend-verification'),
};

// Payments (USDT BEP20 — BNB Smart Chain)
export const paymentAPI = {
  getRegistrationInfo: () => api.get('/payments/registration-info'),
  submitRegistrationPayment: (formData, idempotencyKey) =>
    api.post('/payments/registration/submit', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
    }),
  getEvidenceBlob: (paymentId) =>
    api.get(`/payments/registration/${paymentId}/evidence`, { responseType: 'blob' }),
  initiateCrypto: () => api.post('/payments/crypto/initiate'),
  queryCrypto: (reference) => api.get(`/payments/crypto/status/${reference}`),
  myTransactions: (page = 1) => api.get(`/payments/my-transactions?page=${page}`),
};

// Wallet / public config
export const walletAPI = {
  config: () => api.get('/wallet/config'),
  summary: () => api.get('/wallet/summary'),
};

// Referrals
export const referralAPI = {
  myReferrals: () => api.get('/referrals/my-referrals'),
  getLink: () => api.get('/referrals/link'),
  referredBy: () => api.get('/referrals/referred-by'),
};

// Withdrawals
export const withdrawalAPI = {
  request: (amount, idempotencyKey) =>
    api.post(
      '/withdrawals/request',
      { amount, ...(idempotencyKey ? { idempotencyKey } : {}) },
      idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined
    ),
  myWithdrawals: () => api.get('/withdrawals/my-withdrawals'),
};

// Notifications
export const notificationAPI = {
  myNotifications: () => api.get('/notifications'),
  emailHistory: () => api.get('/notifications/email-history'),
  markAsRead: (id) => api.patch(`/notifications/${id}/read`),
  markAllAsRead: () => api.patch('/notifications/read-all'),
};

// Support
export const supportAPI = {
  submitTicket: (data) => api.post('/support/tickets', data),
  myTickets: () => api.get('/support/my-tickets'),
  getTicket: (ticketId) => api.get(`/support/my-tickets/${ticketId}`),
};

// Admin
export const adminAPI = {
  dashboard: () => api.get('/admin/dashboard'),
  users: (params) => api.get('/admin/users', { params }),
  banUser: (userId, reason) => api.patch(`/admin/users/${userId}/ban`, { reason }),
  unbanUser: (userId) => api.patch(`/admin/users/${userId}/unban`),
  payments: (params) => api.get('/admin/payments', { params }),
  paymentEvidenceBlob: (paymentId) =>
    api.get(`/admin/payments/${paymentId}/evidence`, { responseType: 'blob' }),
  verifyPaymentOnChain: (paymentId) => api.post(`/admin/payments/${paymentId}/verify-onchain`),
  approvePayment: (paymentId, payload) => api.patch(`/admin/payments/${paymentId}/approve`, payload),
  rejectPayment: (paymentId, payload) => api.patch(`/admin/payments/${paymentId}/reject`, payload),
  requestPaymentResubmission: (paymentId, payload) =>
    api.patch(`/admin/payments/${paymentId}/request-resubmission`, payload),
  withdrawals: (paramsOrStatus) =>
    api.get('/admin/withdrawals', {
      params: typeof paramsOrStatus === 'string' ? { status: paramsOrStatus } : paramsOrStatus,
    }),
  approveWithdrawal: (id, adminNote) =>
    api.patch(`/admin/withdrawals/${id}/approve`, { adminNote }),
  markWithdrawalProcessing: (id, adminNote) =>
    api.patch(`/admin/withdrawals/${id}/processing`, { adminNote }),
  verifyWithdrawalPayoutOnChain: (id, txHash) =>
    api.post(`/admin/withdrawals/${id}/verify-payout`, txHash ? { txHash } : {}),
  markWithdrawalPaid: (id, payload) =>
    api.patch(`/admin/withdrawals/${id}/pay`, payload),
  rejectWithdrawal: (id, reason) => api.patch(`/admin/withdrawals/${id}/reject`, { reason }),
  transactions: (params) => api.get('/admin/transactions', { params }),
  logs: () => api.get('/admin/logs'),
  fraudFlags: (params) => api.get('/admin/fraud-flags', { params }),
  updateFraudFlagStatus: (flagId, status, note) =>
    api.patch(`/admin/fraud-flags/${flagId}/status`, { status, note }),
  getSettings: () => api.get('/admin/settings'),
  updateSettings: (data) => api.patch('/admin/settings', data),
  emailNotifications: (params) => api.get('/admin/email-notifications', { params }),
  emailNotificationDetail: (id) => api.get(`/admin/email-notifications/${id}`),
  retryEmailNotification: (id) => api.post(`/admin/email-notifications/${id}/retry`),
  supportTickets: (params) => api.get('/admin/support-tickets', { params }),
  updateSupportTicket: (id, data) => api.patch(`/admin/support-tickets/${id}`, data),
};
