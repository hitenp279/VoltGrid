const assert = require('node:assert/strict');
const app = require('../server');
const { query, withTransaction } = require('../src/database/postgres');
const telemetrySimulator = require('../src/services/telemetrySimulator');
const gridLoadManager = require('../src/services/gridLoadManager');
const {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson
} = require('./helpers/firebaseTestAuth');

async function runStage2c2Tests() {
  const testStartIso = new Date().toISOString();
  const suffix = Date.now();
  const createdSessionIds = [];
  const createdFirebaseUsers = [];
  let serverInfo = null;
  let uidA = null;
  let uidB = null;
  let uidC = null;

  try {
    const userA = await createFirebaseTestUser({
      email: `alpha-${suffix}@voltgrid.test`,
      name: 'Driver Alpha',
      role: 'user'
    });
    const userB = await createFirebaseTestUser({
      email: `beta-${suffix}@voltgrid.test`,
      name: 'Driver Beta',
      role: 'user'
    });
    const userC = await createFirebaseTestUser({
      email: `gamma-${suffix}@voltgrid.test`,
      name: 'Driver Gamma',
      role: 'user'
    });
    const adminUser = await createFirebaseTestUser({
      email: `admin-2c2-${suffix}@voltgrid.test`,
      name: 'Stage 2C2 Admin',
      role: 'admin'
    });
    createdFirebaseUsers.push(userA, userB, userC, adminUser);
    uidA = userA.uid;
    uidB = userB.uid;
    uidC = userC.uid;

    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    const model = gridLoadManager.ELECTRICAL_MODEL;
    assert.equal(model.feederLimitA, 400);
    assert.equal(gridLoadManager.amperesToKw(model.feederLimitA), model.feederCapKw);

    // ------------------------------------------------------------------
    // 1. Solo 60 kW Tata Nexon EV on idle 400 A feeder (station-01 BAY-03 / SCADA-NODE-05)
    //    Must allocate full 60 kW, stay CHARGING + FULL_RATE,
    //    and MUST NOT trigger false active grid protection / THROTTLED warning.
    // ------------------------------------------------------------------
    const nexonSolo = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/session', {
      method: 'POST',
      token: userA.idToken,
      body: {
        userUid: uidA,
        vehicleName: 'Tata Motors Nexon EV (45 kWh)',
        priority: 'NORMAL',
        startSocPct: 35,
        targetPct: 80,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(nexonSolo.status, 200);
    createdSessionIds.push(nexonSolo.body.sessionId);

    assert.equal(nexonSolo.body.session.requestedPowerKw, 60);
    assert.equal(nexonSolo.body.session.vehicleMaxKw, 60);
    assert.equal(nexonSolo.body.session.portMaxKw, 60);
    assert.equal(nexonSolo.body.session.gridAllocatedKw, 60);
    assert.equal(nexonSolo.body.session.currentPowerKw, 60);
    assert.equal(nexonSolo.body.session.status, 'CHARGING', 'Uncontested 60 kW session must remain CHARGING');
    assert.equal(nexonSolo.body.session.allocationMode, 'FULL_RATE');
    assert.equal(nexonSolo.body.session.substationId, 'SCADA-NODE-05');

    assert.equal(nexonSolo.body.feeder.substationId, 'SCADA-NODE-05');
    assert.equal(nexonSolo.body.feeder.feederCurrentA, 93.4);
    assert.equal(nexonSolo.body.feeder.thresholdState, 'NORMAL');
    assert.equal(nexonSolo.body.feeder.protectionActive, false);
    assert.equal(nexonSolo.body.feeder.protectionState, 'NORMAL');
    assert.equal(nexonSolo.body.feeder.action, 'NORMAL');
    assert.equal(nexonSolo.body.feeder.throttledCount, 0);

    const sub5Tel = await httpJson(baseUrl, '/api/telemetry?substationId=SCADA-NODE-05');
    assert.equal(sub5Tel.status, 200);
    assert.equal(sub5Tel.body.substationId, 'SCADA-NODE-05');
    assert.equal(sub5Tel.body.thresholdState, 'NORMAL');
    assert.equal(sub5Tel.body.protectionActive, false);
    assert.equal(sub5Tel.body.action, 'NORMAL');

    // ------------------------------------------------------------------
    // 2. Authenticated User-Specific Active Session Retrieval & Isolation
    // ------------------------------------------------------------------
    const st2Flex = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/session', {
      method: 'POST',
      token: userB.idToken,
      body: {
        userUid: uidB,
        vehicleName: 'Hyundai IONIQ 5',
        priority: 'FLEXIBLE',
        startSocPct: 30,
        targetPct: 90,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(st2Flex.status, 200);
    createdSessionIds.push(st2Flex.body.sessionId);
    assert.equal(st2Flex.body.session.status, 'CHARGING');
    assert.equal(st2Flex.body.session.allocationMode, 'FULL_RATE');
    assert.equal(st2Flex.body.feeder.protectionActive, false);

    const activeA = await httpJson(baseUrl, '/api/sessions/active', { token: userA.idToken });
    assert.equal(activeA.status, 200);
    assert.equal(activeA.body.isActive, true);
    assert.equal(activeA.body.userUid, uidA);
    assert.equal(activeA.body.stationId, 'station-01');
    assert.equal(activeA.body.substationId, 'SCADA-NODE-05');
    assert.equal(activeA.body.allocationMode, 'FULL_RATE');

    const activeB = await httpJson(baseUrl, '/api/sessions/active', { token: userB.idToken });
    assert.equal(activeB.status, 200);
    assert.equal(activeB.body.isActive, true);
    assert.equal(activeB.body.userUid, uidB);
    assert.equal(activeB.body.stationId, 'station-02');
    assert.equal(activeB.body.substationId, 'SCADA-NODE-08');

    const activeC = await httpJson(baseUrl, '/api/sessions/active', { token: userC.idToken });
    assert.equal(activeC.status, 200);
    assert.equal(activeC.body.isActive, false, 'Unrelated user must never receive another user active session');

    const spoofedQuery = await httpJson(baseUrl, `/api/sessions/active?userUid=${encodeURIComponent(uidA)}`, {
      token: userC.idToken
    });
    assert.equal(spoofedQuery.status, 403);
    assert.equal(spoofedQuery.body.code, 'USER_UID_MISMATCH');

    // ------------------------------------------------------------------
    // 3. Genuine Contention -> THROTTLED + CONTENTION_THROTTLED + protectionActive
    //    Add 3 x 60 kW + 1 x 22 kW on SCADA-NODE-08 -> 262 kW > 256.95 kW ceiling
    // ------------------------------------------------------------------
    for (const [slotId, priority, reqKw] of [
      ['BAY-03', 'URGENT', 60],
      ['BAY-07', 'HIGH', 60],
      ['BAY-08', 'NORMAL', 60]
    ]) {
      const res = await httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/session`, {
        method: 'POST',
        token: adminUser.idToken,
        body: {
          vehicleName: `Peer-${slotId}`,
          priority,
          startSocPct: 20,
          targetPct: 85,
          vehicleMaxKw: reqKw,
          requestedPowerKw: reqKw
        }
      });
      assert.equal(res.status, 200);
      createdSessionIds.push(res.body.sessionId);
    }

    const st2Contend = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/session', {
      method: 'POST',
      token: userC.idToken,
      body: {
        userUid: uidC,
        vehicleName: 'Urgent AC EV',
        priority: 'URGENT',
        startSocPct: 20,
        targetPct: 80,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(st2Contend.status, 200);
    createdSessionIds.push(st2Contend.body.sessionId);

    const flexAfterUrgent = st2Contend.body.feeder.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexAfterUrgent.status, 'THROTTLED');
    assert.equal(flexAfterUrgent.allocationMode, 'CONTENTION_THROTTLED');
    assert.equal(flexAfterUrgent.deliveredPowerKw, 54.95);
    assert.equal(st2Contend.body.feeder.protectionActive, true);
    assert.equal(st2Contend.body.feeder.action, 'THROTTLE_POWER');

    // Stop BAY-05 -> FLEXIBLE recovers to full 60 kW CHARGING (FULL_RATE)
    const stopSt2Urgent = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/stop', {
      method: 'POST',
      token: adminUser.idToken
    });
    assert.equal(stopSt2Urgent.status, 200);
    const flexRecovered = stopSt2Urgent.body.feeder.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexRecovered.status, 'CHARGING');
    assert.equal(flexRecovered.allocationMode, 'FULL_RATE');
    assert.equal(flexRecovered.deliveredPowerKw, 60);
    assert.equal(stopSt2Urgent.body.feeder.protectionActive, false);
    assert.equal(stopSt2Urgent.body.feeder.action, 'NORMAL');

    // ------------------------------------------------------------------
    // 4. External Stress Curtailment + Recovery + PAUSED Verification
    //    With BAY-03 (URGENT 60), BAY-07 (HIGH 60), BAY-08 (NORMAL 60) + BAY-01 (FLEXIBLE 60)
    //    and 220 A stress (180 A = 115.63 kW EV budget):
    //    URGENT gets 60, HIGH gets 55.63 (STRESS_CURTAILED), NORMAL & FLEXIBLE PAUSED (0 kW)
    // ------------------------------------------------------------------
    const stressOn = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: adminUser.idToken,
      body: { enabled: true }
    });
    assert.equal(stressOn.status, 200);
    const sub8Stress = stressOn.body.substations.find((s) => s.substationId === 'SCADA-NODE-08');
    const flexPaused = sub8Stress.activeAllocations.find((a) => a.slotId === 'BAY-01');
    const highCurtailed = sub8Stress.activeAllocations.find((a) => a.slotId === 'BAY-07');
    assert.equal(highCurtailed.status, 'THROTTLED');
    assert.equal(highCurtailed.allocationMode, 'STRESS_CURTAILED');
    assert.equal(highCurtailed.deliveredPowerKw, 55.63);
    assert.equal(flexPaused.status, 'PAUSED');
    assert.equal(flexPaused.allocationMode, 'PAUSED');
    assert.equal(flexPaused.deliveredPowerKw, 0);
    assert.equal(sub8Stress.protectionActive, true);
    assert.equal(sub8Stress.action, 'THROTTLE_POWER');

    // Verify single FLEXIBLE session on SCADA-NODE-01 also gets STRESS_CURTAILED to minViable (3.6 kW)
    const st4Flex = await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
      method: 'POST',
      token: adminUser.idToken,
      body: {
        vehicleName: 'Flex Stress Standalone',
        priority: 'FLEXIBLE',
        startSocPct: 30,
        targetPct: 90,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(st4Flex.status, 200);
    createdSessionIds.push(st4Flex.body.sessionId);
    assert.equal(st4Flex.body.session.status, 'THROTTLED');
    assert.equal(st4Flex.body.session.allocationMode, 'STRESS_CURTAILED');
    assert.equal(st4Flex.body.session.currentPowerKw, model.defaultMinViablePowerKw);

    const stressOff = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: adminUser.idToken,
      body: { enabled: false }
    });
    assert.equal(stressOff.status, 200);
    const sub8Restored = stressOff.body.substations.find((s) => s.substationId === 'SCADA-NODE-08');
    const flexRestored = sub8Restored.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexRestored.status, 'CHARGING');
    assert.equal(flexRestored.allocationMode, 'FULL_RATE');
    assert.equal(flexRestored.deliveredPowerKw, 60);
    assert.equal(sub8Restored.protectionActive, false);

    for (const slotId of ['BAY-01', 'BAY-03', 'BAY-07', 'BAY-08']) {
      await httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/stop`, {
        method: 'POST',
        token: adminUser.idToken
      });
    }
    await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/stop', {
      method: 'POST',
      token: adminUser.idToken
    });
    await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/stop', {
      method: 'POST',
      token: adminUser.idToken
    });

    console.log('STAGE2C2_GRID_SEMANTICS_TESTS_PASSED: Full-rate CHARGING, protection semantics, contention/stress curtailment, pause/recovery & user isolation verified.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        if (createdSessionIds.length > 0) {
          await client.query(`DELETE FROM charging_sessions WHERE id = ANY($1::uuid[])`, [createdSessionIds]);
        }
        await client.query(`DELETE FROM users WHERE uid = ANY($1::text[])`, [createdFirebaseUsers.map((u) => u.uid)]);
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
        for (const [st, slot] of [
          ['station-01', 'BAY-03'],
          ['station-02', 'BAY-01'],
          ['station-02', 'BAY-03'],
          ['station-02', 'BAY-05'],
          ['station-02', 'BAY-07'],
          ['station-02', 'BAY-08'],
          ['station-04', 'BAY-01']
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
      console.error('Warning during Stage 2C.2 test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage2c2Tests().catch((err) => {
  console.error('❌ Stage 2C.2 Grid Semantics tests failed:', err);
  process.exit(1);
});
