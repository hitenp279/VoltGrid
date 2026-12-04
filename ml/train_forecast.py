"""
VoltGrid Stage 4 — Reproducible ML Feeder Demand Forecasting Pipeline.

Trains, tunes, and chronologically evaluates regression models alongside persistence and
moving-average baselines to forecast feeder current demand 5 minutes and 15 minutes ahead
under VoltGrid's 400A balanced three-phase feeder envelope.

Outputs:
- ml/artifacts/model_h5.joblib
- ml/artifacts/model_h15.joblib
- ml/artifacts/model_metadata.json
- ml/artifacts/evaluation_comparison.csv
- ml/artifacts/plots/*.png
"""

from __future__ import annotations

import csv
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import psycopg2
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from audit_dataset import load_pg_params_from_env

MODEL_VERSION = "voltgrid-feeder-400a-v1.0.0"
RANDOM_SEED = 42
FEEDER_LIMIT_A = 400.0
DC_WATTS_PER_AMP = 642.39
PHASES = 3
PHASE_VOLTAGE_V = 230.0
STRESS_DISTURBANCE_A = 220.0
AMBIENT_TEMP_C = 30.0
WARN_TEMP_C = 60.0
CRIT_TEMP_C = 75.0
WARN_CURRENT_A = 320.0
CRIT_CURRENT_A = 380.0

ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"
PLOTS_DIR = ARTIFACTS_DIR / "plots"

FEATURE_COLUMNS = [
    "feeder_current_a",
    "voltage_v",
    "temperature_c",
    "utilization_pct",
    "is_stress_simulated",
    "hour_sin",
    "hour_cos",
    "dow_sin",
    "dow_cos",
    "is_weekend",
    "lag_1m",
    "lag_5m",
    "lag_15m",
    "lag_30m",
    "rolling_mean_5m",
    "rolling_mean_15m",
    "rolling_mean_60m",
    "rolling_std_15m",
    "delta_5m",
    "delta_15m",
]


