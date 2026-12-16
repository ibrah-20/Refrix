const db = require('../db');

/**
 * Repository for `withdrawals` PostgreSQL table
 */
const withdrawalRepository = {
  async create(withdrawalData, dbClient = db) {
    const {
      userId,
      amount,
      phoneNumber = null,
      rail = 'usdt_bep20',
      network,
      tokenContract = null,
      chainId,
      currency = 'USDT',
      payoutAddressSnapshot = null,
      networkFee = null,
      status = 'pending',
      adminNote = null,
      sourceReferralAmount = 0.00,
      sourceCompanyAmount = 0.00,
      idempotencyKey = null,
    } = withdrawalData;

    const effectiveRail = rail || 'usdt_bep20';
    let effectiveNetwork = null;
    let effectiveChainId = null;

    if (
      effectiveRail === 'usdt_trc20' ||
      (network !== undefined && network !== null && String(network).trim().toUpperCase() === 'TRC20')
    ) {
      throw Object.assign(new Error('NETWORK_RETIRED'), {
        code: 'NETWORK_RETIRED',
        status: 400,
        userMessage: 'TRON (TRC20) is retired. New withdrawals must use BNB Smart Chain (BEP20).',
      });
    }

    if (effectiveRail === 'mpesa') {
      effectiveNetwork = null;
      effectiveChainId = null;
    } else if (effectiveRail === 'usdt_bep20') {
      const resolvedNet = network ? String(network).trim().toUpperCase() : 'BEP20';
      if (resolvedNet !== 'BEP20') {
        throw Object.assign(new Error('NETWORK_RETIRED'), {
          code: 'NETWORK_RETIRED',
          status: 400,
          userMessage: 'Only BNB Smart Chain (BEP20) is supported for cryptocurrency withdrawals.',
        });
      }
      effectiveNetwork = 'BEP20';
      effectiveChainId = chainId !== undefined ? chainId : 56;
    } else {
      throw Object.assign(new Error('INVALID_RAIL'), {
        code: 'INVALID_RAIL',
        status: 400,
        userMessage: `Unsupported withdrawal rail: ${effectiveRail}`,
      });
    }

    const sql = `
      INSERT INTO withdrawals (user_id, amount, phone_number, status, admin_note, source_referral_amount, source_company_amount, rail, network, token_contract, chain_id, currency, payout_address_snapshot, network_fee, idempotency_key)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING *
    `;
    const res = await dbClient.query(sql, [
      userId,
      amount,
      phoneNumber,
      status,
      adminNote,
      sourceReferralAmount,
      sourceCompanyAmount,
      effectiveRail,
      effectiveNetwork,
      tokenContract,
      effectiveChainId,
      currency,
      payoutAddressSnapshot,
      networkFee,
      idempotencyKey,
    ]);
    return res.rows[0];
  },

  async findById(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM withdrawals WHERE id = $1', [id]);
    return res.rows[0] || null;
  },

  async findByIdempotencyKey(userId, key, dbClient = db) {
    if (!key) return null;
    const res = await dbClient.query(
      'SELECT * FROM withdrawals WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1',
      [userId, key]
    );
    return res.rows[0] || null;
  },

  async findActiveByUser(userId, dbClient = db) {
    const res = await dbClient.query(
      "SELECT * FROM withdrawals WHERE user_id = $1 AND status IN ('pending', 'approved', 'processing') ORDER BY created_at DESC LIMIT 1",
      [userId]
    );
    return res.rows[0] || null;
  },

  async findByTxHash(txHash, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM withdrawals WHERE LOWER(tx_hash) = LOWER($1) LIMIT 1',
      [String(txHash || '').trim()]
    );
    return res.rows[0] || null;
  },

  async findByUser(userId, limit = 50, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
      [userId, limit]
    );
    return res.rows;
  },

  async findByStatus(status, limit = 50, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM withdrawals WHERE status = $1 ORDER BY created_at ASC LIMIT $2',
      [status, limit]
    );
    return res.rows;
  },

  async updateStatus(id, status, processedById = null, adminNote = null, mpesaReceiptNumber = null, dbClient = db, txHash = null, rejectionReason = null, onchainVerificationData = null) {
    const sql = `
      UPDATE withdrawals
      SET status = $2,
          processed_by_id = COALESCE($3, processed_by_id),
          admin_note = COALESCE($4, admin_note),
          mpesa_receipt_number = COALESCE($5, mpesa_receipt_number),
          tx_hash = COALESCE($6, tx_hash),
          rejection_reason = COALESCE($7, rejection_reason),
          onchain_verification_data = COALESCE($8, onchain_verification_data),
          approved_at = CASE WHEN $2 = 'approved' THEN COALESCE(approved_at, NOW()) ELSE approved_at END,
          processing_at = CASE WHEN $2 = 'processing' THEN COALESCE(processing_at, NOW()) ELSE processing_at END,
          paid_at = CASE WHEN $2 IN ('paid', 'processed') THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
          rejected_at = CASE WHEN $2 = 'rejected' THEN COALESCE(rejected_at, NOW()) ELSE rejected_at END,
          processed_at = CASE WHEN $2 IN ('approved', 'processing', 'paid', 'processed', 'rejected') THEN NOW() ELSE processed_at END,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;
    const res = await dbClient.query(sql, [
      id,
      status,
      processedById,
      adminNote,
      mpesaReceiptNumber,
      txHash,
      rejectionReason,
      onchainVerificationData ? JSON.stringify(onchainVerificationData) : null,
    ]);
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM withdrawals WHERE id = $1 FOR UPDATE', [id]);
    return res.rows[0] || null;
  },

  async getDailyWithdrawalStats(userId, dbClient = db) {
    const sql = `
      SELECT COALESCE(SUM(amount), 0)::text AS daily_total, COUNT(*) AS daily_count
      FROM withdrawals
      WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '24 hours' AND status != 'rejected'
    `;
    const res = await dbClient.query(sql, [userId]);
    return {
      dailyTotal: parseFloat(res.rows[0].daily_total),
      dailyTotalExact: res.rows[0].daily_total,
      dailyCount: parseInt(res.rows[0].daily_count, 10),
    };
  }
};

module.exports = withdrawalRepository;


