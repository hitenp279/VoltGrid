"""
VoltGrid Stage 4.1 — PostgreSQL Dataset & Telemetry Quality Audit.

Inspects existing PostgreSQL telemetry, sessions, stations, and slots without modifying any records
or printing credentials. Outputs a structured JSON audit to ml/artifacts/dataset_audit.json.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
import psycopg2

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_ENV = ROOT_DIR / "backend" / ".env"
ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"


def load_pg_params_from_env() -> dict:
    env_map = {}
    if BACKEND_ENV.exists():
        for line in BACKEND_ENV.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, val = stripped.split("=", 1)
            env_map[key.strip()] = val.strip()

    # Prefer explicit host/port/dbname/user/password parameters cleanly before DSN URI fallback
    if env_map.get("PGHOST") or os.environ.get("PGHOST"):
        return {
            "host": os.environ.get("PGHOST") or env_map.get("PGHOST", "localhost"),
            "port": int(os.environ.get("PGPORT") or env_map.get("PGPORT", "5432")),
            "dbname": os.environ.get("PGDATABASE") or env_map.get("PGDATABASE", "VoltGrid"),
            "user": os.environ.get("PGUSER") or env_map.get("PGUSER", "postgres"),
            "password": os.environ.get("PGPASSWORD") or env_map.get("PGPASSWORD", ""),
        }

    db_url = os.environ.get("DATABASE_URL") or env_map.get("DATABASE_URL")
    if db_url:
        return {"dsn": db_url}

    return {
        "host": "localhost",
        "port": 5432,
        "dbname": "VoltGrid",
        "user": "postgres",
        "password": "",
    }


def run_audit() -> dict:
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    params = load_pg_params_from_env()
    conn = psycopg2.connect(**params)
    conn.set_session(readonly=True)

    try:
        with conn.cursor() as cur:
            table_counts = {}
            for tbl in [
                "users",
                "stations",
                "station_slots",
                "ev_queue",
                "charging_sessions",
                "telemetry",
                "events",
                "activities",
            ]:
                cur.execute(f"SELECT COUNT(*)::int FROM {tbl}")
                table_counts[tbl] = cur.fetchone()[0]

            cur.execute(
                """
                SELECT
                  COALESCE(feeder_limit_a, -1)::float AS feeder_limit_a,
                  COUNT(*)::int AS row_count,
                  MIN(recorded_at) AS min_ts,
                  MAX(recorded_at) AS max_ts,
                  COUNT(DISTINCT recorded_at)::int AS distinct_ts,
                  COUNT(DISTINCT ROUND(COALESCE(feeder_current_a, current)::numeric, 2))::int AS distinct_currents,
                  MIN(COALESCE(feeder_current_a, current))::float AS min_current_a,
                  MAX(COALESCE(feeder_current_a, current))::float AS max_current_a,
                  ROUND(AVG(COALESCE(feeder_current_a, current))::numeric, 3)::float AS avg_current_a,
                  ROUND(STDDEV_POP(COALESCE(feeder_current_a, current))::numeric, 3)::float AS std_current_a,
                  COUNT(*) FILTER (WHERE COALESCE(feeder_current_a, current) = 0)::int AS zero_current_rows,
                  COUNT(*) FILTER (WHERE COALESCE(feeder_current_a, current) > 0)::int AS nonzero_current_rows,
                  MIN(voltage)::float AS min_voltage_v,
                  MAX(voltage)::float AS max_voltage_v,
                  MIN(temperature)::float AS min_temp_c,
                  MAX(temperature)::float AS max_temp_c,
                  COUNT(*) FILTER (
                    WHERE feeder_current_a IS NULL OR voltage IS NULL OR temperature IS NULL
                  )::int AS null_core_fields
                FROM telemetry
                GROUP BY COALESCE(feeder_limit_a, -1)
                ORDER BY min_ts
                """
            )
            regime_cols = [d[0] for d in cur.description]
            regimes = []
            for row in cur.fetchall():
                rec = dict(zip(regime_cols, row))
                rec["min_ts"] = rec["min_ts"].isoformat() if rec["min_ts"] else None
                rec["max_ts"] = rec["max_ts"].isoformat() if rec["max_ts"] else None
                regimes.append(rec)

            cur.execute(
                """
                WITH ordered AS (
                  SELECT
                    recorded_at,
                    COALESCE(feeder_limit_a, -1) AS lim,
                    EXTRACT(EPOCH FROM (recorded_at - LAG(recorded_at) OVER (ORDER BY recorded_at, id))) AS dt_sec
                  FROM telemetry
                )
                SELECT
                  COUNT(*)::int AS total_transitions,
                  ROUND(MIN(dt_sec)::numeric, 3)::float AS min_dt_sec,
                  ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY dt_sec)::numeric, 3)::float AS median_dt_sec,
                  ROUND(MAX(dt_sec)::numeric, 3)::float AS max_dt_sec,
                  COUNT(*) FILTER (WHERE dt_sec = 0)::int AS duplicate_timestamp_transitions,
                  COUNT(*) FILTER (WHERE dt_sec > 30)::int AS gaps_over_30s,
                  COUNT(*) FILTER (WHERE dt_sec > 300)::int AS gaps_over_5m
                FROM ordered
                WHERE dt_sec IS NOT NULL
                """
            )
            int_cols = [d[0] for d in cur.description]
            interval_stats = dict(zip(int_cols, cur.fetchone()))

            cur.execute(
                """
                SELECT status, COUNT(*)::int AS cnt,
                       COUNT(*) FILTER (WHERE spec_verification_status = 'DEMO_SEEDED')::int AS demo_seeded
                FROM charging_sessions
                GROUP BY status
                ORDER BY status
                """
            )
            session_summary = [
                {"status": r[0], "count": r[1], "demoSeededCount": r[2]}
                for r in cur.fetchall()
            ]

            # Inspect 1-minute bucket span in 400A regime
            cur.execute(
                """
                SELECT
                  COUNT(DISTINCT date_trunc('minute', recorded_at))::int AS distinct_minutes_400a,
                  COUNT(DISTINCT date_trunc('minute', recorded_at)) FILTER (
                    WHERE COALESCE(feeder_current_a, current) > 0
                  )::int AS active_minutes_400a
                FROM telemetry
                WHERE feeder_limit_a = 400
                """
            )
            span_row = cur.fetchone()

        reg400 = next((r for r in regimes if abs(r["feeder_limit_a"] - 400.0) < 0.01), None)
        zero_ratio_400 = (
            round(reg400["zero_current_rows"] / reg400["row_count"], 4)
            if reg400 and reg400["row_count"] > 0
            else 1.0
        )

        audit = {
            "auditedAt": datetime.now(timezone.utc).isoformat(),
            "dataClassification": "SIMULATED_TELEMETRY_NOT_PHYSICAL_HARDWARE",
            "tableCounts": table_counts,
            "telemetryRegimes": regimes,
            "intervalStats": interval_stats,
            "chargingSessionsSummary": session_summary,
            "regime400aMinuteCoverage": {
                "distinctMinutes": span_row[0],
                "activeNonZeroMinutes": span_row[1],
                "idleZeroCurrentFraction": zero_ratio_400,
            },
            "suitabilityAssessment": {
                "sufficientRawHistoryForStandaloneMultiDayTraining": False,
                "reasons": [
                    f"Legacy 28A regime ({regimes[0]['row_count'] if len(regimes) > 0 else 0} rows) uses incompatible feeder scale (28A) and has null core fields.",
                    f"400A regime spans only ~{span_row[0]} distinct minutes with {zero_ratio_400 * 100:.1f}% constant idle (0 A) observations and only {reg400['distinct_currents'] if reg400 else 0} distinct current values.",
                    "Short disconnected test bursts lack continuous multi-day diurnal EV hub patterns needed to train 5-minute and 15-minute ahead forecasts without memorizing constants."
                ],
                "mitigationStrategy": "Generate a reproducible 14-day (20,160 1-minute steps) synthetic training dataset governed by VoltGrid's exact 400A balanced three-phase electrical equations (DC_WATTS_PER_AMP=642.39, 30-75C thermal lag, 220A disturbance profiles), labelled explicitly as SIMULATED_SYNTHETIC, plus evaluate on PG 400A stream as an out-of-distribution sanity check."
            }
        }

        out_path = ARTIFACTS_DIR / "dataset_audit.json"
        out_path.write_text(json.dumps(audit, indent=2), encoding="utf-8")
        print(f"Dataset audit written to {out_path}")
        print(json.dumps(audit["regime400aMinuteCoverage"], indent=2))
        return audit
    finally:
        conn.close()


if __name__ == "__main__":
    run_audit()