def simulate_multiday_400a_series(days: int = 14, seed: int = RANDOM_SEED) -> pd.DataFrame:
    """
    Generate a reproducible 1-minute resolution multi-day synthetic dataset governed by
    VoltGrid's exact 400A three-phase model (SIMULATED_SYNTHETIC, not physical sensor telemetry).
    """
    rng = np.random.default_rng(seed)
    n_steps = days * 24 * 60
    start_ts = datetime(2026, 11, 19, 0, 0, tzinfo=timezone.utc)
    timestamps = [start_ts + timedelta(minutes=i) for i in range(n_steps)]

    # Simulate realistic stochastic EV sessions (ARRIVALS / DURATIONS / POWER TIERS) on SCADA-NODE-08
    # Diurnal arrival rate curves (Mumbai commercial + commuter charging peaks)
    sessions_active = []  # list of [remaining_min, target_kw, priority]
    rows = []

    temp_c = AMBIENT_TEMP_C
    stress_remaining_min = 0
    background_drift_kw = 0.0

    for step, ts in enumerate(timestamps):
        hour = ts.hour + ts.minute / 60.0
        dow = ts.weekday()
        is_weekend = 1.0 if dow >= 5 else 0.0

        # Diurnal arrival intensity per minute
        morning_peak = math.exp(-0.5 * ((hour - 9.5) / 1.8) ** 2)
        evening_peak = math.exp(-0.5 * ((hour - 19.0) / 2.2) ** 2)
        # Realistic quiet vs busy hub probability (allows genuine 0 A standby periods naturally)
        if is_weekend:
            base_rate = 0.015 if 0.0 <= hour < 6.0 else 0.055
        else:
            base_rate = 0.008 if 0.0 <= hour < 6.0 else 0.035
        weekday_mult = 0.78 if is_weekend else 1.05
        arrival_lambda = base_rate + weekday_mult * (0.13 * morning_peak + 0.16 * evening_peak)

        n_arrivals = int(rng.poisson(arrival_lambda))
        for _ in range(n_arrivals):
            if len(sessions_active) < 8:
                kw = float(rng.choice([7.2, 22.0, 50.0, 60.0], p=[0.20, 0.25, 0.20, 0.35]))
                dur = int(rng.integers(20, 65))
                prio = str(rng.choice(["URGENT", "HIGH", "NORMAL", "FLEXIBLE"], p=[0.15, 0.25, 0.35, 0.25]))
                sessions_active.append([dur, kw, prio])

        # Advance active sessions & compute raw EV DC demand
        next_sessions = []
        raw_ev_kw = 0.0
        for dur, kw, prio in sessions_active:
            if dur > 1:
                next_sessions.append([dur - 1, kw, prio])
                taper = 0.78 if dur < 10 else 1.0
                raw_ev_kw += kw * taper
        sessions_active = next_sessions

        # Small ripple ONLY when sessions are actively drawing power (keeps idle standby strictly 0 A)
        if raw_ev_kw > 0:
            background_drift_kw = 0.80 * background_drift_kw + float(rng.normal(0.0, 1.2))
            raw_ev_kw = max(0.0, raw_ev_kw + background_drift_kw)
        else:
            background_drift_kw = 0.0

        # Occasional simulated 220A external grid disturbance window
        if stress_remaining_min > 0:
            stress_remaining_min -= 1
            is_stress = 1
        elif rng.random() < 0.0022:
            stress_remaining_min = int(rng.integers(15, 36))
            is_stress = 1
        else:
            is_stress = 0

        ext_load_a = STRESS_DISTURBANCE_A if is_stress else 0.0
        # Apply VoltGrid 400A feeder ceiling & priority relief on FLEXIBLE load
        raw_ev_a = (raw_ev_kw * 1000.0) / DC_WATTS_PER_AMP
        avail_for_ev_a = max(0.0, FEEDER_LIMIT_A - ext_load_a)
        if raw_ev_a > avail_for_ev_a:
            # Deterministic curtailment respects ceiling
            ev_current_a = avail_for_ev_a - rng.uniform(0.0, 2.5) if avail_for_ev_a > 5.0 else avail_for_ev_a
        else:
            ev_current_a = raw_ev_a

        feeder_current_a = round(min(FEEDER_LIMIT_A, max(0.0, ev_current_a + ext_load_a)), 2)
        utilization_pct = round((feeder_current_a / FEEDER_LIMIT_A) * 100.0, 2)

        # Physics-consistent voltage sag & first-order thermal winding lag matching VoltGrid simulator
        load_ratio = feeder_current_a / FEEDER_LIMIT_A
        voltage_v = round(PHASE_VOLTAGE_V - (load_ratio * 11.5) + float(rng.normal(0.0, 0.25)), 2)
        steady_temp = AMBIENT_TEMP_C + (load_ratio ** 1.35) * 44.0
        temp_c = round(0.92 * temp_c + 0.08 * steady_temp + float(rng.normal(0.0, 0.12)), 2)

        rows.append(
            {
                "timestamp": ts,
                "feeder_current_a": feeder_current_a,
                "voltage_v": max(205.0, min(240.0, voltage_v)),
                "temperature_c": max(25.0, min(85.0, temp_c)),
                "utilization_pct": utilization_pct,
                "is_stress_simulated": is_stress,
                "data_origin": "SIMULATED_SYNTHETIC",
            }
        )

    return pd.DataFrame(rows)


