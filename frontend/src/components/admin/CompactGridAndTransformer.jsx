import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import { Activity, ArrowRight } from 'lucide-react';
import {
  resolveElectricalConfig,
  getFeederLoadState,
  getTransformerTempState,
  getThresholdBadgeClasses,
  getThresholdBarClasses,
  getThresholdTextClasses
} from '../../utils/gridHelpers';

export default function CompactGridAndTransformer() {
  const { telemetry, isCritical, setAdminNavTab } = useGridApp();

  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;
  const feeder = getFeederLoadState(telemetry.current, limitA, electricalCfg);
  const thermal = getTransformerTempState(telemetry.temperature, electricalCfg.thermalConfig);
  const isVoltageNominal = typeof telemetry.voltage === 'number' && telemetry.voltage >= 220 && telemetry.voltage <= 240;

  const tfScheme = !telemetry.backendConnected
    ? 'neutral'
    : feeder.isOverload || feeder.status === 'CRITICAL' || thermal.status === 'CRITICAL' || isCritical
      ? 'rose'
      : feeder.status === 'WARNING' || thermal.status === 'WARNING'
        ? 'amber'
        : 'emerald';

  const tfBadgeLabel = !telemetry.backendConnected
    ? 'OFFLINE'
    : feeder.isOverload
      ? 'OVERLOAD'
      : feeder.status === 'CRITICAL' || isCritical
        ? 'CRITICAL'
        : feeder.status === 'WARNING' || thermal.status === 'WARNING'
          ? 'WARNING'
          : 'NOMINAL';

  return (
    <div className="bg-[#FFF9EE] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl shadow-xs p-5 sm:p-6 space-y-4 font-sans transition-colors h-full flex flex-col justify-between">

      {/* Header with Navigation Link */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              Grid Feeder &amp; Transformer Diagnostics
            </h3>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono">
              {telemetry.substationId || 'Substation Feeder'} · {limitA} A Envelope
            </p>
          </div>
        </div>

        <button
          onClick={() => setAdminNavTab('telemetry')}
          className="text-xs font-mono font-bold text-[#172A46] hover:text-[#233A5E] dark:text-[#E8DCC8] dark:hover:text-[#FFF8EA] flex items-center gap-1 transition-colors group cursor-pointer"
        >
          <span>View Telemetry</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>

      {/* Subordinate Status Strip (mobile-safe flex-wrap) */}
      <div className="py-2 px-3 bg-[#F1E9DA]/50 dark:bg-[#0B1422]/60 border-y border-[#D8C7AF]/60 dark:border-[#1E3352]/60 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] font-bold">Node Status:</span>
          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-1 whitespace-nowrap ${getThresholdBadgeClasses(tfScheme)}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${
              tfScheme === 'rose' ? 'bg-rose-500 animate-pulse' : tfScheme === 'amber' ? 'bg-amber-500' : tfScheme === 'neutral' ? 'bg-[#556880]' : 'bg-emerald-500'
            }`} />
            {!telemetry.backendConnected ? 'OFFLINE' : feeder.isOverload ? 'FEEDER OVERLOAD' : isCritical ? 'PROTECTION ACTIVE' : tfBadgeLabel}
          </span>
        </div>
        <span className="text-[11px] text-[#556880] dark:text-[#8CA2BF] whitespace-nowrap">{telemetry.substationId || 'Unavailable'}</span>
      </div>

      {/* Technical Equipment Panels */}
      <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#D8C7AF]/70 dark:divide-[#1E3352]/70 font-mono text-xs flex-1 flex flex-col justify-center">

        {/* Column 1: Feeder Stability & Current */}
        <div className="pr-0 sm:pr-5 pb-3 sm:pb-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider font-bold">
              Feeder Stability
            </span>
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${
              telemetry.voltage === null || telemetry.voltage === undefined
                ? getThresholdBadgeClasses('neutral')
                : isVoltageNominal
                  ? getThresholdBadgeClasses('emerald')
                  : getThresholdBadgeClasses('amber')
            }`}>
              {telemetry.voltage === null || telemetry.voltage === undefined ? 'UNAVAILABLE' : isVoltageNominal ? 'NOMINAL' : 'SAG WARNING'}
            </span>
          </div>

          <div className="flex items-baseline justify-between pt-0.5">
            <div>
              <span className="text-3xl sm:text-4xl font-extrabold text-[#172A46] dark:text-[#FFF8EA] tracking-tight tabular-nums">
                {telemetry.voltage ?? '—'}
              </span>
              <span className="text-xs text-[#556880] dark:text-[#8CA2BF] ml-1">V RMS</span>
            </div>
            <span className="text-[#556880] dark:text-[#8CA2BF] text-xs font-semibold tabular-nums">
              {typeof telemetry.frequency === 'number' ? `${telemetry.frequency} Hz` : 'Freq: —'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-[#556880] dark:text-[#8CA2BF] pt-2 border-t border-[#D8C7AF]/50 dark:border-[#1E3352]/50">
            <span className="font-medium">Bus Current:</span>
            <span className={`font-bold tabular-nums ${
              feeder.isValid && feeder.colorScheme !== 'emerald'
                ? getThresholdTextClasses(feeder.colorScheme)
                : 'text-[#172A46] dark:text-[#E8DCC8]'
            }`}>
              {feeder.isValid ? `${feeder.currentA} A` : '—'}{' '}
              <span className="font-normal text-[#556880] dark:text-[#8CA2BF]">
                / {limitA} A
              </span>
            </span>
          </div>
        </div>

        {/* Column 2: Transformer TF-05 Core Utilization & Winding Temp */}
        <div className="pl-0 sm:pl-5 pt-3 sm:pt-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider font-bold">
              Feeder Utilization
            </span>
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${getThresholdBadgeClasses(feeder.colorScheme)}`}>
              {feeder.statusLabel}
            </span>
          </div>

          <div className="space-y-1.5 pt-0.5">
            <div className="flex justify-between items-baseline text-[11px]">
              <span className="text-[#556880] dark:text-[#8CA2BF] font-medium">
                {feeder.isValid
                  ? (feeder.isOverload ? `+${feeder.overloadExcessA} A over` : `${feeder.headroomA} A headroom`)
                  : 'Envelope Load:'}
              </span>
              <span className={`font-bold text-sm sm:text-base tabular-nums ${
                feeder.isValid && feeder.colorScheme !== 'emerald'
                  ? getThresholdTextClasses(feeder.colorScheme)
                  : 'text-[#172A46] dark:text-[#FFF8EA]'
              }`}>
                {feeder.isValid ? `${feeder.utilizationPct}%` : 'Unavailable'}
              </span>
            </div>

            <div className="w-full h-1.5 bg-[#D8C7AF]/60 dark:bg-[#162740] rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${getThresholdBarClasses(feeder.colorScheme)}`}
                style={{ width: `${feeder.barWidthPct}%` }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#556880] dark:text-[#8CA2BF] pt-2 border-t border-[#D8C7AF]/50 dark:border-[#1E3352]/50">
            <span className="font-medium">Winding Temp:</span>
            <span className={`tabular-nums font-bold ${
              thermal.isValid && thermal.colorScheme !== 'emerald'
                ? getThresholdTextClasses(thermal.colorScheme)
                : 'text-[#172A46] dark:text-[#E8DCC8]'
            }`}>
              {thermal.displayText}{' '}
              <span className="text-[#556880] dark:text-[#8CA2BF] font-normal">
                ({thermal.isValid ? `${thermal.fillPct}%` : 'No reading'})
              </span>
            </span>
          </div>
        </div>

      </div>

    </div>
  );
}
