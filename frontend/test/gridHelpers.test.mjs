import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FEEDER_CURRENT_A,
  DEFAULT_FEEDER_CAP_KW,
  FEEDER_THRESHOLDS,
  TRANSFORMER_TEMP_CONFIG,
  resolveElectricalConfig,
  getFeederLoadState,
  getTransformerTempState,
  checkVehiclePortCompatibility,
  getStationStatus,
  formatVehicleRegistration,
  formatSessionStartTime
} from '../src/utils/gridHelpers.js';

test('default electrical and thermal constants match Stage 2C.3 400A specification', () => {
  assert.equal(MAX_FEEDER_CURRENT_A, 400);
  assert.equal(DEFAULT_FEEDER_CAP_KW, 256.95);
  assert.equal(FEEDER_THRESHOLDS.WARNING_PCT, 80);
  assert.equal(FEEDER_THRESHOLDS.CRITICAL_PCT, 95);
  assert.equal(FEEDER_THRESHOLDS.WARNING_CURRENT_A, 320);
  assert.equal(FEEDER_THRESHOLDS.CRITICAL_CURRENT_A, 380);
  assert.equal(TRANSFORMER_TEMP_CONFIG.AMBIENT_C, 30);
  assert.equal(TRANSFORMER_TEMP_CONFIG.WARNING_C, 60);
  assert.equal(TRANSFORMER_TEMP_CONFIG.CRITICAL_C, 75);
});

test('resolveElectricalConfig prefers backend telemetry electricalModel over defaults', () => {
  const resolved = resolveElectricalConfig({
    feederLimitA: 400,
    electricalModel: {
      feederLimitA: 500,
      feederCapKw: 321.19,
      warningThresholdPct: 75,
      criticalThresholdPct: 90,
      warningCurrentA: 375,
      criticalCurrentA: 450,
      defaultMinViablePowerKw: 4.0,
      simulatedStressDisturbanceA: 200,
      thermal: { ambientC: 28, warningC: 58, criticalC: 72 }
    }
  });
  assert.equal(resolved.feederLimitA, 500);
  assert.equal(resolved.feederCapKw, 321.19);
  assert.equal(resolved.warningThresholdPct, 75);
  assert.equal(resolved.criticalThresholdPct, 90);
  assert.equal(resolved.thermalConfig.AMBIENT_C, 28);
  assert.equal(resolved.thermalConfig.WARNING_C, 58);
  assert.equal(resolved.thermalConfig.CRITICAL_C, 72);
});

test('getFeederLoadState classifies 4-EV 373.6A as WARNING and >= 380A as CRITICAL', () => {
  const oneEv = getFeederLoadState(93.4, 400, FEEDER_THRESHOLDS);
  assert.equal(oneEv.status, 'NORMAL');

  const fourEv = getFeederLoadState(373.6, 400, FEEDER_THRESHOLDS);
  assert.equal(fourEv.status, 'WARNING');
  assert.equal(fourEv.utilizationPct, 93.4);
  assert.equal(fourEv.headroomA, 26.4);

  const critEv = getFeederLoadState(385, 400, FEEDER_THRESHOLDS);
  assert.equal(critEv.status, 'CRITICAL');

  const overloadEv = getFeederLoadState(410, 400, FEEDER_THRESHOLDS);
  assert.equal(overloadEv.status, 'OVERLOAD');
  assert.equal(overloadEv.isOverload, true);
});

test('getTransformerTempState enforces 30/60/75°C thresholds', () => {
  assert.equal(getTransformerTempState(30).status, 'NORMAL');
  assert.equal(getTransformerTempState(54.5).status, 'NORMAL');
  assert.equal(getTransformerTempState(60).status, 'WARNING');
  assert.equal(getTransformerTempState(62.7).status, 'WARNING');
  assert.equal(getTransformerTempState(75).status, 'CRITICAL');
});

test('checkVehiclePortCompatibility uses actual substation feeder headroom under 400A', () => {
  const compat = checkVehiclePortCompatibility({
    vehicle: {
      id: 'nexon-ev',
      manufacturer: 'Tata Motors',
      model: 'Nexon EV',
      batteryCapacityKwh: 45,
      supportedConnectors: ['CCS2'],
      maxDcPowerKw: 60,
      maxAcPowerKw: 7.2
    },
    slot: { id: 'BAY-01', connector: 'CCS2 60kW', status: 'AVAILABLE' },
    stationMaxPowerKw: 60,
    substationFeeder: {
      substationId: 'SCADA-NODE-08',
      feederLimitA: 400,
      feederCapKw: 256.95,
      feederCurrentA: 373.6,
      headroomKw: 16.95
    },
    priority: 'FLEXIBLE'
  });
  assert.equal(compat.compatible, true);
  assert.equal(compat.effectivePowerKw, 60);
  assert.equal(compat.expectedFeederPowerKw, 16.95);
  assert.equal(compat.isFeederLimited, true);
});

