const express = require('express');
const router = express.Router();
const walletController = require('../controllers/walletController');
const { protect } = require('../middleware/auth');

router.get('/config', walletController.getPublicConfig);
router.get('/summary', protect, walletController.getSummary);

module.exports = router;
