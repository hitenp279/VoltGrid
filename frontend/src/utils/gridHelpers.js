/**
 * Shared SCADA, station/port, and event helpers for VoltGrid.
 * Keeps calculations and alert prioritization consistent across overview and detail views.
 */

export const MAX_FEEDER_CURRENT_A = 400;
export const DEFAULT_FEEDER_CAP_KW = 256.95;

export const FEEDER_THRESHOLDS = {
  WARNING_PCT: 80,
  CRITICAL_PCT: 95,
  OVERLOAD_PCT: 100,
  WARNING_CURRENT_A: Number((MAX_FEEDER_CURRENT_A * 0.8).toFixed(1)),
  CRITICAL_CURRENT_A: Number((MAX_FEEDER_CURRENT_A * 0.95).toFixed(1)),
  MAX_CURRENT_A: MAX_FEEDER_CURRENT_A
};

export const TRANSFORMER_TEMP_CONFIG = {
  AMBIENT_C: 30,
  WARNING_C: 60,
  CRITICAL_C: 75
};

/**
 * Resolve effective electrical & thermal configuration from backend telemetry payload,
 * falling back to Stage 2C.3 defaults only before the first backend response arrives.
 */
export function resolveElectricalConfig(telemetry = null) {
  const model = telemetry?.electricalModel || null;
  const feederLimitA =
    typeof model?.feederLimitA === 'number' && Number.isFinite(model.feederLimitA)
      ? model.feederLimitA
      : (typeof telemetry?.feederLimitA === 'number' && Number.isFinite(telemetry.feederLimitA)
        ? telemetry.feederLimitA
        : MAX_FEEDER_CURRENT_A);

  const warningThresholdPct =
    typeof model?.warningThresholdPct === 'number' && Number.isFinite(model.warningThresholdPct)
      ? model.warningThresholdPct
      : (typeof telemetry?.warningThresholdPct === 'number' && Number.isFinite(telemetry.warningThresholdPct)
        ? telemetry.warningThresholdPct
        : FEEDER_THRESHOLDS.WARNING_PCT);

  const criticalThresholdPct =
    typeof model?.criticalThresholdPct === 'number' && Number.isFinite(model.criticalThresholdPct)
      ? model.criticalThresholdPct
      : (typeof telemetry?.criticalThresholdPct === 'number' && Number.isFinite(telemetry.criticalThresholdPct)
        ? telemetry.criticalThresholdPct
        : FEEDER_THRESHOLDS.CRITICAL_PCT);

  const overloadThresholdPct =
    typeof model?.overloadThresholdPct === 'number' && Number.isFinite(model.overloadThresholdPct)
      ? model.overloadThresholdPct
      : FEEDER_THRESHOLDS.OVERLOAD_PCT;

  const warningCurrentA =
    typeof model?.warningCurrentA === 'number' && Number.isFinite(model.warningCurrentA)
      ? model.warningCurrentA
      : Number(((feederLimitA * warningThresholdPct) / 100).toFixed(1));

  const criticalCurrentA =
    typeof model?.criticalCurrentA === 'number' && Number.isFinite(model.criticalCurrentA)
      ? model.criticalCurrentA
      : Number(((feederLimitA * criticalThresholdPct) / 100).toFixed(1));

  const feederCapKw =
    typeof model?.feederCapKw === 'number' && Number.isFinite(model.feederCapKw)
      ? model.feederCapKw
      : (typeof telemetry?.feederCapKw === 'number' && Number.isFinite(telemetry.feederCapKw)
        ? telemetry.feederCapKw
        : DEFAULT_FEEDER_CAP_KW);

  const rawThermal = model?.thermal || telemetry?.thermalModel || null;
  const thermalConfig = {
    AMBIENT_C: typeof rawThermal?.ambientC === 'number' && Number.isFinite(rawThermal.ambientC)
      ? rawThermal.ambientC
      : TRANSFORMER_TEMP_CONFIG.AMBIENT_C,
    WARNING_C: typeof rawThermal?.warningC === 'number' && Number.isFinite(rawThermal.warningC)
      ? rawThermal.warningC
      : TRANSFORMER_TEMP_CONFIG.WARNING_C,
    CRITICAL_C: typeof rawThermal?.criticalC === 'number' && Number.isFinite(rawThermal.criticalC)
      ? rawThermal.criticalC
      : TRANSFORMER_TEMP_CONFIG.CRITICAL_C
  };

  return {
    feederLimitA,
    feederCapKw,
    warningThresholdPct,
    criticalThresholdPct,
    overloadThresholdPct,
    warningCurrentA,
    criticalCurrentA,
    minViablePowerKw:
      typeof model?.defaultMinViablePowerKw === 'number' && Number.isFinite(model.defaultMinViablePowerKw)
        ? model.defaultMinViablePowerKw
        : 3.6,
    simulatedStressDisturbanceA:
      typeof model?.simulatedStressDisturbanceA === 'number' && Number.isFinite(model.simulatedStressDisturbanceA)
        ? model.simulatedStressDisturbanceA
        : 220,
    thermalConfig
  };
}

/**
 * Evaluate transformer winding temperature against the configured ambient-to-critical
 * reference scale (default 30°C to 75°C). Clamps visual fill between 0% and 100%
 * while always preserving the actual temperature reading for display.
 */
export function getTransformerTempState(tempInput, config = TRANSFORMER_TEMP_CONFIG) {
  const AMBIENT_C = config?.AMBIENT_C ?? config?.ambientC ?? TRANSFORMER_TEMP_CONFIG.AMBIENT_C;
  const WARNING_C = config?.WARNING_C ?? config?.warningC ?? TRANSFORMER_TEMP_CONFIG.WARNING_C;
  const CRITICAL_C = config?.CRITICAL_C ?? config?.criticalC ?? TRANSFORMER_TEMP_CONFIG.CRITICAL_C;
  const isValid = typeof tempInput === 'number' && Number.isFinite(tempInput);

  if (!isValid) {
    return {
      isValid: false,
      temperatureC: null,
      displayText: 'Unavailable',
      fillPct: 0,
      status: 'UNAVAILABLE',
      statusLabel: 'NO READING',
      colorScheme: 'neutral'
    };
  }

  const span = CRITICAL_C - AMBIENT_C;
  const rawFill = span > 0 ? ((tempInput - AMBIENT_C) / span) * 100 : 0;
  const fillPct = Number(Math.min(100, Math.max(0, rawFill)).toFixed(1));

  if (tempInput >= CRITICAL_C) {
    return {
      isValid: true,
      temperatureC: tempInput,
      displayText: `${tempInput}°C`,
      fillPct,
      status: 'CRITICAL',
      statusLabel: 'CRITICAL',
      colorScheme: 'rose'
    };
  }

  if (tempInput >= WARNING_C) {
    return {
      isValid: true,
      temperatureC: tempInput,
      displayText: `${tempInput}°C`,
      fillPct,
      status: 'WARNING',
      statusLabel: 'WARNING',
      colorScheme: 'amber'
    };
  }

  return {
    isValid: true,
    temperatureC: tempInput,
    displayText: `${tempInput}°C`,
    fillPct,
    status: 'NORMAL',
    statusLabel: 'STABLE',
    colorScheme: 'emerald'
  };
}

