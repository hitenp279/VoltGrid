const fs = require('node:fs');
const path = require('node:path');
const { query } = require('../../src/database/postgres');

let cachedApiKey = null;

function resolveFirebaseWebApiKey() {
  if (cachedApiKey) return cachedApiKey;
  if (process.env.FIREBASE_WEB_API_KEY) {
    cachedApiKey = String(process.env.FIREBASE_WEB_API_KEY).trim();
    return cachedApiKey;
  }
  const frontendEnvPath = path.join(__dirname, '../../../frontend/.env');
  if (fs.existsSync(frontendEnvPath)) {
    const lines = fs.readFileSync(frontendEnvPath, 'utf8').split(/\r?\n/);
    const match = lines.find((line) => line.startsWith('VITE_FIREBASE_API_KEY='));
    if (match) {
      cachedApiKey = match.slice('VITE_FIREBASE_API_KEY='.length).trim();
      return cachedApiKey;
    }
  }
  throw new Error('Firebase Web API key unavailable in environment or frontend/.env for integration tests.');
}

async function createFirebaseTestUser({
  email = `vg-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@voltgrid.test`,
  password = 'VoltGridTestPass!2026',
  name = 'Test Driver',
  syncPostgres = true,
  role = 'user'
} = {}) {
  const apiKey = resolveFirebaseWebApiKey();
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      displayName: name,
      returnSecureToken: true
    })
  });
  const data = await res.json();
  if (!res.ok || !data?.localId || !data?.idToken) {
    throw new Error(`Failed to provision temporary Firebase Auth test user: ${data?.error?.message || res.status}`);
  }

  const user = {
    uid: data.localId,
    email,
    password,
    name,
    idToken: data.idToken,
    refreshToken: data.refreshToken || null
  };

  if (syncPostgres) {
    const targetRole = role === 'admin' ? 'admin' : 'user';
    await query(
      `INSERT INTO users (uid, name, email, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (uid) DO UPDATE
       SET name = EXCLUDED.name, email = EXCLUDED.email, role = EXCLUDED.role, updated_at = NOW()`,
      [user.uid, name, email, targetRole]
    );
  }

  return user;
}

async function deleteFirebaseTestUsers(testUsers = []) {
  let apiKey = null;
  try {
    apiKey = resolveFirebaseWebApiKey();
  } catch {
    return;
  }

  for (const user of testUsers) {
    if (!user?.idToken) continue;
    try {
      await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: user.idToken })
      });
    } catch {
      // Best-effort cleanup of throwaway Firebase Auth test account
    }
  }
}

async function httpJson(baseUrl, urlPath, { method = 'GET', body = null, token = null, headers = {} } = {}) {
  const reqHeaders = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...headers
  };
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: reqHeaders,
    body: body !== null ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

module.exports = {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson
};
