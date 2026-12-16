const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { validationResult } = require('express-validator');
const {
  userRepository,
  referralRepository,
  systemSettingsRepository,
  authTokenRepository,
  notificationRepository,
} = require('../repositories');
const db = require('../db');
const logger = require('../utils/logger');
const { validateBscAddress, isSameBscAddress } = require('../utils/bscAddress');
const emailService = require('../services/emailService');
const {
  BSC_NETWORK,
  DEFAULT_BSC_USDT_CONTRACT,
  DEFAULT_BSC_RECEIVING_ADDRESS,
} = require('../services/bscVerification');

const PASSWORD_RESET_TTL_MINUTES = 30;
const EMAIL_VERIFY_TTL_MINUTES = 24 * 60;

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function isValidHexToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token.trim());
}

function validateStrongPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number.';
  }
  return null;
}

async function issueAuthToken({ userId, purpose, ttlMinutes, requestedIp }) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
  await authTokenRepository.invalidateActiveForUser(userId, purpose);
  const record = await authTokenRepository.create({
    userId,
    purpose,
    tokenHash,
    expiresAt,
    requestedIp,
  });
  return { rawToken, record };
}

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
    emailVerified: !!userRow.email_verified,
    emailVerifiedAt: userRow.email_verified_at || null,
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

    // Dispatch account-created and email-verification notifications (best-effort; never blocks registration)
    try {
      await emailService.sendAccountCreatedEmail(user);
      const issued = await issueAuthToken({
        userId: user.id,
        purpose: 'email_verification',
        ttlMinutes: EMAIL_VERIFY_TTL_MINUTES,
        requestedIp: ip,
      });
      await emailService.sendEmailVerificationEmail(user, {
        tokenId: issued.record?.id,
        rawToken: issued.rawToken,
        expiresMinutes: EMAIL_VERIFY_TTL_MINUTES,
      });
    } catch (emailErr) {
      logger.warn(`[AUTH] Post-registration email dispatch skipped/failed for ${user.id}: ${emailErr.message}`);
    }

    res.status(201).json({
      success: true,
      message: 'Registration successful. Please confirm your email and submit your USDT (BEP20 — BNB Smart Chain) registration payment to activate your account.',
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
      emailVerified: user.emailVerified !== undefined ? !!user.emailVerified : !!user.email_verified,
      emailVerifiedAt: user.emailVerifiedAt || user.email_verified_at || null,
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

// POST /api/auth/payout-address - the user's own BNB Smart Chain (BEP20) address that withdrawals are sent TO.
// Must never equal the platform's payment-receiving (deposit) address or token contract.
exports.setPayoutAddress = async (req, res) => {
  try {
    if (
      req.body &&
      req.body.network !== undefined &&
      req.body.network !== null &&
      String(req.body.network).trim() !== '' &&
      String(req.body.network).trim().toUpperCase() !== 'BEP20'
    ) {
      return res.status(400).json({
        success: false,
        code: 'NETWORK_NOT_SUPPORTED',
        message: 'Only BNB Smart Chain (BEP20) payout addresses are supported. TRON (TRC20) has been retired.',
      });
    }
    const rawAddress = typeof req.body.address === 'string' ? req.body.address.trim() : '';
    const check = validateBscAddress(rawAddress);
    if (!check.valid) {
      return res.status(400).json({ success: false, message: `Invalid BNB Smart Chain (BEP20) address: ${check.reason}` });
    }
    const address = check.normalized;

    const settings = await systemSettingsRepository.getSettings();
    const platformAddresses = [
      settings?.bsc_deposit_address,
      settings?.platform_deposit_address,
      settings?.bsc_usdt_contract,
      settings?.usdt_token_contract,
      process.env.BSC_USDT_RECEIVING_ADDRESS,
      DEFAULT_BSC_RECEIVING_ADDRESS,
      process.env.BSC_USDT_CONTRACT_ADDRESS,
      DEFAULT_BSC_USDT_CONTRACT,
    ].filter(Boolean);

    if (platformAddresses.some((reserved) => isSameBscAddress(reserved, address))) {
      return res.status(400).json({
        success: false,
        message: 'This is a platform or token contract address. Enter your own BNB Smart Chain (BEP20) wallet address.',
      });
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
      if (locked.payout_address && isSameBscAddress(locked.payout_address, address) && locked.payout_address_network === BSC_NETWORK) {
        return { user: locked };
      }
      const updated = await userRepository.setPayoutAddress(locked.id, address, BSC_NETWORK, null, client);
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

// POST /api/auth/forgot-password — neutral response to prevent email enumeration
exports.forgotPassword = async (req, res) => {
  const neutralMessage =
    'If an account with that email address exists, we have sent instructions to reset your password.';
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    const email = String(req.body.email || '').toLowerCase().trim();
    const user = await userRepository.findByEmail(email);

    if (user && !user.is_banned) {
      const ip = req.ip || req.headers['x-forwarded-for'] || null;
      // Dispatch asynchronously so response latency does not reveal whether the email exists.
      setImmediate(async () => {
        try {
          const issued = await issueAuthToken({
            userId: user.id,
            purpose: 'password_reset',
            ttlMinutes: PASSWORD_RESET_TTL_MINUTES,
            requestedIp: ip,
          });
          await emailService.sendPasswordResetEmail(user, {
            tokenId: issued.record?.id,
            rawToken: issued.rawToken,
            expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
          });
        } catch (err) {
          logger.error(`[AUTH] Failed password reset dispatch for ${email}: ${err.message}`);
        }
      });
    }

    return res.json({ success: true, message: neutralMessage });
  } catch (error) {
    logger.error('Forgot password error:', error);
    return res.json({ success: true, message: neutralMessage });
  }
};

// GET /api/auth/reset-password/validate?token=...
exports.validateResetToken = async (req, res) => {
  try {
    const rawToken = String(req.query.token || '').trim();
    if (!isValidHexToken(rawToken)) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: 'TOKEN_INVALID',
        message: 'This password reset link is invalid.',
      });
    }

    const tokenRow = await authTokenRepository.findByTokenHash(hashToken(rawToken), 'password_reset');
    if (!tokenRow) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: 'TOKEN_INVALID',
        message: 'This password reset link is invalid or does not exist.',
      });
    }
    if (tokenRow.used_at) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: 'TOKEN_USED',
        message: 'This password reset link has already been used. Please request a new one.',
      });
    }
    if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: 'TOKEN_EXPIRED',
        message: 'This password reset link has expired. Please request a new one.',
      });
    }

    return res.json({ success: true, valid: true });
  } catch (error) {
    logger.error('Validate reset token error:', error);
    return res.status(500).json({ success: false, valid: false, message: 'Could not validate reset link.' });
  }
};

