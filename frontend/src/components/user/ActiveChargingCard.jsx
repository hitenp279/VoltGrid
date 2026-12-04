import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  ArrowRight,
  Power,
  BatteryCharging,
  Zap,
  Clock,
  ShieldAlert,
  PauseCircle,
  CheckCircle2,
  SlidersHorizontal,
  Info
} from 'lucide-react';
import { indexSubstationFeeders, resolveElectricalConfig, formatSessionStartTime } from '../../utils/gridHelpers';

function fmtPower(val) {
  return typeof val === 'number' && Number.isFinite(val) ? `${val} kW` : '—';
}

export default function ActiveChargingCard({ onFindStation }) {
  const {
    auth,
    activeSession,
    stopChargingSession,
    isCritical,
    telemetry,
    stations
  } = useGridApp();
  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;

  if (!auth.isAuthenticated) {
    return (
      <div className="max-w-md mx-auto py-16 text-center space-y-4 p-8 bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-3xl shadow-xs transition-colors">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs">
          <Zap className="w-5 h-5 fill-current" />
        </div>
        <h2 className="text-lg font-bold text-[#172A46] dark:text-[#FFF8EA]">Authentication Required</h2>
        <p className="text-xs sm:text-sm text-[#556880] dark:text-[#8CA2BF] leading-relaxed font-medium">
          Guests cannot access personal active charging telemetry. Please sign in to connect your EV and monitor your charging sessions.
        </p>
        <div className="pt-2">
          <button
            onClick={onFindStation}
            className="text-xs font-bold px-5 py-2.5 rounded-xl bg-[#172A46] hover:bg-[#233A5E] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] dark:hover:bg-[#E8DCC8] transition-all cursor-pointer inline-flex items-center gap-2 shadow-xs"
          >
            <span>Browse public stations</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (!activeSession.isActive) {
    const terminalStatus = activeSession.status === 'COMPLETED' || activeSession.status === 'STOPPED'
      ? activeSession.status
      : null;

    return (
      <div className="max-w-md mx-auto py-16 text-center space-y-4 p-8 bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-3xl shadow-xs transition-colors">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs">
          <BatteryCharging className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-[#172A46] dark:text-[#FFF8EA]">
          {terminalStatus === 'COMPLETED'
            ? 'Charging completed — bay released'
            : terminalStatus === 'STOPPED'
              ? 'Session stopped by driver'
              : 'No active charging session'}
        </h2>
        <p className="text-xs sm:text-sm text-[#556880] dark:text-[#8CA2BF] leading-relaxed font-medium">
          {terminalStatus === 'COMPLETED'
            ? 'Target battery SoC was reached and your session was finalized in charging history.'
            : terminalStatus === 'STOPPED'
              ? 'You manually stopped your previous charging session and released the bay.'
              : `Connect your vehicle at an available charging bay to monitor real-time SoC and backend ${limitA} A feeder dispatch.`}
        </p>
        <button
          onClick={onFindStation}
          className="text-xs font-bold px-5 py-2.5 rounded-xl bg-[#172A46] hover:bg-[#233A5E] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] dark:hover:bg-[#E8DCC8] transition-all cursor-pointer inline-flex items-center gap-2 shadow-xs"
        >
          <span>Find a charging station</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const formatDuration = (totalSec) => {
    const safeSec = typeof totalSec === 'number' && Number.isFinite(totalSec) ? Math.max(0, totalSec) : 0;
    const mins = Math.floor(safeSec / 60);
    const secs = safeSec % 60;
    return `${mins}m ${secs < 10 ? '0' : ''}${secs}s`;
  };

  const sessionStatus = String(activeSession.status || 'CHARGING').toUpperCase();
  const allocationMode = String(activeSession.allocationMode || '').toUpperCase();
  const isPaused = sessionStatus === 'PAUSED';
  const isThrottled = sessionStatus === 'THROTTLED';
  const isFeederCapacityLimited = sessionStatus === 'CHARGING' && allocationMode === 'FEEDER_CAPACITY_LIMITED';
  const isCompleted = sessionStatus === 'COMPLETED';
  const isStopped = sessionStatus === 'STOPPED';

  const matchedStation = stations.find(s => s.id === activeSession.stationId) || null;
  const resolvedSubstationId = matchedStation?.substationId || activeSession.substationId || null;
  const { substationMap } = indexSubstationFeeders(telemetry);
  const substationFeeder = resolvedSubstationId
    ? substationMap.get(resolvedSubstationId)
    : (activeSession.stationId ? substationMap.get(`station:${activeSession.stationId}`) : null);
  const substationHighDemand = substationFeeder
    ? (
        Boolean(substationFeeder.protectionActive) ||
        substationFeeder.action === 'THROTTLE_POWER' ||
        substationFeeder.thresholdState === 'OVERLOAD' ||
        Boolean(substationFeeder.isStressSimulated)
      )
    : isCritical;

  const hasBattery = typeof activeSession.batteryPct === 'number' && Number.isFinite(activeSession.batteryPct);
  const batteryPct = hasBattery ? Math.min(100, Math.max(0, Math.round(activeSession.batteryPct))) : null;
  const hasTarget = typeof activeSession.targetPct === 'number' && Number.isFinite(activeSession.targetPct);
  const hasPower = typeof activeSession.currentPowerKw === 'number' && Number.isFinite(activeSession.currentPowerKw);
  const hasEnergy = typeof activeSession.energyDeliveredKwh === 'number' && Number.isFinite(activeSession.energyDeliveredKwh);
  const hasRemaining = typeof activeSession.estimatedMinutesRemaining === 'number' && Number.isFinite(activeSession.estimatedMinutesRemaining);
  const hasCost = typeof activeSession.costSoFar === 'number' && Number.isFinite(activeSession.costSoFar);
  const hasBatteryCapacity = typeof activeSession.batteryCapacityKwh === 'number' && Number.isFinite(activeSession.batteryCapacityKwh);

  const badgeClasses = isPaused
    ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
    : isThrottled
      ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
      : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';

  const feederLoadLabel = substationFeeder
    ? `${substationFeeder.feederCurrentA} A / ${substationFeeder.feederLimitA} A`
    : (telemetry.backendConnected && typeof telemetry.current === 'number' ? `${telemetry.current} A` : 'Offline');

  return (
    <div className="max-w-3xl mx-auto space-y-6">

      {/* Backend Session State Banner */}
      {isPaused ? (
        <div
          role="status"
          data-testid="active-session-paused-banner"
          className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <PauseCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-950 dark:text-amber-200">PAUSED — Charging Temporarily Paused: </span>
              <span className="font-medium">
                {activeSession.pauseReason || `Insufficient ${limitA} A substation feeder headroom to maintain minimum viable charging power.`}
              </span>
            </div>
          </div>
          <span className="font-mono text-amber-900 dark:text-amber-300 px-2.5 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 shrink-0 text-[11px] font-bold tabular-nums">
            0 kW · {feederLoadLabel}
          </span>
        </div>
      ) : isThrottled ? (
        <div
          role="status"
          data-testid="active-session-throttled-banner"
          className="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-900 dark:text-rose-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-rose-900 dark:text-rose-300">THROTTLED — Charging at Reduced Power: </span>
              <span className="font-medium">
                Delivering {fmtPower(activeSession.currentPowerKw)} (requested {fmtPower(activeSession.requestedPowerKw ?? activeSession.nominalPowerKw)}) under {limitA} A substation feeder protection.
              </span>
            </div>
          </div>
          <span className="font-mono text-rose-800 dark:text-rose-300 px-2.5 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 shrink-0 text-[11px] font-bold tabular-nums">
            {feederLoadLabel}
          </span>
        </div>
      ) : isCompleted ? (
        <div className="p-4 rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2.5 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span><strong>COMPLETED:</strong> Target SoC reached. Power delivery stopped cleanly; click Stop to release bay.</span>
        </div>
      ) : isStopped ? (
        <div className="p-4 rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#E8DCC8]/50 dark:bg-[#0B1422] text-xs text-[#172A46] dark:text-[#E8DCC8] flex items-center gap-2.5 shadow-xs">
          <span><strong>STOPPED:</strong> Driver stopped the session manually.</span>
        </div>
      ) : isFeederCapacityLimited ? (
        <div
          role="status"
          data-testid="active-session-feeder-limited-banner"
          className="p-4 rounded-2xl border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-xs text-sky-900 dark:text-sky-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-sky-950 dark:text-sky-200">CHARGING — Feeder Capacity Limited: </span>
              <span className="font-medium">
                {activeSession.limitReason ||
                  `Delivering full available ${fmtPower(activeSession.currentPowerKw)} feeder capacity under the ${limitA} A three-phase substation limit (requested ${fmtPower(activeSession.requestedPowerKw ?? activeSession.nominalPowerKw)}). No active grid stress or contention throttling.`}
              </span>
            </div>
          </div>
          <span className="font-mono text-sky-900 dark:text-sky-300 px-2.5 py-0.5 rounded-lg bg-sky-100 dark:bg-sky-950/60 border border-sky-300 dark:border-sky-800 shrink-0 text-[11px] font-bold tabular-nums">
            {feederLoadLabel}
          </span>
        </div>
      ) : substationHighDemand ? (
        <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Protected Priority Active: </span>
              <span className="font-medium">
                {activeSession.priority} allocation preserved at {fmtPower(activeSession.currentPowerKw)} during high feeder demand.
              </span>
            </div>
          </div>
          <span className="font-mono px-2.5 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 shrink-0 text-[11px] font-bold tabular-nums">
            {feederLoadLabel}
          </span>
        </div>
      ) : null}

      {/* Main Charging Panel */}
      <div className="p-6 sm:p-8 rounded-3xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] space-y-7 shadow-xs transition-colors">

        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="text-[10px] font-mono uppercase tracking-widest text-[#556880] dark:text-[#8CA2BF] font-bold block mb-1">
              Connected Vehicle
            </span>
            <h1 className="text-xl sm:text-2xl font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              {activeSession.vehicle || 'Unavailable'}
            </h1>
            {(hasBatteryCapacity || activeSession.specVerificationStatus) && (
              <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] font-mono">
                {hasBatteryCapacity && (
                  <span className="px-2 py-0.5 rounded-md bg-[#E8DCC8]/60 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-[#FFF8EA] font-semibold tabular-nums">
                    {activeSession.batteryCapacityKwh} kWh pack
                  </span>
                )}
                {activeSession.specVerificationStatus && (
                  <span className={`px-2 py-0.5 rounded-md border font-semibold ${
                    activeSession.isCustomVehicle
                      ? 'bg-amber-100/80 text-amber-900 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      : 'bg-emerald-100/80 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                  }`}>
                    {activeSession.specVerificationStatus}
                  </span>
                )}
              </div>
            )}
            <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-1.5 font-mono flex flex-wrap items-center gap-2">
              <span className="text-emerald-700 dark:text-emerald-400 font-bold">{activeSession.slotId || '—'}</span>
              <span>•</span>
              <span className="text-[#172A46] dark:text-[#FFF8EA] font-semibold">{activeSession.stationName || 'Unavailable'}</span>
              <span>•</span>
              <span>{activeSession.connector || 'Unavailable'}</span>
            </p>
          </div>

          <div className="text-right">
            <span
              data-testid="active-session-status-badge"
              className={`inline-block px-3 py-1 rounded-full text-xs font-mono uppercase font-bold border ${badgeClasses}`}
            >
              {sessionStatus}
            </span>
          </div>
        </div>

        {/* Battery State */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-3 tabular-nums">
              <span className="text-5xl sm:text-6xl font-bold font-mono text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
                {batteryPct !== null ? `${batteryPct}%` : '—'}
              </span>
              <span className="text-xs sm:text-sm text-[#556880] dark:text-[#8CA2BF] font-mono font-medium">
                / {hasTarget ? `${activeSession.targetPct}% target` : 'Target —'}
              </span>
            </div>
            <span className="text-xs font-mono text-[#556880] dark:text-[#8CA2BF] flex items-center gap-1.5 font-medium tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              <span>Est. departure: {activeSession.departureTime || '—'}</span>
            </span>
          </div>

          <div className="w-full h-2.5 bg-[#D8C7AF]/60 dark:bg-[#0B1422] rounded-full overflow-hidden border border-[#D8C7AF] dark:border-[#1E3352]">
            <div
              className={`h-full transition-all duration-700 rounded-full ${
                isPaused ? 'bg-amber-500' : isThrottled ? 'bg-rose-500' : 'bg-emerald-600 dark:bg-emerald-400'
              }`}
              style={{ width: `${batteryPct ?? 0}%` }}
            />
          </div>
        </div>

        {/* Telemetry Row */}
        <div className="grid grid-cols-3 gap-4 pt-5 border-t border-[#D8C7AF]/70 dark:border-[#1E3352]">
          <div>
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-mono tracking-wider font-bold block mb-1">
              Delivered Power
            </span>
            <p className={`text-xl sm:text-2xl font-bold font-mono tabular-nums ${
              isPaused
                ? 'text-amber-700 dark:text-amber-300'
                : isThrottled
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-[#172A46] dark:text-[#FFF8EA]'
            }`}>
              {hasPower ? activeSession.currentPowerKw : '—'} <span className="text-xs font-normal text-[#556880] dark:text-[#8CA2BF] font-sans">kW</span>
            </p>
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block font-mono mt-0.5 tabular-nums">
              Grid Alloc: {fmtPower(activeSession.gridAllocatedKw)}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-mono tracking-wider font-bold block mb-1">
              Energy
            </span>
            <p className="text-xl sm:text-2xl font-bold font-mono text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
              {hasEnergy ? activeSession.energyDeliveredKwh : '—'} <span className="text-xs font-normal text-[#556880] dark:text-[#8CA2BF] font-sans">kWh</span>
            </p>
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block font-mono mt-0.5 font-medium">
              Delivered
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-mono tracking-wider font-bold block mb-1">
              Remaining
            </span>
            <p className="text-xl sm:text-2xl font-bold font-mono text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
              {hasRemaining && !isPaused ? activeSession.estimatedMinutesRemaining : '—'} <span className="text-xs font-normal text-[#556880] dark:text-[#8CA2BF] font-sans">{isPaused ? 'paused' : 'min'}</span>
            </p>
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block font-mono mt-0.5 font-medium">
              To target SoC
            </span>
          </div>
        </div>

        {/* Distinct Electrical Constraints Strip */}
        <div
          data-testid="active-session-power-caps"
          className="p-3.5 bg-[#E8DCC8]/30 dark:bg-[#0B1422]/60 rounded-2xl border border-[#D8C7AF]/70 dark:border-[#1E3352] grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] font-mono tabular-nums"
        >
          <div>
            <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] font-bold flex items-center gap-1">
              <SlidersHorizontal className="w-3 h-3" /> Requested
            </span>
            <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">
              {fmtPower(activeSession.requestedPowerKw ?? activeSession.nominalPowerKw)}
            </span>
          </div>
          <div>
            <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] font-bold block">Vehicle Max</span>
            <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">{fmtPower(activeSession.maxVehiclePowerKw)}</span>
          </div>
          <div>
            <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] font-bold block">Bay Rated</span>
            <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">{fmtPower(activeSession.portRatedKw)}</span>
          </div>
          <div>
            <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] font-bold block">Grid Allocated</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400">{fmtPower(activeSession.gridAllocatedKw)}</span>
          </div>
        </div>

        {/* Secondary Parameters */}
        <div className="p-4 bg-[#E8DCC8]/40 dark:bg-[#0B1422]/70 rounded-2xl border border-[#D8C7AF]/80 dark:border-[#1E3352] grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-0 sm:divide-x divide-[#D8C7AF]/70 dark:divide-[#1E3352]/70 text-xs font-mono">
          <div className="sm:pr-4">
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-bold block">Duration</span>
            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm tabular-nums">{formatDuration(activeSession.durationSeconds)}</span>
          </div>

          <div className="sm:px-4">
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-bold block">Start Time</span>
            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm tabular-nums">{formatSessionStartTime(activeSession.startTime)}</span>
          </div>

          <div className="sm:px-4">
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-bold block">Priority</span>
            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm">{activeSession.priority || '—'}</span>
          </div>

          <div className="sm:pl-4">
            <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] uppercase font-bold block">Current Cost</span>
            <span className={`font-bold text-sm tabular-nums ${hasCost ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#556880] dark:text-[#8CA2BF]'}`}>
              {hasCost ? `₹ ${activeSession.costSoFar.toFixed(2)}` : 'Tariff unavailable'}
            </span>
          </div>
        </div>

        {/* Footer & Stop */}
        <div className="pt-4 border-t border-[#D8C7AF]/70 dark:border-[#1E3352] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <span className="text-xs text-[#556880] dark:text-[#8CA2BF] font-mono">
            Grid Dispatch: {resolvedSubstationId || 'Substation Feeder'} ({feederLoadLabel})
          </span>

          <button
            onClick={stopChargingSession}
            className="text-xs font-bold px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 transition-all cursor-pointer inline-flex items-center justify-center gap-2 shadow-xs"
          >
            <Power className="w-3.5 h-3.5" />
            <span>Stop charging session</span>
          </button>
        </div>

      </div>

    </div>
  );
}
