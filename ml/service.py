"""
VoltGrid Stage 4 & 5 — Lightweight FastAPI ML Feeder Forecasting Service.

Loads pre-trained scikit-learn artifacts once on startup (never retrains per request),
validates causal telemetry windows, serves 5-minute and 15-minute advisory-only feeder
demand forecasts, and fails cleanly with 503 if model artifacts are unavailable.
"""

from __future__ import annotations

import json
import math
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

DEFAULT_ARTIFACTS_DIR = Path(
    os.environ.get("ML_ARTIFACTS_DIR") or (Path(__file__).resolve().parent / "artifacts")
)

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


class TelemetryObservation(BaseModel):
    timestamp: str
    feederCurrentA: float = Field(..., ge=0.0, le=1000.0)
    voltageV: float = Field(..., ge=100.0, le=300.0)
    temperatureC: float = Field(30.0, ge=-50.0, le=200.0)
    isStressSimulated: bool = False


class ForecastRequest(BaseModel):
    feederLimitA: float = Field(400.0, gt=0.0, le=2000.0)
    warningThresholdPct: float = Field(80.0, gt=0.0, lt=100.0)
    criticalThresholdPct: float = Field(95.0, gt=0.0, le=100.0)
    observations: List[TelemetryObservation] = Field(..., min_length=1, max_length=240)


class ModelRegistry:
    def __init__(self, artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR):
        self.artifacts_dir = Path(artifacts_dir)
        self.model_h5 = None
        self.model_h15 = None
        self.metadata = None
        self.load_error: Optional[str] = None
        self.load_artifacts()

    def load_artifacts(self) -> None:
        self.model_h5 = None
        self.model_h15 = None
        self.metadata = None
        self.load_error = None

        p5 = self.artifacts_dir / "model_h5.joblib"
        p15 = self.artifacts_dir / "model_h15.joblib"
        pmeta = self.artifacts_dir / "model_metadata.json"

        missing = [str(p.name) for p in (p5, p15, pmeta) if not p.exists()]
        if missing:
            self.load_error = f"Missing trained ML artifact(s): {', '.join(missing)}"
            return

        try:
            self.model_h5 = joblib.load(p5)
            self.model_h15 = joblib.load(p15)
            self.metadata = json.loads(pmeta.read_text(encoding="utf-8"))
        except Exception as exc:  # pragma: no cover - defensive runtime check
            self.model_h5 = None
            self.model_h15 = None
            self.metadata = None
            self.load_error = f"Failed to load ML artifacts: {exc}"

    @property
    def is_ready(self) -> bool:
        return bool(self.model_h5 is not None and self.model_h15 is not None and self.metadata)


def classify_threshold(current_a: float, limit_a: float, warn_pct: float, crit_pct: float) -> str:
    util = (current_a / limit_a) * 100.0 if limit_a > 0 else 0.0
    if current_a > limit_a:
        return "OVERLOAD"
    if util >= crit_pct:
        return "CRITICAL"
    if util >= warn_pct:
        return "WARNING"
    return "NORMAL"


