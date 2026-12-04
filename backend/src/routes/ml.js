const express = require('express');
const config = require('../config');
const { query } = require('../database/postgres');
const telemetrySimulator = require('../services/telemetrySimulator');
const gridLoadManager = require('../services/gridLoadManager');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

/**
 * Assemble clean causal 1-minute historical observations from PostgreSQL telemetry
 * combined with the live in-memory simulator measurement. Never fabricates data if absent.
 */
async function collectRecentTelemetryObservations() {
  const rowsRes = await query(
    `SELECT
       date_trunc('minute', recorded_at) AS ts,
       ROUND(AVG(COALESCE(feeder_current_a, current))::numeric, 2)::float AS feeder_current_a,
       ROUND(AVG(voltage)::numeric, 2)::float AS voltage_v,
       ROUND(AVG(COALESCE(temperature, $1))::numeric, 2)::float AS temperature_c,
       BOOL_OR(COALESCE(is_stress_simulated, FALSE)) AS is_stress_simulated
     FROM telemetry
     WHERE feeder_limit_a = $2
     GROUP BY date_trunc('minute', recorded_at)
     ORDER BY ts DESC
     LIMIT 90`,
    [
      gridLoadManager.ELECTRICAL_MODEL.thermal.ambientC,
      gridLoadManager.ELECTRICAL_MODEL.feederLimitA
    ]
  );

  const observations = rowsRes.rows
    .slice()
    .reverse()
    .map((r) => ({
      timestamp: new Date(r.ts).toISOString(),
      feederCurrentA: Number(r.feeder_current_a),
      voltageV: Number(r.voltage_v),
      temperatureC: Number(r.temperature_c),
      isStressSimulated: Boolean(r.is_stress_simulated)
    }))
    .filter((o) => Number.isFinite(o.feederCurrentA) && Number.isFinite(o.voltageV));

  // Append freshest live SCADA telemetry sample if numeric values are valid
  const live = telemetrySimulator.getTelemetry();
  const liveCurrent = Number(live?.feederCurrentA ?? live?.current);
  const liveVoltage = Number(live?.voltage);
  const liveTemp = Number(live?.temperature);
  if (Number.isFinite(liveCurrent) && Number.isFinite(liveVoltage)) {
    const liveTs = live?.timestamp ? new Date(live.timestamp).toISOString() : new Date().toISOString();
    observations.push({
      timestamp: liveTs,
      feederCurrentA: liveCurrent,
      voltageV: liveVoltage,
      temperatureC: Number.isFinite(liveTemp) ? liveTemp : gridLoadManager.ELECTRICAL_MODEL.thermal.ambientC,
      isStressSimulated: Boolean(live?.isStressSimulated)
    });
  }

  return observations;
}

/**
 * Format actionable upstream ML error details instead of opaque "fetch failed".
 */
function formatMlUpstreamError(err, baseUrl, timeoutMs) {
  const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
  if (isTimeout) {
    return {
      code: 'ML_INFERENCE_TIMEOUT',
      message: `ML inference service at ${baseUrl} timed out after ${timeoutMs} ms. Deterministic 400 A grid management remains active.`
    };
  }

  const causeCode = err?.cause?.code || err?.code || '';
  if (causeCode === 'ECONNREFUSED') {
    return {
      code: 'ML_SERVICE_UNAVAILABLE',
      message: `ML inference service is not reachable at ${baseUrl} (ECONNREFUSED). Start ml/service.py on port 8001. Deterministic 400 A grid management remains active.`
    };
  }
  if (causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') {
    return {
      code: 'ML_SERVICE_UNAVAILABLE',
      message: `ML inference host could not be resolved for ${baseUrl} (${causeCode}). Check ML_SERVICE_URL. Deterministic 400 A grid management remains active.`
    };
  }
  if (causeCode === 'ECONNRESET' || causeCode === 'UND_ERR_SOCKET') {
    return {
      code: 'ML_SERVICE_UNAVAILABLE',
      message: `Connection to ML inference service at ${baseUrl} was interrupted (${causeCode}). Deterministic 400 A grid management remains active.`
    };
  }

  const rawMsg = err?.message || 'ML inference service is unavailable.';
  if (rawMsg === 'fetch failed') {
    const detail = err?.cause?.message ? ` (${err.cause.message})` : '';
    return {
      code: 'ML_SERVICE_UNAVAILABLE',
      message: `Unable to connect to ML inference service at ${baseUrl}${detail}. Ensure ml/service.py is running. Deterministic 400 A grid management remains active.`
    };
  }

  return {
    code: err?.code || 'ML_SERVICE_UNAVAILABLE',
    message: rawMsg
  };
}

/**
 * Query standalone Python ML inference microservice safely with timeout isolation.
 * Never returns fabricated predictions if unavailable or timed out.
 */
async function requestMlForecast(payload) {
  const baseUrl = String(config.ml?.serviceUrl || 'http://127.0.0.1:8001').replace(/\/+$/, '');
  const timeoutMs = Number(config.ml?.timeoutMs || 2500);

  let res;
  try {
    res = await fetch(`${baseUrl}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    const formatted = formatMlUpstreamError(err, baseUrl, timeoutMs);
    const wrapped = new Error(formatted.message);
    wrapped.httpStatus = 503;
    wrapped.code = formatted.code;
    wrapped.cause = err?.cause || err;
    throw wrapped;
  }

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok || !json) {
    const err = new Error(json?.detail?.error || json?.error || `ML service responded with HTTP ${res.status}`);
    err.httpStatus = 503;
    err.code = 'ML_SERVICE_UNAVAILABLE';
    throw err;
  }
  return json;
}

// GET /api/ml/forecast - Admin-only advisory feeder demand forecast (5m and 15m horizons)
router.get('/forecast', requireAuth, requireAdmin, async (req, res) => {
  const baseUrl = String(config.ml?.serviceUrl || 'http://127.0.0.1:8001').replace(/\/+$/, '');
  const timeoutMs = Number(config.ml?.timeoutMs || 2500);

  try {
    const observations = await collectRecentTelemetryObservations();
    if (observations.length === 0) {
      return res.status(503).json({
        available: false,
        predictionStatus: 'UNAVAILABLE',
        advisoryOnly: true,
        code: 'ML_TELEMETRY_UNAVAILABLE',
        error: 'No 400A simulated telemetry samples are available for forecasting.'
      });
    }

    const modelCfg = gridLoadManager.ELECTRICAL_MODEL;
    const prediction = await requestMlForecast({
      feederLimitA: modelCfg.feederLimitA,
      warningThresholdPct: modelCfg.warningThresholdPct,
      criticalThresholdPct: modelCfg.criticalThresholdPct,
      observations
    });

    return res.json({
      ...prediction,
      historicalSeries: observations.slice(-30).map((o) => ({
        timestamp: o.timestamp,
        feederCurrentA: o.feederCurrentA,
        voltageV: o.voltageV,
        temperatureC: o.temperatureC,
        isStressSimulated: o.isStressSimulated
      }))
    });
  } catch (err) {
    const formatted = formatMlUpstreamError(err, baseUrl, timeoutMs);
    if (config.env !== 'test') {
      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          event: 'ml_forecast_unavailable',
          code: formatted.code,
          mlServiceUrl: baseUrl,
          reason: formatted.message
        })
      );
    }
    return res.status(503).json({
      available: false,
      predictionStatus: 'UNAVAILABLE',
      advisoryOnly: true,
      code: formatted.code,
      error: formatted.message
    });
  }
});

module.exports = router;
