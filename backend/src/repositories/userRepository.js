const db = require('../db');

/**
 * Repository for `users` PostgreSQL table
 */
const userRepository = {
  async findById(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows[0] || null;
  },

  async findByEmail(email, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM users WHERE email = $1', [email.toLowerCase().trim()]);
    return res.rows[0] || null;
  },

  async findByPhone(phone, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM users WHERE phone = $1', [phone.trim()]);
    return res.rows[0] || null;
  },

  async findByReferralCode(referralCode, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM users WHERE referral_code = $1', [referralCode.toUpperCase()]);
    return res.rows[0] || null;
  },

  async create(userData, dbClient = db) {
    const {
      fullName,
      email,
      phone,
      passwordHash,
      referralCode = null,
      referredById = null,
      role = 'user',
      isPaid = false,
      accountStatus = 'pending_payment',
      activatedAt = null,
      registrationIP = null,
      deviceFingerprint = null,
    } = userData;

    const sql = `
      INSERT INTO users (
        full_name, email, phone, password_hash, referral_code, referred_by_id,
        role, is_paid, account_status, activated_at, registration_ip, device_fingerprint
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `;

    const params = [
      fullName,
      email.toLowerCase().trim(),
      phone.trim(),
      passwordHash,
      referralCode,
      referredById,
      role,
      isPaid,
      accountStatus,
      activatedAt,
      registrationIP,
      deviceFingerprint,
    ];

    const res = await dbClient.query(sql, params);
    return res.rows[0];
  },

  async activateWithUniqueReferralCode(id, generateCodeFn, dbClient = db) {
    const existing = await this.findByIdForUpdate(id, dbClient);
    if (!existing) return null;

    if (existing.is_paid && existing.account_status === 'active' && existing.referral_code) {
      return existing;
    }

    if (existing.referral_code) {
      const res = await dbClient.query(
        `UPDATE users
         SET is_paid = true,
             account_status = 'active',
             activated_at = COALESCE(activated_at, NOW()),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id]
      );
      return res.rows[0] || null;
    }

    for (let attempt = 0; attempt < 10; attempt++) {
      const code = String(generateCodeFn()).toUpperCase();
      const spName = `sp_activate_ref_${attempt}`;
      try {
        await dbClient.query(`SAVEPOINT ${spName}`);
        const res = await dbClient.query(
          `UPDATE users
           SET is_paid = true,
               account_status = 'active',
               activated_at = COALESCE(activated_at, NOW()),
               referral_code = $2,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [id, code]
        );
        await dbClient.query(`RELEASE SAVEPOINT ${spName}`);
        return res.rows[0] || null;
      } catch (err) {
        await dbClient.query(`ROLLBACK TO SAVEPOINT ${spName}`).catch(() => {});
        if (err.code === '23505') {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Could not generate a unique referral code after multiple attempts.');
  },

  async updateWalletBalance(id, amountChange, totalEarnedDelta = 0, totalWithdrawnDelta = 0, dbClient = db) {
    const sql = `
      UPDATE users
      SET wallet_balance = wallet_balance + $2,
          total_earned = total_earned + $3,
          total_withdrawn = total_withdrawn + $4,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;
    const res = await dbClient.query(sql, [id, amountChange, totalEarnedDelta, totalWithdrawnDelta]);
    return res.rows[0] || null;
  },

  async incrementQualifiedReferrals(id, dbClient = db) {
    const sql = `
      UPDATE users
      SET qualified_referrals_count = qualified_referrals_count + 1,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;
    const res = await dbClient.query(sql, [id]);
    return res.rows[0] || null;
  },

  async updateBanStatus(id, isBanned, banReason = null, dbClient = db) {
    const sql = `
      UPDATE users
      SET is_banned = $2,
          ban_reason = $3,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;
    const res = await dbClient.query(sql, [id, isBanned, banReason]);
    return res.rows[0] || null;
  },

  async updateLastLogin(id, loginIP, dbClient = db) {
    const sql = `
      UPDATE users
      SET last_login_at = NOW(),
          last_login_ip = $2,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;
    const res = await dbClient.query(sql, [id, loginIP]);
    return res.rows[0] || null;
  },

  async findByPayoutAddress(address, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM users WHERE LOWER(payout_address) = LOWER($1)', [address]);
    return res.rows[0] || null;
  },

  async setPayoutAddress(id, address, network = 'BEP20', verifiedAt = null, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE users
       SET payout_address = $2, payout_address_network = $3,
           payout_address_verified_at = $4, payout_address_updated_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id, address, network, verifiedAt]
    );
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id]);
    return res.rows[0] || null;
  },

  async findAll(limit = 50, offset = 0, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM users ORDER BY created_at DESC LIMIT $1 OFFSET $2',
      [limit, offset]
    );
    return res.rows;
  },

  async updatePassword(id, passwordHash, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE users
       SET password_hash = $2,
           password_changed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, passwordHash]
    );
    return res.rows[0] || null;
  },

  async markEmailVerified(id, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE users
       SET email_verified = true,
           email_verified_at = COALESCE(email_verified_at, NOW()),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    );
    return res.rows[0] || null;
  }
};

module.exports = userRepository;

