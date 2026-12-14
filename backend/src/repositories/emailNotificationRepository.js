const db = require('../db');

/**
 * Repository for `email_notifications` outbox and audit table.
 */
const emailNotificationRepository = {
  async createOutbox(
    {
      userId = null,
      recipientEmail,
      notificationType,
      subject,
      referenceId = null,
      idempotencyKey,
      templateData = {},
      replyTo = null,
      canRetry = true,
      provider = 'resend',
    },
    dbClient = db
  ) {
    const sql = `
      INSERT INTO email_notifications (
        user_id, recipient_email, notification_type, subject, reference_id,
        idempotency_key, template_data, reply_to, can_retry, status, provider
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10)
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING *
    `;
    const params = [
      userId,
      String(recipientEmail || '').toLowerCase().trim(),
      notificationType,
      String(subject || '').slice(0, 255),
      referenceId ? String(referenceId).slice(0, 128) : null,
      String(idempotencyKey).slice(0, 255),
      JSON.stringify(templateData || {}),
      replyTo ? String(replyTo).trim() : null,
      Boolean(canRetry),
      provider,
    ];
    const res = await dbClient.query(sql, params);
    return res.rows[0] || null;
  },

  async findById(id, dbClient = db) {
    const res = await dbClient.query(
      `SELECT en.*, u.full_name AS user_full_name, u.email AS user_account_email
       FROM email_notifications en
       LEFT JOIN users u ON en.user_id = u.id
       WHERE en.id = $1`,
      [id]
    );
    return res.rows[0] || null;
  },

  async markSent(id, { providerMessageId = null, attempts }, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE email_notifications
       SET status = 'sent',
           provider_message_id = $2,
           error_message = NULL,
           attempts = COALESCE($3, attempts + 1),
           last_attempt_at = NOW(),
           sent_at = COALESCE(sent_at, NOW()),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, providerMessageId, typeof attempts === 'number' ? attempts : null]
    );
    return res.rows[0] || null;
  },

  async claimForRetry(id, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE email_notifications
       SET status = 'pending',
           attempts = attempts + 1,
           last_attempt_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND status = 'failed'
         AND can_retry = true
       RETURNING *`,
      [id]
    );
    return res.rows[0] || null;
  },

  async markFailed(id, { errorMessage, attempts }, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE email_notifications
       SET status = 'failed',
           error_message = $2,
           attempts = COALESCE($3, attempts + 1),
           last_attempt_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND status != 'sent'
       RETURNING *`,
      [id, errorMessage ? String(errorMessage).slice(0, 2000) : 'Email delivery failed', typeof attempts === 'number' ? attempts : null]
    );
    return res.rows[0] || null;
  },

  async findByUser(userId, limit = 50, dbClient = db) {
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);
    const res = await dbClient.query(
      `SELECT id, user_id, recipient_email, notification_type, subject, reference_id,
              status, provider, attempts, sent_at, created_at, updated_at
       FROM email_notifications
       WHERE user_id = $1
         AND notification_type != 'support_ticket_company'
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, safeLimit]
    );
    return res.rows;
  },

  async listForAdmin({ status = 'all', type = 'all', search = '', page = 1, limit = 20 }, dbClient = db) {
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    const where = [];
    const params = [];
    let idx = 1;

    if (status && status !== 'all') {
      where.push(`en.status = $${idx++}`);
      params.push(status);
    }
    if (type && type !== 'all') {
      where.push(`en.notification_type = $${idx++}`);
      params.push(type);
    }
    if (search && search.trim()) {
      where.push(
        `(en.recipient_email ILIKE $${idx} OR en.subject ILIKE $${idx} OR en.reference_id ILIKE $${idx} OR COALESCE(u.full_name, '') ILIKE $${idx})`
      );
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      dbClient.query(
        `SELECT COUNT(*) FROM email_notifications en LEFT JOIN users u ON en.user_id = u.id ${whereSql}`,
        params
      ),
      dbClient.query(
        `SELECT en.*, u.full_name AS user_full_name, u.email AS user_account_email
         FROM email_notifications en
         LEFT JOIN users u ON en.user_id = u.id
         ${whereSql}
         ORDER BY en.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limitNum, offset]
      ),
    ]);

    const total = parseInt(countRes.rows[0].count, 10);
    return {
      rows: rowsRes.rows,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
    };
  },

  async getStatusCounts(dbClient = db) {
    const res = await dbClient.query(
      'SELECT status, COUNT(*)::int AS count FROM email_notifications GROUP BY status'
    );
    const counts = { total: 0, sent: 0, failed: 0, pending: 0 };
    for (const r of res.rows) {
      if (Object.prototype.hasOwnProperty.call(counts, r.status)) {
        counts[r.status] = r.count;
      }
      counts.total += r.count;
    }
    return counts;
  },
};

module.exports = emailNotificationRepository;
