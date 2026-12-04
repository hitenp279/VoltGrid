/**
 * Pure row-to-API DTO mappers for PostgreSQL 19.0 -> VoltGrid Express JSON responses.
 * Preserves null values cleanly instead of coercing null numerics to 0.
 */

const config = require('../config');

function toNullableNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function parseKw(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const match = String(val).match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

function formatKw(val, fallbackKw = 0) {
  const num = toNullableNumber(val);
  const safe = num !== null ? num : fallbackKw;
  const rounded = Number(safe.toFixed(2));
  return `${rounded} kW`;
}

function formatDurationMinutes(seconds) {
  const secs = toNullableNumber(seconds);
  if (secs === null) return '0 mins';
  const mins = Math.max(0, Math.round(secs / 60));
  return `${mins} mins`;
}

function formatInrCost(costVal) {
  const num = toNullableNumber(costVal);
  if (num === null) return 'Tariff unavailable';
  return `₹ ${num.toFixed(2)}`;
}

function formatHistoryDate(ts) {
  if (!ts) return 'Just now';
  const dateObj = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(dateObj.getTime())) return 'Just now';
  if (Date.now() - dateObj.getTime() < 5 * 60 * 1000) {
    return 'Just now';
  }
  return dateObj.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function toIsoStringOrNull(ts) {
  if (!ts) return null;
  const dateObj = ts instanceof Date ? ts : new Date(ts);
  return Number.isNaN(dateObj.getTime()) ? null : dateObj.toISOString();
}

function mapSlotRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    stationId: row.station_id,
    connector: row.connector,
    connectorType: row.connector_type,
    ratedPowerKw: toNullableNumber(row.rated_power_kw),
    status: row.status,
    vehicle: row.vehicle ?? null,
    battery: toNullableNumber(row.battery_pct),
    allocatedPower: formatKw(row.allocated_power_kw, 0),
    allocatedPowerKw: toNullableNumber(row.allocated_power_kw),
    priority: row.priority ?? null,
    departure: row.departure_time ?? null
  };
}

function mapStationRow(row, slots = []) {
  if (!row) return null;
  let connectorTypes = [];
  if (Array.isArray(row.connector_types)) {
    connectorTypes = row.connector_types;
  } else if (typeof row.connector_types === 'string') {
    try {
      connectorTypes = JSON.parse(row.connector_types);
    } catch {
      connectorTypes = [];
    }
  }

  const lat = toNullableNumber(row.latitude);
  const lng = toNullableNumber(row.longitude);

  return {
    id: row.id,
    name: row.name,
    area: row.area,
    location: row.location,
    address: row.address,
    city: row.city,
    isDemoLocation: Boolean(row.is_demo_location),
    coordinates: lat !== null && lng !== null ? { lat, lng } : null,
    distanceKm: toNullableNumber(row.distance_km),
    rating: toNullableNumber(row.rating),
    operator: row.operator,
    totalSlots: Number(row.total_slots),
    availableSlots: Number(row.available_slots),
    occupiedSlots: Number(row.occupied_slots),
    maintenanceSlots: Number(row.maintenance_slots),
    maxPowerKw: toNullableNumber(row.max_power_kw),
    connectorTypes,
    pricingPerKwh: toNullableNumber(row.pricing_per_kwh),
    status: row.status,
    substationId: row.substation_id,
    gridZone: row.grid_zone,
    currentGridDemand: row.current_grid_demand,
    image: row.image ?? null,
    slots: slots.map(mapSlotRow)
  };
}

