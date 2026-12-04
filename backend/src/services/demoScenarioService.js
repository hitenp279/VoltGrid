const { withTransaction } = require('../database/postgres');
const { syncStationSlotCounts, deriveQueueStatus } = require('../database/sessionHelpers');
const gridLoadManager = require('./gridLoadManager');

const VALID_SCENARIOS = new Set(['OFF', 'NORMAL', 'PEAK']);

/**
 * Controlled additional fast-charging sessions activated ONLY during PEAK demo scenario.
 * Uses currently AVAILABLE bays and marks rows strictly as spec_verification_status = 'DEMO_SCENARIO'
 * so they remain idempotent, cleanable, and distinct from real driver sessions and DEMO_SEEDED baseline.
 */
const DEMO_PEAK_SESSIONS = [
  {
    stationId: 'station-03',
    slotId: 'BAY-03',
    vehicleName: 'Mercedes EQS 580 (Demo)',
    priority: 'HIGH',
    requestedPowerKw: 52.0,
    vehicleMaxKw: 60.0,
    batteryCapacityKwh: 107.8,
    startSocPct: 34,
    targetPct: 85,
    departureTime: '09:30 PM',
    connector: 'CCS2 60kW'
  },
  {
    stationId: 'station-02',
    slotId: 'BAY-01',
    vehicleName: 'Hyundai IONIQ 6 (Demo)',
    priority: 'HIGH',
    requestedPowerKw: 55.0,
    vehicleMaxKw: 60.0,
    batteryCapacityKwh: 77.4,
    startSocPct: 41,
    targetPct: 90,
    departureTime: '09:45 PM',
    connector: 'CCS2 60kW'
  },
  {
    stationId: 'station-02',
    slotId: 'BAY-03',
    vehicleName: 'Kia EV9 AWD (Demo)',
    priority: 'NORMAL',
    requestedPowerKw: 60.0,
    vehicleMaxKw: 60.0,
    batteryCapacityKwh: 99.8,
    startSocPct: 29,
    targetPct: 80,
    departureTime: '10:00 PM',
    connector: 'CCS2 60kW'
  },
  {
    stationId: 'station-01',
    slotId: 'BAY-03',
    vehicleName: 'BYD Seal Performance (Demo)',
    priority: 'NORMAL',
    requestedPowerKw: 50.0,
    vehicleMaxKw: 60.0,
    batteryCapacityKwh: 82.5,
    startSocPct: 46,
    targetPct: 85,
    departureTime: '09:15 PM',
    connector: 'CCS2 60kW'
  }
];

function normalizeScenario(raw) {
  const upper = String(raw || 'NORMAL').trim().toUpperCase();
  return VALID_SCENARIOS.has(upper) ? upper : 'NORMAL';
}

async function deactivatePeakScenarioSessions(client) {
  const activeScenario = await client.query(
    `SELECT id, station_id, slot_id
     FROM charging_sessions
     WHERE is_active = TRUE AND spec_verification_status = 'DEMO_SCENARIO'
     FOR UPDATE`
  );
  if (activeScenario.rows.length === 0) {
    return 0;
  }

  const affectedStations = new Set();
  for (const row of activeScenario.rows) {
    await client.query(
      `UPDATE charging_sessions
       SET is_active = FALSE,
           status = 'STOPPED',
           current_power_kw = 0,
           ended_at = NOW()
       WHERE id = $1`,
      [row.id]
    );
    await client.query(
      `UPDATE station_slots
       SET status = 'AVAILABLE',
           vehicle = NULL,
           battery_pct = NULL,
           allocated_power_kw = 0,
           priority = NULL,
           departure_time = NULL,
           updated_at = NOW()
       WHERE station_id = $1 AND id = $2 AND status = 'OCCUPIED'`,
      [row.station_id, row.slot_id]
    );
    await client.query(
      `DELETE FROM ev_queue WHERE station_id = $1 AND slot_id = $2`,
      [row.station_id, row.slot_id]
    );
    affectedStations.add(row.station_id);
  }

  for (const stId of affectedStations) {
    await syncStationSlotCounts(client, stId);
  }
  return activeScenario.rows.length;
}