def engineer_features(df: pd.DataFrame) -> pd.DataFrame:
    """Create purely causal features using observations at or before time t."""
    out = df.sort_values("timestamp").reset_index(drop=True).copy()
    ts = pd.to_datetime(out["timestamp"], utc=True)

    hours = ts.dt.hour + ts.dt.minute / 60.0
    dows = ts.dt.dayofweek
    out["hour_sin"] = np.sin(2 * np.pi * hours / 24.0)
    out["hour_cos"] = np.cos(2 * np.pi * hours / 24.0)
    out["dow_sin"] = np.sin(2 * np.pi * dows / 7.0)
    out["dow_cos"] = np.cos(2 * np.pi * dows / 7.0)
    out["is_weekend"] = (dows >= 5).astype(float)

    cur = out["feeder_current_a"].astype(float)
    out["lag_1m"] = cur.shift(1)
    out["lag_5m"] = cur.shift(5)
    out["lag_15m"] = cur.shift(15)
    out["lag_30m"] = cur.shift(30)
    out["rolling_mean_5m"] = cur.rolling(5, min_periods=1).mean()
    out["rolling_mean_15m"] = cur.rolling(15, min_periods=1).mean()
    out["rolling_mean_60m"] = cur.rolling(60, min_periods=1).mean()
    out["rolling_std_15m"] = cur.rolling(15, min_periods=1).std().fillna(0.0)
    out["delta_5m"] = cur - cur.shift(5)
    out["delta_15m"] = cur - cur.shift(15)

    out["target_5m"] = cur.shift(-5)
    out["target_15m"] = cur.shift(-15)
    return out


def compute_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    y_pred_clipped = np.clip(y_pred, 0.0, FEEDER_LIMIT_A)
    mae = float(mean_absolute_error(y_true, y_pred_clipped))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred_clipped)))
    r2 = float(r2_score(y_true, y_pred_clipped)) if np.var(y_true) > 1e-6 else 0.0
    return {
        "mae": round(mae, 3),
        "rmse": round(rmse, 3),
        "r2": round(r2, 4),
    }


def load_pg_400a_minute_frame() -> pd.DataFrame:
    """Fetch existing PostgreSQL 400A telemetry and resample cleanly to 1-minute averages."""
    params = load_pg_params_from_env()
    conn = psycopg2.connect(**params)
    conn.set_session(readonly=True)
    try:
        df = pd.read_sql_query(
            """
            SELECT
              date_trunc('minute', recorded_at) AS timestamp,
              AVG(COALESCE(feeder_current_a, current))::float AS feeder_current_a,
              AVG(voltage)::float AS voltage_v,
              AVG(COALESCE(temperature, 30.0))::float AS temperature_c,
              MAX(CASE WHEN is_stress_simulated THEN 1 ELSE 0 END)::int AS is_stress_simulated
            FROM telemetry
            WHERE feeder_limit_a = 400
            GROUP BY date_trunc('minute', recorded_at)
            ORDER BY timestamp ASC
            """,
            conn,
        )
        if not df.empty:
            df["utilization_pct"] = (df["feeder_current_a"] / FEEDER_LIMIT_A) * 100.0
            df["data_origin"] = "PG_SIMULATED_TELEMETRY"
        return df
    finally:
        conn.close()


