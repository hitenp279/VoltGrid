-- Stage 2C Additive Migration: Support PAUSED session state, minimum viable power, and feeder telemetry metrics.
-- Strictly additive: never drops tables or deletes existing data.

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'charging_sessions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%PAUSED%'
  LOOP
    EXECUTE format('ALTER TABLE charging_sessions DROP CONSTRAINT %I', v_conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'charging_sessions'::regclass
      AND conname = 'chk_charging_sessions_status'
  ) THEN
    ALTER TABLE charging_sessions
      ADD CONSTRAINT chk_charging_sessions_status
      CHECK (status IN ('CHARGING', 'THROTTLED', 'PAUSED', 'COMPLETED', 'STOPPED'));
  END IF;
END $$;

ALTER TABLE charging_sessions
  ADD COLUMN IF NOT EXISTS min_viable_power_kw NUMERIC(7, 2) CHECK (min_viable_power_kw IS NULL OR min_viable_power_kw >= 0),
  ADD COLUMN IF NOT EXISTS pause_reason TEXT;

ALTER TABLE telemetry
  ADD COLUMN IF NOT EXISTS substation_id TEXT,
  ADD COLUMN IF NOT EXISTS feeder_current_a NUMERIC(7, 2) CHECK (feeder_current_a IS NULL OR feeder_current_a >= 0),
  ADD COLUMN IF NOT EXISTS headroom_a NUMERIC(7, 2) CHECK (headroom_a IS NULL OR headroom_a >= 0),
  ADD COLUMN IF NOT EXISTS overload_a NUMERIC(7, 2) CHECK (overload_a IS NULL OR overload_a >= 0),
  ADD COLUMN IF NOT EXISTS aggregate_demand_kw NUMERIC(9, 2) CHECK (aggregate_demand_kw IS NULL OR aggregate_demand_kw >= 0),
  ADD COLUMN IF NOT EXISTS aggregate_allocated_kw NUMERIC(9, 2) CHECK (aggregate_allocated_kw IS NULL OR aggregate_allocated_kw >= 0),
  ADD COLUMN IF NOT EXISTS aggregate_delivered_kw NUMERIC(9, 2) CHECK (aggregate_delivered_kw IS NULL OR aggregate_delivered_kw >= 0);