/**
 * Evaluate simulated feeder current against the configured substation operating envelope.
 * Thresholds: Normal (< warningPct), Warning (warningPct to < criticalPct), Critical (criticalPct to 100%), Overload (>100%).
 * Clamps only barWidthPct to [0, 100]; actual currentA and utilizationPct remain unclamped.
 */
export function getFeederLoadState(
  currentInput,
  maxCurrentA = MAX_FEEDER_CURRENT_A,
  thresholds = FEEDER_THRESHOLDS
) {
  const warningPct = thresholds?.WARNING_PCT ?? thresholds?.warningThresholdPct ?? FEEDER_THRESHOLDS.WARNING_PCT;
  const criticalPct = thresholds?.CRITICAL_PCT ?? thresholds?.criticalThresholdPct ?? FEEDER_THRESHOLDS.CRITICAL_PCT;
  const overloadPct = thresholds?.OVERLOAD_PCT ?? thresholds?.overloadThresholdPct ?? FEEDER_THRESHOLDS.OVERLOAD_PCT;
  const isValid = typeof currentInput === 'number' && Number.isFinite(currentInput) && currentInput >= 0;

  if (!isValid || typeof maxCurrentA !== 'number' || !Number.isFinite(maxCurrentA) || maxCurrentA <= 0) {
    return {
      isValid: false,
      currentA: null,
      maxCurrentA,
      utilizationPct: null,
      barWidthPct: 0,
      headroomA: null,
      overloadExcessA: 0,
      isOverload: false,
      status: 'UNAVAILABLE',
      statusLabel: 'UNAVAILABLE',
      colorScheme: 'neutral'
    };
  }

  const rawUtilization = (currentInput / maxCurrentA) * 100;
  const utilizationPct = Number(rawUtilization.toFixed(1));
  const barWidthPct = Number(Math.min(100, Math.max(0, rawUtilization)).toFixed(1));
  const headroomA = Number(Math.max(0, maxCurrentA - currentInput).toFixed(1));
  const overloadExcessA = currentInput > maxCurrentA
    ? Number((currentInput - maxCurrentA).toFixed(1))
    : 0;
  const isOverload = rawUtilization > overloadPct;

  if (isOverload) {
    return {
      isValid: true,
      currentA: currentInput,
      maxCurrentA,
      utilizationPct,
      barWidthPct,
      headroomA: 0,
      overloadExcessA,
      isOverload: true,
      status: 'OVERLOAD',
      statusLabel: 'OVERLOAD',
      colorScheme: 'rose'
    };
  }

  if (utilizationPct >= criticalPct) {
    return {
      isValid: true,
      currentA: currentInput,
      maxCurrentA,
      utilizationPct,
      barWidthPct,
      headroomA,
      overloadExcessA: 0,
      isOverload: false,
      status: 'CRITICAL',
      statusLabel: 'CRITICAL',
      colorScheme: 'rose'
    };
  }

  if (utilizationPct >= warningPct) {
    return {
      isValid: true,
      currentA: currentInput,
      maxCurrentA,
      utilizationPct,
      barWidthPct,
      headroomA,
      overloadExcessA: 0,
      isOverload: false,
      status: 'WARNING',
      statusLabel: 'WARNING',
      colorScheme: 'amber'
    };
  }

  return {
    isValid: true,
    currentA: currentInput,
    maxCurrentA,
    utilizationPct,
    barWidthPct,
    headroomA,
    overloadExcessA: 0,
    isOverload: false,
    status: 'NORMAL',
    statusLabel: 'NORMAL',
    colorScheme: 'emerald'
  };
}

const THRESHOLD_BADGE_MAP = {
  rose: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  amber: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  emerald: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  neutral: 'bg-[#E8DCC8] text-[#556880] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#8CA2BF] dark:border-[#263E63]'
};

const THRESHOLD_BAR_MAP = {
  rose: 'bg-rose-600 dark:bg-rose-500',
  amber: 'bg-amber-500 dark:bg-amber-400',
  emerald: 'bg-emerald-600 dark:bg-emerald-400',
  neutral: 'bg-[#556880]'
};

const THRESHOLD_TEXT_MAP = {
  rose: 'text-rose-700 dark:text-rose-400',
  amber: 'text-amber-700 dark:text-amber-400',
  emerald: 'text-emerald-700 dark:text-emerald-400',
  neutral: 'text-[#556880] dark:text-[#8CA2BF]'
};

export function getThresholdBadgeClasses(colorScheme) {
  return THRESHOLD_BADGE_MAP[colorScheme] || THRESHOLD_BADGE_MAP.neutral;
}

export function getThresholdBarClasses(colorScheme) {
  return THRESHOLD_BAR_MAP[colorScheme] || THRESHOLD_BAR_MAP.neutral;
}

export function getThresholdTextClasses(colorScheme) {
  return THRESHOLD_TEXT_MAP[colorScheme] || THRESHOLD_TEXT_MAP.neutral;
}

/**
 * Parse a numeric kW value from a power string (e.g. "7.2 kW", "150 kW").
 * Returns null if the input is missing or cannot be parsed.
 */
