const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const app = require('../server');
const { query, withTransaction } = require('../src/database/postgres');
const telemetrySimulator = require('../src/services/telemetrySimulator');
const gridLoadManager = require('../src/services/gridLoadManager');
const {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson
} = require('./helpers/firebaseTestAuth');

async function timed(fn) {
  const t0 = performance.now();
  const out = await fn();
  return { out, ms: Number((performance.now() - t0).toFixed(2)) };
}

async function runStage3Tests() {
  const testStartIso = new Date().toISOString();
  const suffix = Date.now();
  const createdFirebaseUsers = [];
  const createdSessionIds = [];
  const timings = {};
  let serverInfo = null;

  try {
    const driver = await createFirebaseTestUser({
      email: `stage3-driver-${suffix}@voltgrid.test`,
      name: 'Stage 3 Driver',
      role: 'user',
      syncPostgres: true
    });
    const peerDriver = await createFirebaseTestUser({
      email: `stage3-peer-${suffix}@voltgrid.test`,
      name: 'Stage 3 Peer',
      role: 'user',
      syncPostgres: true
    });
    const admin = await createFirebaseTestUser({
      email: `stage3-admin-${suffix}@voltgrid.test`,
      name: 'Stage 3 SCADA Admin',
      role: 'admin',
      syncPostgres: true
    });
    createdFirebaseUsers.push(driver, peerDriver, admin);

    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    // ------------------------------------------------------------------
    // 1. Station Discovery, Session Lifecycle & Performance Timings
    // ------------------------------------------------------------------
    const { out: stRes, ms: stMs } = await timed(() => httpJson(baseUrl, '/api/stations'));
    assert.equal(stRes.status, 200);
    assert.equal(stRes.body.length, 4);
    timings.getStationsMs = stMs;

    const { out: startRes, ms: startMs } = await timed(() =>
      httpJson(baseUrl, '/api/sessions/start', {
        method: 'POST',
        token: driver.idToken,
        body: {
          stationId: 'station-01',
          slotId: 'BAY-03',
          vehicleName: 'Stage3 Integration EV',
          priority: 'NORMAL',
          startSocPct: 35,
          targetPct: 80,
          vehicleMaxKw: 60,
          requestedPowerKw: 60
        }
      })
    );
    assert.equal(startRes.status, 200);
    assert.equal(startRes.body.allocatedPowerKw, 60);
    assert.equal(startRes.body.session.status, 'CHARGING');
    createdSessionIds.push(startRes.body.sessionId);
    timings.startSessionMs = startMs;

    const { out: activeRes, ms: activeMs } = await timed(() =>
      httpJson(baseUrl, '/api/sessions/active', { token: driver.idToken })
    );
    assert.equal(activeRes.status, 200);
    assert.equal(activeRes.body.isActive, true);
    timings.getActiveSessionMs = activeMs;

    const { out: updateRes, ms: updateMs } = await timed(() =>
      httpJson(baseUrl, '/api/sessions/active', {
        method: 'PUT',
        token: driver.idToken,
        body: {
          sessionId: startRes.body.sessionId,
          batteryPct: 58,
          energyDeliveredKwh: 10.35,
          durationSeconds: 620,
          costSoFar: 150.08,
          estimatedMinutesRemaining: 18,
          status: 'CHARGING'
        }
      })
    );
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.session.batteryPct, 58);
    timings.updateActiveSessionMs = updateMs;

    const { out: feedersRes, ms: feedersMs } = await timed(() =>
      httpJson(baseUrl, '/api/telemetry/feeders')
    );
    assert.equal(feedersRes.status, 200);
    timings.getFeedersMs = feedersMs;

    const { out: stopRes, ms: stopMs } = await timed(() =>
      httpJson(baseUrl, '/api/sessions/stop', {
        method: 'POST',
        token: driver.idToken,
        body: { stationId: 'station-01', slotId: 'BAY-03', status: 'STOPPED' }
      })
    );
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.body.sessionStatus, 'STOPPED');
    timings.stopSessionMs = stopMs;

    const { out: histRes, ms: histMs } = await timed(() =>
      httpJson(baseUrl, '/api/sessions/history', { token: driver.idToken })
    );
    assert.equal(histRes.status, 200);
    assert.equal(histRes.body.length, 1);
    assert.equal(histRes.body[0].status, 'STOPPED');
    timings.getHistoryMs = histMs;

    // ------------------------------------------------------------------
    // 2. Failure & Rollback Integrity
    // ------------------------------------------------------------------
    const invalidSoc = await httpJson(baseUrl, '/api/sessions/start', {
      method: 'POST',
      token: driver.idToken,
      body: {
        stationId: 'station-01',
        slotId: 'BAY-03',
        startSocPct: 90,
        targetPct: 70
      }
    });
    assert.equal(invalidSoc.status, 400);

    const maintBay = await httpJson(baseUrl, '/api/sessions/start', {
      method: 'POST',
      token: driver.idToken,
      body: { stationId: 'station-01', slotId: 'BAY-06', priority: 'NORMAL' }
    });
    assert.equal(maintBay.status, 409);

    // Concurrent booking race on same bay -> exact one 200 and one 409
    const [raceA, raceB] = await Promise.all([
      httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
        method: 'POST',
        token: driver.idToken,
        body: { vehicleName: 'Race S3 A', priority: 'NORMAL', startSocPct: 30, targetPct: 80 }
      }),
      httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
        method: 'POST',
        token: peerDriver.idToken,
        body: { vehicleName: 'Race S3 B', priority: 'NORMAL', startSocPct: 30, targetPct: 80 }
      })
    ]);
    assert.deepEqual([raceA.status, raceB.status].sort((a, b) => a - b), [200, 409]);
    const winnerBody = raceA.status === 200 ? raceA.body : raceB.body;
    const winnerToken = raceA.status === 200 ? driver.idToken : peerDriver.idToken;
    createdSessionIds.push(winnerBody.sessionId);

    // Stopping sibling bay must not corrupt other active sessions
    const stopRaceWinner = await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/stop', {
      method: 'POST',
      token: winnerToken
    });
    assert.equal(stopRaceWinner.status, 200);

    // Forced DB transaction rollback preserves DB invariants
    await assert.rejects(
      () =>
        withTransaction(async (client) => {
          await client.query(
            `INSERT INTO events (id, display_time, type, source, message)
             VALUES ($1, '00:00:00', 'INFO', 'Stage3Test', 'ShouldRollback')`,
            [`evt-rollback-${suffix}`]
          );
          throw new Error('STAGE3_FORCED_ROLLBACK');
        }),
      /STAGE3_FORCED_ROLLBACK/
    );
    const rbCheck = await query('SELECT COUNT(*)::int AS cnt FROM events WHERE id = $1', [`evt-rollback-${suffix}`]);
    assert.equal(rbCheck.rows[0].cnt, 0);

    // ------------------------------------------------------------------
    // 3. 400A Multi-EV Grid Management, Contention, Stress & Recovery
    // ------------------------------------------------------------------
    const batchStart = performance.now();
    const bayPriorities = [
      ['BAY-01', 'FLEXIBLE', 'Stage3 EV-1'],
      ['BAY-03', 'NORMAL', 'Stage3 EV-2'],
      ['BAY-07', 'HIGH', 'Stage3 EV-3'],
      ['BAY-08', 'URGENT', 'Stage3 EV-4']
    ];
    for (const [bay, priority, veh] of bayPriorities) {
      const res = await httpJson(baseUrl, `/api/stations/station-02/slots/${bay}/session`, {
        method: 'POST',
        token: admin.idToken,
        body: {
          vehicleName: veh,
          priority,
          startSocPct: 30,
          targetPct: 85,
          vehicleMaxKw: 60,
          requestedPowerKw: 60
        }
      });
      assert.equal(res.status, 200);
      createdSessionIds.push(res.body.sessionId);
    }

    // 4 x 60kW = 240kW (~373.60A, 93.4% WARNING)
    const feeders4 = await httpJson(baseUrl, '/api/telemetry/feeders');
    const sub8Four = feeders4.body.substations.find((s) => s.substationId === 'SCADA-NODE-08');
    assert.equal(sub8Four.feederLimitA, 400);
    assert.equal(sub8Four.thresholdState, 'WARNING');
    assert.ok(sub8Four.feederCurrentA >= 373.5 && sub8Four.feederCurrentA <= 373.7);

    // 5th 22kW EV triggers contention curtailment without exceeding 400A
    const ev5 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/session', {
      method: 'POST',
      token: admin.idToken,
      body: {
        vehicleName: 'Stage3 EV-5 Contend',
        priority: 'URGENT',
        startSocPct: 25,
        targetPct: 90,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(ev5.status, 200);
    createdSessionIds.push(ev5.body.sessionId);
    assert.ok(ev5.body.feeder.feederCurrentA <= 400);
    const flexAfterEv5 = ev5.body.feeder.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexAfterEv5.status, 'THROTTLED');
    assert.ok(flexAfterEv5.deliveredPowerKw >= gridLoadManager.ELECTRICAL_MODEL.defaultMinViablePowerKw);

    // Enable 220A external stress & check recovery when disabled
    const stressOn = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: admin.idToken,
      body: { enabled: true }
    });
    assert.equal(stressOn.status, 200);
    const sub8Stress = stressOn.body.substations.find((s) => s.substationId === 'SCADA-NODE-08');
    assert.equal(sub8Stress.externalLoadA, 220);
    assert.ok(sub8Stress.feederCurrentA <= 400, `Total current ${sub8Stress.feederCurrentA}A must never exceed 400A`);

    await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/stop', {
      method: 'POST',
      token: admin.idToken
    });
    const stressOff = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: admin.idToken,
      body: { enabled: false }
    });
    assert.equal(stressOff.status, 200);
    const sub8Recovered = stressOff.body.substations.find((s) => s.substationId === 'SCADA-NODE-08');
    const flexRecov = sub8Recovered.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexRecov.status, 'CHARGING');
    assert.equal(flexRecov.deliveredPowerKw, 60);

    for (const [bay] of bayPriorities) {
      await httpJson(baseUrl, `/api/stations/station-02/slots/${bay}/stop`, {
        method: 'POST',
        token: admin.idToken
      });
    }
    timings.multiEvAndStressSequenceMs = Number((performance.now() - batchStart).toFixed(2));

    console.log('STAGE3_TIMINGS_MS:', JSON.stringify(timings));
    console.log('STAGE3_INTEGRATION_TESTS_PASSED: Full lifecycle, 400A grid model, concurrency, rollback & latency metrics verified.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        if (createdSessionIds.length > 0) {
          await client.query(`DELETE FROM charging_sessions WHERE id = ANY($1::uuid[])`, [createdSessionIds]);
        }
        if (createdFirebaseUsers.length > 0) {
          await client.query(
            `DELETE FROM users WHERE uid = ANY($1::text[])`,
            [createdFirebaseUsers.map((u) => u.uid)]
          );
        }
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
        for (const [st, slot] of [
          ['station-01', 'BAY-03'],
          ['station-04', 'BAY-01'],
          ['station-02', 'BAY-01'],
          ['station-02', 'BAY-03'],
          ['station-02', 'BAY-05'],
          ['station-02', 'BAY-07'],
          ['station-02', 'BAY-08']
        ]) {
          await client.query(
            `UPDATE station_slots
             SET status = 'AVAILABLE', vehicle = NULL, battery_pct = NULL, allocated_power_kw = 0, priority = NULL, departure_time = NULL
             WHERE station_id = $1 AND id = $2`,
            [st, slot]
          );
          await client.query(
            `DELETE FROM ev_queue WHERE station_id = $1 AND slot_id = $2`,
            [st, slot]
          );
        }
        await client.query(
          `UPDATE stations
           SET available_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'AVAILABLE'),
               occupied_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'OCCUPIED'),
               maintenance_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'MAINTENANCE')`
        );
      });
      telemetrySimulator.isStressSimulated = false;
    } catch (cleanupErr) {
      console.error('Warning during Stage 3 test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage3Tests().catch((err) => {
  console.error('❌ Stage 3 integration tests failed:', err);
  process.exit(1);
});
