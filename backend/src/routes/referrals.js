const express = require('express');
const router = express.Router();
const referralController = require('../controllers/referralController');
const { protect, requireActivated } = require('../middleware/auth');

router.get('/my-referrals', protect, requireActivated, referralController.getMyReferrals);
router.get('/link', protect, requireActivated, referralController.getReferralLink);
router.get('/referred-by', protect, referralController.getReferredBy);

module.exports = router;