export function parsePowerKw(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const match = value.match(/-?\d+(\.\d+)?/);
  if (!match) return null;
  const parsed = parseFloat(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parse rated kW from a connector label (e.g. "CCS2 180kW", "Type 2 22kW").
 * Returns null if no wattage rating is present.
 */
export function parseConnectorKw(connector) {
  if (typeof connector !== 'string' || !connector.trim()) {
    return null;
  }
  const match = connector.match(/(\d+(?:\.\d+)?)\s*kW/i);
  if (!match) return null;
  const parsed = parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Compute effective power (kW) for a single charging slot, accounting for
 * the user's active session and grid-stress curtailment on FLEXIBLE bays.
 */
/**
 * Build fast lookup maps from backend telemetry.substations and activeAllocations.
 */
export function indexSubstationFeeders(telemetry) {
  const substations = Array.isArray(telemetry?.substations) ? telemetry.substations : [];
  const substationMap = new Map();
  const allocationMap = new Map();

  for (const sub of substations) {
    if (!sub?.substationId) continue;
    substationMap.set(sub.substationId, sub);
    for (const stId of sub.stationIds || []) {
      substationMap.set(`station:${stId}`, sub);
    }
    for (const alloc of sub.activeAllocations || []) {
      if (alloc?.stationId && alloc?.slotId) {
        allocationMap.set(`${alloc.stationId}:${alloc.slotId}`, alloc);
      }
    }
  }

  for (const alloc of telemetry?.activeAllocations || []) {
    if (alloc?.stationId && alloc?.slotId && !allocationMap.has(`${alloc.stationId}:${alloc.slotId}`)) {
      allocationMap.set(`${alloc.stationId}:${alloc.slotId}`, alloc);
    }
  }

  return { substationMap, allocationMap };
}

/**
 * Compute delivered power (kW) for a single charging slot, preferring backend allocation
 * from telemetry.activeAllocations or activeSession over fallback bay metadata.
 */
export function getEffectiveSlotPowerKw(slot, isCritical, activeSession, stationId, dynamicAlloc = null) {
  if (!slot) return 0;

  if (dynamicAlloc && typeof dynamicAlloc.deliveredPowerKw === 'number' && Number.isFinite(dynamicAlloc.deliveredPowerKw)) {
    return dynamicAlloc.deliveredPowerKw;
  }

  const isUserActive = Boolean(
    activeSession?.isActive &&
    activeSession.stationId === stationId &&
    activeSession.slotId === slot.id
  );

  if (isUserActive && typeof activeSession.currentPowerKw === 'number' && Number.isFinite(activeSession.currentPowerKw)) {
    return activeSession.currentPowerKw;
  }

  if (slot.status !== 'OCCUPIED' && slot.status !== 'CHARGING' && slot.status !== 'THROTTLED') {
    return 0;
  }

  if (isCritical && slot.priority === 'FLEXIBLE' && !dynamicAlloc) {
    return 0.5;
  }

  return parsePowerKw(slot.allocatedPower) ?? 0;
}

/**
 * Calculate total displayed EV power (kW) for a station across its bays.
 */
export function getStationLoadKw(station, isCritical, activeSession, allocationMap = null) {
  if (!station?.slots?.length) return 0;
  return station.slots.reduce((total, slot) => {
    const alloc = allocationMap?.get(`${station.id}:${slot.id}`) || null;
    return total + getEffectiveSlotPowerKw(slot, isCritical, activeSession, station.id, alloc);
  }, 0);
}

/**
 * Evaluate overall station operational status badge metadata.
 */
export function getStationStatus(station, isCritical, substationSummary = null, allocationMap = null) {
  if (station?.status === 'OFFLINE' || station?.status === 'FAULT') {
    return {
      label: station.status,
      classes: station.status === 'FAULT'
        ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
        : 'bg-[#E8DCC8] text-[#556880] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#8CA2BF] dark:border-[#263E63]'
    };
  }

  const slots = station?.slots || [];
  const stationAllocations = allocationMap
    ? slots.map(s => allocationMap.get(`${station.id}:${s.id}`)).filter(Boolean)
    : [];
  const hasPausedDynamic = stationAllocations.some(a => a.status === 'PAUSED');
  const hasThrottledDynamic = stationAllocations.some(a => a.status === 'THROTTLED');

  if (substationSummary?.thresholdState === 'OVERLOAD') {
    return {
      label: 'OVERLOAD',
      classes: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
    };
  }

  // Only mark a station PAUSED LOAD / THROTTLED when this station itself has curtailed dynamic sessions.
  // Idle stations with zero dynamic sessions must reflect feeder health rather than another hub's throttling.
  if (hasPausedDynamic || hasThrottledDynamic) {
    return {
      label: hasPausedDynamic && !hasThrottledDynamic ? 'PAUSED LOAD' : 'THROTTLED',
      classes: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
    };
  }

  if (substationSummary?.thresholdState === 'CRITICAL' || substationSummary?.thresholdState === 'WARNING') {
    return {
      label: substationSummary.thresholdState,
      classes: substationSummary.thresholdState === 'CRITICAL'
        ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
        : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
    };
  }

  const totalSlots = station?.totalSlots || slots.length || 1;
  const occupiedCount = slots.length
    ? slots.filter(s => s.status === 'OCCUPIED' || s.status === 'CHARGING').length
    : (station?.occupiedSlots || 0);

  if (station?.status === 'HIGH_LOAD' || occupiedCount / totalSlots >= 0.75) {
    return {
      label: 'HIGH LOAD',
      classes: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
    };
  }

  return {
    label: 'ONLINE',
    classes: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
  };
}

function formatNullableKwLabel(val, suffix = ' kW') {
  return typeof val === 'number' && Number.isFinite(val) ? `${val}${suffix}` : null;
}

/**
 * Evaluate display state for an individual charging port, distinguishing dynamically managed
 * sessions (with requested / vehicle / port / allocated / delivered kW and PAUSED/THROTTLED state)
 * from DEMO_SEEDED background bay occupancy.
 */
export function getPortDisplayState(station, slot, isCritical, activeSession, dynamicAlloc = null, backendConnected = true) {
  const isUserActive = Boolean(
    activeSession?.isActive &&
    activeSession.stationId === station?.id &&
    activeSession.slotId === slot?.id
  );

  const connectorLabel = slot?.connector || 'Unavailable';
  const ratedKw = parseConnectorKw(slot?.connector)
    ?? (typeof slot?.ratedPowerKw === 'number' ? slot.ratedPowerKw : null);
  const ratedPowerText = ratedKw !== null ? `${ratedKw} kW` : '—';

  if (slot?.status === 'OFFLINE' || station?.status === 'OFFLINE') {
    return {
      statusKey: 'OFFLINE',
      statusText: 'OFFLINE',
      badgeClasses: 'bg-[#E8DCC8] text-[#556880] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#8CA2BF] dark:border-[#263E63]',
      connectorLabel,
      ratedPowerText,
      powerText: '0 kW',
      nominalPowerText: null,
      requestedPowerText: null,
      vehicleMaxPowerText: null,
      gridAllocatedText: null,
      deliveredPowerText: '0 kW',
      energyDeliveredText: null,
      batteryPct: null,
      vehicleText: 'Node Offline',
      priority: null,
      departure: null,
      pauseReason: null,
      isThrottled: false,
      isPaused: false,
      isDynamicManaged: false,
      isDemoSeeded: false,
      isUserActive: false
    };
  }

  if (slot?.status === 'MAINTENANCE') {
    return {
      statusKey: 'MAINTENANCE',
      statusText: 'MAINTENANCE',
      badgeClasses: 'bg-[#E8DCC8] text-[#556880] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#8CA2BF] dark:border-[#263E63]',
      connectorLabel,
      ratedPowerText,
      powerText: '0 kW',
      nominalPowerText: null,
      requestedPowerText: null,
      vehicleMaxPowerText: null,
      gridAllocatedText: null,
      deliveredPowerText: '0 kW',
      energyDeliveredText: null,
      batteryPct: null,
      vehicleText: 'Out of Service',
      priority: null,
      departure: null,
      pauseReason: null,
      isThrottled: false,
      isPaused: false,
      isDynamicManaged: false,
      isDemoSeeded: false,
      isUserActive: false
    };
  }

  if (slot?.status === 'AVAILABLE' && !isUserActive && !dynamicAlloc) {
    return {
      statusKey: 'AVAILABLE',
      statusText: 'AVAILABLE',
      badgeClasses: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
      connectorLabel,
      ratedPowerText,
      powerText: '0 kW',
      nominalPowerText: null,
      requestedPowerText: null,
      vehicleMaxPowerText: null,
      gridAllocatedText: null,
      deliveredPowerText: '0 kW',
      energyDeliveredText: null,
      batteryPct: null,
      vehicleText: 'Unoccupied',
      priority: null,
      departure: null,
      pauseReason: null,
      isThrottled: false,
      isPaused: false,
      isDynamicManaged: false,
      isDemoSeeded: false,
      isUserActive: false
    };
  }

  const isDynamicManaged = Boolean(dynamicAlloc || isUserActive);
  const isDemoSeeded = !isDynamicManaged && slot?.status === 'OCCUPIED' && backendConnected;

  const backendStatus = dynamicAlloc?.status || (isUserActive ? activeSession?.status : null);
  const effectivePriority = dynamicAlloc?.priority
    || (isUserActive ? activeSession?.priority : null)
    || slot?.priority
    || null;

  const isPaused = backendStatus === 'PAUSED';
  const isThrottled = backendStatus === 'THROTTLED'
    || (!isDynamicManaged && Boolean(isCritical && effectivePriority === 'FLEXIBLE'));

  const rawVehicle = dynamicAlloc?.vehicleName
    || (isUserActive ? activeSession?.vehicle : null)
    || slot?.vehicle;
  const vehicleText = typeof rawVehicle === 'string' && rawVehicle.trim()
    ? rawVehicle
    : 'Unavailable';

  const rawBattery = isUserActive ? activeSession?.batteryPct : slot?.battery;
  const batteryPct = typeof rawBattery === 'number' && Number.isFinite(rawBattery)
    ? Math.min(100, Math.max(0, Math.round(rawBattery)))
    : null;

  const requestedKw = dynamicAlloc?.requestedPowerKw ?? (isUserActive ? activeSession?.requestedPowerKw : null);
  const vehicleMaxKw = dynamicAlloc?.vehicleMaxKw ?? (isUserActive ? activeSession?.vehicleMaxKw : null);
  const gridAllocatedKw = dynamicAlloc?.gridAllocatedKw ?? (isUserActive ? activeSession?.gridAllocatedKw : null);
  const deliveredKw = dynamicAlloc?.deliveredPowerKw
    ?? (isUserActive ? activeSession?.currentPowerKw : null)
    ?? (isPaused ? 0 : null);
  const energyDeliveredKwh = dynamicAlloc?.energyDeliveredKwh
    ?? (isUserActive ? activeSession?.energyDeliveredKwh : null);
  const energyDeliveredText =
    typeof energyDeliveredKwh === 'number' && Number.isFinite(energyDeliveredKwh)
      ? `${energyDeliveredKwh.toFixed(3)} kWh`
      : null;

  let powerText = 'Unavailable';
  if (typeof deliveredKw === 'number' && Number.isFinite(deliveredKw)) {
    powerText = `${deliveredKw} kW`;
  } else if (typeof slot?.allocatedPower === 'string' && slot.allocatedPower.trim()) {
    powerText = slot.allocatedPower;
  }

  let nominalPowerText = null;
  if (typeof requestedKw === 'number' && Number.isFinite(requestedKw)) {
    nominalPowerText = `${requestedKw} kW`;
  } else if (isUserActive && typeof activeSession?.nominalPowerKw === 'number' && Number.isFinite(activeSession.nominalPowerKw)) {
    nominalPowerText = `${activeSession.nominalPowerKw} kW`;
  } else if (typeof slot?.allocatedPower === 'string' && slot.allocatedPower.trim()) {
    nominalPowerText = slot.allocatedPower;
  }

  const rawDeparture = isUserActive ? activeSession?.departureTime : slot?.departure;
  const departure = typeof rawDeparture === 'string' && rawDeparture.trim() ? rawDeparture : null;
  const pauseReason = dynamicAlloc?.pauseReason || (isUserActive ? activeSession?.pauseReason : null) || null;

  let statusKey = 'OCCUPIED';
  let statusText = isDynamicManaged ? 'CHARGING' : 'OCCUPIED';
  let badgeClasses = 'bg-[#172A46]/10 text-[#172A46] border-[#172A46]/30 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30 font-bold';

  if (isPaused) {
    statusKey = 'PAUSED';
    statusText = 'PAUSED';
    badgeClasses = 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
  } else if (isThrottled) {
    statusKey = 'THROTTLED';
    statusText = 'THROTTLED';
    badgeClasses = 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800';
  } else if (isDynamicManaged) {
    statusKey = 'OCCUPIED';
    statusText = 'CHARGING';
    badgeClasses = 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
  }

  return {
    statusKey,
    statusText,
    badgeClasses,
    connectorLabel,
    ratedPowerText,
    powerText,
    nominalPowerText,
    requestedPowerText: formatNullableKwLabel(requestedKw),
    vehicleMaxPowerText: formatNullableKwLabel(vehicleMaxKw),
    gridAllocatedText: formatNullableKwLabel(gridAllocatedKw),
    deliveredPowerText: powerText,
    energyDeliveredText,
    batteryPct,
    vehicleText,
    priority: effectivePriority,
    departure,
    pauseReason,
    isThrottled,
    isPaused,
    isDynamicManaged,
    isDemoSeeded,
    isUserActive
  };
}

/**
 * Aggregate fleet-wide charging infrastructure statistics and managed vs demo load breakdown.
 */
export function summarizeInfrastructure(stations = [], isCritical = false, activeSession = null, telemetry = null) {
  const { allocationMap } = indexSubstationFeeders(telemetry);
  const allSlots = stations.flatMap(st => st.slots || []);
  const activePorts = allSlots.filter(sl => sl.status === 'OCCUPIED' || sl.status === 'CHARGING').length;
  const availablePorts = allSlots.filter(sl => sl.status === 'AVAILABLE').length;
  const maintenancePorts = allSlots.filter(sl => sl.status === 'MAINTENANCE').length;

  const substations = Array.isArray(telemetry?.substations) ? telemetry.substations : [];
  const hasBackendSubstations = substations.length > 0 && telemetry?.backendConnected;

  const dynamicManagedPorts = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.activeSessionCount || 0), 0)
    : allocationMap.size;
  const throttledPorts = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.throttledCount || 0), 0)
    : (isCritical
      ? allSlots.filter(sl => sl.priority === 'FLEXIBLE' && (sl.status === 'OCCUPIED' || sl.status === 'CHARGING')).length
      : 0);
  const pausedPorts = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.pausedCount || 0), 0)
    : 0;
  const demoSeededPorts = Math.max(0, activePorts - dynamicManagedPorts);

  const managedDeliveredKw = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (typeof s.aggregateDeliveredKw === 'number' ? s.aggregateDeliveredKw : 0), 0)
    : null;

  const totalInfrastructureLoadKw = stations.reduce(
    (acc, st) => acc + getStationLoadKw(st, isCritical, activeSession, allocationMap),
    0
  );

  return {
    totalStations: stations.length,
    totalPorts: allSlots.length,
    activePorts,
    availablePorts,
    maintenancePorts,
    throttledPorts,
    pausedPorts,
    dynamicManagedPorts,
    demoSeededPorts,
    managedDeliveredKw,
    totalInfrastructureLoadKw
  };
}

