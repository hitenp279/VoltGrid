# VoltGrid Repeatable Live Demonstration Script

## Pre-Flight Startup
1. Ensure PostgreSQL `VoltGrid` is running.
2. Start ML service: `cd ml && python -m uvicorn service:app --host 127.0.0.1 --port 8001`
3. Start Backend: `cd backend && npm start`
4. Start Frontend: `cd frontend && npm run dev` -> open `http://localhost:5173`.

## 16-Step Demonstration Walkthrough
1. **Guest Discovery:** Browse the landing page without signing in; verify 4 Mumbai demo stations (`30` bays) load while `Session History` shows `Authentication Required`.
2. **Driver Sign-In:** Click `Sign in`, log in or create an EV Driver account via Firebase Auth.
3. **Select Station & Bay:** Open `Find Stations` -> select `Central Mumbai Charging Hub` -> pick `AVAILABLE` bay (e.g., `BAY-05`).
4. **Start Charging:** Choose vehicle preset + `Flexible (Grid-Aware)` priority -> start charging (`60 kW` / bay rated).
5. **Observe Live Progress:** Open `Active Charging`; confirm formatted local `Start Time`, live SoC %, power, and grid allocation.
6. **Admin Sign-In:** Sign in with an account having `role = 'admin'` in PostgreSQL (`SCADA Control` view loads).
7. **Inspect Feeder Telemetry:** View Per-Substation 400 A Feeders (`SCADA-NODE-01/02/05/08`) and `Grid Telemetry` charts (`320 A` warn / `380 A` crit).
8. **Simulate Grid Stress:** Click `Simulate Stress` in header (`+220 A` external disturbance applied cleanly).
9. **Observe Deterministic Curtailment:** Refresh telemetry; confirm `FLEXIBLE` bay is throttled to `>= 3.6 kW` or paused to stay `<= 400 A`, while idle stations stay `ONLINE`/`HIGH LOAD`.
10. **Inspect ML Forecast Panel:** Scroll to `ML Feeder Demand Forecast (5m & 15m Horizons)`; point out `ADVISORY ONLY`, `MODEL READY`, `5m` Ridge forecast, `15m` Random Forest forecast, 80% uncertainty band, and solid vs dashed chart separation.
11. **Review Recommendations:** Highlight advisory guidance (`External Disturbance Active During Forecast`) while confirming `gridLoadManager` maintains hard feeder control.
12. **Remove Grid Stress:** Click `Reset Grid`.
13. **Verify Session Recovery:** Observe throttled/paused bay recover automatically back to `CHARGING`.
14. **Driver Stops & Checks History:** Sign back in as Driver -> click `Stop charging session` -> inspect `Session History` showing `STOPPED` record.
15. **Log Out:** Click `Log out`; verify active session and history clear cleanly (`Authentication Required`).
16. **Verify Cross-User Isolation:** Sign in as Driver B -> open `Session History` -> confirm Driver A's session is completely hidden (`No charging sessions recorded yet`).

## Fallback Path (If Python ML or Internet Auth Is Temporarily Unavailable)
- If ML port `8001` is stopped, demonstrate Admin Dashboard resilience: the ML panel degrades cleanly to `ML Forecast Unavailable — Deterministic Protection Active` while charging, stress control, and PostgreSQL persistence continue uninterrupted.
- If Firebase cloud network is offline, run local backend integration verification suites with pre-captured `final_submission/` screenshots and ML artifact metrics (`evaluation_comparison.csv`, `ml/artifacts/plots/`).
