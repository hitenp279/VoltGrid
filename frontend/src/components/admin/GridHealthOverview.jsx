import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import { Activity, Zap, Gauge } from 'lucide-react';
import {
  resolveElectricalConfig,
  getFeederLoadState,
  getThresholdBadgeClasses,
  getThresholdTextClasses
} from '../../utils/gridHelpers';

function fmtKw(val) {
  return typeof val === 'number' && Number.isFinite(val) ? val.toFixed(1) : 'Unavailable';
}

export default function GridHealthOverview() {
  const { telemetry, isCritical, evQueue } = useGridApp();

  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;
  const feeder = getFeederLoadState(telemetry.current, limitA, electricalCfg);
  const substations = Array.isArray(telemetry.substations) ? telemetry.substations : [];
  const hasBackendSubstations = telemetry.backendConnected && substations.length > 0;

  const totalDynamicSessions = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.activeSessionCount || 0), 0)
    : 0;
  const backendThrottledCount = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.throttledCount || 0), 0)
    : 0;
  const backendPausedCount = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.pausedCount || 0), 0)
    : 0;

  const totalDemandKw = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.aggregateDemandKw || 0), 0)
    : telemetry.aggregateDemandKw;
  const totalAllocatedKw = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.aggregateAllocatedKw || 0), 0)
    : telemetry.aggregateAllocatedKw;
  const totalDeliveredKw = hasBackendSubstations
    ? substations.reduce((sum, s) => sum + (s.aggregateDeliveredKw || 0), 0)
    : telemetry.aggregateDeliveredKw;

  const overloadDisplayA = typeof telemetry.overloadA === 'number' && Number.isFinite(telemetry.overloadA)
    ? telemetry.overloadA
    : feeder.overloadExcessA;
  const headroomDisplayA = typeof telemetry.headroomA === 'number' && Number.isFinite(telemetry.headroomA)
    ? telemetry.headroomA
    : feeder.headroomA;
  const backendState = telemetry.thresholdState && telemetry.thresholdState !== 'UNAVAILABLE'
    ? telemetry.thresholdState
    : feeder.status;

  const badgeScheme = !telemetry.backendConnected
    ? 'neutral'
    : feeder.isOverload || isCritical
      ? 'rose'
      : feeder.colorScheme;

  const badgeLabel = !telemetry.backendConnected
    ? 'TELEMETRY OFFLINE'
    : feeder.isOverload || backendState === 'OVERLOAD'
      ? `OVERLOAD: EXCEEDS ${limitA} A (+${overloadDisplayA} A)`
      : isCritical
        ? 'THROTTLE PROTECTION ACTIVE'
        : backendState === 'CRITICAL'
          ? `CRITICAL: NEAR ${limitA} A LIMIT`
          : backendState === 'WARNING'
            ? 'WARNING: HIGH FEEDER LOAD'
            : 'NOMINAL STABILITY';

  const urgentCount = evQueue.filter(ev => ev.priority === 'URGENT').length;
  const flexibleCount = evQueue.filter(ev => ev.priority === 'FLEXIBLE').length;

  return (
    <div className="bg-[#FFF9EE] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl shadow-xs p-5 sm:p-7 space-y-6 font-sans transition-colors">

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
        <div className="flex items-center gap-2.5">
          <div className={`w-2.5 h-2.5 rounded-full ${
            !telemetry.backendConnected
              ? 'bg-amber-500 animate-pulse'
              : feeder.isOverload || isCritical || backendState === 'CRITICAL'
                ? 'bg-rose-500 animate-pulse'
                : backendState === 'WARNING'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500 dark:bg-emerald-400'
          }`} />
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#172A46] dark:text-[#FFF8EA] font-mono">
            Grid Health {telemetry.substationId ? `· ${telemetry.substationId}` : ''}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto font-mono">
          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
            telemetry.backendConnected
              ? 'bg-[#E8DCC8]/70 text-[#172A46] border-[#D8C7AF] dark:bg-[#0B1422] dark:text-[#E8DCC8] dark:border-[#1E3352]'
              : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
          }`}>
            {telemetry.backendConnected ? 'Backend Grid Engine (Simulated)' : 'Backend Disconnected'}
          </span>
          <span
            data-testid="grid-health-status-badge"
            className={`px-2.5 py-0.5 rounded text-[11px] font-bold border ${getThresholdBadgeClasses(badgeScheme)}`}
          >
            {badgeLabel}
          </span>
        </div>
      </div>

      {/* Primary Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-0 md:divide-x divide-[#D8C7AF]/70 dark:divide-[#1E3352]/70 py-1 min-w-0">

        {/* Current Load */}
        <div className="md:pr-8 space-y-1">
          <div className="flex items-center justify-between text-[#556880] dark:text-[#8CA2BF]">
            <span className="text-[11px] font-bold uppercase tracking-wider font-mono">Peak Substation Current</span>
            <Activity className={`w-3.5 h-3.5 ${
              feeder.isValid && feeder.colorScheme !== 'emerald'
                ? getThresholdTextClasses(feeder.colorScheme)
                : 'text-[#172A46] dark:text-cyan-400'
            }`} />
          </div>
          <div className="flex items-baseline gap-2 pt-1">
            <span
              data-testid="grid-health-current-value"
              className={`text-4xl sm:text-5xl lg:text-6xl font-extrabold font-mono tracking-tight tabular-nums ${
                !telemetry.backendConnected
                  ? 'text-[#556880] dark:text-[#8CA2BF] text-2xl sm:text-3xl'
                  : feeder.isOverload || backendState === 'CRITICAL' || isCritical
                    ? 'text-rose-600 dark:text-rose-400'
                    : backendState === 'WARNING'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-[#172A46] dark:text-[#FFF8EA]'
              }`}
            >
              {telemetry.backendConnected && feeder.isValid ? feeder.currentA : 'Unavailable'}
            </span>
            {telemetry.backendConnected && feeder.isValid && (
              <span className="text-lg font-mono font-medium text-[#556880] dark:text-[#8CA2BF]">A</span>
            )}
          </div>
          <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono pt-1 tabular-nums">
            Limit: {limitA}.0 A ·{' '}
            {telemetry.backendConnected && feeder.isValid
              ? (feeder.isOverload
                ? <span className="text-rose-700 dark:text-rose-400 font-bold">Overload +{overloadDisplayA} A</span>
                : <span>
                    Headroom: {headroomDisplayA} A
                    {typeof telemetry.externalLoadA === 'number' && telemetry.externalLoadA > 0
                      ? ` (EV ${telemetry.evCurrentA ?? 0}A + Stress ${telemetry.externalLoadA}A)`
                      : ''}
                  </span>)
              : 'Headroom: Unavailable'}
          </p>
        </div>

        {/* Feeder Voltage */}
        <div className="md:px-8 space-y-1">
          <div className="flex items-center justify-between text-[#556880] dark:text-[#8CA2BF]">
            <span className="text-[11px] font-bold uppercase tracking-wider font-mono">Feeder Phase Voltage (LN)</span>
            <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="flex items-baseline gap-2 pt-1">
            <span className="text-4xl sm:text-5xl lg:text-6xl font-extrabold font-mono tracking-tight tabular-nums text-[#172A46] dark:text-[#FFF8EA]">
              {telemetry.backendConnected && typeof telemetry.voltage === 'number' && Number.isFinite(telemetry.voltage)
                ? telemetry.voltage
                : 'Unavailable'}
            </span>
            {telemetry.backendConnected && typeof telemetry.voltage === 'number' && Number.isFinite(telemetry.voltage) && (
              <span className="text-lg font-mono font-medium text-[#556880] dark:text-[#8CA2BF]">V</span>
            )}
          </div>
          <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono pt-1 tabular-nums">
            3Φ Balanced: 230 V LN (pf 0.98) · {typeof telemetry.frequency === 'number' ? `${telemetry.frequency} Hz` : 'Freq: Unavailable'}
          </p>
        </div>

        {/* Feeder Utilization */}
        <div className="md:pl-8 space-y-1">
          <div className="flex items-center justify-between text-[#556880] dark:text-[#8CA2BF]">
            <span className="text-[11px] font-bold uppercase tracking-wider font-mono">Feeder Utilization</span>
            <Gauge className={`w-3.5 h-3.5 ${getThresholdTextClasses(feeder.colorScheme)}`} />
          </div>
          <div className="flex items-baseline gap-2 pt-1">
            <span
              data-testid="grid-health-utilization-value"
              className={`text-4xl sm:text-5xl lg:text-6xl font-extrabold font-mono tracking-tight tabular-nums ${
                !telemetry.backendConnected
                  ? 'text-[#556880] dark:text-[#8CA2BF] text-2xl sm:text-3xl'
                  : feeder.colorScheme !== 'emerald'
                    ? getThresholdTextClasses(feeder.colorScheme)
                    : 'text-[#172A46] dark:text-[#FFF8EA]'
              }`}
            >
              {telemetry.backendConnected && feeder.isValid ? feeder.utilizationPct : 'Unavailable'}
            </span>
            {telemetry.backendConnected && feeder.isValid && (
              <span className="text-lg font-mono font-medium text-[#556880] dark:text-[#8CA2BF]">%</span>
            )}
          </div>
          <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono pt-1 tabular-nums">
            {limitA} A Simulation Envelope · Warn {electricalCfg.warningThresholdPct}% · Crit {electricalCfg.criticalThresholdPct}%
          </p>
        </div>

      </div>

      {/* Tier 2: Aggregate Dynamic Demand / Allocated / Delivered Breakdown */}
      <div className="pt-4 border-t border-[#D8C7AF]/60 dark:border-[#1E3352]/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono min-w-0">

        <div className="flex items-center justify-between gap-2 sm:border-r border-[#D8C7AF]/60 dark:border-[#1E3352]/60 sm:pr-4 min-w-0">
          <div>
            <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider block font-bold">Aggregate Demand</span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-bold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">{fmtKw(totalDemandKw)}</span>
              {typeof totalDemandKw === 'number' && <span className="text-xs text-[#556880] dark:text-[#8CA2BF]">kW</span>}
            </div>
          </div>
          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF]">Requested</span>
        </div>

        <div className="flex items-center justify-between gap-2 lg:border-r border-[#D8C7AF]/60 dark:border-[#1E3352]/60 lg:pr-4 min-w-0">
          <div>
            <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider block font-bold">Allocated / Delivered</span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{fmtKw(totalDeliveredKw)}</span>
              {typeof totalDeliveredKw === 'number' && <span className="text-xs text-[#556880] dark:text-[#8CA2BF]">kW</span>}
            </div>
          </div>
          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] tabular-nums">
            Alloc: {typeof totalAllocatedKw === 'number' ? `${totalAllocatedKw.toFixed(1)} kW` : '—'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 sm:border-r border-[#D8C7AF]/60 dark:border-[#1E3352]/60 sm:pr-4 min-w-0">
          <div>
            <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider block font-bold">Protection State</span>
            <span className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded border mt-0.5 ${getThresholdBadgeClasses(badgeScheme)}`}>
              {telemetry.backendConnected ? backendState : 'OFFLINE'}
            </span>
          </div>
          <div className="text-right">
            <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] block font-bold">Action</span>
            <span className={`text-[11px] font-bold ${isCritical ? 'text-rose-700 dark:text-rose-400' : 'text-[#172A46] dark:text-[#FFF8EA]'}`}>
              {telemetry.action}
            </span>
          </div>
        </div>

        <div className="flex flex-col justify-center min-w-0">
          <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider font-bold">Managed Feeder Sessions</span>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[11px] tabular-nums">
            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold">{totalDynamicSessions} Dynamic</span>
            <span className="text-[#D8C7AF] dark:text-[#1E3352]">·</span>
            <span className={backendThrottledCount > 0 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-[#556880] dark:text-[#8CA2BF]'}>
              {backendThrottledCount} Throttled
            </span>
            <span className="text-[#D8C7AF] dark:text-[#1E3352]">·</span>
            <span className={backendPausedCount > 0 ? 'text-amber-700 dark:text-amber-300 font-bold' : 'text-[#556880] dark:text-[#8CA2BF]'}>
              {backendPausedCount} Paused
            </span>
            <span className="text-[#D8C7AF] dark:text-[#1E3352]">·</span>
            <span className="text-[#556880] dark:text-[#8CA2BF]">Queue: {urgentCount}U/{flexibleCount}F</span>
          </div>
        </div>

      </div>

    </div>
  );
}
