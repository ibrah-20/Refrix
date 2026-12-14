require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function applyCryptoMigration() {
  const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DATABASE_URL;
  if (!connectionString) {
    console.error('ERROR: DATABASE_URL is not set in backend/.env');
    console.log('Please add DATABASE_URL=postgresql://postgres:<password>@<host>:5432/postgres to backend/.env');
    console.log('OR paste backend/s../config/migrations/' + (process.argv[2] || '002_crypto_usdt_trc20.sql') + ' into the Supabase Dashboard SQL Editor.');
    process.exit(1);
  }

  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false }
  });

  try {
    console.log('Connecting to PostgreSQL database...');
    await client.connect();
    console.log('Connected successfully!');

    const sqlPath = path.join(__dirname, '../config/migrations', path.basename(process.argv[2] || '002_crypto_usdt_trc20.sql'));
    const sql = fs.readFileSync(sqlPath, 'utf8');

    console.log('Executing migration ' + path.basename(sqlPath) + '...');
    await client.query(sql);
    console.log('Migration applied successfully!');

  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

applyCryptoMigration();
