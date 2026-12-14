const jwt = require('jsonwebtoken');
const { userRepository } = require('../repositories');

function resolveAccountStatus(userRow) {
  if (userRow.is_banned) return 'banned';
  if (userRow.account_status) return userRow.account_status;
  if (userRow.role === 'admin' || userRow.is_paid) return 'active';
  return 'pending_payment';
}

function buildAuthenticatedUser(userRow) {
  const accountStatus = resolveAccountStatus(userRow);
  const isActivated = userRow.role === 'admin' || (accountStatus === 'active' && !!userRow.is_paid);
  const exposedReferralCode = isActivated ? userRow.referral_code || null : null;

  const { password_hash, ...sanitizedUser } = userRow;

  return {
    ...sanitizedUser,
    _id: userRow.id,
    id: userRow.id,
    fullName: userRow.full_name,
    email: userRow.email,
    phone: userRow.phone,
    emailVerified: !!userRow.email_verified,
    emailVerifiedAt: userRow.email_verified_at || null,
    referralCode: exposedReferralCode,
    referredBy: userRow.referred_by_id,
    role: userRow.role,
    isActive: userRow.is_active,
    isBanned: userRow.is_banned,
    banReason: userRow.ban_reason,
    isPaid: !!userRow.is_paid,
    accountStatus,
    activatedAt: userRow.activated_at || null,
    walletBalance: parseFloat(userRow.wallet_balance),
    totalEarned: parseFloat(userRow.total_earned),
    totalWithdrawn: parseFloat(userRow.total_withdrawn),
    qualifiedReferralsCount: parseInt(userRow.qualified_referrals_count, 10),
    createdAt: userRow.created_at,
    payoutAddress: userRow.payout_address || null,
    payoutAddressNetwork: userRow.payout_address_network || null,
  };
}

function isTokenIssuedBeforePasswordChange(decoded, userRow) {
  if (!userRow.password_changed_at || !decoded?.iat) return false;
  const changedAtMs = new Date(userRow.password_changed_at).getTime();
  if (Number.isNaN(changedAtMs)) return false;
  return decoded.iat < Math.floor(changedAtMs / 1000);
}

exports.protect = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({ success: false, message: 'Not authenticated. Please log in.' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const userRow = await userRepository.findById(decoded.id);

    if (!userRow) {
      return res.status(401).json({ success: false, message: 'User no longer exists.' });
    }

    if (isTokenIssuedBeforePasswordChange(decoded, userRow)) {
      return res.status(401).json({ success: false, message: 'Session expired after password change. Please log in again.' });
    }

    if (userRow.is_banned) {
      return res.status(403).json({ success: false, message: 'Your account has been banned.' });
    }

    req.user = buildAuthenticatedUser(userRow);
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token.' });
  }
};

exports.optionalProtect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      req.user = null;
      return next();
    }
    const token = authHeader.split(' ')[1];
    if (!token) {
      req.user = null;
      return next();
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const userRow = await userRepository.findById(decoded.id);
    if (!userRow || userRow.is_banned || isTokenIssuedBeforePasswordChange(decoded, userRow)) {
      req.user = null;
      return next();
    }
    req.user = buildAuthenticatedUser(userRow);
    return next();
  } catch (_) {
    req.user = null;
    return next();
  }
};

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to perform this action.' });
    }
    next();
  };
};

exports.requireActivated = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Not authenticated. Please log in.' });
  }
  if (req.user.role === 'admin') {
    return next();
  }
  if (req.user.accountStatus === 'active' && req.user.isPaid) {
    return next();
  }
  return res.status(403).json({
    success: false,
    code: 'ACCOUNT_NOT_ACTIVATED',
    accountStatus: req.user.accountStatus || 'pending_payment',
    message: 'Your account is pending registration payment verification. Complete payment verification to unlock this feature.',
  });
};
