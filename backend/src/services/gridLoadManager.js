const config = require('../config');
const { query } = require('../database/postgres');
const { toNullableNumber } = require('../database/mappers');
const { deriveQueueStatus } = require('../database/sessionHelpers');

/**
 * Centralised Simulated Grid Load Management Engine (Stage 2C.3)
 *
 * Simulated Per-Substation Architecture:
 * - Each substation (stations.substation_id) is governed by an independent configurable
 *   balanced 3-phase feeder simulation envelope (default 400 A).
 * - Demand at one substation never reduces capacity at another substation.
 * - Sessions with spec_verification_status = 'DEMO_SEEDED' remain visible as static demo bay occupancy
 *   and are excluded from dynamic feeder demand and power allocation calculations.
 * - All electrical conversions use a documented balanced 3-phase AC distribution model; values are
 *   explicitly simulated engineering assumptions and not verified ratings of actual utility infrastructure.
 */
const ELECTRICAL_MODEL = config.electrical;

// DC Watts delivered per Ampere on balanced 3-phase 230 V_LN feeder: η * 3 * V_LN * pf = 642.39 W/A
const DC_WATTS_PER_AMP = ELECTRICAL_MODEL.dcWattsPerAmp;

const PRIORITY_RANK = Object.freeze({
  URGENT: 1,
  HIGH: 2,
  NORMAL: 3,
  FLEXIBLE: 4
});

function roundTo(val, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(Number(val) * factor) / factor;
}

function floorTo(val, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.floor(Number(val) * factor + 1e-9) / factor;
}

/**
 * Convert DC charging power (kW) into balanced 3-phase feeder AC current (A).
 * I_A = (P_dc_kW * 1000) / (efficiency * 3 * V_LN * powerFactor)
 */
function kwToAmperes(dcPowerKw, model = ELECTRICAL_MODEL) {
  const kw = Number(dcPowerKw);
  if (!Number.isFinite(kw) || kw <= 0) return 0;
  const wattsPerAmp =
    model.chargerEfficiency *
    model.phases *
    model.phaseToNeutralVoltageV *
    model.powerFactor;
  return roundTo((kw * 1000) / wattsPerAmp, 2);
}

/**
 * Convert feeder AC current (A) into maximum deliverable DC charging power (kW).
 * P_dc_kW = (I_A * efficiency * 3 * V_LN * powerFactor) / 1000
 */
function amperesToKw(currentA, model = ELECTRICAL_MODEL) {
  const amps = Number(currentA);
  if (!Number.isFinite(amps) || amps <= 0) return 0;
  const wattsPerAmp =
    model.chargerEfficiency *
    model.phases *
    model.phaseToNeutralVoltageV *
    model.powerFactor;
  return floorTo((amps * wattsPerAmp) / 1000, 2);
}

function getPriorityRank(priority) {
  return PRIORITY_RANK[String(priority || 'NORMAL').toUpperCase()] || 5;
}

function computeDesiredPowerKw({
  requestedPowerKw,
  vehicleMaxKw,
  portMaxKw,
  nominalPowerKw
}) {
  const candidates = [portMaxKw, vehicleMaxKw, requestedPowerKw]
    .map(toNullableNumber)
    .filter((v) => v !== null && v > 0);
  if (candidates.length > 0) {
    return roundTo(Math.min(...candidates), 2);
  }
  const fallbackNominal = toNullableNumber(nominalPowerKw);
  const safePort = toNullableNumber(portMaxKw) ?? 60;
  if (fallbackNominal !== null && fallbackNominal > 0) {
    return roundTo(Math.min(safePort, fallbackNominal), 2);
  }
  return roundTo(Math.min(safePort, 7.2), 2);
}

function getEffectiveMinViableKw(sessionLike, portMaxKw) {
  const explicitMin = toNullableNumber(
    sessionLike?.min_viable_power_kw ?? sessionLike?.minViablePowerKw
  );
  const desiredCap = computeDesiredPowerKw({
    requestedPowerKw: sessionLike?.requested_power_kw ?? sessionLike?.requestedPowerKw,
    vehicleMaxKw: sessionLike?.vehicle_max_kw ?? sessionLike?.vehicleMaxKw,
    portMaxKw,
    nominalPowerKw: sessionLike?.nominal_power_kw ?? sessionLike?.nominalPowerKw
  });
  const baseMin =
    explicitMin !== null && explicitMin >= 0
      ? explicitMin
      : ELECTRICAL_MODEL.defaultMinViablePowerKw;
  return roundTo(Math.min(desiredCap, baseMin), 2);
}

