import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import api from '../../services/api';
import { useGridApp } from '../../context/GridAppContext';
import { getThresholdBadgeClasses, resolveElectricalConfig } from '../../utils/gridHelpers';

function formatClock(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function MLForecastPanel() {
  const { auth, telemetry, isStressSimulated, theme } = useGridApp();
  const isAdmin = Boolean(auth.isAuthenticated && auth.role === 'admin');
  const isDark = theme === 'dark';

  const [forecast, setForecast] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);

  const fetchForecast = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await api.getMlForecast();
      setForecast(data);
      setErrorInfo(null);
    } catch (err) {
      const payload = err?.response?.data;
      const rawMsg = payload?.error || err?.message || '';
      let friendlyMsg = rawMsg;
      if (!err?.response) {
        friendlyMsg =
          'Cannot reach backend /api/ml/forecast endpoint. Verify Express backend (port 8000) and Python ML service (port 8001) are running. Deterministic 400 A feeder protection remains active.';
      } else if (rawMsg.trim().toLowerCase() === 'fetch failed') {
        friendlyMsg =
          'Backend could not connect to the Python ML inference service (127.0.0.1:8001). Start ml/service.py on port 8001. Deterministic 400 A feeder protection remains active.';
      } else if (!friendlyMsg) {
        friendlyMsg =
          'ML forecasting service is unavailable. Deterministic feeder protection remains active.';
      }
      setForecast(null);
      setErrorInfo(friendlyMsg);
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) {
      setForecast(null);
      setErrorInfo(null);
      return;
    }
    fetchForecast();
    const timer = setInterval(fetchForecast, 15000);
    return () => clearInterval(timer);
  }, [isAdmin, isStressSimulated, fetchForecast]);

  if (!isAdmin) return null;

  const electricalCfg = resolveElectricalConfig(telemetry);
  const feederLimitA = forecast?.currentMeasurement?.feederLimitA || electricalCfg.feederLimitA;
  const warnA = electricalCfg.warningCurrentA;
  const critA = electricalCfg.criticalCurrentA;

  const isAvailable = Boolean(forecast?.available && Array.isArray(forecast?.forecasts) && forecast.forecasts.length > 0);
  const current = forecast?.currentMeasurement || null;
  const f5 = forecast?.forecasts?.find((f) => f.horizonMinutes === 5) || null;
  const f15 = forecast?.forecasts?.find((f) => f.horizonMinutes === 15) || null;
  const historyPts = Array.isArray(forecast?.historicalSeries) ? forecast.historicalSeries : [];

  // Build SVG combined historical + forecast trajectory
  const width = 620;
  const height = 185;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const usableW = width - padL - padR;
  const usableH = height - padT - padB;
  const maxVal = Math.max(440, Math.ceil(feederLimitA * 1.1));
  const yFor = (val) => padT + usableH - (Math.min(maxVal, Math.max(0, val)) / maxVal) * usableH;

  const histTail = historyPts.slice(-15);
  const forecastCount = isAvailable ? 2 : 0;
  const totalSlots = Math.max(2, histTail.length + forecastCount);
  const xForIdx = (idx) => padL + (idx / Math.max(1, totalSlots - 1)) * usableW;

  const histCoords = histTail.map((pt, i) => ({
    x: xForIdx(i),
    y: yFor(pt.feederCurrentA),
    val: pt.feederCurrentA
  }));

  const nowCoord = histCoords[histCoords.length - 1] || {
    x: xForIdx(0),
    y: yFor(current?.feederCurrentA ?? 0),
    val: current?.feederCurrentA ?? 0
  };

  const predCoords = isAvailable
    ? [
        nowCoord,
        ...(f5 ? [{ x: xForIdx(histTail.length), y: yFor(f5.predictedCurrentA), lowY: yFor(f5.lowerA), highY: yFor(f5.upperA), val: f5.predictedCurrentA }] : []),
        ...(f15 ? [{ x: xForIdx(histTail.length + 1), y: yFor(f15.predictedCurrentA), lowY: yFor(f15.lowerA), highY: yFor(f15.upperA), val: f15.predictedCurrentA }] : [])
      ]
    : [];

  const bandPolygonPoints =
    predCoords.length > 1
      ? [
          `${nowCoord.x.toFixed(1)},${nowCoord.y.toFixed(1)}`,
          ...predCoords.slice(1).map((p) => `${p.x.toFixed(1)},${p.highY.toFixed(1)}`),
          ...predCoords
            .slice(1)
            .reverse()
            .map((p) => `${p.x.toFixed(1)},${p.lowY.toFixed(1)}`),
          `${nowCoord.x.toFixed(1)},${nowCoord.y.toFixed(1)}`
        ].join(' ')
      : '';

  return (
    <section
      data-testid="ml-forecast-panel"
      className="rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] p-5 sm:p-6 shadow-xs transition-colors space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-[#D8C7AF]/80 dark:border-[#1E3352]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#172A46] dark:text-sky-400" />
            <h3 className="text-sm font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight">
              ML Feeder Demand Forecast (5m &amp; 15m Horizons)
            </h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded border bg-[#E8DCC8]/70 dark:bg-[#0B1422] border-[#D8C7AF] dark:border-[#263E63] text-[#172A46] dark:text-[#E8DCC8] font-semibold">
              ADVISORY ONLY
            </span>
            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded border font-bold ${
                isAvailable
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                  : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
              }`}
            >
              {isAvailable ? 'MODEL READY' : 'UNAVAILABLE'}
            </span>
          </div>
          <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] font-medium">
            {forecast?.controlNote ||
              'Simulated telemetry forecast; deterministic 400A Grid Load Management Engine remains authoritative.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">
          <span>Version: {forecast?.modelVersion || 'voltgrid-feeder-400a-v1.0.0'}</span>
          <span>•</span>
          <span>Generated: {formatClock(forecast?.generatedAt)}</span>
          <button
            type="button"
            onClick={fetchForecast}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#D8C7AF] dark:border-[#263E63] bg-[#FFF9EE] dark:bg-[#0B1422] text-[#172A46] dark:text-[#FFF8EA] hover:bg-[#E8DCC8]/70 dark:hover:bg-[#1E3352] transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Unavailable State */}
      {!isAvailable && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-bold">ML Forecast Unavailable — Deterministic Protection Active</p>
            <p className="leading-relaxed opacity-90">
              {errorInfo ||
                'Forecast microservice is offline or model artifacts are missing. No synthetic fallback predictions are fabricated; EV charging dispatch and 400 A feeder protection continue unaffected.'}
            </p>
          </div>
        </div>
      )}

      {/* Available KPIs + Chart + Recommendations */}
      {isAvailable && (
        <>
          {/* Three Forecast KPI Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-[#D8C7AF]/80 dark:border-[#1E3352] bg-[#FFF9EE] dark:bg-[#0B1422]/80 space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#556880] dark:text-[#8CA2BF] font-bold">
                Current Simulated Telemetry
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-[#172A46] dark:text-[#FFF8EA] tabular-nums">
                  {current?.feederCurrentA ?? '—'} A
                </span>
                <span className="text-xs font-mono text-[#556880] dark:text-[#8CA2BF]">
                  ({current?.utilizationPct ?? 0}% of {feederLimitA} A)
                </span>
              </div>
              <span className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] block">
                {current?.voltageV ?? '—'} V LN • {current?.temperatureC ?? '—'}°C Winding
              </span>
            </div>

            {[f5, f15].filter(Boolean).map((item) => (
              <div
                key={item.horizonMinutes}
                className="p-4 rounded-xl border border-[#D8C7AF]/80 dark:border-[#1E3352] bg-[#FFF9EE] dark:bg-[#0B1422]/80 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#556880] dark:text-[#8CA2BF] font-bold">
                    {item.horizonMinutes}-Minute Forecast ({formatClock(item.targetTimestamp)})
                  </span>
                  <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded border font-bold ${getThresholdBadgeClasses(item.thresholdState)}`}>
                    {item.thresholdState}
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold font-mono text-sky-700 dark:text-sky-300 tabular-nums">
                    {item.predictedCurrentA} A
                  </span>
                  <span className="text-xs font-mono text-[#556880] dark:text-[#8CA2BF]">
                    ({item.predictedUtilizationPct}%)
                  </span>
                </div>
                <span className="text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF] block">
                  80% PI: [{item.lowerA}–{item.upperA} A] • {item.modelName}
                </span>
              </div>
            ))}
          </div>

          {/* Separated Historical vs Forecast Chart */}
          <div className="rounded-xl border border-[#D8C7AF]/80 dark:border-[#1E3352] bg-[#FFF9EE] dark:bg-[#0B1422]/60 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#556880] dark:text-[#8CA2BF]">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-[#172A46] dark:bg-[#E8DCC8]" />
                  <span>Historical Simulated Observations</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-0.5 border-t-2 border-dashed border-sky-600 dark:border-sky-400" />
                  <span>ML Predicted Demand (+5m, +15m)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-2.5 rounded-xs bg-sky-500/20 border border-sky-500/40" />
                  <span>80% Validation Residual Interval</span>
                </span>
              </div>
              <span>Warn: {warnA} A • Crit: {critA} A • Limit: {feederLimitA} A</span>
            </div>

            <div className="w-full h-44">
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full h-full overflow-visible"
                role="img"
                aria-label="Actual historical vs ML predicted feeder demand chart"
              >
                {/* Y-axis ticks */}
                {[maxVal, Math.round(maxVal / 2), 0].map((tickVal) => {
                  const ty = yFor(tickVal);
                  return (
                    <g key={tickVal}>
                      <line
                        x1={padL}
                        y1={ty}
                        x2={width - padR}
                        y2={ty}
                        stroke={isDark ? '#1E3352' : '#D8C7AF'}
                        strokeDasharray="2 2"
                        strokeWidth="1"
                      />
                      <text
                        x={padL - 6}
                        y={ty + 3}
                        fill={isDark ? '#8CA2BF' : '#556880'}
                        fontSize="9"
                        fontFamily="monospace"
                        textAnchor="end"
                      >
                        {tickVal}
                      </text>
                    </g>
                  );
                })}

                {/* Warning and Critical threshold lines */}
                <line x1={padL} y1={yFor(warnA)} x2={width - padR} y2={yFor(warnA)} stroke="#d97706" strokeDasharray="3 3" strokeWidth="1" strokeOpacity="0.85" />
                <line x1={padL} y1={yFor(critA)} x2={width - padR} y2={yFor(critA)} stroke="#e11d48" strokeDasharray="3 3" strokeWidth="1" strokeOpacity="0.9" />

                {/* Now boundary separating historical vs predicted */}
                <line
                  x1={nowCoord.x}
                  y1={padT}
                  x2={nowCoord.x}
                  y2={height - padB}
                  stroke={isDark ? '#64748b' : '#94a3b8'}
                  strokeDasharray="4 3"
                  strokeWidth="1"
                />
                <text
                  x={nowCoord.x}
                  y={height - 8}
                  fill={isDark ? '#94a3b8' : '#475569'}
                  fontSize="8.5"
                  fontFamily="monospace"
                  textAnchor="middle"
                >
                  Now
                </text>

                {/* Forecast uncertainty band */}
                {bandPolygonPoints && (
                  <polygon points={bandPolygonPoints} fill="#0284c7" fillOpacity={isDark ? '0.18' : '0.14'} />
                )}

                {/* Historical solid line */}
                {histCoords.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={isDark ? '#E8DCC8' : '#172A46'}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    points={histCoords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                  />
                )}

                {/* Predicted dashed trajectory */}
                {predCoords.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={isDark ? '#38bdf8' : '#0284c7'}
                    strokeWidth="2.2"
                    strokeDasharray="5 4"
                    strokeLinejoin="round"
                    points={predCoords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                  />
                )}

                {/* Predicted point markers + X labels */}
                {predCoords.slice(1).map((pt, i) => {
                  const hLabel = i === 0 ? '+5m' : '+15m';
                  return (
                    <g key={hLabel}>
                      <circle cx={pt.x} cy={pt.y} r="3.5" fill={isDark ? '#38bdf8' : '#0284c7'} />
                      <text
                        x={pt.x}
                        y={height - 8}
                        fill={isDark ? '#38bdf8' : '#0369a1'}
                        fontSize="8.5"
                        fontFamily="monospace"
                        fontWeight="700"
                        textAnchor="middle"
                      >
                        {hLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Advisory Recommendations */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {(forecast.recommendations || []).map((rec, idx) => (
              <div
                key={`${rec.title}-${idx}`}
                className="p-3.5 rounded-xl border border-[#D8C7AF]/80 dark:border-[#1E3352] bg-[#FFF9EE] dark:bg-[#0B1422]/70 flex items-start gap-2.5 text-xs"
              >
                {rec.severity === 'CRITICAL' ? (
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                ) : rec.severity === 'WARNING' ? (
                  <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold text-[#172A46] dark:text-[#FFF8EA]">{rec.title}</p>
                  <p className="text-[#556880] dark:text-[#8CA2BF] mt-0.5 leading-relaxed">{rec.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
