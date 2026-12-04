-- Stage 1 PostgreSQL 19.0 Initial Schema for VoltGrid
-- Strictly additive migration: never drops existing tables.

-- 1. Users (Firebase Auth UID preserved as primary key)
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'EV Driver',
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Stations
CREATE TABLE IF NOT EXISTS stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  area TEXT NOT NULL,
  location TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  is_demo_location BOOLEAN NOT NULL DEFAULT TRUE,
  latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude BETWEEN -90 AND 90)),
  longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude BETWEEN -180 AND 180)),
  distance_km NUMERIC(6, 2) CHECK (distance_km IS NULL OR distance_km >= 0),
  rating NUMERIC(3, 2) CHECK (rating IS NULL OR (rating BETWEEN 0 AND 5)),
  operator TEXT NOT NULL,
  total_slots INTEGER NOT NULL CHECK (total_slots >= 0),
  available_slots INTEGER NOT NULL CHECK (available_slots >= 0),
  occupied_slots INTEGER NOT NULL CHECK (occupied_slots >= 0),
  maintenance_slots INTEGER NOT NULL CHECK (maintenance_slots >= 0),
  max_power_kw NUMERIC(7, 2) NOT NULL CHECK (max_power_kw > 0),
  connector_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  pricing_per_kwh NUMERIC(8, 2) CHECK (pricing_per_kwh IS NULL OR pricing_per_kwh >= 0),
  status TEXT NOT NULL CHECK (status IN ('OPTIMAL', 'HIGH_LOAD', 'THROTTLED', 'OFFLINE')),
  substation_id TEXT NOT NULL,
  grid_zone TEXT NOT NULL,
  current_grid_demand TEXT NOT NULL CHECK (current_grid_demand IN ('NORMAL', 'HIGH', 'CRITICAL')),
  image TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (available_slots + occupied_slots + maintenance_slots <= total_slots)
);

CREATE INDEX IF NOT EXISTS idx_stations_city ON stations (city);
CREATE INDEX IF NOT EXISTS idx_stations_status ON stations (status);

-- 3. Station Slots (Bays)
CREATE TABLE IF NOT EXISTS station_slots (
  id TEXT NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  connector TEXT NOT NULL,
  connector_type TEXT NOT NULL CHECK (connector_type IN ('CCS2', 'Type 2', 'CHAdeMO')),
  rated_power_kw NUMERIC(7, 2) NOT NULL CHECK (rated_power_kw > 0),
  status TEXT NOT NULL CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'MAINTENANCE')),
  vehicle TEXT,
  battery_pct NUMERIC(5, 2) CHECK (battery_pct IS NULL OR (battery_pct BETWEEN 0 AND 100)),
  allocated_power_kw NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (allocated_power_kw >= 0),
  priority TEXT CHECK (priority IS NULL OR priority IN ('URGENT', 'HIGH', 'NORMAL', 'FLEXIBLE')),
  departure_time TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (station_id, id)
);

CREATE INDEX IF NOT EXISTS idx_station_slots_status ON station_slots (station_id, status);

-- 4. EV Priority Queue
-- station_id cascades when a station is deleted; deleting an individual bay sets only slot_id = NULL
CREATE TABLE IF NOT EXISTS ev_queue (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  slot_id TEXT,
  vehicle_name TEXT NOT NULL,
  license_plate TEXT,
  battery_pct NUMERIC(5, 2) NOT NULL CHECK (battery_pct BETWEEN 0 AND 100),
  target_pct NUMERIC(5, 2) NOT NULL CHECK (target_pct BETWEEN 0 AND 100 AND target_pct >= battery_pct),
  departure_time TEXT NOT NULL,
  time_remaining_minutes INTEGER CHECK (time_remaining_minutes IS NULL OR time_remaining_minutes >= 0),
  priority TEXT NOT NULL CHECK (priority IN ('URGENT', 'HIGH', 'NORMAL', 'FLEXIBLE')),
  priority_reason TEXT,
  nominal_power_kw NUMERIC(7, 2) NOT NULL CHECK (nominal_power_kw >= 0),
  current_power_kw NUMERIC(7, 2) NOT NULL CHECK (current_power_kw >= 0),
  throttled BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL CHECK (status IN ('CHARGING', 'FAST CHARGING', 'THROTTLED (GRID RELIEF)', 'QUEUED', 'COMPLETED')),
  connector TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_ev_queue_slot
    FOREIGN KEY (station_id, slot_id)
    REFERENCES station_slots(station_id, id)
    ON DELETE SET NULL (slot_id)
);

