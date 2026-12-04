# VoltGrid Stage 4 ML Forecasting Documentation

- **Model Version:** `voltgrid-feeder-400a-v1.0.0` (Seed: `42`)
- **Dataset Origin:** `SIMULATED_SYNTHETIC` (14 days, 20,160 1-minute samples governed by VoltGrid's 400 A balanced 3-phase model: `DC_WATTS_PER_AMP = 642.39`, `30–75°C` thermal lag, `220 A` disturbances), chosen after PostgreSQL telemetry audit showed `94.25%` idle `0 A` readings across `105` distinct 400 A minutes.
- **Causal Features (20):** `feeder_current_a`, `voltage_v`, `temperature_c`, `utilization_pct`, `is_stress_simulated`, `hour_sin`, `hour_cos`, `dow_sin`, `dow_cos`, `is_weekend`, `lag_1m`, `lag_5m`, `lag_15m`, `lag_30m`, `rolling_mean_5m`, `rolling_mean_15m`, `rolling_mean_60m`, `rolling_std_15m`, `delta_5m`, `delta_15m`.
- **Chronological Splits:** Train `14,080` (70%), Validation `3,017` (15%), Held-Out Test `3,018` (15%).
- **Selected Models & Held-Out Test Performance:**
  - `t+5m`: **Ridge Regression** — MAE `34.532 A`, RMSE `53.054 A`, R² `0.8604` (vs Persistence RMSE `54.939 A`, `+3.43%`), 80% validation interval `[-57.48 A, +66.03 A]`.
  - `t+15m`: **Random Forest** — MAE `64.371 A`, RMSE `85.473 A`, R² `0.6363` (vs Persistence RMSE `97.091 A`, `+11.97%`), 80% validation interval `[-102.82 A, +92.59 A]`.
- **Serving & Safety:** FastAPI service (`ml/service.py`) loads `joblib` artifacts at startup; Express (`GET /api/ml/forecast`) enforces `requireAuth + requireAdmin` and 2.5s timeout isolation; failures return `503 UNAVAILABLE` cleanly and never disturb `gridLoadManager.js`.