function classifyThresholdState(utilizationPct, feederCurrentA, feederLimitA = ELECTRICAL_MODEL.feederLimitA) {
  if (feederCurrentA > feederLimitA || utilizationPct > ELECTRICAL_MODEL.overloadThresholdPct) {
    return 'OVERLOAD';
  }
  if (utilizationPct >= ELECTRICAL_MODEL.criticalThresholdPct) {
    return 'CRITICAL';
  }
  if (utilizationPct >= ELECTRICAL_MODEL.warningThresholdPct) {
    return 'WARNING';
  }
  return 'NORMAL';
}

function deriveSessionAllocationMeta(
  session,
  {
    isStressSimulated = false,
    feederLimitA = ELECTRICAL_MODEL.feederLimitA,
    substationSessionCount = 1
  } = {}
) {
  const feederCapKw = amperesToKw(feederLimitA);
  const portMaxKw = toNullableNumber(session?.port_max_kw ?? session?.portMaxKw) ?? 60;
  const desiredKw =
    toNullableNumber(session?.desiredKw) ??
    computeDesiredPowerKw({
      requestedPowerKw: session?.requested_power_kw ?? session?.requestedPowerKw,
      vehicleMaxKw: session?.vehicle_max_kw ?? session?.vehicleMaxKw,
      portMaxKw,
      nominalPowerKw: session?.nominal_power_kw ?? session?.nominalPowerKw
    });
  const allocatedKw =
    toNullableNumber(session?.grid_allocated_kw ?? session?.gridAllocatedKw) ??
    toNullableNumber(session?.current_power_kw ?? session?.currentPowerKw) ??
    0;
  const status = String(session?.status || 'CHARGING').toUpperCase();

  if (status === 'PAUSED') {
    return {
      feederCapKw,
      allocationMode: 'PAUSED',
      limitReason:
        session?.pause_reason ??
        session?.pauseReason ??
        `Insufficient feeder headroom below minimum viable power under ${feederLimitA} A limit.`
    };
  }

  if (status === 'THROTTLED') {
    if (isStressSimulated) {
      return {
        feederCapKw,
        allocationMode: 'STRESS_CURTAILED',
        limitReason: `Curtailed under simulated grid stress to protect the ${feederLimitA} A substation feeder envelope.`
      };
    }
    return {
      feederCapKw,
      allocationMode: 'CONTENTION_THROTTLED',
      limitReason: `Curtailed due to concurrent multi-session contention under the ${feederLimitA} A substation feeder limit.`
    };
  }

  if (
    !isStressSimulated &&
    substationSessionCount <= 1 &&
    desiredKw > feederCapKw + 1e-6 &&
    allocatedKw < desiredKw - 1e-6 &&
    allocatedKw >= feederCapKw - 0.05
  ) {
    return {
      feederCapKw,
      allocationMode: 'FEEDER_CAPACITY_LIMITED',
      limitReason: `Delivering maximum ${feederCapKw} kW feeder ceiling (${feederLimitA} A three-phase substation limit); vehicle/bay capable of ${desiredKw} kW.`
    };
  }

  return {
    feederCapKw,
    allocationMode: 'FULL_RATE',
    limitReason: null
  };
}

