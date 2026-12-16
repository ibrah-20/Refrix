const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const paymentController = require('../controllers/paymentController');
const { protect } = require('../middleware/auth');
const { uploadEvidenceMiddleware } = require('../middleware/uploadEvidence');

const limiter = (windowMs, max, message) =>
  rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { success: false, message } });

const initiateLimiter = limiter(15 * 60 * 1000, 10, 'Too many payment attempts. Try again later.');
const statusLimiter = limiter(15 * 60 * 1000, 300, 'Too many status checks. Slow down.');
const submitLimiter = limiter(15 * 60 * 1000, 15, 'Too many payment submissions. Try again later.');

// Registration payment flow (BNB Smart Chain BEP20 USDT + evidence upload + RPC/admin verification)
router.get('/registration-info', protect, paymentController.getRegistrationPaymentInfo);
router.post('/registration/submit', protect, submitLimiter, uploadEvidenceMiddleware, paymentController.submitRegistrationPayment);
router.get('/registration/:paymentId/evidence', protect, paymentController.getRegistrationPaymentEvidence);

// NOTE: POST /crypto/webhook is mounted in server.js BEFORE express.json() so it receives the raw body.
router.post('/crypto/initiate', protect, initiateLimiter, paymentController.initiateCryptoPayment);
router.get('/crypto/status/:reference', protect, statusLimiter, paymentController.getCryptoPaymentStatus);
router.get('/my-transactions', protect, paymentController.getMyTransactions);

module.exports = router;
