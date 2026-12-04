# Setup and Installation Guide

## Prerequisites
- Node.js >= 20 LTS and npm
- PostgreSQL 19.0 (running locally or managed cloud instance with database `VoltGrid`)
- Python 3.11+ (`numpy`, `pandas`, `scikit-learn`, `joblib`, `matplotlib`, `psycopg2-binary`, `fastapi`, `uvicorn`, `pydantic`)

## Steps
1. **Database:** Create PostgreSQL database `VoltGrid`.
2. **Backend:** `cd backend`, `npm install`, copy `.env.example` to `.env`, configure PG + `FIREBASE_PROJECT_ID`, run `npm run pg:migrate` and `npm run pg:seed` (initializes only if empty). Start via `npm start`.
3. **ML Service:** `cd ml`, `pip install -r requirements.txt`, optionally train via `python train_forecast.py`, start via `python -m uvicorn service:app --host 127.0.0.1 --port 8001`.
4. **Frontend:** `cd frontend`, `npm install`, copy `.env.example` to `.env` with Firebase Web config, start dev via `npm run dev` or build production via `npm run build`.