function buildFeederSummary({
  substationId,
  stationIds = [],
  sessions = [],
  externalLoadA = 0,
  isStressSimulated = false,
  feederLimitA = ELECTRICAL_MODEL.feederLimitA
}) {
  const activeSessions = sessions.filter((s) => s.status !== 'COMPLETED' && s.status !== 'STOPPED');
  const feederCapKw = amperesToKw(feederLimitA);
  const aggregateDemandKw = roundTo(
    activeSessions.reduce((sum, s) => {
      const cap =
        toNullableNumber(s.desiredKw) ??
        computeDesiredPowerKw({
          requestedPowerKw: s.requested_power_kw,
          vehicleMaxKw: s.vehicle_max_kw,
          portMaxKw: s.port_max_kw,
          nominalPowerKw: s.nominal_power_kw
        });
      return sum + cap;
    }, 0),
    2
  );
  const aggregateAllocatedKw = roundTo(
    activeSessions.reduce((sum, s) => sum + (toNullableNumber(s.grid_allocated_kw) ?? 0), 0),
    2
  );
  const aggregateDeliveredKw = roundTo(
    activeSessions.reduce((sum, s) => sum + (toNullableNumber(s.current_power_kw) ?? 0), 0),
    2
  );

  const evCurrentA = kwToAmperes(aggregateDeliveredKw);
  const safeExternalA = roundTo(Math.max(0, Number(externalLoadA) || 0), 2);
  const feederCurrentA = roundTo(evCurrentA + safeExternalA, 2);
  const utilizationPct = feederLimitA > 0 ? roundTo((feederCurrentA / feederLimitA) * 100, 1) : 0;
  const headroomA = roundTo(Math.max(0, feederLimitA - feederCurrentA), 2);
  const headroomKw = amperesToKw(headroomA);
  const overloadA = feederCurrentA > feederLimitA ? roundTo(feederCurrentA - feederLimitA, 2) : 0;
  const overloadKw = overloadA > 0 ? roundTo(aggregateDeliveredKw - amperesToKw(Math.max(0, feederLimitA - safeExternalA)), 2) : 0;
  const thresholdState = classifyThresholdState(utilizationPct, feederCurrentA, feederLimitA);

  const throttledSessions = activeSessions.filter((s) => s.status === 'THROTTLED');
  const pausedSessions = activeSessions.filter((s) => s.status === 'PAUSED');
  // Reaching up to 100% utilization within the configured feeder envelope is NOT active protection
  // unless stress simulation, overload (> feederLimitA), or genuine contention/pausing exists.
  const protectionActive = Boolean(
    isStressSimulated ||
    thresholdState === 'OVERLOAD' ||
    throttledSessions.length > 0 ||
    pausedSessions.length > 0
  );
  const protectionState = isStressSimulated
    ? 'STRESS_CURTAILMENT'
    : thresholdState === 'OVERLOAD'
      ? 'OVERLOAD_PROTECTION'
      : throttledSessions.length > 0 || pausedSessions.length > 0
        ? 'CONTENTION_PROTECTION'
        : 'NORMAL';
  const action = protectionActive ? 'THROTTLE_POWER' : 'NORMAL';

  return {
    substationId,
    stationIds,
    feederLimitA,
    feederCapKw,
    warningThresholdPct: ELECTRICAL_MODEL.warningThresholdPct,
    criticalThresholdPct: ELECTRICAL_MODEL.criticalThresholdPct,
    warningCurrentA: Number(((feederLimitA * ELECTRICAL_MODEL.warningThresholdPct) / 100).toFixed(2)),
    criticalCurrentA: Number(((feederLimitA * ELECTRICAL_MODEL.criticalThresholdPct) / 100).toFixed(2)),
    minViablePowerKw: ELECTRICAL_MODEL.defaultMinViablePowerKw,
    externalLoadA: safeExternalA,
    evCurrentA,
    feederCurrentA,
    utilizationPct,
    headroomA,
    headroomKw,
    overloadA,
    overloadKw: Math.max(0, overloadKw),
    thresholdState,
    protectionActive,
    protectionState,
    action,
    isStressSimulated: Boolean(isStressSimulated),
    aggregateDemandKw,
    aggregateAllocatedKw,
    aggregateDeliveredKw,
    activeSessionCount: activeSessions.length,
    chargingCount: activeSessions.filter((s) => s.status === 'CHARGING').length,
    throttledCount: throttledSessions.length,
    pausedCount: pausedSessions.length,
    activeAllocations: activeSessions.map((s) => {
      const meta = s.allocationMode
        ? {
            feederCapKw,
            allocationMode: s.allocationMode,
            limitReason: s.limitReason ?? null
          }
        : deriveSessionAllocationMeta(s, {
            isStressSimulated,
            feederLimitA,
            substationSessionCount: activeSessions.length
          });
      return {
        sessionId: s.id,
        stationId: s.station_id,
        slotId: s.slot_id,
        vehicleName: s.vehicle_name,
        priority: s.priority,
        status: s.status,
        allocationMode: meta.allocationMode,
        limitReason: meta.limitReason,
        feederCapKw: meta.feederCapKw,
        requestedPowerKw: toNullableNumber(s.requested_power_kw),
        vehicleMaxKw: toNullableNumber(s.vehicle_max_kw),
        portMaxKw: toNullableNumber(s.port_max_kw),
        gridAllocatedKw: toNullableNumber(s.grid_allocated_kw),
        deliveredPowerKw: toNullableNumber(s.current_power_kw),
        energyDeliveredKwh: toNullableNumber(s.energy_delivered_kwh),
        specVerificationStatus: s.spec_verification_status ?? null,
        minViablePowerKw: toNullableNumber(s.min_viable_power_kw),
        pauseReason: s.pause_reason ?? null
      };
    }),
    throttledSessions: [...throttledSessions, ...pausedSessions].map((s) => ({
      sessionId: s.id,
      stationId: s.station_id,
      slotId: s.slot_id,
      vehicleName: s.vehicle_name,
      priority: s.priority,
      status: s.status,
      desiredPowerKw: toNullableNumber(s.nominal_power_kw),
      deliveredPowerKw: toNullableNumber(s.current_power_kw),
      pauseReason: s.pause_reason ?? null
    })),
    electricalModel: ELECTRICAL_MODEL
  };
}

