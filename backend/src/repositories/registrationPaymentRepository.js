const db = require('../db');

const registrationPaymentRepository = {
  async create(data, dbClient = db) {
    const {
      id = null,
      userId,
      transactionId = null,
      amount,
      currency = 'USDT',
      network = 'BEP20',
      chainId = 56,
      tokenDecimals = 18,
      depositAddress,
      tokenContract,
      txHash,
      evidenceStorageProvider = 'supabase',
      evidencePath,
      evidenceMimeType,
      evidenceSizeBytes,
      evidenceSha256 = null,
      status = 'pending_review',
      verificationMethod = 'manual',
      verificationChecklist = null,
      onchainVerificationData = null,
      reviewedById = null,
      reviewedAt = null,
      idempotencyKey = null,
      ipAddress = null,
      deviceFingerprint = null,
    } = data;

    if (String(network || 'BEP20').trim().toUpperCase() !== 'BEP20') {
      throw Object.assign(new Error('NETWORK_RETIRED'), {
        code: 'NETWORK_RETIRED',
        status: 400,
        userMessage: 'TRON (TRC20) is retired. New registration payments must use BNB Smart Chain (BEP20).',
      });
    }

    const sql = id
      ? `INSERT INTO registration_payments (
          id, user_id, transaction_id, amount, currency, network, chain_id, token_decimals, deposit_address, token_contract,
          tx_hash, evidence_storage_provider, evidence_path, evidence_mime_type, evidence_size_bytes,
          evidence_sha256, status, verification_method, verification_checklist, onchain_verification_data,
          reviewed_by_id, reviewed_at, idempotency_key, ip_address, device_fingerprint
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
        RETURNING *`
      : `INSERT INTO registration_payments (
          user_id, transaction_id, amount, currency, network, chain_id, token_decimals, deposit_address, token_contract,
          tx_hash, evidence_storage_provider, evidence_path, evidence_mime_type, evidence_size_bytes,
          evidence_sha256, status, verification_method, verification_checklist, onchain_verification_data,
          reviewed_by_id, reviewed_at, idempotency_key, ip_address, device_fingerprint
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
        RETURNING *`;

    const params = [
      ...(id ? [id] : []),
      userId,
      transactionId,
      amount,
      currency,
      network,
      chainId,
      tokenDecimals,
      depositAddress,
      tokenContract,
      txHash.toLowerCase().trim(),
      evidenceStorageProvider,
      evidencePath,
      evidenceMimeType,
      evidenceSizeBytes,
      evidenceSha256,
      status,
      verificationMethod,
      verificationChecklist ? JSON.stringify(verificationChecklist) : null,
      onchainVerificationData ? JSON.stringify(onchainVerificationData) : null,
      reviewedById,
      reviewedAt,
      idempotencyKey,
      ipAddress,
      deviceFingerprint,
    ];

    const res = await dbClient.query(sql, params);
    return res.rows[0];
  },

  async findById(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM registration_payments WHERE id = $1', [id]);
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM registration_payments WHERE id = $1 FOR UPDATE', [id]);
    return res.rows[0] || null;
  },

  async findByTxHash(txHash, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM registration_payments WHERE LOWER(tx_hash) = LOWER($1) LIMIT 1',
      [String(txHash || '').trim()]
    );
    return res.rows[0] || null;
  },

  async findByIdempotencyKey(userId, key, dbClient = db) {
    if (!key) return null;
    const res = await dbClient.query(
      'SELECT * FROM registration_payments WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1',
      [userId, key]
    );
    return res.rows[0] || null;
  },

  async findByUser(userId, limit = 20, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM registration_payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
      [userId, limit]
    );
    return res.rows;
  },

  async findLatestByUser(userId, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM registration_payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [userId]
    );
    return res.rows[0] || null;
  },

  async findPendingByUser(userId, dbClient = db) {
    const res = await dbClient.query(
      "SELECT * FROM registration_payments WHERE user_id = $1 AND status = 'pending_review' LIMIT 1",
      [userId]
    );
    return res.rows[0] || null;
  },

  async updateReview(id, fields, dbClient = db) {
    const {
      status,
      reviewedById,
      verificationChecklist = null,
      onchainVerificationData = null,
      adminNote = null,
      rejectionReason = null,
      verificationMethod = null,
    } = fields;

    const res = await dbClient.query(
      `UPDATE registration_payments
       SET status = $2,
           reviewed_by_id = $3,
           reviewed_at = NOW(),
           verification_checklist = COALESCE($4, verification_checklist),
           onchain_verification_data = COALESCE($5, onchain_verification_data),
           admin_note = COALESCE($6, admin_note),
           rejection_reason = COALESCE($7, rejection_reason),
           verification_method = COALESCE($8, verification_method),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        status,
        reviewedById,
        verificationChecklist ? JSON.stringify(verificationChecklist) : null,
        onchainVerificationData ? JSON.stringify(onchainVerificationData) : null,
        adminNote,
        rejectionReason,
        verificationMethod,
      ]
    );
    return res.rows[0] || null;
  },

  async saveOnChainVerification(id, data, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE registration_payments
       SET onchain_verification_data = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, JSON.stringify(data)]
    );
    return res.rows[0] || null;
  },

  async listForAdmin({ status = 'pending_review', search = '', page = 1, limit = 20 }, dbClient = db) {
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    const where = [];
    const params = [];
    let idx = 1;

    if (status && status !== 'all') {
      where.push(`rp.status = $${idx++}`);
      params.push(status);
    }

    if (search && search.trim()) {
      where.push(
        `(u.full_name ILIKE $${idx} OR u.email ILIKE $${idx} OR u.phone ILIKE $${idx} OR rp.tx_hash ILIKE $${idx})`
      );
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countRes = await dbClient.query(
      `SELECT COUNT(*) FROM registration_payments rp JOIN users u ON rp.user_id = u.id ${whereSql}`,
      params
    );
    const total = parseInt(countRes.rows[0].count, 10);

    const rowsRes = await dbClient.query(
      `SELECT rp.*,
              u.full_name, u.email, u.phone, u.account_status, u.is_paid, u.referral_code, u.created_at AS user_created_at,
              rev.full_name AS reviewer_name, rev.email AS reviewer_email
       FROM registration_payments rp
       JOIN users u ON rp.user_id = u.id
       LEFT JOIN users rev ON rp.reviewed_by_id = rev.id
       ${whereSql}
       ORDER BY rp.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limitNum, offset]
    );

    return {
      rows: rowsRes.rows,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
    };
  },

  async getStatusCounts(dbClient = db) {
    const res = await dbClient.query(
      `SELECT status, COUNT(*)::int AS count FROM registration_payments GROUP BY status`
    );
    const counts = {
      pending_review: 0,
      resubmission_requested: 0,
      approved: 0,
      rejected: 0,
    };
    for (const r of res.rows) {
      counts[r.status] = r.count;
    }
    return counts;
  },
};

module.exports = registrationPaymentRepository;
