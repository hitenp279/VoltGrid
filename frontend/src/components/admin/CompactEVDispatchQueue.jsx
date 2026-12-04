import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import { ListOrdered, ArrowRight, Clock, BatteryCharging } from 'lucide-react';
import { getQueueItemDisplayState, isQueueItemThrottled } from '../../utils/gridHelpers';

export default function CompactEVDispatchQueue() {
  const { evQueue, stations, isCritical, setAdminNavTab } = useGridApp();

  const totalActive = evQueue.length;
  const urgentCount = evQueue.filter(ev => ev.priority === 'URGENT').length;
  const highCount = evQueue.filter(ev => ev.priority === 'HIGH').length;
  const flexibleCount = evQueue.filter(ev => ev.priority === 'FLEXIBLE').length;
  const throttledCount = evQueue.filter(ev => isQueueItemThrottled(ev, isCritical)).length;

  // Spotlight highest priority vehicle (URGENT > HIGH > NORMAL > FLEXIBLE)
  const priorityOrder = { URGENT: 0, HIGH: 1, NORMAL: 2, FLEXIBLE: 3 };
  const orderedQueue = [...evQueue].sort(
    (a, b) => (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9)
  );
  const spotlightRaw = orderedQueue[0] || null;
  const secondaryRaw = orderedQueue.slice(1, 3);
  const spotlight = spotlightRaw ? getQueueItemDisplayState(spotlightRaw, stations, isCritical) : null;

  const getPriorityBadgeClass = (priority) => {
    switch (priority) {
      case 'URGENT':
        return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
      case 'HIGH':
        return 'bg-[#172A46]/10 text-[#172A46] border-[#172A46]/30 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30';
      case 'NORMAL':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
      case 'FLEXIBLE':
        return 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800';
      default:
        return 'bg-[#E8DCC8] text-[#556880] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#8CA2BF] dark:border-[#263E63]';
    }
  };

  return (
    <div className="bg-[#FFF9EE] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl shadow-xs p-6 space-y-4 font-sans transition-colors h-full flex flex-col justify-between">
      
      {/* Header & Link */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs shrink-0">
            <ListOrdered className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              EV Priority Dispatch
            </h3>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono">
              Active Queue · Rule-Based Curtailment
            </p>
          </div>
        </div>

        <button
          onClick={() => setAdminNavTab('ev-queue')}
          className="text-xs font-mono font-bold text-[#172A46] hover:text-[#233A5E] dark:text-[#E8DCC8] dark:hover:text-[#FFF8EA] flex items-center gap-1 transition-colors group cursor-pointer shrink-0"
        >
          <span>View Queue</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>

      {/* Integrated Allocation Metrics Bar */}
      <div className="py-2.5 px-3 bg-[#F1E9DA]/50 dark:bg-[#0B1422]/60 border-y border-[#D8C7AF]/60 dark:border-[#1E3352]/60 rounded-lg flex flex-wrap items-center justify-between gap-2.5 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-3 sm:gap-3.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] font-bold">Queue:</span>
            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold tabular-nums">{totalActive} Active</span>
          </div>

          <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
            <span className="text-amber-800 dark:text-amber-300 font-bold tabular-nums">{urgentCount} Urgent</span>
          </div>

          {highCount > 0 && (
            <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3">
              <span className="w-1.5 h-1.5 rounded-full bg-[#172A46] dark:bg-cyan-400" />
              <span className="text-[#172A46] dark:text-cyan-300 font-bold tabular-nums">{highCount} High</span>
            </div>
          )}

          <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
            <span className="text-[#172A46] dark:text-blue-300 font-bold tabular-nums">{flexibleCount} Flexible</span>
          </div>

          <div className="flex items-center gap-1.5 border-l border-[#D8C7AF]/70 dark:border-[#1E3352]/70 pl-3">
            <span className={`w-1.5 h-1.5 rounded-full ${throttledCount > 0 ? 'bg-rose-500 animate-pulse' : 'bg-[#556880]'}`} />
            <span className={`${throttledCount > 0 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-[#556880] dark:text-[#8CA2BF]'} tabular-nums`}>
              {throttledCount} Throttled
            </span>
          </div>
        </div>

        <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] hidden sm:inline">
          EDF Scheduling: Planned
        </span>
      </div>

      {/* Operational Watchlist Rows */}
      <div className="space-y-3 flex-1 flex flex-col justify-center">
        {spotlight ? (
          <div className="py-2.5 px-3 bg-[#F1E9DA]/40 dark:bg-[#0B1422]/40 border border-[#D8C7AF]/60 dark:border-[#1E3352]/60 rounded-xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono font-bold text-xs text-[#172A46] dark:text-[#FFF8EA] shrink-0">
                  {spotlight.portId}
                </span>
                <span className="text-[11px] text-[#172A46] dark:text-[#FFF8EA] font-semibold truncate">
                  {spotlight.vehicleName}
                </span>
              </div>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${getPriorityBadgeClass(spotlight.priority)}`}>
                {spotlight.priority}
              </span>
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] gap-2">
              <span className="truncate">{spotlight.stationName}</span>
              <span className="shrink-0">
                {spotlight.isPaused ? 'Paused' : spotlight.throttled ? 'Throttled' : 'Active'}
              </span>
            </div>

            <div className="flex items-center justify-between text-xs font-mono text-[#556880] dark:text-[#8CA2BF]">
              <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold tabular-nums">
                <BatteryCharging className="w-3.5 h-3.5" />
                {spotlight.batteryPct !== null ? `${spotlight.batteryPct}% SoC` : 'SoC: —'}
              </span>
              <span className="flex items-center gap-1 font-medium tabular-nums">
                <Clock className="w-3 h-3 text-[#556880] dark:text-[#8CA2BF]" />
                Dep: {spotlight.departureTime || '—'}
              </span>
              <span className={`font-bold tabular-nums ${spotlight.throttled ? 'text-rose-700 dark:text-rose-400' : 'text-[#172A46] dark:text-[#FFF8EA]'}`}>
                {spotlight.currentPowerText}
              </span>
            </div>

            {spotlight.batteryPct !== null && (
              <div className="w-full h-1.5 bg-[#D8C7AF]/60 dark:bg-[#162740] rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 dark:bg-emerald-400 rounded-full"
                  style={{ width: `${spotlight.batteryPct}%` }}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="py-6 text-center text-xs font-mono text-[#556880] dark:text-[#8CA2BF]">
            No EV charging sessions currently queued.
          </div>
        )}

        {secondaryRaw.length > 0 && (
          <div className="divide-y divide-[#D8C7AF]/40 dark:divide-[#1E3352]/40 text-xs font-mono pt-1">
            {secondaryRaw.map(raw => {
              const ev = getQueueItemDisplayState(raw, stations, isCritical);
              return (
                <div key={ev.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 truncate min-w-0">
                    <span className="text-[10px] font-bold text-[#556880] dark:text-[#8CA2BF] shrink-0">{ev.portId}</span>
                    <span className="text-[11px] text-[#172A46] dark:text-[#FFF8EA] font-medium truncate">{ev.vehicleName}</span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 text-[11px] tabular-nums">
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      {ev.batteryPct !== null ? `${ev.batteryPct}%` : '—'}
                    </span>
                    <span className="text-[#556880] dark:text-[#8CA2BF] hidden sm:inline">{ev.departureTime || '—'}</span>
                    <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${getPriorityBadgeClass(ev.priority)}`}>
                      {ev.priority}
                    </span>
                    <span className={`font-bold ${ev.throttled ? 'text-rose-700 dark:text-rose-400' : 'text-[#172A46] dark:text-[#FFF8EA]'}`}>
                      {ev.currentPowerText}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
