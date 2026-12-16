const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { protect, restrictTo } = require('../middleware/auth');

router.use(protect, restrictTo('admin'));

router.get('/dashboard', adminController.getDashboardStats);
router.get('/users', adminController.getUsers);
router.patch('/users/:userId/ban', adminController.banUser);
router.patch('/users/:userId/unban', adminController.unbanUser);

// Registration payment verification
router.get('/payments', adminController.getRegistrationPayments);
router.get('/payments/:paymentId/evidence', adminController.getRegistrationPaymentEvidence);
router.post('/payments/:paymentId/verify-onchain', adminController.verifyRegistrationPaymentOnChain);
router.patch('/payments/:paymentId/approve', adminController.approveRegistrationPayment);
router.patch('/payments/:paymentId/reject', adminController.rejectRegistrationPayment);
router.patch('/payments/:paymentId/request-resubmission', adminController.requestRegistrationPaymentResubmission);

// Withdrawal management
router.get('/withdrawals', adminController.getWithdrawals);
router.patch('/withdrawals/:withdrawalId/approve', adminController.approveWithdrawal);
router.patch('/withdrawals/:withdrawalId/processing', adminController.markWithdrawalProcessing);
router.post('/withdrawals/:withdrawalId/verify-payout', adminController.verifyWithdrawalPayoutOnChain);
router.patch('/withdrawals/:withdrawalId/pay', adminController.markWithdrawalPaid);
router.patch('/withdrawals/:withdrawalId/reject', adminController.rejectWithdrawal);

router.get('/transactions', adminController.getTransactions);
router.get('/logs', adminController.getAdminLogs);
router.get('/fraud-flags', adminController.getFraudFlags);
router.patch('/fraud-flags/:flagId/status', adminController.updateFraudFlagStatus);
router.get('/settings', adminController.getSettings);
router.patch('/settings', adminController.updateSettings);

// Email notification logs & retries
router.get('/email-notifications', adminController.getEmailNotifications);
router.get('/email-notifications/:notificationId', adminController.getEmailNotificationDetail);
router.post('/email-notifications/:notificationId/retry', adminController.retryEmailNotification);

// Customer support ticket management
router.get('/support-tickets', adminController.getSupportTickets);
router.patch('/support-tickets/:ticketId', adminController.updateSupportTicket);

module.exports = router;
