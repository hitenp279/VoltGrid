import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  Thermometer,
  Gauge,
  Wind
} from 'lucide-react';
import {
  resolveElectricalConfig,
  getFeederLoadState,
  getTransformerTempState,
  getThresholdBadgeClasses,
  getThresholdBarClasses,
  getThresholdTextClasses
} from '../../utils/gridHelpers';

export default function TransformerStatusCard() {
  const { telemetry, isCritical } = useGridApp();

  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;
  const thermalCfg = electricalCfg.thermalConfig;
  const feeder = getFeederLoadState(telemetry.current, limitA, electricalCfg);
  const thermal = getTransformerTempState(telemetry.temperature, thermalCfg);
  const tempSpan = thermalCfg.CRITICAL_C - thermalCfg.AMBIENT_C;
  const warnTempMarkerPct = tempSpan > 0
    ? Number(Math.min(100, Math.max(0, ((thermalCfg.WARNING_C - thermalCfg.AMBIENT_C) / tempSpan) * 100)).toFixed(1))
    : 66.7;
  const frequency = typeof telemetry.frequency === 'number' && Number.isFinite(telemetry.frequency)
    ? telemetry.frequency
    : null;

  const overallScheme = !telemetry.backendConnected
    ? 'neutral'
    : feeder.isOverload || feeder.status === 'CRITICAL' || thermal.status === 'CRITICAL' || isCritical
      ? 'rose'
      : feeder.status === 'WARNING' || thermal.status === 'WARNING'
        ? 'amber'
        : 'emerald';

  const overallBadgeText = !telemetry.backendConnected
    ? 'OFFLINE'
    : feeder.isOverload
      ? `OVERLOAD (+${telemetry.overloadA ?? feeder.overloadExcessA} A)`
      : feeder.status === 'CRITICAL' || thermal.status === 'CRITICAL' || isCritical
        ? 'CRITICAL LOAD'
        : feeder.status === 'WARNING' || thermal.status === 'WARNING'
          ? 'WARNING'
          : 'NOMINAL';

  return (
    <div className="bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl p-5 sm:p-6 space-y-6 shadow-xs transition-colors">

      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs shrink-0">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              Transformer Diagnostics {telemetry.substationId ? `· ${telemetry.substationId}` : ''}
            </h4>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-medium">Simulated 3Φ 230V LN Feeder Envelope (Not Physical Hardware)</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono">
          <span className="px-2 py-0.5 rounded text-[10px] font-bold border bg-[#E8DCC8]/70 text-[#556880] border-[#D8C7AF] dark:bg-[#0B1422] dark:text-[#8CA2BF] dark:border-[#1E3352]">
            {telemetry.backendConnected ? 'Backend Telemetry Engine' : 'Telemetry Disconnected'}
          </span>
          <span
            data-testid="transformer-status-badge"
            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${getThresholdBadgeClasses(overallScheme)}`}
          >
            {overallBadgeText}
          </span>
        </div>
      </div>

      {/* Primary Telemetry: Configurable Feeder Utilization & Simulated Winding Temperature */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

        {/* Core / Feeder Utilization Column */}
        <div className="space-y-3" data-testid="transformer-feeder-panel">
          <div className="flex flex-wrap justify-between items-baseline gap-2">
            <span className="text-xs font-mono font-bold text-[#556880] dark:text-[#8CA2BF]">
              Feeder Utilization ({limitA} A Limit)
            </span>
            <span className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] tabular-nums">
              {feeder.isValid
                ? (feeder.isOverload
                  ? `Exceeded by +${feeder.overloadExcessA} A`
                  : `Headroom: ${feeder.headroomA} A`)
                : 'Headroom: Unavailable'}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2">
            <span
              data-testid="feeder-utilization-value"
              className={`text-3xl sm:text-4xl font-bold font-mono tracking-tight tabular-nums ${
                feeder.isValid && feeder.colorScheme !== 'emerald'
                  ? getThresholdTextClasses(feeder.colorScheme)
                  : 'text-[#172A46] dark:text-[#FFF8EA]'
              }`}
            >
              {feeder.isValid ? `${feeder.utilizationPct}%` : 'Unavailable'}
            </span>
            <span
              data-testid="feeder-current-ratio"
              className="text-xs font-mono text-[#556880] dark:text-[#8CA2BF] tabular-nums"
            >
              ({feeder.isValid ? `${feeder.currentA} A` : '—'} / {limitA}.0 A)
            </span>
            {feeder.isValid && (
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${getThresholdBadgeClasses(feeder.colorScheme)}`}>
                {feeder.statusLabel}
              </span>
            )}
          </div>

          <div className="relative w-full h-2.5 bg-[#D8C7AF]/60 dark:bg-[#0B1422] rounded-full border border-[#D8C7AF] dark:border-[#1E3352] overflow-hidden">
            {/* Threshold reference ticks: dynamic Warning & Critical */}
            <div className="absolute top-0 bottom-0 w-px bg-amber-600/70 z-10" style={{ left: `${electricalCfg.warningThresholdPct}%` }} aria-hidden="true" />
            <div className="absolute top-0 bottom-0 w-px bg-rose-600/80 z-10" style={{ left: `${electricalCfg.criticalThresholdPct}%` }} aria-hidden="true" />
            <div
              data-testid="feeder-utilization-bar"
              className={`h-full rounded-full transition-all duration-500 ${getThresholdBarClasses(feeder.colorScheme)}`}
              style={{ width: `${feeder.barWidthPct}%` }}
            />
          </div>

          <div className="flex justify-between text-[10px] text-[#556880] dark:text-[#8CA2BF] font-mono pt-0.5 tabular-nums">
            <span>0 A</span>
            <span>{electricalCfg.warningThresholdPct}% Warn ({electricalCfg.warningCurrentA} A)</span>
            <span className="text-rose-700 dark:text-rose-400 font-bold">100% Limit ({limitA} A)</span>
          </div>
        </div>

        {/* Winding Temperature Column */}
        <div className="space-y-3" data-testid="transformer-temp-panel">
          <div className="flex flex-wrap justify-between items-baseline gap-2">
            <span className="text-xs font-mono font-bold text-[#556880] dark:text-[#8CA2BF] flex items-center gap-1.5">
              <Thermometer className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Winding Temp (Simulated)
            </span>
            <span className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">
              Range: {thermalCfg.AMBIENT_C}°C–{thermalCfg.CRITICAL_C}°C
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2">
            <span
              data-testid="winding-temp-value"
              className={`text-3xl sm:text-4xl font-bold font-mono tracking-tight tabular-nums ${
                thermal.isValid && thermal.colorScheme !== 'emerald'
                  ? getThresholdTextClasses(thermal.colorScheme)
                  : 'text-[#172A46] dark:text-[#FFF8EA]'
              }`}
            >
              {thermal.displayText}
            </span>
            <span
              data-testid="winding-temp-status"
              className={`text-xs font-mono font-bold ${getThresholdTextClasses(thermal.colorScheme)}`}
            >
              {thermal.statusLabel}
            </span>
          </div>

          <div className="relative w-full h-2.5 bg-[#D8C7AF]/60 dark:bg-[#0B1422] rounded-full border border-[#D8C7AF] dark:border-[#1E3352] overflow-hidden">
            {/* Warning threshold marker */}
            <div className="absolute top-0 bottom-0 w-px bg-amber-600/80 z-10" style={{ left: `${warnTempMarkerPct}%` }} aria-hidden="true" />
            <div
              data-testid="winding-temp-bar"
              className={`h-full rounded-full transition-all duration-500 ${getThresholdBarClasses(thermal.colorScheme)}`}
              style={{ width: `${thermal.fillPct}%` }}
            />
          </div>

          <div className="flex justify-between text-[10px] text-[#556880] dark:text-[#8CA2BF] font-mono pt-0.5 tabular-nums">
            <span>{thermalCfg.AMBIENT_C}°C Ambient</span>
            <span>{thermalCfg.WARNING_C}°C Warning</span>
            <span className="text-rose-700 dark:text-rose-400 font-bold">{thermalCfg.CRITICAL_C}°C Critical</span>
          </div>
        </div>

      </div>

      {/* Technical Specifications Rail */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[#D8C7AF]/70 dark:border-[#1E3352] text-xs font-mono">
        <div className="space-y-0.5">
          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block uppercase font-bold tracking-wider">Rated MVA (Spec)</span>
          <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm">65.0 MVA</span>
        </div>

        <div className="space-y-0.5">
          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block uppercase font-bold tracking-wider">Cooling Mode</span>
          <span className="text-emerald-700 dark:text-emerald-400 font-bold text-sm flex items-center gap-1">
            <Wind className="w-3.5 h-3.5" /> Forced Air (ON)
          </span>
        </div>

        <div className="space-y-0.5">
          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block uppercase font-bold tracking-wider">Grid Frequency</span>
          <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm tabular-nums">
            {frequency !== null ? `${frequency} Hz` : 'Unavailable'}
          </span>
        </div>

        <div className="space-y-0.5">
          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block uppercase font-bold tracking-wider">Tap Position</span>
          <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm">TAP #04 (Nominal)</span>
        </div>
      </div>

    </div>
  );
}
