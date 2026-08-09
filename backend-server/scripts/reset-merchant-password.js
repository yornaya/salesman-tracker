#!/usr/bin/env node
/**
 * Reset a merchant's password from the server.
 *
 * There is no self-service recovery for merchants and no tier above them: a
 * salesman who forgets their password gets a reset from their merchant, but a
 * merchant who forgets theirs is locked out permanently. This is the way back
 * in.
 *
 * Deliberately a script rather than an emailed reset link. A link flow means a
 * mail provider, a token table, and an unauthenticated endpoint that hands out
 * account access if any part of it is wrong — a well-known source of takeover
 * bugs. This needs none of that: whoever can run it already has the database.
 *
 * Run it wherever the server runs, so DATABASE_URL resolves to the server's
 * database. Under Docker that means inside the container:
 *
 *   docker compose exec backend node scripts/reset-merchant-password.js --list
 *
 * Run on the host it can reach an entirely different PostgreSQL, if one is
 * installed there on the same port. assertSchemaIsCurrent() catches that and
 * names the server it actually reached, rather than failing on a missing
 * column further in.
 *
 *   node scripts/reset-merchant-password.js --email owner@shop.com
 *   node scripts/reset-merchant-password.js --email owner@shop.com --password 'a-chosen-passphrase'
 *   node scripts/reset-merchant-password.js --list
 *
 * The generated password is printed once and never stored in plaintext. It
 * also revokes every existing session, because a reset is usually a response
 * to losing control of one.
 */

require('dotenv').config();

const crypto = require('crypto');
const readline = require('readline');
const { pool } = require('../src/config/db');
const { hashPassword } = require('../src/utils/hashPassword');
const { isBreached } = require('../src/utils/breachedPassword');

const MIN_LENGTH = 12;

/** Words joined by dashes: long, unbreached, and readable down a phone line. */
function generatePassphrase() {
  const words = [
    'harbour', 'lantern', 'copper', 'meadow', 'thicket', 'granite', 'willow',
    'ember', 'compass', 'marble', 'cinder', 'juniper', 'anchor', 'tundra',
    'saffron', 'quarry', 'bramble', 'kestrel', 'plateau', 'vellum',
  ];
  const pick = () => words[crypto.randomInt(words.length)];
  return `${pick()}-${pick()}-${pick()}-${crypto.randomInt(1000, 9999)}`;
}

function parseArgs(argv) {
  const args = { list: false, email: null, password: null, yes: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') args.list = true;
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--email') args.email = argv[++i];
    else if (arg === '--password') args.password = argv[++i];
    else if (arg.startsWith('--email=')) args.email = arg.slice(8);
    else if (arg.startsWith('--password=')) args.password = arg.slice(11);
  }
  return args;
}

function usage() {
  console.log(`
Reset a merchant's password.

  --email <address>     the merchant to reset (required unless --list)
  --password <value>    use this password instead of generating one
  --list                show every merchant account and exit
  --yes, -y             skip the confirmation prompt

The password is shown once. Every existing session for the account is ended.

Run it where the server runs, so it reaches the server's database:
  docker compose exec backend node scripts/reset-merchant-password.js --list
`);
}

async function confirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  return answer.trim().toLowerCase() === 'yes';
}

/**
 * Refuse to run against a database this schema does not match.
 *
 * Worth its own check because of how this fails otherwise. A developer machine
 * can easily have a second PostgreSQL listening on 5432 — a native service
 * install alongside the Docker one — in which case DATABASE_URL's "localhost"
 * silently resolves to the wrong server. The script then reaches a database
 * that is empty or years out of date and reports something like
 * `column "failed_login_attempts" does not exist`, which says nothing about
 * the actual problem.
 *
 * So: name the server, and say plainly that it is the wrong one.
 */