def train_and_evaluate():
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    PLOTS_DIR.mkdir(parents=True, exist_ok=True)

    raw_df = simulate_multiday_400a_series(days=14, seed=RANDOM_SEED)
    feat_df = engineer_features(raw_df).dropna(subset=FEATURE_COLUMNS + ["target_5m", "target_15m"]).reset_index(drop=True)

    n = len(feat_df)
    train_end = int(n * 0.70)
    val_end = int(n * 0.85)

    train_df = feat_df.iloc[:train_end].copy()
    val_df = feat_df.iloc[train_end:val_end].copy()
    test_df = feat_df.iloc[val_end:].copy()

    # Assert strict chronological ordering without overlap
    assert train_df["timestamp"].max() < val_df["timestamp"].min()
    assert val_df["timestamp"].max() < test_df["timestamp"].min()

    X_train = train_df[FEATURE_COLUMNS]
    X_val = val_df[FEATURE_COLUMNS]
    X_test = test_df[FEATURE_COLUMNS]

    comparison_rows = []
    selected_models = {}
    selected_metadata = {}

    for horizon_min, target_col in [(5, "target_5m"), (15, "target_15m")]:
        y_train = train_df[target_col].to_numpy()
        y_val = val_df[target_col].to_numpy()
        y_test = test_df[target_col].to_numpy()

        candidates = {
            "Persistence Baseline": None,
            "Moving Avg (15m) Baseline": None,
            "Ridge Regression": Pipeline([("scaler", StandardScaler()), ("model", Ridge(alpha=10.0))]),
            "Random Forest": RandomForestRegressor(
                n_estimators=120,
                max_depth=10,
                min_samples_leaf=8,
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
            "HistGradientBoosting": HistGradientBoostingRegressor(
                max_iter=180,
                max_depth=6,
                learning_rate=0.06,
                min_samples_leaf=20,
                random_state=RANDOM_SEED,
            ),
        }

        val_preds_map = {}
        test_preds_map = {}

        for name, estimator in candidates.items():
            if name == "Persistence Baseline":
                val_pred = val_df["feeder_current_a"].to_numpy()
                test_pred = test_df["feeder_current_a"].to_numpy()
            elif name == "Moving Avg (15m) Baseline":
                val_pred = val_df["rolling_mean_15m"].to_numpy()
                test_pred = test_df["rolling_mean_15m"].to_numpy()
            else:
                estimator.fit(X_train, y_train)
                val_pred = estimator.predict(X_val)
                test_pred = estimator.predict(X_test)

            val_preds_map[name] = val_pred
            test_preds_map[name] = test_pred
            val_m = compute_metrics(y_val, val_pred)
            test_m = compute_metrics(y_test, test_pred)

            comparison_rows.append(
                {
                    "horizon_min": horizon_min,
                    "model": name,
                    "val_mae": val_m["mae"],
                    "val_rmse": val_m["rmse"],
                    "val_r2": val_m["r2"],
                    "test_mae": test_m["mae"],
                    "test_rmse": test_m["rmse"],
                    "test_r2": test_m["r2"],
                }
            )

        # Select best learned ML model on Validation RMSE (excluding trivial baselines for comparison check)
        ml_rows = [r for r in comparison_rows if r["horizon_min"] == horizon_min and "Baseline" not in r["model"]]
        best_row = min(ml_rows, key=lambda r: r["val_rmse"])
        best_name = best_row["model"]
        best_est = candidates[best_name]
        selected_models[horizon_min] = best_est

        # Calibrate uncertainty strictly from Validation residuals (10th / 90th percentile empirical interval)
        val_residuals = y_val - np.clip(val_preds_map[best_name], 0.0, FEEDER_LIMIT_A)
        q10 = float(np.percentile(val_residuals, 10))
        q90 = float(np.percentile(val_residuals, 90))
        res_std = float(np.std(val_residuals))

        persistence_test = next(
            r for r in comparison_rows if r["horizon_min"] == horizon_min and r["model"] == "Persistence Baseline"
        )
        improvement_pct = round(
            ((persistence_test["test_rmse"] - best_row["test_rmse"]) / persistence_test["test_rmse"]) * 100.0, 2
        )

        selected_metadata[f"h{horizon_min}"] = {
            "horizonMinutes": horizon_min,
            "selectedModel": best_name,
            "validationMetrics": {
                "mae": best_row["val_mae"],
                "rmse": best_row["val_rmse"],
                "r2": best_row["val_r2"],
            },
            "testMetrics": {
                "mae": best_row["test_mae"],
                "rmse": best_row["test_rmse"],
                "r2": best_row["test_r2"],
            },
            "persistenceTestBaseline": {
                "mae": persistence_test["test_mae"],
                "rmse": persistence_test["test_rmse"],
                "r2": persistence_test["test_r2"],
            },
            "rmseImprovementVsPersistencePct": improvement_pct,
            "validationResidualInterval": {
                "q10": round(q10, 2),
                "q90": round(q90, 2),
                "std": round(res_std, 2),
                "coverageDescription": "Empirical 80% prediction interval calibrated from held-out validation residuals",
            },
            "testPredSeries": np.clip(test_preds_map[best_name], 0.0, FEEDER_LIMIT_A),
        }

    # Save trained joblib models
    joblib.dump(selected_models[5], ARTIFACTS_DIR / "model_h5.joblib")
    joblib.dump(selected_models[15], ARTIFACTS_DIR / "model_h15.joblib")

    # Independent sanity evaluation on PostgreSQL 400A telemetry stream (when enough minute steps exist)
    pg_df = load_pg_400a_minute_frame()
    pg_sanity = {"evaluated": False, "reason": "Insufficient contiguous PG 400A minute horizon pairs."}
    if len(pg_df) >= 25:
        pg_feat = engineer_features(pg_df).dropna(subset=FEATURE_COLUMNS + ["target_5m", "target_15m"])
        if len(pg_feat) >= 10:
            p5 = selected_models[5].predict(pg_feat[FEATURE_COLUMNS])
            p15 = selected_models[15].predict(pg_feat[FEATURE_COLUMNS])
            pg_sanity = {
                "evaluated": True,
                "sampleMinutes": int(len(pg_feat)),
                "note": "Evaluated on real PG 400A test/idle minute stream (heavily 0A idle dominated).",
                "h5": compute_metrics(pg_feat["target_5m"].to_numpy(), p5),
                "h15": compute_metrics(pg_feat["target_15m"].to_numpy(), p15),
            }

    # Export comparison CSV
    csv_path = ARTIFACTS_DIR / "evaluation_comparison.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(comparison_rows[0].keys()))
        writer.writeheader()
        writer.writerows(comparison_rows)

    # Save rich metadata JSON (strip raw arrays)
    metadata = {
        "modelVersion": MODEL_VERSION,
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "randomSeed": RANDOM_SEED,
        "datasetSource": "SIMULATED_SYNTHETIC",
        "datasetDescription": "14-day 1-minute resolution synthetic EV hub load & 400A feeder trace generated from VoltGrid Stage 2C.3 balanced 3-phase equations (not physical hardware telemetry).",
        "electricalEnvelope": {
            "feederLimitA": FEEDER_LIMIT_A,
            "warningCurrentA": WARN_CURRENT_A,
            "criticalCurrentA": CRIT_CURRENT_A,
            "dcWattsPerAmp": DC_WATTS_PER_AMP,
            "stressDisturbanceA": STRESS_DISTURBANCE_A,
        },
        "features": FEATURE_COLUMNS,
        "splits": {
            "totalUsableRows": int(n),
            "trainRows": int(len(train_df)),
            "validationRows": int(len(val_df)),
            "testRows": int(len(test_df)),
            "trainRange": [train_df["timestamp"].min().isoformat(), train_df["timestamp"].max().isoformat()],
            "validationRange": [val_df["timestamp"].min().isoformat(), val_df["timestamp"].max().isoformat()],
            "testRange": [test_df["timestamp"].min().isoformat(), test_df["timestamp"].max().isoformat()],
        },
        "horizons": {
            k: {mk: mv for mk, mv in v.items() if mk != "testPredSeries"}
            for k, v in selected_metadata.items()
        },
        "pg400aSanityCheck": pg_sanity,
    }
    (ARTIFACTS_DIR / "model_metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    # ------------------------------------------------------------------
    # Generate Diagnostic Visualizations
    # ------------------------------------------------------------------
    # 1. Synthetic Training vs Splits & Diurnal Sample Plot
    fig, ax = plt.subplots(figsize=(10, 4))
    sample_slice = test_df.iloc[:360]  # 6 hours of test set
    ax.plot(sample_slice["timestamp"], sample_slice["feeder_current_a"], color="#172A46", lw=1.4, label="Actual Simulated Feeder Current (A)")
    ax.axhline(WARN_CURRENT_A, color="#d97706", ls="--", lw=1, label="Warning (320 A / 80%)")
    ax.axhline(CRIT_CURRENT_A, color="#e11d48", ls="--", lw=1, label="Critical (380 A / 95%)")
    ax.set_title("VoltGrid 400A Synthetic Telemetry Profile (6-Hour Test Slice)")
    ax.set_ylabel("Feeder Current (A)")
    ax.legend(loc="upper right", fontsize=8)
    ax.grid(alpha=0.25)
    fig.tight_layout()
    fig.savefig(PLOTS_DIR / "01_test_profile_6h.png", dpi=150)
    plt.close(fig)

    # 2 & 3. Actual vs Predicted Plots (5m and 15m horizons on Test Slice)
    for h_min, fname in [(5, "02_actual_vs_predicted_5m.png"), (15, "03_actual_vs_predicted_15m.png")]:
        meta_h = selected_metadata[f"h{h_min}"]
        preds = meta_h["testPredSeries"][:360]
        actual = test_df[f"target_{h_min}m"].to_numpy()[:360]
        q10 = meta_h["validationResidualInterval"]["q10"]
        q90 = meta_h["validationResidualInterval"]["q90"]
        ts_slice = test_df["timestamp"].iloc[:360]

        fig, ax = plt.subplots(figsize=(10, 4.2))
        ax.plot(ts_slice, actual, color="#172A46", lw=1.5, label=f"Actual t+{h_min}m Current (A)")
        ax.plot(ts_slice, preds, color="#0284c7", lw=1.4, ls="--", label=f"Predicted ({meta_h['selectedModel']})")
        ax.fill_between(
            ts_slice,
            np.clip(preds + q10, 0, FEEDER_LIMIT_A),
            np.clip(preds + q90, 0, FEEDER_LIMIT_A),
            color="#38bdf8",
            alpha=0.18,
            label="Calibrated 80% Val Interval",
        )
        ax.axhline(WARN_CURRENT_A, color="#d97706", ls=":", lw=1)
        ax.set_title(f"{h_min}-Minute Ahead Feeder Forecast — Held-Out Test (RMSE={meta_h['testMetrics']['rmse']} A, R²={meta_h['testMetrics']['r2']})")
        ax.set_ylabel("Feeder Current (A)")
        ax.legend(loc="upper right", fontsize=8)
        ax.grid(alpha=0.25)
        fig.tight_layout()
        fig.savefig(PLOTS_DIR / fname, dpi=150)
        plt.close(fig)

    # 4. Model Comparison Bar Chart (Test RMSE across models for 5m & 15m)
    comp_df = pd.DataFrame(comparison_rows)
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2), sharey=False)
    for idx, h_min in enumerate([5, 15]):
        sub = comp_df[comp_df["horizon_min"] == h_min]
        axes[idx].barh(sub["model"], sub["test_rmse"], color=["#94a3b8", "#cbd5e1", "#38bdf8", "#0284c7", "#172A46"])
        axes[idx].set_title(f"{h_min}-Min Horizon — Held-Out Test RMSE (A)")
        axes[idx].set_xlabel("RMSE (Amperes, lower is better)")
        axes[idx].grid(axis="x", alpha=0.25)
    fig.tight_layout()
    fig.savefig(PLOTS_DIR / "04_model_comparison_rmse.png", dpi=150)
    plt.close(fig)

    # 5. Residual Diagnostics (15m Horizon)
    y_test_15 = test_df["target_15m"].to_numpy()
    p_test_15 = selected_metadata["h15"]["testPredSeries"]
    res_15 = y_test_15 - p_test_15
    fig, axes = plt.subplots(1, 2, figsize=(10.5, 4))
    axes[0].hist(res_15, bins=40, color="#0284c7", alpha=0.8, edgecolor="white")
    axes[0].axvline(0, color="#e11d48", ls="--", lw=1)
    axes[0].set_title("15-Min Forecast Test Residual Distribution (A)")
    axes[0].set_xlabel("Actual - Predicted (A)")
    axes[1].scatter(p_test_15[:1000], res_15[:1000], s=8, alpha=0.35, color="#172A46")
    axes[1].axhline(0, color="#e11d48", ls="--", lw=1)
    axes[1].set_title("Residuals vs Predicted Current (Test)")
    axes[1].set_xlabel("Predicted Current (A)")
    axes[1].set_ylabel("Residual (A)")
    fig.tight_layout()
    fig.savefig(PLOTS_DIR / "05_residual_diagnostics.png", dpi=150)
    plt.close(fig)

    print("STAGE4_TRAINING_COMPLETE")
    print(json.dumps(metadata["horizons"], indent=2))
    print("PG_SANITY:", json.dumps(pg_sanity))


if __name__ == "__main__":
    train_and_evaluate()