def build_feature_row(observations: List[TelemetryObservation], feeder_limit_a: float) -> dict:
    """Build causal feature vector for the latest telemetry timestamp without forward leakage."""
    records = []
    for obs in observations:
        try:
            ts = pd.to_datetime(obs.timestamp, utc=True)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid observation timestamp: {obs.timestamp}") from exc
        if pd.isna(ts):
            raise HTTPException(status_code=400, detail=f"Unparseable timestamp: {obs.timestamp}")
        records.append(
            {
                "timestamp": ts,
                "feeder_current_a": float(obs.feederCurrentA),
                "voltage_v": float(obs.voltageV),
                "temperature_c": float(obs.temperatureC),
                "is_stress_simulated": 1.0 if obs.isStressSimulated else 0.0,
            }
        )

    df = pd.DataFrame(records).sort_values("timestamp").reset_index(drop=True)
    latest = df.iloc[-1]
    latest_ts = latest["timestamp"]

    cur = df["feeder_current_a"].astype(float)
    latest_cur = float(cur.iloc[-1])

    def lag_or_earliest(steps_back: int) -> float:
        idx = max(0, len(cur) - 1 - steps_back)
        return float(cur.iloc[idx])

    roll5 = float(cur.tail(5).mean())
    roll15 = float(cur.tail(15).mean())
    roll60 = float(cur.tail(60).mean())
    std15 = float(cur.tail(15).std(ddof=1)) if len(cur.tail(15)) > 1 else 0.0
    if math.isnan(std15):
        std15 = 0.0

    lag1 = lag_or_earliest(1)
    lag5 = lag_or_earliest(5)
    lag15 = lag_or_earliest(15)
    lag30 = lag_or_earliest(30)

    hour = latest_ts.hour + latest_ts.minute / 60.0
    dow = latest_ts.dayofweek

    feature_dict = {
        "feeder_current_a": latest_cur,
        "voltage_v": float(latest["voltage_v"]),
        "temperature_c": float(latest["temperature_c"]),
        "utilization_pct": round((latest_cur / feeder_limit_a) * 100.0, 2) if feeder_limit_a > 0 else 0.0,
        "is_stress_simulated": float(latest["is_stress_simulated"]),
        "hour_sin": math.sin(2 * math.pi * hour / 24.0),
        "hour_cos": math.cos(2 * math.pi * hour / 24.0),
        "dow_sin": math.sin(2 * math.pi * dow / 7.0),
        "dow_cos": math.cos(2 * math.pi * dow / 7.0),
        "is_weekend": 1.0 if dow >= 5 else 0.0,
        "lag_1m": lag1,
        "lag_5m": lag5,
        "lag_15m": lag15,
        "lag_30m": lag30,
        "rolling_mean_5m": roll5,
        "rolling_mean_15m": roll15,
        "rolling_mean_60m": roll60,
        "rolling_std_15m": std15,
        "delta_5m": latest_cur - lag5,
        "delta_15m": latest_cur - lag15,
    }
    return {
        "latestTs": latest_ts.to_pydatetime(),
        "latestCurrentA": round(latest_cur, 2),
        "latestVoltageV": round(float(latest["voltage_v"]), 2),
        "latestTempC": round(float(latest["temperature_c"]), 2),
        "latestUtilPct": feature_dict["utilization_pct"],
        "isStressSimulated": bool(latest["is_stress_simulated"]),
        "featureFrame": pd.DataFrame([feature_dict], columns=FEATURE_COLUMNS),
    }


def build_recommendations(current_a: float, forecasts: list, limit_a: float, warn_pct: float, crit_pct: float, is_stress: bool) -> list:
    recs = []
    max_pred = max((f["predictedCurrentA"] for f in forecasts), default=current_a)
    max_upper = max((f["upperA"] for f in forecasts), default=current_a)
    warn_a = (limit_a * warn_pct) / 100.0
    crit_a = (limit_a * crit_pct) / 100.0

    if max_pred >= crit_a or max_upper >= limit_a:
        recs.append({
            "severity": "CRITICAL",
            "title": "High Feeder Demand Projected Within 15 Minutes",
            "detail": f"Advisory forecast approaches critical range (predicted peak {max_pred:.1f} A, 80% upper bound {max_upper:.1f} A vs {limit_a:.0f} A limit). Prepare FLEXIBLE bay curtailment schedules via SCADA queue if additional EVs arrive.",
        })
    elif max_pred >= warn_a:
        recs.append({
            "severity": "WARNING",
            "title": "Approaching 80% Warning Envelope",
            "detail": f"Advisory demand projected near warning threshold ({warn_a:.0f} A). Monitor upcoming URGENT/HIGH arrivals on active substations.",
        })
    else:
        recs.append({
            "severity": "NORMAL",
            "title": "Nominal Feeder Headroom Projected",
            "detail": f"Predicted feeder demand ({max_pred:.1f} A peak) remains comfortably inside {warn_a:.0f} A warning envelope across 5m and 15m horizons.",
        })

    if is_stress:
        recs.append({
            "severity": "WARNING",
            "title": "External Disturbance Active During Forecast",
            "detail": "Forecast reflects active external feeder disturbance telemetry. Deterministic gridLoadManager remains authoritative for real-time curtailment and safety limits.",
        })
    return recs


