const assert = require('node:assert/strict');
const app = require('../server');
const { query, withTransaction } = require('../src/database/postgres');
const telemetrySimulator = require('../src/services/telemetrySimulator');
const {
  createFirebaseTestUser,
  deleteFirebaseTestUsers,
  httpJson
} = require('./helpers/firebaseTestAuth');

async function runUserSessionFkTests() {
  const testStartIso = new Date().toISOString();
  const suffix = Date.now();
  const createdSessionIds = [];
  const createdUserUids = [];
  const createdFirebaseUsers = [];
  let serverInfo = null;

  try {
    const existingFb = await createFirebaseTestUser({
      email: `existing-${suffix}@voltgrid.test`,
      name: 'Existing Driver',
      syncPostgres: false
    });
    const newFb = await createFirebaseTestUser({
      email: `new-${suffix}@voltgrid.test`,
      name: 'New Mumbai Driver',
      syncPostgres: false
    });
    const adminFb = await createFirebaseTestUser({
      email: `admin-${suffix}@voltgrid.test`,
      name: 'SCADA Lead Admin',
      syncPostgres: false
    });
    const promoFb = await createFirebaseTestUser({
      email: `promo-${suffix}@voltgrid.test`,
      name: 'Sneaky User',
      syncPostgres: false
    });
    const mismatchFb = await createFirebaseTestUser({
      email: `mismatch-${suffix}@voltgrid.test`,
      name: 'Mismatch Driver',
      syncPostgres: false
    });
    const missingFb = await createFirebaseTestUser({
      email: `missing-${suffix}@voltgrid.test`,
      name: 'Missing Profile Driver',
      syncPostgres: false
    });
    createdFirebaseUsers.push(existingFb, newFb, adminFb, promoFb, mismatchFb, missingFb);

    const existingUid = existingFb.uid;
    const newUid = newFb.uid;
    const adminUid = adminFb.uid;
    const promoUid = promoFb.uid;
    const mismatchUid = mismatchFb.uid;
    const missingUid = missingFb.uid;

    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    // Verify charging_sessions_user_uid_fkey remains strictly enforced in PostgreSQL
    const fkRes = await query(`
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'charging_sessions'::regclass
        AND conname = 'charging_sessions_user_uid_fkey'
        AND contype = 'f'
    `);
    assert.equal(fkRes.rows.length, 1, 'charging_sessions_user_uid_fkey must remain intact in PostgreSQL');

    // 1. Existing Firebase user with existing PostgreSQL profile -> preserves & starts/stops session
    createdUserUids.push(existingUid);
    await query(
      `INSERT INTO users (uid, name, email, role) VALUES ($1, $2, $3, 'user')`,
      [existingUid, 'Existing Driver', existingFb.email]
    );
    const existingSync = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: existingFb.idToken,
      body: { uid: existingUid, email: existingFb.email }
    });
    assert.equal(existingSync.status, 200);
    assert.equal(existingSync.body.name, 'Existing Driver', 'Routine sync omitting name must preserve existing name');
    assert.equal(existingSync.body.role, 'user');

    const startExisting = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/session', {
      method: 'POST',
      token: existingFb.idToken,
      body: {
        userUid: existingUid,
        vehicleName: 'Tata Nexon EV',
        priority: 'NORMAL',
        startSocPct: 40,
        targetPct: 80,
        vehicleMaxKw: 30,
        requestedPowerKw: 30
      }
    });
    assert.equal(startExisting.status, 200);
    assert.equal(startExisting.body.session.userUid, existingUid);
    createdSessionIds.push(startExisting.body.sessionId);

    const stopExisting = await httpJson(baseUrl, '/api/stations/station-01/slots/BAY-03/stop', {
      method: 'POST',
      token: existingFb.idToken,
      body: { status: 'STOPPED' }
    });
    assert.equal(stopExisting.status, 200);
    assert.equal(stopExisting.body.status, 'AVAILABLE');
    assert.equal(stopExisting.body.sessionStatus, 'STOPPED');

    // 2. Newly registered / restored user without PG profile -> sync then start charging session
    createdUserUids.push(newUid);
    const preSyncMissing = await httpJson(baseUrl, `/api/users/profile/${newUid}`, {
      token: newFb.idToken
    });
    assert.equal(preSyncMissing.status, 404);
    assert.equal(preSyncMissing.body.code, 'USER_PROFILE_MISSING');

    const newSync = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: newFb.idToken,
      body: { uid: newUid, name: 'New Mumbai Driver', email: newFb.email }
    });
    assert.equal(newSync.status, 200);
    assert.equal(newSync.body.uid, newUid);
    assert.equal(newSync.body.role, 'user');

    const startNew = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/session', {
      method: 'POST',
      token: newFb.idToken,
      body: {
        userUid: newUid,
        vehicleName: 'MG ZS EV',
        priority: 'FLEXIBLE',
        startSocPct: 35,
        targetPct: 85,
        vehicleMaxKw: 50,
        requestedPowerKw: 7.2
      }
    });
    assert.equal(startNew.status, 200);
    assert.equal(startNew.body.session.userUid, newUid);
    createdSessionIds.push(startNew.body.sessionId);

    // Confirm concurrent idempotent profile re-sync succeeds cleanly
    const [syncA, syncB] = await Promise.all([
      httpJson(baseUrl, '/api/users/profile', {
        method: 'POST',
        token: newFb.idToken,
        body: { uid: newUid, name: 'New Mumbai Driver', email: newFb.email }
      }),
      httpJson(baseUrl, '/api/users/profile', {
        method: 'POST',
        token: newFb.idToken,
        body: { uid: newUid, name: 'New Mumbai Driver', email: newFb.email }
      })
    ]);
    assert.equal(syncA.status, 200);
    assert.equal(syncB.status, 200);

    // 3. Existing PG admin role must NEVER be downgraded to 'user' on routine profile sync
    createdUserUids.push(adminUid);
    await query(
      `INSERT INTO users (uid, name, email, role) VALUES ($1, $2, $3, 'admin')`,
      [adminUid, 'SCADA Lead Admin', adminFb.email]
    );
    const adminSyncWithUserRole = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: adminFb.idToken,
      body: { uid: adminUid, name: 'SCADA Lead Admin', email: adminFb.email, role: 'user' }
    });
    assert.equal(adminSyncWithUserRole.status, 200);
    assert.equal(adminSyncWithUserRole.body.role, 'admin', 'Admin role must never be downgraded to user');

    const adminSyncNoRole = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: adminFb.idToken,
      body: { uid: adminUid, email: adminFb.email }
    });
    assert.equal(adminSyncNoRole.status, 200);
    assert.equal(adminSyncNoRole.body.role, 'admin');
    assert.equal(adminSyncNoRole.body.name, 'SCADA Lead Admin');

    // 4. Reject frontend self-promotion attempts to 'admin' for new & existing 'user' accounts
    const newAdminAttempt = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: promoFb.idToken,
      body: { uid: promoUid, name: 'Sneaky User', email: promoFb.email, role: 'admin' }
    });
    assert.equal(newAdminAttempt.status, 403);
    assert.equal(newAdminAttempt.body.code, 'ADMIN_ROLE_FORBIDDEN');
    const promoCheck = await query('SELECT uid FROM users WHERE uid = $1', [promoUid]);
    assert.equal(promoCheck.rows.length, 0, 'Rejected admin self-promotion must not create row');

    const existingUserPromoAttempt = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: newFb.idToken,
      body: { uid: newUid, name: 'New Mumbai Driver', email: newFb.email, role: 'admin' }
    });
    assert.equal(existingUserPromoAttempt.status, 403);
    assert.equal(existingUserPromoAttempt.body.code, 'ADMIN_ROLE_FORBIDDEN');
    const stillUserCheck = await query('SELECT role FROM users WHERE uid = $1', [newUid]);
    assert.equal(stillUserCheck.rows[0].role, 'user', 'Existing user must remain role=user after 403');

    // 5. UID mismatch (same email, case-insensitive, different UID) -> explicit 409 USER_UID_MISMATCH
    const mismatchRes = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: mismatchFb.idToken,
      body: { uid: mismatchUid, name: 'Mismatch Driver', email: existingFb.email.toUpperCase() }
    });
    assert.equal(mismatchRes.status, 409);
    assert.equal(mismatchRes.body.code, 'USER_UID_MISMATCH');

    // 6. Missing user profile when starting session -> explicit 404 USER_PROFILE_MISSING & zero bay/queue mutation
    const missingUserStart = await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
      method: 'POST',
      token: missingFb.idToken,
      body: {
        userUid: missingUid,
        vehicleName: 'Hyundai Kona EV',
        priority: 'NORMAL',
        startSocPct: 45,
        targetPct: 90,
        vehicleMaxKw: 50,
        requestedPowerKw: 50
      }
    });
    assert.equal(missingUserStart.status, 404);
    assert.equal(missingUserStart.body.code, 'USER_PROFILE_MISSING');
    assert.ok(!missingUserStart.body.error.includes('violates foreign key constraint'));

    const bayCheck = await query(
      `SELECT status FROM station_slots WHERE station_id = 'station-04' AND id = 'BAY-01'`
    );
    assert.equal(bayCheck.rows[0].status, 'AVAILABLE', 'Bay must stay AVAILABLE when userUid is missing');

    // 7. Spoofed UID, invalid email, invalid role & empty userUid rejections -> 403/400
    const spoofedBodyUid = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: existingFb.idToken,
      body: { uid: promoUid, email: promoFb.email }
    });
    assert.equal(spoofedBodyUid.status, 403);
    assert.equal(spoofedBodyUid.body.code, 'USER_UID_MISMATCH');

    const badEmail = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: newFb.idToken,
      body: { uid: newUid, email: 'not-an-email' }
    });
    assert.equal(badEmail.status, 400);
    assert.equal(badEmail.body.code, 'INVALID_USER_PROFILE');

    const invalidRole = await httpJson(baseUrl, '/api/users/profile', {
      method: 'POST',
      token: existingFb.idToken,
      body: { uid: existingUid, email: existingFb.email, role: 'superadmin' }
    });
    assert.equal(invalidRole.status, 400);
    assert.equal(invalidRole.body.code, 'INVALID_ROLE');

    const blankUserUidSession = await httpJson(baseUrl, '/api/stations/station-04/slots/BAY-01/session', {
      method: 'POST',
      token: existingFb.idToken,
      body: { userUid: '   ', vehicleName: 'Whitespace EV' }
    });
    assert.equal(blankUserUidSession.status, 400);
    assert.equal(blankUserUidSession.body.code, 'INVALID_USER_UID');

    // 8. Stop newly created user session & verify full cleanup of bay/queue
    const stopNew = await httpJson(baseUrl, '/api/stations/station-02/slots/BAY-01/stop', {
      method: 'POST',
      token: newFb.idToken,
      body: { status: 'STOPPED' }
    });
    assert.equal(stopNew.status, 200);
    assert.equal(stopNew.body.status, 'AVAILABLE');
    assert.equal(stopNew.body.sessionStatus, 'STOPPED');

    console.log('USER_SESSION_FK_TESTS_PASSED: All user profile sync, role preservation, anti-elevation, UID mismatch & FK safety checks verified.');
  } finally {
    await deleteFirebaseTestUsers(createdFirebaseUsers);
    try {
      await withTransaction(async (client) => {
        if (createdSessionIds.length > 0) {
          await client.query(`DELETE FROM charging_sessions WHERE id = ANY($1::uuid[])`, [createdSessionIds]);
        }
        if (createdUserUids.length > 0) {
          await client.query(`DELETE FROM users WHERE uid = ANY($1::text[])`, [createdUserUids]);
        }
        await client.query(`DELETE FROM events WHERE occurred_at >= $1`, [testStartIso]);
        await client.query(`DELETE FROM telemetry WHERE recorded_at >= $1`, [testStartIso]);
      });
      telemetrySimulator.isStressSimulated = false;
    } catch (cleanupErr) {
      console.error('Warning during user-fk test cleanup:', cleanupErr.message);
    }

    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runUserSessionFkTests().catch((err) => {
  console.error('❌ User session FK tests failed:', err);
  process.exit(1);
});
