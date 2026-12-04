const express = require('express');
const { query, withTransaction } = require('../database/postgres');
const { mapUserRow } = require('../database/mappers');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
const VALID_ROLES = new Set(['user', 'admin']);

// GET /api/users/me or GET /api/users/profile - Read authenticated caller's PostgreSQL profile
async function handleGetOwnProfile(req, res) {
  try {
    const result = await query('SELECT * FROM users WHERE uid = $1', [req.user.uid]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User profile not found', code: 'USER_PROFILE_MISSING' });
    }
    return res.json(mapUserRow(result.rows[0]));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

router.get('/me', requireAuth, handleGetOwnProfile);
router.get('/profile', requireAuth, handleGetOwnProfile);

// GET /api/users/profile/:uid - Read user profile (strictly self or verified admin)
router.get('/profile/:uid', requireAuth, async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim();
    if (!uid) {
      return res.status(400).json({ error: 'uid is required', code: 'INVALID_USER_PROFILE' });
    }
    if (uid !== req.user.uid && req.user.role !== 'admin') {
      return res.status(403).json({
        error: 'You are not authorized to access another user profile.',
        code: 'USER_ACCESS_FORBIDDEN'
      });
    }
    const result = await query('SELECT * FROM users WHERE uid = $1', [uid]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User profile not found', code: 'USER_PROFILE_MISSING' });
    }
    return res.json(mapUserRow(result.rows[0]));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/users/profile - Idempotently sync authenticated user profile into PostgreSQL.
// Identity is always derived from verified req.user.uid; never trusts body.uid or client role promotion.
router.post('/profile', requireAuth, async (req, res) => {
  try {
    const { uid: bodyUid, name, email, role } = req.body || {};
    const verifiedUid = req.user.uid;
    if (bodyUid !== undefined && bodyUid !== null && String(bodyUid).trim() !== verifiedUid) {
      return res.status(403).json({
        error: 'Authenticated UID mismatch: cannot create or modify another user profile.',
        code: 'USER_UID_MISMATCH'
      });
    }

    const normalizedUid = verifiedUid;
    const rawEmail = typeof email === 'string' && email.trim() ? email.trim() : (req.user.email || '');
    const normalizedEmail = String(rawEmail).trim();

    if (!normalizedUid || !normalizedEmail) {
      return res.status(400).json({
        error: 'Authenticated account requires a valid email address.',
        code: 'INVALID_USER_PROFILE'
      });
    }

    if (!normalizedEmail.includes('@')) {
      return res.status(400).json({
        error: 'A valid email address is required',
        code: 'INVALID_USER_PROFILE'
      });
    }

    const hasExplicitRole = role !== undefined && role !== null && String(role).trim() !== '';
    const requestedRole = hasExplicitRole ? String(role).trim().toLowerCase() : null;
    if (requestedRole !== null && !VALID_ROLES.has(requestedRole)) {
      return res.status(400).json({
        error: 'Invalid role. Must be "user" or "admin"',
        code: 'INVALID_ROLE'
      });
    }

    const incomingName = typeof name === 'string' && name.trim() ? name.trim() : null;

    const outcome = await withTransaction(async (client) => {
      const existingByUidRes = await client.query(
        'SELECT * FROM users WHERE uid = $1 FOR UPDATE',
        [normalizedUid]
      );
      const existingByUid = existingByUidRes.rows[0] || null;

      // Never allow client registration or unprivileged profile sync to create or elevate an admin.
      if (requestedRole === 'admin' && (!existingByUid || existingByUid.role !== 'admin')) {
        return {
          errorStatus: 403,
          errorCode: 'ADMIN_ROLE_FORBIDDEN',
          error: 'Client registration and profile sync cannot assign or promote role to admin.'
        };
      }

      const emailCollisionRes = await client.query(
        'SELECT uid FROM users WHERE LOWER(email) = LOWER($1) AND uid <> $2 LIMIT 1',
        [normalizedEmail, normalizedUid]
      );
      if (emailCollisionRes.rows.length > 0) {
        return {
          errorStatus: 409,
          errorCode: 'USER_UID_MISMATCH',
          error: 'User UID mismatch: a profile with that email already exists under another UID.'
        };
      }

      if (!existingByUid) {
        const insertRes = await client.query(
          `INSERT INTO users (uid, name, email, role)
           VALUES ($1, $2, $3, 'user')
           RETURNING *`,
          [normalizedUid, incomingName || 'EV Driver', normalizedEmail]
        );
        return { row: insertRes.rows[0] };
      }

      // Preserve existing role and non-empty profile name on routine sync.
      const nextName = incomingName || existingByUid.name || 'EV Driver';
      const updateRes = await client.query(
        `UPDATE users
         SET name = $2,
             email = $3,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING *`,
        [normalizedUid, nextName, normalizedEmail]
      );
      return { row: updateRes.rows[0] };
    });

    if (outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({
        error: outcome.error,
        code: outcome.errorCode
      });
    }

    const mapped = mapUserRow(outcome.row);
    return res.json({
      success: true,
      ...mapped
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        error: 'User UID mismatch: a profile with that email already exists under another UID.',
        code: 'USER_UID_MISMATCH'
      });
    }
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
