const db = require('../db');

/**
 * Repository for `auth_tokens` PostgreSQL table (server-only hashed single-use security tokens).
 */
const authTokenRepository = {
  async create({ userId, purpose, tokenHash, expiresAt, requestedIp = null }, dbClient = db) {
    const res = await dbClient.query(
      `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at, requested_ip)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [userId, purpose, tokenHash, expiresAt, requestedIp ? String(requestedIp).slice(0, 45) : null]
    );
    return res.rows[0];
  },

  async invalidateActiveForUser(userId, purpose, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
      [userId, purpose]
    );
    return res.rowCount;
  },

  async findByTokenHash(tokenHash, purpose, dbClient = db) {
    const res = await dbClient.query(
      `SELECT * FROM auth_tokens
       WHERE token_hash = $1 AND purpose = $2
       LIMIT 1`,
      [tokenHash, purpose]
    );
    return res.rows[0] || null;
  },

  async findByTokenHashForUpdate(tokenHash, purpose, dbClient = db) {
    const res = await dbClient.query(
      `SELECT * FROM auth_tokens
       WHERE token_hash = $1 AND purpose = $2
       FOR UPDATE`,
      [tokenHash, purpose]
    );
    return res.rows[0] || null;
  },

  async markUsed(id, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE id = $1 AND used_at IS NULL
       RETURNING *`,
      [id]
    );
    return res.rows[0] || null;
  },
};

module.exports = authTokenRepository;
