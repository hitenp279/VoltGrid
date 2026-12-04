# ⚡ VoltGrid – Smart Grid & EV Charging Management Platform

**An AI-driven Smart Grid and EV Charging Management System for predictive grid monitoring, intelligent load management, and charging infrastructure protection.**

VoltGrid is a smart grid management platform designed to address the challenges caused by high-concurrency EV charging during peak electricity demand. It combines real-time grid monitoring, EV charging infrastructure management, and machine learning-based prediction to help identify potential grid stress and support proactive load management.

The project follows a multi-tier architecture connecting the grid, charging stations, individual charging ports, and EV charging sessions.

---

## 🎯 Problem Statement

The increasing adoption of electric vehicles creates additional pressure on existing electrical distribution infrastructure.

During peak charging periods, simultaneous EV charging can lead to:

- Sudden increases in electricity demand.
- Distribution transformer overload.
- Thermal stress on grid infrastructure.
- Reduced grid stability and reliability.

Traditional reactive approaches identify problems after stress has already occurred.

**VoltGrid aims to shift this approach towards predictive monitoring and proactive grid protection.**

---

## 🚀 Key Features

### 1. Grid Monitoring & Management
- Real-time grid status monitoring.
- Grid health and load visualization.
- Identification of abnormal grid conditions.
- Grid stress simulation for testing protection scenarios.

### 2. EV Charging Infrastructure Management
- Hierarchical monitoring of charging infrastructure.
- Station-level and port-level status tracking.
- Monitoring of available, active, throttled, and offline ports.
- Charging session progress monitoring.

### 3. Predictive Analytics
- Machine learning-based grid stress analysis.
- Predictive monitoring of grid conditions.
- Support for proactive load management decisions.

### 4. SCADA-Inspired Control Dashboard
VoltGrid follows a four-tier monitoring architecture:

`GRID → STATIONS → PORTS → EV / CHARGING SESSIONS`

The administrator dashboard provides centralized visibility into charging infrastructure and grid conditions.

### 5. Hardware Integration
- ESP32-based hardware prototype.
- Wi-Fi communication with the backend telemetry API.
- LED indicators for normal and protection states.
- Simulated sensor readings for demonstration and testing.

### 6. Role-Based Access
- **Guest:** Access to permitted public application features.
- **User:** Access to EV charging-related features.
- **Admin:** Access to grid monitoring and charging infrastructure management controls.

---

## 🏗️ System Architecture

VoltGrid uses a multi-tier architecture consisting of the following components:

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React, Vite | User interface and dashboards |
| Backend | Node.js, Express.js | API services and application logic |
| Database | PostgreSQL | Persistent application data |
| ML Service | Python, FastAPI | Machine learning and predictive analysis |
| Hardware | ESP32 | Telemetry communication and LED indicators |

### Architecture Flow

```text
              USER / ADMIN
                   |
                   v
          REACT + VITE FRONTEND
                   |
                   v
          NODE.JS + EXPRESS API
                   |
          +--------+--------+
          |                 |
          v                 v
     POSTGRESQL         ML SERVICE
                       PYTHON + FASTAPI
          |
          v
    GRID & EV DATA
          |
          v
       ESP32
   Hardware Prototype
```

---

## 🛠️ Technology Stack

**Frontend**
- React.js
- Vite
- Tailwind CSS
- JavaScript

**Backend**
- Node.js
- Express.js
- REST APIs

**Database**
- PostgreSQL

**Machine Learning**
- Python
- FastAPI
- Scikit-learn

**Hardware**
- ESP32
- Arduino IDE
- Wi-Fi communication

**Development Tools**
- Git & GitHub
- VS Code
- Docker

---

## 📂 Project Structure

```text
VoltGrid/
│
├── backend/
│   ├── config/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   ├── migrations/
│   ├── tests/
│   └── server.js
│
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── assets/
│   │   └── ...
│   └── package.json
│
├── ml/
│   ├── models/
│   ├── artifacts/
│   ├── tests/
│   └── ...
│
├── documentation/
│
├── docker-compose.yml
├── Run_VoltGrid.bat
└── README.md
```

---

## ⚙️ Getting Started

### Prerequisites

Make sure you have the following installed:

- Node.js and npm
- Python
- PostgreSQL
- Git
- Docker (optional)

### 1. Clone the Repository

```bash
git clone https://github.com/hitenp279/VoltGrid.git
```

```bash
cd VoltGrid
```

### 2. Configure Environment Variables

Create the required environment files using the provided examples:

- `backend/.env.example`
- `frontend/.env.example`
- `ml/.env.example`

Copy each example into its corresponding `.env` file and configure the required credentials and connection settings.

**Important:** Never commit actual `.env` files, database passwords, service account credentials, or private keys.

### 3. Install Dependencies

Install the dependencies for the frontend and backend:

```bash
cd frontend
npm install
```

```bash
cd ../backend
npm install
```

Install the Python dependencies using the ML service's requirements file:

```bash
cd ../ml
pip install -r requirements.txt
```

### 4. Configure the Database

Set up PostgreSQL and configure the database connection variables in `backend/.env`.

Run the database migrations according to the project's migration instructions.

### 5. Run the Application

For the Windows development environment, the repository includes:

```text
Run_VoltGrid.bat
```

Alternatively, start the frontend, backend, and ML service using their respective development commands and configurations.

---

## 🔌 Hardware Integration

The hardware prototype uses an ESP32 development board to communicate with the backend telemetry API over Wi-Fi.

The ESP32 periodically retrieves telemetry information and updates its LED indicators based on the reported grid protection state.

| Component | GPIO Pin | Purpose |
|---|---|---|
| Green LED | GPIO 26 | Normal operating state |
| Red LED | GPIO 27 | Protection / overload state |
| Sensor input | GPIO 34 | Simulated sensor reading |
| Sensor input | GPIO 35 | Simulated sensor reading |
| Sensor input | GPIO 32 | Simulated sensor reading |

**Note:** The current hardware prototype uses simulated sensor readings rather than calibrated physical grid sensors. It is intended for demonstration and proof-of-concept testing.

---

## 🔮 Future Scope

- Integration with physical voltage, current, and temperature sensors.
- Improved predictive models using real-world grid telemetry.
- Advanced transformer thermal monitoring.
- Optimized EV charging schedules.
- Enhanced automated load management.
- Deployment with real charging infrastructure.

---

## 👨‍💻 Development Team

**VoltGrid** is developed as a B.Tech Major Project at **Shah and Anchor Kutchhi Engineering College (SAKEC)**.

---

## 📜 Disclaimer

VoltGrid is an academic prototype developed for educational, research, and demonstration purposes. It is not intended to directly control or protect live electrical grid infrastructure.

---

**Built with ⚡ to make EV charging smarter and grid management more intelligent.**
