const { userRepository, referralRepository } = require('../repositories');
const { parseUsdt, formatUsdt } = require('../utils/money');
const { getKesRate, describe } = require('../services/exchangeRate');
const { getAppUrl } = require('../utils/appUrl');

// Get user's referrals
exports.getMyReferrals = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const [rawReferrals, fx] = await Promise.all([
      referralRepository.findByReferrer(userId),
      getKesRate(),
    ]);

    const referrals = await Promise.all(
      rawReferrals.map(async (r) => {
        const refereeUser = await userRepository.findById(r.referee_id);
        const commStr = formatUsdt(String(r.commission_amount));
        return {
          id: r.id,
          _id: r.id,
          referrer: r.referrer_id,
          referee: refereeUser
            ? {
                id: refereeUser.id,
                _id: refereeUser.id,
                fullName: refereeUser.full_name,
                email: refereeUser.email,
                phone: refereeUser.phone,
                isPaid: refereeUser.is_paid,
                createdAt: refereeUser.created_at,
              }
            : null,
          level: r.level,
          status: r.status,
          commissionAmount: commStr, // USDT (string)
          commission: describe(commStr, fx),
          commissionPaid: r.commission_paid,
          qualifiedAt: r.qualified_at,
          createdAt: r.created_at,
        };
      })
    );

    const totalCommissionEarned = formatUsdt(
      referrals
        .filter((r) => r.status === 'qualified')
        .reduce((sum, r) => sum + parseUsdt(r.commissionAmount), 0n)
    );

    const stats = {
      total: referrals.length,
      qualified: referrals.filter((r) => r.status === 'qualified').length,
      pending: referrals.filter((r) => r.status === 'pending').length,
      level1: referrals.filter((r) => r.level === 1).length,
      level2: referrals.filter((r) => r.level === 2).length,
      totalCommissionEarned,
      totalCommission: describe(totalCommissionEarned, fx),
    };

    res.json({
      success: true,
      referrals,
      stats,
      fx: fx ? { kesPerUsdt: fx.kesPerUsdt, source: fx.source, fetchedAt: fx.fetchedAt, stale: fx.stale, demo: fx.demo, approximate: true } : null,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch referrals.' });
  }
};

// Get referral link (activated users & admins only)
exports.getReferralLink = async (req, res) => {
  const baseUrl = getAppUrl();
  const isActivated =
    req.user.role === 'admin' || (req.user.accountStatus === 'active' && req.user.isPaid);
  const referralCode = isActivated ? req.user.referralCode || req.user.referral_code : null;
  if (!isActivated || !referralCode) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_NOT_ACTIVATED',
      message: 'Your referral link will be generated once your registration payment is verified and approved.',
    });
  }
  const link = `${baseUrl}/auth/register?ref=${referralCode}`;
  res.json({ success: true, referralCode, link });
};

// Get referred-by info
exports.getReferredBy = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const user = await userRepository.findById(userId);

    let referredBy = null;
    if (user && user.referred_by_id) {
      const refUser = await userRepository.findById(user.referred_by_id);
      if (refUser) {
        referredBy = {
          fullName: refUser.full_name,
          referralCode: refUser.referral_code,
        };
      }
    }

    res.json({ success: true, referredBy });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed.' });
  }
};

