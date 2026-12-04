const assert = require('node:assert/strict');
const app = require('../server');
const { buildElectricalConfig } = require('../src/config');
const { query, withTransaction } = require('../src/database/postgres');
const { runMigrations } = require('../src/database/migrate');
const { seedPostgresDatabase } = require('../src/database/postgresSeed');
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

async function runStage2c3Tests() {
  const testStartIso = new Date().toISOString();
  const createdFirebaseUsers = [];
  let serverInfo = null;

  try {
    const adminUser = await createFirebaseTestUser({
      email: `stage2c3-admin-${Date.now()}@voltgrid.test`,
      name: 'Stage 2C.3 Test Admin',
      role: 'admin'
    });
    createdFirebaseUsers.push(adminUser);
    defaultTestToken = adminUser.idToken;
    // ------------------------------------------------------------------
    // 1. Central Configuration & Validation Checks (Tests 1, 2, 9, 20)
    // ------------------------------------------------------------------
    const defaultCfg = buildElectricalConfig({});
    assert.equal(defaultCfg.feederLimitA, 400);
    assert.equal(defaultCfg.feederCapKw, 256.95);
    assert.equal(defaultCfg.warningThresholdPct, 80);
    assert.equal(defaultCfg.criticalThresholdPct, 95);
    assert.equal(defaultCfg.warningCurrentA, 320);
    assert.equal(defaultCfg.criticalCurrentA, 380);
    assert.equal(defaultCfg.simulatedStressDisturbanceA, 220);
    assert.equal(defaultCfg.defaultMinViablePowerKw, 3.6);
    assert.equal(defaultCfg.dcWattsPerAmp, 642.39);
    assert.equal(defaultCfg.thermal.ambientC, 30);
    assert.equal(defaultCfg.thermal.warningC, 60);
    assert.equal(defaultCfg.thermal.criticalC, 75);

    // Valid custom overrides
    const overrideCfg = buildElectricalConfig({
      FEEDER_LIMIT_A: '500',
      FEEDER_WARNING_PCT: '70',
      FEEDER_CRITICAL_PCT: '90',
      STRESS_DISTURBANCE_A: '150',
      MIN_VIABLE_POWER_KW: '4.5'
    });
    assert.equal(overrideCfg.feederLimitA, 500);
    assert.equal(overrideCfg.warningThresholdPct, 70);
    assert.equal(overrideCfg.criticalThresholdPct, 90);
    assert.equal(overrideCfg.simulatedStressDisturbanceA, 150);
    assert.equal(overrideCfg.defaultMinViablePowerKw, 4.5);

    // Reject invalid, negative, non-finite, and contradictory overrides
    assert.throws(() => buildElectricalConfig({ FEEDER_LIMIT_A: '-10' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ FEEDER_LIMIT_A: '400abc' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ FEEDER_LIMIT_A: 'Infinity' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ FEEDER_WARNING_PCT: '95', FEEDER_CRITICAL_PCT: '80' }), /Contradictory/);
    assert.throws(() => buildElectricalConfig({ FEEDER_CRITICAL_PCT: '101' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ STRESS_DISTURBANCE_A: '-5' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ FEEDER_LIMIT_A: '400', STRESS_DISTURBANCE_A: '450' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ MIN_VIABLE_POWER_KW: '0' }), /Invalid configuration/);
    assert.throws(() => buildElectricalConfig({ THERMAL_WARNING_C: '80', THERMAL_CRITICAL_C: '75' }), /Contradictory/);

    // ------------------------------------------------------------------
    // 2. Migration & Seed Idempotency + Historical Data & Occupancy Integrity (Tests 17, 18, 19)
    // ------------------------------------------------------------------
    const migRepeat = await runMigrations();
    assert.equal(migRepeat.newlyApplied.length, 0, 'Repeated migration run must apply zero duplicate migrations');
    const seedRepeat = await seedPostgresDatabase();
    assert.equal(seedRepeat.insertedStations, 0);
    assert.equal(seedRepeat.insertedSlots, 0);

    const hist28Count = await query(
      `SELECT COUNT(*)::int AS cnt FROM telemetry WHERE feeder_limit_a = 28 AND recorded_at < $1`,
      [testStartIso]
    );
    assert.ok(Number(hist28Count.rows[0].cnt) > 0, 'Historical 28A telemetry rows must remain preserved');

    const demoSessionsRes = await query(
      `SELECT id, station_id, slot_id, status FROM charging_sessions WHERE is_active = TRUE AND spec_verification_status = 'DEMO_SEEDED'`
    );
    assert.equal(demoSessionsRes.rows.length, 16, 'All 16 DEMO_SEEDED sessions must remain intact');

    const st2SlotsRes = await query(
      `SELECT id, connector_type, rated_power_kw, status FROM station_slots WHERE station_id = 'station-02' ORDER BY id`
    );
    assert.equal(st2SlotsRes.rows.length, 8, 'station-02 must have 8 total bays after adding BAY-07 and BAY-08');
    const st2AvailDc = st2SlotsRes.rows.filter(
      (r) => r.connector_type === 'CCS2' && Number(r.rated_power_kw) >= 60 && r.status === 'AVAILABLE'
    );
    assert.equal(st2AvailDc.length, 4, 'station-02 must have 4 genuinely AVAILABLE 60kW CCS2 DC bays');
    assert.equal(st2SlotsRes.rows.find((r) => r.id === 'BAY-02').status, 'OCCUPIED');
    assert.equal(st2SlotsRes.rows.find((r) => r.id === 'BAY-04').status, 'OCCUPIED');

    // ------------------------------------------------------------------
    // 3. Start Server & Verify Telemetry API Exposes Effective Electrical & Thermal Model (Test 20)
    // ------------------------------------------------------------------
    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    const feedersInit = await httpJson(baseUrl, '/api/telemetry/feeders');
    assert.equal(feedersInit.status, 200);
    assert.equal(feedersInit.body.electricalModel.feederLimitA, 400);
    assert.equal(feedersInit.body.electricalModel.feederCapKw, 256.95);
    assert.equal(feedersInit.body.electricalModel.thermal.ambientC, 30);
    assert.equal(feedersInit.body.electricalModel.thermal.warningC, 60);
    assert.equal(feedersInit.body.electricalModel.thermal.criticalC, 75);
    assert.equal(JSON.stringify(feedersInit.body).includes('PGPASSWORD'), false);

    // ------------------------------------------------------------------
    // 4. One 60kW EV & Four Simultaneous 60kW EVs on SCADA-NODE-08 (Tests 3, 4, 5, 6)
    // ------------------------------------------------------------------
    const ev1 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/session', {
      method: 'POST',
      body: {
        vehicleName: 'Tata Nexon EV (Flex)',
        priority: 'FLEXIBLE',
        startSocPct: 30,
        targetPct: 85,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(ev1.status, 200);
    assert.equal(ev1.body.session.currentPowerKw, 60);
    assert.equal(ev1.body.session.status, 'CHARGING');
    assert.equal(ev1.body.feeder.feederCurrentA, 93.4);
    assert.equal(ev1.body.feeder.thresholdState, 'NORMAL');

    const ev2 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-03/session', {
      method: 'POST',
      body: {
        vehicleName: 'MG ZS EV',
        priority: 'NORMAL',
        startSocPct: 35,
        targetPct: 85,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(ev2.status, 200);
    assert.equal(ev2.body.feeder.aggregateDeliveredKw, 120);
    assert.equal(ev2.body.feeder.thresholdState, 'NORMAL');

    const ev3 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-07/session', {
      method: 'POST',
      body: {
        vehicleName: 'Hyundai IONIQ 5',
        priority: 'HIGH',
        startSocPct: 25,
        targetPct: 85,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(ev3.status, 200);
    assert.equal(ev3.body.feeder.aggregateDeliveredKw, 180);
    assert.equal(ev3.body.feeder.thresholdState, 'NORMAL');

    // Verify 3x60kW (180kW = 280.2A = 70.1%) thermal simulation has no false early warning (< 60°C)
    const tel3Ev = await httpJson(baseUrl, '/api/telemetry?substationId=SCADA-NODE-08');
    assert.equal(tel3Ev.status, 200);
    assert.ok(tel3Ev.body.temperature < 60, `3x60kW normal temp (${tel3Ev.body.temperature}°C) must stay below 60°C warning`);

    const ev4 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-08/session', {
      method: 'POST',
      body: {
        vehicleName: 'Kia EV6',
        priority: 'URGENT',
        startSocPct: 20,
        targetPct: 85,
        vehicleMaxKw: 60,
        requestedPowerKw: 60
      }
    });
    assert.equal(ev4.status, 200);
    assert.equal(ev4.body.feeder.aggregateDeliveredKw, 240);
    assert.equal(ev4.body.feeder.feederCurrentA, 373.6);
    assert.equal(ev4.body.feeder.utilizationPct, 93.4);
    assert.equal(ev4.body.feeder.thresholdState, 'WARNING', '4x60kW (93.4%) must be WARNING (>80%, <95%), not CRITICAL');
    assert.equal(ev4.body.feeder.protectionActive, false);
    assert.equal(ev4.body.feeder.chargingCount, 4);
    assert.equal(ev4.body.feeder.throttledCount, 0);
    assert.ok(ev4.body.feeder.headroomA >= 26.3 && ev4.body.feeder.headroomA <= 26.5);

    // Thermal check at 4x60kW: between 60°C warning and 75°C critical
    const tel4Ev = await httpJson(baseUrl, '/api/telemetry?substationId=SCADA-NODE-08');
    assert.ok(tel4Ev.body.temperature >= 60 && tel4Ev.body.temperature < 75,
      `4x60kW temp (${tel4Ev.body.temperature}°C) should be in WARNING band [60, 75)`);

    // ------------------------------------------------------------------
    // 5. Fifth EV Contention Verification (Tests 7, 8, 9, 10)
    //    5a) Pure allocator check: 5 x 60 kW = 300 kW -> 4 x 60 kW + 16.95 kW (CONTENTION_THROTTLED)
    // ------------------------------------------------------------------
    const five60Kw = [
      { id: 's1', station_id: 'station-02', slot_id: 'BAY-08', priority: 'URGENT', requested_power_kw: 60, vehicle_max_kw: 60, port_max_kw: 60, status: 'CHARGING', started_at: '2026-12-03T10:00:00Z' },
      { id: 's2', station_id: 'station-02', slot_id: 'BAY-07', priority: 'HIGH', requested_power_kw: 60, vehicle_max_kw: 60, port_max_kw: 60, status: 'CHARGING', started_at: '2026-12-03T10:00:01Z' },
      { id: 's3', station_id: 'station-02', slot_id: 'BAY-03', priority: 'NORMAL', requested_power_kw: 60, vehicle_max_kw: 60, port_max_kw: 60, status: 'CHARGING', started_at: '2026-12-03T10:00:02Z' },
      { id: 's4', station_id: 'station-02', slot_id: 'BAY-09', priority: 'NORMAL', requested_power_kw: 60, vehicle_max_kw: 60, port_max_kw: 60, status: 'CHARGING', started_at: '2026-12-03T10:00:03Z' },
      { id: 's5', station_id: 'station-02', slot_id: 'BAY-01', priority: 'FLEXIBLE', requested_power_kw: 60, vehicle_max_kw: 60, port_max_kw: 60, status: 'CHARGING', started_at: '2026-12-03T10:00:04Z' }
    ];
    const fiveAlloc = gridLoadManager.allocateSubstationSessions(five60Kw);
    const s5Out = fiveAlloc.allocatedSessions.find((s) => s.id === 's5');
    assert.equal(s5Out.current_power_kw, 16.95);
    assert.equal(s5Out.status, 'THROTTLED');
    assert.equal(s5Out.allocationMode, 'CONTENTION_THROTTLED');
    const fiveSumKw = fiveAlloc.allocatedSessions.reduce((acc, s) => acc + s.current_power_kw, 0);
    assert.equal(Number(fiveSumKw.toFixed(2)), 256.95);
    assert.ok(gridLoadManager.kwToAmperes(fiveSumKw) <= 400);

    // 5b) Live API 5th EV contention on station-02 BAY-05 (22kW HIGH -> 262 kW > 256.95 kW)
    const ev5 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/session', {
      method: 'POST',
      body: {
        vehicleName: 'Fifth EV Contender',
        priority: 'HIGH',
        startSocPct: 20,
        targetPct: 80,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(ev5.status, 200);
    assert.equal(ev5.body.feeder.thresholdState, 'CRITICAL');
    assert.equal(ev5.body.feeder.protectionActive, true);
    assert.ok(ev5.body.feeder.feederCurrentA <= 400);
    const flexBay1After5 = ev5.body.feeder.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(flexBay1After5.status, 'THROTTLED');
    assert.equal(flexBay1After5.allocationMode, 'CONTENTION_THROTTLED');
    assert.equal(flexBay1After5.deliveredPowerKw, 54.95);

    // Stop BAY-05 -> BAY-01 restores to 60 kW CHARGING
    await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-05/stop', { method: 'POST' });

    // ------------------------------------------------------------------
    // 6. Cross-Substation Isolation (Test 14)
    // ------------------------------------------------------------------
    const feedersIso = await httpJson(baseUrl, '/api/telemetry/feeders');
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-08').feederCurrentA, 373.6);
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-05').feederCurrentA, 0);
    assert.equal(findSub(feedersIso.body, 'SCADA-NODE-01').feederCurrentA, 0);

    // ------------------------------------------------------------------
    // 7. External Stress (220 A -> 180 A EV budget), PAUSED (0 kW), Thermal/Voltage & Recovery (Tests 10, 11, 12, 13)
    // ------------------------------------------------------------------
    const stressOn = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      body: { enabled: true }
    });
    assert.equal(stressOn.status, 200);
    const sub8Stress = findSub(stressOn.body, 'SCADA-NODE-08');
    assert.equal(sub8Stress.externalLoadA, 220);
    assert.equal(sub8Stress.evCurrentA, 180);
    assert.equal(sub8Stress.feederCurrentA, 400);
    assert.equal(sub8Stress.aggregateDeliveredKw, 115.63, '220A stress leaves 180A = 115.63 kW for EVs');
    assert.equal(sub8Stress.overloadA, 0);
    assert.equal(sub8Stress.headroomA, 0);

    const bay8Urg = sub8Stress.activeAllocations.find((a) => a.slotId === 'BAY-08');
    const bay7High = sub8Stress.activeAllocations.find((a) => a.slotId === 'BAY-07');
    const bay3Norm = sub8Stress.activeAllocations.find((a) => a.slotId === 'BAY-03');
    const bay1Flex = sub8Stress.activeAllocations.find((a) => a.slotId === 'BAY-01');
    assert.equal(bay8Urg.deliveredPowerKw, 60);
    assert.equal(bay8Urg.status, 'CHARGING');
    assert.equal(bay7High.deliveredPowerKw, 55.63);
    assert.equal(bay7High.status, 'THROTTLED');
    assert.equal(bay3Norm.status, 'PAUSED');
    assert.equal(bay3Norm.deliveredPowerKw, 0);
    assert.equal(bay1Flex.status, 'PAUSED');
    assert.equal(bay1Flex.deliveredPowerKw, 0);

    // Verify stress telemetry thermal critical & dynamic voltage droop (not hardcoded 221.5V)
    const telStress = await httpJson(baseUrl, '/api/telemetry?substationId=SCADA-NODE-08');
    assert.equal(telStress.body.externalLoadA, 220);
    assert.equal(telStress.body.evCurrentA, 180);
    assert.ok(telStress.body.temperature >= 75, `Full stress load temp (${telStress.body.temperature}°C) should reach >= 75°C CRITICAL`);
    assert.notEqual(telStress.body.voltage, 221.5, 'Voltage must be calculated from model rather than hardcoded 221.5V');
    assert.ok(telStress.body.voltage < 226 && telStress.body.voltage > 215);

    // Stop stress -> all 4 sessions recover to 60 kW CHARGING
    const stressOff = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      body: { enabled: false }
    });
    assert.equal(stressOff.status, 200);
    const sub8Recovered = findSub(stressOff.body, 'SCADA-NODE-08');
    assert.equal(sub8Recovered.externalLoadA, 0);
    assert.equal(sub8Recovered.aggregateDeliveredKw, 240);
    assert.equal(sub8Recovered.chargingCount, 4);
    assert.equal(sub8Recovered.throttledCount, 0);
    assert.equal(sub8Recovered.pausedCount, 0);

    for (const slotId of ['BAY-01', 'BAY-03', 'BAY-07', 'BAY-08']) {
      await httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/stop`, { method: 'POST' });
    }

    // ------------------------------------------------------------------
    // 8. Concurrent Admission Across Multiple Bays Never Exceeds 400 A (Tests 15, 16)
    // ------------------------------------------------------------------
    const concReqs = ['BAY-01', 'BAY-03', 'BAY-05', 'BAY-06', 'BAY-07', 'BAY-08'].map((slotId) =>
      httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/session`, {
        method: 'POST',
        body: {
          vehicleName: `Conc400-${slotId}`,
          priority: 'NORMAL',
          startSocPct: 30,
          targetPct: 90,
          vehicleMaxKw: 60,
          requestedPowerKw: 60
        }
      })
    );
    await Promise.all(concReqs);
    const concFeeders = await httpJson(baseUrl, '/api/telemetry/feeders');
    const concSub8 = findSub(concFeeders.body, 'SCADA-NODE-08');
    assert.ok(concSub8.feederCurrentA <= 400, `Concurrent load ${concSub8.feederCurrentA}A must not exceed 400A`);
    assert.ok(concSub8.headroomA >= 0, 'Headroom must never be negative');
    assert.equal(concSub8.overloadA, 0);

    for (const slotId of ['BAY-01', 'BAY-03', 'BAY-05', 'BAY-06', 'BAY-07', 'BAY-08']) {
      await httpJson(baseUrl, `/api/stations/station-02/slots/${slotId}/stop`, { method: 'POST' });
    }

    console.log('STAGE2C3_FEEDER_400A_TESTS_PASSED: All 20 Stage 2C.3 multi-EV 400A, contention, stress, thermal, concurrency & config checks passed.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        await client.query(`DELETE FROM charging_sessions WHERE started_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM users WHERE uid = ANY($1::text[])`, [createdFirebaseUsers.map((u) => u.uid)]);
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
        for (const slot of ['BAY-01', 'BAY-03', 'BAY-05', 'BAY-06', 'BAY-07', 'BAY-08']) {
          await client.query(
            `UPDATE station_slots
             SET status = 'AVAILABLE', vehicle = NULL, battery_pct = NULL, allocated_power_kw = 0, priority = NULL, departure_time = NULL
             WHERE station_id = 'station-02' AND id = $1`,
            [slot]
          );
          await client.query(
            `DELETE FROM ev_queue WHERE station_id = 'station-02' AND slot_id = $1`,
            [slot]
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
      console.error('Warning during Stage 2C.3 test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage2c3Tests().catch((err) => {
  console.error('❌ Stage 2C.3 400A Feeder tests failed:', err);
  process.exit(1);
});