/**
 * Parse event timestamp strings (ISO or local HH:MM:SS AM/PM) into a numeric
 * comparable value for deterministic sorting. Returns null if unparseable.
 */
export function parseEventTimestampMs(timestampStr) {
  if (typeof timestampStr !== 'string' || !timestampStr.trim()) {
    return null;
  }

  const trimmed = timestampStr.trim();

  // Handle 12-hour or 24-hour time-of-day strings (e.g. "11:42:15 PM", "23:42:15")
  const timeMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (timeMatch) {
    let hours = parseInt(timeMatch[1], 10);
    const minutes = parseInt(timeMatch[2], 10);
    const seconds = parseInt(timeMatch[3] || '0', 10);
    const meridiem = timeMatch[4]?.toUpperCase();

    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;

    return ((hours * 3600) + (minutes * 60) + seconds) * 1000;
  }

  const parsedDate = Date.parse(trimmed);
  return Number.isNaN(parsedDate) ? null : parsedDate;
}

/**
 * Determine severity rank for SCADA event prioritization (higher = more urgent).
 */
export function getEventSeverityRank(evt) {
  const type = (evt?.type || '').toUpperCase();
  const msg = (evt?.message || '').toLowerCase();

  if (type === 'CRITICAL') return 3;
  if (type === 'WARNING') return 2;
  if (
    msg.includes('overload') ||
    msg.includes('throttle') ||
    msg.includes('shed') ||
    msg.includes('fault') ||
    msg.includes('offline') ||
    msg.includes('temperature') ||
    msg.includes('curtail')
  ) {
    return 1;
  }
  return 0;
}