// POST /api/auth/reset-password
exports.resetPassword = async (req, res) => {
  try {
    const { token, password, confirmPassword } = req.body || {};
    const cleanToken = String(token || '').trim();

    if (!isValidHexToken(cleanToken)) {
      return res.status(400).json({
        success: false,
        code: 'TOKEN_INVALID',
        message: 'Invalid password reset token.',
      });
    }

    if (typeof confirmPassword === 'string' && password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password confirmation does not match.',
      });
    }

    const strengthError = validateStrongPassword(password);
    if (strengthError) {
      return res.status(400).json({ success: false, message: strengthError });
    }

    const tokenHash = hashToken(cleanToken);
    const passwordHash = await bcrypt.hash(password, 12);

    const outcome = await db.withTransaction(async (client) => {
      const tokenRow = await authTokenRepository.findByTokenHashForUpdate(tokenHash, 'password_reset', client);
      if (!tokenRow) {
        return { error: 'This password reset link is invalid.', code: 'TOKEN_INVALID', status: 400 };
      }
      if (tokenRow.used_at) {
        return { error: 'This password reset link has already been used.', code: 'TOKEN_USED', status: 400 };
      }
      if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
        return { error: 'This password reset link has expired. Request a new link.', code: 'TOKEN_EXPIRED', status: 400 };
      }

      const userRow = await userRepository.findByIdForUpdate(tokenRow.user_id, client);
      if (!userRow) {
        return { error: 'Account not found.', code: 'USER_NOT_FOUND', status: 404 };
      }
      if (userRow.is_banned) {
        return { error: 'This account is banned.', code: 'ACCOUNT_BANNED', status: 403 };
      }

      const updatedUser = await userRepository.updatePassword(userRow.id, passwordHash, client);
      await authTokenRepository.markUsed(tokenRow.id, client);
      await authTokenRepository.invalidateActiveForUser(userRow.id, 'password_reset', client);

      await notificationRepository.create(
        {
          userId: userRow.id,
          type: 'password_changed',
          title: 'Password Changed',
          message: 'Your Refrix account password was changed successfully. If this was not you, contact support immediately.',
          metadata: { changedAt: new Date().toISOString() },
        },
        client
      );

      return { user: updatedUser || userRow, tokenId: tokenRow.id };
    });

    if (outcome.error) {
      return res.status(outcome.status || 400).json({
        success: false,
        code: outcome.code,
        message: outcome.error,
      });
    }

    await emailService.sendPasswordChangedEmail(outcome.user, { eventId: outcome.tokenId });

    return res.json({
      success: true,
      message: 'Your password has been reset successfully. You can now sign in with your new password.',
    });
  } catch (error) {
    logger.error('Reset password error:', error);
    return res.status(500).json({ success: false, message: 'Failed to reset password.' });
  }
};

