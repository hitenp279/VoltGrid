@echo off
title VoltGrid Full Project Launcher
echo ====================================================
echo STARTING VOLTGRID FULL PROJECT (ML + BACKEND + FRONTEND)
echo ====================================================

:: Set Paths
set ML_DIR=%~dp0ml
set BACKEND_DIR=%~dp0backend
set FRONTEND_DIR=%~dp0frontend

:: 1. Launch Python FastAPI ML Forecasting Service (Port 8001)
echo [1/3] Launching Python FastAPI ML Forecasting Service (127.0.0.1:8001)...
start "VoltGrid ML Service (Port 8001)" cmd /k "cd /d ""%ML_DIR%"" && python -m uvicorn service:app --host 127.0.0.1 --port 8001"

:: Wait 2 seconds for ML artifacts to load
timeout /t 2 /nobreak >nul

:: 2. Launch Backend Server (Port 8000, with Demo Simulation Mode enabled)
echo [2/3] Launching SCADA Telemetry ^& Express Backend Server (Port 8000, Demo Mode ON)...
start "VoltGrid Backend Server (Port 8000)" cmd /k "cd /d ""%BACKEND_DIR%"" && set VOLTGRID_DEMO_MODE=true && node server.js"

:: Wait 2 seconds for DB & Server init
timeout /t 2 /nobreak >nul

:: 3. Launch Frontend Server (Port 5173)
echo [3/3] Launching VoltGrid React + Vite Frontend (Port 5173)...
start "VoltGrid Frontend (Port 5173)" cmd /k "cd /d ""%FRONTEND_DIR%"" && npm run dev -- --host --port 5173"

:: Wait 2 seconds and open browser
timeout /t 2 /nobreak >nul
echo Opening VoltGrid Dashboard in default web browser...
start http://localhost:5173/

echo ====================================================
echo VoltGrid ML, Backend ^& Frontend services are running!
echo Frontend:   http://localhost:5173/
echo Backend:    http://127.0.0.1:8000/api/telemetry
echo ML Health:  http://127.0.0.1:8001/health
echo ====================================================
pause