/**
 * Sort events newest-first using actual timestamps while preserving original array order on ties.
 */
export function sortEventsByTimestamp(events = []) {
  return events
    .map((evt, index) => ({
      evt,
      index,
      ts: parseEventTimestampMs(evt?.timestamp)
    }))
    .sort((a, b) => {
      if (a.ts !== null && b.ts !== null && a.ts !== b.ts) {
        return b.ts - a.ts;
      }
      if (a.ts !== null && b.ts === null) return -1;
      if (a.ts === null && b.ts !== null) return 1;
      return a.index - b.index;
    })
    .map(item => item.evt);
}

/**
 * Determine whether an EV queue entry is currently throttled, accounting for
 * both explicit item throttling and active grid-stress curtailment on FLEXIBLE items.
 */
export function isQueueItemThrottled(item, isCritical) {
  if (!item) return false;
  const isDemo = String(item.id || '').startsWith('EV_BAY_');
  const statusUpper = String(item.status || '').toUpperCase();
  return Boolean(
    item.throttled ||
    statusUpper.includes('THROTTLED') ||
    statusUpper === 'QUEUED' ||
    (isDemo && isCritical && item.priority === 'FLEXIBLE')
  );
}

/**
 * Format an EV queue entry for display using actual backend currentPower and status without overriding dynamic rows.
 */
