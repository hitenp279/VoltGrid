const { query } = require('../database/postgres');
const { verifyFirebaseIdToken } = require('../auth/firebaseAdmin');

function extractBearerToken(req) {
  const rawHeader = req.headers?.authorization || req.headers?.Authorization;
  if (!rawHeader || typeof rawHeader !== 'string') {
    return { token: null, code: 'AUTH_TOKEN_MISSING', error: 'Authorization Bearer token is required.' };
  }
  const match = rawHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { token: null, code: 'AUTH_HEADER_INVALID', error: 'Authorization header must use Bearer token format.' };
  }
  const token = match[1].trim();
  if (!token) {
    return { token: null, code: 'AUTH_TOKEN_MISSING', error: 'Bearer token must not be empty.' };
  }
  return { token, code: null, error: null };
}

/**
 * Factory creating Express authentication middleware backed by Firebase Admin verification
 * and authoritative PostgreSQL role lookup. Accepts an optional verifier dependency only
 * for isolated error-case testing (e.g. token expiration / revocation error handling).
 */
function createRequireAuth({ verifyToken = verifyFirebaseIdToken } = {}) {
  return async function requireAuth(req, res, next) {
    const { token, code, error } = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ error, code });
    }

    let decoded;
    try {
      decoded = await verifyToken(token);
    } catch (err) {
      const httpStatus = err.httpStatus || 401;
      return res.status(httpStatus).json({
        error: err.message || 'Authentication failed.',
        code: err.code || 'TOKEN_INVALID'
      });
    }

    try {
      const uid = String(decoded.uid).trim();
      const userRes = await query(
        'SELECT uid, name, email, role FROM users WHERE uid = $1',
        [uid]
      );
      const pgUser = userRes.rows[0] || null;
      const authoritativeRole = pgUser?.role === 'admin' ? 'admin' : 'user';

      req.user = {
        uid,
        email: pgUser?.email ?? decoded.email ?? null,
        name: pgUser?.name ?? decoded.name ?? null,
        role: authoritativeRole,
        profileExists: Boolean(pgUser),
        firebaseClaims: {
          emailVerified: Boolean(decoded.email_verified),
          authTime: decoded.auth_time ?? null
        }
      };

      return next();
    } catch (dbErr) {
      return res.status(500).json({ error: dbErr.message || 'Failed to resolve authenticated user profile.' });
    }
  };
}

const requireAuth = createRequireAuth();

/**
 * Require verified user identity paired with authoritative PostgreSQL role = 'admin'.
 */
function requireAdmin(req, res, next) {
  if (!req.user || !req.user.uid) {
    return res.status(401).json({
      error: 'Authentication is required.',
      code: 'AUTH_TOKEN_MISSING'
    });
  }
  if (!req.user.profileExists || req.user.role !== 'admin') {
    return res.status(403).json({
      error: 'Admin authorization required.',
      code: 'ADMIN_REQUIRED'
    });
  }
  return next();
}

module.exports = {
  extractBearerToken,
  createRequireAuth,
  requireAuth,
  requireAdmin
};
