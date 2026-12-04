const { withTransaction, closePool } = require('./postgres');
const { runMigrations } = require('./migrate');
const { syncStationSlotCounts } = require('./sessionHelpers');
const {
  DEMO_STATIONS,
  DEMO_EV_QUEUE,
  DEMO_CHARGING_SESSIONS,
  DEMO_EVENTS
} = require('./postgresSeedData');

/**
 * Idempotently seed Mumbai / Navi Mumbai demo stations, 60 kW DC / 22 kW AC bays,
 * initial EV queue rows, matching active charging sessions, and baseline SCADA events into PostgreSQL.
 * Never drops tables or fabricates user accounts.
 */
async function seedPostgresDatabase() {
  await runMigrations();

  return withTransaction(async (client) => {
    let insertedStations = 0;
    let insertedSlots = 0;
    let insertedQueue = 0;
    let insertedSessions = 0;
    let insertedEvents = 0;

    for (const st of DEMO_STATIONS) {
      const stationRes = await client.query(
        `INSERT INTO stations (
          id, name, area, location, address, city, is_demo_location,
          latitude, longitude, distance_km, rating, operator,
          total_slots, available_slots, occupied_slots, maintenance_slots,
          max_power_kw, connector_types, pricing_per_kwh, status,
          substation_id, grid_zone, current_grid_demand, image
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12,
          $13, $14, $15, $16,
          $17, $18::jsonb, $19, $20,
          $21, $22, $23, $24
        )
        ON CONFLICT (id) DO NOTHING`,
        [
          st.id, st.name, st.area, st.location, st.address, st.city, st.is_demo_location,
          st.latitude, st.longitude, st.distance_km, st.rating, st.operator,
          st.total_slots, st.available_slots, st.occupied_slots, st.maintenance_slots,
          st.max_power_kw, JSON.stringify(st.connector_types), st.pricing_per_kwh, st.status,
          st.substation_id, st.grid_zone, st.current_grid_demand, st.image
        ]
      );
      insertedStations += stationRes.rowCount;

      let stationInsertedSlots = 0;
      for (const sl of st.slots) {
        const slotRes = await client.query(
          `INSERT INTO station_slots (
            id, station_id, connector, connector_type, rated_power_kw,
            status, vehicle, battery_pct, allocated_power_kw, priority, departure_time
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10, $11
          )
          ON CONFLICT (station_id, id) DO NOTHING`,
          [
            sl.id, st.id, sl.connector, sl.connector_type, sl.rated_power_kw,
            sl.status, sl.vehicle, sl.battery_pct, sl.allocated_power_kw, sl.priority, sl.departure_time
          ]
        );
        insertedSlots += slotRes.rowCount;
        stationInsertedSlots += slotRes.rowCount;
      }

      if (stationInsertedSlots > 0) {
        await syncStationSlotCounts(client, st.id);
      }
    }

    for (const q of DEMO_EV_QUEUE) {
      const qRes = await client.query(
        `INSERT INTO ev_queue (
          id, station_id, slot_id, vehicle_name, license_plate,
          battery_pct, target_pct, departure_time, time_remaining_minutes,
          priority, priority_reason, nominal_power_kw, current_power_kw,
          throttled, status, connector
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13,
          $14, $15, $16
        )
        ON CONFLICT (id) DO NOTHING`,
        [
          q.id, q.station_id, q.slot_id, q.vehicle_name, q.license_plate,
          q.battery_pct, q.target_pct, q.departure_time, q.time_remaining_minutes,
          q.priority, q.priority_reason, q.nominal_power_kw, q.current_power_kw,
          q.throttled, q.status, q.connector
        ]
      );
      insertedQueue += qRes.rowCount;
      // Align pre-Stage-2B queue rows whose seeded slot was never modified
      await client.query(
        `UPDATE ev_queue q
         SET vehicle_name = $1,
             battery_pct = $2,
             priority_reason = $3,
             updated_at = NOW()
         FROM station_slots ss
         WHERE q.id = $4
           AND ss.station_id = q.station_id
           AND ss.id = q.slot_id
           AND ss.status = 'OCCUPIED'
           AND ss.battery_pct = $2
           AND (q.battery_pct <> $2 OR q.vehicle_name <> $1)`,
        [q.vehicle_name, q.battery_pct, q.priority_reason, q.id]
      );
    }

    for (const s of DEMO_CHARGING_SESSIONS) {
      const sessRes = await client.query(
        `INSERT INTO charging_sessions (
          station_id, slot_id, vehicle_id, vehicle_name,
          is_custom_vehicle, spec_verification_status, battery_capacity_kwh,
          start_soc_pct, battery_pct, target_pct, energy_delivered_kwh,
          requested_power_kw, vehicle_max_kw, port_max_kw, grid_allocated_kw,
          nominal_power_kw, current_power_kw, priority, departure_time,
          duration_seconds, estimated_minutes_remaining, connector,
          pricing_per_kwh, cost_sofar, status, is_active
        )
        SELECT
          $1::text, $2::text, $3::text, $4::text,
          $5::boolean, $6::text, $7::numeric,
          $8::numeric, $9::numeric, $10::numeric, $11::numeric,
          $12::numeric, $13::numeric, $14::numeric, $15::numeric,
          $16::numeric, $17::numeric, $18::text, $19::text,
          $20::integer, $21::integer, $22::text,
          $23::numeric, $24::numeric, $25::text, $26::boolean
        WHERE EXISTS (
          SELECT 1 FROM station_slots ss
          WHERE ss.station_id = $1 AND ss.id = $2 AND ss.status = 'OCCUPIED'
        )
        ON CONFLICT (station_id, slot_id) WHERE is_active = TRUE DO NOTHING`,
        [
          s.station_id, s.slot_id, s.vehicle_id, s.vehicle_name,
          s.is_custom_vehicle, s.spec_verification_status, s.battery_capacity_kwh,
          s.start_soc_pct, s.battery_pct, s.target_pct, s.energy_delivered_kwh,
          s.requested_power_kw, s.vehicle_max_kw, s.port_max_kw, s.grid_allocated_kw,
          s.nominal_power_kw, s.current_power_kw, s.priority, s.departure_time,
          s.duration_seconds, s.estimated_minutes_remaining, s.connector,
          s.pricing_per_kwh, s.cost_sofar, s.status, s.is_active
        ]
      );
      insertedSessions += sessRes.rowCount;
    }

    for (const evt of DEMO_EVENTS) {
      const eRes = await client.query(
        `INSERT INTO events (id, display_time, type, source, message)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [evt.id, evt.display_time, evt.type, evt.source, evt.message]
      );
      insertedEvents += eRes.rowCount;
    }

    return { insertedStations, insertedSlots, insertedQueue, insertedSessions, insertedEvents };
  });
}

if (require.main === module) {
  seedPostgresDatabase()
    .then(async (counts) => {
      console.log('PostgreSQL demo seed complete:', counts);
      await closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('PostgreSQL seed failed:', err.message);
      await closePool().catch(() => {});
      process.exit(1);
    });
}

module.exports = {
  seedPostgresDatabase
};
