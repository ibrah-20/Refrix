const db = require('../db');

/**
 * Repository for `system_settings` PostgreSQL table
 */
const systemSettingsRepository = {
  async getSettings(dbClient = db) {
    const res = await dbClient.query("SELECT * FROM system_settings WHERE singleton_key = 'default'");
    if (res.rows[0]) {
      return res.rows[0];
    }
    // Fallback insertion if missing
    const insertRes = await dbClient.query(
      "INSERT INTO system_settings (singleton_key) VALUES ('default') ON CONFLICT (singleton_key) DO UPDATE SET updated_at = NOW() RETURNING *"
    );
    return insertRes.rows[0];
  },

  /** Persist the latest display-only KES/USDT rate (+ source & timestamp). */
  async updateFxRate({ kesPerUsdt, source, fetchedAt, provider = null, metadata = null }, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE system_settings
       SET fx_rate_kes_per_usdt = $1, fx_rate_source = $2, fx_rate_fetched_at = $3,
           fx_provider = $4, fx_rate_metadata = $5, updated_at = NOW()
       WHERE singleton_key = 'default' RETURNING *`,
      [kesPerUsdt, source, fetchedAt, provider, metadata ? JSON.stringify(metadata) : null]
    );
    return res.rows[0] || null;
  },

  /**
   * Update USDT & crypto/FX system settings.
   * Only columns present as keys in `updateData` are updated, so passing `null`
   * explicitly clears a nullable limit while omitting a key leaves it untouched.
   */
  async updateUsdtSettings(updateData, updatedById = null, dbClient = db) {
    const columnMap = {
      usdtEntryAmount: 'usdt_entry_amount',
      usdtLevel1Reward: 'usdt_level1_reward',
      usdtLevel2Reward: 'usdt_level2_reward',
      usdtMinWithdrawal: 'usdt_min_withdrawal',
      usdtWithdrawalFee: 'usdt_withdrawal_fee',
      usdtMinWithdrawalBalance: 'usdt_min_withdrawal_balance',
      usdtMaxDailyWithdrawal: 'usdt_max_daily_withdrawal',
      maxRewardLevel: 'max_reward_level',
      minQualifiedReferrals: 'min_qualified_referrals',
      maxWithdrawalsPerDay: 'max_withdrawals_per_day',
      withdrawalCooldownMinutes: 'withdrawal_cooldown_minutes',
      cryptoPaymentExpiryMinutes: 'crypto_payment_expiry_minutes',
      cryptoConfirmationRequirement: 'crypto_confirmation_requirement',
      fxCacheTtlSeconds: 'fx_cache_ttl_seconds',
      fxMaxStaleSeconds: 'fx_max_stale_seconds',
      platformDepositAddress: 'platform_deposit_address',
      usdtTokenContract: 'usdt_token_contract',
      paymentInstructions: 'payment_instructions',
      activeNetwork: 'active_network',
      bscDepositAddress: 'bsc_deposit_address',
      bscUsdtContract: 'bsc_usdt_contract',
      bscConfirmationRequirement: 'bsc_confirmation_requirement',
    };

    const sets = [];
    const params = [];
    let idx = 1;

    for (const [key, col] of Object.entries(columnMap)) {
      if (Object.prototype.hasOwnProperty.call(updateData, key)) {
        sets.push(`${col} = $${idx++}`);
        params.push(updateData[key]);
      }
    }

    if (sets.length === 0) {
      return this.getSettings(dbClient);
    }

    sets.push(`last_updated_by_id = $${idx++}`);
    params.push(updatedById);
    sets.push('updated_at = NOW()');

    const sql = `
      UPDATE system_settings
      SET ${sets.join(', ')}
      WHERE singleton_key = 'default'
      RETURNING *
    `;

    const res = await dbClient.query(sql, params);
    return res.rows[0] || null;
  },

  async updateSettings(updateData, updatedById = null, dbClient = db) {
    const {
      entryAmount,
      level1Reward,
      level2Reward,
      level3Reward,
      maxRewardLevel,
      minWithdrawal,
      maxDailyWithdrawal,
      maxWithdrawalsPerDay,
      withdrawalCooldownMinutes,
      minWithdrawalBalance,
      minQualifiedReferrals,
    } = updateData;

    const sql = `
      UPDATE system_settings
      SET entry_amount = COALESCE($1, entry_amount),
          level1_reward = COALESCE($2, level1_reward),
          level2_reward = COALESCE($3, level2_reward),
          level3_reward = COALESCE($4, level3_reward),
          max_reward_level = COALESCE($5, max_reward_level),
          min_withdrawal = COALESCE($6, min_withdrawal),
          max_daily_withdrawal = COALESCE($7, max_daily_withdrawal),
          max_withdrawals_per_day = COALESCE($8, max_withdrawals_per_day),
          withdrawal_cooldown_minutes = COALESCE($9, withdrawal_cooldown_minutes),
          min_withdrawal_balance = COALESCE($10, min_withdrawal_balance),
          min_qualified_referrals = COALESCE($11, min_qualified_referrals),
          last_updated_by_id = $12,
          updated_at = NOW()
      WHERE singleton_key = 'default'
      RETURNING *
    `;

    const params = [
      entryAmount,
      level1Reward,
      level2Reward,
      level3Reward,
      maxRewardLevel,
      minWithdrawal,
      maxDailyWithdrawal,
      maxWithdrawalsPerDay,
      withdrawalCooldownMinutes,
      minWithdrawalBalance,
      minQualifiedReferrals,
      updatedById,
    ];

    const res = await dbClient.query(sql, params);
    return res.rows[0];
  }
};

module.exports = systemSettingsRepository;
