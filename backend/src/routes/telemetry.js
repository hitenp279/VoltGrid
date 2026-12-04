const express = require('express');
const telemetrySimulator = require('../services/telemetrySimulator');
const gridLoadManager = require('../services/gridLoadManager');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/telemetry - Live simulated feeder & SCADA telemetry payload (per-substation + aggregate)
router.get('/', async (req, res) => {
  try {
    const substationId = req.query.substationId ? String(req.query.substationId) : null;
    const latest = await telemetrySimulator.getLatestTelemetry({ substationId });
    return res.json(latest);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/telemetry/feeders - Per-substation feeder state & active allocations
router.get('/feeders', async (req, res) => {
  try {
    const substations = await gridLoadManager.getAllSubstationSummaries({
      isStressSimulated: telemetrySimulator.isStressSimulated,
      includeDemoSeeded: telemetrySimulator.isDemoModeActive()
    });
    return res.json({
      isStressSimulated: telemetrySimulator.isStressSimulated,
      demoMode: telemetrySimulator.isDemoModeActive(),
      demoScenario: telemetrySimulator.demoScenario,
      electricalModel: gridLoadManager.ELECTRICAL_MODEL,
      substations
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/telemetry/history - Telemetry trends (PostgreSQL last 15 samples)
router.get('/history', async (req, res) => {
  try {
    const history = await telemetrySimulator.getHistory(req.query.limit);
    return res.json(history);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/telemetry/stress - Admin-only: toggle grid stress simulation
router.post('/stress', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { enabled } = req.body || {};
    const targetState =
      enabled !== undefined ? Boolean(enabled) : !telemetrySimulator.isStressSimulated;
    const { isStressSimulated, telemetry, substations } =
      await telemetrySimulator.setStressMode(targetState);
    return res.json({
      success: true,
      isStressSimulated,
      telemetry,
      substations,
      message: isStressSimulated
        ? 'Grid stress simulation activated'
        : 'Grid stress simulation deactivated'
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/telemetry/demo - Admin-only: switch controlled demo simulation scenario (OFF | NORMAL | PEAK)
router.post('/demo', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { scenario, enabled } = req.body || {};
    const targetScenario =
      scenario !== undefined
        ? scenario
        : enabled === false
          ? 'OFF'
          : 'NORMAL';
    const result = await telemetrySimulator.setDemoScenario(targetScenario);
    return res.json({
      success: true,
      ...result,
      message: `Demo simulation scenario set to ${result.demoScenario}`
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