test('getStationStatus distinguishes idle stations under global stress from curtailed stations', () => {
  const idleStation = {
    id: 'station-02',
    status: 'ONLINE',
    totalSlots: 8,
    slots: [
      { id: 'BAY-01', status: 'AVAILABLE' },
      { id: 'BAY-02', status: 'AVAILABLE' }
    ]
  };
  const activeStation = {
    id: 'station-01',
    status: 'ONLINE',
    totalSlots: 8,
    slots: [
      { id: 'BAY-01', status: 'CHARGING' },
      { id: 'BAY-02', status: 'CHARGING' }
    ]
  };

  // Global stress triggers action=THROTTLE_POWER, but station-02 has 0 dynamic sessions
  const emptyAllocMap = new Map();
  const idleStressedSummary = { action: 'THROTTLE_POWER', thresholdState: 'NORMAL' };
  assert.equal(getStationStatus(idleStation, false, idleStressedSummary, emptyAllocMap).label, 'ONLINE');

  // Feeder WARNING/CRITICAL without local throttled sessions preserves WARNING/CRITICAL
  assert.equal(
    getStationStatus(idleStation, true, { action: 'THROTTLE_POWER', thresholdState: 'WARNING' }, emptyAllocMap).label,
    'WARNING'
  );
  assert.equal(
    getStationStatus(idleStation, true, { action: 'THROTTLE_POWER', thresholdState: 'CRITICAL' }, emptyAllocMap).label,
    'CRITICAL'
  );

  // Station with genuinely throttled dynamic session => THROTTLED
  const throttledMap = new Map([
    ['station-01:BAY-01', { status: 'THROTTLED', allocatedPowerKw: 22.5 }]
  ]);
  assert.equal(
    getStationStatus(activeStation, true, idleStressedSummary, throttledMap).label,
    'THROTTLED'
  );

  // Station with genuinely paused dynamic sessions => PAUSED LOAD
  const pausedMap = new Map([
    ['station-01:BAY-01', { status: 'PAUSED', allocatedPowerKw: 0 }]
  ]);
  assert.equal(
    getStationStatus(activeStation, true, idleStressedSummary, pausedMap).label,
    'PAUSED LOAD'
  );

  // Normal active station without stress or curtailment => ONLINE
  const normalMap = new Map([
    ['station-01:BAY-01', { status: 'ACTIVE', allocatedPowerKw: 60 }]
  ]);
  assert.equal(
    getStationStatus(activeStation, false, { action: 'NORMAL', thresholdState: 'NORMAL' }, normalMap).label,
    'ONLINE'
  );

  // OFFLINE and FAULT retain precedence over stress and allocations
  assert.equal(
    getStationStatus({ ...activeStation, status: 'OFFLINE' }, true, { thresholdState: 'OVERLOAD' }, throttledMap).label,
    'OFFLINE'
  );
  assert.equal(
    getStationStatus({ ...activeStation, status: 'FAULT' }, true, { thresholdState: 'OVERLOAD' }, throttledMap).label,
    'FAULT'
  );
});

test('formatVehicleRegistration handles valid plates and missing/placeholder inputs safely', () => {
  assert.equal(formatVehicleRegistration('MH-01-EV-9001'), 'MH-01-EV-9001');
  assert.equal(formatVehicleRegistration('  MH-12-AB-1234  '), 'MH-12-AB-1234');
  assert.equal(formatVehicleRegistration(''), null);
  assert.equal(formatVehicleRegistration('   '), null);
  assert.equal(formatVehicleRegistration('undefined'), null);
  assert.equal(formatVehicleRegistration('null'), null);
  assert.equal(formatVehicleRegistration(null), null);
  assert.equal(formatVehicleRegistration(undefined), null);
});

test('formatSessionStartTime converts ISO timestamps and guards null/invalid values', () => {
  const formattedIso = formatSessionStartTime('2026-12-03T09:17:06.971Z');
  assert.equal(typeof formattedIso, 'string');
  assert.ok(formattedIso.length > 0 && formattedIso !== '—');
  assert.equal(formattedIso.includes('T09:17:06.971Z'), false);

  assert.equal(formatSessionStartTime('02:47 PM'), '02:47 PM');
  assert.equal(formatSessionStartTime(null), '—');
  assert.equal(formatSessionStartTime(undefined), '—');
  assert.equal(formatSessionStartTime(''), '—');
  assert.equal(formatSessionStartTime('not-a-timestamp'), '—');
});