export function getQueueItemDisplayState(item, stations = [], isCritical = false) {
  const station = stations.find(s => s.id === item?.stationId);
  const stationName = station?.name || item?.stationName || (item?.stationId ? item.stationId : 'Unavailable');
  const portId = item?.slotId || (typeof item?.id === 'string' && item.id.startsWith('EV_') ? item.id.replace('EV_', '').replace('_', '-') : item?.id) || 'Unavailable';

  const isDemo = String(item?.id || '').startsWith('EV_BAY_');
  const statusUpper = String(item?.status || '').toUpperCase();
  const isPaused = statusUpper === 'QUEUED' || statusUpper === 'PAUSED';
  const throttled = isQueueItemThrottled(item, isCritical);
  const nominalKw = parsePowerKw(item?.nominalPower);
  const rawCurrentKw = typeof item?.currentPowerKw === 'number' && Number.isFinite(item.currentPowerKw)
    ? item.currentPowerKw
    : parsePowerKw(item?.currentPower);

  let currentPowerText = 'Unavailable';
  if (typeof item?.currentPower === 'string' && item.currentPower.trim()) {
    currentPowerText = item.currentPower;
  } else if (isPaused) {
    currentPowerText = '0 kW';
  } else if (isDemo && throttled) {
    currentPowerText = '0.5 kW';
  } else if (typeof item?.nominalPower === 'string' && item.nominalPower.trim()) {
    currentPowerText = item.nominalPower;
  }

  const nominalPowerText = typeof item?.nominalPower === 'string' && item.nominalPower.trim()
    ? item.nominalPower
    : 'Unavailable';

  const batteryPct = typeof item?.batteryPct === 'number' && Number.isFinite(item.batteryPct)
    ? Math.min(100, Math.max(0, Math.round(item.batteryPct)))
    : null;
  const targetPct = typeof item?.targetPct === 'number' && Number.isFinite(item.targetPct)
    ? Math.min(100, Math.max(0, Math.round(item.targetPct)))
    : null;

  const departureTime = typeof item?.departureTime === 'string' && item.departureTime.trim()
    ? item.departureTime
    : null;
  const timeRemainingMinutes = typeof item?.timeRemainingMinutes === 'number' && Number.isFinite(item.timeRemainingMinutes)
    ? item.timeRemainingMinutes
    : null;

  return {
    id: item?.id || 'Unavailable',
    stationId: item?.stationId || null,
    stationName,
    portId,
    isDemoRow: isDemo,
    isPaused,
    vehicleName: typeof item?.vehicleName === 'string' && item.vehicleName.trim() ? item.vehicleName : 'Unavailable',
    licensePlate: typeof item?.licensePlate === 'string' && item.licensePlate.trim() ? item.licensePlate : 'Unavailable',
    connector: typeof item?.connector === 'string' && item.connector.trim() ? item.connector : 'Unavailable',
    priority: item?.priority || 'UNSPECIFIED',
    priorityReason: typeof item?.priorityReason === 'string' && item.priorityReason.trim()
      ? item.priorityReason
      : 'No scheduling rationale provided for this session.',
    batteryPct,
    targetPct,
    departureTime,
    timeRemainingMinutes,
    nominalKw,
    rawCurrentKw,
    currentPowerText,
    nominalPowerText,
    throttled,
    statusText: isPaused
      ? 'PAUSED (QUEUED)'
      : (typeof item?.status === 'string' && item.status.trim()
        ? item.status
        : (throttled ? 'THROTTLED (GRID RELIEF)' : 'CHARGING'))
  };
}

/**
 * Prioritize high-severity/grid-critical alerts for the compact overview while
 * keeping timestamp order stable and never dropping events from the store.
 */
export function getPrioritizedOverviewAlerts(events = [], limit = 3) {
  return events
    .map((evt, index) => ({
      evt,
      index,
      rank: getEventSeverityRank(evt),
      ts: parseEventTimestampMs(evt?.timestamp)
    }))
    .sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      if (a.ts !== null && b.ts !== null && a.ts !== b.ts) {
        return b.ts - a.ts;
      }
      return a.index - b.index;
    })
    .slice(0, limit)
    .map(item => item.evt);
}

/**
 * Extract canonical EV connector family from a station bay label (e.g. "CCS2 180kW" -> "CCS2").
 */
export function parseConnectorType(connector) {
  if (typeof connector !== 'string' || !connector.trim()) {
    return null;
  }
  const normalized = connector.toLowerCase();
  if (normalized.includes('ccs2') || normalized.includes('ccs 2') || normalized.includes('ccs-2')) {
    return 'CCS2';
  }
  if (normalized.includes('type 2') || normalized.includes('type-2') || normalized.includes('type2')) {
    return 'Type 2';
  }
  if (normalized.includes('chademo')) {
    return 'CHAdeMO';
  }
  return null;
}

export function isAcConnectorType(connectorType) {
  return connectorType === 'Type 2';
}

/**
 * Normalize a user-supplied custom vehicle entry. Unverified fields are explicitly tagged
 * and optional max charging power stays null unless provided.
 */
export function buildCustomVehicleSpec({
  name = '',
  batteryCapacityKwh = '',
  connectorType = 'CCS2',
  maxPowerKw = ''
} = {}) {
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  const parsedCapacity = parseFloat(batteryCapacityKwh);
  const battery = Number.isFinite(parsedCapacity) && parsedCapacity > 0 ? parsedCapacity : null;
  const parsedMaxPower = parseFloat(maxPowerKw);
  const maxKw = Number.isFinite(parsedMaxPower) && parsedMaxPower > 0 ? parsedMaxPower : null;
  const canonicalConnector = parseConnectorType(connectorType) || (typeof connectorType === 'string' && connectorType.trim() ? connectorType.trim() : null);

  return {
    id: 'custom-vehicle',
    isCustom: true,
    manufacturer: 'Custom',
    model: trimmedName,
    variant: 'User-provided (Unverified)',
    batteryCapacityKwh: battery,
    supportedConnectors: canonicalConnector ? [canonicalConnector] : [],
    maxAcPowerKw: canonicalConnector === 'Type 2' ? maxKw : null,
    maxDcPowerKw: canonicalConnector && canonicalConnector !== 'Type 2' ? maxKw : null,
    maxChargingPowerKw: maxKw,
    specSource: 'Driver custom entry (unverified)',
    verificationStatus: 'User-provided (Unverified)'
  };
}

/**
 * Check compatibility between a vehicle specification and a selected station bay,
 * and determine effective charging power from the lowest active constraint
 * (vehicle limit, port rating, or grid-relief curtailment).
 */
