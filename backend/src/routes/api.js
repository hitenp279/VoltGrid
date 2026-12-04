const express = require('express');
const { query } = require('../database/postgres');
const { mapTelemetryRow, mapActivityRow } = require('../database/mappers');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const telemetryRoutes = require('./telemetry');
const stationsRoutes = require('./stations');
const evQueueRoutes = require('./evQueue');
const sessionsRoutes = require('./sessions');
const eventsRoutes = require('./events');
const usersRoutes = require('./users');
const mlRoutes = require('./ml');

const router = express.Router();

// Main Sub-Routers
router.use('/telemetry', telemetryRoutes);
router.use('/stations', stationsRoutes);
router.use('/ev-queue', evQueueRoutes);
router.use('/sessions', sessionsRoutes);
router.use('/events', eventsRoutes);
router.use('/users', usersRoutes);
router.use('/ml', mlRoutes);

// Legacy metrics endpoint (PostgreSQL)
router.get('/metrics', async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM telemetry
       ORDER BY recorded_at DESC, id DESC
       LIMIT 10`
    );
    return res.json({ metrics: result.rows.map(mapTelemetryRow) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Legacy activities endpoint (PostgreSQL - Admin-only)
router.get('/activities', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM activities
       ORDER BY created_at DESC, id DESC
       LIMIT 10`
    );
    return res.json({ activities: result.rows.map(mapActivityRow) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/activities', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { description } = req.body || {};
    if (!description || !String(description).trim()) {
      return res.status(400).json({ error: 'Description is required' });
    }
    const result = await query(
      `INSERT INTO activities (description)
       VALUES ($1)
       RETURNING *`,
      [String(description).trim()]
    );
    return res.status(201).json(mapActivityRow(result.rows[0]));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
