const fs = require('fs');
const path = require('path');
const db = require('../db');
const logger = require('./logger');

const ORDERED_MIGRATIONS = [
  '002_crypto_usdt_trc20.sql',
  '003_usdt_financial_settings.sql',
  '004_payment_verification_and_withdrawals.sql',
  '005_account_security_email_support.sql',
];

const ADVISORY_LOCK_ID = 74829104;

/**
 * Idempotently applies pending SQL migrations (002 -> 003 -> 004) on server startup.
 * Uses a PostgreSQL advisory lock so concurrent instances cannot collide.
 */
async function ensureMigrationsApplied() {
  let client;
  let lockAcquired = false;
  try {
    client = await db.getClient();
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    lockAcquired = true;

    for (const file of ORDERED_MIGRATIONS) {
      const sqlPath = path.join(__dirname, '../config/migrations', file);
      const sql = fs.readFileSync(sqlPath, 'utf8');
      await client.query(sql);
      logger.info(`[MIGRATIONS] Verified/applied ${file}`);
    }
    return { status: 'ok', migrations: ORDERED_MIGRATIONS };
  } catch (err) {
    logger.error(`[MIGRATIONS] Auto-migration failed: ${err.message}`);
    return { status: 'error', error: err.message };
  } finally {
    if (client) {
      if (lockAcquired) {
        await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]).catch(() => {});
      }
      client.release();
    }
  }
}

module.exports = {
  ensureMigrationsApplied,
  ORDERED_MIGRATIONS,
};
