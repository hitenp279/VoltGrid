import React from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  AlertTriangle
} from 'lucide-react';
import GridHealthOverview from './GridHealthOverview';
import PerSubstationFeedersGrid from './PerSubstationFeedersGrid';
import ChargingInfrastructure from './ChargingInfrastructure';
import CompactInfrastructureOverview from './CompactInfrastructureOverview';
import CompactGridAndTransformer from './CompactGridAndTransformer';
import CompactAILoadManagement from './CompactAILoadManagement';
import CompactEVDispatchQueue from './CompactEVDispatchQueue';
import CompactAlertsPreview from './CompactAlertsPreview';
import GridChartsEnhanced from './GridChartsEnhanced';
import TransformerStatusCard from './TransformerStatusCard';
import AIControlPanel from './AIControlPanel';
import EVChargingQueueTable from './EVChargingQueueTable';
import AlertsLogPanel from './AlertsLogPanel';
import MLForecastPanel from './MLForecastPanel';
import {
  resolveElectricalConfig,
  getFeederLoadState,
  getThresholdBadgeClasses
} from '../../utils/gridHelpers';

export default function AdminDashboard() {
  const {
    auth,
    setUserNavTab,
    adminNavTab,
    telemetry,
    isCritical,
    loadHistory,
    voltageHistory,
    theme
  } = useGridApp();

  const role = auth.role || 'guest';
  const isAdmin = auth.isAuthenticated && role === 'admin';
  const electricalCfg = resolveElectricalConfig(telemetry);
  const feederLimitA = electricalCfg.feederLimitA;
  const feeder = getFeederLoadState(telemetry.current, feederLimitA, electricalCfg);
  const heroScheme = !telemetry.backendConnected
    ? 'neutral'
    : feeder.isOverload || isCritical
      ? 'rose'
      : feeder.colorScheme;

  if (!isAdmin) {
    return (
      <div className="max-w-md mx-auto my-16 p-7 bg-[#FFF8EA] dark:bg-[#121F33] border border-rose-300 dark:border-rose-800/80 rounded-2xl text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 mx-auto rounded-full bg-rose-100 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 flex items-center justify-center text-rose-600 dark:text-rose-400">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-bold text-[#172A46] dark:text-[#FFF8EA]">Restricted SCADA Access</h2>
          <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-1.5 leading-relaxed">
            Grid administration controls and transformer telemetry require authenticated administrative credentials.
          </p>
        </div>
        <button
          onClick={() => setUserNavTab(auth.isAuthenticated ? 'overview' : 'stations')}
          className="px-4 py-2.5 rounded-lg bg-[#172A46] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] hover:bg-[#233A5E] dark:hover:bg-[#E8DCC8] text-xs font-semibold transition-colors cursor-pointer shadow-xs"
        >
          {auth.isAuthenticated ? 'Return to EV Dashboard' : 'Return to Public Stations'}
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 sm:space-y-8">
      
      {/* 1. HERO / SYSTEM INTRODUCTION (Unboxed commanding editorial surface) */}
      <div className="pt-2 pb-6 border-b border-[#D8C7AF]/80 dark:border-[#1E3352]">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 font-mono text-[11px] sm:text-xs uppercase tracking-widest text-[#556880] dark:text-[#8CA2BF] font-semibold">
              <span className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${
                  !telemetry.backendConnected ? 'bg-amber-500 animate-pulse' : isCritical ? 'bg-rose-500 animate-pulse' : 'bg-emerald-500'
                }`} />
                <span>VOLTGRID SCADA</span>
              </span>
              <span className="text-[#D8C7AF] dark:text-[#1E3352]">·</span>
              <span className="text-[#172A46] dark:text-[#E8DCC8] font-bold">
                {telemetry.substationId || 'ALL SUBSTATIONS'}
              </span>
            </div>
            <h1 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              Smart Grid SCADA Control Room
            </h1>
          </div>

          {/* Hero Right: System State & Live Electrical Values */}
          <div className="flex flex-wrap lg:flex-col items-start lg:items-end gap-2.5 font-mono">
            <div className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-2 border shadow-xs ${getThresholdBadgeClasses(heroScheme)}`}>
              <span className={`w-2 h-2 rounded-full ${
                heroScheme === 'rose' ? 'bg-rose-500 animate-pulse' : heroScheme === 'amber' ? 'bg-amber-500' : 'bg-emerald-500'
              }`} />
              <span>
                {!telemetry.backendConnected
                  ? 'BACKEND TELEMETRY OFFLINE'
                  : feeder.isOverload
                    ? `OVERLOAD: ${feeder.currentA} A (> ${feederLimitA} A LIMIT)`
                    : isCritical
                      ? 'GRID STRESS / PROTECTION ACTIVE'
                      : feeder.status === 'WARNING' || feeder.status === 'CRITICAL'
                        ? `FEEDER ${feeder.statusLabel}: ${feeder.utilizationPct}% OF ${feederLimitA} A`
                        : 'GRID NOMINAL: 230V LN / 50Hz'}
              </span>
            </div>
            <div className="text-xs sm:text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] flex items-center gap-2 pt-0.5">
              <span className="tabular-nums">{telemetry.voltage !== null && telemetry.voltage !== undefined ? `${telemetry.voltage} V` : 'Unavailable'}</span>
              <span className="text-[#556880] dark:text-[#8CA2BF]">·</span>
              <span className="tabular-nums">{feeder.isValid ? `${feeder.currentA} A` : 'Unavailable'}</span>
              <span className="text-[#556880] dark:text-[#8CA2BF]">·</span>
              <span className="tabular-nums">{typeof telemetry.frequency === 'number' ? `${telemetry.frequency} Hz` : '— Hz'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Critical Overload / Stress Protection Banner */}
      {telemetry.backendConnected && (isCritical || feeder.isOverload) && (
        <div
          data-testid="admin-overload-banner"
          className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-950 dark:text-white font-sans flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm transition-colors"
        >
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-900/50 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 shrink-0 mt-0.5">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-wide text-rose-900 dark:text-rose-100 uppercase font-mono">
                {feeder.isOverload
                  ? `Feeder Overload Alert (${telemetry.substationId || 'Primary'}): ${feeder.currentA} A Exceeds ${feederLimitA} A Limit`
                  : `Backend Grid Protection Active (${telemetry.substationId || 'Substation'}): ${telemetry.action}`}
              </p>
              <p className="text-xs text-rose-800 dark:text-rose-200 mt-1 leading-relaxed max-w-3xl font-medium">
                {feeder.isValid
                  ? `Simulated substation load is ${feeder.currentA} A (${feeder.utilizationPct}% of ${feederLimitA} A limit). Backend Grid Load Management Engine manages priority allocations across ${(telemetry.throttledSessions || []).length} curtailed/paused session(s).`
                  : 'Simulated grid protection action active across backend substations.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 font-mono shrink-0">
            <span className="bg-[#FFF9EE] dark:bg-[#0B1422] px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-bold shadow-xs">
              {`CMD: ${telemetry.action}`}
            </span>
          </div>
        </div>
      )}

      {/* View Switching based on adminNavTab */}
      {adminNavTab === 'overview' && (
        <div className="space-y-6 pt-1">
          {/* 1. MAJOR CARD 1: PRIMARY GRID STATUS (Large Horizontal Instrument Panel) */}
          <GridHealthOverview />

          {/* 1B. PER-SUBSTATION SIMULATED FEEDER TELEMETRY */}
          <PerSubstationFeedersGrid />

          {/* 2. OPERATIONAL WORKSPACE: Major Cards 2 & 3 (Infrastructure & Feeder/Transformer) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left Column (7 cols): Charging Infrastructure */}
            <div className="lg:col-span-7 flex flex-col">
              <CompactInfrastructureOverview />
            </div>

            {/* Right Column (5 cols): Grid Feeder & Transformer TF-05 */}
            <div className="lg:col-span-5 flex flex-col">
              <CompactGridAndTransformer />
            </div>
          </div>

          {/* 3. SECONDARY WORKSPACE: Major Cards 4 & 5 (EV Priority Dispatch & AI Load Management) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left Column (5 cols): EV Priority Dispatch */}
            <div className="lg:col-span-5 flex flex-col">
              <CompactEVDispatchQueue />
            </div>

            {/* Right Column (7 cols): AI Dynamic Load Management */}
            <div className="lg:col-span-7 flex flex-col">
              <CompactAILoadManagement />
            </div>
          </div>

          {/* 4. STAGE 4 ADVISORY ML FEEDER FORECAST */}
          <MLForecastPanel />

          {/* 5. MAJOR CARD 6: RECENT OPERATIONAL ALERTS / EVENT STREAM */}
          <CompactAlertsPreview />
        </div>
      )}

      {adminNavTab === 'telemetry' && (
        <div className="space-y-6">
          <GridHealthOverview />
          <PerSubstationFeedersGrid />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <GridChartsEnhanced
              data={loadHistory}
              title="Transformer Current Load Stream"
              description={`Live SCADA 3-second polling against ${feederLimitA}A simulation envelope`}
              unit="A"
              sourceLabel={telemetry.backendConnected ? 'Backend Telemetry Simulator' : 'Local Fallback Simulator'}
              strokeColor={isCritical || feeder.isOverload ? "#e11d48" : (theme === 'dark' ? '#38bdf8' : '#172A46')}
              fillGradientId="loadGrad2"
              warningThreshold={electricalCfg.warningCurrentA}
              criticalThreshold={electricalCfg.criticalCurrentA}
              minDomain={0}
              maxDomain={Math.ceil(feederLimitA * 1.125)}
            />

            <GridChartsEnhanced
              data={voltageHistory}
              title="Feeder Voltage Stability Stream"
              description="Voltage sag & swell monitoring (Target: 230V RMS nominal)"
              unit="V"
              sourceLabel={telemetry.backendConnected ? 'Backend Telemetry Simulator' : 'Local Fallback Simulator'}
              strokeColor="#d97706"
              fillGradientId="voltGrad2"
              warningThreshold={220}
              criticalThreshold={215}
              minDomain={200}
              maxDomain={250}
            />
          </div>
          <TransformerStatusCard />
          <MLForecastPanel />
        </div>
      )}

      {adminNavTab === 'ev-queue' && (
        <div className="space-y-6">
          <EVChargingQueueTable />
        </div>
      )}

      {adminNavTab === 'ai-management' && (
        <div className="space-y-6">
          <AIControlPanel />
          <EVChargingQueueTable />
        </div>
      )}

      {adminNavTab === 'infrastructure' && (
        <div className="space-y-6">
          <ChargingInfrastructure />
        </div>
      )}

      {adminNavTab === 'alerts' && (
        <div className="space-y-6">
          <AlertsLogPanel />
        </div>
      )}

    </div>
  );
}