CREATE INDEX IF NOT EXISTS idx_ev_queue_station_priority ON ev_queue (station_id, priority);
CREATE INDEX IF NOT EXISTS idx_ev_queue_bay ON ev_queue (station_id, slot_id);

-- 5. Charging Sessions (supports concurrent active sessions; enforces max 1 active session per bay)
CREATE TABLE IF NOT EXISTS charging_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uid TEXT REFERENCES users(uid) ON DELETE SET NULL,
  station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE RESTRICT,
  slot_id TEXT NOT NULL,
  vehicle_id TEXT,
  vehicle_name TEXT NOT NULL,
  is_custom_vehicle BOOLEAN NOT NULL DEFAULT FALSE,
  spec_verification_status TEXT,
  battery_capacity_kwh NUMERIC(7, 2) CHECK (battery_capacity_kwh IS NULL OR battery_capacity_kwh > 0),
  start_soc_pct NUMERIC(5, 2) NOT NULL CHECK (start_soc_pct BETWEEN 0 AND 100),
  battery_pct NUMERIC(5, 2) NOT NULL CHECK (battery_pct BETWEEN 0 AND 100),
  target_pct NUMERIC(5, 2) NOT NULL CHECK (target_pct BETWEEN 0 AND 100 AND target_pct > start_soc_pct),
  energy_delivered_kwh NUMERIC(9, 3) NOT NULL DEFAULT 0 CHECK (energy_delivered_kwh >= 0),
  requested_power_kw NUMERIC(7, 2) CHECK (requested_power_kw IS NULL OR requested_power_kw >= 0),
  vehicle_max_kw NUMERIC(7, 2) CHECK (vehicle_max_kw IS NULL OR vehicle_max_kw >= 0),
  port_max_kw NUMERIC(7, 2) CHECK (port_max_kw IS NULL OR port_max_kw >= 0),
  grid_allocated_kw NUMERIC(7, 2) CHECK (grid_allocated_kw IS NULL OR grid_allocated_kw >= 0),
  nominal_power_kw NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (nominal_power_kw >= 0),
  current_power_kw NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (current_power_kw >= 0),
  priority TEXT NOT NULL CHECK (priority IN ('URGENT', 'HIGH', 'NORMAL', 'FLEXIBLE')),
  departure_time TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  estimated_minutes_remaining INTEGER CHECK (estimated_minutes_remaining IS NULL OR estimated_minutes_remaining >= 0),
  connector TEXT NOT NULL,
  pricing_per_kwh NUMERIC(8, 2) CHECK (pricing_per_kwh IS NULL OR pricing_per_kwh >= 0),
  cost_sofar NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cost_sofar >= 0),
  status TEXT NOT NULL CHECK (status IN ('CHARGING', 'THROTTLED', 'COMPLETED', 'STOPPED')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  CONSTRAINT fk_charging_sessions_bay
    FOREIGN KEY (station_id, slot_id)
    REFERENCES station_slots(station_id, id)
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_charging_sessions_active_bay
  ON charging_sessions (station_id, slot_id)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_charging_sessions_user_started
  ON charging_sessions (user_uid, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_charging_sessions_active_status
  ON charging_sessions (is_active, status);

-- 6. Telemetry Time-Series
CREATE TABLE IF NOT EXISTS telemetry (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  voltage NUMERIC(7, 2) NOT NULL CHECK (voltage >= 0),
  current NUMERIC(7, 2) NOT NULL CHECK (current >= 0),
  temperature NUMERIC(6, 2),
  action TEXT NOT NULL CHECK (action IN ('NORMAL', 'THROTTLE_POWER')),
  transformer_utilization NUMERIC(6, 2) NOT NULL CHECK (transformer_utilization >= 0),
  feeder_limit_a NUMERIC(6, 2) NOT NULL DEFAULT 28 CHECK (feeder_limit_a > 0),
  frequency NUMERIC(6, 3) CHECK (frequency IS NULL OR frequency >= 0),
  is_stress_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_recorded_at ON telemetry (recorded_at DESC);

-- 7. System & SCADA Events
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  display_time TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('CRITICAL', 'WARNING', 'SUCCESS', 'INFO')),
  source TEXT NOT NULL,
  message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_occurred_at ON events (occurred_at DESC);

-- 8. Activities Log
CREATE TABLE IF NOT EXISTS activities (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_created_at ON activities (created_at DESC);