// POST /api/auth/verify-email
exports.verifyEmail = async (req, res) => {
  try {
    const rawToken = String((req.body && req.body.token) || (req.query && req.query.token) || '').trim();
    if (!isValidHexToken(rawToken)) {
      return res.status(400).json({
        success: false,
        code: 'TOKEN_INVALID',
        message: 'Invalid email verification token.',
      });
    }

    const tokenHash = hashToken(rawToken);
    const outcome = await db.withTransaction(async (client) => {
      const tokenRow = await authTokenRepository.findByTokenHashForUpdate(tokenHash, 'email_verification', client);
      if (!tokenRow) {
        return { error: 'Verification link is invalid.', code: 'TOKEN_INVALID', status: 400 };
      }
      if (tokenRow.used_at) {
        const existingUser = await userRepository.findById(tokenRow.user_id, client);
        if (existingUser && existingUser.email_verified) {
          return { user: existingUser, alreadyVerified: true };
        }
        return { error: 'This verification link has already been used.', code: 'TOKEN_USED', status: 400 };
      }
      if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
        return { error: 'This verification link has expired. Request a new one from your dashboard.', code: 'TOKEN_EXPIRED', status: 400 };
      }

      const userRow = await userRepository.findByIdForUpdate(tokenRow.user_id, client);
      if (!userRow) {
        return { error: 'Account not found.', code: 'USER_NOT_FOUND', status: 404 };
      }

      const updatedUser = await userRepository.markEmailVerified(userRow.id, client);
      await authTokenRepository.markUsed(tokenRow.id, client);
      await authTokenRepository.invalidateActiveForUser(userRow.id, 'email_verification', client);

      await notificationRepository.create(
        {
          userId: userRow.id,
          type: 'email_verified',
          title: 'Email Address Confirmed',
          message: userRow.is_paid
            ? 'Your email address has been confirmed.'
            : 'Your email address has been confirmed. Complete registration payment verification to activate your account.',
          metadata: { verifiedAt: new Date().toISOString() },
        },
        client
      );

      return { user: updatedUser || userRow };
    });

    if (outcome.error) {
      return res.status(outcome.status || 400).json({
        success: false,
        code: outcome.code,
        message: outcome.error,
      });
    }

    const formatted = formatUserResponse(outcome.user);
    return res.json({
      success: true,
      alreadyVerified: !!outcome.alreadyVerified,
      message: outcome.alreadyVerified
        ? formatted.isPaid
          ? 'Your email address is already confirmed.'
          : 'Your email address is already confirmed. Your account remains pending registration payment verification until an administrator verifies your payment.'
        : formatted.isPaid
        ? 'Email address confirmed successfully.'
        : 'Email address confirmed! Your account remains pending registration payment verification until an administrator verifies your payment.',
      user: formatted,
    });
  } catch (error) {
    logger.error('Verify email error:', error);
    return res.status(500).json({ success: false, message: 'Failed to verify email address.' });
  }
};

// POST /api/auth/resend-verification
exports.resendVerification = async (req, res) => {
  try {
    const userRow = await userRepository.findById(req.user.id);
    if (!userRow) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    if (userRow.email_verified) {
      return res.json({
        success: true,
        alreadyVerified: true,
        message: 'Your email address is already verified.',
      });
    }

    const ip = req.ip || req.headers['x-forwarded-for'] || null;
    const issued = await issueAuthToken({
      userId: userRow.id,
      purpose: 'email_verification',
      ttlMinutes: EMAIL_VERIFY_TTL_MINUTES,
      requestedIp: ip,
    });

    const result = await emailService.sendEmailVerificationEmail(userRow, {
      tokenId: issued.record?.id,
      rawToken: issued.rawToken,
      expiresMinutes: EMAIL_VERIFY_TTL_MINUTES,
    });

    if (result?.status === 'failed') {
      return res.status(503).json({
        success: false,
        message: 'We could not deliver the verification email right now. Please try again shortly or contact refrixworld@gmail.com.',
      });
    }

    return res.json({
      success: true,
      message: 'Verification email sent. Please check your inbox and spam folder.',
    });
  } catch (error) {
    logger.error('Resend verification error:', error);
    return res.status(500).json({ success: false, message: 'Failed to send verification email.' });
  }
};