async function restoreDemoSeededNominalState(client) {
  const demoSeeded = await client.query(
    `SELECT id, station_id, slot_id, nominal_power_kw, priority
     FROM charging_sessions
     WHERE is_active = TRUE AND spec_verification_status = 'DEMO_SEEDED'
     FOR UPDATE`
  );
  for (const row of demoSeeded.rows) {
    await client.query(
      `UPDATE charging_sessions
       SET grid_allocated_kw = nominal_power_kw,
           current_power_kw = nominal_power_kw,
           status = 'CHARGING',
           pause_reason = NULL
       WHERE id = $1`,
      [row.id]
    );
    await client.query(
      `UPDATE station_slots
       SET allocated_power_kw = $1,
           updated_at = NOW()
       WHERE station_id = $2 AND id = $3 AND status = 'OCCUPIED'`,
      [row.nominal_power_kw, row.station_id, row.slot_id]
    );
    await client.query(
      `UPDATE ev_queue
       SET current_power_kw = $1,
           throttled = FALSE,
           status = $2,
           updated_at = NOW()
       WHERE station_id = $3 AND slot_id = $4`,
      [row.nominal_power_kw, deriveQueueStatus(row.priority, false), row.station_id, row.slot_id]
    );
  }
}

async function ensurePeakScenarioSessions(client, { isStressSimulated = false, loggerFn = null } = {}) {
  const affectedStations = new Set();

  for (const spec of DEMO_PEAK_SESSIONS) {
    const existing = await client.query(
      `SELECT id FROM charging_sessions
       WHERE station_id = $1 AND slot_id = $2 AND is_active = TRUE
       LIMIT 1`,
      [spec.stationId, spec.slotId]
    );
    if (existing.rows.length > 0) {
      continue;
    }

    const stRes = await client.query(
      `SELECT id, substation_id, pricing_per_kwh FROM stations WHERE id = $1`,
      [spec.stationId]
    );
    const station = stRes.rows[0];
    if (!station) continue;

    const admission = await gridLoadManager.admitNewSessionOnSubstation(client, {
      stationId: spec.stationId,
      substationId: station.substation_id,
      candidateSession: {
        slot_id: spec.slotId,
        vehicle_name: spec.vehicleName,
        priority: spec.priority,
        requested_power_kw: spec.requestedPowerKw,
        vehicle_max_kw: spec.vehicleMaxKw,
        nominal_power_kw: spec.requestedPowerKw
      },
      isStressSimulated,
      includeDemoSeeded: true,
      loggerFn
    });

    if (!admission.admitted) {
      continue;
    }

    const { portMaxKw, candidateAllocation } = admission;
    await client.query(
      `INSERT INTO charging_sessions (
        user_uid, station_id, slot_id, vehicle_id, vehicle_name,
        is_custom_vehicle, spec_verification_status, battery_capacity_kwh,
        start_soc_pct, battery_pct, target_pct, energy_delivered_kwh,
        requested_power_kw, vehicle_max_kw, port_max_kw, grid_allocated_kw,
        min_viable_power_kw, pause_reason,
        nominal_power_kw, current_power_kw, priority, departure_time,
        duration_seconds, estimated_minutes_remaining, connector,
        pricing_per_kwh, cost_sofar, status, is_active
      ) VALUES (
        NULL, $1, $2, 'DEMO_SCENARIO', $3,
        FALSE, 'DEMO_SCENARIO', $4,
        $5, $5, $6, 0,
        $7, $8, $9, $10,
        $11, NULL,
        $12, $13, $14, $15,
        0, 40, $16,
        $17, 0, $18, TRUE
      )`,
      [
        spec.stationId,
        spec.slotId,
        spec.vehicleName,
        spec.batteryCapacityKwh,
        spec.startSocPct,
        spec.targetPct,
        spec.requestedPowerKw,
        spec.vehicleMaxKw,
        portMaxKw,
        candidateAllocation.gridAllocatedKw,
        candidateAllocation.minViablePowerKw,
        candidateAllocation.desiredKw,
        candidateAllocation.deliveredPowerKw,
        spec.priority,
        spec.departureTime,
        spec.connector,
        station.pricing_per_kwh,
        candidateAllocation.status
      ]
    );

    await client.query(
      `UPDATE station_slots
       SET status = 'OCCUPIED',
           vehicle = $1,
           battery_pct = $2,
           allocated_power_kw = $3,
           priority = $4,
           departure_time = $5,
           updated_at = NOW()
       WHERE station_id = $6 AND id = $7`,
      [
        spec.vehicleName,
        spec.startSocPct,
        candidateAllocation.deliveredPowerKw,
        spec.priority,
        spec.departureTime,
        spec.stationId,
        spec.slotId
      ]
    );

    await client.query(
      `DELETE FROM ev_queue WHERE station_id = $1 AND slot_id = $2`,
      [spec.stationId, spec.slotId]
    );
    await client.query(
      `INSERT INTO ev_queue (
        id, station_id, slot_id, vehicle_name, license_plate,
        battery_pct, target_pct, departure_time, time_remaining_minutes,
        priority, priority_reason, nominal_power_kw, current_power_kw,
        throttled, status, connector
      ) VALUES (
        $1, $2, $3, $4, NULL,
        $5, $6, $7, 40,
        $8, $9, $10, $11,
        $12, $13, $14
      )`,
      [
        `DEMO_${spec.stationId}_${spec.slotId}`,
        spec.stationId,
        spec.slotId,
        spec.vehicleName,
        spec.startSocPct,
        spec.targetPct,
        spec.departureTime,
        spec.priority,
        'DEMO SCENARIO ACTIVE',
        candidateAllocation.desiredKw,
        candidateAllocation.deliveredPowerKw,
        candidateAllocation.status === 'THROTTLED' || candidateAllocation.status === 'PAUSED',
        deriveQueueStatus(spec.priority, candidateAllocation.status === 'THROTTLED'),
        spec.connector
      ]
    );
    affectedStations.add(spec.stationId);
  }

  for (const stId of affectedStations) {
    await syncStationSlotCounts(client, stId);
  }
}

