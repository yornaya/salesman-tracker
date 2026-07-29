const { Pool } = require('pg');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

// Arbitrary but stable key so every replica contends for the same lock.
const MIGRATION_LOCK_KEY = 20260726;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production'
    ? (process.env.DATABASE_CA ? { ca: process.env.DATABASE_CA, rejectUnauthorized: true } : { rejectUnauthorized: false })
    : false,
  connectionTimeoutMillis: 10000,
});

pool.on('connect', () => {
  console.log('📦 Connected to PostgreSQL database');
});

pool.on('error', (err) => {
  console.error('❌ Unexpected database error:', err.message);
  // Don't exit — let the pool recover on its own
});

/**
 * Execute a query, optionally within an existing transaction client.
 * If client is provided, use client.query(); otherwise use pool.query().
 * @param {string} text - SQL query
 * @param {any[]}  params - Query parameters
 * @param {object} [client] - Optional pg client for transactions
 */
const queryWithClient = (text, params, client) => {
  if (client) return client.query(text, params);
  return pool.query(text, params);
};

/**
 * Run a callback inside a BEGIN/COMMIT block, rolling back on any throw.
 * The callback receives the dedicated pg client — pass it down to any model
 * method that should participate in the transaction.
 * @param {(client: object) => Promise<any>} callback
 */
const runInTransaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

/**
 * Run pending SQL migrations from the migrations/ directory.
 * Uses a _migrations tracking table to ensure each migration runs exactly once,
 * and a session-level advisory lock so concurrent replicas serialise instead of
 * racing to apply the same file.
 */
const runMigrations = async () => {
  const migrationsDir = path.join(__dirname, '..', '..', 'migrations');

  let files;
  try {
    files = fs.readdirSync(migrationsDir)
      .filter(f => f.endsWith('.sql'))
      .sort();
  } catch (err) {
    if (err.code === 'ENOENT') {
      console.log('📁 No migrations directory found, skipping.');
      return;
    }
    throw err;
  }

  if (files.length === 0) {
    console.log('📁 No migration files found.');
    return;
  }

  // Hold the lock on a single dedicated connection for the whole run so a
  // second replica waits here instead of applying the same migration twice.
  const lockClient = await pool.connect();
  let applied = 0;
  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id          SERIAL PRIMARY KEY,
        filename    VARCHAR(255) UNIQUE NOT NULL,
        applied_at  TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    const { rows: alreadyApplied } = await lockClient.query('SELECT filename FROM _migrations');
    const appliedSet = new Set(alreadyApplied.map(r => r.filename));

    for (const file of files) {
      if (appliedSet.has(file)) continue;

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');

      try {
        await lockClient.query('BEGIN');
        await lockClient.query(sql);
        await lockClient.query('INSERT INTO _migrations (filename) VALUES ($1)', [file]);
        await lockClient.query('COMMIT');
        applied += 1;
        console.log(`✅ Migration applied: ${file}`);
      } catch (err) {
        await lockClient.query('ROLLBACK').catch(() => {});
        console.error(`❌ Migration failed: ${file}`, err.message);
        throw err;
      }
    }
  } finally {
    await lockClient.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => {});
    lockClient.release();
  }

  console.log(`📦 Migrations up to date (${files.length} total, ${applied} newly applied)`);
};

module.exports = { pool, queryWithClient, runInTransaction, runMigrations };
