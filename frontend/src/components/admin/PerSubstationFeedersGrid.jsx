import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import { Activity, AlertTriangle, CheckCircle2, PauseCircle, TrendingDown, WifiOff } from 'lucide-react';
import {
  resolveElectricalConfig,
  getFeederLoadState,
  getThresholdBadgeClasses,
  getThresholdBarClasses,
  getThresholdTextClasses
} from '../../utils/gridHelpers';

function formatNum(val, suffix = '', decimals = null) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'Unavailable';
  const formatted = decimals !== null ? val.toFixed(decimals) : String(val);
  return `${formatted}${suffix}`;
}

export default function PerSubstationFeedersGrid() {
  const { telemetry, stations } = useGridApp();

  const electricalCfg = resolveElectricalConfig(telemetry);
  const substations = Array.isArray(telemetry?.substations) ? telemetry.substations : [];
  const isOffline = !telemetry?.backendConnected || substations.length === 0;

  const stationNamesBySub = React.useMemo(() => {
    const map = new Map();
    for (const st of stations || []) {
      if (!st?.substationId) continue;
      const list = map.get(st.substationId) || [];
      list.push(st.name);
      map.set(st.substationId, list);
    }
    return map;
  }, [stations]);

  return (
    <section
      data-testid="per-substation-feeders-section"
      className="bg-[#FFF9EE] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl shadow-xs p-5 sm:p-6 space-y-4 font-sans transition-colors"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
        <div>
          <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#172A46] dark:text-cyan-400" />
            <span>Per-Substation {electricalCfg.feederLimitA} A Simulation Feeders</span>
          </h3>
          <p className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] mt-0.5">
            Simulated 3Φ 230V LN · pf 0.98 · η 0.95 · Ceiling {electricalCfg.feederCapKw} kW ·{' '}
            {telemetry?.demoMode
              ? `SIMULATED DEMO MODE (${telemetry.demoScenario || 'NORMAL'}) active`
              : 'DEMO_SEEDED bay occupancy excluded'}
          </p>
        </div>

        <span className={`self-start sm:self-auto px-2.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
          telemetry?.backendConnected
            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
            : 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
        }`}>
          {telemetry?.backendConnected ? '4 Substations Live' : 'Telemetry Offline / Unavailable'}
        </span>
      </div>

      {isOffline ? (
        <div
          data-testid="feeders-offline-banner"
          className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 flex items-center gap-3 text-xs font-mono text-amber-900 dark:text-amber-200"
        >
          <WifiOff className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-bold">Backend Feeder Telemetry Unavailable</p>
            <p className="text-[11px] opacity-90 mt-0.5">
              Unable to reach VoltGrid backend Grid Load Management Engine. Live per-substation amperes, headroom, and allocations are withheld rather than fabricated.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {substations.map((sub) => {
            const limitA = typeof sub.feederLimitA === 'number' && Number.isFinite(sub.feederLimitA)
              ? sub.feederLimitA
              : electricalCfg.feederLimitA;
            const warnPct = typeof sub.warningThresholdPct === 'number' && Number.isFinite(sub.warningThresholdPct)
              ? sub.warningThresholdPct
              : electricalCfg.warningThresholdPct;
            const critPct = typeof sub.criticalThresholdPct === 'number' && Number.isFinite(sub.criticalThresholdPct)
              ? sub.criticalThresholdPct
              : electricalCfg.criticalThresholdPct;
            const feederVisual = getFeederLoadState(sub.feederCurrentA, limitA, {
              warningThresholdPct: warnPct,
              criticalThresholdPct: critPct
            });
            const stateLabel = sub.thresholdState || feederVisual.statusLabel;
            const linkedStations = stationNamesBySub.get(sub.substationId) || sub.stationIds || [];
            const isOverload = stateLabel === 'OVERLOAD' || (typeof sub.overloadA === 'number' && sub.overloadA > 0);
            const scheme =
              stateLabel === 'OVERLOAD' || stateLabel === 'CRITICAL'
                ? 'rose'
                : stateLabel === 'WARNING'
                  ? 'amber'
                  : 'emerald';

            return (
              <div
                key={sub.substationId}
                data-testid={`feeder-card-${sub.substationId}`}
                className={`rounded-xl border p-4 space-y-3 transition-colors flex flex-col justify-between ${
                  scheme === 'rose'
                    ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800'
                    : scheme === 'amber'
                      ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800'
                      : 'bg-[#FFF8EA] dark:bg-[#0B1422]/80 border-[#D8C7AF] dark:border-[#1E3352]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-mono font-bold text-[#172A46] dark:text-[#FFF8EA] block">
                        {sub.substationId}
                      </span>
                      <span
                        className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-medium block truncate"
                        title={linkedStations.join(', ')}
                      >
                        {linkedStations.length > 0 ? linkedStations.join(', ') : 'Unmapped station'}
                      </span>
                    </div>
                    <span
                      data-testid={`feeder-state-${sub.substationId}`}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${getThresholdBadgeClasses(scheme)}`}
                    >
                      {stateLabel}
                    </span>
                  </div>

                  {/* Current / Utilization */}
                  <div className="flex items-baseline justify-between gap-2 pt-1 font-mono tabular-nums">
                    <div>
                      <span className={`text-2xl font-extrabold ${
                        scheme !== 'emerald' ? getThresholdTextClasses(scheme) : 'text-[#172A46] dark:text-[#FFF8EA]'
                      }`}>
                        {formatNum(sub.feederCurrentA, ' A', 2)}
                      </span>
                      <span className="text-[11px] text-[#556880] dark:text-[#8CA2BF] ml-1">
                        / {limitA} A
                      </span>
                    </div>
                    <span className={`text-xs font-bold ${
                      scheme !== 'emerald' ? getThresholdTextClasses(scheme) : 'text-[#172A46] dark:text-[#E8DCC8]'
                    }`}>
                      {formatNum(sub.utilizationPct, '%', 1)}
                    </span>
                  </div>

                  {/* Utilization Bar */}
                  <div className="relative w-full h-2 bg-[#D8C7AF]/60 dark:bg-[#162740] rounded-full overflow-hidden border border-[#D8C7AF]/80 dark:border-[#1E3352]">
                    <div className="absolute top-0 bottom-0 w-px bg-amber-600/70 z-10" style={{ left: `${warnPct}%` }} aria-hidden="true" />
                    <div className="absolute top-0 bottom-0 w-px bg-rose-600/80 z-10" style={{ left: `${critPct}%` }} aria-hidden="true" />
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${getThresholdBarClasses(scheme)}`}
                      style={{ width: `${feederVisual.barWidthPct}%` }}
                    />
                  </div>

                  {/* Headroom / Overload */}
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#556880] dark:text-[#8CA2BF]">
                    <span>
                      {isOverload ? (
                        <span className="text-rose-700 dark:text-rose-400 font-bold">
                          Overload: +{formatNum(sub.overloadA, ' A', 2)}
                        </span>
                      ) : (
                        <>Headroom: <strong className="text-[#172A46] dark:text-[#FFF8EA]">{formatNum(sub.headroomA, ' A', 2)}</strong></>
                      )}
                    </span>
                    <span>
                      {typeof sub.externalLoadA === 'number' && sub.externalLoadA > 0
                        ? `EV: ${formatNum(sub.evCurrentA, 'A', 1)} · Ext: +${sub.externalLoadA.toFixed(0)}A`
                        : `EV: ${formatNum(sub.evCurrentA, 'A', 1)} · 0A ext`}
                    </span>
                  </div>
                </div>

                {/* Power Breakdown & Dynamic Session Counts */}
                <div className="pt-2.5 border-t border-[#D8C7AF]/60 dark:border-[#1E3352] space-y-2 text-[11px] font-mono">
                  <div className="grid grid-cols-3 gap-1.5 tabular-nums">
                    <div>
                      <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] block font-bold">Demand</span>
                      <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">
                        {formatNum(sub.aggregateDemandKw, ' kW', 1)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] block font-bold">Allocated</span>
                      <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">
                        {formatNum(sub.aggregateAllocatedKw, ' kW', 1)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[9px] uppercase text-[#556880] dark:text-[#8CA2BF] block font-bold">Delivered</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        {formatNum(sub.aggregateDeliveredKw, ' kW', 1)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#E8DCC8]/70 dark:bg-[#162740] text-[#172A46] dark:text-[#E8DCC8] font-bold">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      {sub.activeSessionCount || 0} Dynamic
                    </span>
                    {(sub.throttledCount || 0) > 0 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800 font-bold">
                        <TrendingDown className="w-3 h-3" />
                        {sub.throttledCount} Throttled
                      </span>
                    )}
                    {(sub.pausedCount || 0) > 0 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800 font-bold">
                        <PauseCircle className="w-3 h-3" />
                        {sub.pausedCount} Paused
                      </span>
                    )}
                    {isOverload && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                        <AlertTriangle className="w-3 h-3" />
                        Overload
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
