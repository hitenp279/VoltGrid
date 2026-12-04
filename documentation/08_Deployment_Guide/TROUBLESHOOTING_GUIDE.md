# Troubleshooting Guide

- **`503 ML_SERVICE_UNAVAILABLE` in Admin Dashboard:** Confirm `ml/service.py` is running on `ML_SERVICE_URL` (`http://127.0.0.1:8001/health`) and `ml/artifacts/*.joblib` exist. Charging dispatch continues unaffected.
- **`401 AUTH_TOKEN_MISSING` / `TOKEN_INVALID`:** Verify `FIREBASE_PROJECT_ID` in `backend/.env` matches `VITE_FIREBASE_PROJECT_ID` and browser sends `Authorization: Bearer <token>`.
- **`403 ADMIN_REQUIRED`:** User exists in Firebase Auth and PostgreSQL with `role = 'user'`. Elevate an authorized admin directly in PostgreSQL (`UPDATE users SET role = 'admin' WHERE uid = '...';`), never from client code.
- **Backend Startup Fails in Production:** Check `CORS_ORIGIN` is not `*`, `DATABASE_URL` or `PGPASSWORD` is present, and `FIREBASE_PROJECT_ID` is set.
