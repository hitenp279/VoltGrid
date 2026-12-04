"""
Stage 4 ML Automated Verification Suite (training reproducibility, leakage/split checks,
baseline beat verification, FastAPI service handler validation, and missing-artifact handling).
"""

import json
import unittest
from pathlib import Path
from fastapi import HTTPException
from pydantic import ValidationError

from service import create_app, FEATURE_COLUMNS, ForecastRequest
from train_forecast import RANDOM_SEED, simulate_multiday_400a_series

ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"


def get_endpoint_fn(app, path: str):
    for route in app.routes:
        if getattr(route, "path", None) == path:
            return route.endpoint
    raise KeyError(f"Route {path} not found")


class TestVoltGridMlPipeline(unittest.TestCase):
    def test_simulation_reproducibility(self):
        df_a = simulate_multiday_400a_series(days=2, seed=RANDOM_SEED)
        df_b = simulate_multiday_400a_series(days=2, seed=RANDOM_SEED)
        self.assertTrue(df_a.equals(df_b))
        self.assertTrue((df_a["feeder_current_a"] >= 0).all())
        self.assertTrue((df_a["feeder_current_a"] <= 400.0).all())

    def test_saved_metadata_chronology_and_baseline_beat(self):
        meta = json.loads((ARTIFACTS_DIR / "model_metadata.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["datasetSource"], "SIMULATED_SYNTHETIC")
        self.assertEqual(meta["features"], FEATURE_COLUMNS)

        splits = meta["splits"]
        self.assertLess(splits["trainRange"][1], splits["validationRange"][0])
        self.assertLess(splits["validationRange"][1], splits["testRange"][0])

        h5 = meta["horizons"]["h5"]
        h15 = meta["horizons"]["h15"]
        self.assertLess(h5["testMetrics"]["rmse"], h5["persistenceTestBaseline"]["rmse"])
        self.assertLess(h15["testMetrics"]["rmse"], h15["persistenceTestBaseline"]["rmse"])

    def test_service_predict_and_input_validation(self):
        app = create_app(ARTIFACTS_DIR)
        health_fn = get_endpoint_fn(app, "/health")
        predict_fn = get_endpoint_fn(app, "/predict")

        health_res = health_fn()
        self.assertEqual(health_res["status"], "READY")
        self.assertTrue(health_res["ok"])

        req = ForecastRequest(
            feederLimitA=400.0,
            warningThresholdPct=80.0,
            criticalThresholdPct=95.0,
            observations=[
                {
                    "timestamp": f"2026-12-03T10:{i:02d}:00Z",
                    "feederCurrentA": 186.8,
                    "voltageV": 225.2,
                    "temperatureC": 44.0,
                    "isStressSimulated": False,
                }
                for i in range(10, 26)
            ],
        )
        body = predict_fn(req)
        self.assertTrue(body["available"])
        self.assertTrue(body["advisoryOnly"])
        self.assertEqual(body["predictionStatus"], "READY")
        self.assertEqual([f["horizonMinutes"] for f in body["forecasts"]], [5, 15])
        for f in body["forecasts"]:
            self.assertGreaterEqual(f["predictedCurrentA"], 0.0)
            self.assertLessEqual(f["predictedCurrentA"], 400.0)
            self.assertLessEqual(f["lowerA"], f["upperA"])

        # Reject invalid negative feeder current cleanly via Pydantic validation
        with self.assertRaises(ValidationError):
            ForecastRequest(
                observations=[
                    {
                        "timestamp": "2026-12-03T10:00:00Z",
                        "feederCurrentA": -10.0,
                        "voltageV": 230.0,
                    }
                ]
            )

    def test_missing_artifacts_returns_503(self):
        broken_app = create_app(Path(__file__).resolve().parent / "nonexistent_artifacts_dir")
        health_fn = get_endpoint_fn(broken_app, "/health")
        predict_fn = get_endpoint_fn(broken_app, "/predict")

        with self.assertRaises(HTTPException) as health_err:
            health_fn()
        self.assertEqual(health_err.exception.status_code, 503)

        req = ForecastRequest(
            observations=[
                {
                    "timestamp": "2026-12-03T10:00:00Z",
                    "feederCurrentA": 93.4,
                    "voltageV": 228.0,
                }
            ]
        )
        with self.assertRaises(HTTPException) as pred_err:
            predict_fn(req)
        self.assertEqual(pred_err.exception.status_code, 503)


if __name__ == "__main__":
    unittest.main(verbosity=2)
