const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseValidatedNumber(rawValue, fallback, name, { min = -Infinity, max = Infinity, exclusiveMin = false } = {}) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return fallback;
  }
  const trimmed = String(rawValue).trim();
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid configuration for ${name}: "${rawValue}" must be a finite number.`);
  }
  if (exclusiveMin ? parsed <= min : parsed < min) {
    throw new Error(`Invalid configuration for ${name}: ${parsed} must be ${exclusiveMin ? '>' : '>='} ${min}.`);
  }
  if (parsed > max) {
    throw new Error(`Invalid configuration for ${name}: ${parsed} must be <= ${max}.`);
  }
  return parsed;
}

/**
 * Validate and build the centralised Stage 2C.3 simulated electrical & thermal configuration.
 * Throws immediately on invalid, negative, non-finite, or contradictory values.
 */
function buildElectricalConfig(envObj = process.env) {
  const phases = 3;
  const phaseToNeutralVoltageV = 230;
  const lineToLineVoltageV = Number((phaseToNeutralVoltageV * Math.sqrt(3)).toFixed(2));
  const powerFactor = 0.98;
  const chargerEfficiency = 0.95;
  const dcWattsPerAmp = Number((chargerEfficiency * phases * phaseToNeutralVoltageV * powerFactor).toFixed(2));

  const feederLimitA = parseValidatedNumber(envObj.FEEDER_LIMIT_A, 400, 'FEEDER_LIMIT_A', {
    min: 0,
    exclusiveMin: true
  });
  const warningThresholdPct = parseValidatedNumber(envObj.FEEDER_WARNING_PCT, 80, 'FEEDER_WARNING_PCT', {
    min: 0,
    max: 100,
    exclusiveMin: true
  });
  const criticalThresholdPct = parseValidatedNumber(envObj.FEEDER_CRITICAL_PCT, 95, 'FEEDER_CRITICAL_PCT', {
    min: 0,
    max: 100,
    exclusiveMin: true
  });
  if (warningThresholdPct >= criticalThresholdPct) {
    throw new Error(
      `Contradictory feeder thresholds: FEEDER_WARNING_PCT (${warningThresholdPct}) must be strictly below FEEDER_CRITICAL_PCT (${criticalThresholdPct}).`
    );
  }

  const simulatedStressDisturbanceA = parseValidatedNumber(
    envObj.STRESS_DISTURBANCE_A,
    220,
    'STRESS_DISTURBANCE_A',
    { min: 0, max: feederLimitA }
  );

  const defaultMinViablePowerKw = parseValidatedNumber(
    envObj.MIN_VIABLE_POWER_KW,
    3.6,
    'MIN_VIABLE_POWER_KW',
    { min: 0, exclusiveMin: true }
  );

  const feederCapKw = Math.floor(((feederLimitA * dcWattsPerAmp) / 1000) * 100 + 1e-9) / 100;
  if (defaultMinViablePowerKw > feederCapKw) {
    throw new Error(
      `Contradictory power floor: MIN_VIABLE_POWER_KW (${defaultMinViablePowerKw} kW) exceeds feeder DC ceiling (${feederCapKw} kW at ${feederLimitA} A).`
    );
  }

  const ambientC = parseValidatedNumber(envObj.THERMAL_AMBIENT_C, 30, 'THERMAL_AMBIENT_C', {
    min: -50,
    max: 150
  });
  const warningC = parseValidatedNumber(envObj.THERMAL_WARNING_C, 60, 'THERMAL_WARNING_C', {
    min: -50,
    max: 200
  });
  const criticalC = parseValidatedNumber(envObj.THERMAL_CRITICAL_C, 75, 'THERMAL_CRITICAL_C', {
    min: -50,
    max: 250
  });
  if (!(ambientC < warningC && warningC < criticalC)) {
    throw new Error(
      `Contradictory thermal thresholds: require THERMAL_AMBIENT_C (${ambientC}) < THERMAL_WARNING_C (${warningC}) < THERMAL_CRITICAL_C (${criticalC}).`
    );
  }

  const thermal = Object.freeze({
    ambientC,
    warningC,
    criticalC,
    isSimulated: true,
    note: `Simulated transformer thermal envelope (${ambientC}°C ambient, ${warningC}°C warning, ${criticalC}°C critical); not a validated physical transformer thermal model.`
  });

  return Object.freeze({
    architecture: 'SIMULATED_PER_SUBSTATION_3PHASE',
    isVerifiedHardwareMapping: false,
    note: `Simulated ${feederLimitA}A balanced 3-phase feeder envelope per stations.substation_id; explicitly simulated engineering assumptions, not verified ratings of real-world substation hardware.`,
    phases,
    phaseToNeutralVoltageV,
    lineToLineVoltageV,
    powerFactor,
    chargerEfficiency,
    dcWattsPerAmp,
    feederLimitA,
    feederCapKw,
    warningThresholdPct,
    criticalThresholdPct,
    overloadThresholdPct: 100,
    warningCurrentA: Number(((feederLimitA * warningThresholdPct) / 100).toFixed(2)),
    criticalCurrentA: Number(((feederLimitA * criticalThresholdPct) / 100).toFixed(2)),
    defaultMinViablePowerKw,
    minViablePowerKw: defaultMinViablePowerKw,
    simulatedStressDisturbanceA,
    thermal
  });
}

const electrical = buildElectricalConfig(process.env);

const useSsl = parseBoolean(
  process.env.PGSSL,
  process.env.NODE_ENV === 'production'
);

module.exports = {
  port: process.env.PORT || 8000,
  altPort: process.env.ALT_PORT || 5000,
  env: process.env.NODE_ENV || 'development',
  dbFile: process.env.DB_FILE || path.join(__dirname, '../../voltgrid.db'),
  postgres: {
    connectionString: process.env.DATABASE_URL || undefined,
    host: process.env.PGHOST || 'localhost',
    port: parsePositiveInt(process.env.PGPORT, 5432),
    database: process.env.PGDATABASE || 'VoltGrid',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || undefined,
    max: parsePositiveInt(process.env.PGPOOL_MAX, 10),
    idleTimeoutMillis: parsePositiveInt(process.env.PG_IDLE_TIMEOUT_MS, 30000),
    connectionTimeoutMillis: parsePositiveInt(process.env.PG_CONNECTION_TIMEOUT_MS, 5000),
    ssl: useSsl
      ? { rejectUnauthorized: parseBoolean(process.env.PGSSL_REJECT_UNAUTHORIZED, true) }
      : false
  },
  electrical,
  buildElectricalConfig,
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID ? String(process.env.FIREBASE_PROJECT_ID).trim() : null,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL ? String(process.env.FIREBASE_CLIENT_EMAIL).trim() : null,
    privateKey: process.env.FIREBASE_PRIVATE_KEY ? String(process.env.FIREBASE_PRIVATE_KEY) : null,
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON ? String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON) : null,
    googleApplicationCredentials: process.env.GOOGLE_APPLICATION_CREDENTIALS
      ? String(process.env.GOOGLE_APPLICATION_CREDENTIALS).trim()
      : null,
    checkRevoked: parseBoolean(process.env.FIREBASE_CHECK_REVOKED, false)
  },
  ml: {
    serviceUrl: process.env.ML_SERVICE_URL ? String(process.env.ML_SERVICE_URL).trim() : 'http://127.0.0.1:8001',
    timeoutMs: parsePositiveInt(process.env.ML_TIMEOUT_MS, 2500)
  },
  demo: {
    enabled: parseBoolean(process.env.VOLTGRID_DEMO_MODE, false),
    defaultScenario: ['NORMAL', 'PEAK'].includes(String(process.env.VOLTGRID_DEMO_SCENARIO || '').toUpperCase())
      ? String(process.env.VOLTGRID_DEMO_SCENARIO).toUpperCase()
      : 'NORMAL'
  },
  server: {
    corsOrigins: process.env.CORS_ORIGIN
      ? String(process.env.CORS_ORIGIN).split(',').map((s) => s.trim()).filter(Boolean)
      : [],
    requestTimeoutMs: parsePositiveInt(process.env.REQUEST_TIMEOUT_MS, 15000)
  }
};

function validateProductionConfig(cfg = module.exports) {
  if (cfg.env !== 'production') return;
  const errors = [];
  const hasPgConn = Boolean(cfg.postgres.connectionString) || Boolean(cfg.postgres.host && cfg.postgres.password);
  if (!hasPgConn) {
    errors.push('PostgreSQL credentials (DATABASE_URL or PGHOST + PGPASSWORD) are required in production.');
  }
  if (!cfg.firebase?.projectId) {
    errors.push('FIREBASE_PROJECT_ID is required in production.');
  }
  if (!Array.isArray(cfg.server?.corsOrigins) || cfg.server.corsOrigins.length === 0 || cfg.server.corsOrigins.includes('*')) {
    errors.push('CORS_ORIGIN must specify an explicit origin allowlist (never "*") in production.');
  }
  if (errors.length > 0) {
    throw new Error(`Invalid production configuration:\n- ${errors.join('\n- ')}`);
  }
}

module.exports.validateProductionConfig = validateProductionConfig;
