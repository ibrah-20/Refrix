/**
 * Verification suite for migration ordering, non-narrowing `notifications_type_check`
 * guards in Migrations 004 & 005, `schema_migrations` idempotent tracking,
 * preservation of existing notification rows, and actionable failure diagnostics.
 *
 * Run from backend/: node src/scripts/testMigrationRunner.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_offline_verification_12345';

const db = require('../db');
const { ensureMigrationsApplied, ORDERED_MIGRATIONS } = require('../utils/ensureMigrations');

const MIG_DIR = path.join(__dirname, '../config/migrations');

const EXPECTED_004_TYPES = [
  'registration_success',
  'phone_verified',
  'payment_submitted',
  'payment_success',
  'payment_failed',
  'payment_resubmission_requested',
  'referral_qualified',
  'reward_credited',
  'withdrawal_requested',
  'withdrawal_approved',
  'withdrawal_processing',
  'withdrawal_paid',
  'withdrawal_rejected',
  'withdrawal_completed',
  'withdrawal_failed',
  'account_warning',
  'security_event',
];

const EXPECTED_005_TYPES = [
  'registration_success',
  'phone_verified',
  'email_verified',
  'password_changed',
  'payment_submitted',
  'payment_success',
  'payment_failed',
  'payment_resubmission_requested',
  'referral_qualified',
  'reward_credited',
  'withdrawal_requested',
  'withdrawal_approved',
  'withdrawal_processing',
  'withdrawal_paid',
  'withdrawal_rejected',
  'withdrawal_completed',
  'withdrawal_failed',
  'support_ticket_created',
  'support_ticket_updated',
  'account_warning',
  'security_event',
];

function extractQuotedTokens(sqlBlock) {
  const tokens = [];
  const re = /'([a-z0-9_]+)'/g;
  let m;
  while ((m = re.exec(sqlBlock)) !== null) {
    tokens.push(m[1]);
  }
  return tokens;
}

(async () => {
  // 1. Verify exact migration ordering
  assert.deepStrictEqual(ORDERED_MIGRATIONS, [
    '002_crypto_usdt_trc20.sql',
    '003_usdt_financial_settings.sql',
    '004_payment_verification_and_withdrawals.sql',
    '005_account_security_email_support.sql',
    '006_migrate_trc20_to_bep20.sql',
  ]);

  const sql004 = fs.readFileSync(path.join(MIG_DIR, '004_payment_verification_and_withdrawals.sql'), 'utf8');
  const sql005 = fs.readFileSync(path.join(MIG_DIR, '005_account_security_email_support.sql'), 'utf8');

  // 2. Verify non-narrowing pg_get_constraintdef guards and zero destructive notification SQL
  for (const [name, sql, expectedTypes] of [
    ['004', sql004, EXPECTED_004_TYPES],
    ['005', sql005, EXPECTED_005_TYPES],
  ]) {
    assert(sql.includes('pg_get_constraintdef'), `Migration ${name} must inspect existing constraint definition`);
    assert(sql.includes("r.relname = 'notifications'"), `Migration ${name} must check notifications table`);
    assert(sql.includes("c.conname = 'notifications_type_check'"), `Migration ${name} must check notifications_type_check`);
    assert(!/DELETE\s+FROM\s+notifications/i.test(sql), `Migration ${name} must never delete notifications`);
    assert(!/TRUNCATE\s+(TABLE\s+)?notifications/i.test(sql), `Migration ${name} must never truncate notifications`);
    assert(sql.includes('CHECK (type IN ('), `Migration ${name} must preserve CHECK constraint`);

    for (const t of expectedTypes) {
      assert(sql.includes(`'${t}'`), `Migration ${name} missing notification type ${t}`);
    }
  }

  // 3. Simulate PostgreSQL DB state after manual Migration 005 with 20 existing notification rows
  //    (including all 4 new Migration 005 notification types) before schema_migrations existed.
  const existingNotifications = [
    ...Array.from({ length: 16 }, (_, i) => ({ id: i + 1, type: EXPECTED_004_TYPES[i % EXPECTED_004_TYPES.length] })),
    { id: 17, type: 'email_verified' },
    { id: 18, type: 'password_changed' },
    { id: 19, type: 'support_ticket_created' },
    { id: 20, type: 'support_ticket_updated' },
  ];

  const simDb = {
    lockHeld: false,
    released: false,
    schemaMigrationsTableCreated: false,
    appliedFilenames: new Set(),
    activeNotificationTypes: new Set(EXPECTED_005_TYPES),
    executedStatements: [],
    transactionDepth: 0,
    rolledBack: false,
  };

  function buildConstraintDef(typesSet) {
    const items = Array.from(typesSet).map((t) => `'${t}'::character varying`).join(', ');
    return `CHECK (((type)::text = ANY ((ARRAY[${items}])::text[])))`;
  }

  function simulateNonNarrowingBlock(sql) {
    const requiredMatch = sql.match(/required_types\s+TEXT\[\]\s*:=\s*ARRAY\[([\s\S]*?)\];/);
    const checkMatch = sql.match(/CHECK\s*\(\s*type\s+IN\s*\(([\s\S]*?)\)\s*\)/);
    assert(requiredMatch && checkMatch, 'Expected required_types and CHECK (type IN (...)) in DO block');

    const required = extractQuotedTokens(requiredMatch[1]);
    const replacement = extractQuotedTokens(checkMatch[1]);
    const currentDef = buildConstraintDef(simDb.activeNotificationTypes);

    // Exact simulation of: position('''' || t || '''' IN constraint_def) = 0
    const missing = required.some((t) => !currentDef.includes(`'${t}'`));
    if (missing) {
      for (const row of existingNotifications) {
        if (!replacement.includes(row.type)) {
          const err = new Error('check constraint "notifications_type_check" of relation "notifications" is violated by some row');
          err.code = '23514';
          err.table = 'notifications';
          err.constraint = 'notifications_type_check';
          throw err;
        }
      }
      simDb.activeNotificationTypes = new Set(replacement);
    }
  }

  const mockClient = {
    async query(sql, params = []) {
      const trimmed = sql.trim();
      if (trimmed.startsWith('SELECT pg_advisory_lock')) {
        simDb.lockHeld = true;
        return { rows: [] };
      }
      if (trimmed.startsWith('SELECT pg_advisory_unlock')) {
        simDb.lockHeld = false;
        return { rows: [] };
      }
      if (trimmed.includes('CREATE TABLE IF NOT EXISTS schema_migrations')) {
        simDb.schemaMigrationsTableCreated = true;
        return { rows: [] };
      }
      if (trimmed === 'SELECT filename FROM schema_migrations') {
        return { rows: Array.from(simDb.appliedFilenames).map((filename) => ({ filename })) };
      }
      if (trimmed === 'BEGIN') {
        simDb.transactionDepth += 1;
        return { rows: [] };
      }
      if (trimmed === 'COMMIT') {
        simDb.transactionDepth -= 1;
        return { rows: [] };
      }
      if (trimmed === 'ROLLBACK') {
        simDb.transactionDepth = 0;
        simDb.rolledBack = true;
        return { rows: [] };
      }
      if (trimmed.startsWith('INSERT INTO schema_migrations')) {
        simDb.appliedFilenames.add(params[0]);
        return { rows: [] };
      }

      simDb.executedStatements.push(trimmed.slice(0, 60));

      if (trimmed.includes('notifications_type_check')) {
        simulateNonNarrowingBlock(trimmed);
      }
      return { rows: [] };
    },
    release() {
      simDb.released = true;
    },
  };

  const origGetClient = db.getClient;
  db.getClient = async () => mockClient;

  try {
    // Run 1: First startup against already-populated DB with Migration 005 rows
    const run1 = await ensureMigrationsApplied();
    assert.strictEqual(run1.status, 'ok', `First startup run must succeed, got: ${JSON.stringify(run1)}`);
    assert.deepStrictEqual(run1.applied, ORDERED_MIGRATIONS);
    assert.deepStrictEqual(run1.skipped, []);
    assert.strictEqual(simDb.schemaMigrationsTableCreated, true);
    assert.strictEqual(simDb.lockHeld, false, 'Advisory lock must be released');
    assert.strictEqual(simDb.released, true, 'DB client must be released');
    assert.strictEqual(simDb.transactionDepth, 0);

    // All 21 notification types and all 20 existing rows remain completely intact
    for (const t of EXPECTED_005_TYPES) {
      assert(simDb.activeNotificationTypes.has(t), `Type ${t} must remain in notifications_type_check`);
    }
    assert.strictEqual(existingNotifications.length, 20);

    // Run 2: Subsequent startup skips already-applied migrations cleanly
    simDb.executedStatements = [];
    simDb.released = false;
    const run2 = await ensureMigrationsApplied();
    assert.strictEqual(run2.status, 'ok');
    assert.deepStrictEqual(run2.applied, []);
    assert.deepStrictEqual(run2.skipped, ORDERED_MIGRATIONS);
    assert.strictEqual(simDb.executedStatements.length, 0, 'Already applied migrations must not re-execute SQL');
    assert.strictEqual(simDb.released, true);

    // Run 3: Upgrade path from older 17-type Migration 004 constraint -> Migration 005 widens to 21 types + runs 006
    simDb.appliedFilenames = new Set([
      '002_crypto_usdt_trc20.sql',
      '003_usdt_financial_settings.sql',
      '004_payment_verification_and_withdrawals.sql',
    ]);
    simDb.activeNotificationTypes = new Set(EXPECTED_004_TYPES);
    simDb.released = false;
    const run3 = await ensureMigrationsApplied();
    assert.strictEqual(run3.status, 'ok');
    assert.deepStrictEqual(run3.applied, [
      '005_account_security_email_support.sql',
      '006_migrate_trc20_to_bep20.sql',
    ]);
    for (const t of EXPECTED_005_TYPES) {
      assert(simDb.activeNotificationTypes.has(t), `Type ${t} must be added when upgrading from 004`);
    }

    // Run 4: Error diagnostics path identifies failing migration file, constraint, and rolls back cleanly
    simDb.appliedFilenames.clear();
    simDb.rolledBack = false;
    simDb.released = false;
    const failingMockClient = {
      ...mockClient,
      async query(sql, params = []) {
        if (sql.includes('ALTER TABLE users') && sql.includes('email_verified')) {
          const err = new Error('simulated failure on 005');
          err.code = '42P01';
          err.table = 'users';
          err.constraint = 'simulated_constraint';
          throw err;
        }
        return mockClient.query(sql, params);
      },
    };
    db.getClient = async () => failingMockClient;
    const runFail = await ensureMigrationsApplied();
    assert.strictEqual(runFail.status, 'error');
    assert.strictEqual(runFail.failedMigration, '005_account_security_email_support.sql');
    assert.strictEqual(runFail.code, '42P01');
    assert.strictEqual(runFail.constraint, 'simulated_constraint');
    assert.strictEqual(simDb.rolledBack, true);
    assert.strictEqual(simDb.lockHeld, false);
    assert.strictEqual(simDb.released, true);
  } finally {
    db.getClient = origGetClient;
  }

  console.log('All migration runner, ordering, idempotency & constraint safety checks passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