/**
 * Pure priority-based power allocator across sessions sharing a single substation feeder.
 * Guarantees total_ev_current_A + external_load_A <= feederLimitA (strictly via floored DC kW ceiling).
 */
function allocateSubstationSessions(sessions, { isStressSimulated = false, feederLimitA = ELECTRICAL_MODEL.feederLimitA } = {}) {
  const eligible = sessions
    .filter((s) => s.status !== 'COMPLETED' && s.status !== 'STOPPED')
    .map((s) => {
      const portMaxKw = toNullableNumber(s.port_max_kw) ?? 60;
      const desiredKw = computeDesiredPowerKw({
        requestedPowerKw: s.requested_power_kw,
        vehicleMaxKw: s.vehicle_max_kw,
        portMaxKw,
        nominalPowerKw: s.nominal_power_kw
      });
      const minViableKw = getEffectiveMinViableKw(s, portMaxKw);
      return {
        ...s,
        portMaxKw,
        desiredKw,
        minViableKw
      };
    });

  // Protected (URGENT -> HIGH -> NORMAL) sorted ahead of FLEXIBLE; FIFO by started_at within equal tier
  eligible.sort((a, b) => {
    const rankDiff = getPriorityRank(a.priority) - getPriorityRank(b.priority);
    if (rankDiff !== 0) return rankDiff;
    const ta = a.started_at ? new Date(a.started_at).getTime() : 0;
    const tb = b.started_at ? new Date(b.started_at).getTime() : 0;
    if (ta !== tb) return ta - tb;
    return String(a.id).localeCompare(String(b.id));
  });

  const maxTotalDcKw = amperesToKw(feederLimitA);
  const protectedSessions = eligible.filter((s) => s.priority !== 'FLEXIBLE');
  const flexibleSessions = eligible.filter((s) => s.priority === 'FLEXIBLE');

  let remainingKw = maxTotalDcKw;
  let externalLoadA = 0;

  if (isStressSimulated) {
    // External disturbance is applied separately: available_EV_current_A = feederLimitA - externalLoadA
    externalLoadA = Math.min(feederLimitA, ELECTRICAL_MODEL.simulatedStressDisturbanceA);
    remainingKw = amperesToKw(Math.max(0, feederLimitA - externalLoadA));
  }

  const resultsById = new Map();
  const isSingleUncontestedNormal = eligible.length === 1 && !isStressSimulated && externalLoadA === 0;

  const classifyAllocatedSession = (s, alloc) => {
    if (alloc >= s.desiredKw - 1e-6) {
      return {
        status: 'CHARGING',
        allocationMode: 'FULL_RATE',
        limitReason: null
      };
    }
    if (
      isSingleUncontestedNormal &&
      s.desiredKw > maxTotalDcKw + 1e-6 &&
      alloc >= maxTotalDcKw - 0.05
    ) {
      return {
        status: 'CHARGING',
        allocationMode: 'FEEDER_CAPACITY_LIMITED',
        limitReason: `Delivering maximum ${maxTotalDcKw} kW feeder ceiling (${feederLimitA} A three-phase substation limit); vehicle/bay capable of ${s.desiredKw} kW.`
      };
    }
    return {
      status: 'THROTTLED',
      allocationMode: isStressSimulated ? 'STRESS_CURTAILED' : 'CONTENTION_THROTTLED',
      limitReason: isStressSimulated
        ? `Curtailed under simulated grid stress to protect the ${feederLimitA} A substation feeder envelope.`
        : `Curtailed due to concurrent multi-session contention under the ${feederLimitA} A substation feeder limit.`
    };
  };

  // Pass 1: Allocate protected sessions (URGENT > HIGH > NORMAL)
  for (const s of protectedSessions) {
    if (s.desiredKw <= remainingKw + 1e-6) {
      const alloc = floorTo(Math.min(s.desiredKw, remainingKw), 2);
      remainingKw = roundTo(Math.max(0, remainingKw - alloc), 2);
      const cls = classifyAllocatedSession(s, alloc);
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: alloc,
        current_power_kw: alloc,
        status: cls.status,
        allocationMode: cls.allocationMode,
        limitReason: cls.limitReason,
        pause_reason: null
      });
    } else if (remainingKw >= s.minViableKw - 1e-6) {
      const alloc = floorTo(remainingKw, 2);
      remainingKw = roundTo(Math.max(0, remainingKw - alloc), 2);
      const cls = classifyAllocatedSession(s, alloc);
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: alloc,
        current_power_kw: alloc,
        status: cls.status,
        allocationMode: cls.allocationMode,
        limitReason: cls.limitReason,
        pause_reason: null
      });
    } else {
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: 0,
        current_power_kw: 0,
        status: 'PAUSED',
        allocationMode: 'PAUSED',
        limitReason: `Paused: available feeder headroom (${remainingKw.toFixed(2)} kW) below minimum viable power (${s.minViableKw.toFixed(2)} kW).`,
        pause_reason: `Paused: available feeder headroom (${remainingKw.toFixed(2)} kW) below minimum viable power (${s.minViableKw.toFixed(2)} kW) under ${feederLimitA}A envelope`
      });
    }
  }

  for (const s of flexibleSessions) {
    if (remainingKw < s.minViableKw - 1e-6) {
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: 0,
        current_power_kw: 0,
        status: 'PAUSED',
        allocationMode: 'PAUSED',
        limitReason: `Paused: FLEXIBLE session shed below minimum viable ${s.minViableKw.toFixed(2)} kW.`,
        pause_reason: `Paused: FLEXIBLE session shed (available ${remainingKw.toFixed(2)} kW < minimum viable ${s.minViableKw.toFixed(2)} kW) under ${feederLimitA}A feeder protection`
      });
      continue;
    }

    if (isStressSimulated) {
      // Grid relief curtailment: cap FLEXIBLE load at minViableKw during stress while keeping >= minViableKw
      const reliefCap = Math.min(s.desiredKw, s.minViableKw, remainingKw);
      const alloc = floorTo(reliefCap, 2);
      remainingKw = roundTo(Math.max(0, remainingKw - alloc), 2);
      const isCurtailed = alloc < s.desiredKw - 1e-6;
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: alloc,
        current_power_kw: alloc,
        status: isCurtailed ? 'THROTTLED' : 'CHARGING',
        allocationMode: isCurtailed ? 'STRESS_CURTAILED' : 'FULL_RATE',
        limitReason: isCurtailed
          ? `Curtailed to ${alloc} kW grid relief floor under simulated stress.`
          : null,
        pause_reason: null
      });
      continue;
    }

    if (s.desiredKw <= remainingKw + 1e-6) {
      const alloc = floorTo(Math.min(s.desiredKw, remainingKw), 2);
      remainingKw = roundTo(Math.max(0, remainingKw - alloc), 2);
      const cls = classifyAllocatedSession(s, alloc);
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: alloc,
        current_power_kw: alloc,
        status: cls.status,
        allocationMode: cls.allocationMode,
        limitReason: cls.limitReason,
        pause_reason: null
      });
    } else {
      const alloc = floorTo(remainingKw, 2);
      remainingKw = roundTo(Math.max(0, remainingKw - alloc), 2);
      const cls = classifyAllocatedSession(s, alloc);
      resultsById.set(s.id, {
        ...s,
        grid_allocated_kw: alloc,
        current_power_kw: alloc,
        status: cls.status,
        allocationMode: cls.allocationMode,
        limitReason: cls.limitReason,
        pause_reason: null
      });
    }
  }

  const allocatedSessions = sessions.map((s) => resultsById.get(s.id) || s);
  return {
    allocatedSessions,
    externalLoadA,
    remainingKw
  };
}

