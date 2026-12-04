import React, { useState } from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  BellRing,
  AlertTriangle,
  CheckCircle2,
  Info,
  Clock,
  Filter,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';
import { sortEventsByTimestamp } from '../../utils/gridHelpers';

export default function AlertsLogPanel() {
  const {
    events,
    isCritical,
    refreshEvents,
    eventsRefreshing,
    eventsLastUpdated,
    eventsSyncStatus
  } = useGridApp();
  const [filterType, setFilterType] = useState('ALL'); // 'ALL' | 'CRITICAL' | 'WARNING' | 'SUCCESS' | 'INFO'

  const sortedEvents = React.useMemo(() => sortEventsByTimestamp(events), [events]);

  const filteredEvents = React.useMemo(() => {
    if (filterType === 'ALL') return sortedEvents;
    return sortedEvents.filter(evt => (evt.type || 'INFO').toUpperCase() === filterType);
  }, [sortedEvents, filterType]);

  const countByType = React.useMemo(() => {
    const counts = { ALL: sortedEvents.length, CRITICAL: 0, WARNING: 0, SUCCESS: 0, INFO: 0 };
    for (const evt of sortedEvents) {
      const key = (evt.type || 'INFO').toUpperCase();
      if (key in counts) counts[key] += 1;
      else counts.INFO += 1;
    }
    return counts;
  }, [sortedEvents]);

  const getBadgeStyle = (type) => {
    switch ((type || '').toUpperCase()) {
      case 'CRITICAL':
        return 'bg-rose-600 text-white border-rose-700 font-bold';
      case 'WARNING':
        return 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800 font-bold';
      case 'SUCCESS':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 font-bold';
      case 'INFO':
      default:
        return 'bg-[#E8DCC8] text-[#172A46] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#E8DCC8] dark:border-[#263E63] font-bold';
    }
  };

  const getIcon = (type) => {
    switch ((type || '').toUpperCase()) {
      case 'CRITICAL':
        return <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />;
      case 'WARNING':
        return <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
      case 'SUCCESS':
        return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
      case 'INFO':
      default:
        return <Info className="w-4 h-4 text-[#172A46] dark:text-cyan-400 shrink-0" />;
    }
  };

  return (
    <div className="bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl overflow-hidden shadow-xs transition-colors">
      
      {/* Header */}
      <div className="p-5 border-b border-[#D8C7AF] dark:border-[#1E3352] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs shrink-0">
            <BellRing className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] flex items-center gap-2 tracking-tight">
              SCADA Events &amp; Dispatch Logs
              {isCritical && (
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              )}
            </h3>
            <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-0.5 font-medium">
              Complete timestamped event stream (sorted newest-first by valid timestamp)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Manual Refresh */}
          <button
            type="button"
            onClick={refreshEvents}
            disabled={eventsRefreshing}
            className="px-2.5 py-1.5 rounded-lg bg-[#E8DCC8]/70 hover:bg-[#DFCFAF] dark:bg-[#0B1422] dark:hover:bg-[#1A2D48] text-[#172A46] dark:text-[#E8DCC8] border border-[#D8C7AF] dark:border-[#1E3352] text-xs font-mono font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${eventsRefreshing ? 'animate-spin' : ''}`} />
            <span>{eventsRefreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-1 text-xs font-mono p-1 bg-[#E8DCC8]/60 dark:bg-[#0B1422] rounded-lg border border-[#D8C7AF] dark:border-[#1E3352]">
            <span className="text-[#556880] dark:text-[#8CA2BF] px-2 flex items-center gap-1 text-[11px] font-bold">
              <Filter className="w-3 h-3" /> Filter:
            </span>
            {['ALL', 'CRITICAL', 'WARNING', 'SUCCESS', 'INFO'].map(f => (
              <button
                key={f}
                onClick={() => setFilterType(f)}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer tabular-nums ${
                  filterType === f
                    ? 'bg-[#172A46] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] shadow-xs'
                    : 'text-[#556880] hover:text-[#172A46] dark:text-[#8CA2BF] dark:hover:text-[#FFF8EA]'
                }`}
              >
                {f} ({countByType[f]})
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Events List */}
      <div className="divide-y divide-[#D8C7AF]/60 dark:divide-[#1E3352]/60 max-h-96 overflow-y-auto font-mono text-xs">
        {filteredEvents.length === 0 ? (
          <div className="p-10 text-center text-[#556880] dark:text-[#8CA2BF]">
            No events logged matching filter.
          </div>
        ) : (
          filteredEvents.map(evt => (
            <div key={evt.id} className="p-4 hover:bg-[#E8DCC8]/30 dark:hover:bg-[#162740]/50 transition-colors flex items-start gap-3.5">
              <div className="mt-0.5">
                {getIcon(evt.type)}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
                  <span className={`px-2 py-0.5 rounded text-[10px] border uppercase ${getBadgeStyle(evt.type)}`}>
                    {evt.type || 'INFO'}
                  </span>
                  <span className="text-[#172A46] dark:text-[#FFF8EA] text-xs font-bold">
                    {evt.source || 'Source unavailable'}
                  </span>
                  <span className="text-[#556880] dark:text-[#8CA2BF]">•</span>
                  <span className="text-[#556880] dark:text-[#8CA2BF] text-[11px] flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3 text-[#556880] dark:text-[#8CA2BF]" />
                    {evt.timestamp || 'Timestamp unavailable'}
                  </span>
                </div>
                <p className="text-[#172A46] dark:text-[#E8DCC8] font-sans text-xs leading-relaxed font-medium">
                  {evt.message || 'No event description provided.'}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer */}
      <div className="p-3.5 bg-[#E8DCC8]/60 dark:bg-[#0B1422]/90 border-t border-[#D8C7AF] dark:border-[#1E3352] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">
        <span className="tabular-nums">Displaying {filteredEvents.length} of {sortedEvents.length} log frames</span>
        <span>
          {eventsSyncStatus === 'offline'
            ? 'Local Buffer (API Offline)'
            : eventsLastUpdated
              ? `Synced ${eventsLastUpdated}`
              : 'SCADA Node #05 Buffer'}
        </span>
      </div>

    </div>
  );
}
