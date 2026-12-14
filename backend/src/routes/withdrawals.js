const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const router = express.Router();
const withdrawalController = require('../controllers/withdrawalController');
const { protect, requireActivated } = require('../middleware/auth');

const withdrawalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many withdrawal requests. Please try again later.' },
});

router.post(
  '/request',
  protect,
  requireActivated,
  withdrawalLimiter,
  [body('amount').isNumeric().withMessage('Amount must be a number')],
  withdrawalController.requestWithdrawal
);

router.get('/my-withdrawals', protect, withdrawalController.getMyWithdrawals);

module.exports = router;
