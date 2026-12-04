const express = require('express');
const cors = require('cors');
const config = require('./src/config');
const { verifyConnection, query, closePool } = require('./src/database/postgres');
const { runMigrations } = require('./src/database/migrate');
const { seedPostgresDatabase } = require('./src/database/postgresSeed');
const telemetrySimulator = require('./src/services/telemetrySimulator');
const apiRoutes = require('./src/routes/api');
const { getFirebaseAdminStatus } = require('./src/auth/firebaseAdmin');

const app = express();

// Strict CORS allowlist in production; safe localhost defaults in dev/test
const allowedOrigins = config.server?.corsOrigins || [];
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (config.env !== 'production' && allowedOrigins.length === 0) {
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const err = new Error('Origin not allowed by CORS policy.');
      err.status = 403;
      return callback(err);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
  })
);
app.use(express.json({ limit: '256kb' }));

// Structured operational logging (never logs Authorization headers, tokens, or request bodies)
app.use((req, res, next) => {
  if (config.env === 'test') return next();
  const startedNs = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/health' || req.path === '/api/telemetry') return;
    const durationMs = Number(process.hrtime.bigint() - startedNs) / 1e6;
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Number(durationMs.toFixed(2))
      })
    );
  });
  return next();
});

// Main API Routes
app.use('/api', apiRoutes);

// Liveness & readiness probes
app.get('/health', (req, res) => {
  res.json({ ok: true, status: 'ALIVE', env: config.env, uptimeSec: Math.round(process.uptime()) });
});

app.get('/ready', async (req, res) => {
  const dbHealth = await verifyConnection();
  const authStatus = getFirebaseAdminStatus();
  const isReady = Boolean(dbHealth.ok && authStatus.tokenVerificationOperational);
  return res.status(isReady ? 200 : 503).json({
    ok: isReady,
    database: dbHealth.ok ? 'connected' : 'unavailable',
    auth: {
      tokenVerificationOperational: authStatus.tokenVerificationOperational,
      revocationCheckSupported: authStatus.revocationCheckSupported
    }
  });
});

// Sanitized global error handler (hides internal stack/messages in production)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.httpStatus || 500;
  const message =
    config.env === 'production' && status >= 500
      ? 'Internal server error'
      : (err.message || 'Unexpected server error');
  return res.status(status).json({ error: message });
});

// Health check endpoint
app.get('/', async (req, res) => {
  const dbHealth = await verifyConnection();
  const authStatus = getFirebaseAdminStatus();
  res.status(dbHealth.ok ? 200 : 503).json({
    status: dbHealth.ok
      ? 'VoltGrid SCADA Telemetry & EV Management Backend is running!'
      : 'VoltGrid Backend degraded: database unavailable',
    version: '1.0.0',
    database: dbHealth.ok ? dbHealth.database : 'unavailable',
    auth: {
      provider: 'firebase-admin',
      tokenVerificationOperational: authStatus.tokenVerificationOperational,
      revocationCheckSupported: authStatus.revocationCheckSupported,
      credentialMode: authStatus.credentialMode,
      projectIdConfigured: authStatus.projectIdConfigured
    },
    telemetryEndpoint: '/api/telemetry',
    stationsEndpoint: '/api/stations',
    evQueueEndpoint: '/api/ev-queue',
    sessionsEndpoint: '/api/sessions/history',
    eventsEndpoint: '/api/events'
  });
});

let primaryServer = null;
let secondaryServer = null;

function listenAsync(expressApp, port) {
  return new Promise((resolve, reject) => {
    const server = expressApp.listen(port);
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
  });
}

function closeHttpServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
  });
}

async function ensureDatabaseReady() {
  const conn = await verifyConnection();
  if (!conn.ok) {
    throw new Error(`PostgreSQL connection check failed: ${conn.error || 'unknown error'}`);
  }

  await runMigrations();

  // Only populate demo baseline if stations table is empty (never drops or resets existing state)
  const countRes = await query('SELECT COUNT(*)::int AS cnt FROM stations');
  if (Number(countRes.rows[0]?.cnt || 0) === 0) {
    await seedPostgresDatabase();
  }
}

async function startServer({
  port = config.port,
  altPort = config.altPort,
  startTelemetry = true,
  enableAltPort = true
} = {}) {
  config.validateProductionConfig(config);
  await ensureDatabaseReady();

  if (startTelemetry) {
    await telemetrySimulator.startSimulation();
  }

  primaryServer = await listenAsync(app, port);
  primaryServer.requestTimeout = config.server?.requestTimeoutMs || 15000;
  const address = primaryServer.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  console.log(`====================================================`);
  console.log(`🚀 VOLTGRID BACKEND RUNNING ON PORT ${boundPort} (PostgreSQL)`);
  console.log(`📡 SCADA Telemetry Node: http://127.0.0.1:${boundPort}/api/telemetry`);
  console.log(`⚡ Station API Node: http://127.0.0.1:${boundPort}/api/stations`);
  console.log(`====================================================`);

  if (enableAltPort && altPort && Number(altPort) !== Number(boundPort)) {
    try {
      secondaryServer = await listenAsync(app, altPort);
      secondaryServer.on('error', () => {});
      console.log(`📡 Secondary Port Active: http://127.0.0.1:${altPort}`);
    } catch {
      secondaryServer = null;
    }
  }

  return { app, server: primaryServer, port: boundPort };
}

async function stopServer({ closeDbPool = true } = {}) {
  telemetrySimulator.stopSimulation();
  await closeHttpServer(secondaryServer);
  await closeHttpServer(primaryServer);
  secondaryServer = null;
  primaryServer = null;
  if (closeDbPool) {
    await closePool();
  }
}

if (require.main === module) {
  let shuttingDown = false;
  const handleSignal = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}, shutting down VoltGrid backend gracefully...`);
    try {
      await stopServer({ closeDbPool: true });
      process.exit(0);
    } catch (err) {
      console.error('Error during graceful shutdown:', err.message);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  startServer().catch(async (err) => {
    console.error('❌ Failed to start VoltGrid PostgreSQL backend:', err.message);
    await closePool().catch(() => {});
    process.exit(1);
  });
}

app.startServer = startServer;
app.stopServer = stopServer;
app.ensureDatabaseReady = ensureDatabaseReady;

module.exports = app;
