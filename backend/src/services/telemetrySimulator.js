const config = require('../config');
const { query, withTransaction } = require('../database/postgres');
const { mapTelemetryRow, mapEventRow } = require('../database/mappers');
const gridLoadManager = require('./gridLoadManager');
const demoScenarioService = require('./demoScenarioService');

const VALID_EVENT_TYPES = new Set(['CRITICAL', 'WARNING', 'SUCCESS', 'INFO']);

function normalizeEventType(type) {
  const upper = String(type || 'INFO').toUpperCase();
  return VALID_EVENT_TYPES.has(upper) ? upper : 'INFO';
}

function selectPrimarySummary(summaries = [], preferredSubstationId = null) {
  if (!Array.isArray(summaries) || summaries.length === 0) {
    return gridLoadManager.buildFeederSummary({
      substationId: 'SCADA-NODE-05',
      stationIds: [],
      sessions: [],
      externalLoadA: 0,
      isStressSimulated: false
    });
  }

  if (preferredSubstationId) {
    const match = summaries.find((s) => s.substationId === preferredSubstationId);
    if (match) return match;
  }

  // Pick substation with highest utilization; prefer SCADA-NODE-05 on 0% ties
  return summaries.slice().sort((a, b) => {
    const utilDiff = (b.utilizationPct || 0) - (a.utilizationPct || 0);
    if (utilDiff !== 0) return utilDiff;
    if (a.substationId === 'SCADA-NODE-05') return -1;
    if (b.substationId === 'SCADA-NODE-05') return 1;
    return String(a.substationId).localeCompare(String(b.substationId));
  })[0];
}

class TelemetrySimulator {
  constructor() {
    this.isStressSimulated = false;
    this.demoMode = Boolean(config.demo?.enabled);
    this.demoScenario = this.demoMode ? (config.demo?.defaultScenario || 'NORMAL') : 'OFF';
    this.intervalId = null;
    this.isTickRunning = false;
    const model = gridLoadManager.ELECTRICAL_MODEL;
    this.feederLimitA = model.feederLimitA;
    this.currentTelemetry = {
      substationId: 'SCADA-NODE-05',
      voltage: model.phaseToNeutralVoltageV,
      current: 0,
      evCurrentA: 0,
      externalLoadA: 0,
      feederCurrentA: 0,
      temperature: model.thermal.ambientC,
      action: 'NORMAL',
      thresholdState: 'NORMAL',
      protectionActive: false,
      protectionState: 'NORMAL',
      transformerUtilization: 0,
      utilizationPct: 0,
      feederLimitA: model.feederLimitA,
      headroomA: model.feederLimitA,
      headroomKw: model.feederCapKw,
      overloadA: 0,
      aggregateDemandKw: 0,
      aggregateAllocatedKw: 0,
      aggregateDeliveredKw: 0,
      frequency: 50.0,
      isStressSimulated: false,
      isSimulatedTelemetry: true,
      demoMode: this.demoMode,
      demoScenario: this.demoScenario,
      backendConnected: true,
      timestamp: new Date().toISOString()
    };

    this.voltageHistory = [model.phaseToNeutralVoltageV];
    this.loadHistory = [0];
  }

  isDemoModeActive() {
    return Boolean(this.demoMode && this.demoScenario !== 'OFF');
  }

