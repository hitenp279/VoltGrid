const express = require('express');
const { query, withTransaction } = require('../database/postgres');
const { mapEvQueueRow, formatKw } = require('../database/mappers');
const { deriveQueueStatus } = require('../database/sessionHelpers');
const telemetrySimulator = require('../services/telemetrySimulator');
const gridLoadManager = require('../services/gridLoadManager');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/ev-queue - Admin-only: retrieve active EV priority queue items from PostgreSQL
router.get('/', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await query(
      `SELECT q.*, st.name AS station_name, cs.spec_verification_status
       FROM ev_queue q
       LEFT JOIN stations st ON st.id = q.station_id
       LEFT JOIN charging_sessions cs
         ON cs.station_id = q.station_id
        AND cs.slot_id = q.slot_id
        AND cs.is_active = TRUE
       ORDER BY
         CASE q.priority
           WHEN 'URGENT' THEN 1
           WHEN 'HIGH' THEN 2
           WHEN 'NORMAL' THEN 3
           WHEN 'FLEXIBLE' THEN 4
           ELSE 5
         END,
         q.updated_at DESC,
         q.id ASC`
    );

    const telemetryAction = telemetrySimulator.getTelemetry().action;
    return res.json(result.rows.map((row) => mapEvQueueRow(row, telemetryAction)));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/ev-queue/throttle - Admin-only: manual load curtailment or feeder-bounded restoration
router.post('/throttle', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { queueId, action } = req.body || {};
    if (!queueId) {
      return res.status(400).json({ error: 'queueId is required' });
    }

    const isThrottle = String(action || '').toUpperCase() === 'THROTTLE';

    const outcome = await withTransaction(async (client) => {
      const qRes = await client.query(
        'SELECT * FROM ev_queue WHERE id = $1 FOR UPDATE',
        [queueId]
      );
      if (qRes.rows.length === 0) {
        return { notFound: true };
      }

      const qRow = qRes.rows[0];
      const stRes = await client.query(
        'SELECT substation_id FROM stations WHERE id = $1',
        [qRow.station_id]
      );
      const substationId = stRes.rows[0]?.substation_id || null;

      // Check whether this queue item corresponds to a dynamic managed session or a static DEMO_SEEDED row
      const sessRes = qRow.slot_id
        ? await client.query(
            `SELECT * FROM charging_sessions
             WHERE station_id = $1 AND slot_id = $2 AND is_active = TRUE
             FOR UPDATE`,
            [qRow.station_id, qRow.slot_id]
          )
        : { rows: [] };

      const linkedSess = sessRes.rows[0] || null;
      const isDynamicManaged =
        linkedSess &&
        (linkedSess.spec_verification_status !== 'DEMO_SEEDED' || telemetrySimulator.isDemoModeActive());

      if (isDynamicManaged && substationId) {
        if (isThrottle) {
          const minViable = gridLoadManager.getEffectiveMinViableKw(
            linkedSess,
            Number(linkedSess.port_max_kw || 60)
          );
          const curtailedKw = Math.min(Number(linkedSess.nominal_power_kw), minViable);

          await client.query(
            `UPDATE charging_sessions
             SET grid_allocated_kw = $1,
                 current_power_kw = $1,
                 status = 'THROTTLED'
             WHERE id = $2`,
            [curtailedKw, linkedSess.id]
          );

          await client.query(
            `UPDATE ev_queue
             SET current_power_kw = $1,
                 throttled = TRUE,
                 status = 'THROTTLED (GRID RELIEF)',
                 updated_at = NOW()
             WHERE id = $2`,
            [curtailedKw, queueId]
          );

          await client.query(
            `UPDATE station_slots
             SET allocated_power_kw = $1, updated_at = NOW()
             WHERE station_id = $2 AND id = $3 AND status = 'OCCUPIED'`,
            [curtailedKw, qRow.station_id, qRow.slot_id]
          );

          await telemetrySimulator.logEvent(
            `AI Dispatcher: Curtailed dynamic queue item ${queueId} to ${formatKw(curtailedKw)}`,
            'WARNING',
            'AI Grid Engine',
            client
          );

          const updatedRes = await client.query('SELECT * FROM ev_queue WHERE id = $1', [queueId]);
          return {
            notFound: false,
            row: updatedRes.rows[0],
            nextPowerKw: curtailedKw
          };
        }

        // RESTORE on dynamically managed session must respect the configured substation feeder envelope
        const feederSummary = await gridLoadManager.rebalanceSubstation(client, {
          substationId,
          isStressSimulated: telemetrySimulator.isStressSimulated,
          includeDemoSeeded: telemetrySimulator.isDemoModeActive(),
          loggerFn: telemetrySimulator.logEvent.bind(telemetrySimulator)
        });
        await telemetrySimulator.recordSubstationTransition([feederSummary], client);

        const updatedRes = await client.query('SELECT * FROM ev_queue WHERE id = $1', [queueId]);
        const updatedRow = updatedRes.rows[0];
        return {
          notFound: false,
          row: updatedRow,
          nextPowerKw: Number(updatedRow.current_power_kw),
          feeder: feederSummary
        };
      }

      // Preserve Stage 2B behavior for DEMO_SEEDED / unlinked queue rows
      const nominalKw = Number(qRow.nominal_power_kw);
      const nextPowerKw = isThrottle ? Math.min(nominalKw, 0.5) : nominalKw;
      const nextStatus = deriveQueueStatus(qRow.priority, isThrottle);

      const updatedQueueRes = await client.query(
        `UPDATE ev_queue
         SET current_power_kw = $1,
             throttled = $2,
             status = $3,
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [nextPowerKw, isThrottle, nextStatus, queueId]
      );

      if (linkedSess) {
        await client.query(
          `UPDATE charging_sessions
           SET current_power_kw = $1,
               status = CASE
                 WHEN status IN ('COMPLETED', 'STOPPED') THEN status
                 ELSE $2
               END
           WHERE id = $3`,
          [nextPowerKw, isThrottle ? 'THROTTLED' : 'CHARGING', linkedSess.id]
        );

        await client.query(
          `UPDATE station_slots
           SET allocated_power_kw = $1,
               updated_at = NOW()
           WHERE station_id = $2
             AND id = $3
             AND status = 'OCCUPIED'`,
          [nextPowerKw, qRow.station_id, qRow.slot_id]
        );
      }

      await telemetrySimulator.logEvent(
        `AI Dispatcher: ${isThrottle ? 'Throttled' : 'Restored nominal power for'} queue item ${queueId} (${formatKw(nextPowerKw)})`,
        isThrottle ? 'WARNING' : 'INFO',
        'AI Grid Engine',
        client
      );

      return {
        notFound: false,
        row: updatedQueueRes.rows[0],
        nextPowerKw
      };
    });

    if (outcome.notFound) {
      return res.status(404).json({ error: `Queue item ${queueId} not found` });
    }

    return res.json({
      success: true,
      queueId,
      nominalPower: formatKw(outcome.row.nominal_power_kw),
      currentPower: formatKw(outcome.nextPowerKw),
      currentPowerKw: outcome.nextPowerKw,
      throttled: Boolean(outcome.row.throttled),
      status: outcome.row.status,
      ...(outcome.feeder ? { feeder: outcome.feeder } : {})
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
