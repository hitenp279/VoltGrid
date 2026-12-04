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

function findSub(feedersBody, substationId) {
  return feedersBody.substations.find((s) => s.substationId === substationId);
}

async function runStage2cTests() {
  const testStartIso = new Date().toISOString();
  const createdFirebaseUsers = [];
  let serverInfo = null;

  try {
    const adminUser = await createFirebaseTestUser({
      email: `stage2c-admin-${Date.now()}@voltgrid.test`,
      name: 'Stage 2C Test Admin',
      role: 'admin'
    });
    createdFirebaseUsers.push(adminUser);
    defaultTestToken = adminUser.idToken;
    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    const model = gridLoadManager.ELECTRICAL_MODEL;
    const limitA = model.feederLimitA;
    const ceilingKw = gridLoadManager.amperesToKw(limitA);

    // ------------------------------------------------------------------
    // 1. Electrical Conversion Model Equations (from active config)
    // ------------------------------------------------------------------
    assert.equal(model.feederLimitA, limitA);
    assert.equal(model.phaseToNeutralVoltageV, 230);
    assert.equal(model.powerFactor, 0.98);
    assert.equal(model.chargerEfficiency, 0.95);
    assert.equal(gridLoadManager.DC_WATTS_PER_AMP, 642.39);
    assert.equal(ceilingKw, model.feederCapKw);
    assert.ok(gridLoadManager.kwToAmperes(ceilingKw) <= limitA, `Max DC ceiling must convert cleanly <= ${limitA} A`);
    assert.equal(gridLoadManager.kwToAmperes(60), 93.4);
    assert.equal(gridLoadManager.kwToAmperes(240), 373.6);

    // ------------------------------------------------------------------
    // 2. DEMO_SEEDED Exclusion Across All Substations
    // ------------------------------------------------------------------
    const demoCheckRes = await query(
      `SELECT COUNT(*)::int AS cnt FROM charging_sessions WHERE is_active = TRUE AND spec_verification_status = 'DEMO_SEEDED'`
    );
    assert.equal(Number(demoCheckRes.rows[0].cnt), 16, '16 DEMO_SEEDED sessions must remain intact');

    const feeders0 = await httpJson(baseUrl, '/api/telemetry/feeders');
    assert.equal(feeders0.status, 200);
    assert.equal(feeders0.body.electricalModel.isVerifiedHardwareMapping, false);
    for (const sub of feeders0.body.substations) {
      assert.equal(sub.feederCurrentA, 0, `${sub.substationId} must exclude DEMO_SEEDED demand`);
      assert.equal(sub.utilizationPct, 0);
      assert.equal(sub.headroomA, limitA);
      assert.equal(sub.overloadA, 0);
      assert.equal(sub.activeSessionCount, 0);
    }

    // ------------------------------------------------------------------
    // 3. Normal Demand + Distinct Power Representation + Vehicle/Bay Caps
    // ------------------------------------------------------------------
    const s1Bay3 = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/session', {
      method: 'POST',
      body: {
        vehicleName: 'Tata Nexon EV',
        priority: 'NORMAL',
        startSocPct: 30,
        targetPct: 80,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(s1Bay3.status, 200);
    assert.equal(s1Bay3.body.session.portMaxKw, 60);
    assert.equal(s1Bay3.body.session.vehicleMaxKw, 60);
    assert.equal(s1Bay3.body.session.requestedPowerKw, 60);
    assert.equal(s1Bay3.body.session.gridAllocatedKw, 60);
    assert.equal(s1Bay3.body.session.currentPowerKw, 60);
    assert.equal(s1Bay3.body.feeder.substationId, 'SCADA-NODE-05');
    assert.equal(s1Bay3.body.feeder.feederCurrentA, 93.4);
    assert.equal(s1Bay3.body.feeder.thresholdState, 'NORMAL');
    assert.equal(s1Bay3.body.feeder.headroomA, Number((limitA - 93.4).toFixed(2)));
    assert.equal(s1Bay3.body.feeder.overloadA, 0);

    // Vehicle AC limit cap on 60 kW DC bay -> vehicleMaxKw (7.2 kW) caps allocation cleanly
    const s3Bay3 = await httpJson(baseUrl, '/api/stations/station-03/slots/BAY-03/session', {
      method: 'POST',
      body: {
        vehicleName: 'Vehicle Cap EV',
        priority: 'NORMAL',
        startSocPct: 25,
        targetPct: 80,
        vehicleMaxKw: 7.2,
        requestedPowerKw: 60
      }
    });
    assert.equal(s3Bay3.status, 200);
    assert.equal(s3Bay3.body.session.portMaxKw, 60);
    assert.equal(s3Bay3.body.session.vehicleMaxKw, 7.2);
    assert.equal(s3Bay3.body.session.requestedPowerKw, 60);
    assert.equal(s3Bay3.body.session.gridAllocatedKw, 7.2);

    // Bay Type 2 22 kW cap vs 50 kW vehicle cap on SCADA-NODE-05
    const s1Bay8 = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-08/session', {
      method: 'POST',
      body: {
        vehicleName: 'Bay Cap EV',
        priority: 'NORMAL',
        startSocPct: 20,
        targetPct: 80,
        vehicleMaxKw: 50,
        requestedPowerKw: 22
      }
    });
    assert.equal(s1Bay8.status, 200);
    assert.equal(s1Bay8.body.session.portMaxKw, 22);
    assert.equal(s1Bay8.body.session.vehicleMaxKw, 50);
    assert.equal(s1Bay8.body.session.requestedPowerKw, 22);
    assert.equal(s1Bay8.body.session.gridAllocatedKw, 22);
    assert.ok(s1Bay8.body.feeder.feederCurrentA <= limitA);
    assert.equal(s1Bay8.body.feeder.overloadA, 0);
    assert.ok(s1Bay8.body.feeder.headroomA >= 0);

    // ------------------------------------------------------------------
    // 4. Cross-Substation Isolation
    //    SCADA-NODE-05 is at 127.65 A (82 kW), SCADA-NODE-01 & SCADA-NODE-08 remain at 0 A
    // ------------------------------------------------------------------
    const feedersIso = await httpJson(baseUrl, '/api/telemetry/feeders');
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-05').feederCurrentA, gridLoadManager.kwToAmperes(82));
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-08').feederCurrentA, 0);
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-08').headroomA, limitA);
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-01').feederCurrentA, 0);

    await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/stop', { method: 'POST' });
    await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-08/stop', { method: 'POST' });
    await httpJson(baseUrl, '/api/stations/station-03/slots/BAY-03/stop', { method: 'POST' });

    // ------------------------------------------------------------------
    // 5. Warning (>= 80%), Critical (>= 95%), Priority Throttling, Pausing, 409 Denial & Recovery (station-02 / SCADA-NODE-08)
    // ------------------------------------------------------------------
    const flexStart = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/session', {
      method: 'POST',
      body: {
        vehicleName: 'Flex Ioniq 5',
        priority: 'FLEXIBLE',
        startSocPct: 40,
        targetPct: 85,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(flexStart.status, 200);
    assert.equal(flexStart.body.feeder.thresholdState, 'NORMAL');

    // Add 3 more 60kW sessions -> 240 kW = 373.6 A = 93.4% (WARNING >= 80% & < 95%)
    await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-03/session', {
      method: 'POST',
      body: { vehicleName: 'Normal Nexon', priority: 'NORMAL', startSocPct: 35, targetPct: 85, vehicleMaxKw: 60, requestedPowerKw: 60 }
    });
    await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-07/session', {
      method: 'POST',
      body: { vehicleName: 'High Audi', priority: 'HIGH', startSocPct: 30, targetPct: 85, vehicleMaxKw: 60, requestedPowerKw: 60 }
    });
    const fourthStart = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-08/session', {
      method: 'POST',
      body: { vehicleName: 'Urgent Porsche', priority: 'URGENT', startSocPct: 20, targetPct: 85, vehicleMaxKw: 60, requestedPowerKw: 60 }
    });
    assert.equal(fourthStart.status, 200);
    assert.equal(fourthStart.body.feeder.feederCurrentA, 373.6);
    assert.equal(fourthStart.body.feeder.thresholdState, 'WARNING');
    assert.equal(fourthStart.body.feeder.chargingCount, 4);

    // 5th session on BAY-05 (HIGH 22 kW) -> total 262 kW > 256.95 kW -> FLEXIBLE (BAY-01) throttled to 54.95 kW, CRITICAL >= 95%
    const fifthStart = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/session', {
      method: 'POST',
      body: { vehicleName: 'High AC EV', priority: 'HIGH', startSocPct: 25, targetPct: 85, vehicleMaxKw: 22, requestedPowerKw: 22 }
    });
    assert.equal(fifthStart.status, 200);
    assert.equal(fifthStart.body.session.currentPowerKw, 22);
    assert.equal(fifthStart.body.feeder.thresholdState, 'CRITICAL');
    assert.ok(fifthStart.body.feeder.feederCurrentA <= limitA);
    assert.equal(fifthStart.body.feeder.overloadA, 0);

    const flexThrottledAlloc = fifthStart.body.feeder.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexThrottledAlloc.status, 'THROTTLED');
    assert.equal(flexThrottledAlloc.deliveredPowerKw, 54.95);

    // Stop BAY-05 -> FLEXIBLE (BAY-01) recovers to full 60 kW CHARGING
    const stopFifth = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/stop', { method: 'POST' });
    assert.equal(stopFifth.status, 200);
    const flexRecovered = stopFifth.body.feeder.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexRecovered.status, 'CHARGING');
    assert.equal(flexRecovered.deliveredPowerKw, 60);

    // Trigger PAUSED on FLEXIBLE (BAY-01) and 409 denial on BAY-05 using stress (180A = 115.63 kW EV budget)
    // With BAY-08 (URGENT 60 kW) + BAY-07 (HIGH 60 kW), remaining = 0 kW < 3.6 kW -> BAY-01 & BAY-03 PAUSED
    const stressPause = await httpJson(baseUrl, '/api/telemetry/stress', { method: 'POST', body: { enabled: true } });
    assert.equal(stressPause.status, 200);
    const sub2Stress = findSub(stressPause.body, 'SCADA-NODE-08');
    assert.ok(sub2Stress.feederCurrentA <= limitA);
    assert.equal(sub2Stress.activeAllocations.find((a) => a.slotId === 'BAY-01').status, 'PAUSED');
    assert.equal(sub2Stress.activeAllocations.find((a) => a.slotId === 'BAY-01').deliveredPowerKw, 0);

    // Admission Denial (Overload Prevention): Attempt NORMAL on BAY-05 while 0 kW EV headroom remains
    const deniedNorm = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/session', {
      method: 'POST',
      body: {
        vehicleName: 'Denied EV',
        priority: 'NORMAL',
        startSocPct: 25,
        targetPct: 80,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(deniedNorm.status, 409, 'Must reject new NORMAL session when headroom < minViablePowerKw');
    assert.ok(deniedNorm.body.feeder.feederCurrentA <= limitA);
    assert.ok(deniedNorm.body.feeder.headroomA >= 0);

    // Recovery: Deactivate stress -> all 4 sessions restore to 60 kW CHARGING
    const stressOffReset = await httpJson(baseUrl, '/api/telemetry/stress', { method: 'POST', body: { enabled: false } });
    assert.equal(stressOffReset.status, 200);
    const sub2Recovered = findSub(stressOffReset.body, 'SCADA-NODE-08');
    assert.equal(sub2Recovered.activeAllocations.find((a) => a.slotId === 'BAY-01').status, 'CHARGING');
    assert.equal(sub2Recovered.activeAllocations.find((a) => a.slotId === 'BAY-01').deliveredPowerKw, 60);

    for (const slotId of ['BAY-01', 'BAY-03', 'BAY-07', 'BAY-08']) {
      await httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/stop`, { method: 'POST' });
    }

    // ------------------------------------------------------------------
    // 6. Grid Stress Simulation Toggle & Automatic Restoration (station-04 / SCADA-NODE-01)
    // ------------------------------------------------------------------
    await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
      method: 'POST',
      body: {
        vehicleName: 'Stress Flex EV',
        priority: 'FLEXIBLE',
        startSocPct: 40,
        targetPct: 90,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-03/session', {
      method: 'POST',
      body: {
        vehicleName: 'Stress Normal EV',
        priority: 'NORMAL',
        startSocPct: 40,
        targetPct: 90,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });

    const stressOn = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      body: { enabled: true }
    });
    assert.equal(stressOn.status, 200);
    const sub4Stress = findSub(stressOn.body, 'SCADA-NODE-01');
    assert.ok(sub4Stress.feederCurrentA <= limitA, `Stress mode must never breach ${limitA} A`);
    assert.equal(sub4Stress.externalLoadA, model.simulatedStressDisturbanceA);
    assert.equal(sub4Stress.overloadA, 0);
    assert.equal(sub4Stress.activeAllocations.find((a) => a.slotId === 'BAY-03').deliveredPowerKw, 22);
    assert.equal(sub4Stress.activeAllocations.find((a) => a.slotId === 'BAY-01').status, 'THROTTLED');
    assert.equal(sub4Stress.activeAllocations.find((a) => a.slotId === 'BAY-01').deliveredPowerKw, model.defaultMinViablePowerKw);

    const stressOff = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      body: { enabled: false }
    });
    assert.equal(stressOff.status, 200);
    const sub4Recovered = findSub(stressOff.body, 'SCADA-NODE-01');
    assert.equal(sub4Recovered.activeAllocations.find((a) => a.slotId === 'BAY-01').status, 'CHARGING');
    assert.equal(sub4Recovered.activeAllocations.find((a) => a.slotId === 'BAY-01').deliveredPowerKw, 60);

    await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/stop', { method: 'POST' });
    await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-03/stop', { method: 'POST' });

    // ------------------------------------------------------------------
    // 7. Concurrent Multi-Bay Session Requests on Same Substation Never Exceed Feeder Limit
    // ------------------------------------------------------------------
    const concurrentReqs = ['BAY-01', 'BAY-03', 'BAY-05', 'BAY-06', 'BAY-07', 'BAY-08'].map((slotId) =>
      httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/session`, {
        method: 'POST',
        body: {
          vehicleName: `Concurrent-${slotId}`,
          priority: 'NORMAL',
          startSocPct: 30,
          targetPct: 90,
          vehicleMaxKw: 60,
          requestedPowerKw: 60,
          minViablePowerKw: model.defaultMinViablePowerKw
        }
      })
    );
    const concurrentRes = await Promise.all(concurrentReqs);
    assert.ok(concurrentRes.every((r) => r.status === 200 || r.status === 409));

    const feedersAfterConcurrent = await httpJson(baseUrl, '/api/telemetry/feeders');
    const sub2Concurrent = findSub(feedersAfterConcurrent.body, 'SCADA-NODE-08');
    assert.ok(
      sub2Concurrent.feederCurrentA <= limitA,
      `Concurrent requests breached ${limitA} A: ${sub2Concurrent.feederCurrentA} A`
    );
    assert.equal(sub2Concurrent.overloadA, 0);
    assert.ok(sub2Concurrent.headroomA >= 0);

    for (const slotId of ['BAY-01', 'BAY-03', 'BAY-05', 'BAY-06', 'BAY-07', 'BAY-08']) {
      await httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/stop`, { method: 'POST' });
    }

    // ------------------------------------------------------------------
    // 8. Database Transaction Rollback Preserves State Cleanly
    // ------------------------------------------------------------------
    await assert.rejects(
      withTransaction(async (client) => {
        await gridLoadManager.admitNewSessionOnSubstation(client, {
          stationId: 'station-02',
          substationId: 'SCADA-NODE-08',
          candidateSession: {
            slot_id: 'BAY-01',
            vehicle_name: 'Rollback EV',
            priority: 'NORMAL',
            requested_power_kw: 60,
            vehicle_max_kw: 60
          }
        });
        await client.query(
          `INSERT INTO charging_sessions (
            station_id, slot_id, vehicle_name, start_soc_pct, battery_pct, target_pct,
            nominal_power_kw, current_power_kw, priority, departure_time, connector, status, is_active
          ) VALUES (
            'station-02', 'BAY-01', 'Rollback EV', 30, 30, 80, 60, 60, 'NORMAL', '09:00 AM', 'CCS2 60kW', 'CHARGING', TRUE
          )`
        );
        throw new Error('FORCED_ROLLBACK_CHECK');
      }),
      /FORCED_ROLLBACK_CHECK/
    );

    const postRollbackCheck = await query(
      `SELECT COUNT(*)::int AS cnt FROM charging_sessions WHERE vehicle_name = 'Rollback EV'`
    );
    assert.equal(Number(postRollbackCheck.rows[0].cnt), 0, 'Rolled-back transaction must leave zero persisted rows');

    console.log('STAGE2C_GRID_LOAD_TESTS_PASSED: All electrical, priority, isolation, concurrency & rollback scenarios verified.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        await client.query(`DELETE FROM charging_sessions WHERE started_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM users WHERE uid = ANY($1::text[])`, [createdFirebaseUsers.map((u) => u.uid)]);
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
        for (const [st, slot] of [
          ['station-01', 'BAY-03'],
          ['station-01', 'BAY-08'],
          ['station-02', 'BAY-01'],
          ['station-02', 'BAY-03'],
          ['station-02', 'BAY-05'],
          ['station-02', 'BAY-06'],
          ['station-02', 'BAY-07'],
          ['station-02', 'BAY-08'],
          ['station-03', 'BAY-03'],
          ['station-04', 'BAY-01'],
          ['station-04', 'BAY-03']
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
      console.error('Warning during Stage 2C test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage2cTests().catch((err) => {
  console.error('❌ Stage 2C Grid Load Management tests failed:', err);
  process.exit(1);
});
