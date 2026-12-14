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
    // Device fingerprint (simple)
    const fp = localStorage.getItem('rc_fp') || Math.random().toString(36).slice(2);
    localStorage.setItem('rc_fp', fp);
    config.headers['x-device-fingerprint'] = fp;
  }
  return config;
});

// Handle 401 globally
api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401 && typeof window !== 'undefined') {
      localStorage.removeItem('rc_token');
      localStorage.removeItem('rc_user');
      window.location.href = '/auth/login';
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
};

// Payments (USDT TRC20 only)
export const paymentAPI = {
  initiateCrypto: () => api.post('/payments/crypto/initiate'),
  queryCrypto: (reference) => api.get(`/payments/crypto/status/${reference}`),
  myTransactions: (page = 1) => api.get(`/payments/my-transactions?page=${page}`),
};

// Wallet / public config (amounts are strings in USDT; KES parts are display-only approximations)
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
  request: (amount) => api.post('/withdrawals/request', { amount }),
  myWithdrawals: () => api.get('/withdrawals/my-withdrawals'),
};

// Notifications
export const notificationAPI = {
  myNotifications: () => api.get('/notifications'),
  markAsRead: (id) => api.patch(`/notifications/${id}/read`),
  markAllAsRead: () => api.patch('/notifications/read-all'),
};

// Admin
export const adminAPI = {
  dashboard: () => api.get('/admin/dashboard'),
  users: (params) => api.get('/admin/users', { params }),
  banUser: (userId, reason) => api.patch(`/admin/users/${userId}/ban`, { reason }),
  unbanUser: (userId) => api.patch(`/admin/users/${userId}/unban`),
  withdrawals: (status) => api.get('/admin/withdrawals', { params: { status } }),
  approveWithdrawal: (id, txHash) =>
    api.patch(`/admin/withdrawals/${id}/approve`, { txHash }),
  rejectWithdrawal: (id, reason) => api.patch(`/admin/withdrawals/${id}/reject`, { reason }),
  transactions: (params) => api.get('/admin/transactions', { params }),
  logs: () => api.get('/admin/logs'),
  fraudFlags: (params) => api.get('/admin/fraud-flags', { params }),
  updateFraudFlagStatus: (flagId, status, note) =>
    api.patch(`/admin/fraud-flags/${flagId}/status`, { status, note }),
  getSettings: () => api.get('/admin/settings'),
  updateSettings: (data) => api.patch('/admin/settings', data),
};