/**
 * Advance energy_delivered_kwh and battery_pct monotonically on active demo sessions
 * proportionally to actual delivered kW (ΔE = P * Δt), preserving physical consistency.
 */
async function advanceDemoSessionProgress(client, elapsedSeconds = 3) {
  const safeDt = Math.max(0.5, Math.min(30, Number(elapsedSeconds) || 3));
  const hours = safeDt / 3600;

  const res = await client.query(
    `SELECT id, station_id, slot_id, current_power_kw, battery_capacity_kwh, battery_pct, target_pct, energy_delivered_kwh
     FROM charging_sessions
     WHERE is_active = TRUE
       AND spec_verification_status IN ('DEMO_SEEDED', 'DEMO_SCENARIO')
       AND status IN ('CHARGING', 'THROTTLED')
       AND COALESCE(current_power_kw, 0) > 0`
  );

  for (const row of res.rows) {
    const powerKw = Number(row.current_power_kw || 0);
    if (powerKw <= 0) continue;
    const deltaKwh = Number((powerKw * hours).toFixed(4));
    const capKwh = Math.max(40, Number(row.battery_capacity_kwh || 65));
    const curSoc = Number(row.battery_pct ?? 50);
    const maxSoc = Math.min(95, Number(row.target_pct ?? 95));
    const nextSocRaw = curSoc + (deltaKwh / capKwh) * 100;
    const nextSoc = Math.min(maxSoc, Number(nextSocRaw.toFixed(2)));
    const nextEnergy = Number((Number(row.energy_delivered_kwh || 0) + deltaKwh).toFixed(3));
    const nextDuration = Math.round(safeDt);

    await client.query(
      `UPDATE charging_sessions
       SET energy_delivered_kwh = $1,
           battery_pct = $2,
           duration_seconds = COALESCE(duration_seconds, 0) + $3
       WHERE id = $4`,
      [nextEnergy, Math.round(nextSoc), nextDuration, row.id]
    );
    await client.query(
      `UPDATE station_slots
       SET battery_pct = $1,
           updated_at = NOW()
       WHERE station_id = $2 AND id = $3 AND status = 'OCCUPIED'`,
      [Math.round(nextSoc), row.station_id, row.slot_id]
    );
    await client.query(
      `UPDATE ev_queue
       SET battery_pct = $1,
           updated_at = NOW()
       WHERE station_id = $2 AND slot_id = $3`,
      [Math.round(nextSoc), row.station_id, row.slot_id]
    );
  }
}

async function applyDemoScenario(scenarioInput, { isStressSimulated = false, loggerFn = null } = {}) {
  const scenario = normalizeScenario(scenarioInput);
  const demoMode = scenario !== 'OFF';

  return withTransaction(async (client) => {
    if (scenario === 'OFF') {
      await deactivatePeakScenarioSessions(client);
      await restoreDemoSeededNominalState(client);
      const summaries = await gridLoadManager.rebalanceAllSubstations(client, {
        isStressSimulated,
        includeDemoSeeded: false,
        loggerFn
      });
      return { demoMode: false, demoScenario: 'OFF', summaries };
    }

    if (scenario === 'NORMAL') {
      await deactivatePeakScenarioSessions(client);
    } else if (scenario === 'PEAK') {
      await ensurePeakScenarioSessions(client, { isStressSimulated, loggerFn });
    }

    const summaries = await gridLoadManager.rebalanceAllSubstations(client, {
      isStressSimulated,
      includeDemoSeeded: true,
      loggerFn
    });

    return { demoMode, demoScenario: scenario, summaries };
  });
}

module.exports = {
  DEMO_PEAK_SESSIONS,
  normalizeScenario,
  applyDemoScenario,
  advanceDemoSessionProgress
};
