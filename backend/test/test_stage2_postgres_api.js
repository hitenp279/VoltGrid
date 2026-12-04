const assert = require('node:assert/strict');
const app = require('../server');
const { query, withTransaction } = require('../src/database/postgres');
const telemetrySimulator = require('../src/services/telemetrySimulator');
const gridLoadManager = require('../src/services/gridLoadManager');
const {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson: rawHttpJson
} = require('./helpers/firebaseTestAuth');

let defaultTestToken = null;
async function httpJson(baseUrl, path, opts = {}) {
  return rawHttpJson(baseUrl, path, { token: defaultTestToken, ...opts });
}

async function runStage2Tests() {
  const testStartIso = new Date().toISOString();
  const createdSessionIds = [];
  const createdEventIds = [];
  const createdFirebaseUsers = [];
  let testUserUid = null;
  let serverInfo = null;

  try {
    const adminUser = await createFirebaseTestUser({
      email: `stage2-admin-${Date.now()}@voltgrid.test`,
      name: 'Stage 2 Test Admin',
      role: 'admin'
    });
    createdFirebaseUsers.push(adminUser);
    testUserUid = adminUser.uid;
    defaultTestToken = adminUser.idToken;
    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    // 1. Health + PostgreSQL stations & seeded occupied-session consistency
    const health = await httpJson(baseUrl, '/');
    assert.equal(health.status, 200);
    assert.equal(health.body.database, 'VoltGrid');

    const stationsRes = await httpJson(baseUrl, '/api/stations');
    assert.equal(stationsRes.status, 200);
    assert.equal(stationsRes.body.length, 4);
    const totalBays = stationsRes.body.reduce((acc, st) => acc + st.slots.length, 0);
    assert.equal(totalBays, 30);

    const occupiedCount = stationsRes.body.reduce(
      (acc, st) => acc + st.slots.filter((sl) => sl.status === 'OCCUPIED').length,
      0
    );
    const seededActiveRes = await query(
      `SELECT COUNT(*)::int AS cnt FROM charging_sessions WHERE is_active = TRUE`
    );
    assert.equal(
      Number(seededActiveRes.rows[0].cnt),
      occupiedCount,
      'Every seeded occupied bay must have an active charging_sessions row'
    );

    const unknownStation = await httpJson(baseUrl, '/api/stations/station-404');
    assert.equal(unknownStation.status, 404);

    // Unauthenticated call to protected active session endpoint must reject 401
    const unauthActive = await rawHttpJson(baseUrl, '/api/sessions/active');
    assert.equal(unauthActive.status, 401);

    // Initially no non-seeded active driver session hijacks GET /api/sessions/active
    const initActive = await httpJson(baseUrl, '/api/sessions/active');
    assert.equal(initActive.status, 200);
    assert.equal(initActive.body.isActive, false);

    // 2. Users persistence + validation
    const badRole = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      body: { uid: testUserUid, email: adminUser.email, role: 'superadmin' }
    });
    assert.equal(badRole.status, 400);

    const createdUser = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      body: {
        uid: testUserUid,
        name: 'Stage 2 Driver',
        email: adminUser.email,
        role: 'admin'
      }
    });
    assert.equal(createdUser.status, 200);
    assert.equal(createdUser.body.uid, testUserUid);

    const fetchedUser = await httpJson(baseUrl, `/api/users/profile/${testUserUid}`);
    assert.equal(fetchedUser.status, 200);
    assert.equal(fetchedUser.body.email, adminUser.email);

    const missingUser = await httpJson(baseUrl, '/api/users/profile/uid-does-not-exist');
    assert.equal(missingUser.status, 404);

    // 3. Concurrent sessions on distinct bays
    const startBay3 = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/session', {
      method: 'POST',
      body: {
        userUid: testUserUid,
        vehicleName: 'Tata Nexon EV',
        priority: 'NORMAL',
        departureTime: '08:00 AM',
        startSocPct: 40,
        targetPct: 90,
        vehicleMaxKw: 30,
        requestedPowerKw: 30
      }
    });
    assert.equal(startBay3.status, 200);
    assert.equal(startBay3.body.status, 'OCCUPIED');
    createdSessionIds.push(startBay3.body.sessionId);

    const startSt2Bay1 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/session', {
      method: 'POST',
      body: {
        userUid: testUserUid,
        vehicleName: 'Hyundai IONIQ 5',
        priority: 'FLEXIBLE',
        departureTime: '11:30 AM',
        startSocPct: 50,
        targetPct: 85,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(startSt2Bay1.status, 200);
    createdSessionIds.push(startSt2Bay1.body.sessionId);

    // Both bays should now be active concurrently in charging_sessions
    const multiActive = await query(
      `SELECT id FROM charging_sessions WHERE id = ANY($1::uuid[]) AND is_active = TRUE`,
      [createdSessionIds]
    );
    assert.equal(multiActive.rows.length, 2);

    // 4. Simultaneous double-booking race test on station-04 BAY-01 -> exact one 200, one 409
    const [raceA, raceB] = await Promise.all([
      httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
        method: 'POST',
        body: { vehicleName: 'Race EV A', priority: 'NORMAL', startSocPct: 30, targetPct: 80 }
      }),
      httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
        method: 'POST',
        body: { vehicleName: 'Race EV B', priority: 'NORMAL', startSocPct: 30, targetPct: 80 }
      })
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409], `Expected [200, 409] race outcome, got ${raceStatuses}`);
    const winner = raceA.status === 200 ? raceA.body : raceB.body;
    createdSessionIds.push(winner.sessionId);

    // Reject booking on MAINTENANCE bay BAY-06
    const maintAttempt = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-06/session', {
      method: 'POST',
      body: { vehicleName: 'Maint Check EV', priority: 'NORMAL' }
    });
    assert.equal(maintAttempt.status, 409);

    // 5. Session progress + COMPLETED vs STOPPED + history deduplication
    const completePut = await httpJson(baseUrl, '/api/sessions/active', {
      method: 'PUT',
      body: {
        sessionId: startSt2Bay1.body.sessionId,
        batteryPct: 85,
        energyDeliveredKwh: 24.5,
        durationSeconds: 1800,
        costSoFar: 338.1,
        estimatedMinutesRemaining: 0,
        status: 'COMPLETED'
      }
    });
    assert.equal(completePut.status, 200);
    assert.equal(completePut.body.session.status, 'COMPLETED');

    const stopCompleted = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/stop', {
      method: 'POST'
    });
    assert.equal(stopCompleted.status, 200);
    assert.equal(stopCompleted.body.status, 'AVAILABLE');
    assert.equal(stopCompleted.body.sessionStatus, 'COMPLETED');

    // Update BAY-03 mid-charge (62% < target 90%), then manually stop -> must stay STOPPED
    const progressPut = await httpJson(baseUrl, '/api/sessions/active', {
      method: 'PUT',
      body: {
        sessionId: startBay3.body.sessionId,
        batteryPct: 62,
        energyDeliveredKwh: 8.4,
        durationSeconds: 900,
        costSoFar: 121.8,
        estimatedMinutesRemaining: 22,
        status: 'CHARGING'
      }
    });
    assert.equal(progressPut.status, 200);

    const stopManual = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/stop', {
      method: 'POST'
    });
    assert.equal(stopManual.status, 200);
    assert.equal(stopManual.body.sessionStatus, 'STOPPED');

    // Simulate frontend trailing POST /api/sessions/history + PUT /api/sessions/active with status='COMPLETED'
    const histPost = await httpJson(baseUrl, '/api/sessions/history', {
      method: 'POST',
      body: {
        stationName: 'CyberHub Ultra-Fast Depot',
        bayId: 'BAY-03',
        vehicle: 'Tata Nexon EV',
        energyDeliveredKwh: 8.4,
        duration: '15 mins',
        cost: '₹ 121.80',
        priorityTier: 'NORMAL',
        status: 'COMPLETED',
        peakPower: '30 kW'
      }
    });
    assert.equal(histPost.status, 201);
    assert.equal(histPost.body.status, 'STOPPED', 'STOPPED manual termination must not be overwritten to COMPLETED');

    const trailingPut = await httpJson(baseUrl, '/api/sessions/active', {
      method: 'PUT',
      body: {
        stationId: 'station-01',
        slotId: 'BAY-03',
        batteryPct: 62,
        energyDeliveredKwh: 8.4,
        durationSeconds: 900,
        costSoFar: 121.8,
        estimatedMinutesRemaining: 0,
        status: 'COMPLETED'
      }
    });
    assert.equal(trailingPut.status, 200);
    assert.equal(trailingPut.body.session.status, 'STOPPED');

    // Verify zero duplicate history records for startBay3
    const bay3HistoryCount = await query(
      `SELECT COUNT(*)::int AS cnt FROM charging_sessions WHERE station_id = 'station-01' AND slot_id = 'BAY-03' AND started_at >= $1`,
      [testStartIso]
    );
    assert.equal(Number(bay3HistoryCount.rows[0].cnt), 1, 'History POST must update existing closed row instead of duplicating');

    // Reject standalone history lacking valid session & explicit SoC (never fabricate SoC)
    const badHist = await httpJson(baseUrl, '/api/sessions/history', {
      method: 'POST',
      body: {
        stationId: 'station-03',
        bayId: 'BAY-03',
        vehicle: 'Missing SoC EV',
        energyDeliveredKwh: 10
      }
    });
    assert.equal(badHist.status, 400);

    // Stop winner of race test cleanly
    const stopWinner = await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/stop', {
      method: 'POST'
    });
    assert.equal(stopWinner.status, 200);

    // 6. EV Queue nominal power restoration (must restore EV_BAY_02 to 3.6 kW, NOT hardcoded 7.2 kW)
    const throttleRes = await httpJson(baseUrl, '/api/ev-queue/throttle', {
      method: 'POST',
      body: { queueId: 'EV_BAY_02', action: 'THROTTLE' }
    });
    assert.equal(throttleRes.status, 200);
    assert.equal(throttleRes.body.currentPower, '0.5 kW');
    assert.equal(throttleRes.body.throttled, true);

    const restoreRes = await httpJson(baseUrl, '/api/ev-queue/throttle', {
      method: 'POST',
      body: { queueId: 'EV_BAY_02', action: 'RESTORE' }
    });
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.body.currentPower, '3.6 kW');
    assert.equal(restoreRes.body.throttled, false);

    const missingQueue = await httpJson(baseUrl, '/api/ev-queue/throttle', {
      method: 'POST',
      body: { queueId: 'EV_DOES_NOT_EXIST', action: 'THROTTLE' }
    });
    assert.equal(missingQueue.status, 404);

    // 7. Stress toggle + PostgreSQL telemetry persistence & history
    const stressOn = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      body: { enabled: true }
    });
    assert.equal(stressOn.status, 200);
    assert.equal(stressOn.body.isStressSimulated, true);

    const telNow = await httpJson(baseUrl, '/api/telemetry');
    assert.equal(telNow.status, 200);
    assert.equal(telNow.body.action, 'THROTTLE_POWER');
    assert.equal(telNow.body.feederLimitA, gridLoadManager.ELECTRICAL_MODEL.feederLimitA);

    const telHist = await httpJson(baseUrl, '/api/telemetry/history');
    assert.equal(telHist.status, 200);
    assert.ok(Array.isArray(telHist.body.voltageHistory) && telHist.body.voltageHistory.length > 0);
    assert.ok(Array.isArray(telHist.body.loadHistory) && telHist.body.loadHistory.length > 0);

    const stressOff = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      body: { enabled: false }
    });
    assert.equal(stressOff.status, 200);
    assert.equal(stressOff.body.isStressSimulated, false);

    // 8. Events chronological order + legacy routes
    const newEvt = await httpJson(baseUrl, '/api/events', {
      method: 'POST',
      body: {
        message: 'Stage 2 integration test SCADA marker',
        type: 'INFO',
        source: 'Stage2Test'
      }
    });
    assert.equal(newEvt.status, 201);
    createdEventIds.push(newEvt.body.id);

    const eventsList = await httpJson(baseUrl, '/api/events');
    assert.equal(eventsList.status, 200);
    assert.equal(eventsList.body[0].id, newEvt.body.id, 'Newest event must be returned first');

    const metricsRes = await httpJson(baseUrl, '/api/metrics');
    assert.equal(metricsRes.status, 200);
    assert.ok(Array.isArray(metricsRes.body.metrics));

    const actPost = await httpJson(baseUrl, '/api/activities', {
      method: 'POST',
      body: { description: 'Stage 2 integration activity probe' }
    });
    assert.equal(actPost.status, 201);

    const actGet = await httpJson(baseUrl, '/api/activities');
    assert.equal(actGet.status, 200);
    assert.ok(actGet.body.activities.some((a) => a.id === actPost.body.id));

    console.log('STAGE2_POSTGRES_API_TESTS_PASSED: All 8 integration groups verified.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    // Clean up only records created during this automated test run so seeded state stays clean
    try {
      await withTransaction(async (client) => {
        if (createdSessionIds.length > 0) {
          await client.query(
            `DELETE FROM charging_sessions WHERE id = ANY($1::uuid[])`,
            [createdSessionIds]
          );
        }
        await client.query(
          `DELETE FROM activities WHERE description = 'Stage 2 integration activity probe'`
        );
        await client.query(
          `DELETE FROM events WHERE occurred_at >= $1`,
          [testStartIso]
        );
        if (createdEventIds.length > 0) {
          await client.query(
            `DELETE FROM events WHERE id = ANY($1::text[])`,
            [createdEventIds]
          );
        }
        await client.query(
          `DELETE FROM telemetry WHERE recorded_at >= $1`,
          [testStartIso]
        );
        await client.query(`DELETE FROM users WHERE uid = $1`, [testUserUid]);
      });
      telemetrySimulator.isStressSimulated = false;
    } catch (cleanupErr) {
      console.error('Warning during Stage 2 test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage2Tests().catch((err) => {
  console.error('❌ Stage 2 integration tests failed:', err);
  process.exit(1);
});