function mapEvQueueRow(row, telemetryAction = 'NORMAL') {
  if (!row) return null;
  const isDemoRow =
    String(row.id || '').startsWith('EV_BAY_') ||
    row.spec_verification_status === 'DEMO_SEEDED';
  const isCritical = telemetryAction === 'THROTTLE_POWER';
  const nominalKw = toNullableNumber(row.nominal_power_kw) ?? 0;
  const baseCurrentKw = toNullableNumber(row.current_power_kw) ?? nominalKw;
  const alreadyManaged =
    Boolean(row.throttled) ||
    Math.abs(baseCurrentKw - nominalKw) > 1e-4 ||
    String(row.status || '').toUpperCase() === 'QUEUED';
  const throttledByStress = !alreadyManaged && isDemoRow && isCritical && row.priority === 'FLEXIBLE';
  const throttled = Boolean(row.throttled) || throttledByStress;
  const currentKw = throttledByStress ? Math.min(baseCurrentKw, 0.5) : baseCurrentKw;
  const status = throttledByStress ? 'THROTTLED (GRID RELIEF)' : row.status;

  return {
    id: row.id,
    stationId: row.station_id,
    stationName: row.station_name ?? null,
    slotId: row.slot_id ?? null,
    vehicleName: row.vehicle_name,
    licensePlate: row.license_plate ?? null,
    batteryPct: toNullableNumber(row.battery_pct),
    targetPct: toNullableNumber(row.target_pct),
    departureTime: row.departure_time,
    timeRemainingMinutes: toNullableNumber(row.time_remaining_minutes),
    priority: row.priority,
    priorityReason: row.priority_reason ?? null,
    nominalPower: formatKw(nominalKw, 0),
    nominalPowerKw: nominalKw,
    currentPower: formatKw(currentKw, 0),
    currentPowerKw: currentKw,
    throttled,
    status,
    connector: row.connector
  };
}

function mapActiveSessionRow(row, telemetryAction = 'NORMAL', extraMeta = {}) {
  if (!row) return { isActive: false };
  const isActive = Boolean(row.is_active);
  const isDemoSeeded = row.spec_verification_status === 'DEMO_SEEDED';
  const isCritical = telemetryAction === 'THROTTLE_POWER';
  const isFlexible = row.priority === 'FLEXIBLE';
  const nominalKw = toNullableNumber(row.nominal_power_kw) ?? 0;
  const storedCurrentKw = toNullableNumber(row.current_power_kw) ?? nominalKw;
  const effectiveCurrentKw =
    isDemoSeeded && isActive && isCritical && isFlexible
      ? Math.min(storedCurrentKw, 0.5)
      : storedCurrentKw;
  const effectiveStatus =
    isDemoSeeded && isActive && isCritical && isFlexible ? 'THROTTLED' : row.status;

  return {
    id: row.id,
    userUid: row.user_uid ?? null,
    isActive,
    stationId: row.station_id,
    stationName: row.station_name ?? row.station_id,
    substationId: extraMeta.substationId ?? row.substation_id ?? null,
    slotId: row.slot_id,
    vehicle: row.vehicle_name,
    vehicleId: row.vehicle_id ?? null,
    isCustomVehicle: Boolean(row.is_custom_vehicle),
    specVerificationStatus: row.spec_verification_status ?? null,
    batteryCapacityKwh: toNullableNumber(row.battery_capacity_kwh),
    startSocPct: toNullableNumber(row.start_soc_pct),
    batteryPct: toNullableNumber(row.battery_pct),
    targetPct: toNullableNumber(row.target_pct),
    energyDeliveredKwh: toNullableNumber(row.energy_delivered_kwh),
    requestedPowerKw: toNullableNumber(row.requested_power_kw),
    vehicleMaxKw: toNullableNumber(row.vehicle_max_kw),
    portMaxKw: toNullableNumber(row.port_max_kw),
    gridAllocatedKw: toNullableNumber(row.grid_allocated_kw),
    feederCapKw: extraMeta.feederCapKw ?? null,
    allocationMode: extraMeta.allocationMode ?? null,
    limitReason: extraMeta.limitReason ?? null,
    minViablePowerKw: toNullableNumber(row.min_viable_power_kw),
    pauseReason: row.pause_reason ?? null,
    nominalPowerKw: nominalKw,
    currentPowerKw: effectiveCurrentKw,
    priority: row.priority,
    departureTime: row.departure_time,
    durationSeconds: toNullableNumber(row.duration_seconds) ?? 0,
    startTime: toIsoStringOrNull(row.started_at),
    endTime: toIsoStringOrNull(row.ended_at),
    connector: row.connector,
    estimatedMinutesRemaining: toNullableNumber(row.estimated_minutes_remaining),
    pricingPerKwh: toNullableNumber(row.pricing_per_kwh),
    costSoFar: toNullableNumber(row.cost_sofar),
    status: effectiveStatus
  };
}

