const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const paymentController = require('../controllers/paymentController');
const { protect } = require('../middleware/auth');

const limiter = (windowMs, max, message) =>
  rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { success: false, message } });

const initiateLimiter = limiter(15 * 60 * 1000, 10, 'Too many payment attempts. Try again later.');
const statusLimiter = limiter(15 * 60 * 1000, 300, 'Too many status checks. Slow down.');

// NOTE: POST /crypto/webhook is mounted in server.js BEFORE express.json() so it receives the raw body.
router.post('/crypto/initiate', protect, initiateLimiter, paymentController.initiateCryptoPayment);
router.get('/crypto/status/:reference', protect, statusLimiter, paymentController.getCryptoPaymentStatus);
router.get('/my-transactions', protect, paymentController.getMyTransactions);

module.exports = router;