/**
 * Persist updated session allocations, slot power, queue state, and protection events inside an active PG transaction.
 */
async function persistAllocatedState(client, { substationId, stationIds, beforeSessions, allocatedSessions, externalLoadA, isStressSimulated, loggerFn }) {
  const beforeById = new Map(beforeSessions.map((s) => [s.id, s]));
  const transitionEvents = [];

  for (const next of allocatedSessions) {
    if (next.status === 'COMPLETED' || next.status === 'STOPPED') continue;
    const prev = beforeById.get(next.id);

    await client.query(
      `UPDATE charging_sessions
       SET grid_allocated_kw = $1,
           current_power_kw = $2,
           status = $3,
           min_viable_power_kw = COALESCE(min_viable_power_kw, $4),
           pause_reason = $5
       WHERE id = $6`,
      [
        next.grid_allocated_kw,
        next.current_power_kw,
        next.status,
        next.minViableKw,
        next.pause_reason ?? null,
        next.id
      ]
    );

    await client.query(
      `UPDATE station_slots
       SET allocated_power_kw = $1,
           updated_at = NOW()
       WHERE station_id = $2 AND id = $3 AND status = 'OCCUPIED'`,
      [next.current_power_kw, next.station_id, next.slot_id]
    );

    const queueStatus =
      next.status === 'PAUSED'
        ? 'QUEUED'
        : deriveQueueStatus(next.priority, next.status === 'THROTTLED');
    const isThrottled = next.status === 'THROTTLED' || next.status === 'PAUSED';

    await client.query(
      `UPDATE ev_queue
       SET current_power_kw = $1,
           throttled = $2,
           status = $3,
           updated_at = NOW()
       WHERE station_id = $4 AND slot_id = $5`,
      [next.current_power_kw, isThrottled, queueStatus, next.station_id, next.slot_id]
    );

    if (prev && prev.status !== next.status) {
      if (next.status === 'PAUSED') {
        transitionEvents.push({
          type: 'WARNING',
          message: `Feeder ${substationId}: Session for ${next.vehicle_name} (${next.slot_id}) PAUSED — insufficient headroom below ${next.minViableKw} kW min viable under ${ELECTRICAL_MODEL.feederLimitA}A limit.`
        });
      } else if (next.status === 'THROTTLED') {
        transitionEvents.push({
          type: 'WARNING',
          message: `Feeder ${substationId}: Curtailed ${next.vehicle_name} (${next.slot_id}) to ${next.current_power_kw} kW (${next.priority}) to protect ${ELECTRICAL_MODEL.feederLimitA}A envelope.`
        });
      } else if ((prev.status === 'THROTTLED' || prev.status === 'PAUSED') && next.status === 'CHARGING') {
        transitionEvents.push({
          type: 'SUCCESS',
          message: `Feeder ${substationId}: Restored ${next.vehicle_name} (${next.slot_id}) to ${next.current_power_kw} kW as feeder headroom recovered.`
        });
      }
    }
  }

  const summary = buildFeederSummary({
    substationId,
    stationIds,
    sessions: allocatedSessions,
    externalLoadA,
    isStressSimulated
  });

  if (typeof loggerFn === 'function') {
    for (const evt of transitionEvents) {
      await loggerFn(evt.message, evt.type, 'Grid Load Management Engine', client);
    }
  }

  return summary;
}