export function checkVehiclePortCompatibility({
  vehicle,
  slot,
  stationMaxPowerKw = null,
  substationFeeder = null,
  priority = 'NORMAL',
  requestedPowerKw = null
} = {}) {
  if (!slot || slot.status !== 'AVAILABLE') {
    return {
      status: 'BAY_UNAVAILABLE',
      compatible: false,
      label: 'Charging bay unavailable',
      reason: 'Select an available charging bay to check compatibility and configure charging.',
      portConnectorType: parseConnectorType(slot?.connector),
      portRatedKw: parseConnectorKw(slot?.connector),
      vehicleMaxKw: null,
      gridAllocatedKw: null,
      expectedFeederPowerKw: null,
      feederCapKw: null,
      isFeederLimited: false,
      feederExplanation: null,
      effectiveNominalKw: null,
      effectivePowerKw: null,
      limitingFactor: null,
      limitingExplanation: null
    };
  }

  const portConnectorType = parseConnectorType(slot.connector);
  const portRatedKw = parseConnectorKw(slot.connector)
    ?? (typeof stationMaxPowerKw === 'number' && Number.isFinite(stationMaxPowerKw) ? stationMaxPowerKw : null);

  const hasValidCapacity = typeof vehicle?.batteryCapacityKwh === 'number' && Number.isFinite(vehicle.batteryCapacityKwh) && vehicle.batteryCapacityKwh > 0;
  const hasConnectors = Array.isArray(vehicle?.supportedConnectors) && vehicle.supportedConnectors.length > 0;

  if (!vehicle || !hasValidCapacity || !hasConnectors || !portConnectorType) {
    return {
      status: 'VEHICLE_SPEC_UNAVAILABLE',
      compatible: false,
      label: 'Vehicle specification unavailable',
      reason: !portConnectorType
        ? 'Selected charging bay connector specification is unavailable.'
        : 'Select a vehicle from the catalogue or enter valid battery and connector specifications.',
      portConnectorType,
      portRatedKw,
      vehicleMaxKw: null,
      gridAllocatedKw: null,
      expectedFeederPowerKw: null,
      feederCapKw: null,
      isFeederLimited: false,
      feederExplanation: null,
      effectiveNominalKw: null,
      effectivePowerKw: null,
      limitingFactor: null,
      limitingExplanation: null
    };
  }

  const supportsConnector = vehicle.supportedConnectors.some(
    c => typeof c === 'string' && c.toLowerCase() === portConnectorType.toLowerCase()
  );

  if (!supportsConnector) {
    const vehicleName = vehicle.isCustom
      ? (vehicle.model || 'Custom vehicle')
      : [vehicle.manufacturer, vehicle.model].filter(Boolean).join(' ');
    return {
      status: 'INCOMPATIBLE_CONNECTOR',
      compatible: false,
      label: 'Incompatible connector',
      reason: `${vehicleName} supports ${vehicle.supportedConnectors.join(' / ')} and cannot connect to this ${portConnectorType} bay.`,
      portConnectorType,
      portRatedKw,
      vehicleMaxKw: null,
      gridAllocatedKw: null,
      expectedFeederPowerKw: null,
      feederCapKw: null,
      isFeederLimited: false,
      feederExplanation: null,
      effectiveNominalKw: null,
      effectivePowerKw: null,
      limitingFactor: null,
      limitingExplanation: null
    };
  }

  const isAc = isAcConnectorType(portConnectorType);
  const rawVehicleMax = vehicle.isCustom
    ? vehicle.maxChargingPowerKw
    : (isAc ? vehicle.maxAcPowerKw : vehicle.maxDcPowerKw);
  const vehicleMaxKw = typeof rawVehicleMax === 'number' && Number.isFinite(rawVehicleMax) && rawVehicleMax > 0
    ? rawVehicleMax
    : null;

  const parsedReqKw = typeof requestedPowerKw === 'number' && Number.isFinite(requestedPowerKw) && requestedPowerKw > 0
    ? requestedPowerKw
    : null;

  const nominalCaps = [vehicleMaxKw, portRatedKw, parsedReqKw].filter(
    v => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  const effectiveNominalKw = nominalCaps.length > 0
    ? Number(Math.min(...nominalCaps).toFixed(2))
    : null;

  const headroomKw = typeof substationFeeder?.headroomKw === 'number' && Number.isFinite(substationFeeder.headroomKw)
    ? substationFeeder.headroomKw
    : null;
  const feederCapKw = typeof substationFeeder?.feederCapKw === 'number' && Number.isFinite(substationFeeder.feederCapKw)
    ? substationFeeder.feederCapKw
    : DEFAULT_FEEDER_CAP_KW;
  const feederLimitA = typeof substationFeeder?.feederLimitA === 'number' && Number.isFinite(substationFeeder.feederLimitA)
    ? substationFeeder.feederLimitA
    : MAX_FEEDER_CURRENT_A;

  const effectivePowerKw = effectiveNominalKw;
  const expectedFeederPowerKw =
    effectiveNominalKw !== null && headroomKw !== null
      ? Number(Math.max(0, Math.min(effectiveNominalKw, headroomKw)).toFixed(2))
      : effectiveNominalKw;

  const isFeederLimited = Boolean(
    effectiveNominalKw !== null &&
    expectedFeederPowerKw !== null &&
    expectedFeederPowerKw < effectiveNominalKw - 0.01
  );

  let limitingFactor = null;
  let limitingExplanation = 'Effective power specification unavailable.';

  if (vehicleMaxKw !== null && portRatedKw !== null) {
    if (vehicleMaxKw < portRatedKw) {
      limitingFactor = 'VEHICLE_MAX';
      limitingExplanation = `Hardware nominal ${effectivePowerKw} kW: limited by vehicle ${isAc ? 'AC' : 'DC'} max (${vehicleMaxKw} kW) below bay ${portRatedKw} kW rating.`;
    } else if (portRatedKw < vehicleMaxKw) {
      limitingFactor = 'PORT_RATED';
      limitingExplanation = `Hardware nominal ${effectivePowerKw} kW: limited by bay ${portRatedKw} kW rating (vehicle supports up to ${vehicleMaxKw} kW).`;
    } else {
      limitingFactor = 'PORT_RATED';
      limitingExplanation = `Hardware nominal ${effectivePowerKw} kW: matches both vehicle max and bay rating (${portRatedKw} kW).`;
    }
  } else if (portRatedKw !== null) {
    limitingFactor = 'UNVERIFIED_VEHICLE_MAX';
    limitingExplanation = `Hardware nominal ${effectivePowerKw} kW: using bay rating (${portRatedKw} kW); vehicle max power is not specified.`;
  } else if (vehicleMaxKw !== null) {
    limitingFactor = 'VEHICLE_MAX';
    limitingExplanation = `Hardware nominal ${effectivePowerKw} kW: limited by vehicle max (${vehicleMaxKw} kW); bay rating unavailable.`;
  }

  let feederExplanation = null;
  if (headroomKw !== null && effectiveNominalKw !== null) {
    const subLabel = substationFeeder?.substationId || 'Substation Feeder';
    if (headroomKw <= 0) {
      feederExplanation = `${subLabel} currently has 0 kW headroom (${substationFeeder.feederCurrentA} A / ${feederLimitA} A). Admission under ${priority} priority may shed lower-priority sessions or be declined.`;
    } else if (isFeederLimited) {
      feederExplanation = `Feeder headroom estimate: expected ~${expectedFeederPowerKw} kW (${subLabel} has ${headroomKw} kW available within the ${feederLimitA} A envelope, below vehicle/bay nominal ${effectiveNominalKw} kW). Estimate is not guaranteed; backend manages final dispatch.`;
    } else {
      feederExplanation = `Feeder headroom estimate: ${headroomKw} kW available on ${subLabel} (${substationFeeder.feederCurrentA} A / ${feederLimitA} A); sufficient headroom for ${expectedFeederPowerKw} kW (${priority} priority, subject to live dispatch).`;
    }
    limitingExplanation += ` ${feederExplanation}`;
  }

  return {
    status: 'COMPATIBLE',
    compatible: true,
    label: 'Compatible',
    reason: `${portConnectorType} connector matches vehicle charge port.`,
    portConnectorType,
    portRatedKw,
    vehicleMaxKw,
    requestedPowerKw: effectiveNominalKw,
    gridAllocatedKw: null,
    substationHeadroomKw: headroomKw,
    feederCapKw,
    expectedFeederPowerKw,
    isFeederLimited,
    feederExplanation,
    effectiveNominalKw,
    effectivePowerKw,
    limitingFactor,
    limitingExplanation
  };
}

/**
 * Validate driver charging configuration parameters before dispatching a session.
 */
export function validateChargingConfig({
  vehicle,
  slot,
  currentSoc,
  targetSoc,
  departureTime
} = {}) {
  const errors = {};

  if (!slot || slot.status !== 'AVAILABLE') {
    errors.slot = 'Select an available charging bay.';
  }

  if (!vehicle) {
    errors.vehicle = 'Select a vehicle from the catalogue or choose Custom Vehicle.';
  } else {
    if (vehicle.isCustom && !(typeof vehicle.model === 'string' && vehicle.model.trim())) {
      errors.customName = 'Enter a name for your custom vehicle.';
    }
    if (!(typeof vehicle.batteryCapacityKwh === 'number' && Number.isFinite(vehicle.batteryCapacityKwh) && vehicle.batteryCapacityKwh > 0)) {
      errors.batteryCapacity = 'Enter a valid battery capacity greater than 0 kWh.';
    }
  }

  const curr = Number(currentSoc);
  const target = Number(targetSoc);
  const currValid = currentSoc !== '' && currentSoc !== null && currentSoc !== undefined && Number.isFinite(curr) && curr >= 0 && curr <= 100;
  const targetValid = targetSoc !== '' && targetSoc !== null && targetSoc !== undefined && Number.isFinite(target) && target >= 0 && target <= 100;

  if (!currValid) {
    errors.currentSoc = 'Current SoC must be between 0% and 100%.';
  }
  if (!targetValid) {
    errors.targetSoc = 'Target SoC must be between 0% and 100%.';
  } else if (currValid && target <= curr) {
    errors.targetSoc = 'Target SoC must be greater than Current SoC.';
  }

  const dep = typeof departureTime === 'string' ? departureTime.trim() : '';
  const validTimePattern = /^((0?[1-9]|1[0-2]):[0-5]\d\s*(AM|PM)|([01]?\d|2[0-3]):[0-5]\d)$/i;
  if (!dep || !validTimePattern.test(dep)) {
    errors.departureTime = 'Enter a valid departure time (e.g. 08:00 AM or 20:00).';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors
  };
}

/**
 * Format duration in minutes into a compact human-readable label.
 */
export function formatEstimatedDuration(minutes) {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return 'Unavailable';
  }
  const rounded = Math.round(minutes);
  if (rounded < 60) {
    return `~${rounded} min`;
  }
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins > 0 ? `~${hrs}h ${mins}m` : `~${hrs}h`;
}

