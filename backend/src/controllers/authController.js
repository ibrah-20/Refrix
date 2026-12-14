const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { validationResult } = require('express-validator');
const { userRepository, referralRepository, systemSettingsRepository } = require('../repositories');
const db = require('../db');
const logger = require('../utils/logger');
const { validateTronAddress } = require('../utils/tronAddress');
const {
  DEFAULT_USDT_TRC20_CONTRACT,
  DEFAULT_PLATFORM_DEPOSIT_ADDRESS,
} = require('../services/tronVerification');

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });

const normalizePhone = (phone) => {
  let p = phone.replace(/\s+/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0')) p = '254' + p.slice(1);
  return p;
};

function formatUserResponse(userRow) {
  const accountStatus = userRow.is_banned
    ? 'banned'
    : userRow.account_status || (userRow.role === 'admin' || userRow.is_paid ? 'active' : 'pending_payment');
  const isActivated = userRow.role === 'admin' || (accountStatus === 'active' && !!userRow.is_paid);

  return {
    id: userRow.id,
    fullName: userRow.full_name,
    email: userRow.email,
    phone: userRow.phone,
    referralCode: isActivated ? userRow.referral_code || null : null,
    isPaid: !!userRow.is_paid,
    accountStatus,
    activatedAt: userRow.activated_at || null,
    walletBalance: parseFloat(userRow.wallet_balance),
    totalEarned: parseFloat(userRow.total_earned),
    totalWithdrawn: parseFloat(userRow.total_withdrawn),
    qualifiedReferralsCount: parseInt(userRow.qualified_referrals_count, 10),
    role: userRow.role,
    payoutAddress: userRow.payout_address || null,
    createdAt: userRow.created_at,
  };
}

exports.register = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { fullName, email, phone, password, referralCode } = req.body;
    const ip = req.ip || req.headers['x-forwarded-for'];
    const deviceFingerprint = req.headers['x-device-fingerprint'] || 'unknown';

    const normalizedPhone = normalizePhone(phone);
    const normalizedEmail = email.toLowerCase().trim();

    // Check duplicate email or phone
    const existingEmail = await userRepository.findByEmail(normalizedEmail);
    if (existingEmail) {
      return res.status(400).json({ success: false, message: 'Email already registered.' });
    }

    const existingPhone = await userRepository.findByPhone(normalizedPhone);
    if (existingPhone) {
      return res.status(400).json({ success: false, message: 'Phone number already registered.' });
    }

    // Resolve referrer — only active/paid users or admins may refer others
    let referrer = null;
    if (referralCode && String(referralCode).trim()) {
      referrer = await userRepository.findByReferralCode(String(referralCode).trim());
      if (!referrer) {
        return res.status(400).json({ success: false, message: 'Invalid referral code.' });
      }
      const referrerActivated =
        referrer.role === 'admin' || (referrer.is_paid && referrer.account_status === 'active');
      if (!referrerActivated || referrer.is_banned) {
        return res.status(400).json({ success: false, message: 'Referrer account is not active.' });
      }
      // Self-referral check
      if (referrer.phone === normalizedPhone || referrer.email === normalizedEmail) {
        return res.status(400).json({ success: false, message: 'Self-referral is not allowed.' });
      }
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // Create user in pending_payment state with NO referral code until admin payment approval
    const user = await db.withTransaction(async (client) => {
      const newUser = await userRepository.create(
        {
          fullName: fullName.trim(),
          email: normalizedEmail,
          phone: normalizedPhone,
          passwordHash,
          referralCode: null,
          referredById: referrer ? referrer.id : null,
          isPaid: false,
          accountStatus: 'pending_payment',
          activatedAt: null,
          registrationIP: ip,
          deviceFingerprint,
        },
        client
      );

      if (referrer) {
        // Level 1 pending referral
        await referralRepository.create(referrer.id, newUser.id, 1, client);

        // Level 2 pending referral if referrer has a referrer
        if (referrer.referred_by_id) {
          const level2Referrer = await userRepository.findById(referrer.referred_by_id, client);
          if (level2Referrer && level2Referrer.id !== newUser.id) {
            await referralRepository.create(level2Referrer.id, newUser.id, 2, client);
          }
        }
      }

      return newUser;
    });

    const token = signToken(user.id);

    res.status(201).json({
      success: true,
      message: 'Registration successful. Please submit your USDT (TRC20) registration payment to activate your account.',
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    logger.error('Register error:', error);
    res.status(500).json({ success: false, message: error.message || 'Registration failed.' });
  }
};

exports.login = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { email, password } = req.body;
    const ip = req.ip || req.headers['x-forwarded-for'];

    const user = await userRepository.findByEmail(email);

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    if (user.is_banned) {
      return res.status(403).json({ success: false, message: `Account banned: ${user.ban_reason || 'Policy violation'}` });
    }

    await userRepository.updateLastLogin(user.id, ip);

    const token = signToken(user.id);

    res.json({
      success: true,
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    logger.error('Login error:', error);
    res.status(500).json({ success: false, message: 'Login failed.' });
  }
};

exports.getMe = async (req, res) => {
  const user = req.user;
  const isActivated = user.role === 'admin' || (user.accountStatus === 'active' && user.isPaid);
  res.json({
    success: true,
    user: {
      id: user.id || user._id,
      fullName: user.fullName || user.full_name,
      email: user.email,
      phone: user.phone,
      referralCode: isActivated ? user.referralCode || user.referral_code || null : null,
      isPaid: !!user.isPaid,
      accountStatus: user.accountStatus || (isActivated ? 'active' : 'pending_payment'),
      activatedAt: user.activatedAt || user.activated_at || null,
      walletBalance: user.walletBalance !== undefined ? user.walletBalance : parseFloat(user.wallet_balance),
      totalEarned: user.totalEarned !== undefined ? user.totalEarned : parseFloat(user.total_earned),
      totalWithdrawn: user.totalWithdrawn !== undefined ? user.totalWithdrawn : parseFloat(user.total_withdrawn),
      qualifiedReferralsCount: user.qualifiedReferralsCount !== undefined ? user.qualifiedReferralsCount : parseInt(user.qualified_referrals_count, 10),
      role: user.role,
      payoutAddress: user.payoutAddress || user.payout_address || null,
      createdAt: user.createdAt || user.created_at,
    },
  });
};

// POST /api/auth/payout-address - the user's own TRON address that withdrawals are sent TO.
// Must never equal the platform's payment-receiving (deposit) address or token contract.
exports.setPayoutAddress = async (req, res) => {
  try {
    const { DEMO_DEPOSIT_ADDRESS } = require('../services/usdtTrc20');
    const address = typeof req.body.address === 'string' ? req.body.address.trim() : '';
    const check = validateTronAddress(address);
    if (!check.valid) return res.status(400).json({ success: false, message: `Invalid TRON address: ${check.reason}` });

    const settings = await systemSettingsRepository.getSettings();
    const platformAddresses = [
      settings?.platform_deposit_address,
      settings?.usdt_token_contract,
      process.env.CRYPTO_DEPOSIT_ADDRESS,
      DEFAULT_PLATFORM_DEPOSIT_ADDRESS,
      DEMO_DEPOSIT_ADDRESS,
      process.env.USDT_TRON_CONTRACT_ADDRESS,
      DEFAULT_USDT_TRC20_CONTRACT,
    ].filter(Boolean);

    if (platformAddresses.includes(address)) {
      return res.status(400).json({ success: false, message: 'This is a platform or token contract address. Enter your own TRON (TRC20) wallet address.' });
    }

    const result = await db.withTransaction(async (client) => {
      const locked = await userRepository.findByIdForUpdate(req.user.id, client);
      const pending = await client.query(
        "SELECT 1 FROM withdrawals WHERE user_id = $1 AND status IN ('pending', 'approved', 'processing') LIMIT 1",
        [locked.id]
      );
      if (pending.rows.length) {
        return { error: 'You cannot change your payout address while a withdrawal request is active.' };
      }
      const owner = await userRepository.findByPayoutAddress(address, client);
      if (owner && owner.id !== locked.id) return { error: 'This address is already registered to another account.' };
      if (locked.payout_address === address) return { user: locked };
      const updated = await userRepository.setPayoutAddress(locked.id, address, 'TRC20', null, client);
      await client.query(
        'INSERT INTO payout_address_changes (user_id, old_address, new_address, ip_address) VALUES ($1, $2, $3, $4)',
        [locked.id, locked.payout_address, address, (req.ip || '').slice(0, 45)]
      );
      return { user: updated };
    });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    res.json({ success: true, payoutAddress: result.user.payout_address });
  } catch (error) {
    logger.error('Set payout address error:', error);
    res.status(500).json({ success: false, message: 'Failed to save payout address.' });
  }
};