async function lockSubstationContext(client, substationId, { includeDemoSeeded = false } = {}) {
  const stRes = await client.query(
    `SELECT * FROM stations WHERE substation_id = $1 ORDER BY id ASC FOR UPDATE`,
    [substationId]
  );
  const stationIds = stRes.rows.map((r) => r.id);

  // Exclude DEMO_SEEDED rows by default unless explicit Demo Simulation Mode is active
  const demoFilter = includeDemoSeeded
    ? ''
    : `AND COALESCE(cs.spec_verification_status, '') <> 'DEMO_SEEDED'`;
  const sessRes = await client.query(
    `SELECT cs.*
     FROM charging_sessions cs
     INNER JOIN stations st ON st.id = cs.station_id
     WHERE st.substation_id = $1
       AND cs.is_active = TRUE
       ${demoFilter}
     ORDER BY cs.started_at ASC, cs.id ASC
     FOR UPDATE OF cs`,
    [substationId]
  );

  return {
    stations: stRes.rows,
    stationIds,
    activeSessions: sessRes.rows
  };
}

/**
 * Transactionally lock a substation feeder, check admission headroom for a new session,
 * shed/pause lower-priority sessions only if allowed, and reject admission if configured feeder capacity cannot be respected.
 */
async function admitNewSessionOnSubstation(client, {
  stationId,
  substationId,
  candidateSession,
  isStressSimulated = false,
  includeDemoSeeded = false,
  loggerFn = null
}) {
  const stRes = await client.query(
    `SELECT * FROM stations WHERE substation_id = $1 ORDER BY id ASC FOR UPDATE`,
    [substationId]
  );
  const stationIds = stRes.rows.map((r) => r.id);
  const targetStation = stRes.rows.find((r) => r.id === stationId);
  if (!targetStation) {
    return { admitted: false, errorStatus: 404, reason: 'Station not found' };
  }

  const slotRes = await client.query(
    `SELECT * FROM station_slots WHERE station_id = $1 AND id = $2 FOR UPDATE`,
    [stationId, candidateSession.slot_id]
  );
  if (slotRes.rows.length === 0) {
    return { admitted: false, errorStatus: 404, reason: 'Charging bay not found at station' };
  }
  const targetSlot = slotRes.rows[0];
  if (targetSlot.status !== 'AVAILABLE') {
    return {
      admitted: false,
      errorStatus: 409,
      reason: `Bay ${candidateSession.slot_id} at station ${stationId} is currently ${targetSlot.status}`
    };
  }

  const bayActiveCheck = await client.query(
    `SELECT id FROM charging_sessions WHERE station_id = $1 AND slot_id = $2 AND is_active = TRUE LIMIT 1`,
    [stationId, candidateSession.slot_id]
  );
  if (bayActiveCheck.rows.length > 0) {
    return {
      admitted: false,
      errorStatus: 409,
      reason: `An active charging session already exists on ${stationId} ${candidateSession.slot_id}`
    };
  }

  const demoFilter = includeDemoSeeded
    ? ''
    : `AND COALESCE(cs.spec_verification_status, '') <> 'DEMO_SEEDED'`;
  const sessRes = await client.query(
    `SELECT cs.*
     FROM charging_sessions cs
     INNER JOIN stations st ON st.id = cs.station_id
     WHERE st.substation_id = $1
       AND cs.is_active = TRUE
       ${demoFilter}
     ORDER BY cs.started_at ASC, cs.id ASC
     FOR UPDATE OF cs`,
    [substationId]
  );
  const activeSessions = sessRes.rows;

  const portMaxKw = Number(targetSlot.rated_power_kw);
  const candidateDesiredKw = computeDesiredPowerKw({
    requestedPowerKw: candidateSession.requested_power_kw,
    vehicleMaxKw: candidateSession.vehicle_max_kw,
    portMaxKw,
    nominalPowerKw: candidateSession.nominal_power_kw
  });
  const candidateMinViableKw = getEffectiveMinViableKw(
    { ...candidateSession, nominal_power_kw: candidateDesiredKw },
    portMaxKw
  );

  const hypotheticalSessions = [
    ...activeSessions,
    {
      ...candidateSession,
      id: '__CANDIDATE__',
      station_id: stationId,
      port_max_kw: portMaxKw,
      nominal_power_kw: candidateDesiredKw,
      desiredKw: candidateDesiredKw,
      min_viable_power_kw: candidateMinViableKw,
      status: 'CHARGING',
      started_at: new Date()
    }
  ];

  const { allocatedSessions, externalLoadA } = allocateSubstationSessions(hypotheticalSessions, {
    isStressSimulated
  });

  const candidateAlloc = allocatedSessions.find((s) => s.id === '__CANDIDATE__');

  // Deny admission when even priority shedding cannot maintain minimum viable charging power for the new session
  if (!candidateAlloc || candidateAlloc.status === 'PAUSED' || Number(candidateAlloc.current_power_kw) < candidateMinViableKw - 1e-6) {
    const { externalLoadA: curExt } = allocateSubstationSessions(activeSessions, { isStressSimulated });
    const currentSummary = buildFeederSummary({
      substationId,
      stationIds,
      sessions: activeSessions,
      externalLoadA: isStressSimulated ? curExt : 0,
      isStressSimulated
    });

    if (typeof loggerFn === 'function') {
      await loggerFn(
        `Admission denied at ${substationId} (${stationId} ${candidateSession.slot_id}): feeder at ${currentSummary.feederCurrentA}A / ${ELECTRICAL_MODEL.feederLimitA}A, insufficient headroom for minimum viable ${candidateMinViableKw} kW.`,
        'WARNING',
        'Grid Load Management Engine',
        client
      );
    }

    return {
      admitted: false,
      errorStatus: 409,
      reason: `Insufficient feeder headroom at substation ${substationId} under ${ELECTRICAL_MODEL.feederLimitA}A simulation limit (required min ${candidateMinViableKw} kW, available ${currentSummary.headroomKw} kW).`,
      feederSummary: currentSummary
    };
  }

  // Persist throttles/pauses required on existing lower-priority sessions first
  const existingUpdated = allocatedSessions.filter((s) => s.id !== '__CANDIDATE__');
  await persistAllocatedState(client, {
    substationId,
    stationIds,
    beforeSessions: activeSessions,
    allocatedSessions: existingUpdated,
    externalLoadA,
    isStressSimulated,
    loggerFn
  });

  return {
    admitted: true,
    station: targetStation,
    slot: targetSlot,
    portMaxKw,
    candidateAllocation: {
      desiredKw: candidateDesiredKw,
      minViablePowerKw: candidateMinViableKw,
      gridAllocatedKw: candidateAlloc.grid_allocated_kw,
      deliveredPowerKw: candidateAlloc.current_power_kw,
      status: candidateAlloc.status,
      allocationMode: candidateAlloc.allocationMode,
      limitReason: candidateAlloc.limitReason ?? null,
      feederCapKw: amperesToKw(ELECTRICAL_MODEL.feederLimitA),
      pauseReason: null
    },
    externalLoadA,
    feederSummary: buildFeederSummary({
      substationId,
      stationIds,
      sessions: allocatedSessions,
      externalLoadA,
      isStressSimulated
    })
  };
}

