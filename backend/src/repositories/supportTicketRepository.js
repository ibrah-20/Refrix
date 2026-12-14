const db = require('../db');

/**
 * Repository for `support_tickets` PostgreSQL table.
 */
const supportTicketRepository = {
  async create(
    {
      ticketNumber,
      userId = null,
      name,
      email,
      category,
      subject,
      message,
      transactionReference = null,
      submittedIp = null,
    },
    dbClient = db
  ) {
    const sql = `
      INSERT INTO support_tickets (
        ticket_number, user_id, name, email, category, subject, message,
        transaction_reference, status, submitted_ip
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9)
      RETURNING *
    `;
    const params = [
      ticketNumber,
      userId,
      String(name).trim().slice(0, 120),
      String(email).toLowerCase().trim().slice(0, 255),
      category,
      String(subject).trim().slice(0, 200),
      String(message).trim().slice(0, 5000),
      transactionReference ? String(transactionReference).trim().slice(0, 128) : null,
      submittedIp ? String(submittedIp).slice(0, 45) : null,
    ];
    const res = await dbClient.query(sql, params);
    return res.rows[0];
  },

  async findById(id, dbClient = db) {
    const res = await dbClient.query(
      `SELECT st.*, u.full_name AS user_full_name, u.email AS user_account_email,
              a.full_name AS assigned_admin_name
       FROM support_tickets st
       LEFT JOIN users u ON st.user_id = u.id
       LEFT JOIN users a ON st.assigned_admin_id = a.id
       WHERE st.id = $1`,
      [id]
    );
    return res.rows[0] || null;
  },

  async findByTicketNumber(ticketNumber, dbClient = db) {
    const res = await dbClient.query(
      'SELECT * FROM support_tickets WHERE ticket_number = $1 LIMIT 1',
      [String(ticketNumber || '').trim()]
    );
    return res.rows[0] || null;
  },

  async findByUser(userId, limit = 50, dbClient = db) {
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);
    const res = await dbClient.query(
      `SELECT id, ticket_number, user_id, name, email, category, subject, message,
              transaction_reference, status, resolved_at, created_at, updated_at
       FROM support_tickets
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, safeLimit]
    );
    return res.rows;
  },

  async listForAdmin({ status = 'all', category = 'all', search = '', page = 1, limit = 20 }, dbClient = db) {
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    const where = [];
    const params = [];
    let idx = 1;

    if (status && status !== 'all') {
      where.push(`st.status = $${idx++}`);
      params.push(status);
    }
    if (category && category !== 'all') {
      where.push(`st.category = $${idx++}`);
      params.push(category);
    }
    if (search && search.trim()) {
      where.push(
        `(st.ticket_number ILIKE $${idx} OR st.name ILIKE $${idx} OR st.email ILIKE $${idx} OR st.subject ILIKE $${idx} OR COALESCE(st.transaction_reference, '') ILIKE $${idx})`
      );
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      dbClient.query(`SELECT COUNT(*) FROM support_tickets st ${whereSql}`, params),
      dbClient.query(
        `SELECT st.*, u.full_name AS user_full_name, u.email AS user_account_email,
                a.full_name AS assigned_admin_name
         FROM support_tickets st
         LEFT JOIN users u ON st.user_id = u.id
         LEFT JOIN users a ON st.assigned_admin_id = a.id
         ${whereSql}
         ORDER BY st.created_at DESC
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
      'SELECT status, COUNT(*)::int AS count FROM support_tickets GROUP BY status'
    );
    const counts = { total: 0, open: 0, in_progress: 0, resolved: 0, closed: 0 };
    for (const r of res.rows) {
      if (Object.prototype.hasOwnProperty.call(counts, r.status)) {
        counts[r.status] = r.count;
      }
      counts.total += r.count;
    }
    return counts;
  },

  async updateStatusAndNotes(id, { status, adminNotes = undefined, assignedAdminId = null }, dbClient = db) {
    const sets = ['status = $2', 'assigned_admin_id = COALESCE($3, assigned_admin_id)', 'updated_at = NOW()'];
    const params = [id, status, assignedAdminId];
    let idx = 4;

    if (adminNotes !== undefined) {
      sets.push(`admin_notes = $${idx++}`);
      params.push(adminNotes);
    }

    if (status === 'resolved' || status === 'closed') {
      sets.push('resolved_at = COALESCE(resolved_at, NOW())');
    } else {
      sets.push('resolved_at = NULL');
    }

    const res = await dbClient.query(
      `UPDATE support_tickets
       SET ${sets.join(', ')}
       WHERE id = $1
       RETURNING *`,
      params
    );
    return res.rows[0] || null;
  },
};

module.exports = supportTicketRepository;
