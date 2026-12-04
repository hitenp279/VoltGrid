import React, { useState } from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  ListOrdered,
  Clock,
  Info,
  CheckCircle2,
  TrendingDown,
  PauseCircle,
  AlertTriangle
} from 'lucide-react';
import { getQueueItemDisplayState, resolveElectricalConfig } from '../../utils/gridHelpers';

export default function EVChargingQueueTable() {
  const {
    evQueue,
    stations,
    telemetry,
    isCritical,
    throttleQueueItem,
    controlError,
    clearControlError,
    isAdmin
  } = useGridApp();
  const electricalCfg = resolveElectricalConfig(telemetry);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [busyQueueId, setBusyQueueId] = useState(null);

  const displayQueue = evQueue.map(item => getQueueItemDisplayState(item, stations, isCritical));
  const selectedVehicle = displayQueue.find(item => item.id === selectedVehicleId) || null;

  const handleQueueAction = async (e, item) => {
    e.stopPropagation();
    if (!isAdmin || busyQueueId) return;
    setBusyQueueId(item.id);
    const nextAction = item.throttled ? 'RESTORE' : 'THROTTLE';
    await throttleQueueItem(item.id, nextAction);
    setBusyQueueId(null);
  };

  const getPriorityStyle = (priority) => {
    switch (priority) {
      case 'URGENT':
        return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800 font-bold';
      case 'HIGH':
        return 'bg-[#172A46]/10 text-[#172A46] border-[#172A46]/30 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30 font-bold';
      case 'NORMAL':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 font-bold';
      case 'FLEXIBLE':
        return 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800 font-bold';
      default:
        return 'bg-[#E8DCC8] text-[#556880] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#8CA2BF] dark:border-[#263E63] font-medium';
    }
  };

  return (
    <div className="bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl overflow-hidden shadow-xs transition-colors">

      {/* Table Header */}
      <div className="p-5 border-b border-[#D8C7AF] dark:border-[#1E3352] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] flex items-center gap-2 tracking-tight">
              <ListOrdered className="w-4 h-4 text-[#172A46] dark:text-cyan-400" />
              EV Priority Charging Queue
            </h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#E8DCC8] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-[#E8DCC8] font-bold">
              {electricalCfg.feederLimitA} A Substation Enforcement
            </span>
          </div>
          <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-1 font-medium">
            Priority-tiered EV queue backed by PostgreSQL Grid Load Management Engine (automated EDF/ML rescheduling: Planned)
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono shrink-0">
          <span className="text-[#556880] dark:text-[#8CA2BF]">Dispatch Rule:</span>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 text-[11px] font-bold">
            URGENT &gt; HIGH &gt; NORMAL &gt; FLEXIBLE
          </span>
        </div>
      </div>

      {controlError && (
        <div
          role="alert"
          className="px-5 py-3 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-300 dark:border-rose-800 text-xs font-mono text-rose-900 dark:text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>Queue Control Error: {controlError}</span>
          </div>
          <button type="button" onClick={clearControlError} className="underline cursor-pointer">Dismiss</button>
        </div>
      )}

      {/* Priority Legend Bar */}
      <div className="px-5 py-2.5 bg-[#E8DCC8]/60 dark:bg-[#0B1422] border-b border-[#D8C7AF] dark:border-[#1E3352] flex flex-wrap items-center gap-4 text-xs font-mono">
        <span className="text-[#556880] dark:text-[#8CA2BF] uppercase tracking-wider text-[10px] font-bold">Priority Tiers:</span>

        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-amber-500" />
          <span className="text-amber-800 dark:text-amber-300 font-bold text-[11px]">URGENT / HIGH:</span>
          <span className="text-[#556880] dark:text-[#8CA2BF] text-[11px]">Allocated First</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="text-emerald-800 dark:text-emerald-300 font-bold text-[11px]">NORMAL:</span>
          <span className="text-[#556880] dark:text-[#8CA2BF] text-[11px]">Standard Protected</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-blue-500" />
          <span className="text-blue-800 dark:text-blue-300 font-bold text-[11px]">FLEXIBLE:</span>
          <span className="text-[#556880] dark:text-[#8CA2BF] text-[11px]">Curtails or pauses below min viable kW</span>
        </div>
      </div>

      {/* Table */}
      {displayQueue.length === 0 ? (
        <div className="p-10 text-center text-xs font-mono text-[#556880] dark:text-[#8CA2BF]">
          No EV sessions currently in the dispatch queue.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-[#E8DCC8]/80 dark:bg-[#0B1422]/90 text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] font-mono tracking-wider border-b border-[#D8C7AF] dark:border-[#1E3352]">
              <tr>
                <th className="p-4 pl-5">Station &amp; Port</th>
                <th className="p-4">Vehicle &amp; Connector</th>
                <th className="p-4">Battery SoC</th>
                <th className="p-4">Departure Target</th>
                <th className="p-4">Priority</th>
                <th className="p-4">Delivered / Nominal</th>
                <th className="p-4">Status</th>
                {isAdmin && <th className="p-4 pr-5 text-right">Dispatch Control</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D8C7AF]/60 dark:divide-[#1E3352]/60 font-mono text-xs">
              {displayQueue.map(item => {
                const requiredChargePct = (item.batteryPct !== null && item.targetPct !== null)
                  ? Math.max(0, item.targetPct - item.batteryPct)
                  : null;
                const isSelected = selectedVehicleId === item.id;
                const showNominalComparison = item.throttled && item.nominalPowerText !== 'Unavailable';

                return (
                  <tr
                    key={item.id}
                    onClick={() => setSelectedVehicleId(isSelected ? null : item.id)}
                    className={`hover:bg-[#E8DCC8]/35 dark:hover:bg-[#162740]/60 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#E8DCC8]/40 dark:bg-[#162740]/80' : ''
                    }`}
                  >
                    <td className="p-4 pl-5 font-sans">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[#E8DCC8] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-[#FFF8EA] font-mono text-xs font-bold shrink-0">
                          {item.portId}
                        </span>
                        <span className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">{item.id}</span>
                      </div>
                      <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-1 font-medium">
                        {item.stationName}
                      </p>
                    </td>

                    <td className="p-4 font-sans">
                      <p className="font-bold text-[#172A46] dark:text-[#FFF8EA] text-xs">{item.vehicleName}</p>
                      <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono mt-0.5">
                        {item.connector} {item.isDemoRow ? '• Demo Bay' : '• Dynamic Session'}
                      </p>
                    </td>

                    <td className="p-4 tabular-nums">
                      {item.batteryPct !== null ? (
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-[11px] gap-2">
                            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold">{item.batteryPct}%</span>
                            <span className="text-[#556880] dark:text-[#8CA2BF]">
                              {item.targetPct !== null ? `Target ${item.targetPct}%` : 'Target: —'}
                            </span>
                          </div>
                          <div className="w-28 h-1.5 bg-[#D8C7AF]/60 dark:bg-[#0B1422] rounded-full overflow-hidden border border-[#D8C7AF] dark:border-[#1E3352]">
                            <div
                              className="h-full bg-emerald-600 dark:bg-emerald-400 rounded-full"
                              style={{ width: `${item.batteryPct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] font-mono block">
                            {requiredChargePct !== null ? `Needs +${requiredChargePct}%` : 'Delta unavailable'}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#556880] dark:text-[#8CA2BF]">Unavailable</span>
                      )}
                    </td>

                    <td className="p-4 font-sans tabular-nums">
                      <p className="text-[#172A46] dark:text-[#FFF8EA] font-bold flex items-center gap-1.5 text-xs">
                        <Clock className="w-3.5 h-3.5 text-[#556880] dark:text-[#8CA2BF]" />
                        {item.departureTime || 'Unavailable'}
                      </p>
                      <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono mt-0.5">
                        {item.timeRemainingMinutes !== null
                          ? (item.timeRemainingMinutes < 60
                            ? `(${item.timeRemainingMinutes}m left)`
                            : `In ~${Math.round(item.timeRemainingMinutes / 60)} hrs`)
                          : 'Remaining time: —'}
                      </p>
                    </td>

                    <td className="p-4">
                      <span className={`px-2.5 py-0.5 rounded text-[11px] border inline-block ${getPriorityStyle(item.priority)}`}>
                        {item.priority}
                      </span>
                    </td>

                    <td className="p-4 tabular-nums">
                      <p className={`text-xs font-bold font-mono ${
                        item.isPaused
                          ? 'text-amber-700 dark:text-amber-300'
                          : item.throttled
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}>
                        {item.currentPowerText}
                      </p>
                      <p className={`text-[10px] text-[#556880] dark:text-[#8CA2BF] mt-0.5 ${showNominalComparison ? 'line-through' : ''}`}>
                        Nominal: {item.nominalPowerText}
                      </p>
                    </td>

                    <td className="p-4 font-sans">
                      {item.isPaused ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800 text-[11px] font-bold font-mono">
                          <PauseCircle className="w-3 h-3" />
                          Paused
                        </span>
                      ) : item.throttled ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800 text-[11px] font-bold font-mono">
                          <TrendingDown className="w-3 h-3" />
                          Throttled
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 text-[11px] font-bold font-mono">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {item.statusText}
                        </span>
                      )}
                    </td>

                    {isAdmin && (
                      <td className="p-4 pr-5 text-right">
                        <button
                          type="button"
                          disabled={busyQueueId === item.id}
                          onClick={(e) => handleQueueAction(e, item)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                            item.throttled
                              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-300 dark:border-rose-800'
                          }`}
                        >
                          {busyQueueId === item.id ? 'Syncing...' : item.throttled ? 'Restore' : 'Throttle'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Rationale Inspector */}
      <div className="border-t border-[#D8C7AF] dark:border-[#1E3352] bg-[#E8DCC8]/30 dark:bg-[#0B1422]/60 p-5">
        {selectedVehicle ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-mono uppercase text-[#172A46] dark:text-[#FFF8EA] font-bold flex items-center gap-2">
                <Info className="w-4 h-4 text-[#172A46] dark:text-cyan-400" />
                Decision Rationale: {selectedVehicle.id} · {selectedVehicle.vehicleName} ({selectedVehicle.priority})
              </span>
              <span className="text-[10px] font-mono text-[#556880] dark:text-[#8CA2BF] uppercase">
                {selectedVehicle.isPaused
                  ? 'PAUSED AT 0 kW'
                  : selectedVehicle.throttled
                    ? `THROTTLED TO ${selectedVehicle.currentPowerText}`
                    : 'NOMINAL ALLOCATION'}
              </span>
            </div>
            <p className="text-xs text-[#172A46] dark:text-[#E8DCC8] leading-relaxed font-sans font-medium pl-6">
              {selectedVehicle.priorityReason}
            </p>
          </div>
        ) : (
          <div className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-[#556880] dark:text-[#8CA2BF]" />
            Select any vehicle row in the queue above to inspect its scheduling &amp; feeder-bounded allocation rationale.
          </div>
        )}
      </div>

    </div>
  );
}
