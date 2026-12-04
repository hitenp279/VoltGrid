const express = require('express');
const { query } = require('../database/postgres');
const { mapEventRow } = require('../database/mappers');
const telemetrySimulator = require('../services/telemetrySimulator');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/events - Admin-only: SCADA & dispatch system logs ordered chronologically (newest first)
router.get('/', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM events
       ORDER BY occurred_at DESC, id DESC
       LIMIT 30`
    );
    return res.json(result.rows.map(mapEventRow));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/events - Authenticated users/admins may append audit event to PostgreSQL
router.post('/', requireAuth, async (req, res) => {
  try {
    const { message, type = 'INFO', source = 'AI Engine' } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'message is required' });
    }

    const created = await telemetrySimulator.logEvent(String(message), type, source);
    return res.status(201).json({
      success: true,
      ...created
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
