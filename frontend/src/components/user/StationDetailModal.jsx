import React, { useState, useMemo, useEffect } from 'react';
import { useGridApp } from '../../context/GridAppContext';
import {
  X,
  ArrowRight,
  Search,
  Car,
  AlertTriangle,
  CheckCircle2,
  Zap,
  SlidersHorizontal,
  ShieldCheck,
  Info
} from 'lucide-react';
import {
  formatVehicleDisplayName,
  findDefaultCatalogVehicle,
  filterVehicleCatalog,
  getCatalogVehicleById
} from '../../data/vehicleCatalog';
import {
  indexSubstationFeeders,
  resolveElectricalConfig,
  parseConnectorKw,
  buildCustomVehicleSpec,
  checkVehiclePortCompatibility,
  validateChargingConfig,
  calculateChargingEstimate
} from '../../utils/gridHelpers';

const MAKE_CODE_MAP = {
  'Tata Motors': 'TA',
  Mahindra: 'MH',
  'MG Motor': 'MG',
  Hyundai: 'HY',
  BYD: 'BY',
  Tesla: 'TS'
};

function getMakeBadgeCode(manufacturer) {
  if (!manufacturer) return 'EV';
  return MAKE_CODE_MAP[manufacturer] || manufacturer.slice(0, 2).toUpperCase();
}

