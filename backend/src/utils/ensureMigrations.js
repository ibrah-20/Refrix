const fs = require('fs');
const path = require('path');
const db = require('../db');
const logger = require('./logger');

const ORDERED_MIGRATIONS = [
  '002_crypto_usdt_trc20.sql',
  '003_usdt_financial_settings.sql',
  '004_payment_verification_and_withdrawals.sql',
  '005_account_security_email_support.sql',
  '006_migrate_trc20_to_bep20.sql',
];

const ADVISORY_LOCK_ID = 74829104;

async function ensureSchemaMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
  `);
}

function formatMigrationError(file, err) {
  const parts = [`file=${file || 'unknown'}`];
  if (err.code) parts.push(`code=${err.code}`);
  if (err.table) parts.push(`table=${err.table}`);
  if (err.constraint) parts.push(`constraint=${err.constraint}`);
  if (err.detail) parts.push(`detail=${err.detail}`);
  parts.push(`message=${err.message}`);
  return parts.join(' | ');
}

/**
 * Idempotently applies pending SQL migrations (002 -> 003 -> 004 -> 005) on server startup.
 * Tracks applied filenames in `schema_migrations` and uses a PostgreSQL advisory lock so
 * concurrent instances cannot collide and previously applied migrations are skipped cleanly.
 */
async function ensureMigrationsApplied() {
  let client;
  let lockAcquired = false;
  let currentFile = null;
  let inTransaction = false;

  try {
    client = await db.getClient();
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    lockAcquired = true;

    await ensureSchemaMigrationsTable(client);
    const appliedRes = await client.query('SELECT filename FROM schema_migrations');
    const appliedSet = new Set((appliedRes.rows || []).map((r) => r.filename));

    const appliedNow = [];
    const skipped = [];

    for (const file of ORDERED_MIGRATIONS) {
      if (appliedSet.has(file)) {
        skipped.push(file);
        logger.info(`[MIGRATIONS] Already applied ${file}; skipping.`);
        continue;
      }

      currentFile = file;
      const sqlPath = path.join(__dirname, '../config/migrations', file);
      const sql = fs.readFileSync(sqlPath, 'utf8');

      await client.query('BEGIN');
      inTransaction = true;
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
        [file]
      );
      await client.query('COMMIT');
      inTransaction = false;

      appliedNow.push(file);
      logger.info(`[MIGRATIONS] Verified/applied ${file}`);
    }

    return {
      status: 'ok',
      migrations: ORDERED_MIGRATIONS,
      applied: appliedNow,
      skipped,
    };
  } catch (err) {
    if (inTransaction && client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    logger.error(`[MIGRATIONS] Auto-migration failed (${formatMigrationError(currentFile, err)})`);
    return {
      status: 'error',
      failedMigration: currentFile,
      code: err.code || null,
      constraint: err.constraint || null,
      table: err.table || null,
      error: err.message,
    };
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
  ensureSchemaMigrationsTable,
  ORDERED_MIGRATIONS,
};
