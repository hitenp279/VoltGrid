import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import { SlidersHorizontal, ArrowRight, Activity, AlertTriangle } from 'lucide-react';
import {
  resolveElectricalConfig,
  getFeederLoadState
} from '../../utils/gridHelpers';

export default function CompactAILoadManagement() {
  const {
    telemetry,
    isCritical,
    isStressSimulated,
    toggleGridStress,
    switchDemoScenario,
    controlError,
    evQueue,
    setAdminNavTab
  } = useGridApp();
  const [demoBusy, setDemoBusy] = React.useState(false);

  const handleDemoSwitch = async (scenario) => {
    if (demoBusy || !switchDemoScenario) return;
    setDemoBusy(true);
    await switchDemoScenario(scenario);
    setDemoBusy(false);
  };

  const activeScenario = telemetry?.demoMode ? (telemetry?.demoScenario || 'NORMAL') : 'OFF';

  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;
  const feeder = getFeederLoadState(telemetry.current, limitA, electricalCfg);
  const substations = Array.isArray(telemetry.substations) ? telemetry.substations : [];
  const backendAllocations = Array.isArray(telemetry.activeAllocations) ? telemetry.activeAllocations : [];
  const backendThrottled = Array.isArray(telemetry.throttledSessions) ? telemetry.throttledSessions : [];

  const flexibleCount = backendAllocations.length > 0
    ? backendAllocations.filter(a => a.priority === 'FLEXIBLE').length
    : evQueue.filter(ev => ev.priority === 'FLEXIBLE').length;
  const protectedCount = backendAllocations.length > 0
    ? backendAllocations.filter(a => a.priority !== 'FLEXIBLE').length
    : evQueue.filter(ev => ev.priority !== 'FLEXIBLE').length;

  const pausedCount = substations.reduce((sum, s) => sum + (s.pausedCount || 0), 0);
  const throttledCount = substations.reduce((sum, s) => sum + (s.throttledCount || 0), 0);
  const totalDemandKw = substations.reduce((sum, s) => sum + (s.aggregateDemandKw || 0), 0);
  const totalDeliveredKw = substations.reduce((sum, s) => sum + (s.aggregateDeliveredKw || 0), 0);

  return (
    <div className={`rounded-2xl p-5 sm:p-6 space-y-4 font-sans transition-colors shadow-xs h-full flex flex-col justify-between border ${
      isCritical || feeder.isOverload
        ? 'bg-rose-50/50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800'
        : 'bg-[#FFF9EE] dark:bg-[#121F33] border-[#D8C7AF] dark:border-[#1E3352]'
    }`}>

      {/* Header & Operator Actions */}
      <div className="pb-3.5 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60 space-y-1.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>

            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              Rule-Based Load Management
            </h3>

            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#F1E9DA] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-[#E8DCC8] font-bold whitespace-nowrap">
              {limitA} A Per-Substation Engine
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleGridStress}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold font-mono flex items-center gap-1.5 transition-all cursor-pointer border shadow-xs whitespace-nowrap shrink-0 ${
                isStressSimulated
                  ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700'
                  : 'bg-[#F1E9DA] hover:bg-[#E8DCC8] dark:bg-[#0B1422] dark:hover:bg-[#162740] text-amber-800 dark:text-amber-300 border-[#D8C7AF] dark:border-amber-500/40'
              }`}
            >
              {isStressSimulated ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-white animate-pulse" />
                  <span>Reset Grid</span>
                </>
              ) : (
                <>
                  <Activity className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Simulate Stress</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setAdminNavTab('ai-management')}
              className="text-xs font-mono font-bold text-[#172A46] hover:text-[#233A5E] dark:text-[#E8DCC8] dark:hover:text-[#FFF8EA] flex items-center gap-1 transition-colors group cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Policy Details</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>

        <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono leading-normal">
          Backend {limitA} A Substation Enforcement Active · ML forecasting &amp; EDF: Planned (not active)
        </p>

        {controlError && (
          <p role="alert" className="text-[11px] text-rose-700 dark:text-rose-300 font-mono font-bold pt-1">
            Control error: {controlError}
          </p>
        )}
      </div>

      {/* Controlled Demo Simulation Bar (Normal / Peak / Off) */}
      <div
        data-testid="demo-scenario-controls"
        className="px-3.5 py-2 rounded-xl border border-[#D8C7AF]/70 dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#0B1422]/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
      >
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded bg-[#E8DCC8] dark:bg-[#162740] border border-[#D8C7AF] dark:border-[#263E63] text-[#172A46] dark:text-[#E8DCC8] font-bold text-[10px]">
            SIMULATED DEMO
          </span>
          <span className="text-[#556880] dark:text-[#8CA2BF]">
            Scenario: <strong className="text-[#172A46] dark:text-[#FFF8EA]">{activeScenario}</strong>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'OFF', label: 'Off' },
            { id: 'NORMAL', label: 'Normal Load' },
            { id: 'PEAK', label: 'Peak (~326 A)' }
          ].map((opt) => {
            const isSelected = activeScenario === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={demoBusy}
                onClick={() => handleDemoSwitch(opt.id)}
                data-testid={`demo-scenario-${opt.id.toLowerCase()}`}
                className={`px-2.5 py-1 rounded-md border font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                  isSelected
                    ? opt.id === 'PEAK'
                      ? 'bg-amber-600 text-white border-amber-700'
                      : opt.id === 'NORMAL'
                        ? 'bg-emerald-700 text-white border-emerald-800'
                        : 'bg-[#172A46] text-[#FFF8EA] border-[#172A46] dark:bg-[#FFF8EA] dark:text-[#172A46]'
                    : 'bg-[#FFF9EE] dark:bg-[#121F33] text-[#172A46] dark:text-[#E8DCC8] border-[#D8C7AF] dark:border-[#1E3352] hover:bg-[#E8DCC8]/70 dark:hover:bg-[#1E3352]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified Cause -> Rule -> Dispatch Pipeline */}
      <div className={`border rounded-xl transition-colors overflow-hidden flex-1 flex flex-col justify-center ${
        isCritical || feeder.isOverload
          ? 'border-rose-300 dark:border-rose-800/80 bg-rose-100/40 dark:bg-rose-950/40'
          : 'border-[#D8C7AF]/60 dark:border-[#1E3352]/60 bg-[#F1E9DA]/40 dark:bg-[#0B1422]/50'
      }`}>
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#D8C7AF]/70 dark:divide-[#1E3352]/70 font-mono text-xs">

          {/* Step 1 */}
          <div className="p-3.5 space-y-1 relative">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider font-bold">
                1. Feeder State
              </span>
              <span className={`w-2 h-2 rounded-full ${
                !telemetry.backendConnected
                  ? 'bg-amber-500 animate-pulse'
                  : feeder.isOverload || isCritical
                    ? 'bg-rose-500 animate-pulse'
                    : feeder.status === 'WARNING'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500 dark:bg-emerald-400'
              }`} />
            </div>
            <p className={`font-bold text-sm tracking-tight ${
              !telemetry.backendConnected
                ? 'text-amber-700 dark:text-amber-400'
                : feeder.isOverload || isCritical
                  ? 'text-rose-700 dark:text-rose-400'
                  : feeder.status === 'WARNING'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
            }`}>
              {!telemetry.backendConnected
                ? 'OFFLINE'
                : feeder.isOverload
                  ? `OVERLOAD (+${telemetry.overloadA ?? feeder.overloadExcessA} A)`
                  : isCritical
                    ? 'PROTECTION ACTIVE'
                    : telemetry.thresholdState || feeder.statusLabel}
            </p>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] tabular-nums">
              {telemetry.backendConnected && feeder.isValid
                ? `${feeder.currentA} A / ${limitA} A (${feeder.utilizationPct}%)`
                : 'Telemetry unavailable'}
            </p>
          </div>

          {/* Step 2 */}
          <div className="p-3.5 space-y-1 relative">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider font-bold">
                2. Priority Enforcement
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#556880] dark:text-[#8CA2BF] hidden md:block" />
            </div>
            <p className={`font-bold text-sm tracking-tight ${isCritical ? 'text-rose-700 dark:text-rose-300' : 'text-[#172A46] dark:text-[#FFF8EA]'}`}>
              {telemetry.action}
            </p>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] tabular-nums">
              Protected: {protectedCount} · Flexible: {flexibleCount}
            </p>
          </div>

          {/* Step 3 */}
          <div className={`p-3.5 space-y-1 transition-colors ${
            backendThrottled.length > 0 || isCritical ? 'bg-rose-100/60 dark:bg-rose-950/50' : ''
          }`}>
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase text-[#556880] dark:text-[#8CA2BF] tracking-wider font-bold">
                3. Live Allocations
              </span>
              <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
                backendThrottled.length > 0 || isCritical
                  ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                  : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
              }`}>
                {pausedCount > 0 ? `${pausedCount} PAUSED` : throttledCount > 0 ? `${throttledCount} THROTTLED` : 'NOMINAL'}
              </span>
            </div>
            <p className={`font-bold text-sm tracking-tight ${
              backendThrottled.length > 0 ? 'text-rose-800 dark:text-rose-300' : 'text-[#172A46] dark:text-[#FFF8EA]'
            }`}>
              {telemetry.backendConnected
                ? `${totalDeliveredKw.toFixed(1)} kW / ${totalDemandKw.toFixed(1)} kW`
                : 'Unavailable'}
            </p>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono tabular-nums">
              {telemetry.backendConnected && feeder.isValid
                ? `Headroom: ${telemetry.headroomA ?? feeder.headroomA} A (${telemetry.substationId || 'Primary'})`
                : 'Backend disconnected'}
            </p>
          </div>

        </div>
      </div>

    </div>
  );
}
