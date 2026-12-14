const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const router = express.Router();
const supportController = require('../controllers/supportController');
const { protect, optionalProtect } = require('../middleware/auth');

const supportSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many support submissions from this address. Please try again in 15 minutes or email refrixworld@gmail.com.',
  },
});

router.post(
  '/tickets',
  supportSubmitLimiter,
  optionalProtect,
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('category').isIn(supportController.SUPPORT_CATEGORIES).withMessage('Valid category is required'),
    body('subject').trim().isLength({ min: 3, max: 200 }).withMessage('Subject must be between 3 and 200 characters'),
    body('message').trim().isLength({ min: 10, max: 5000 }).withMessage('Message must be between 10 and 5000 characters'),
  ],
  supportController.submitTicket
);

router.get('/my-tickets', protect, supportController.getMyTickets);
router.get('/my-tickets/:ticketId', protect, supportController.getMyTicketById);

module.exports = router;