  /**
   * Deterministic simulated voltage and thermal model for the configurable 400A envelope.
   *
   * Assumptions (explicitly simulated software model; NOT a validated physical transformer thermal model):
   * - Nominal phase-to-neutral reference voltage: 230.0 V.
   * - Voltage droop scales linearly with total feeder loading ratio (curVal / feederLimitA * 4.5 V)
   *   plus an additional disturbance sag when external simulated stress is active (externalRatio * 6.5 V).
   * - Transformer thermal scale: ambient = thermal.ambientC (30°C), warning = thermal.warningC (60°C),
   *   critical = thermal.criticalC (75°C), span = 45°C.
   * - EV load contribution rises smoothly at 35°C per 100% EV loading (scaled by (criticalC - ambientC) / 45):
   *   idle = 30.0°C, 3x60kW (70%) = 54.5°C (NORMAL, no false warning), 4x60kW (93.4%) = 62.7°C (WARNING).
   * - External stress adds its proportional load heating plus an 11.0°C disturbance thermal penalty
   *   (idle + 220A stress = 60.3°C WARNING; 180A EV + 220A stress = 76.0°C CRITICAL).
   * - Feeder overload (> feederLimitA) adds a 10.0°C overload penalty to guarantee thermal CRITICAL.
   */
  computeSimulatedVoltageAndTemp({
    feederCurrentA,
    evCurrentA,
    externalLoadA,
    feederLimitA,
    overloadA,
    stressEnabled
  }) {
    const model = gridLoadManager.ELECTRICAL_MODEL;
    const thermal = model.thermal;
    const nominalV = model.phaseToNeutralVoltageV;
    const safeLimit = feederLimitA > 0 ? feederLimitA : model.feederLimitA;

    const evRatio = Math.max(0, Math.min(1.25, evCurrentA / safeLimit));
    const extRatio = Math.max(0, Math.min(1.25, externalLoadA / safeLimit));
    const totalRatio = Math.max(0, Math.min(1.5, feederCurrentA / safeLimit));

    const loadDroopV = totalRatio * 4.5;
    const stressSagV = stressEnabled && externalLoadA > 0 ? extRatio * 6.5 : 0;
    const rawVoltage = nominalV - loadDroopV - stressSagV;
    const voltage = Number(Math.max(205.0, Math.min(235.0, rawVoltage)).toFixed(1));

    const spanScale = (thermal.criticalC - thermal.ambientC) / 45.0;
    const evTempRiseC = evRatio * 35.0 * spanScale;
    const extTempRiseC = extRatio * 35.0 * spanScale;
    const stressPenaltyC = stressEnabled && externalLoadA > 0 ? 11.0 * spanScale : 0;
    const overloadPenaltyC = overloadA > 0 ? 10.0 * spanScale : 0;
    const temperature = Number(
      (thermal.ambientC + evTempRiseC + extTempRiseC + stressPenaltyC + overloadPenaltyC).toFixed(1)
    );

    return { voltage, temperature };
  }

  buildSampleFromSummaries(summaries, stressEnabled = this.isStressSimulated, preferredSubstationId = null) {
    const model = gridLoadManager.ELECTRICAL_MODEL;
    const primary = selectPrimarySummary(summaries, preferredSubstationId);
    const curVal = Number((primary.feederCurrentA || 0).toFixed(2));
    const evCurrentA = Number((primary.evCurrentA || 0).toFixed(2));
    const externalLoadA = Number((primary.externalLoadA || 0).toFixed(2));
    const utilization = Number((primary.utilizationPct || 0).toFixed(1));

    const { voltage: voltVal, temperature: tempVal } = this.computeSimulatedVoltageAndTemp({
      feederCurrentA: curVal,
      evCurrentA,
      externalLoadA,
      feederLimitA: primary.feederLimitA || model.feederLimitA,
      overloadA: primary.overloadA || 0,
      stressEnabled: Boolean(stressEnabled)
    });

    const freqVal = Number((50.0 + (Math.random() - 0.5) * 0.02).toFixed(2));
    const currentAction =
      stressEnabled || primary.action === 'THROTTLE_POWER' ? 'THROTTLE_POWER' : 'NORMAL';
    const protectionActive = Boolean(stressEnabled || primary.protectionActive);
    const protectionState = stressEnabled
      ? 'STRESS_CURTAILMENT'
      : (primary.protectionState || 'NORMAL');

    const activeAllocations = summaries.flatMap((s) => s.activeAllocations || []);
    const throttledSessions = summaries.flatMap((s) => s.throttledSessions || []);

    return {
      substationId: primary.substationId,
      voltage: voltVal,
      current: curVal,
      evCurrentA,
      externalLoadA,
      feederCurrentA: curVal,
      temperature: tempVal,
      action: currentAction,
      thresholdState: primary.thresholdState || 'NORMAL',
      protectionActive,
      protectionState,
      transformerUtilization: utilization,
      utilizationPct: utilization,
      feederLimitA: primary.feederLimitA,
      feederCapKw: primary.feederCapKw,
      warningThresholdPct: model.warningThresholdPct,
      criticalThresholdPct: model.criticalThresholdPct,
      headroomA: primary.headroomA,
      headroomKw: primary.headroomKw,
      overloadA: primary.overloadA,
      aggregateDemandKw: primary.aggregateDemandKw,
      aggregateAllocatedKw: primary.aggregateAllocatedKw,
      aggregateDeliveredKw: primary.aggregateDeliveredKw,
      frequency: freqVal,
      isStressSimulated: Boolean(stressEnabled),
      isSimulatedTelemetry: true,
      demoMode: this.isDemoModeActive(),
      demoScenario: this.demoScenario,
      backendConnected: true,
      timestamp: new Date().toISOString(),
      activeAllocations,
      throttledSessions,
      substations: summaries,
      electricalModel: model
    };
  }

