-- Stage 2C.3 Additive Migration: 400A simulated feeder default and station-02 multi-EV bay expansion.
-- Strictly additive: never drops tables, never deletes existing records, never rewrites historical telemetry.

ALTER TABLE telemetry
  ALTER COLUMN feeder_limit_a SET DEFAULT 400;

DO $$
DECLARE
  v_station_exists BOOLEAN;
  v_avail_60kw_dc INTEGER;
  v_needed INTEGER;
  v_next_num INTEGER := 7;
  v_candidate_id TEXT;
  v_added INTEGER := 0;
BEGIN
  SELECT EXISTS(SELECT 1 FROM stations WHERE id = 'station-02') INTO v_station_exists;
  IF NOT v_station_exists THEN
    RETURN;
  END IF;

  -- Count genuinely AVAILABLE 60kW DC bays on station-02 (SCADA-NODE-08) while preserving all existing bays and sessions.
  SELECT COUNT(*)::int
    INTO v_avail_60kw_dc
    FROM station_slots
   WHERE station_id = 'station-02'
     AND connector_type IN ('CCS2', 'CHAdeMO')
     AND rated_power_kw >= 60
     AND status = 'AVAILABLE';

  v_needed := GREATEST(0, 4 - v_avail_60kw_dc);

  WHILE v_added < v_needed AND v_next_num <= 99 LOOP
    v_candidate_id := format('BAY-%s', LPAD(v_next_num::text, 2, '0'));
    IF NOT EXISTS (
      SELECT 1 FROM station_slots WHERE station_id = 'station-02' AND id = v_candidate_id
    ) THEN
      INSERT INTO station_slots (
        id, station_id, connector, connector_type, rated_power_kw,
        status, vehicle, battery_pct, allocated_power_kw, priority, departure_time
      ) VALUES (
        v_candidate_id, 'station-02', 'CCS2 60kW', 'CCS2', 60,
        'AVAILABLE', NULL, NULL, 0, NULL, NULL
      );
      v_added := v_added + 1;
    END IF;
    v_next_num := v_next_num + 1;
  END LOOP;

  -- Recalculate station-02 slot counters consistently without altering existing occupied bays or active sessions.
  UPDATE stations
  SET available_slots = (
        SELECT COUNT(*)::int FROM station_slots
        WHERE station_id = 'station-02' AND status = 'AVAILABLE'
      ),
      occupied_slots = (
        SELECT COUNT(*)::int FROM station_slots
        WHERE station_id = 'station-02' AND status = 'OCCUPIED'
      ),
      maintenance_slots = (
        SELECT COUNT(*)::int FROM station_slots
        WHERE station_id = 'station-02' AND status = 'MAINTENANCE'
      ),
      total_slots = (
        SELECT COUNT(*)::int FROM station_slots
        WHERE station_id = 'station-02'
      ),
      updated_at = NOW()
  WHERE id = 'station-02';
END $$;
