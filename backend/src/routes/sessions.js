const express = require('express');
const { query, withTransaction } = require('../database/postgres');
const {
  mapActiveSessionRow,
  mapSessionHistoryRow,
  toNullableNumber
} = require('../database/mappers');
const { syncStationSlotCounts } = require('../database/sessionHelpers');
const telemetrySimulator = require('../services/telemetrySimulator');
const gridLoadManager = require('../services/gridLoadManager');
const { requireAuth } = require('../middleware/auth');
const stationsRoutes = require('./stations');

const router = express.Router();
const VALID_TERMINAL_STATUSES = new Set(['COMPLETED', 'STOPPED']);
const VALID_ACTIVE_STATUSES = new Set(['CHARGING', 'THROTTLED', 'PAUSED', 'COMPLETED', 'STOPPED']);

function parseDurationToSeconds(durationVal, fallbackSeconds = null) {
  const numDirect = toNullableNumber(durationVal);
  if (numDirect !== null) return Math.max(0, Math.round(numDirect * 60));
  if (!durationVal) return fallbackSeconds;
  const match = String(durationVal).match(/(\d+(?:\.\d+)?)/);
  if (!match) return fallbackSeconds;
  return Math.max(0, Math.round(Number(match[1]) * 60));
}

function parseCostNumber(costVal) {
  if (costVal === null || costVal === undefined) return null;
  if (typeof costVal === 'number') return Number.isFinite(costVal) ? costVal : null;
  const str = String(costVal);
  if (/unavailable/i.test(str)) return null;
  const match = str.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

// GET /api/sessions/history - Authenticated user's completed and stopped session records
router.get('/history', requireAuth, async (req, res) => {
  try {
    if (req.query.userUid !== undefined && String(req.query.userUid).trim() !== req.user.uid) {
      return res.status(403).json({
        error: 'Cannot query charging history for another user.',
        code: 'USER_UID_MISMATCH'
      });
    }
    const result = await query(
      `SELECT cs.*, st.name AS station_name
       FROM charging_sessions cs
       LEFT JOIN stations st ON st.id = cs.station_id
       WHERE cs.is_active = FALSE
         AND cs.user_uid = $1
       ORDER BY COALESCE(cs.ended_at, cs.started_at) DESC, cs.id DESC
       LIMIT 50`,
      [req.user.uid]
    );
    return res.json(result.rows.map(mapSessionHistoryRow));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions/start - Authenticated alias for starting a bay charging session
router.post('/start', requireAuth, async (req, res) => {
  const { stationId, slotId } = req.body || {};
  if (!stationId || !slotId) {
    return res.status(400).json({ error: 'stationId and slotId are required' });
  }
  req.params.id = String(stationId).trim();
  req.params.slotId = String(slotId).trim();
  return stationsRoutes.handleStartStationSession(req, res);
});

// POST /api/sessions/stop - Authenticated alias for stopping a bay charging session
router.post('/stop', requireAuth, async (req, res) => {
  const { stationId, slotId, sessionId } = req.body || {};
  let resolvedStationId = stationId ? String(stationId).trim() : null;
  let resolvedSlotId = slotId ? String(slotId).trim() : null;

  if ((!resolvedStationId || !resolvedSlotId) && sessionId) {
    try {
      const sessRes = await query(
        'SELECT station_id, slot_id, user_uid FROM charging_sessions WHERE id = $1',
        [String(sessionId).trim()]
      );
      if (sessRes.rows.length === 0) {
        return res.status(404).json({ error: 'Session not found', code: 'NO_ACTIVE_SESSION' });
      }
      const sessRow = sessRes.rows[0];
      if (sessRow.user_uid !== req.user.uid && req.user.role !== 'admin') {
        return res.status(403).json({
          error: 'You are not authorized to stop another user\'s charging session.',
          code: 'SESSION_OWNERSHIP_FORBIDDEN'
        });
      }
      resolvedStationId = sessRow.station_id;
      resolvedSlotId = sessRow.slot_id;
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (!resolvedStationId || !resolvedSlotId) {
    return res.status(400).json({ error: 'stationId and slotId (or sessionId) are required' });
  }

  req.params.id = resolvedStationId;
  req.params.slotId = resolvedSlotId;
  return stationsRoutes.handleStopStationSession(req, res);
});

// POST /api/sessions/history - Correlate & finalize authenticated user's session metrics
router.post('/history', requireAuth, async (req, res) => {
  const body = req.body || {};
  if (body.userUid !== undefined && body.userUid !== null && String(body.userUid).trim() !== req.user.uid) {
    return res.status(403).json({
      error: 'userUid does not match authenticated user identity.',
      code: 'USER_UID_MISMATCH'
    });
  }
  const {
    stationId,
    stationName,
    bayId,
    vehicle,
    energyDeliveredKwh,
    duration,
    durationSeconds,
    cost,
    costSoFar,
    priorityTier,
    status
  } = body;

  if ((!stationId && !stationName) || !bayId) {
    return res.status(400).json({ error: 'stationId or stationName, and bayId are required' });
  }

  const parsedEnergy = energyDeliveredKwh !== undefined ? toNullableNumber(energyDeliveredKwh) : null;
  if (parsedEnergy !== null && parsedEnergy < 0) {
    return res.status(400).json({ error: 'energyDeliveredKwh cannot be negative' });
  }

  const parsedDurationSec =
    durationSeconds !== undefined && durationSeconds !== null
      ? Math.max(0, Math.round(Number(durationSeconds)))
      : parseDurationToSeconds(duration, null);
  if (parsedDurationSec !== null && (Number.isNaN(parsedDurationSec) || parsedDurationSec < 0)) {
    return res.status(400).json({ error: 'durationSeconds must be a non-negative integer' });
  }

  const parsedCost =
    costSoFar !== undefined && costSoFar !== null
      ? toNullableNumber(costSoFar)
      : parseCostNumber(cost);
  if (parsedCost !== null && parsedCost < 0) {
    return res.status(400).json({ error: 'costSoFar cannot be negative' });
  }

  try {
    const result = await withTransaction(async (client) => {
      const stationRes = stationId
        ? await client.query('SELECT * FROM stations WHERE id = $1', [stationId])
        : await client.query('SELECT * FROM stations WHERE LOWER(name) = LOWER($1) LIMIT 1', [stationName]);

      if (stationRes.rows.length === 0) {
        return { errorStatus: 404, error: 'Station not found for history record' };
      }
      const station = stationRes.rows[0];

      const slotRes = await client.query(
        'SELECT * FROM station_slots WHERE station_id = $1 AND id = $2 FOR UPDATE',
        [station.id, bayId]
      );
      if (slotRes.rows.length === 0) {
        return { errorStatus: 404, error: `Bay ${bayId} not found at station ${station.id}` };
      }
      const slot = slotRes.rows[0];

      // 1. Check active session first, otherwise most recently closed session on the same bay
      const matchRes = await client.query(
        `SELECT * FROM charging_sessions
         WHERE station_id = $1
           AND slot_id = $2
           AND (
             is_active = TRUE
             OR (is_active = FALSE AND ended_at >= NOW() - INTERVAL '10 minutes')
           )
         ORDER BY is_active DESC, COALESCE(ended_at, started_at) DESC
         LIMIT 1
         FOR UPDATE`,
        [station.id, bayId]
      );

      if (matchRes.rows.length > 0) {
        const existing = matchRes.rows[0];
        const isOwner = Boolean(existing.user_uid) && existing.user_uid === req.user.uid;
        const isAdmin = req.user.role === 'admin';
        if (!isOwner && !isAdmin) {
          return {
            errorStatus: 403,
            errorCode: 'SESSION_OWNERSHIP_FORBIDDEN',
            error: 'You are not authorized to finalize or alter another user\'s charging session.'
          };
        }
        const reqUpperStatus = status ? String(status).toUpperCase() : null;
        let nextStatus = existing.status;

        if (existing.is_active) {
          if (reqUpperStatus && VALID_TERMINAL_STATUSES.has(reqUpperStatus)) {
            nextStatus = reqUpperStatus;
          } else {
            nextStatus = Number(existing.battery_pct) >= Number(existing.target_pct) ? 'COMPLETED' : 'STOPPED';
          }
        } else if (!VALID_TERMINAL_STATUSES.has(existing.status)) {
          nextStatus = reqUpperStatus && VALID_TERMINAL_STATUSES.has(reqUpperStatus) ? reqUpperStatus : 'STOPPED';
        }

        const updatedRes = await client.query(
          `UPDATE charging_sessions
           SET energy_delivered_kwh = COALESCE($1, energy_delivered_kwh),
               duration_seconds = GREATEST(duration_seconds, COALESCE($2, 0)),
               cost_sofar = COALESCE($3, cost_sofar),
               status = $4,
               is_active = FALSE,
               ended_at = COALESCE(ended_at, NOW()),
               current_power_kw = 0,
               estimated_minutes_remaining = 0
           WHERE id = $5
           RETURNING *`,
          [parsedEnergy, parsedDurationSec, parsedCost, nextStatus, existing.id]
        );

        if (existing.is_active) {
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
            [station.id, bayId]
          );
          await syncStationSlotCounts(client, station.id);
          await client.query(
            'DELETE FROM ev_queue WHERE station_id = $1 AND slot_id = $2',
            [station.id, bayId]
          );

          const feederSummary = await gridLoadManager.rebalanceSubstation(client, {
            substationId: station.substation_id,
            isStressSimulated: telemetrySimulator.isStressSimulated,
            loggerFn: telemetrySimulator.logEvent.bind(telemetrySimulator)
          });
          await telemetrySimulator.recordSubstationTransition([feederSummary], client);
        }

        await telemetrySimulator.logEvent(
          `Session finalized for ${existing.vehicle_name} at ${station.name} (${bayId}): ${nextStatus}`,
          'SUCCESS',
          'Billing Node',
          client
        );

        return {
          errorStatus: null,
          row: { ...updatedRes.rows[0], station_name: station.name }
        };
      }

      // 2. Standalone history insertion only allowed if valid SoC metadata is explicitly provided
      const startSocPct = toNullableNumber(body.startSocPct);
      const batteryPct = toNullableNumber(body.batteryPct);
      const targetPct = toNullableNumber(body.targetPct);
      const reqUpperStatus = String(status || 'COMPLETED').toUpperCase();

      if (
        !vehicle ||
        startSocPct === null ||
        batteryPct === null ||
        targetPct === null ||
        startSocPct < 0 ||
        startSocPct > 100 ||
        batteryPct < 0 ||
        batteryPct > 100 ||
        targetPct <= startSocPct ||
        targetPct > 100 ||
        !VALID_TERMINAL_STATUSES.has(reqUpperStatus)
      ) {
        return {
          errorStatus: 400,
          error:
            'No matching active or recently stopped charging session found for this station and bay, and valid explicit SoC data (vehicle, startSocPct, batteryPct, targetPct) was not provided'
        };
      }

      const userLookup = await client.query('SELECT uid FROM users WHERE uid = $1', [req.user.uid]);
      if (userLookup.rows.length === 0) {
        return {
          errorStatus: 404,
          errorCode: 'USER_PROFILE_MISSING',
          error: 'User profile not found in PostgreSQL. Sync user profile via POST /api/users/profile first.'
        };
      }

      const nominalKw = toNullableNumber(body.peakPower) ?? Number(slot.rated_power_kw);
      const insertRes = await client.query(
        `INSERT INTO charging_sessions (
          user_uid, station_id, slot_id, vehicle_name,
          start_soc_pct, battery_pct, target_pct,
          energy_delivered_kwh, port_max_kw, nominal_power_kw, current_power_kw,
          priority, departure_time, duration_seconds, estimated_minutes_remaining,
          connector, pricing_per_kwh, cost_sofar, status, is_active, ended_at
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7,
          $8, $9, $10, 0,
          $11, $12, $13, 0,
          $14, $15, $16, $17, FALSE, NOW()
        )
        RETURNING *`,
        [
          req.user.uid,
          station.id,
          bayId,
          String(vehicle),
          startSocPct,
          batteryPct,
          targetPct,
          parsedEnergy ?? 0,
          Number(slot.rated_power_kw),
          nominalKw,
          String(priorityTier || 'NORMAL').toUpperCase(),
          body.departureTime ? String(body.departureTime) : 'N/A',
          parsedDurationSec ?? 0,
          slot.connector,
          station.pricing_per_kwh,
          parsedCost ?? 0,
          reqUpperStatus
        ]
      );

      await telemetrySimulator.logEvent(
        `Historical session recorded for ${vehicle} at ${station.name} (${bayId})`,
        'SUCCESS',
        'Billing Node',
        client
      );

      return {
        errorStatus: null,
        row: { ...insertRes.rows[0], station_name: station.name }
      };
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({
        error: result.error,
        ...(result.errorCode ? { code: result.errorCode } : {})
      });
    }

    return res.status(201).json(mapSessionHistoryRow(result.row));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/sessions/active - Current active session strictly scoped to authenticated req.user.uid
router.get('/active', requireAuth, async (req, res) => {
  try {
    const { userUid, sessionId } = req.query;
    if (userUid !== undefined && String(userUid).trim() !== req.user.uid) {
      return res.status(403).json({
        error: 'Cannot query active session for another user.',
        code: 'USER_UID_MISMATCH'
      });
    }

    const trimmedSessionId = sessionId !== undefined ? String(sessionId).trim() : null;
    let result;

    if (trimmedSessionId) {
      result = await query(
        `SELECT cs.*, st.name AS station_name, st.substation_id
         FROM charging_sessions cs
         LEFT JOIN stations st ON st.id = cs.station_id
         WHERE cs.id = $1 AND cs.is_active = TRUE
         LIMIT 1`,
        [trimmedSessionId]
      );
      if (result.rows.length > 0 && result.rows[0].user_uid !== req.user.uid && req.user.role !== 'admin') {
        return res.status(403).json({
          error: 'You are not authorized to access another user\'s active session.',
          code: 'SESSION_OWNERSHIP_FORBIDDEN'
        });
      }
    } else {
      result = await query(
        `SELECT cs.*, st.name AS station_name, st.substation_id
         FROM charging_sessions cs
         LEFT JOIN stations st ON st.id = cs.station_id
         WHERE cs.user_uid = $1 AND cs.is_active = TRUE
         ORDER BY cs.started_at DESC, cs.id DESC
         LIMIT 1`,
        [req.user.uid]
      );
    }

    if (result.rows.length === 0) {
      return res.json({ isActive: false });
    }

    const row = result.rows[0];
    let substationSessionCount = 1;
    if (row.substation_id && row.spec_verification_status !== 'DEMO_SEEDED') {
      const countRes = await query(
        `SELECT COUNT(*)::int AS cnt
         FROM charging_sessions cs
         INNER JOIN stations st ON st.id = cs.station_id
         WHERE st.substation_id = $1
           AND cs.is_active = TRUE
           AND COALESCE(cs.spec_verification_status, '') <> 'DEMO_SEEDED'`,
        [row.substation_id]
      );
      substationSessionCount = Math.max(1, Number(countRes.rows[0]?.cnt || 1));
    }

    const telemetryAction = telemetrySimulator.getTelemetry().action;
    const allocMeta = gridLoadManager.deriveSessionAllocationMeta(row, {
      isStressSimulated: telemetrySimulator.isStressSimulated,
      substationSessionCount
    });
    return res.json(mapActiveSessionRow(row, telemetryAction, {
      substationId: row.substation_id ?? null,
      feederCapKw: allocMeta.feederCapKw,
      allocationMode: allocMeta.allocationMode,
      limitReason: allocMeta.limitReason
    }));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// PUT /api/sessions/active - Update active charging session metrics owned by authenticated user
router.put('/active', requireAuth, async (req, res) => {
  const body = req.body || {};
  const {
    sessionId,
    userUid,
    stationId,
    slotId,
    batteryPct,
    energyDeliveredKwh,
    durationSeconds,
    costSoFar,
    estimatedMinutesRemaining,
    status
  } = body;

  if (userUid !== undefined && userUid !== null && String(userUid).trim() !== req.user.uid) {
    return res.status(403).json({
      error: 'userUid does not match authenticated user identity.',
      code: 'USER_UID_MISMATCH'
    });
  }

  const parsedBattery = batteryPct !== undefined ? toNullableNumber(batteryPct) : null;
  if (parsedBattery !== null && (parsedBattery < 0 || parsedBattery > 100)) {
    return res.status(400).json({ error: 'batteryPct must be between 0 and 100' });
  }
  const parsedEnergy = energyDeliveredKwh !== undefined ? toNullableNumber(energyDeliveredKwh) : null;
  if (parsedEnergy !== null && parsedEnergy < 0) {
    return res.status(400).json({ error: 'energyDeliveredKwh cannot be negative' });
  }
  const parsedDuration = durationSeconds !== undefined ? toNullableNumber(durationSeconds) : null;
  if (parsedDuration !== null && parsedDuration < 0) {
    return res.status(400).json({ error: 'durationSeconds cannot be negative' });
  }
  const parsedCost = costSoFar !== undefined ? toNullableNumber(costSoFar) : null;
  if (parsedCost !== null && parsedCost < 0) {
    return res.status(400).json({ error: 'costSoFar cannot be negative' });
  }
  const parsedRemaining =
    estimatedMinutesRemaining !== undefined ? toNullableNumber(estimatedMinutesRemaining) : null;
  const reqUpperStatus = status ? String(status).toUpperCase() : null;
  if (reqUpperStatus && !VALID_ACTIVE_STATUSES.has(reqUpperStatus)) {
    return res.status(400).json({ error: `Invalid session status: ${reqUpperStatus}` });
  }

  try {
    const result = await withTransaction(async (client) => {
      let targetRes;
      if (sessionId) {
        targetRes = await client.query(
          'SELECT * FROM charging_sessions WHERE id = $1 FOR UPDATE',
          [sessionId]
        );
      } else if (stationId && slotId) {
        targetRes = await client.query(
          `SELECT * FROM charging_sessions
           WHERE station_id = $1 AND slot_id = $2
             AND (is_active = TRUE OR ended_at >= NOW() - INTERVAL '60 seconds')
           ORDER BY is_active DESC, COALESCE(ended_at, started_at) DESC
           LIMIT 1
           FOR UPDATE`,
          [stationId, slotId]
        );
      } else {
        targetRes = await client.query(
          `SELECT * FROM charging_sessions
           WHERE user_uid = $1
             AND (is_active = TRUE OR ended_at >= NOW() - INTERVAL '60 seconds')
           ORDER BY is_active DESC, COALESCE(ended_at, started_at) DESC
           LIMIT 1
           FOR UPDATE`,
          [req.user.uid]
        );
      }

      if (targetRes.rows.length === 0) {
        return { notFound: true };
      }

      const current = targetRes.rows[0];
      if (current.user_uid !== req.user.uid && req.user.role !== 'admin') {
        return {
          forbidden: true,
          error: 'You are not authorized to update another user\'s charging session.'
        };
      }
      const nextBattery = parsedBattery !== null ? parsedBattery : Number(current.battery_pct);
      const nextEnergy = parsedEnergy !== null ? parsedEnergy : Number(current.energy_delivered_kwh);
      const nextDuration =
        parsedDuration !== null ? Math.round(parsedDuration) : Number(current.duration_seconds);
      const nextCost = parsedCost !== null ? parsedCost : toNullableNumber(current.cost_sofar);
      const nextRemaining =
        parsedRemaining !== null ? Math.max(0, Math.round(parsedRemaining)) : current.estimated_minutes_remaining;

      // Preserve closed terminal state if frontend calls trailing metric sync right after /stop
      if (!current.is_active) {
        const updatedClosed = await client.query(
          `UPDATE charging_sessions
           SET battery_pct = $1,
               energy_delivered_kwh = GREATEST(energy_delivered_kwh, $2),
               duration_seconds = GREATEST(duration_seconds, $3),
               cost_sofar = COALESCE($4, cost_sofar),
               estimated_minutes_remaining = 0
           WHERE id = $5
           RETURNING *`,
          [nextBattery, nextEnergy, nextDuration, nextCost, current.id]
        );
        return { notFound: false, row: updatedClosed.rows[0] };
      }

      // Initial start-session alignment when duration=0 & energy=0
      const isInitialSync =
        nextDuration === 0 &&
        nextEnergy === 0 &&
        reqUpperStatus !== 'COMPLETED' &&
        reqUpperStatus !== 'STOPPED';

      let startSocPct = Number(current.start_soc_pct);
      let targetPct = Number(current.target_pct);
      if (isInitialSync && parsedBattery !== null) {
        startSocPct = Math.min(99, Math.max(0, nextBattery));
        targetPct = Math.max(targetPct, Math.min(100, startSocPct + 1));
      }

      const targetReached =
        reqUpperStatus === 'COMPLETED' ||
        (!isInitialSync && nextBattery >= targetPct);

      let nextStatus = current.status;
      let nextCurrentKw = Number(current.current_power_kw);
      let nextGridAllocKw = toNullableNumber(current.grid_allocated_kw);
      let finalRemaining = nextRemaining;

      if (targetReached) {
        nextStatus = 'COMPLETED';
        nextCurrentKw = 0;
        nextGridAllocKw = 0;
        finalRemaining = 0;
      }

      const updatedActive = await client.query(
        `UPDATE charging_sessions
         SET start_soc_pct = $1,
             target_pct = $2,
             battery_pct = $3,
             energy_delivered_kwh = $4,
             duration_seconds = $5,
             cost_sofar = $6,
             estimated_minutes_remaining = $7,
             status = $8,
             grid_allocated_kw = $9,
             current_power_kw = $10
         WHERE id = $11
         RETURNING *`,
        [
          startSocPct,
          targetPct,
          nextBattery,
          nextEnergy,
          nextDuration,
          nextCost,
          finalRemaining,
          nextStatus,
          nextGridAllocKw,
          nextCurrentKw,
          current.id
        ]
      );

      await client.query(
        `UPDATE station_slots
         SET battery_pct = $1,
             allocated_power_kw = CASE WHEN $2 = 'COMPLETED' THEN 0 ELSE allocated_power_kw END,
             updated_at = NOW()
         WHERE station_id = $3 AND id = $4 AND status = 'OCCUPIED'`,
        [nextBattery, nextStatus, current.station_id, current.slot_id]
      );

      await client.query(
        `UPDATE ev_queue
         SET battery_pct = $1,
             target_pct = GREATEST(target_pct, $2),
             time_remaining_minutes = COALESCE($3, time_remaining_minutes),
             current_power_kw = CASE WHEN $4 = 'COMPLETED' THEN 0 ELSE current_power_kw END,
             status = CASE WHEN $4 = 'COMPLETED' THEN 'COMPLETED' ELSE status END,
             updated_at = NOW()
         WHERE station_id = $5 AND slot_id = $6`,
        [
          nextBattery,
          targetPct,
          finalRemaining,
          nextStatus,
          current.station_id,
          current.slot_id
        ]
      );

      let feederSummary = null;
      if (targetReached && current.spec_verification_status !== 'DEMO_SEEDED') {
        const stLookup = await client.query(
          'SELECT substation_id FROM stations WHERE id = $1',
          [current.station_id]
        );
        if (stLookup.rows[0]?.substation_id) {
          feederSummary = await gridLoadManager.rebalanceSubstation(client, {
            substationId: stLookup.rows[0].substation_id,
            isStressSimulated: telemetrySimulator.isStressSimulated,
            loggerFn: telemetrySimulator.logEvent.bind(telemetrySimulator)
          });
          await telemetrySimulator.recordSubstationTransition([feederSummary], client);
        }
      }

      return { notFound: false, row: updatedActive.rows[0], feeder: feederSummary };
    });

    if (result.forbidden) {
      return res.status(403).json({ error: result.error, code: 'SESSION_OWNERSHIP_FORBIDDEN' });
    }
    if (result.notFound) {
      return res.status(404).json({ error: 'No active charging session found' });
    }

    return res.json({
      success: true,
      session: mapActiveSessionRow(result.row, telemetrySimulator.getTelemetry().action),
      ...(result.feeder ? { feeder: result.feeder } : {})
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