  async persistSample(sample, client = null) {
    const executor = client ? client.query.bind(client) : query;
    const res = await executor(
      `INSERT INTO telemetry (
        voltage, current, temperature, action, transformer_utilization,
        feeder_limit_a, frequency, is_stress_simulated,
        substation_id, feeder_current_a, headroom_a, overload_a,
        aggregate_demand_kw, aggregate_allocated_kw, aggregate_delivered_kw
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING *`,
      [
        sample.voltage,
        sample.current,
        sample.temperature,
        sample.action,
        sample.transformerUtilization,
        sample.feederLimitA,
        sample.frequency,
        sample.isStressSimulated,
        sample.substationId,
        sample.feederCurrentA,
        sample.headroomA,
        sample.overloadA,
        sample.aggregateDemandKw,
        sample.aggregateAllocatedKw,
        sample.aggregateDeliveredKw
      ]
    );
    const mapped = {
      ...mapTelemetryRow(res.rows[0]),
      evCurrentA: sample.evCurrentA ?? 0,
      externalLoadA: sample.externalLoadA ?? 0,
      feederCapKw: sample.feederCapKw ?? gridLoadManager.ELECTRICAL_MODEL.feederCapKw,
      headroomKw: sample.headroomKw ?? gridLoadManager.amperesToKw(sample.headroomA ?? 0),
      warningThresholdPct: sample.warningThresholdPct ?? gridLoadManager.ELECTRICAL_MODEL.warningThresholdPct,
      criticalThresholdPct: sample.criticalThresholdPct ?? gridLoadManager.ELECTRICAL_MODEL.criticalThresholdPct,
      thresholdState: sample.thresholdState ?? 'NORMAL',
      protectionActive: Boolean(sample.protectionActive),
      protectionState: sample.protectionState ?? 'NORMAL',
      isSimulatedTelemetry: true,
      demoMode: this.isDemoModeActive(),
      demoScenario: this.demoScenario,
      activeAllocations: sample.activeAllocations || [],
      throttledSessions: sample.throttledSessions || [],
      substations: sample.substations || [],
      electricalModel: gridLoadManager.ELECTRICAL_MODEL
    };
    this.currentTelemetry = mapped;
    this.voltageHistory = [...this.voltageHistory.slice(-14), mapped.voltage];
    this.loadHistory = [...this.loadHistory.slice(-14), mapped.current];
    return mapped;
  }

  async tick() {
    if (this.isTickRunning) return null;
    this.isTickRunning = true;
    try {
      const includeDemo = this.isDemoModeActive();
      if (includeDemo) {
        await withTransaction(async (client) => {
          await demoScenarioService.advanceDemoSessionProgress(client, 3);
        });
      }
      const summaries = await gridLoadManager.getAllSubstationSummaries({
        isStressSimulated: this.isStressSimulated,
        includeDemoSeeded: includeDemo
      });
      const sample = this.buildSampleFromSummaries(summaries, this.isStressSimulated);
      return await this.persistSample(sample);
    } catch {
      return null;
    } finally {
      this.isTickRunning = false;
    }
  }

  async hydrateFromDatabase() {
    const res = await query(
      `SELECT * FROM telemetry
       ORDER BY recorded_at DESC, id DESC
       LIMIT 15`
    );
    if (res.rows.length > 0) {
      const chronological = res.rows.slice().reverse();
      const latest = mapTelemetryRow(res.rows[0]);
      this.currentTelemetry = latest;
      this.isStressSimulated = Boolean(latest.isStressSimulated);
      this.voltageHistory = chronological.map((r) => Number(r.voltage));
      this.loadHistory = chronological.map((r) => Number(r.current));
    }
  }

  async startSimulation(intervalMs = 3000) {
    if (this.intervalId) {
      return;
    }
    try {
      await this.hydrateFromDatabase();
      if (this.isDemoModeActive()) {
        await demoScenarioService.applyDemoScenario(this.demoScenario, {
          isStressSimulated: this.isStressSimulated,
          loggerFn: null
        });
      }
      await this.tick();
    } catch {
      // Preserve resilience if initial DB sample fails transiently
    }

    if (this.intervalId) {
      return;
    }
    this.intervalId = setInterval(() => {
      this.tick();
    }, intervalMs);

    if (typeof this.intervalId.unref === 'function') {
      this.intervalId.unref();
    }
  }

