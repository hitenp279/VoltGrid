import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  SlidersHorizontal,
  ArrowRight,
  Flame,
  Layers,
  ShieldCheck,
  AlertTriangle
} from 'lucide-react';
import {
  resolveElectricalConfig,
  getFeederLoadState,
  getThresholdTextClasses
} from '../../utils/gridHelpers';

export default function AIControlPanel() {
  const {
    telemetry,
    isCritical,
    isStressSimulated,
    toggleGridStress,
    controlError,
    clearControlError
  } = useGridApp();

  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;
  const feeder = getFeederLoadState(telemetry.current, limitA, electricalCfg);
  const substations = Array.isArray(telemetry.substations) ? telemetry.substations : [];
  const activeAllocations = Array.isArray(telemetry.activeAllocations) ? telemetry.activeAllocations : [];
  const throttledSessions = Array.isArray(telemetry.throttledSessions) ? telemetry.throttledSessions : [];

  const totalDemandKw = substations.reduce((sum, s) => sum + (s.aggregateDemandKw || 0), 0);
  const totalAllocatedKw = substations.reduce((sum, s) => sum + (s.aggregateAllocatedKw || 0), 0);
  const totalDeliveredKw = substations.reduce((sum, s) => sum + (s.aggregateDeliveredKw || 0), 0);
  const protectedCount = activeAllocations.filter(a => a.priority !== 'FLEXIBLE').length;
  const flexibleCount = activeAllocations.filter(a => a.priority === 'FLEXIBLE').length;

  return (
    <div className={`border rounded-2xl p-5 sm:p-6 transition-colors shadow-xs space-y-5 ${
      isCritical || feeder.isOverload
        ? 'bg-rose-50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800'
        : 'bg-[#FFF8EA] dark:bg-[#121F33] border-[#D8C7AF] dark:border-[#1E3352]'
    }`}>

      {/* Panel Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-5 border-b border-[#D8C7AF] dark:border-[#1E3352]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
                Grid Load Management Engine
              </h3>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#E8DCC8] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-[#E8DCC8] uppercase font-bold whitespace-nowrap">
                Backend Authoritative · {limitA} A Envelope
              </span>
            </div>
            <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-0.5 font-medium">
              Per-substation {limitA} A capacity enforcement, URGENT &gt; HIGH &gt; NORMAL &gt; FLEXIBLE priority protection, and automatic pause/recovery (ML forecasting &amp; EDF: Planned / Not Active)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleGridStress}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold font-mono flex items-center gap-2 transition-all cursor-pointer shadow-xs border shrink-0 ${
            isStressSimulated
              ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700'
              : 'bg-[#E8DCC8]/80 hover:bg-[#DFCFAF] dark:bg-[#0B1422] dark:hover:bg-[#1A2D48] text-amber-800 dark:text-amber-300 border-[#D8C7AF] dark:border-amber-500/40'
          }`}
        >
          <Flame className={`w-3.5 h-3.5 shrink-0 ${isStressSimulated ? 'text-white' : 'text-amber-600 dark:text-amber-400'}`} />
          <span>{isStressSimulated ? 'Reset Grid (Deactivate Stress)' : 'Simulate Grid Peak Stress'}</span>
        </button>
      </div>

      {controlError && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-100/70 dark:bg-rose-950/50 text-xs font-mono text-rose-900 dark:text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>Backend Control Operation Failed: {controlError}</span>
          </div>
          <button type="button" onClick={clearControlError} className="underline cursor-pointer shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Continuous 4-Stage Decision Pipeline */}
      <div className="rounded-xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#E8DCC8]/40 dark:bg-[#0B1422] overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#D8C7AF] dark:divide-[#1E3352]">

          <div className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-mono tracking-wider text-[#556880] dark:text-[#8CA2BF] font-bold">
                1. Feeder Envelope
              </span>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#D8C7AF]/60 dark:bg-[#162740] text-[#172A46] dark:text-[#E8DCC8] font-bold">
                {telemetry.substationId || 'FEEDER'}
              </span>
            </div>
            <p className={`text-base sm:text-lg font-bold font-mono tracking-tight ${
              !telemetry.backendConnected
                ? 'text-amber-700 dark:text-amber-400'
                : getThresholdTextClasses(feeder.isOverload || isCritical ? 'rose' : feeder.colorScheme)
            }`}>
              {!telemetry.backendConnected
                ? 'OFFLINE'
                : feeder.isOverload
                  ? `OVERLOAD (+${telemetry.overloadA ?? feeder.overloadExcessA} A)`
                  : isCritical
                    ? 'PROTECTION ACTIVE'
                    : telemetry.thresholdState || feeder.statusLabel}
            </p>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono tabular-nums">
              {telemetry.backendConnected && feeder.isValid
                ? `${feeder.currentA} A / ${limitA} A (${feeder.utilizationPct}%) · EV ${telemetry.evCurrentA ?? 0}A + Ext ${telemetry.externalLoadA ?? 0}A`
                : 'Backend telemetry unavailable'}
            </p>
          </div>

          <div className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-mono tracking-wider text-[#556880] dark:text-[#8CA2BF] font-bold">
                2. Priority Rule
              </span>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#D8C7AF]/60 dark:bg-[#162740] text-[#172A46] dark:text-[#E8DCC8] font-bold">
                BACKEND
              </span>
            </div>
            <p className={`text-xs sm:text-sm font-bold font-mono tracking-tight truncate ${
              isCritical ? 'text-rose-700 dark:text-rose-300' : 'text-[#172A46] dark:text-[#FFF8EA]'
            }`}>
              {telemetry.action}
            </p>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono">
              Order: URGENT &gt; HIGH &gt; NORMAL &gt; FLEXIBLE
            </p>
          </div>

          <div className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-mono tracking-wider text-[#556880] dark:text-[#8CA2BF] font-bold">
                3. Dynamic Sessions
              </span>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#D8C7AF]/60 dark:bg-[#162740] text-[#172A46] dark:text-[#E8DCC8] font-bold">
                {activeAllocations.length} ACTIVE
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {throttledSessions.length > 0 ? (
                throttledSessions.map(s => (
                  <span key={s.sessionId || `${s.stationId}:${s.slotId}`} className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold border ${
                    s.status === 'PAUSED'
                      ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                      : 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                  }`}>
                    {s.slotId} ({s.status})
                  </span>
                ))
              ) : (
                <span className="text-xs text-[#556880] dark:text-[#8CA2BF] font-mono">
                  {activeAllocations.length > 0 ? 'All active uncurtailed' : '0 dynamic sessions'}
                </span>
              )}
            </div>
            <p className="text-[10px] text-[#556880] dark:text-[#8CA2BF] font-mono tabular-nums">
              {protectedCount} protected · {flexibleCount} flexible (DEMO_SEEDED excluded)
            </p>
          </div>

          <div className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-mono tracking-wider text-[#556880] dark:text-[#8CA2BF] font-bold">
                4. Aggregate Dispatch
              </span>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#D8C7AF]/60 dark:bg-[#162740] text-[#172A46] dark:text-[#E8DCC8] font-bold">
                ALLOC
              </span>
            </div>
            <div className="font-mono text-sm sm:text-base tabular-nums">
              {telemetry.backendConnected ? (
                totalDeliveredKw < totalDemandKw ? (
                  <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-bold">
                    <span className="line-through text-[#556880] dark:text-[#8CA2BF] font-normal text-xs">
                      {totalDemandKw.toFixed(1)} kW
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#556880] dark:text-[#8CA2BF]" />
                    <span>{totalDeliveredKw.toFixed(1)} kW</span>
                  </div>
                ) : (
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                    {totalDeliveredKw.toFixed(1)} kW Delivered
                  </span>
                )
              ) : (
                <span className="text-[#556880] dark:text-[#8CA2BF]">Unavailable</span>
              )}
            </div>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono tabular-nums">
              {telemetry.backendConnected
                ? `Grid Allocated: ${totalAllocatedKw.toFixed(1)} kW · ${throttledSessions.length} curtailed/paused`
                : 'Backend disconnected'}
            </p>
          </div>

        </div>
      </div>

      {/* Curtailed / Paused Detail List + Enforcement Scope */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#E8DCC8]/40 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] space-y-2">
          <span className="text-[10px] uppercase font-mono text-[#556880] dark:text-[#8CA2BF] font-bold flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#172A46] dark:text-cyan-400" />
            Throttled &amp; Paused Sessions ({throttledSessions.length})
          </span>
          {throttledSessions.length === 0 ? (
            <p className="text-xs text-[#172A46] dark:text-[#E8DCC8] leading-relaxed font-sans font-medium">
              {isCritical
                ? 'Grid stress/protection active across substations; all remaining dynamic sessions within allocated envelope or DEMO_SEEDED.'
                : 'No dynamically managed charging sessions are currently throttled or paused.'}
            </p>
          ) : (
            <ul className="space-y-1.5 text-xs font-mono">
              {throttledSessions.map(s => (
                <li key={s.sessionId || `${s.stationId}:${s.slotId}`} className="p-2 rounded-lg bg-[#FFF9EE] dark:bg-[#121F33] border border-[#D8C7AF]/70 dark:border-[#1E3352]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">
                      {s.stationId} · {s.slotId} ({s.vehicleName})
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      s.status === 'PAUSED'
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                    }`}>
                      {s.status} ({s.deliveredPowerKw ?? 0} kW)
                    </span>
                  </div>
                  {s.pauseReason && (
                    <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-1 font-sans">
                      {s.pauseReason}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="p-4 rounded-xl bg-[#E8DCC8]/40 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] space-y-2">
          <span className="text-[10px] uppercase font-mono text-[#556880] dark:text-[#8CA2BF] font-bold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#172A46] dark:text-emerald-400" />
            Implemented Backend Controls vs Future Phases
          </span>
          <ul className="text-xs text-[#172A46] dark:text-[#E8DCC8] space-y-1 font-mono">
            <li><span className="text-emerald-700 dark:text-emerald-400 font-bold">ACTIVE (Stage 2C.3):</span> PostgreSQL transactional {limitA} A admission control, per-substation balanced 3Φ model (230V LN, pf 0.98, η 0.95, ceiling {electricalCfg.feederCapKw} kW), priority throttling/pausing &amp; auto-recovery.</li>
            <li><span className="text-amber-700 dark:text-amber-400 font-bold">PLANNED:</span> Firebase Admin token enforcement (Stage 2D), ML demand forecasting, and real OCPP hardware telemetry.</li>
          </ul>
        </div>
      </div>

    </div>
  );
}
