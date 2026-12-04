import React from 'react';

export default function ScadaSummaryStrip({
  summary,
  rightContent = null,
  className = ''
}) {
  const {
    totalStations,
    totalPorts,
    activePorts,
    availablePorts,
    throttledPorts = 0,
    pausedPorts = 0,
    maintenancePorts = 0
  } = summary;

  return (
    <div
      data-testid="scada-summary-strip"
      className={`px-3 py-2.5 bg-[#F1E9DA]/50 dark:bg-[#0B1422]/60 border border-[#D8C7AF]/60 dark:border-[#1E3352]/60 rounded-xl flex flex-wrap items-center justify-between gap-2.5 text-xs font-mono ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3 sm:gap-4">
        <div className="flex items-center gap-1.5">
          <span className="text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] font-bold">Stations:</span>
          <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold tabular-nums">{totalStations}</span>
        </div>

        <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3 sm:pl-4">
          <span className="text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] font-bold">Total Ports:</span>
          <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold tabular-nums">{totalPorts}</span>
        </div>

        <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3 sm:pl-4">
          <span className="w-2 h-2 rounded-full bg-[#172A46] dark:bg-cyan-400" />
          <span className="text-[#172A46] dark:text-cyan-300 font-bold tabular-nums">{activePorts} Active</span>
        </div>

        <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3 sm:pl-4">
          <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
          <span className="text-emerald-700 dark:text-emerald-400 font-bold tabular-nums">{availablePorts} Available</span>
        </div>

        <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3 sm:pl-4">
          <span className={`w-2 h-2 rounded-full ${throttledPorts > 0 ? 'bg-rose-500 animate-pulse' : 'bg-[#556880] dark:bg-slate-600'}`} />
          <span className={`${throttledPorts > 0 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-[#556880] dark:text-[#8CA2BF]'} tabular-nums`}>
            {throttledPorts} Throttled
          </span>
        </div>

        {pausedPorts > 0 && (
          <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3 sm:pl-4">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span className="text-amber-700 dark:text-amber-300 font-bold tabular-nums">{pausedPorts} Paused</span>
          </div>
        )}

        {maintenancePorts > 0 && (
          <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3 sm:pl-4">
            <span className="w-2 h-2 rounded-full bg-[#556880]" />
            <span className="text-[#556880] dark:text-[#8CA2BF] tabular-nums">{maintenancePorts} Maintenance</span>
          </div>
        )}
      </div>

      {rightContent}
    </div>
  );
}