/**
 * Rebalance all active dynamic sessions for a substation (e.g., on stop, completion, stress toggle, or queue change).
 */
async function rebalanceSubstation(client, { substationId, isStressSimulated = false, includeDemoSeeded = false, loggerFn = null }) {
  const { stationIds, activeSessions } = await lockSubstationContext(client, substationId, { includeDemoSeeded });

  const { allocatedSessions, externalLoadA } = allocateSubstationSessions(activeSessions, {
    isStressSimulated
  });

  return persistAllocatedState(client, {
    substationId,
    stationIds,
    beforeSessions: activeSessions,
    allocatedSessions,
    externalLoadA,
    isStressSimulated,
    loggerFn
  });
}

async function rebalanceAllSubstations(client, { isStressSimulated = false, includeDemoSeeded = false, loggerFn = null } = {}) {
  const stRes = await client.query(
    `SELECT DISTINCT substation_id FROM stations ORDER BY substation_id ASC`
  );
  const summaries = [];
  for (const row of stRes.rows) {
    const summary = await rebalanceSubstation(client, {
      substationId: row.substation_id,
      isStressSimulated,
      includeDemoSeeded,
      loggerFn
    });
    summaries.push(summary);
  }
  return summaries;
}

/**
 * Read-only computation of per-substation feeder metrics across all substations.
 */
