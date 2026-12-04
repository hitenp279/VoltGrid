import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import { Layers, ArrowRight } from 'lucide-react';
import {
  indexSubstationFeeders,
  getStationLoadKw,
  getStationStatus,
  summarizeInfrastructure
} from '../../utils/gridHelpers';
import ScadaSummaryStrip from './ScadaSummaryStrip';

export default function CompactInfrastructureOverview() {
  const { stations, telemetry, isCritical, setAdminNavTab, activeSession } = useGridApp();

  const { substationMap, allocationMap } = indexSubstationFeeders(telemetry);
  const summary = summarizeInfrastructure(stations, isCritical, activeSession, telemetry);
  const { totalStations, totalPorts, managedDeliveredKw } = summary;

  return (
    <div className="bg-[#FFF9EE] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl shadow-xs p-6 space-y-4 font-sans transition-colors h-full flex flex-col justify-between">
      
      {/* Header & Quick Action */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              Charging Infrastructure Overview
            </h3>
            <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono">
              {totalStations} Substation Hubs · {totalPorts} Fleet Charging Bays
            </p>
          </div>
        </div>

        <button
          onClick={() => setAdminNavTab('infrastructure')}
          className="text-xs font-mono font-bold text-[#172A46] hover:text-[#233A5E] dark:text-[#E8DCC8] dark:hover:text-[#FFF8EA] flex items-center gap-1 transition-colors group cursor-pointer"
        >
          <span>View Infrastructure</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>

      {/* Restrained SCADA Summary Strip */}
      <ScadaSummaryStrip
        summary={summary}
        rightContent={
          <div className="text-[11px] font-mono">
            <span className="text-[#556880] dark:text-[#8CA2BF]">Managed: </span>
            <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold tabular-nums">
              {typeof managedDeliveredKw === 'number' ? `${managedDeliveredKw.toFixed(1)} kW` : 'Unavailable'}
            </span>
          </div>
        }
      />

      {/* Clean Operational Hub Fleet Table (High-density asset register) */}
      <div className="overflow-x-auto flex-1 flex flex-col justify-center">
        <table className="w-full text-left text-xs font-mono">
          <thead className="text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] tracking-wider border-b border-[#D8C7AF]/60 dark:border-[#1E3352]/60">
            <tr>
              <th className="py-2 px-2 font-bold">Station</th>
              <th className="py-2 px-2 font-bold">Status</th>
              <th className="py-2 px-2 font-bold">Ports</th>
              <th className="py-2 px-2 font-bold">Load</th>
              <th className="py-2 px-2 font-bold">Utilization</th>
              <th className="py-2 px-2 text-right font-bold">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#D8C7AF]/40 dark:divide-[#1E3352]/40">
            {stations.map(station => {
              const subSummary = substationMap.get(station.substationId) || substationMap.get(`station:${station.id}`) || null;
              const loadKw = subSummary
                ? subSummary.aggregateDeliveredKw
                : getStationLoadKw(station, isCritical, activeSession, allocationMap);
              const occupied = station.slots?.filter(s => s.status === 'OCCUPIED' || s.status === 'CHARGING').length ?? station.occupiedSlots ?? 0;
              const stationStatus = getStationStatus(station, isCritical, subSummary, allocationMap);
              const totalSlotCount = station.totalSlots || station.slots?.length || 1;
              const utilPct = subSummary
                ? Math.round(subSummary.utilizationPct)
                : Math.round((occupied / totalSlotCount) * 100);

              return (
                <tr
                  key={station.id}
                  onClick={() => setAdminNavTab('infrastructure')}
                  className="hover:bg-[#F1E9DA]/40 dark:hover:bg-[#162740]/50 transition-colors cursor-pointer group"
                >
                  <td className="py-2.5 px-2 font-bold text-[#172A46] dark:text-[#FFF8EA]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#172A46] dark:bg-cyan-400 shrink-0" />
                      <div className="min-w-0">
                        <span className="group-hover:text-[#233A5E] dark:group-hover:text-[#E8DCC8] transition-colors truncate block max-w-[155px]">
                          {station.name}
                        </span>
                        <span className="text-[10px] font-normal text-[#556880] dark:text-[#8CA2BF] truncate block max-w-[155px]">
                          {station.area || station.city}
                        </span>
                      </div>
                    </div>
                  </td>

                  <td className="py-2.5 px-2">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-1 ${stationStatus.classes}`}>
                      <span className={`w-1 h-1 rounded-full ${
                        stationStatus.label === 'THROTTLED'
                          ? 'bg-rose-500 animate-pulse'
                          : stationStatus.label === 'HIGH LOAD'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                      }`} />
                      {stationStatus.label}
                    </span>
                  </td>

                  <td className="py-2.5 px-2 text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                    <span>{occupied}/{station.totalSlots} bays</span>
                  </td>

                  <td className="py-2.5 px-2 font-bold text-[#172A46] dark:text-[#E8DCC8] tabular-nums">
                    {loadKw.toFixed(0)} kW
                  </td>

                  <td className="py-2.5 px-2">
                    <div className="flex items-center gap-2">
                      <div className="w-14 h-1.5 bg-[#D8C7AF]/60 dark:bg-[#162740] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${utilPct >= 75 ? 'bg-amber-500' : 'bg-emerald-600 dark:bg-emerald-400'}`}
                          style={{ width: `${utilPct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] tabular-nums">{utilPct}%</span>
                    </div>
                  </td>

                  <td className="py-2.5 px-2 text-right">
                    <span className="text-[#172A46] dark:text-[#E8DCC8] group-hover:translate-x-0.5 inline-flex items-center gap-1 transition-all text-[11px] font-bold">
                      Inspect Hub <ArrowRight className="w-3 h-3" />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

    </div>
  );
}
