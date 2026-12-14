require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ORDERED_MIGRATIONS = [
  '002_crypto_usdt_trc20.sql',
  '003_usdt_financial_settings.sql',
  '004_payment_verification_and_withdrawals.sql',
  '005_account_security_email_support.sql',
];

async function applyCryptoMigration() {
  const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DATABASE_URL;
  const arg = process.argv[2] || '002_crypto_usdt_trc20.sql';
  const files = arg === '--all' ? ORDERED_MIGRATIONS : [path.basename(arg)];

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

  try {
    console.log('Connecting to PostgreSQL database...');
    await client.connect();
    console.log('Connected successfully!');

    for (const file of files) {
      const sqlPath = path.join(__dirname, '../config/migrations', file);
      const sql = fs.readFileSync(sqlPath, 'utf8');
      console.log(`Executing migration ${file}...`);
      await client.query(sql);
      console.log(`Migration ${file} applied successfully!`);
    }
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

applyCryptoMigration();