/**
 * Calculate estimated charging energy, ideal duration, and tariff cost.
 * All outputs are explicitly flagged as estimates (real sessions vary with thermal taper and grid state).
 */
export function calculateChargingEstimate({
  batteryCapacityKwh,
  currentSoc,
  targetSoc,
  effectivePowerKw,
  pricingPerKwh
} = {}) {
  const cap = Number(batteryCapacityKwh);
  const curr = Number(currentSoc);
  const target = Number(targetSoc);

  if (
    !Number.isFinite(cap) || cap <= 0 ||
    !Number.isFinite(curr) || curr < 0 || curr > 100 ||
    !Number.isFinite(target) || target <= curr || target > 100
  ) {
    return {
      isEstimate: true,
      energyRequiredKwh: null,
      estimatedMinutes: null,
      estimatedDurationText: 'Unavailable',
      estimatedCostInr: null,
      costText: 'Unavailable'
    };
  }

  const energyRequiredKwh = Number(((cap * (target - curr)) / 100).toFixed(2));
  const power = Number(effectivePowerKw);
  const estimatedMinutes = Number.isFinite(power) && power > 0
    ? Math.max(1, Math.round((energyRequiredKwh / power) * 60))
    : null;

  const tariff = typeof pricingPerKwh === 'number' && Number.isFinite(pricingPerKwh)
    ? pricingPerKwh
    : null;
  const estimatedCostInr = tariff !== null
    ? Number((energyRequiredKwh * tariff).toFixed(2))
    : null;

  return {
    isEstimate: true,
    energyRequiredKwh,
    estimatedMinutes,
    estimatedDurationText: formatEstimatedDuration(estimatedMinutes),
    estimatedCostInr,
    costText: estimatedCostInr !== null ? `~₹ ${estimatedCostInr.toFixed(2)}` : 'Tariff unavailable'
  };
}

/**
 * Normalize and validate a vehicle registration plate for safe UI rendering.
 * Returns null if missing/placeholder so no hardcoded fallback plate is shown.
 */
export function formatVehicleRegistration(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lowered = trimmed.toLowerCase();
  if (lowered === 'undefined' || lowered === 'null' || lowered === 'n/a' || lowered === 'none') {
    return null;
  }
  return trimmed;
}

/**
 * Format an active or historical session timestamp into readable local date/time.
 * Preserves short client clock strings and returns "—" safely for missing/invalid inputs.
 */
export function formatSessionStartTime(value) {
  if (value === null || value === undefined) return '—';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? '—'
      : value.toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });
  }

  const raw = String(value).trim();
  if (!raw) return '—';
  const lowered = raw.toLowerCase();
  if (lowered === 'null' || lowered === 'undefined' || lowered === 'invalid date') return '—';

  if (/^\d{1,2}:\d{2}(:\d{2})?(\s?[APap][Mm])?$/.test(raw)) {
    return raw;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '—';

  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}