export default function StationDetailModal({ stationId, onClose, onOpenAuth }) {
  const {
    stations,
    telemetry,
    startChargingSession,
    auth
  } = useGridApp();

  const station = stations.find(s => s.id === stationId);
  const [selectedSlotId, setSelectedSlotId] = useState(null);
  const [priorityTier, setPriorityTier] = useState('NORMAL');
  const [departureTime, setDepartureTime] = useState('08:00 AM');
  const [currentSoc, setCurrentSoc] = useState('35');
  const [targetSoc, setTargetSoc] = useState('80');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [submitRejectionFeeder, setSubmitRejectionFeeder] = useState(null);

  const initialDefaultVehicle = useMemo(
    () => findDefaultCatalogVehicle(auth.user?.vehicle),
    [auth.user?.vehicle]
  );

  const [selectedVehicleId, setSelectedVehicleId] = useState(
    () => initialDefaultVehicle?.id || null
  );
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [isCatalogOpen, setIsCatalogOpen] = useState(() => !initialDefaultVehicle);

  // Custom vehicle inputs (used only when selectedVehicleId === 'custom')
  const [customName, setCustomName] = useState('');
  const [customBatteryKwh, setCustomBatteryKwh] = useState('50');
  const [customConnector, setCustomConnector] = useState('CCS2');
  const [customMaxPowerKw, setCustomMaxPowerKw] = useState('');

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const filteredVehicles = useMemo(
    () => filterVehicleCatalog(vehicleSearch),
    [vehicleSearch]
  );

  const activeVehicleSpec = useMemo(() => {
    if (selectedVehicleId === 'custom') {
      return buildCustomVehicleSpec({
        name: customName,
        batteryCapacityKwh: customBatteryKwh,
        connectorType: customConnector,
        maxPowerKw: customMaxPowerKw
      });
    }
    return getCatalogVehicleById(selectedVehicleId);
  }, [selectedVehicleId, customName, customBatteryKwh, customConnector, customMaxPowerKw]);

  if (!station) return null;

  const { substationMap } = indexSubstationFeeders(telemetry);
  const electricalCfg = resolveElectricalConfig(telemetry);
  const substationFeeder = substationMap.get(station.substationId)
    || substationMap.get(`station:${station.id}`)
    || null;
  const activeLimitA = substationFeeder?.feederLimitA ?? electricalCfg.feederLimitA;

  const selectedSlot = station.slots?.find(s => s.id === selectedSlotId) || null;
  const selectedSlotRatedKw = parseConnectorKw(selectedSlot?.connector)
    ?? (typeof station.maxPowerKw === 'number' ? station.maxPowerKw : null);
  const tariffDisplay = typeof station.pricingPerKwh === 'number' && Number.isFinite(station.pricingPerKwh)
    ? `₹ ${station.pricingPerKwh.toFixed(2)}/kWh`
    : 'Tariff unavailable';

  const compatibility = checkVehiclePortCompatibility({
    vehicle: activeVehicleSpec,
    slot: selectedSlot,
    stationMaxPowerKw: station.maxPowerKw,
    substationFeeder,
    priority: priorityTier
  });

  const validation = validateChargingConfig({
    vehicle: activeVehicleSpec,
    slot: selectedSlot,
    currentSoc,
    targetSoc,
    departureTime
  });

  const estimatePowerKw =
    typeof compatibility.expectedFeederPowerKw === 'number' && Number.isFinite(compatibility.expectedFeederPowerKw)
      ? compatibility.expectedFeederPowerKw
      : compatibility.effectivePowerKw;

  const estimate = calculateChargingEstimate({
    batteryCapacityKwh: activeVehicleSpec?.batteryCapacityKwh,
    currentSoc,
    targetSoc,
    effectivePowerKw: estimatePowerKw,
    pricingPerKwh: station.pricingPerKwh
  });

  const canStartSession = Boolean(
    selectedSlot &&
    validation.isValid &&
    compatibility.compatible
  );

  const handleSelectCatalogVehicle = (vehicleId) => {
    setSelectedVehicleId(vehicleId);
    setVehicleSearch('');
    setIsCatalogOpen(false);
    setSubmitError(null);
    setSubmitRejectionFeeder(null);
  };

  const handleSelectCustomVehicle = () => {
    setSelectedVehicleId('custom');
    setVehicleSearch('');
    setIsCatalogOpen(false);
    setSubmitError(null);
    setSubmitRejectionFeeder(null);
  };

  const handleClearVehicle = () => {
    setSelectedVehicleId(null);
    setVehicleSearch('');
    setIsCatalogOpen(true);
    setSubmitError(null);
    setSubmitRejectionFeeder(null);
  };

  const handleStart = async (e) => {
    e.preventDefault();
    if (!auth.isAuthenticated) {
      if (onClose) onClose();
      if (onOpenAuth) onOpenAuth();
      return;
    }
    if (!canStartSession || isSubmitting) return;

    setSubmitError(null);
    setSubmitRejectionFeeder(null);
    setIsSubmitting(true);

    try {
      const resolvedVehicleName = formatVehicleDisplayName(activeVehicleSpec) || 'Custom EV';
      const result = await startChargingSession(
        station.id,
        selectedSlotId,
        resolvedVehicleName,
        priorityTier,
        departureTime.trim(),
        {
          vehicle: activeVehicleSpec,
          currentSoc: Number(currentSoc),
          targetSoc: Number(targetSoc),
          compatibility,
          estimate
        }
      );

      if (result?.ok) {
        onClose();
      } else {
        setSubmitError(result?.error || `Unable to admit charging session under current ${activeLimitA} A feeder limits.`);
        setSubmitRejectionFeeder(result?.feeder || null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const compatibilityBannerStyle = compatibility.status === 'COMPATIBLE'
    ? 'border-emerald-300 bg-emerald-50/90 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
    : compatibility.status === 'INCOMPATIBLE_CONNECTOR' || compatibility.status === 'BAY_UNAVAILABLE'
      ? 'border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200'
      : 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#172A46]/60 dark:bg-black/80 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${station.name} charging configuration`}
        className="relative w-full max-w-2xl max-h-[92vh] flex flex-col bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-3xl shadow-2xl overflow-hidden transition-colors"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">{station.name}</h3>
              {station.isDemoLocation && (
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-[#E8DCC8]/80 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#556880] dark:text-[#8CA2BF]">
                  Demo Location
                </span>
              )}
            </div>
            <p className="text-xs text-[#556880] dark:text-[#8CA2BF] mt-0.5 font-medium">{station.location}, {station.city}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-[#556880] dark:text-[#8CA2BF] mt-2.5">
              <span className="text-emerald-700 dark:text-emerald-400 font-bold tabular-nums">{station.availableSlots} of {station.totalSlots} bays free</span>
              <span>•</span>
              <span className="font-semibold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                {typeof station.maxPowerKw === 'number' ? `Max ${station.maxPowerKw} kW DC` : 'Max speed unavailable'}
              </span>
              <span>•</span>
              <span className="font-semibold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">{tariffDisplay}</span>
              {substationFeeder && (
                <>
                  <span>•</span>
                  <span className="text-[#172A46] dark:text-cyan-300 font-semibold tabular-nums">
                    {substationFeeder.substationId}: {substationFeeder.headroomA} A headroom
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-2 rounded-xl text-[#556880] hover:text-[#172A46] dark:text-[#8CA2BF] dark:hover:text-[#FFF8EA] hover:bg-[#E8DCC8]/60 dark:hover:bg-[#162740] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
          {/* Charger Bay Selection Grid */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#172A46] dark:text-[#FFF8EA] font-mono">
                Select Charging Bay
              </h4>
              <div className="flex items-center gap-3 text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> Available
                </span>
                <span className="flex items-center gap-1.5 text-[#556880] dark:text-[#8CA2BF]">
                  <span className="w-2 h-2 rounded-full bg-[#556880]" /> Occupied
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
              {station.slots.map(slot => {
                const isAvailable = slot.status === 'AVAILABLE';
                const isSelected = selectedSlotId === slot.id;
                return (
                  <button
                    key={slot.id}
                    type="button"
                    disabled={!isAvailable}
                    onClick={() => {
                      setSelectedSlotId(slot.id);
                      setSubmitError(null);
                      setSubmitRejectionFeeder(null);
                    }}
                    className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between min-h-[84px] cursor-pointer shadow-xs ${
                      isSelected
                        ? 'border-[#172A46] bg-[#172A46]/10 text-[#172A46] dark:border-[#FFF8EA] dark:bg-[#FFF8EA]/10 dark:text-[#FFF8EA] ring-2 ring-[#172A46] dark:ring-[#FFF8EA]'
                        : isAvailable
                          ? 'border-[#D8C7AF] bg-[#E8DCC8]/40 hover:border-[#172A46]/60 dark:border-[#1E3352] dark:bg-[#0B1422] text-[#172A46] dark:text-[#FFF8EA]'
                          : 'border-[#D8C7AF]/50 bg-[#E8DCC8]/20 dark:border-[#1E3352]/40 dark:bg-[#0B1422]/40 text-[#556880] dark:text-[#8CA2BF] cursor-not-allowed opacity-50'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="font-mono text-xs font-bold tracking-tight">{slot.id}</span>
                      <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${
                        isSelected
                          ? 'bg-[#172A46] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46]'
                          : isAvailable
                            ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                            : 'text-[#556880]'
                      }`}>
                        {isSelected ? 'Selected' : slot.status === 'AVAILABLE' ? 'Free' : 'Busy'}
                      </span>
                    </div>

                    <div className="mt-2.5 text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] truncate">
                      {slot.connector}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Session Configuration form */}
          {selectedSlotId && (
            !auth.isAuthenticated ? (
              <div className="pt-4 border-t border-[#D8C7AF] dark:border-[#1E3352] p-5 rounded-2xl bg-[#E8DCC8]/40 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-center space-y-3">
                <p className="text-sm text-[#172A46] dark:text-[#FFF8EA] font-bold">
                  Authentication Required to Start Charging
                </p>
                <p className="text-xs text-[#556880] dark:text-[#8CA2BF] max-w-md mx-auto leading-relaxed font-medium">
                  You are viewing live bay availability as a guest. To reserve <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold">{selectedSlotId}</span> and dispatch power to your EV, please sign in or register.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (onClose) onClose();
                      if (onOpenAuth) onOpenAuth();
                    }}
                    className="py-2.5 px-5 rounded-xl bg-[#172A46] hover:bg-[#233A5E] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] dark:hover:bg-[#E8DCC8] font-bold text-xs transition-all cursor-pointer inline-flex items-center gap-2 shadow-xs"
                  >
                    <span>Sign In to Charge at {selectedSlotId}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <form id="charging-config-form" onSubmit={handleStart} className="pt-4 border-t border-[#D8C7AF] dark:border-[#1E3352] space-y-4">
                {/* Selected Bay Strip */}
                <div className="px-3.5 py-2 rounded-xl bg-[#E8DCC8]/40 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <span className="text-[#172A46] dark:text-[#FFF8EA] font-bold">
                    {selectedSlotId} · {selectedSlot?.connector || 'Connector unavailable'}
                  </span>
                  <span className="text-[#556880] dark:text-[#8CA2BF] tabular-nums">
                    Bay Max: {selectedSlotRatedKw !== null ? `${selectedSlotRatedKw} kW` : 'Unavailable'} · {tariffDisplay}
                  </span>
                </div>

                {/* Searchable Vehicle Catalogue Selector */}
                <div className="space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="ev-catalog-search" className="text-[#556880] dark:text-[#8CA2BF] font-bold flex items-center gap-1.5">
                      <Car className="w-3.5 h-3.5" />
                      <span>Electric Vehicle Selection</span>
                    </label>
                    <div className="flex items-center gap-2">
                      {activeVehicleSpec && (
                        <button
                          type="button"
                          onClick={() => setIsCatalogOpen(prev => !prev)}
                          className="text-[11px] font-mono font-bold text-[#172A46] dark:text-[#FFF8EA] underline decoration-[#D8C7AF] dark:decoration-[#263E63] underline-offset-2 cursor-pointer"
                        >
                          {isCatalogOpen ? 'Hide catalogue' : 'Change vehicle'}
                        </button>
                      )}
                      {selectedVehicleId && (
                        <button
                          type="button"
                          onClick={handleClearVehicle}
                          className="text-[11px] font-mono font-semibold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Search Input */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#556880] dark:text-[#8CA2BF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="ev-catalog-search"
                      type="text"
                      value={vehicleSearch}
                      onFocus={() => setIsCatalogOpen(true)}
                      onChange={(e) => {
                        setVehicleSearch(e.target.value);
                        setIsCatalogOpen(true);
                      }}
                      placeholder="Search EV make or model (e.g. Nexon, BE 6)"
                      className="w-full pl-8 pr-3 py-2 bg-[#FFF8EA] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] placeholder-[#556880]/70 dark:placeholder-[#8CA2BF]/60 font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                    />
                  </div>

                  {/* Catalogue List (Shown when open or no vehicle selected) */}
                  {(isCatalogOpen || !selectedVehicleId) && (
                    <div
                      data-testid="ev-catalog-list"
                      className="max-h-48 overflow-y-auto rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#0B1422] divide-y divide-[#D8C7AF]/50 dark:divide-[#1E3352]/70"
                    >
                      {filteredVehicles.length === 0 ? (
                        <div className="p-3 text-center text-[#556880] dark:text-[#8CA2BF] text-[11px] font-medium">
                          No catalogue EV matches &ldquo;{vehicleSearch}&rdquo;. Choose Custom Vehicle below.
                        </div>
                      ) : (
                        filteredVehicles.map(v => {
                          const isCurrent = selectedVehicleId === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => handleSelectCatalogVehicle(v.id)}
                              className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                isCurrent
                                  ? 'bg-[#172A46]/10 dark:bg-[#FFF8EA]/10'
                                  : 'hover:bg-[#E8DCC8]/50 dark:hover:bg-[#162740]'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-lg bg-[#172A46] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                                  {getMakeBadgeCode(v.manufacturer)}
                                </span>
                                <div className="min-w-0">
                                  <p className="font-bold text-[#172A46] dark:text-[#FFF8EA] truncate">
                                    {v.manufacturer} {v.model} <span className="font-normal text-[#556880] dark:text-[#8CA2BF]">· {v.variant}</span>
                                  </p>
                                  <p className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] mt-0.5 truncate">
                                    {(v.supportedConnectors || []).join(' / ')} · Max {v.maxAcPowerKw} kW AC / {v.maxDcPowerKw} kW DC
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono text-xs font-bold text-[#172A46] dark:text-[#FFF8EA] bg-[#E8DCC8]/70 dark:bg-[#162740] px-2 py-0.5 rounded-lg shrink-0 tabular-nums">
                                {v.batteryCapacityKwh} kWh
                              </span>
                            </button>
                          );
                        })
                      )}

                      <button
                        type="button"
                        onClick={handleSelectCustomVehicle}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer bg-[#E8DCC8]/30 dark:bg-[#121F33]/80 hover:bg-[#E8DCC8]/70 dark:hover:bg-[#162740] ${
                          selectedVehicleId === 'custom' ? 'ring-1 ring-inset ring-[#172A46] dark:ring-[#FFF8EA]' : ''
                        }`}
                      >
                        <div>
                          <p className="font-bold text-[#172A46] dark:text-[#FFF8EA]">+ Custom Vehicle</p>
                          <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF]">
                            Enter custom EV specs manually (tagged as User-provided / Unverified)
                          </p>
                        </div>
                        <span className="font-mono text-[10px] font-bold uppercase px-2 py-0.5 rounded border border-[#D8C7AF] dark:border-[#263E63] text-[#556880] dark:text-[#8CA2BF] shrink-0">
                          Manual
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Selected Catalogue Vehicle Spec Card */}
                  {activeVehicleSpec && selectedVehicleId !== 'custom' && (
                    <div
                      data-testid="selected-vehicle-summary"
                      className="p-3.5 rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#E8DCC8]/35 dark:bg-[#0B1422] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-[#172A46] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                            {getMakeBadgeCode(activeVehicleSpec.manufacturer)}
                          </span>
                          <p className="font-bold text-sm text-[#172A46] dark:text-[#FFF8EA]">
                            {activeVehicleSpec.manufacturer} {activeVehicleSpec.model}
                            <span className="ml-1.5 text-xs font-mono font-medium text-[#556880] dark:text-[#8CA2BF]">
                              ({activeVehicleSpec.variant})
                            </span>
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                          <ShieldCheck className="w-3 h-3" />
                          {activeVehicleSpec.verificationStatus}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono pt-1">
                        <div>
                          <span className="text-[#556880] dark:text-[#8CA2BF] block text-[10px]">BATTERY</span>
                          <span className="font-bold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">{activeVehicleSpec.batteryCapacityKwh} kWh</span>
                        </div>
                        <div>
                          <span className="text-[#556880] dark:text-[#8CA2BF] block text-[10px]">CONNECTORS</span>
                          <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">{activeVehicleSpec.supportedConnectors.join(', ')}</span>
                        </div>
                        <div>
                          <span className="text-[#556880] dark:text-[#8CA2BF] block text-[10px]">MAX AC</span>
                          <span className="font-bold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                            {activeVehicleSpec.maxAcPowerKw !== null ? `${activeVehicleSpec.maxAcPowerKw} kW` : 'Unavailable'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#556880] dark:text-[#8CA2BF] block text-[10px]">MAX DC</span>
                          <span className="font-bold text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                            {activeVehicleSpec.maxDcPowerKw !== null ? `${activeVehicleSpec.maxDcPowerKw} kW` : 'Unavailable'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Custom Vehicle Form */}
                  {selectedVehicleId === 'custom' && (
                    <div
                      data-testid="custom-vehicle-form"
                      className="p-3.5 rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#E8DCC8]/35 dark:bg-[#0B1422] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#172A46] dark:text-[#FFF8EA] flex items-center gap-1.5">
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          Custom Vehicle Specifications
                        </span>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                          User-provided (Unverified)
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="custom-ev-name" className="block text-[11px] font-bold text-[#556880] dark:text-[#8CA2BF] mb-1">
                            Vehicle Name *
                          </label>
                          <input
                            id="custom-ev-name"
                            type="text"
                            value={customName}
                            onChange={(e) => setCustomName(e.target.value)}
                            placeholder="e.g. Nissan Leaf 40 kWh"
                            className="w-full px-3 py-1.5 bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                          />
                          {validation.errors.customName && (
                            <p className="text-[11px] text-rose-700 dark:text-rose-400 mt-1 font-medium">{validation.errors.customName}</p>
                          )}
                        </div>

                        <div>
                          <label htmlFor="custom-ev-battery" className="block text-[11px] font-bold text-[#556880] dark:text-[#8CA2BF] mb-1">
                            Battery Capacity (kWh) *
                          </label>
                          <input
                            id="custom-ev-battery"
                            type="number"
                            min="1"
                            step="0.1"
                            value={customBatteryKwh}
                            onChange={(e) => setCustomBatteryKwh(e.target.value)}
                            className="w-full px-3 py-1.5 bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-mono font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                          />
                          {validation.errors.batteryCapacity && (
                            <p className="text-[11px] text-rose-700 dark:text-rose-400 mt-1 font-medium">{validation.errors.batteryCapacity}</p>
                          )}
                        </div>

                        <div>
                          <label htmlFor="custom-ev-connector" className="block text-[11px] font-bold text-[#556880] dark:text-[#8CA2BF] mb-1">
                            Connector Type *
                          </label>
                          <select
                            id="custom-ev-connector"
                            value={customConnector}
                            onChange={(e) => setCustomConnector(e.target.value)}
                            className="w-full px-3 py-1.5 bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-mono font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                          >
                            <option value="CCS2">CCS2</option>
                            <option value="Type 2">Type 2</option>
                            <option value="CHAdeMO">CHAdeMO</option>
                          </select>
                        </div>

                        <div>
                          <label htmlFor="custom-ev-maxkw" className="block text-[11px] font-bold text-[#556880] dark:text-[#8CA2BF] mb-1">
                            Max Charging Power (kW, optional)
                          </label>
                          <input
                            id="custom-ev-maxkw"
                            type="number"
                            min="1"
                            step="0.1"
                            value={customMaxPowerKw}
                            onChange={(e) => setCustomMaxPowerKw(e.target.value)}
                            placeholder="Optional (defaults to bay max)"
                            className="w-full px-3 py-1.5 bg-[#FFF8EA] dark:bg-[#121F33] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-mono font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Port Compatibility & Effective Power Status */}
                <div
                  data-testid="compatibility-banner"
                  className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${compatibilityBannerStyle}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold">
                      {compatibility.compatible ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{compatibility.label}</span>
                    </div>
                    {compatibility.compatible && compatibility.effectivePowerKw !== null && (
                      <div className="flex flex-wrap items-center gap-1.5 font-mono font-bold tabular-nums">
                        {compatibility.isFeederLimited && compatibility.expectedFeederPowerKw !== null ? (
                          <>
                            <span
                              data-testid="compatibility-feeder-expected-rate"
                              className="px-2 py-0.5 rounded-lg bg-sky-100/80 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 border border-sky-300 dark:border-sky-800"
                            >
                              Expected: ~{compatibility.expectedFeederPowerKw} kW
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-white/60 dark:bg-black/30 text-[#556880] dark:text-[#8CA2BF]">
                              Hardware: {compatibility.effectivePowerKw} kW
                            </span>
                          </>
                        ) : (
                          <span className="px-2 py-0.5 rounded-lg bg-white/60 dark:bg-black/30">
                            Expected: ~{compatibility.expectedFeederPowerKw ?? compatibility.effectivePowerKw} kW
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed font-medium opacity-90">
                    {compatibility.compatible ? compatibility.limitingExplanation : compatibility.reason}
                  </p>
                </div>

                {/* SoC & Departure Configuration */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label htmlFor="current-soc-input" className="block text-[#556880] dark:text-[#8CA2BF] mb-1.5 font-bold">
                      Current SoC (%)
                    </label>
                    <input
                      id="current-soc-input"
                      type="number"
                      min="0"
                      max="100"
                      value={currentSoc}
                      onChange={(e) => setCurrentSoc(e.target.value)}
                      className="w-full px-3 py-2 bg-[#FFF8EA] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-mono font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                    />
                    {validation.errors.currentSoc && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-400 mt-1 font-medium">{validation.errors.currentSoc}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="target-soc-input" className="block text-[#556880] dark:text-[#8CA2BF] mb-1.5 font-bold">
                      Target SoC (%)
                    </label>
                    <input
                      id="target-soc-input"
                      type="number"
                      min="1"
                      max="100"
                      value={targetSoc}
                      onChange={(e) => setTargetSoc(e.target.value)}
                      className="w-full px-3 py-2 bg-[#FFF8EA] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-mono font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                    />
                    {validation.errors.targetSoc && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-400 mt-1 font-medium">{validation.errors.targetSoc}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="departure-time-input" className="block text-[#556880] dark:text-[#8CA2BF] mb-1.5 font-bold">
                      Departure Target
                    </label>
                    <input
                      id="departure-time-input"
                      type="text"
                      value={departureTime}
                      onChange={(e) => setDepartureTime(e.target.value)}
                      placeholder="e.g. 08:00 AM"
                      className="w-full px-3 py-2 bg-[#FFF8EA] dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] rounded-xl text-[#172A46] dark:text-[#FFF8EA] font-mono font-medium focus:outline-none focus:border-[#172A46] dark:focus:border-[#FFF8EA]"
                    />
                    {validation.errors.departureTime && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-400 mt-1 font-medium">{validation.errors.departureTime}</p>
                    )}
                  </div>
                </div>

                {/* Priority Selection Options */}
                <div className="space-y-2 text-xs">
                  <label className="block text-[#556880] dark:text-[#8CA2BF] font-bold">Charging Priority Profile</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setPriorityTier('NORMAL')}
                      className={`p-3 rounded-2xl border text-left cursor-pointer transition-all ${
                        priorityTier === 'NORMAL'
                          ? 'border-[#172A46] bg-[#172A46]/10 text-[#172A46] dark:border-[#FFF8EA] dark:bg-[#FFF8EA]/10 dark:text-[#FFF8EA] ring-1 ring-[#172A46] dark:ring-[#FFF8EA]'
                          : 'border-[#D8C7AF] bg-[#E8DCC8]/40 text-[#556880] dark:border-[#1E3352] dark:bg-[#0B1422] dark:text-[#8CA2BF]'
                      }`}
                    >
                      <p className="font-bold text-xs text-[#172A46] dark:text-[#FFF8EA]">Standard Priority</p>
                      <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-0.5 leading-relaxed font-medium">
                        Full effective rate up to vehicle &amp; bay limits
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPriorityTier('FLEXIBLE');
                        setSubmitError(null);
                        setSubmitRejectionFeeder(null);
                      }}
                      className={`p-3 rounded-2xl border text-left cursor-pointer transition-all ${
                        priorityTier === 'FLEXIBLE'
                          ? 'border-[#172A46] bg-[#172A46]/10 text-[#172A46] dark:border-[#FFF8EA] dark:bg-[#FFF8EA]/10 dark:text-[#FFF8EA] ring-1 ring-[#172A46] dark:ring-[#FFF8EA]'
                          : 'border-[#D8C7AF] bg-[#E8DCC8]/40 text-[#556880] dark:border-[#1E3352] dark:bg-[#0B1422] dark:text-[#8CA2BF]'
                      }`}
                    >
                      <p className="font-bold text-xs text-[#172A46] dark:text-[#FFF8EA]">Flexible (Grid-Aware)</p>
                      <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-0.5 leading-relaxed font-medium">
                        Curtails or pauses first if {activeLimitA} A feeder headroom is needed
                      </p>
                    </button>
                  </div>
                </div>

                {/* Compact Charging Estimates Box */}
                <div
                  data-testid="charging-estimates-card"
                  className="p-3.5 rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#E8DCC8]/35 dark:bg-[#0B1422] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider font-bold text-[#172A46] dark:text-[#FFF8EA] flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5" />
                      Charging Estimates
                    </span>
                    <span className="text-[10px] font-mono font-semibold text-[#556880] dark:text-[#8CA2BF] uppercase">
                      {compatibility.expectedFeederPowerKw !== null
                        ? `~${compatibility.expectedFeederPowerKw} kW Est. (Not Guaranteed)`
                        : 'Estimates Only'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                    <div>
                      <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block">EST. ENERGY</span>
                      <span className="font-bold text-sm text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                        {estimate.energyRequiredKwh !== null ? `${estimate.energyRequiredKwh} kWh` : 'Unavailable'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block">EST. DURATION</span>
                      <span className="font-bold text-sm text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                        {compatibility.compatible ? estimate.estimatedDurationText : 'Unavailable'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#556880] dark:text-[#8CA2BF] block">EST. COST</span>
                      <span className="font-bold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {estimate.costText}
                      </span>
                    </div>
                  </div>

                  <p className="text-[10px] text-[#556880] dark:text-[#8CA2BF] flex items-start gap-1.5 leading-relaxed">
                    <Info className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      Estimates are computed from current substation feeder headroom (~{compatibility.expectedFeederPowerKw ?? compatibility.effectivePowerKw ?? '—'} kW) and are not guaranteed delivered power; real-time output depends on priority allocation, concurrent EVs, SoC taper, and grid stress.
                    </span>
                  </p>
                </div>

              </form>
            )
          )}
        </div>

        {/* Sticky Primary Action Bar + Backend Admission Rejection Banner (409 Conflict etc.) */}
        {selectedSlotId && auth.isAuthenticated && (
          <div className="px-5 py-3.5 sm:px-6 border-t border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] space-y-2.5 shrink-0">
            {submitError && (
              <div
                role="alert"
                data-testid="session-admission-error"
                className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <p className="font-bold text-rose-900 dark:text-rose-100">
                    Session Admission Declined
                  </p>
                  <p className="leading-snug">{submitError}</p>
                  {submitRejectionFeeder && (
                    <p className="text-[11px] font-mono text-rose-800 dark:text-rose-300 tabular-nums">
                      Substation {submitRejectionFeeder.substationId}: {submitRejectionFeeder.feederCurrentA} A / {submitRejectionFeeder.feederLimitA} A · Available headroom: {submitRejectionFeeder.headroomKw} kW ({submitRejectionFeeder.headroomA} A)
                    </p>
                  )}
                </div>
              </div>
            )}

            <button
              type="submit"
              form="charging-config-form"
              disabled={!canStartSession || isSubmitting}
              className={`w-full py-3 px-4 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-xs ${
                canStartSession && !isSubmitting
                  ? 'bg-[#172A46] hover:bg-[#233A5E] text-[#FFF8EA] dark:bg-[#FFF8EA] dark:text-[#172A46] dark:hover:bg-[#E8DCC8] cursor-pointer'
                  : 'bg-[#D8C7AF]/60 text-[#556880] dark:bg-[#1E3352]/60 dark:text-[#8CA2BF] cursor-not-allowed'
              }`}
            >
              <span>
                {isSubmitting
                  ? 'Requesting Grid Allocation...'
                  : !compatibility.compatible
                    ? compatibility.label
                    : !validation.isValid
                      ? 'Complete Valid Configuration to Start'
                      : 'Confirm & Start Active Charging Session'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
