const fs = require('node:fs');
const { initializeApp, getApps, getApp, cert, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const config = require('../config');

let cachedStatus = null;
let cachedApp = null;

function resolveServiceAccountFromEnv(firebaseCfg) {
  if (firebaseCfg.serviceAccountJson) {
    try {
      const parsed = JSON.parse(firebaseCfg.serviceAccountJson);
      if (parsed && parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          mode: 'service-account-json',
          projectId: parsed.project_id,
          credential: cert(parsed)
        };
      }
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is invalid JSON or missing required service account fields.');
    }
  }

  if (firebaseCfg.projectId && firebaseCfg.clientEmail && firebaseCfg.privateKey) {
    return {
      mode: 'service-account-env',
      projectId: firebaseCfg.projectId,
      credential: cert({
        projectId: firebaseCfg.projectId,
        clientEmail: firebaseCfg.clientEmail,
        privateKey: firebaseCfg.privateKey.replace(/\\n/g, '\n')
      })
    };
  }

  if (firebaseCfg.googleApplicationCredentials) {
    if (!fs.existsSync(firebaseCfg.googleApplicationCredentials)) {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS points to a missing file.');
    }
    return {
      mode: 'google-adc',
      projectId: firebaseCfg.projectId || undefined,
      credential: applicationDefault()
    };
  }

  return null;
}

/**
 * Initialize Firebase Admin SDK exactly once.
 * Supports full service-account credentials (enabling checkRevoked) or projectId-only
 * RS256 public-key ID token verification without exposing credentials.
 */
function ensureFirebaseAdminInitialized() {
  if (cachedStatus) {
    return { app: cachedApp, status: cachedStatus };
  }

  const firebaseCfg = config.firebase || {};
  const existingApps = getApps();
  if (existingApps.length > 0) {
    cachedApp = getApp();
    cachedStatus = cachedStatus || {
      initialized: true,
      tokenVerificationOperational: Boolean(firebaseCfg.projectId || cachedApp.options?.projectId),
      revocationCheckSupported: Boolean(cachedApp.options?.credential),
      credentialMode: cachedApp.options?.credential ? 'credential-configured' : 'project-id-only',
      projectIdConfigured: Boolean(firebaseCfg.projectId || cachedApp.options?.projectId),
      missingConfig: cachedApp.options?.credential
        ? []
        : ['GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON (needed only for checkRevoked=true)']
    };
    return { app: cachedApp, status: cachedStatus };
  }

  const serviceAccountSpec = resolveServiceAccountFromEnv(firebaseCfg);

  if (serviceAccountSpec) {
    cachedApp = initializeApp({
      credential: serviceAccountSpec.credential,
      ...(serviceAccountSpec.projectId ? { projectId: serviceAccountSpec.projectId } : {})
    });
    cachedStatus = {
      initialized: true,
      tokenVerificationOperational: true,
      revocationCheckSupported: true,
      credentialMode: serviceAccountSpec.mode,
      projectIdConfigured: Boolean(serviceAccountSpec.projectId),
      missingConfig: []
    };
    return { app: cachedApp, status: cachedStatus };
  }

  if (firebaseCfg.projectId) {
    // Public-key JWT verification mode: verifies RS256 signature, issuer, audience, exp, and UID
    // against Google's public certs; checkRevoked requires a service account credential.
    cachedApp = initializeApp({ projectId: firebaseCfg.projectId });
    cachedStatus = {
      initialized: true,
      tokenVerificationOperational: true,
      revocationCheckSupported: false,
      credentialMode: 'project-id-only',
      projectIdConfigured: true,
      missingConfig: [
        'GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON (optional for RS256 token verification; required for checkRevoked=true)'
      ]
    };
    return { app: cachedApp, status: cachedStatus };
  }

  cachedApp = null;
  cachedStatus = {
    initialized: false,
    tokenVerificationOperational: false,
    revocationCheckSupported: false,
    credentialMode: 'unconfigured',
    projectIdConfigured: false,
    missingConfig: ['FIREBASE_PROJECT_ID', 'GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON']
  };
  return { app: null, status: cachedStatus };
}

function getFirebaseAdminStatus() {
  const { status } = ensureFirebaseAdminInitialized();
  return { ...status };
}

function normalizeVerifyError(err) {
  const code = err?.code || '';
  if (code === 'auth/id-token-expired') {
    const out = new Error('Authentication token has expired.');
    out.httpStatus = 401;
    out.code = 'TOKEN_EXPIRED';
    return out;
  }
  if (code === 'auth/id-token-revoked') {
    const out = new Error('Authentication token has been revoked.');
    out.httpStatus = 401;
    out.code = 'TOKEN_REVOKED';
    return out;
  }
  const out = new Error('Invalid or unauthorized Firebase ID token.');
  out.httpStatus = 401;
  out.code = 'TOKEN_INVALID';
  return out;
}

/**
 * Cryptographically verify a Firebase ID token and return its decoded claims.
 */
async function verifyFirebaseIdToken(idToken, { checkRevoked = false } = {}) {
  const { app, status } = ensureFirebaseAdminInitialized();
  if (!app || !status.tokenVerificationOperational) {
    const err = new Error('Firebase authentication service is not configured.');
    err.httpStatus = 503;
    err.code = 'AUTH_SERVICE_UNCONFIGURED';
    throw err;
  }

  if (typeof idToken !== 'string' || !idToken.trim()) {
    const err = new Error('Bearer authentication token is required.');
    err.httpStatus = 401;
    err.code = 'AUTH_TOKEN_MISSING';
    throw err;
  }

  try {
    const shouldCheckRevoked = Boolean(
      status.revocationCheckSupported && (checkRevoked || config.firebase?.checkRevoked)
    );
    const decoded = await getAuth(app).verifyIdToken(idToken.trim(), shouldCheckRevoked);
    if (!decoded || typeof decoded.uid !== 'string' || !decoded.uid.trim()) {
      throw normalizeVerifyError({ code: 'auth/invalid-id-token' });
    }
    return decoded;
  } catch (err) {
    if (err.httpStatus) throw err;
    throw normalizeVerifyError(err);
  }
}

module.exports = {
  ensureFirebaseAdminInitialized,
  getFirebaseAdminStatus,
  verifyFirebaseIdToken
};