function mapSessionHistoryRow(row) {
  if (!row) return null;
  const peakNum = toNullableNumber(row.nominal_power_kw) ?? toNullableNumber(row.port_max_kw);
  return {
    id: row.id,
    date: formatHistoryDate(row.ended_at || row.started_at),
    stationId: row.station_id,
    stationName: row.station_name ?? row.station_id,
    bayId: row.slot_id,
    vehicle: row.vehicle_name,
    batteryPct: toNullableNumber(row.battery_pct),
    targetPct: toNullableNumber(row.target_pct),
    energyDeliveredKwh: toNullableNumber(row.energy_delivered_kwh) ?? 0,
    duration: formatDurationMinutes(row.duration_seconds),
    cost: formatInrCost(row.cost_sofar),
    priorityTier: row.priority,
    status: row.status,
    peakPower: peakNum !== null ? formatKw(peakNum, 0) : 'Unavailable'
  };
}

function mapTelemetryRow(row) {
  if (!row) return null;
  const current = toNullableNumber(row.feeder_current_a) ?? toNullableNumber(row.current);
  const limit = toNullableNumber(row.feeder_limit_a) ?? config.electrical.feederLimitA;
  const util = toNullableNumber(row.transformer_utilization);
  const headroomA =
    toNullableNumber(row.headroom_a) ??
    (current !== null ? Number(Math.max(0, limit - current).toFixed(2)) : null);
  const overloadA =
    toNullableNumber(row.overload_a) ??
    (current !== null ? Number(Math.max(0, current - limit).toFixed(2)) : 0);

  return {
    id: Number(row.id),
    substationId: row.substation_id ?? null,
    voltage: toNullableNumber(row.voltage),
    current,
    feederCurrentA: current,
    temperature: toNullableNumber(row.temperature),
    action: row.action,
    transformerUtilization: util,
    utilizationPct: util,
    feederLimitA: limit,
    headroomA,
    overloadA,
    aggregateDemandKw: toNullableNumber(row.aggregate_demand_kw),
    aggregateAllocatedKw: toNullableNumber(row.aggregate_allocated_kw),
    aggregateDeliveredKw: toNullableNumber(row.aggregate_delivered_kw),
    frequency: toNullableNumber(row.frequency),
    isStressSimulated: Boolean(row.is_stress_simulated),
    isSimulatedTelemetry: true,
    backendConnected: true,
    timestamp: toIsoStringOrNull(row.recorded_at)
  };
}

function mapEventRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    timestamp: row.display_time,
    occurredAt: toIsoStringOrNull(row.occurred_at),
    type: row.type,
    source: row.source,
    message: row.message
  };
}

function mapActivityRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    description: row.description,
    timestamp: toIsoStringOrNull(row.created_at)
  };
}

function mapUserRow(row) {
  if (!row) return null;
  return {
    uid: row.uid,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: toIsoStringOrNull(row.created_at),
    updatedAt: toIsoStringOrNull(row.updated_at)
  };
}

module.exports = {
  toNullableNumber,
  parseKw,
  formatKw,
  formatDurationMinutes,
  formatInrCost,
  mapSlotRow,
  mapStationRow,
  mapEvQueueRow,
  mapActiveSessionRow,
  mapSessionHistoryRow,
  mapTelemetryRow,
  mapEventRow,
  mapActivityRow,
  mapUserRow
};
