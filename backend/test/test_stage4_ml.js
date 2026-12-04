const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const app = require('../server');
const config = require('../src/config');
const { withTransaction } = require('../src/database/postgres');
const telemetrySimulator = require('../src/services/telemetrySimulator');
const {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson
} = require('./helpers/firebaseTestAuth');

function startPythonMlServer(port) {
  return new Promise((resolve, reject) => {
    const mlDir = path.join(__dirname, '../../ml');
    const proc = spawn(
      'python',
      ['-m', 'uvicorn', 'service:app', '--host', '127.0.0.1', '--port', String(port)],
      { cwd: mlDir, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const startedAt = Date.now();
    const checkReady = async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) return resolve(proc);
      } catch {
        // retry until ready
      }
      if (Date.now() - startedAt > 15000) {
        proc.kill();
        return reject(new Error('Python ML server failed to start within 15s'));
      }
      setTimeout(checkReady, 250);
    };
    setTimeout(checkReady, 300);
  });
}

async function runStage4MlTests() {
  const testStartIso = new Date().toISOString();
  const suffix = Date.now();
  const createdFirebaseUsers = [];
  const createdSessionIds = [];
  const origMlUrl = config.ml.serviceUrl;
  const origMlTimeout = config.ml.timeoutMs;
  let mlProc = null;
  let serverInfo = null;
  const mlTestPort = 18011;

  try {
    mlProc = await startPythonMlServer(mlTestPort);
    config.ml.serviceUrl = `http://127.0.0.1:${mlTestPort}`;
    config.ml.timeoutMs = 3000;

    const driver = await createFirebaseTestUser({
      email: `stage4-driver-${suffix}@voltgrid.test`,
      name: 'Stage 4 Driver',
      role: 'user',
      syncPostgres: true
    });
    const admin = await createFirebaseTestUser({
      email: `stage4-admin-${suffix}@voltgrid.test`,
      name: 'Stage 4 Admin',
      role: 'admin',
      syncPostgres: true
    });
    createdFirebaseUsers.push(driver, admin);

    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    // 1. Authorization on /api/ml/forecast (401 Guest, 403 Driver, 200 Admin)
    const guestForecast = await httpJson(baseUrl, '/api/ml/forecast');
    assert.equal(guestForecast.status, 401);

    const driverForecast = await httpJson(baseUrl, '/api/ml/forecast', { token: driver.idToken });
    assert.equal(driverForecast.status, 403);
    assert.equal(driverForecast.body.code, 'ADMIN_REQUIRED');

    const adminForecast = await httpJson(baseUrl, '/api/ml/forecast', { token: admin.idToken });
    assert.equal(adminForecast.status, 200, `Expected 200 forecast, got ${JSON.stringify(adminForecast.body)}`);
    assert.equal(adminForecast.body.available, true);
    assert.equal(adminForecast.body.predictionStatus, 'READY');
    assert.equal(adminForecast.body.advisoryOnly, true);
    assert.equal(adminForecast.body.forecasts.length, 2);
    assert.deepEqual(
      adminForecast.body.forecasts.map((f) => f.horizonMinutes),
      [5, 15]
    );
    for (const f of adminForecast.body.forecasts) {
      assert.ok(f.predictedCurrentA >= 0 && f.predictedCurrentA <= 400);
      assert.ok(f.lowerA <= f.upperA);
    }
    assert.ok(Array.isArray(adminForecast.body.historicalSeries) && adminForecast.body.historicalSeries.length >= 1);
    assert.ok(Array.isArray(adminForecast.body.recommendations) && adminForecast.body.recommendations.length >= 1);

    // 2. ML service failure isolation: Grid charging MUST continue unaffected when ML service is unreachable
    config.ml.serviceUrl = 'http://127.0.0.1:59998';
    const unavailableForecast = await httpJson(baseUrl, '/api/ml/forecast', { token: admin.idToken });
    assert.equal(unavailableForecast.status, 503);
    assert.equal(unavailableForecast.body.available, false);
    assert.equal(unavailableForecast.body.predictionStatus, 'UNAVAILABLE');
    assert.equal(unavailableForecast.body.advisoryOnly, true);

    const startRes = await httpJson(baseUrl, '/api/sessions/start', {
      method: 'POST',
      token: driver.idToken,
      body: {
        stationId: 'station-01',
        slotId: 'BAY-03',
        vehicleName: 'Stage4 Isolation EV',
        priority: 'NORMAL',
        startSocPct: 35,
        targetPct: 80,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(startRes.status, 200, 'Charging dispatch must continue cleanly while ML service is down');
    assert.equal(startRes.body.allocatedPowerKw, 60);
    createdSessionIds.push(startRes.body.sessionId);

    const stopRes = await httpJson(baseUrl, '/api/sessions/stop', {
      method: 'POST',
      token: driver.idToken,
      body: { stationId: 'station-01', slotId: 'BAY-03', status: 'STOPPED' }
    });
    assert.equal(stopRes.status, 200);

    console.log('STAGE4_ML_INTEGRATION_TESTS_PASSED: Auth, forecast schema, safety advisory & ML failure isolation verified.');
  } finally {
    config.ml.serviceUrl = origMlUrl;
    config.ml.timeoutMs = origMlTimeout;
    if (mlProc) {
      mlProc.kill();
    }
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        if (createdSessionIds.length > 0) {
          await client.query(`DELETE FROM charging_sessions WHERE id = ANY($1::uuid[])`, [createdSessionIds]);
        }
        if (createdFirebaseUsers.length > 0) {
          await client.query(`DELETE FROM users WHERE uid = ANY($1::text[])`, [createdFirebaseUsers.map((u) => u.uid)]);
        }
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
        await client.query(
          `UPDATE station_slots
           SET status = 'AVAILABLE', vehicle = NULL, battery_pct = NULL, allocated_power_kw = 0, priority = NULL, departure_time = NULL
           WHERE station_id = 'station-01' AND id = 'BAY-03'`
        );
        await client.query(`DELETE FROM ev_queue WHERE station_id = 'station-01' AND slot_id = 'BAY-03'`);
        await client.query(
          `UPDATE stations
           SET available_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'AVAILABLE'),
               occupied_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'OCCUPIED'),
               maintenance_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'MAINTENANCE')`
        );
      });
      telemetrySimulator.isStressSimulated = false;
    } catch (cleanupErr) {
      console.error('Warning during Stage 4 test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage4MlTests().catch((err) => {
  console.error('❌ Stage 4 ML integration tests failed:', err);
  process.exit(1);
});
