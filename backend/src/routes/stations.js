const express = require('express');
const { query, withTransaction } = require('../database/postgres');
const {
  mapStationRow,
  mapActiveSessionRow,
  toNullableNumber,
  formatKw
} = require('../database/mappers');
const { syncStationSlotCounts, deriveQueueStatus } = require('../database/sessionHelpers');
const telemetrySimulator = require('../services/telemetrySimulator');
const gridLoadManager = require('../services/gridLoadManager');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
const VALID_PRIORITIES = new Set(['URGENT', 'HIGH', 'NORMAL', 'FLEXIBLE']);

// GET /api/stations - List all stations with bays
router.get('/', async (req, res) => {
  try {
    const [stationsRes, slotsRes] = await Promise.all([
      query('SELECT * FROM stations ORDER BY id ASC'),
      query('SELECT * FROM station_slots ORDER BY station_id ASC, id ASC')
    ]);

    const slotsByStation = new Map();
    for (const sl of slotsRes.rows) {
      const arr = slotsByStation.get(sl.station_id) || [];
      arr.push(sl);
      slotsByStation.set(sl.station_id, arr);
    }

    const payload = stationsRes.rows.map((st) =>
      mapStationRow(st, slotsByStation.get(st.id) || [])
    );
    return res.json(payload);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/stations/:id - Single station detail
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const stationRes = await query('SELECT * FROM stations WHERE id = $1', [id]);
    if (stationRes.rows.length === 0) {
      return res.status(404).json({ error: 'Station not found' });
    }

    const slotsRes = await query(
      'SELECT * FROM station_slots WHERE station_id = $1 ORDER BY id ASC',
      [id]
    );
    return res.json(mapStationRow(stationRes.rows[0], slotsRes.rows));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/stations/:id/slots/:slotId/session - Authenticated driver starts charging under substation feeder control
async function handleStartStationSession(req, res) {
  const { id: stationId, slotId } = req.params;
  const body = req.body || {};
  const verifiedUid = req.user.uid;

  const vehicleName =
    body.vehicleName && String(body.vehicleName).trim()
      ? String(body.vehicleName).trim()
      : 'Tesla Model Y Dual Motor';
  const priority = String(body.priority || 'NORMAL').toUpperCase();
  if (!VALID_PRIORITIES.has(priority)) {
    return res.status(400).json({ error: 'Invalid priority tier' });
  }
  const departureTime =
    body.departureTime && String(body.departureTime).trim()
      ? String(body.departureTime).trim()
      : '08:00 AM';

  const providedStartSoc = toNullableNumber(body.startSocPct ?? body.batteryPct);
  const startSocPct = providedStartSoc !== null ? providedStartSoc : 52;
  if (startSocPct < 0 || startSocPct >= 100) {
    return res.status(400).json({ error: 'startSocPct must be >= 0 and < 100' });
  }

  const providedTargetPct = toNullableNumber(body.targetPct);
  const targetPct = providedTargetPct !== null ? providedTargetPct : 100;
  if (targetPct > 100 || targetPct <= startSocPct) {
    return res.status(400).json({ error: 'targetPct must be > startSocPct and <= 100' });
  }

  const batteryCapacityKwh = toNullableNumber(body.batteryCapacityKwh);
  const vehicleMaxKw = toNullableNumber(body.vehicleMaxKw);
  const requestedPowerKw = toNullableNumber(body.requestedPowerKw);
  const nominalOverrideKw = toNullableNumber(body.nominalPowerKw);
  const minViablePowerKw = toNullableNumber(body.minViablePowerKw);

  if (minViablePowerKw !== null && minViablePowerKw < 0) {
    return res.status(400).json({ error: 'minViablePowerKw cannot be negative' });
  }

  const hasRawUserUid = body.userUid !== undefined && body.userUid !== null;
  const userUid = hasRawUserUid ? String(body.userUid).trim() : null;
  if (hasRawUserUid && !userUid) {
    return res.status(400).json({
      error: 'userUid must be a non-empty string when provided',
      code: 'INVALID_USER_UID'
    });
  }
  if (userUid !== null && userUid !== verifiedUid) {
    return res.status(403).json({
      error: 'userUid does not match authenticated user identity.',
      code: 'USER_UID_MISMATCH'
    });
  }
  const vehicleId = body.vehicleId ? String(body.vehicleId) : null;
  const isCustomVehicle = Boolean(body.isCustomVehicle);
  const specVerificationStatus =
    body.specVerificationStatus && String(body.specVerificationStatus) !== 'DEMO_SEEDED'
      ? String(body.specVerificationStatus)
      : null;

  try {
    const result = await withTransaction(async (client) => {
      const stationLookup = await client.query(
        'SELECT id, substation_id FROM stations WHERE id = $1',
        [stationId]
      );
      if (stationLookup.rows.length === 0) {
        return { errorStatus: 404, error: 'Station not found' };
      }
      const { substation_id: substationId } = stationLookup.rows[0];

      const userLookup = await client.query(
        'SELECT uid FROM users WHERE uid = $1',
        [verifiedUid]
      );
      if (userLookup.rows.length === 0) {
        return {
          errorStatus: 404,
          errorCode: 'USER_PROFILE_MISSING',
          error: `User profile for uid "${verifiedUid}" was not found in PostgreSQL. Sync user profile via POST /api/users/profile before starting a charging session.`
        };
      }

      const admission = await gridLoadManager.admitNewSessionOnSubstation(client, {
        stationId,
        substationId,
        candidateSession: {
          slot_id: slotId,
          vehicle_name: vehicleName,
          priority,
          requested_power_kw: requestedPowerKw,
          vehicle_max_kw: vehicleMaxKw,
          nominal_power_kw: nominalOverrideKw ?? (priority === 'FLEXIBLE' ? 3.6 : 7.2),
          min_viable_power_kw: minViablePowerKw
        },
        isStressSimulated: telemetrySimulator.isStressSimulated,
        includeDemoSeeded: telemetrySimulator.isDemoModeActive(),
        loggerFn: telemetrySimulator.logEvent.bind(telemetrySimulator)
      });

      if (!admission.admitted) {
        return {
          errorStatus: admission.errorStatus || 409,
          error: admission.reason,
          feeder: admission.feederSummary || null
        };
      }

      const { station, slot, portMaxKw, candidateAllocation, feederSummary } = admission;
      const desiredKw = candidateAllocation.desiredKw;
      const gridAllocatedKw = candidateAllocation.gridAllocatedKw;
      const deliveredKw = candidateAllocation.deliveredPowerKw;
      const sessionStatus = candidateAllocation.status;

      const estimatedMinutesRemaining =
        toNullableNumber(body.estimatedMinutesRemaining) !== null
          ? Math.max(0, Math.round(Number(body.estimatedMinutesRemaining)))
          : 45;

      const sessionRes = await client.query(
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
          $1, $2, $3, $4, $5,
          $6, $7, $8,
          $9, $10, $11, 0,
          $12, $13, $14, $15,
          $16, NULL,
          $17, $18, $19, $20,
          0, $21, $22,
          $23, 0, $24, TRUE
        )
        RETURNING *`,
        [
          verifiedUid,
          stationId,
          slotId,
          vehicleId,
          vehicleName,
          isCustomVehicle,
          specVerificationStatus,
          batteryCapacityKwh,
          startSocPct,
          startSocPct,
          targetPct,
          requestedPowerKw,
          vehicleMaxKw,
          portMaxKw,
          gridAllocatedKw,
          candidateAllocation.minViablePowerKw,
          desiredKw,
          deliveredKw,
          priority,
          departureTime,
          estimatedMinutesRemaining,
          slot.connector,
          station.pricing_per_kwh,
          sessionStatus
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
        [vehicleName, startSocPct, deliveredKw, priority, departureTime, stationId, slotId]
      );

      await syncStationSlotCounts(client, stationId);

      const isThrottled = sessionStatus === 'THROTTLED' || sessionStatus === 'PAUSED';
      const queueStatus =
        sessionStatus === 'PAUSED'
          ? 'QUEUED'
          : deriveQueueStatus(priority, sessionStatus === 'THROTTLED');

      await client.query(
        'DELETE FROM ev_queue WHERE station_id = $1 AND slot_id = $2',
        [stationId, slotId]
      );
      const queueId = `${stationId}_${slotId}`;
      await client.query(
        `INSERT INTO ev_queue (
          id, station_id, slot_id, vehicle_name, license_plate,
          battery_pct, target_pct, departure_time, time_remaining_minutes,
          priority, priority_reason, nominal_power_kw, current_power_kw,
          throttled, status, connector
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13,
          $14, $15, $16
        )
        ON CONFLICT (id) DO UPDATE
        SET station_id = EXCLUDED.station_id,
            slot_id = EXCLUDED.slot_id,
            vehicle_name = EXCLUDED.vehicle_name,
            battery_pct = EXCLUDED.battery_pct,
            target_pct = EXCLUDED.target_pct,
            departure_time = EXCLUDED.departure_time,
            time_remaining_minutes = EXCLUDED.time_remaining_minutes,
            priority = EXCLUDED.priority,
            priority_reason = EXCLUDED.priority_reason,
            nominal_power_kw = EXCLUDED.nominal_power_kw,
            current_power_kw = EXCLUDED.current_power_kw,
            throttled = EXCLUDED.throttled,
            status = EXCLUDED.status,
            connector = EXCLUDED.connector,
            updated_at = NOW()`,
        [
          queueId,
          stationId,
          slotId,
          vehicleName,
          null,
          startSocPct,
          targetPct,
          departureTime,
          estimatedMinutesRemaining,
          priority,
          priority === 'FLEXIBLE'
            ? `Driver selected FLEXIBLE profile; eligible for grid relief curtailment under ${gridLoadManager.ELECTRICAL_MODEL.feederLimitA}A substation envelope.`
            : `Active driver session with protected priority tier under ${gridLoadManager.ELECTRICAL_MODEL.feederLimitA}A substation envelope.`,
          desiredKw,
          deliveredKw,
          isThrottled,
          queueStatus,
          slot.connector
        ]
      );

      await telemetrySimulator.logEvent(
        `Session admitted on ${substationId}: ${vehicleName} at ${station.name} (${slotId}) — requested ${desiredKw} kW, allocated ${deliveredKw} kW (${priority}, feeder ${feederSummary.feederCurrentA}A/${feederSummary.feederLimitA}A)`,
        'INFO',
        'Grid Load Management Engine',
        client
      );

      // Update live summary including newly inserted row cleanly
      const updatedFeederSummary = await gridLoadManager.rebalanceSubstation(client, {
        substationId,
        isStressSimulated: telemetrySimulator.isStressSimulated,
        includeDemoSeeded: telemetrySimulator.isDemoModeActive(),
        loggerFn: null
      });
      await telemetrySimulator.recordSubstationTransition([updatedFeederSummary], client);

      const finalSessRes = await client.query(
        'SELECT * FROM charging_sessions WHERE id = $1',
        [sessionRes.rows[0].id]
      );
      const sessionRow = {
        ...finalSessRes.rows[0],
        station_name: station.name,
        substation_id: station.substation_id
      };
      const finalAlloc = (updatedFeederSummary.activeAllocations || []).find(
        (a) => a.sessionId === sessionRow.id
      );

      return {
        errorStatus: null,
        session: mapActiveSessionRow(sessionRow, updatedFeederSummary.action, {
          substationId: station.substation_id,
          feederCapKw: updatedFeederSummary.feederCapKw,
          allocationMode: finalAlloc?.allocationMode ?? candidateAllocation.allocationMode,
          limitReason: finalAlloc?.limitReason ?? candidateAllocation.limitReason ?? null
        }),
        currentKw: Number(finalSessRes.rows[0].current_power_kw),
        feeder: updatedFeederSummary
      };
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({
        error: result.error,
        ...(result.errorCode ? { code: result.errorCode } : {}),
        ...(result.feeder ? { feeder: result.feeder } : {})
      });
    }

    return res.json({
      success: true,
      sessionId: result.session.id,
      stationId,
      slotId,
      vehicleName,
      priority,
      allocatedPower: formatKw(result.currentKw),
      allocatedPowerKw: result.currentKw,
      status: 'OCCUPIED',
      session: result.session,
      feeder: result.feeder
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        error: `Bay ${slotId} at station ${stationId} already has an active charging session`
      });
    }
    if (err.code === '23503') {
      if (err.constraint === 'charging_sessions_user_uid_fkey') {
        return res.status(404).json({
          error: 'User profile not found in PostgreSQL. Sync user profile via POST /api/users/profile before starting a charging session.',
          code: 'USER_PROFILE_MISSING'
        });
      }
      return res.status(400).json({ error: err.message, code: 'FOREIGN_KEY_VIOLATION' });
    }
    return res.status(500).json({ error: err.message });
  }
}

router.post('/:id/slots/:slotId/session', requireAuth, handleStartStationSession);

// POST /api/stations/:id/slots/:slotId/stop - Owner or admin stops session, releases bay & rebalances peers
async function handleStopStationSession(req, res) {
  const { id: stationId, slotId } = req.params;
  const body = req.body || {};

  try {
    const result = await withTransaction(async (client) => {
      const stationRes = await client.query(
        'SELECT * FROM stations WHERE id = $1 FOR UPDATE',
        [stationId]
      );
      if (stationRes.rows.length === 0) {
        return { errorStatus: 404, error: 'Station not found' };
      }
      const station = stationRes.rows[0];

      const slotRes = await client.query(
        'SELECT * FROM station_slots WHERE station_id = $1 AND id = $2 FOR UPDATE',
        [stationId, slotId]
      );
      if (slotRes.rows.length === 0) {
        return { errorStatus: 404, error: 'Charging bay not found at station' };
      }

      const activeRes = await client.query(
        `SELECT * FROM charging_sessions
         WHERE station_id = $1 AND slot_id = $2 AND is_active = TRUE
         FOR UPDATE`,
        [stationId, slotId]
      );

      if (activeRes.rows.length > 0) {
        const activeRow = activeRes.rows[0];
        const isOwner = Boolean(activeRow.user_uid) && activeRow.user_uid === req.user.uid;
        const isAdmin = req.user.role === 'admin';
        if (!isOwner && !isAdmin) {
          return {
            errorStatus: 403,
            errorCode: 'SESSION_OWNERSHIP_FORBIDDEN',
            error: 'You are not authorized to stop another user\'s charging session.'
          };
        }
      } else if (req.user.role !== 'admin') {
        return {
          errorStatus: 404,
          errorCode: 'NO_ACTIVE_SESSION',
          error: 'No active charging session found at this bay.'
        };
      }

      let closedSession = null;
      if (activeRes.rows.length > 0) {
        const activeRow = activeRes.rows[0];
        const requestedStatus = String(body.status || body.reason || '').toUpperCase();
        const reachedTarget =
          activeRow.status === 'COMPLETED' ||
          requestedStatus === 'COMPLETED' ||
          Number(activeRow.battery_pct) >= Number(activeRow.target_pct);
        const finalStatus = reachedTarget ? 'COMPLETED' : 'STOPPED';

        const closeRes = await client.query(
          `UPDATE charging_sessions
           SET is_active = FALSE,
               ended_at = NOW(),
               grid_allocated_kw = 0,
               current_power_kw = 0,
               estimated_minutes_remaining = 0,
               pause_reason = NULL,
               status = $1
           WHERE id = $2
           RETURNING *`,
          [finalStatus, activeRow.id]
        );
        closedSession = {
          ...closeRes.rows[0],
          station_name: station.name
        };
      }

      await client.query(
        `UPDATE station_slots
         SET status = CASE WHEN status = 'MAINTENANCE' THEN 'MAINTENANCE' ELSE 'AVAILABLE' END,
             vehicle = NULL,
             battery_pct = NULL,
             allocated_power_kw = 0,
             priority = NULL,
             departure_time = NULL,
             updated_at = NOW()
         WHERE station_id = $1 AND id = $2`,
        [stationId, slotId]
      );

      await syncStationSlotCounts(client, stationId);

      await client.query(
        'DELETE FROM ev_queue WHERE station_id = $1 AND slot_id = $2',
        [stationId, slotId]
      );

      await telemetrySimulator.logEvent(
        `Charging session stopped for bay ${slotId} at station ${station.name} (${closedSession ? closedSession.status : 'AVAILABLE'}).`,
        'SUCCESS',
        'EV Dispatcher',
        client
      );

      // Immediately release capacity and restore throttled/paused peers at the same substation
      const feederSummary = await gridLoadManager.rebalanceSubstation(client, {
        substationId: station.substation_id,
        isStressSimulated: telemetrySimulator.isStressSimulated,
        includeDemoSeeded: telemetrySimulator.isDemoModeActive(),
        loggerFn: telemetrySimulator.logEvent.bind(telemetrySimulator)
      });
      await telemetrySimulator.recordSubstationTransition([feederSummary], client);

      return {
        errorStatus: null,
        closedSession,
        feederSummary
      };
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({
        error: result.error,
        ...(result.errorCode ? { code: result.errorCode } : {})
      });
    }

    return res.json({
      success: true,
      stationId,
      slotId,
      status: 'AVAILABLE',
      sessionStatus: result.closedSession ? result.closedSession.status : null,
      session: result.closedSession ? mapActiveSessionRow(result.closedSession) : null,
      feeder: result.feederSummary
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

router.post('/:id/slots/:slotId/stop', requireAuth, handleStopStationSession);

router.handleStartStationSession = handleStartStationSession;
router.handleStopStationSession = handleStopStationSession;

module.exports = router;
