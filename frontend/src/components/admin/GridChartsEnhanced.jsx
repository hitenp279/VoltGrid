import React from 'react';
import { useGridApp } from '../../context/GridAppContext';

export default function GridChartsEnhanced({
  data = [],
  title,
  unit = 'A',
  strokeColor = '#172A46',
  warningThreshold = null,
  criticalThreshold = null,
  minDomain = null,
  maxDomain = null,
  description = '',
  sourceLabel = null
}) {
  const { theme } = useGridApp();
  const isDark = theme === 'dark';

  const validData = (Array.isArray(data) ? data : []).filter(
    val => typeof val === 'number' && Number.isFinite(val)
  );

  if (validData.length === 0) {
    return (
      <div className="p-6 rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] h-56 flex flex-col items-center justify-center gap-1.5 text-center font-mono">
        <span className="text-xs font-bold uppercase tracking-wider text-[#172A46] dark:text-[#FFF8EA]">{title}</span>
        <span className="text-xs text-[#556880] dark:text-[#8CA2BF]">
          No telemetry history available yet. Waiting for live samples...
        </span>
      </div>
    );
  }

  const currentVal = validData[validData.length - 1];
  const hasWarn = typeof warningThreshold === 'number' && Number.isFinite(warningThreshold);
  const hasCrit = typeof criticalThreshold === 'number' && Number.isFinite(criticalThreshold);

  const computedMax = Math.max(
    ...validData,
    hasWarn ? warningThreshold : -Infinity,
    hasCrit ? criticalThreshold : -Infinity
  );
  const computedMin = Math.min(
    ...validData,
    hasWarn ? warningThreshold : Infinity,
    hasCrit ? criticalThreshold : Infinity
  );

  const maxVal = maxDomain !== null ? Math.max(maxDomain, Math.ceil(computedMax * 1.05)) : Math.ceil(computedMax * 1.1);
  const minVal = minDomain !== null ? minDomain : Math.floor(Math.min(0, computedMin));
  const range = (maxVal - minVal) || 1;
  const midVal = Number(((maxVal + minVal) / 2).toFixed(1));

  const width = 440;
  const height = 160;
  const paddingLeft = 40;
  const paddingRight = 10;
  const paddingTop = 18;
  const paddingBottom = 18;
  const usableHeight = height - paddingTop - paddingBottom;
  const usableWidth = width - paddingLeft - paddingRight;

  const coordinates = validData.map((val, index) => {
    const x = validData.length === 1
      ? paddingLeft + usableWidth / 2
      : paddingLeft + (index / (validData.length - 1)) * usableWidth;
    const clamped = Math.min(maxVal, Math.max(minVal, val));
    const y = paddingTop + usableHeight - ((clamped - minVal) / range) * usableHeight;
    return { x, y, val };
  });

  const pointsString = coordinates.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  const warnY = hasWarn ? paddingTop + usableHeight - ((warningThreshold - minVal) / range) * usableHeight : null;
  const critY = hasCrit ? paddingTop + usableHeight - ((criticalThreshold - minVal) / range) * usableHeight : null;
  const warnInBounds = warnY !== null && warnY >= paddingTop && warnY <= height - paddingBottom;
  const critInBounds = critY !== null && critY >= paddingTop && critY <= height - paddingBottom;
  const thresholdsClose = warnInBounds && critInBounds && Math.abs(warnY - critY) < 26;
  const warnIsUpper = warnInBounds && critInBounds && warnY < critY;
  const critLabelText = `${criticalThreshold} ${unit} critical`;
  const warnLabelText = `${warningThreshold} ${unit} caution`;
  const pillBg = isDark ? '#121F33' : '#FFF8EA';

  const actualStroke = strokeColor === '#172A46' && isDark ? '#E8DCC8' : strokeColor;
  const tickColor = isDark ? '#8CA2BF' : '#556880';
  const windowLabel = validData.length === 1
    ? '1 live sample (building trend)'
    : `${validData.length} samples (~${(validData.length - 1) * 3}s window)`;

  return (
    <div className="p-6 sm:p-7 rounded-2xl border border-[#D8C7AF] dark:border-[#1E3352] bg-[#FFF8EA] dark:bg-[#121F33] flex flex-col justify-between shadow-xs transition-colors space-y-4">
      
      {/* Header with Prominent Current Value */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#172A46] dark:text-[#FFF8EA] font-mono">{title}</h3>
            {sourceLabel && (
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#E8DCC8]/70 dark:bg-[#0B1422] border border-[#D8C7AF] dark:border-[#1E3352] text-[#556880] dark:text-[#8CA2BF] font-semibold">
                {sourceLabel}
              </span>
            )}
          </div>
          {description && <p className="text-[11px] text-[#556880] dark:text-[#8CA2BF] mt-0.5 font-medium">{description}</p>}
        </div>
        <div className="font-mono text-right flex items-baseline gap-1 shrink-0">
          <span className="text-3xl sm:text-4xl font-bold text-[#172A46] dark:text-[#FFF8EA] tracking-tight tabular-nums">{currentVal}</span>
          <span className="text-xs font-bold text-[#556880] dark:text-[#8CA2BF]">{unit}</span>
        </div>
      </div>

      {/* Clean Technical SVG Line Chart */}
      <div className="w-full h-40 sm:h-44 relative">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full overflow-visible" role="img" aria-label={`${title} chart`}>
          {/* Y-axis tick labels */}
          <text x={paddingLeft - 6} y={paddingTop + 3} fill={tickColor} fontSize="8.5" fontFamily="monospace" textAnchor="end">
            {maxVal}
          </text>
          <text x={paddingLeft - 6} y={paddingTop + (usableHeight / 2) + 3} fill={tickColor} fontSize="8.5" fontFamily="monospace" textAnchor="end">
            {midVal}
          </text>
          <text x={paddingLeft - 6} y={height - paddingBottom + 3} fill={tickColor} fontSize="8.5" fontFamily="monospace" textAnchor="end">
            {minVal}
          </text>

          {/* Subtle grid lines */}
          <line x1={paddingLeft} y1={paddingTop} x2={width - paddingRight} y2={paddingTop} stroke={isDark ? '#1E3352' : '#D8C7AF'} strokeDasharray="2 2" strokeWidth="1" />
          <line x1={paddingLeft} y1={paddingTop + (usableHeight / 2)} x2={width - paddingRight} y2={paddingTop + (usableHeight / 2)} stroke={isDark ? '#1E3352' : '#D8C7AF'} strokeDasharray="2 2" strokeWidth="1" />
          <line x1={paddingLeft} y1={height - paddingBottom} x2={width - paddingRight} y2={height - paddingBottom} stroke={isDark ? '#2B4770' : '#C4B296'} strokeWidth="1" />

          {/* Threshold lines (drawn behind telemetry curve) */}
          {warnInBounds && (
            <line x1={paddingLeft} y1={warnY} x2={width - paddingRight} y2={warnY} stroke="#d97706" strokeDasharray="3 3" strokeWidth="1" strokeOpacity="0.8" />
          )}
          {critInBounds && (
            <line x1={paddingLeft} y1={critY} x2={width - paddingRight} y2={critY} stroke="#e11d48" strokeDasharray="3 3" strokeWidth="1" strokeOpacity="0.9" />
          )}

          {/* Precise data curve */}
          {validData.length > 1 && (
            <polyline
              fill="none"
              stroke={actualStroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={pointsString}
            />
          )}

          {/* Real-time head marker */}
          <circle
            cx={coordinates[coordinates.length - 1].x}
            cy={coordinates[coordinates.length - 1].y}
            r="3.5"
            fill={actualStroke}
          />

          {/* Threshold label pills (drawn above curve on left so live curve/head marker remain unobstructed) */}
          {[
            warnInBounds && {
              key: 'warn',
              y: warnY,
              placeBelow: thresholdsClose && !warnIsUpper,
              color: '#d97706',
              label: warnLabelText
            },
            critInBounds && {
              key: 'crit',
              y: critY,
              placeBelow: thresholdsClose && warnIsUpper,
              color: '#e11d48',
              label: critLabelText
            }
          ].filter(Boolean).map(({ key, y, placeBelow, color, label }) => {
            const labelY = placeBelow ? Math.min(height - paddingBottom - 2, y + 10) : Math.max(paddingTop + 8, y - 4);
            const pillW = label.length * 4.8 + 8;
            return (
              <g key={key}>
                <rect x={paddingLeft + 4} y={labelY - 8} width={pillW} height={11} rx="2.5" fill={pillBg} fillOpacity="0.94" />
                <text x={paddingLeft + 8} y={labelY} fill={color} fontSize="8" fontFamily="monospace" fontWeight="600" textAnchor="start">
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Axis footnote */}
      <div className="flex flex-wrap justify-between items-center gap-2 text-[10px] font-mono text-[#556880] dark:text-[#8CA2BF] pt-3 border-t border-[#D8C7AF]/70 dark:border-[#1E3352] tabular-nums">
        <span>{windowLabel}</span>
        <span>Min: {Math.min(...validData)} {unit} • Max: {Math.max(...validData)} {unit}</span>
        <span className="font-bold text-[#172A46] dark:text-[#FFF8EA]">Live: {currentVal} {unit}</span>
      </div>

    </div>
  );
}