async function getAllSubstationSummaries({ isStressSimulated = false, includeDemoSeeded = false } = {}) {
  const demoFilter = includeDemoSeeded
    ? ''
    : `AND COALESCE(cs.spec_verification_status, '') <> 'DEMO_SEEDED'`;
  const [stRes, sessRes] = await Promise.all([
    query(`SELECT id, substation_id FROM stations ORDER BY substation_id ASC, id ASC`),
    query(
      `SELECT cs.*, st.substation_id
       FROM charging_sessions cs
       INNER JOIN stations st ON st.id = cs.station_id
       WHERE cs.is_active = TRUE
         ${demoFilter}
       ORDER BY st.substation_id ASC, cs.started_at ASC, cs.id ASC`
    )
  ]);

  const stationsBySub = new Map();
  for (const row of stRes.rows) {
    const arr = stationsBySub.get(row.substation_id) || [];
    arr.push(row.id);
    stationsBySub.set(row.substation_id, arr);
  }

  const sessBySub = new Map();
  for (const row of sessRes.rows) {
    const arr = sessBySub.get(row.substation_id) || [];
    arr.push(row);
    sessBySub.set(row.substation_id, arr);
  }

  const summaries = [];
  for (const [substationId, stationIds] of stationsBySub.entries()) {
    const sessions = sessBySub.get(substationId) || [];
    const { externalLoadA } = allocateSubstationSessions(sessions, { isStressSimulated });
    summaries.push(
      buildFeederSummary({
        substationId,
        stationIds,
        sessions,
        externalLoadA: isStressSimulated ? externalLoadA : 0,
        isStressSimulated
      })
    );
  }
  return summaries;
}

module.exports = {
  ELECTRICAL_MODEL,
  DC_WATTS_PER_AMP,
  kwToAmperes,
  amperesToKw,
  computeDesiredPowerKw,
  getEffectiveMinViableKw,
  deriveSessionAllocationMeta,
  classifyThresholdState,
  buildFeederSummary,
  allocateSubstationSessions,
  admitNewSessionOnSubstation,
  rebalanceSubstation,
  rebalanceAllSubstations,
  getAllSubstationSummaries
};
