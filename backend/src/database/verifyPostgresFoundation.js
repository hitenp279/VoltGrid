const assert = require('node:assert/strict');
const { query, withTransaction, verifyConnection, closePool } = require('./postgres');

const REQUIRED_TABLES = [
  'users',
  'stations',
  'station_slots',
  'ev_queue',
  'charging_sessions',
  'telemetry',
  'events',
  'activities',
  'schema_migrations'
];

async function verifyPostgresFoundation() {
  const conn = await verifyConnection();
  assert.equal(conn.ok, true, `PostgreSQL connection failed: ${conn.error}`);

  // 1. Verify all tables exist
  const tableRes = await query(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public'`
  );
  const existingTables = new Set(tableRes.rows.map((r) => r.tablename));
  for (const tbl of REQUIRED_TABLES) {
    assert.ok(existingTables.has(tbl), `Missing PostgreSQL table: ${tbl}`);
  }

  // 2. Verify Mumbai/Navi Mumbai station seed counts, ratings, and coordinates
  const stRes = await query(
    `SELECT id, name, city, area, is_demo_location, rating, latitude, longitude, max_power_kw
     FROM stations
     ORDER BY id`
  );
  assert.equal(stRes.rows.length, 4, `Expected 4 stations, found ${stRes.rows.length}`);
  for (const st of stRes.rows) {
    assert.equal(st.is_demo_location, true);
    assert.equal(st.rating, null, `Expected NULL rating for ${st.id}`);
    assert.equal(Number(st.max_power_kw), 60, `Expected max_power_kw = 60 for ${st.id}`);
    assert.ok(st.city === 'Mumbai, MH' || st.city === 'Navi Mumbai, MH', `Unexpected city ${st.city}`);
    assert.ok(Number.isFinite(st.latitude) && Number.isFinite(st.longitude));
  }

  // 3. Verify 30 bays total (including 4+ available 60 kW DC bays on station-02), 60 kW DC and 22 kW Type 2 AC ratings
  const slotRes = await query(
    `SELECT id, station_id, connector, connector_type, rated_power_kw, status
     FROM station_slots`
  );
  assert.equal(slotRes.rows.length, 30, `Expected 30 bays, found ${slotRes.rows.length}`);
  const st2AvailDc = slotRes.rows.filter(
    (sl) => sl.station_id === 'station-02' && sl.connector_type === 'CCS2' && Number(sl.rated_power_kw) >= 60 && sl.status === 'AVAILABLE'
  );
  assert.ok(st2AvailDc.length >= 4, `Expected >= 4 available 60kW CCS2 bays on station-02, found ${st2AvailDc.length}`);
  for (const sl of slotRes.rows) {
    if (sl.connector_type === 'CCS2' || sl.connector_type === 'CHAdeMO') {
      assert.equal(Number(sl.rated_power_kw), 60);
      assert.ok(sl.connector.includes('60kW'));
    } else {
      assert.equal(sl.connector_type, 'Type 2');
      assert.equal(Number(sl.rated_power_kw), 22);
      assert.ok(sl.connector.includes('22kW'));
    }
  }

  // 4. Verify FK + CHECK + multi-session + duplicate-active-bay rejection cleanly inside rolled-back SAVEPOINT checks
  try {
    await withTransaction(async (client) => {
      // A) Reject invalid role CHECK
      await client.query('SAVEPOINT sp_role');
      await assert.rejects(
        client.query(`INSERT INTO users (uid, email, role) VALUES ('u-bad', 'bad@voltgrid.test', 'superadmin')`),
        (err) => err.code === '23514'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_role');

      // B) Reject SoC out of range or target <= start
      await client.query('SAVEPOINT sp_soc');
      await assert.rejects(
        client.query(`
          INSERT INTO charging_sessions (
            station_id, slot_id, vehicle_name, start_soc_pct, battery_pct, target_pct,
            nominal_power_kw, current_power_kw, priority, departure_time, connector, status, is_active
          ) VALUES (
            'station-01', 'BAY-03', 'Test EV', 80, 80, 60,
            60, 60, 'NORMAL', '08:00 AM', 'CCS2 60kW', 'CHARGING', TRUE
          )
        `),
        (err) => err.code === '23514'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_soc');

      // C) Reject negative power
      await client.query('SAVEPOINT sp_power');
      await assert.rejects(
        client.query(`
          INSERT INTO charging_sessions (
            station_id, slot_id, vehicle_name, start_soc_pct, battery_pct, target_pct,
            nominal_power_kw, current_power_kw, priority, departure_time, connector, status, is_active
          ) VALUES (
            'station-01', 'BAY-03', 'Test EV', 20, 20, 80,
            -10, 60, 'NORMAL', '08:00 AM', 'CCS2 60kW', 'CHARGING', TRUE
          )
        `),
        (err) => err.code === '23514'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_power');

      // D) Reject non-existent bay FK
      await client.query('SAVEPOINT sp_fk');
      await assert.rejects(
        client.query(`
          INSERT INTO charging_sessions (
            station_id, slot_id, vehicle_name, start_soc_pct, battery_pct, target_pct,
            nominal_power_kw, current_power_kw, priority, departure_time, connector, status, is_active
          ) VALUES (
            'station-01', 'BAY-99', 'Test EV', 20, 20, 80,
            60, 60, 'NORMAL', '08:00 AM', 'CCS2 60kW', 'CHARGING', TRUE
          )
        `),
        (err) => err.code === '23503'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_fk');

      // E) Allow TWO concurrent active sessions on different bays
      await client.query(`
        INSERT INTO charging_sessions (
          station_id, slot_id, vehicle_name, start_soc_pct, battery_pct, target_pct,
          nominal_power_kw, current_power_kw, priority, departure_time, connector, status, is_active
        ) VALUES
          ('station-01', 'BAY-03', 'Tata Motors Nexon EV (45 kWh)', 20, 20, 80, 60, 60, 'NORMAL', '08:00 AM', 'CCS2 60kW', 'CHARGING', TRUE),
          ('station-02', 'BAY-01', 'Hyundai IONIQ 5 (72.6 kWh RWD)', 30, 30, 85, 60, 60, 'HIGH', '09:00 AM', 'CCS2 60kW', 'CHARGING', TRUE)
      `);

      // F) Reject DUPLICATE active session on the same bay (station-01 BAY-03)
      await client.query('SAVEPOINT sp_dup');
      await assert.rejects(
        client.query(`
          INSERT INTO charging_sessions (
            station_id, slot_id, vehicle_name, start_soc_pct, battery_pct, target_pct,
            nominal_power_kw, current_power_kw, priority, departure_time, connector, status, is_active
          ) VALUES (
            'station-01', 'BAY-03', 'Duplicate EV', 25, 25, 80,
            60, 60, 'NORMAL', '10:00 AM', 'CCS2 60kW', 'CHARGING', TRUE
          )
        `),
        (err) => err.code === '23505'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_dup');

      // G) Verify deleting an unreferenced test bay nullifies ONLY ev_queue.slot_id while keeping station_id NOT NULL
      await client.query(`
        INSERT INTO station_slots (id, station_id, connector, connector_type, rated_power_kw, status)
        VALUES ('BAY-TMP', 'station-04', 'CCS2 60kW', 'CCS2', 60, 'AVAILABLE')
      `);
      await client.query(`
        INSERT INTO ev_queue (
          id, station_id, slot_id, vehicle_name, battery_pct, target_pct,
          departure_time, priority, nominal_power_kw, current_power_kw, throttled, status, connector
        ) VALUES (
          'EV_TMP', 'station-04', 'BAY-TMP', 'Temp EV', 40, 80,
          '09:00 PM', 'FLEXIBLE', 60, 60, FALSE, 'CHARGING', 'CCS2 60kW'
        )
      `);
      await client.query(`DELETE FROM station_slots WHERE station_id = 'station-04' AND id = 'BAY-TMP'`);
      const qCheck = await client.query(`SELECT station_id, slot_id FROM ev_queue WHERE id = 'EV_TMP'`);
      assert.equal(qCheck.rows[0].station_id, 'station-04');
      assert.equal(qCheck.rows[0].slot_id, null);

      // Deliberately roll back test transaction so seeded demo state stays pristine
      throw new Error('__ROLLBACK_TEST_ONLY__');
    });
  } catch (err) {
    if (err.message !== '__ROLLBACK_TEST_ONLY__') {
      throw err;
    }
  }

  return {
    database: conn.database,
    tablesVerified: REQUIRED_TABLES.length,
    stationsVerified: stRes.rows.length,
    baysVerified: slotRes.rows.length
  };
}

if (require.main === module) {
  verifyPostgresFoundation()
    .then(async (summary) => {
      console.log('POSTGRES_STAGE1_VERIFICATION_PASSED:', summary);
      await closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('POSTGRES_STAGE1_VERIFICATION_FAILED:', err.message);
      await closePool().catch(() => {});
      process.exit(1);
    });
}

module.exports = {
  verifyPostgresFoundation
};
