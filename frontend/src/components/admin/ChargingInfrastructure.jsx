import React, { useState, useEffect } from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  Layers,
  ChevronDown,
  ChevronUp,
  MapPin,
  Zap,
  Clock,
  CheckCircle2,
  TrendingDown,
  PauseCircle,
  Wrench,
  RefreshCw,
  X
} from 'lucide-react';
import {
  resolveElectricalConfig,
  indexSubstationFeeders,
  getStationLoadKw,
  getStationStatus,
  summarizeInfrastructure,
  getPortDisplayState
} from '../../utils/gridHelpers';
import ScadaSummaryStrip from './ScadaSummaryStrip';

export default function ChargingInfrastructure({ defaultExpandedStationId = null }) {
  const {
    stations,
    telemetry,
    isCritical,
    activeSession,
    refreshStations,
    stationsRefreshing,
    stationsLastUpdated,
    stationsSyncStatus
  } = useGridApp();
  const [expandedStationId, setExpandedStationId] = useState(defaultExpandedStationId);

  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        refreshStations();
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [refreshStations]);

  const { substationMap, allocationMap } = indexSubstationFeeders(telemetry);
  const electricalCfg = resolveElectricalConfig(telemetry);
  const limitA = electricalCfg.feederLimitA;
  const summary = summarizeInfrastructure(stations, isCritical, activeSession, telemetry);
  const { managedDeliveredKw, dynamicManagedPorts, demoSeededPorts } = summary;

  const toggleStation = (stationId) => {
    setExpandedStationId(prev => (prev === stationId ? null : stationId));
  };

  const getPortStatusIcon = (statusKey) => {
    switch (statusKey) {
      case 'PAUSED':
        return <PauseCircle className="w-3 h-3 shrink-0" />;
      case 'THROTTLED':
        return <TrendingDown className="w-3 h-3 shrink-0" />;
      case 'OCCUPIED':
        return <Zap className="w-3 h-3 shrink-0" />;
      case 'MAINTENANCE':
      case 'OFFLINE':
        return <Wrench className="w-3 h-3 shrink-0" />;
      case 'AVAILABLE':
      default:
        return <CheckCircle2 className="w-3 h-3 shrink-0" />;
    }
  };

  return (
    <div className="bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-2xl overflow-hidden shadow-xs space-y-0 transition-colors">

      {/* Header & Summary Strip */}
      <div className="p-5 border-b border-[#D8C7AF] dark:border-[#1E3352] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#172A46] dark:bg-[#FFF8EA] flex items-center justify-center text-[#FFF8EA] dark:text-[#172A46] shadow-xs">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight flex items-center gap-2">
                Charging Infrastructure Overview
              </h3>
              <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-0.5 font-medium">
                {telemetry?.demoMode
                  ? `${dynamicManagedPorts} simulated feeder session(s) active (SIMULATED DEMO: ${telemetry.demoScenario || 'NORMAL'})`
                  : `${dynamicManagedPorts} dynamic feeder session(s) · ${demoSeededPorts} demo occupancy bay(s) (excluded from ${limitA} A budget)`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto text-xs font-mono">
            <div className="text-[#556880] dark:text-[#8CA2BF] flex items-center gap-2">
              <span>Managed Delivered:</span>
              <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold text-sm px-2.5 py-0.5 rounded-md bg-[#E8DCC8]/70 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] tabular-nums">
                {typeof managedDeliveredKw === 'number' ? `${managedDeliveredKw.toFixed(1)} kW` : 'Unavailable'}
              </span>
            </div>

            <button
              type="button"
              onClick={refreshStations}
              disabled={stationsRefreshing}
              title="Refresh station and port telemetry from API"
              className="px-2.5 py-1.5 rounded-lg bg-[#E8DCC8]/70 hover:bg-[#DFCFAF] dark:bg-[#0B1422] dark:hover:bg-[#1A2D48] text-[#172A46] dark:text-[#E8DCC8] border border-[#D8C7AF] dark:border-[#1E3352] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 shadow-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${stationsRefreshing ? 'animate-spin' : ''}`} />
              <span>{stationsRefreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        <ScadaSummaryStrip
          summary={summary}
          className="px-4 bg-[#E8DCC8]/60 dark:border-[#1E3352] border-[#D8C7AF]"
          rightContent={
            <span className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-mono">
              {stationsSyncStatus === 'offline'
                ? 'API Offline (Snapshot)'
                : stationsLastUpdated
                  ? `Synced ${stationsLastUpdated}`
                  : `Per-Substation ${limitA} A Control`}
            </span>
          }
        />
      </div>

      {/* Stations Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="bg-[#E8DCC8]/70 dark:bg-[#0B1422]/90 text-[#556880] dark:text-[#8CA2BF] uppercase text-[10px] font-mono tracking-wider border-b border-[#D8C7AF] dark:border-[#1E3352]">
            <tr>
              <th className="p-4 pl-5">Station Hub &amp; Substation</th>
              <th className="p-4">Feeder Status</th>
              <th className="p-4">Bay Occupancy</th>
              <th className="p-4">Feeder / Bay Power</th>
              <th className="p-4 pr-5 text-right">Port Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#D8C7AF]/60 dark:divide-[#1E3352]/60 font-sans">
            {stations.map(station => {
              const isExpanded = expandedStationId === station.id;
              const subSummary = substationMap.get(station.substationId) || substationMap.get(`station:${station.id}`) || null;
              const status = getStationStatus(station, isCritical, subSummary, allocationMap);
              const occupiedCount = station.slots?.filter(s => s.status === 'OCCUPIED' || s.status === 'CHARGING').length ?? station.occupiedSlots ?? 0;
              const freeCount = station.slots?.filter(s => s.status === 'AVAILABLE').length ?? station.availableSlots ?? 0;
              const totalSlots = station.totalSlots || station.slots?.length || 1;
              const loadKw = getStationLoadKw(station, isCritical, activeSession, allocationMap);

              return (
                <React.Fragment key={station.id}>
                  <tr
                    onClick={() => toggleStation(station.id)}
                    className={`hover:bg-[#E8DCC8]/35 dark:hover:bg-[#162740]/60 transition-colors cursor-pointer ${
                      isExpanded ? 'bg-[#E8DCC8]/30 dark:bg-[#162740]/40' : ''
                    }`}
                  >
                    <td className="p-4 pl-5">
                      <div className="flex items-start gap-3">
                        <div className="p-1.5 rounded-lg bg-[#E8DCC8]/80 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-cyan-400 mt-0.5 shrink-0">
                          <Zap className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <p className="font-bold text-[#172A46] dark:text-[#FFF8EA] text-xs sm:text-sm tracking-tight flex flex-wrap items-center gap-1.5">
                            <span>{station.name}</span>
                            {station.substationId && (
                              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#E8DCC8] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#172A46] dark:text-[#E8DCC8]">
                                {station.substationId}
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-0.5 flex items-center gap-1 font-sans font-medium">
                            <MapPin className="w-3 h-3 text-[#556880] dark:text-[#8CA2BF] shrink-0" />
                            <span>{station.location}, {station.city}</span>
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="p-4">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-mono font-bold border ${status.classes}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${
                          status.label === 'THROTTLED' || status.label === 'OVERLOAD' || status.label === 'CRITICAL'
                            ? 'bg-rose-500'
                            : status.label === 'HIGH LOAD' || status.label === 'WARNING' || status.label === 'PAUSED LOAD'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`} />
                        {status.label}
                      </span>
                      {subSummary && (
                        <p className="text-[10px] font-mono text-[#556880] dark:text-[#8CA2BF] mt-1 tabular-nums">
                          {subSummary.feederCurrentA} A / {subSummary.feederLimitA} A ({subSummary.utilizationPct}%)
                        </p>
                      )}
                    </td>

                    <td className="p-4 font-mono text-xs">
                      <div className="space-y-1">
                        <div className="flex items-baseline gap-2">
                          <span className="font-bold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                            {occupiedCount} / {station.totalSlots ?? '—'}
                          </span>
                          <span className="text-[11px] text-[#556880] dark:text-[#8CA2BF] tabular-nums">
                            ({freeCount} free)
                          </span>
                        </div>
                        <div className="w-24 h-1.5 bg-[#D8C7AF]/60 dark:bg-[#0B1422] rounded-full overflow-hidden border border-[#D8C7AF] dark:border-[#1E3352]">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              occupiedCount / totalSlots >= 0.75 ? 'bg-amber-500' : 'bg-[#172A46] dark:bg-cyan-400'
                            }`}
                            style={{ width: `${Math.min(100, (occupiedCount / totalSlots) * 100)}%` }}
                          />
                        </div>
                      </div>
                    </td>

                    <td className="p-4 font-mono text-xs">
                      <p className="font-bold text-sm tabular-nums text-[#172A46] dark:text-[#FFF8EA]">
                        {subSummary
                          ? `${subSummary.aggregateDeliveredKw.toFixed(1)} kW managed`
                          : `${loadKw.toFixed(1)} kW`}
                      </p>
                      <p className="text-[10px] text-[#556880] dark:text-[#8CA2BF] tabular-nums">
                        {subSummary
                          ? `Headroom: ${subSummary.headroomA} A · Demo bays: ${loadKw.toFixed(1)} kW tot.`
                          : `Bay Max: ${typeof station.maxPowerKw === 'number' ? `${station.maxPowerKw} kW` : 'Unavailable'}`}
                      </p>
                    </td>

                    <td className="p-4 pr-5 text-right">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleStation(station.id);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold font-mono inline-flex items-center gap-1.5 transition-all cursor-pointer border shadow-xs ${
                          isExpanded
                            ? 'bg-[#172A46] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] border-[#172A46]'
                            : 'bg-[#E8DCC8]/70 hover:bg-[#DFCFAF] dark:bg-[#0B1422] dark:hover:bg-[#1A2D48] text-[#172A46] dark:text-[#E8DCC8] border-[#D8C7AF] dark:border-[#1E3352]'
                        }`}
                      >
                        <span>{isExpanded ? 'Hide Ports' : 'Inspect Ports'}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </td>
                  </tr>

                  {isExpanded && (
                    <tr className="bg-[#E8DCC8]/25 dark:bg-[#0B1422]/70">
                      <td colSpan={5} className="p-4 sm:p-5 border-y border-[#D8C7AF] dark:border-[#1E3352]">
                        <div className="space-y-4">

                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#D8C7AF]/70 dark:border-[#1E3352]">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-mono font-bold uppercase text-[#172A46] dark:text-[#FFF8EA] tracking-wider">
                                  {station.name} — Port Level Feeder Telemetry
                                </span>
                                <span className={`text-[10px] font-mono px-2 py-0.2 rounded font-bold border ${status.classes}`}>
                                  ● {status.label}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-0.5 font-mono">
                                Substation: <span className="text-[#172A46] dark:text-[#E8DCC8] font-bold">{station.substationId || '—'}</span>
                                {subSummary ? ` (${subSummary.feederCurrentA} A / ${subSummary.feederLimitA} A · Headroom ${subSummary.headroomA} A)` : ''}
                                {' '}• Tariff: <span className="text-[#172A46] dark:text-[#E8DCC8] font-bold tabular-nums">{typeof station.pricingPerKwh === 'number' ? `₹ ${station.pricingPerKwh.toFixed(2)}/kWh` : 'Unavailable'}</span>
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => setExpandedStationId(null)}
                              className="text-[11px] text-[#556880] dark:text-[#8CA2BF] hover:text-[#172A46] dark:hover:text-[#FFF8EA] flex items-center gap-1 self-end sm:self-auto cursor-pointer font-medium"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Collapse</span>
                            </button>
                          </div>

                          {(!station.slots || station.slots.length === 0) ? (
                            <div className="p-4 rounded-xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] text-xs font-mono text-[#556880] dark:text-[#8CA2BF]">
                              Port telemetry unavailable for this station.
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              {station.slots.map(slot => {
                                const dynamicAlloc = allocationMap.get(`${station.id}:${slot.id}`) || null;
                                const portInfo = getPortDisplayState(
                                  station,
                                  slot,
                                  isCritical,
                                  activeSession,
                                  dynamicAlloc,
                                  telemetry.backendConnected
                                );

                                return (
                                  <div
                                    key={slot.id}
                                    data-testid={`infra-port-${station.id}-${slot.id}`}
                                    className={`p-3.5 rounded-xl border text-xs transition-all flex flex-col justify-between space-y-2.5 ${
                                      portInfo.statusKey === 'PAUSED'
                                        ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800 shadow-xs'
                                        : portInfo.statusKey === 'THROTTLED'
                                          ? 'bg-rose-50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800 shadow-xs'
                                          : portInfo.statusKey === 'OCCUPIED'
                                            ? 'bg-[#FFF8EA] dark:bg-[#121F33] border-[#172A46]/30 dark:border-[#2A466E]'
                                            : portInfo.statusKey === 'MAINTENANCE' || portInfo.statusKey === 'OFFLINE'
                                              ? 'bg-[#E8DCC8]/40 dark:bg-[#0B1422]/60 border-dashed border-[#D8C7AF] dark:border-[#263E63] opacity-75'
                                              : 'bg-[#FFF8EA] dark:bg-[#0E192B] border-[#D8C7AF] dark:border-[#1E3352]'
                                    }`}
                                  >
                                    {/* Header */}
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono text-xs font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
                                        {slot.id}
                                      </span>
                                      <span className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded font-bold border ${portInfo.badgeClasses}`}>
                                        {getPortStatusIcon(portInfo.statusKey)}
                                        {portInfo.statusText}
                                      </span>
                                    </div>

                                    {/* Power & Distinction: Dynamic Managed vs DEMO_SEEDED */}
                                    <div className="space-y-1">
                                      <div className="flex items-baseline justify-between text-xs font-mono">
                                        <span className="text-[#556880] dark:text-[#8CA2BF] text-[10px] uppercase font-bold">
                                          {portInfo.isDynamicManaged ? 'Delivered Power' : 'Bay Output'}
                                        </span>
                                        <span className={`font-bold tabular-nums ${
                                          portInfo.isPaused
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : portInfo.isThrottled
                                              ? 'text-rose-700 dark:text-rose-300'
                                              : 'text-[#172A46] dark:text-[#FFF8EA]'
                                        }`}>
                                          {portInfo.deliveredPowerText}
                                        </span>
                                      </div>

                                      <div className="flex items-baseline justify-between text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] gap-2">
                                        <span className="truncate" title={portInfo.connectorLabel}>{portInfo.connectorLabel}</span>
                                        <span className="shrink-0 tabular-nums">Rated: {portInfo.ratedPowerText}</span>
                                      </div>

                                      {portInfo.isDynamicManaged && (
                                        <div className="pt-1 text-[10px] font-mono text-[#556880] dark:text-[#8CA2BF] space-y-0.5 tabular-nums">
                                          <div className="flex justify-between">
                                            <span>Requested / EV Max:</span>
                                            <span className="text-[#172A46] dark:text-[#FFF8EA] font-semibold">
                                              {portInfo.requestedPowerText || '—'} / {portInfo.vehicleMaxPowerText || '—'}
                                            </span>
                                          </div>
                                          <div className="flex justify-between">
                                            <span>Grid Allocated:</span>
                                            <span className="text-[#172A46] dark:text-cyan-300 font-bold">
                                              {portInfo.gridAllocatedText || '—'}
                                            </span>
                                          </div>
                                          {portInfo.energyDeliveredText && (
                                            <div className="flex justify-between">
                                              <span>Energy Delivered:</span>
                                              <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                                                {portInfo.energyDeliveredText}
                                              </span>
                                            </div>
                                          )}
                                        </div>
                                      )}

                                      {portInfo.isDemoSeeded && (
                                        <span className="inline-block text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#E8DCC8] dark:bg-[#162740] text-[#556880] dark:text-[#8CA2BF] font-semibold">
                                          Demo Occupancy · Excl. from {limitA} A budget
                                        </span>
                                      )}
                                    </div>

                                    {portInfo.statusKey === 'OCCUPIED' || portInfo.statusKey === 'THROTTLED' || portInfo.statusKey === 'PAUSED' ? (
                                      <div className="pt-2 border-t border-[#D8C7AF]/60 dark:border-[#1E3352] space-y-1.5 font-sans">
                                        <div className="flex justify-between items-baseline text-[11px] gap-2">
                                          <span className="font-semibold truncate max-w-[130px] text-[#172A46] dark:text-[#FFF8EA]" title={portInfo.vehicleText}>
                                            {portInfo.vehicleText}
                                          </span>
                                          {portInfo.batteryPct !== null && (
                                            <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold tabular-nums shrink-0">
                                              {portInfo.batteryPct}% SoC
                                            </span>
                                          )}
                                        </div>

                                        {portInfo.pauseReason && (
                                          <p className="text-[10px] font-mono text-amber-800 dark:text-amber-300 leading-snug bg-amber-100/60 dark:bg-amber-950/40 p-1.5 rounded">
                                            {portInfo.pauseReason}
                                          </p>
                                        )}

                                        <div className="flex items-center justify-between text-[10px] font-mono text-[#556880] dark:text-[#8CA2BF] pt-0.5">
                                          {portInfo.priority ? (
                                            <span className={`px-1.5 py-0.2 rounded font-bold border ${
                                              portInfo.priority === 'URGENT'
                                                ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                                                : portInfo.priority === 'FLEXIBLE'
                                                  ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                                                  : 'bg-[#E8DCC8] text-[#172A46] border-[#D8C7AF] dark:bg-[#162740] dark:text-[#E8DCC8]'
                                            }`}>
                                              {portInfo.priority}
                                            </span>
                                          ) : (
                                            <span>Priority: —</span>
                                          )}
                                          <span className="flex items-center gap-1 tabular-nums">
                                            <Clock className="w-3 h-3 text-[#556880] dark:text-[#8CA2BF]" />
                                            {portInfo.departure || '—'}
                                          </span>
                                        </div>
                                      </div>
                                    ) : portInfo.statusKey === 'MAINTENANCE' || portInfo.statusKey === 'OFFLINE' ? (
                                      <div className="pt-2 border-t border-[#D8C7AF]/60 dark:border-[#1E3352] text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] flex items-center justify-between">
                                        <span>{portInfo.statusKey === 'OFFLINE' ? 'Node offline' : 'Out of service'}</span>
                                        <Wrench className="w-3.5 h-3.5 text-[#556880] dark:text-[#8CA2BF]" />
                                      </div>
                                    ) : (
                                      <div className="pt-2 border-t border-[#D8C7AF]/60 dark:border-[#1E3352] text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] flex items-center justify-between">
                                        <span>Ready for EV dispatch</span>
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footer */}
      <div className="p-3.5 bg-[#E8DCC8]/60 dark:bg-[#0B1422]/90 border-t border-[#D8C7AF] dark:border-[#1E3352] flex items-center justify-between text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">
        <span>Displaying {stations.length} Demo Charging Hubs ({dynamicManagedPorts} dynamic / {demoSeededPorts} demo occupancy)</span>
        <span>Per-Substation {limitA} A Control</span>
      </div>
    </div>
  );
}