  stopSimulation() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  async logEvent(message, type = 'INFO', source = 'AI Engine', client = null) {
    const id = `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const displayTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    const safeType = normalizeEventType(type);
    const executor = client ? client.query.bind(client) : query;

    const res = await executor(
      `INSERT INTO events (id, display_time, type, source, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [id, displayTime, safeType, source, message]
    );
    return mapEventRow(res.rows[0]);
  }

  async recordSubstationTransition(summaries, client = null) {
    const sample = this.buildSampleFromSummaries(summaries, this.isStressSimulated);
    return this.persistSample(sample, client);
  }

  async setStressMode(enabled) {
    const nextState = Boolean(enabled);
    const model = gridLoadManager.ELECTRICAL_MODEL;
    const msg = nextState
      ? `OPERATOR TRIGGERED GRID STRESS TEST: Simulated ${model.simulatedStressDisturbanceA}A external substation disturbance active; shedding FLEXIBLE loads within ${model.feederLimitA}A envelope.`
      : 'Grid Stress Test Deactivated: Feeder headroom recovered and eligible sessions restored.';

    const outcome = await withTransaction(async (client) => {
      this.isStressSimulated = nextState;

      const summaries = await gridLoadManager.rebalanceAllSubstations(client, {
        isStressSimulated: nextState,
        includeDemoSeeded: this.isDemoModeActive(),
        loggerFn: this.logEvent.bind(this)
      });

      const built = this.buildSampleFromSummaries(summaries, nextState);
      const persisted = await this.persistSample(built, client);

      await this.logEvent(
        msg,
        nextState ? 'WARNING' : 'SUCCESS',
        'Grid Load Management Engine',
        client
      );

      return {
        isStressSimulated: nextState,
        telemetry: persisted,
        substations: summaries
      };
    });

    return outcome;
  }

  async setDemoScenario(scenarioInput) {
    const requested = demoScenarioService.normalizeScenario(scenarioInput);
    const outcome = await demoScenarioService.applyDemoScenario(requested, {
      isStressSimulated: this.isStressSimulated,
      loggerFn: this.logEvent.bind(this)
    });
    this.demoMode = outcome.demoMode;
    this.demoScenario = outcome.demoScenario;

    const sample = this.buildSampleFromSummaries(outcome.summaries, this.isStressSimulated);
    const persisted = await this.persistSample(sample);

    const msg =
      outcome.demoScenario === 'PEAK'
        ? 'DEMO SIMULATION MODE (PEAK): Activated high-power demo sessions across stations (simulated data).'
        : outcome.demoScenario === 'NORMAL'
          ? 'DEMO SIMULATION MODE (NORMAL): Active demo bays engaged on 400 A simulated substation feeders.'
          : 'DEMO SIMULATION MODE (OFF): Demo scenario deactivated; baseline occupancy preserved.';
    await this.logEvent(msg, outcome.demoScenario === 'PEAK' ? 'WARNING' : 'INFO', 'Demo Simulation Controller');

    return {
      demoMode: this.demoMode,
      demoScenario: this.demoScenario,
      telemetry: persisted,
      substations: outcome.summaries
    };
  }

  getTelemetry() {
    return {
      ...this.currentTelemetry,
      isStressSimulated: this.isStressSimulated,
      demoMode: this.isDemoModeActive(),
      demoScenario: this.demoScenario,
      electricalModel: gridLoadManager.ELECTRICAL_MODEL
    };
  }

  async getLatestTelemetry({ substationId = null } = {}) {
    const summaries = await gridLoadManager.getAllSubstationSummaries({
      isStressSimulated: this.isStressSimulated,
      includeDemoSeeded: this.isDemoModeActive()
    });
    const liveSample = this.buildSampleFromSummaries(
      summaries,
      this.isStressSimulated,
      substationId
    );
    this.currentTelemetry = {
      ...this.currentTelemetry,
      ...liveSample
    };
    return liveSample;
  }

  async getHistory(limit = 15) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 15));
    const res = await query(
      `SELECT voltage, current
       FROM telemetry
       ORDER BY recorded_at DESC, id DESC
       LIMIT $1`,
      [safeLimit]
    );
    if (res.rows.length > 0) {
      const chronological = res.rows.slice().reverse();
      return {
        voltageHistory: chronological.map((r) => Number(r.voltage)),
        loadHistory: chronological.map((r) => Number(r.current))
      };
    }
    return {
      voltageHistory: [...this.voltageHistory],
      loadHistory: [...this.loadHistory]
    };
  }
}

module.exports = new TelemetrySimulator();
