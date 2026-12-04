const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const app = require('../server');
const { query, withTransaction } = require('../src/database/postgres');
const telemetrySimulator = require('../src/services/telemetrySimulator');
const { createRequireAuth } = require('../src/middleware/auth');
const {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson
} = require('./helpers/firebaseTestAuth');

function createForgedRsaJwt({ uid, projectId = 'major-project-user', expOffsetSeconds = 3600 } = {}) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'forged-kid-2d' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      auth_time: now - 5,
      user_id: uid,
      sub: uid,
      iat: now,
      exp: now + expOffsetSeconds,
      email: 'forged@voltgrid.test'
    })
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
  return `${unsigned}.${sig}`;
}

async function runStage2dTests() {
  const testStartIso = new Date().toISOString();
  const suffix = Date.now();
  const createdFirebaseUsers = [];
  const createdSessionIds = [];
  let serverInfo = null;

  try {
    const userA = await createFirebaseTestUser({
      email: `stage2d-a-${suffix}@voltgrid.test`,
      name: 'Stage 2D Driver A',
      role: 'user',
      syncPostgres: true
    });
    const userB = await createFirebaseTestUser({
      email: `stage2d-b-${suffix}@voltgrid.test`,
      name: 'Stage 2D Driver B',
      role: 'user',
      syncPostgres: true
    });
    const unknownUidUser = await createFirebaseTestUser({
      email: `stage2d-unknown-${suffix}@voltgrid.test`,
      name: 'Stage 2D Unsynced',
      syncPostgres: false
    });
    const adminUser = await createFirebaseTestUser({
      email: `stage2d-admin-${suffix}@voltgrid.test`,
      name: 'Stage 2D Admin',
      role: 'admin',
      syncPostgres: true
    });
    createdFirebaseUsers.push(userA, userB, unknownUidUser, adminUser);

    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    // ------------------------------------------------------------------
    // 1. Health check & operational Firebase Admin status
    // ------------------------------------------------------------------
    const health = await httpJson(baseUrl, '/');
    assert.equal(health.status, 200);
    assert.equal(health.body.auth.provider, 'firebase-admin');
    assert.equal(health.body.auth.tokenVerificationOperational, true);
    assert.equal(health.body.auth.projectIdConfigured, true);

    // ------------------------------------------------------------------
    // 2. Public / Guest endpoints remain accessible without tokens
    // ------------------------------------------------------------------
    for (const pubPath of ['/api/stations', '/api/stations/station-01', '/api/telemetry', '/api/telemetry/feeders', '/api/telemetry/history']) {
      const res = await httpJson(baseUrl, pubPath);
      assert.equal(res.status, 200, `Public route ${pubPath} must return 200 for guests`);
    }

    // ------------------------------------------------------------------
    // 3. Authentication failures (missing, bad header, blank, malformed, forged RSA, expired/revoked middleware handling)
    // ------------------------------------------------------------------
    for (const [method, path] of [
      ['GET', '/api/sessions/history'],
      ['GET', '/api/sessions/active'],
      ['PUT', '/api/sessions/active'],
      ['POST', '/api/sessions/start'],
      ['POST', '/api/sessions/stop'],
      ['GET', '/api/users/me'],
      ['GET', `/api/users/profile/${userA.uid}`],
      ['POST', '/api/users/profile'],
      ['POST', '/api/stations/station-01/slots/BAY-03/session'],
      ['POST', '/api/stations/station-01/slots/BAY-03/stop'],
      ['POST', '/api/telemetry/stress'],
      ['GET', '/api/ev-queue'],
      ['POST', '/api/ev-queue/throttle'],
      ['GET', '/api/events'],
      ['POST', '/api/events']
    ]) {
      const noAuth = await httpJson(baseUrl, path, { method, body: method === 'GET' ? null : {} });
      assert.equal(noAuth.status, 401, `Guest ${method} ${path} must return 401, got ${noAuth.status}`);
    }

    const basicHeader = await httpJson(baseUrl, '/api/sessions/history', {
      headers: { Authorization: 'Basic dXNlcjpwYXNz' }
    });
    assert.equal(basicHeader.status, 401);
    assert.equal(basicHeader.body.code, 'AUTH_HEADER_INVALID');

    const blankBearer = await httpJson(baseUrl, '/api/sessions/history', {
      headers: { Authorization: 'Bearer    ' }
    });
    assert.equal(blankBearer.status, 401);
    assert.ok(
      blankBearer.body.code === 'AUTH_TOKEN_MISSING' || blankBearer.body.code === 'AUTH_HEADER_INVALID',
      `Blank bearer must return missing/invalid auth code, got ${blankBearer.body.code}`
    );

    const malformedJwt = await httpJson(baseUrl, '/api/sessions/history', {
      token: 'not.a.valid-firebase-token'
    });
    assert.equal(malformedJwt.status, 401);
    assert.equal(malformedJwt.body.code, 'TOKEN_INVALID');

    const forgedToken = createForgedRsaJwt({ uid: adminUser.uid });
    const forgedAttempt = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: forgedToken,
      body: { enabled: true }
    });
    assert.equal(forgedAttempt.status, 401, 'Forged self-signed RS256 JWT must be rejected');
    assert.equal(forgedAttempt.body.code, 'TOKEN_INVALID');

    // Verify expired/revoked middleware error mapping directly via createRequireAuth factory
    for (const [code, expectedCode] of [
      ['auth/id-token-expired', 'TOKEN_EXPIRED'],
      ['auth/id-token-revoked', 'TOKEN_REVOKED']
    ]) {
      const mw = createRequireAuth({
        verifyToken: async () => {
          const err = new Error(`Simulated ${code}`);
          err.httpStatus = 401;
          err.code = expectedCode;
          throw err;
        }
      });
      let statusSent = null;
      let jsonSent = null;
      await mw(
        { headers: { authorization: 'Bearer test-token' } },
        {
          status(s) {
            statusSent = s;
            return {
              json(body) {
                jsonSent = body;
              }
            };
          }
        },
        () => {
          throw new Error('next() must not run for rejected token');
        }
      );
      assert.equal(statusSent, 401);
      assert.equal(jsonSent.code, expectedCode);
    }

    // ------------------------------------------------------------------
    // 4. Unknown Firebase UID (valid Firebase token, not yet in PostgreSQL users table)
    // ------------------------------------------------------------------
    const unknownMe = await httpJson(baseUrl, '/api/users/me', { token: unknownUidUser.idToken });
    assert.equal(unknownMe.status, 404);
    assert.equal(unknownMe.body.code, 'USER_PROFILE_MISSING');

    const unknownHist = await httpJson(baseUrl, '/api/sessions/history', { token: unknownUidUser.idToken });
    assert.equal(unknownHist.status, 200);
    assert.deepEqual(unknownHist.body, [], 'Unknown/new user must receive empty history array');

    const unknownStart = await httpJson(baseUrl, '/api/sessions/start', {
      method: 'POST',
      token: unknownUidUser.idToken,
      body: { stationId: 'station-01', slotId: 'BAY-03', vehicleName: 'NoProfile EV', priority: 'NORMAL' }
    });
    assert.equal(unknownStart.status, 404);
    assert.equal(unknownStart.body.code, 'USER_PROFILE_MISSING');

    const unknownAdmin = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: unknownUidUser.idToken,
      body: { enabled: true }
    });
    assert.equal(unknownAdmin.status, 403);
    assert.equal(unknownAdmin.body.code, 'ADMIN_REQUIRED');

    // Profile sync creates safe 'user' row cleanly for Unknown Firebase UID
    const unknownSync = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: unknownUidUser.idToken,
      body: { name: 'Stage 2D Synced Driver', email: unknownUidUser.email }
    });
    assert.equal(unknownSync.status, 200);
    assert.equal(unknownSync.body.uid, unknownUidUser.uid);
    assert.equal(unknownSync.body.role, 'user');

    // ------------------------------------------------------------------
    // 5. Role Authorization & Self-Promotion Blocking
    // ------------------------------------------------------------------
    for (const [method, path, body] of [
      ['POST', '/api/telemetry/stress', { enabled: true }],
      ['GET', '/api/ev-queue', null],
      ['POST', '/api/ev-queue/throttle', { queueId: 'EV_BAY_02', action: 'THROTTLE' }],
      ['GET', '/api/events', null],
      ['GET', '/api/activities', null],
      ['POST', '/api/activities', { description: 'Unauthorized admin activity' }]
    ]) {
      const denied = await httpJson(baseUrl, path, { method, token: userA.idToken, body });
      assert.equal(denied.status, 403, `Normal user ${method} ${path} must receive 403, got ${denied.status}`);
      assert.equal(denied.body.code, 'ADMIN_REQUIRED');
    }

    // Normal user trying to self-promote or access/modify another user's profile -> 403
    const promoRes = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: userA.idToken,
      body: { name: 'Driver A', email: userA.email, role: 'admin' }
    });
    assert.equal(promoRes.status, 403);
    assert.equal(promoRes.body.code, 'ADMIN_ROLE_FORBIDDEN');

    const crossProfileRead = await httpJson(baseUrl, `/api/users/profile/${userB.uid}`, { token: userA.idToken });
    assert.equal(crossProfileRead.status, 403);
    assert.equal(crossProfileRead.body.code, 'USER_ACCESS_FORBIDDEN');

    const crossProfileWrite = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: userA.idToken,
      body: { uid: userB.uid, name: 'Hijacked', email: userB.email }
    });
    assert.equal(crossProfileWrite.status, 403);
    assert.equal(crossProfileWrite.body.code, 'USER_UID_MISMATCH');

    // Admin retains access across routine sync & succeeds on admin endpoints
    const adminResync = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: adminUser.idToken,
      body: { name: 'Stage 2D Admin', email: adminUser.email, role: 'user' }
    });
    assert.equal(adminResync.status, 200);
    assert.equal(adminResync.body.role, 'admin');

    const adminQueue = await httpJson(baseUrl, '/api/ev-queue', { token: adminUser.idToken });
    assert.equal(adminQueue.status, 200);
    const adminEvents = await httpJson(baseUrl, '/api/events', { token: adminUser.idToken });
    assert.equal(adminEvents.status, 200);
    const adminStressOn = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: adminUser.idToken,
      body: { enabled: true }
    });
    assert.equal(adminStressOn.status, 200);
    const adminStressOff = await httpJson(baseUrl, '/api/telemetry/stress', {
      method: 'POST',
      token: adminUser.idToken,
      body: { enabled: false }
    });
    assert.equal(adminStressOff.status, 200);

    // ------------------------------------------------------------------
    // 6. Session & History Ownership Isolation (User A vs User B)
    // ------------------------------------------------------------------
    const startA = await httpJson(baseUrl, '/api/sessions/start', {
      method: 'POST',
      token: userA.idToken,
      body: {
        stationId: 'station-02',
        slotId: 'BAY-05',
        vehicleName: 'Stage2D DriverA EV',
        priority: 'NORMAL',
        startSocPct: 30,
        targetPct: 80,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(startA.status, 200);
    createdSessionIds.push(startA.body.sessionId);

    const startB = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-06/session', {
      method: 'POST',
      token: userB.idToken,
      body: {
        vehicleName: 'Stage2D DriverB EV',
        priority: 'FLEXIBLE',
        startSocPct: 40,
        targetPct: 85,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(startB.status, 200);
    createdSessionIds.push(startB.body.sessionId);

    // User A sees ONLY User A active session
    const activeA = await httpJson(baseUrl, '/api/sessions/active', { token: userA.idToken });
    assert.equal(activeA.status, 200);
    assert.equal(activeA.body.userUid, userA.uid);
    assert.equal(activeA.body.slotId, 'BAY-05');

    // User A cannot spoof ?userUid=userB or inspect User B's ?sessionId
    const spoofActiveUid = await httpJson(baseUrl, `/api/sessions/active?userUid=${encodeURIComponent(userB.uid)}`, {
      token: userA.idToken
    });
    assert.equal(spoofActiveUid.status, 403);
    const probeSessB = await httpJson(baseUrl, `/api/sessions/active?sessionId=${encodeURIComponent(startB.body.sessionId)}`, {
      token: userA.idToken
    });
    assert.equal(probeSessB.status, 403);
    assert.equal(probeSessB.body.code, 'SESSION_OWNERSHIP_FORBIDDEN');

    // User A cannot update, stop, or finalize User B's session
    const putHijackB = await httpJson(baseUrl, '/api/sessions/active', {
      method: 'PUT',
      token: userA.idToken,
      body: { sessionId: startB.body.sessionId, batteryPct: 80 }
    });
    assert.equal(putHijackB.status, 403);

    const stopHijackB1 = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-06/stop', {
      method: 'POST',
      token: userA.idToken
    });
    assert.equal(stopHijackB1.status, 403);
    assert.equal(stopHijackB1.body.code, 'SESSION_OWNERSHIP_FORBIDDEN');

    const stopHijackB2 = await httpJson(baseUrl, '/api/sessions/stop', {
      method: 'POST',
      token: userA.idToken,
      body: { sessionId: startB.body.sessionId }
    });
    assert.equal(stopHijackB2.status, 403);
    assert.equal(stopHijackB2.body.code, 'SESSION_OWNERSHIP_FORBIDDEN');

    // Both owners stop their own sessions cleanly
    const stopOwnA = await httpJson(baseUrl, '/api/sessions/stop', {
      method: 'POST',
      token: userA.idToken,
      body: { stationId: 'station-02', slotId: 'BAY-05', status: 'STOPPED' }
    });
    assert.equal(stopOwnA.status, 200);
    assert.equal(stopOwnA.body.sessionStatus, 'STOPPED');

    const stopOwnB = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-06/stop', {
      method: 'POST',
      token: userB.idToken,
      body: { status: 'COMPLETED' }
    });
    assert.equal(stopOwnB.status, 200);
    assert.equal(stopOwnB.body.sessionStatus, 'COMPLETED');

    // Verify User A history contains ONLY User A sessions, User B history ONLY User B sessions
    const histA = await httpJson(baseUrl, '/api/sessions/history', { token: userA.idToken });
    assert.equal(histA.status, 200);
    assert.equal(histA.body.length, 1);
    assert.equal(histA.body[0].vehicle, 'Stage2D DriverA EV');
    assert.equal(histA.body[0].status, 'STOPPED');

    const histB = await httpJson(baseUrl, '/api/sessions/history', { token: userB.idToken });
    assert.equal(histB.status, 200);
    assert.equal(histB.body.length, 1);
    assert.equal(histB.body[0].vehicle, 'Stage2D DriverB EV');
    assert.equal(histB.body[0].status, 'COMPLETED');

    const spoofHist = await httpJson(baseUrl, `/api/sessions/history?userUid=${encodeURIComponent(userA.uid)}`, {
      token: userB.idToken
    });
    assert.equal(spoofHist.status, 403);
    assert.equal(spoofHist.body.code, 'USER_UID_MISMATCH');

    console.log('STAGE2D_AUTH_TESTS_PASSED: Token verification, RBAC, anti-elevation & session ownership verified.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        if (createdSessionIds.length > 0) {
          await client.query(`DELETE FROM charging_sessions WHERE id = ANY($1::uuid[])`, [createdSessionIds]);
        }
        if (createdFirebaseUsers.length > 0) {
          await client.query(
            `DELETE FROM users WHERE uid = ANY($1::text[])`,
            [createdFirebaseUsers.map((u) => u.uid)]
          );
        }
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
        for (const slot of ['BAY-05', 'BAY-06']) {
          await client.query(
            `UPDATE station_slots
             SET status = 'AVAILABLE', vehicle = NULL, battery_pct = NULL, allocated_power_kw = 0, priority = NULL, departure_time = NULL
             WHERE station_id = 'station-02' AND id = $1`,
            [slot]
          );
          await client.query(
            `DELETE FROM ev_queue WHERE station_id = 'station-02' AND slot_id = $1`,
            [slot]
          );
        }
        await client.query(
          `UPDATE stations
           SET available_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'AVAILABLE'),
               occupied_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'OCCUPIED'),
               maintenance_slots = (SELECT COUNT(*)::int FROM station_slots WHERE station_id = stations.id AND status = 'MAINTENANCE')`
        );
      });
      telemetrySimulator.isStressSimulated = false;
    } catch (cleanupErr) {
      console.error('Warning during Stage 2D test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage2dTests().catch((err) => {
  console.error('❌ Stage 2D auth tests failed:', err);
  process.exit(1);
});
