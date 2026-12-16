require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { ORDERED_MIGRATIONS, ensureSchemaMigrationsTable } = require('../utils/ensureMigrations');

async function applyCryptoMigration() {
  const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DATABASE_URL;
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const targetArg = args.find((a) => !a.startsWith('--')) || '006_migrate_trc20_to_bep20.sql';
  const files = args.includes('--all') ? ORDERED_MIGRATIONS : [path.basename(targetArg)];

  if (!connectionString) {
    console.error('ERROR: DATABASE_URL is not set in backend/.env');
    console.log('Please add DATABASE_URL=postgresql://postgres:<password>@<host>:5432/postgres to backend/.env');
    console.log('OR paste the migration SQL file(s) from backend/src/config/migrations/ into the Supabase Dashboard SQL Editor:');
    files.forEach((f) => console.log(`  - backend/src/config/migrations/${f}`));
    process.exit(1);
  }

  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });

  let currentFile = null;
  let inTransaction = false;

  try {
    console.log('Connecting to PostgreSQL database...');
    await client.connect();
    console.log('Connected successfully!');

    await ensureSchemaMigrationsTable(client);
    const appliedRes = await client.query('SELECT filename FROM schema_migrations');
    const appliedSet = new Set((appliedRes.rows || []).map((r) => r.filename));

    for (const file of files) {
      if (!force && args.includes('--all') && appliedSet.has(file)) {
        console.log(`Skipping already applied migration ${file} (use --force to re-run).`);
        continue;
      }

      currentFile = file;
      const sqlPath = path.join(__dirname, '../config/migrations', file);
      const sql = fs.readFileSync(sqlPath, 'utf8');
      console.log(`Executing migration ${file}...`);

      await client.query('BEGIN');
      inTransaction = true;
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
        [file]
      );
      await client.query('COMMIT');
      inTransaction = false;

      console.log(`Migration ${file} applied successfully!`);
    }
  } catch (err) {
    if (inTransaction) {
      await client.query('ROLLBACK').catch(() => {});
    }
    const details = [
      currentFile ? `file=${currentFile}` : null,
      err.code ? `code=${err.code}` : null,
      err.table ? `table=${err.table}` : null,
      err.constraint ? `constraint=${err.constraint}` : null,
      `message=${err.message}`,
    ]
      .filter(Boolean)
      .join(' | ');
    console.error(`Migration failed (${details})`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

applyCryptoMigration();