def create_app(artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR) -> FastAPI:
    registry = ModelRegistry(artifacts_dir)
    app = FastAPI(title="VoltGrid ML Feeder Forecasting Service", version="1.0.0")
    app.state.registry = registry

    @app.get("/health")
    def health():
        if not registry.is_ready:
            raise HTTPException(
                status_code=503,
                detail={
                    "ok": False,
                    "status": "MODEL_UNAVAILABLE",
                    "error": registry.load_error or "Model artifacts not loaded.",
                },
            )
        return {
            "ok": True,
            "status": "READY",
            "modelVersion": registry.metadata["modelVersion"],
            "trainedAt": registry.metadata["trainedAt"],
            "datasetSource": registry.metadata["datasetSource"],
            "h5Model": registry.metadata["horizons"]["h5"]["selectedModel"],
            "h15Model": registry.metadata["horizons"]["h15"]["selectedModel"],
        }

    @app.post("/predict")
    def predict(payload: ForecastRequest):
        if not registry.is_ready:
            raise HTTPException(
                status_code=503,
                detail={
                    "available": False,
                    "predictionStatus": "UNAVAILABLE",
                    "error": registry.load_error or "ML forecasting artifacts are unavailable.",
                },
            )

        prepared = build_feature_row(payload.observations, payload.feederLimitA)
        X = prepared["featureFrame"]
        latest_ts = prepared["latestTs"]
        limit_a = float(payload.feederLimitA)

        horizons_meta = registry.metadata["horizons"]
        forecasts = []
        for horizon_min, model_obj, key in [
            (5, registry.model_h5, "h5"),
            (15, registry.model_h15, "h15"),
        ]:
            raw_pred = float(model_obj.predict(X)[0])
            pred_a = round(max(0.0, min(limit_a, raw_pred)), 2)
            pred_util = round((pred_a / limit_a) * 100.0, 2)

            interval = horizons_meta[key]["validationResidualInterval"]
            lower_a = round(max(0.0, min(limit_a, pred_a + float(interval["q10"]))), 2)
            upper_a = round(max(0.0, min(limit_a, pred_a + float(interval["q90"]))), 2)

            forecasts.append(
                {
                    "horizonMinutes": horizon_min,
                    "targetTimestamp": (latest_ts + timedelta(minutes=horizon_min)).isoformat(),
                    "predictedCurrentA": pred_a,
                    "predictedUtilizationPct": pred_util,
                    "thresholdState": classify_threshold(
                        pred_a,
                        limit_a,
                        payload.warningThresholdPct,
                        payload.criticalThresholdPct,
                    ),
                    "lowerA": lower_a,
                    "upperA": upper_a,
                    "uncertaintyNote": interval["coverageDescription"],
                    "modelName": horizons_meta[key]["selectedModel"],
                    "validationRmseA": horizons_meta[key]["validationMetrics"]["rmse"],
                    "testRmseA": horizons_meta[key]["testMetrics"]["rmse"],
                }
            )

        recs = build_recommendations(
            prepared["latestCurrentA"],
            forecasts,
            limit_a,
            payload.warningThresholdPct,
            payload.criticalThresholdPct,
            prepared["isStressSimulated"],
        )

        return {
            "available": True,
            "predictionStatus": "READY",
            "advisoryOnly": True,
            "controlNote": "Advisory forecast only. Deterministic gridLoadManager (400A envelope) remains authoritative.",
            "dataOrigin": registry.metadata["datasetSource"],
            "modelVersion": registry.metadata["modelVersion"],
            "trainedAt": registry.metadata["trainedAt"],
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "currentMeasurement": {
                "timestamp": latest_ts.isoformat(),
                "feederCurrentA": prepared["latestCurrentA"],
                "utilizationPct": prepared["latestUtilPct"],
                "voltageV": prepared["latestVoltageV"],
                "temperatureC": prepared["latestTempC"],
                "isStressSimulated": prepared["isStressSimulated"],
                "feederLimitA": limit_a,
            },
            "forecasts": forecasts,
            "recommendations": recs,
        }

    return app


app = create_app()

if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("ML_HOST", "127.0.0.1")
    port = int(os.environ.get("ML_PORT", "8001"))
    uvicorn.run(app, host=host, port=port, log_level="info")
