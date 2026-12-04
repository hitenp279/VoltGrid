const { Pool } = require('pg');
const config = require('../config');

let pool = null;

function buildPoolConfig() {
  const pgCfg = config.postgres;
  const base = {
    max: pgCfg.max,
    idleTimeoutMillis: pgCfg.idleTimeoutMillis,
    connectionTimeoutMillis: pgCfg.connectionTimeoutMillis,
    ssl: pgCfg.ssl
  };

  if (pgCfg.connectionString) {
    return {
      ...base,
      connectionString: pgCfg.connectionString
    };
  }

  return {
    ...base,
    host: pgCfg.host,
    port: pgCfg.port,
    database: pgCfg.database,
    user: pgCfg.user,
    password: pgCfg.password
  };
}

/**
 * Return the singleton pg.Pool instance, lazily created so importing this module
 * does not open sockets before credentials are configured.
 */
function getPool() {
  if (!pool) {
    pool = new Pool(buildPoolConfig());
    pool.on('error', (err) => {
      // Log only error code/message; never log connection strings or credentials
      console.error('PostgreSQL pool background client error:', err?.code || err?.message || 'Unknown error');
    });
  }
  return pool;
}

/**
 * Execute a parameterized SQL query against the PostgreSQL pool.
 */
async function query(text, params = []) {
  return getPool().query(text, params);
}

/**
 * Execute multiple statements inside a single ACID PostgreSQL transaction.
 */
async function withTransaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('PostgreSQL rollback error:', rollbackErr?.code || rollbackErr?.message);
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Verify PostgreSQL connectivity and report non-sensitive database metadata.
 */
async function verifyConnection() {
  try {
    const res = await query(
      'SELECT current_database() AS database_name, current_user AS active_user, version() AS server_version'
    );
    return {
      ok: true,
      database: res.rows[0].database_name,
      user: res.rows[0].active_user,
      version: res.rows[0].server_version
    };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || null,
      error: err?.message || 'Failed to connect to PostgreSQL'
    };
  }
}

async function closePool() {
  if (pool) {
    const activePool = pool;
    pool = null;
    await activePool.end();
  }
}

module.exports = {
  getPool,
  query,
  withTransaction,
  verifyConnection,
  closePool
};
