const fs = require('node:fs');
const path = require('node:path');
const { query, withTransaction, verifyConnection, closePool } = require('./postgres');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

async function ensureMigrationsTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedMigrations() {
  const res = await query('SELECT filename FROM schema_migrations ORDER BY filename ASC');
  return new Set(res.rows.map((row) => row.filename));
}

function getMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.toLowerCase().endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Apply all pending SQL migrations in filename order inside individual ACID transactions.
 * Throws immediately if any migration fails without swallowing errors.
 */
async function runMigrations() {
  const conn = await verifyConnection();
  if (!conn.ok) {
    throw new Error(`PostgreSQL connection check failed: ${conn.error}`);
  }

  await ensureMigrationsTable();
  const applied = await getAppliedMigrations();
  const files = getMigrationFiles();

  const newlyApplied = [];
  const skipped = [];

  for (const filename of files) {
    if (applied.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const fullPath = path.join(MIGRATIONS_DIR, filename);
    const sql = fs.readFileSync(fullPath, 'utf8');
    if (!sql.trim()) {
      throw new Error(`Migration file is empty: ${filename}`);
    }

    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
    });

    newlyApplied.push(filename);
  }

  return { newlyApplied, skipped };
}

if (require.main === module) {
  runMigrations()
    .then(async ({ newlyApplied, skipped }) => {
      console.log('PostgreSQL migrations complete.');
      console.log('Applied:', newlyApplied.length ? newlyApplied.join(', ') : 'none');
      console.log('Skipped (already applied):', skipped.length ? skipped.join(', ') : 'none');
      await closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Migration failed:', err.message);
      await closePool().catch(() => {});
      process.exit(1);
    });
}

module.exports = {
  runMigrations
};