async function assertSchemaIsCurrent() {
  const REQUIRED = ['token_version', 'failed_login_attempts', 'locked_until'];

  const where = await pool.query(
    `SELECT current_database() AS db,
            inet_server_addr()::text AS addr,
            inet_server_port() AS port,
            current_setting('server_version') AS version`
  );
  const { db, addr, port, version } = where.rows[0];
  const target = `${db} on ${addr || 'local socket'}:${port} (PostgreSQL ${version})`;

  const { rows } = await pool.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'merchants'
       AND column_name = ANY($1)`,
    [REQUIRED]
  );

  const { rows: hasTable } = await pool.query(
    `SELECT to_regclass('public.merchants') IS NOT NULL AS present`
  );

  if (!hasTable[0].present) {
    throw new Error(
      `No "merchants" table in ${target}.\n\n` +
      '  This database has never been migrated. If you are running this on your\n' +
      '  own machine, a second PostgreSQL may be answering on the same port —\n' +
      '  run it inside the container instead:\n\n' +
      '    docker compose exec backend node scripts/reset-merchant-password.js --list'
    );
  }

  const missing = REQUIRED.filter((c) => !rows.some((r) => r.column_name === c));
  if (missing.length > 0) {
    throw new Error(
      `${target} is behind: "merchants" is missing ${missing.join(', ')}.\n\n` +
      '  Migrations have not been applied here, or this is not the database the\n' +
      '  server uses. Start the backend to run migrations, or run this inside\n' +
      '  the container:\n\n' +
      '    docker compose exec backend node scripts/reset-merchant-password.js --list'
    );
  }
}

async function listMerchants() {
  const { rows } = await pool.query(
    `SELECT email, business_name, created_at,
            failed_login_attempts, locked_until
     FROM merchants ORDER BY created_at`
  );

  if (rows.length === 0) {
    console.log('No merchant accounts exist.');
    return;
  }

  console.log(`\n${rows.length} merchant account${rows.length === 1 ? '' : 's'}:\n`);
  for (const m of rows) {
    const locked = m.locked_until && new Date(m.locked_until) > new Date();
    console.log(
      `  ${m.email.padEnd(34)} ${m.business_name}` +
      (locked ? `  [locked until ${new Date(m.locked_until).toISOString()}]` : '')
    );
  }
  console.log('');
}

async function resetPassword({ email, password, yes }) {
  const { rows } = await pool.query(
    'SELECT merchant_id, email, business_name FROM merchants WHERE LOWER(email) = LOWER($1)',
    [email]
  );

  const merchant = rows[0];
  if (!merchant) {
    console.error(`\n✗ No merchant with the email ${email}.`);
    console.error('  Run with --list to see the accounts that exist.\n');
    process.exitCode = 1;
    return;
  }

  let plain = password;
  if (plain) {
    // A password chosen at the command line still has to clear the same bar
    // the signup form enforces, or this script becomes the way around it.
    if (plain.length < MIN_LENGTH) {
      console.error(`\n✗ Password must be at least ${MIN_LENGTH} characters.\n`);
      process.exitCode = 1;
      return;
    }
    const { breached, count, checked } = await isBreached(plain);
    if (breached) {
      console.error(`\n✗ That password appears in ${count.toLocaleString('en-IN')} known breaches. Choose another.\n`);
      process.exitCode = 1;
      return;
    }
    if (!checked) {
      console.warn('\n⚠ Could not reach the breach-check service; proceeding on length alone.');
    }
  } else {
    plain = generatePassphrase();
  }

  console.log(`\n  Account:  ${merchant.email}`);
  console.log(`  Business: ${merchant.business_name}`);
  console.log('\n  This ends every signed-in session for this account.');

  if (!yes && !(await confirm('\n  Type "yes" to continue: '))) {
    console.log('\n  Cancelled. Nothing was changed.\n');
    return;
  }

  const passwordHash = await hashPassword(plain);

  // One statement: the hash and the revocation land together or not at all.
  // A reset that changed the password but left old sessions alive would miss
  // the point of most resets.
  const { rows: updated } = await pool.query(
    `UPDATE merchants
     SET password_hash = $1,
         token_version = token_version + 1,
         failed_login_attempts = 0,
         locked_until = NULL
     WHERE merchant_id = $2
     RETURNING token_version`,
    [passwordHash, merchant.merchant_id]
  );

  // Recorded like any other administrative action, with no credential in it.
  await pool.query(
    `INSERT INTO audit_log (actor_id, actor_role, actor_label, merchant_id, action, entity_type, entity_id, entity_label, details)
     VALUES (NULL, 'system', 'reset-merchant-password script', $1, 'merchant.password_reset', 'merchant', $1, $2, $3)`,
    [merchant.merchant_id, merchant.business_name, JSON.stringify({ sessionsRevoked: true, generated: !password })]
  );

  console.log('\n  ✓ Password reset. Sessions ended (token version '
    + `${updated[0].token_version}), login throttle cleared.\n`);
  console.log('  ┌─────────────────────────────────────────────────────┐');
  console.log(`  │  ${plain.padEnd(51)}│`);
  console.log('  └─────────────────────────────────────────────────────┘');
  console.log('\n  Shown once — it is stored only as a hash. Change it after signing in.\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!args.list && !args.email) {
    usage();
    process.exitCode = 1;
    return;
  }

  try {
    await assertSchemaIsCurrent();
    if (args.list) await listMerchants();
    else await resetPassword(args);
  } catch (err) {
    console.error('\n✗ Failed:', err.message, '\n');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
