/**
 * VoltGrid Smart Grid & EV Charging Orchestration Platform
 * Simulated Demonstration Data (Mumbai & Navi Mumbai Demo Network, 60 kW DC Bays)
 */

export const INITIAL_STATIONS = [
  {
    id: 'station-01',
    name: 'CyberHub Ultra-Fast Depot',
    area: 'Bandra Kurla Complex (BKC), Bandra East',
    location: 'Bandra Kurla Complex (BKC), Bandra East',
    address: 'Bandra Kurla Complex (BKC), Bandra East, Mumbai, MH',
    city: 'Mumbai, MH',
    isDemoLocation: true,
    coordinates: { lat: 19.0595, lng: 72.863 },
    distanceKm: 0.8,
    rating: null,
    operator: 'VoltGrid Demo Substation #04 (BKC)',
    totalSlots: 8,
    availableSlots: 3,
    occupiedSlots: 4,
    maintenanceSlots: 1,
    maxPowerKw: 60,
    connectorTypes: ['CCS2', 'CHAdeMO', 'Type 2'],
    pricingPerKwh: 14.50,
    status: 'OPTIMAL',
    substationId: 'SCADA-NODE-05',
    gridZone: 'BKC Commercial Feeder (Demo)',
    currentGridDemand: 'HIGH',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Tesla Model Y', battery: 78, allocatedPower: '7.2 kW', priority: 'URGENT', departure: '06:00 AM' },
      { id: 'BAY-02', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Hyundai Ioniq 5', battery: 42, allocatedPower: '3.6 kW', priority: 'FLEXIBLE', departure: '12:30 PM' },
      { id: 'BAY-03', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-04', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-05', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Kia EV6', battery: 55, allocatedPower: '3.6 kW', priority: 'FLEXIBLE', departure: '03:00 PM' },
      { id: 'BAY-06', connector: 'CHAdeMO 60kW', status: 'MAINTENANCE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-07', connector: 'Type 2 22kW', status: 'OCCUPIED', vehicle: 'Tata Nexon EV', battery: 88, allocatedPower: '7.2 kW', priority: 'HIGH', departure: '07:30 AM' },
      { id: 'BAY-08', connector: 'Type 2 22kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null }
    ]
  },
  {
    id: 'station-02',
    name: 'Central Mumbai Charging Hub',
    area: 'Lower Parel',
    location: 'Lower Parel',
    address: 'Lower Parel, Mumbai, MH',
    city: 'Mumbai, MH',
    isDemoLocation: true,
    coordinates: { lat: 19.003, lng: 72.8303 },
    distanceKm: 2.4,
    rating: null,
    operator: 'VoltGrid Demo Substation #11 (Lower Parel)',
    totalSlots: 8,
    availableSlots: 6,
    occupiedSlots: 2,
    maintenanceSlots: 0,
    maxPowerKw: 60,
    connectorTypes: ['CCS2', 'Type 2'],
    pricingPerKwh: 13.80,
    status: 'OPTIMAL',
    substationId: 'SCADA-NODE-08',
    gridZone: 'Lower Parel Commercial Feeder (Demo)',
    currentGridDemand: 'NORMAL',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-02', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Audi e-tron', battery: 65, allocatedPower: '11.0 kW', priority: 'HIGH', departure: '08:00 AM' },
      { id: 'BAY-03', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-04', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Mahindra XUV400', battery: 51, allocatedPower: '7.2 kW', priority: 'NORMAL', departure: '11:00 AM' },
      { id: 'BAY-05', connector: 'Type 2 22kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-06', connector: 'Type 2 22kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-07', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-08', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null }
    ]
  },
  {
    id: 'station-03',
    name: 'Western Express Charging Hub',
    area: 'Andheri East',
    location: 'Andheri East',
    address: 'Andheri East, Mumbai, MH',
    city: 'Mumbai, MH',
    isDemoLocation: true,
    coordinates: { lat: 19.1159, lng: 72.8542 },
    distanceKm: 4.1,
    rating: null,
    operator: 'VoltGrid Demo Substation #02 (Andheri East)',
    totalSlots: 10,
    availableSlots: 2,
    occupiedSlots: 8,
    maintenanceSlots: 0,
    maxPowerKw: 60,
    connectorTypes: ['CCS2', 'CHAdeMO', 'Type 2'],
    pricingPerKwh: 16.00,
    status: 'HIGH_LOAD',
    substationId: 'SCADA-NODE-02',
    gridZone: 'Andheri East Transit Feeder (Demo)',
    currentGridDemand: 'CRITICAL',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Porsche Taycan', battery: 34, allocatedPower: '60 kW', priority: 'URGENT', departure: '05:30 AM' },
      { id: 'BAY-02', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'BMW i4', battery: 60, allocatedPower: '22 kW', priority: 'FLEXIBLE', departure: '02:00 PM' },
      { id: 'BAY-03', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-04', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Volvo C40', battery: 45, allocatedPower: '50 kW', priority: 'HIGH', departure: '07:00 AM' },
      { id: 'BAY-05', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'MG ZS EV', battery: 72, allocatedPower: '7.2 kW', priority: 'NORMAL', departure: '10:30 AM' },
      { id: 'BAY-06', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Tata Curvv EV', battery: 38, allocatedPower: '7.2 kW', priority: 'HIGH', departure: '08:15 AM' },
      { id: 'BAY-07', connector: 'Type 2 22kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-08', connector: 'Type 2 22kW', status: 'OCCUPIED', vehicle: 'BYD Atto 3', battery: 80, allocatedPower: '3.6 kW', priority: 'FLEXIBLE', departure: '04:00 PM' },
      { id: 'BAY-09', connector: 'Type 2 22kW', status: 'OCCUPIED', vehicle: 'Hyundai Kona', battery: 69, allocatedPower: '3.6 kW', priority: 'FLEXIBLE', departure: '05:00 PM' },
      { id: 'BAY-10', connector: 'CHAdeMO 60kW', status: 'OCCUPIED', vehicle: 'Nissan Leaf', battery: 91, allocatedPower: '3.6 kW', priority: 'NORMAL', departure: '09:00 AM' }
    ]
  },
  {
    id: 'station-04',
    name: 'Navi Mumbai Charging Hub',
    area: 'Vashi',
    location: 'Vashi',
    address: 'Vashi, Navi Mumbai, MH',
    city: 'Navi Mumbai, MH',
    isDemoLocation: true,
    coordinates: { lat: 19.066, lng: 73.0025 },
    distanceKm: 6.7,
    rating: null,
    operator: 'VoltGrid Demo Substation #01 (Vashi)',
    totalSlots: 4,
    availableSlots: 2,
    occupiedSlots: 2,
    maintenanceSlots: 0,
    maxPowerKw: 60,
    connectorTypes: ['CCS2', 'Type 2'],
    pricingPerKwh: 12.50,
    status: 'OPTIMAL',
    substationId: 'SCADA-NODE-01',
    gridZone: 'Vashi Commercial Feeder (Demo)',
    currentGridDemand: 'NORMAL',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-02', connector: 'CCS2 60kW', status: 'OCCUPIED', vehicle: 'Tata Tiago EV', battery: 49, allocatedPower: '7.2 kW', priority: 'NORMAL', departure: '09:30 AM' },
      { id: 'BAY-03', connector: 'Type 2 22kW', status: 'AVAILABLE', vehicle: null, battery: null, allocatedPower: '0 kW', priority: null, departure: null },
      { id: 'BAY-04', connector: 'Type 2 22kW', status: 'OCCUPIED', vehicle: 'Citroen eC3', battery: 62, allocatedPower: '3.3 kW', priority: 'FLEXIBLE', departure: '01:00 PM' }
    ]
  }
];

export const INITIAL_EV_QUEUE = [
  {
    id: 'EV_BAY_01',
    stationId: 'station-01',
    vehicleName: 'Tesla Model Y Dual Motor',
    licensePlate: 'DL-01-EV-4092',
    batteryPct: 24,
    targetPct: 85,
    departureTime: '06:00 AM',
    timeRemainingMinutes: 42,
    priority: 'URGENT',
    priorityReason: 'Departure imminent (< 45 min) with large deficit (+61%)',
    nominalPower: '7.2 kW',
    currentPower: '7.2 kW',
    throttled: false,
    status: 'FAST CHARGING',
    connector: 'CCS2 60kW'
  },
  {
    id: 'EV_BAY_02',
    stationId: 'station-01',
    vehicleName: 'Hyundai Ioniq 5 LR',
    licensePlate: 'MH-02-EV-1108',
    batteryPct: 68,
    targetPct: 85,
    departureTime: '12:30 PM',
    timeRemainingMinutes: 240,
    priority: 'FLEXIBLE',
    priorityReason: 'Departure in 6.5 hours with small deficit (+17%); eligible for grid load shedding',
    nominalPower: '3.6 kW',
    currentPower: '3.6 kW',
    throttled: false,
    status: 'CHARGING',
    connector: 'CCS2 60kW'
  },
  {
    id: 'EV_BAY_05',
    stationId: 'station-01',
    vehicleName: 'Kia EV6 GT-Line',
    licensePlate: 'MH-01-EV-9944',
    batteryPct: 55,
    targetPct: 80,
    departureTime: '03:00 PM',
    timeRemainingMinutes: 380,
    priority: 'FLEXIBLE',
    priorityReason: 'Long dwell time (> 8 hrs); scheduled during off-peak window',
    nominalPower: '3.6 kW',
    currentPower: '3.6 kW',
    throttled: false,
    status: 'CHARGING',
    connector: 'CCS2 60kW'
  },
  {
    id: 'EV_BAY_07',
    stationId: 'station-01',
    vehicleName: 'Tata Nexon EV Max',
    licensePlate: 'MH-43-EV-7721',
    batteryPct: 88,
    targetPct: 100,
    departureTime: '07:30 AM',
    timeRemainingMinutes: 70,
    priority: 'HIGH',
    priorityReason: 'Departure in 1.2 hours; top-up phase to 100%',
    nominalPower: '7.2 kW',
    currentPower: '7.2 kW',
    throttled: false,
    status: 'CHARGING',
    connector: 'Type 2 22kW'
  }
];

export const INITIAL_USER_SESSIONS_HISTORY = [
  {
    id: 'sess-8491',
    date: 'Yesterday, 07:15 PM',
    stationName: 'CyberHub Ultra-Fast Depot',
    bayId: 'BAY-04',
    vehicle: 'Tesla Model Y',
    energyDeliveredKwh: 34.2,
    duration: '38 mins',
    cost: '₹ 495.90',
    priorityTier: 'NORMAL',
    status: 'COMPLETED',
    peakPower: '58 kW'
  },
  {
    id: 'sess-8320',
    date: '10 Sep 2026, 08:30 AM',
    stationName: 'Central Mumbai Charging Hub',
    bayId: 'BAY-02',
    vehicle: 'Tesla Model Y',
    energyDeliveredKwh: 48.6,
    duration: '54 mins',
    cost: '₹ 670.68',
    priorityTier: 'URGENT',
    status: 'COMPLETED',
    peakPower: '60 kW'
  },
  {
    id: 'sess-7994',
    date: '07 Sep 2026, 02:40 PM',
    stationName: 'Western Express Charging Hub',
    bayId: 'BAY-01',
    vehicle: 'Tesla Model Y',
    energyDeliveredKwh: 61.4,
    duration: '42 mins',
    cost: '₹ 982.40',
    priorityTier: 'HIGH',
    status: 'COMPLETED',
    peakPower: '60 kW'
  }
];

export const INITIAL_GRID_EVENTS = [
  {
    id: 'evt-01',
    timestamp: '11:42:15 PM',
    type: 'INFO',
    source: 'SCADA Node #05',
    message: 'Telemetry frame synchronized across 8 bay controllers at CyberHub Ultra-Fast Depot (BKC Demo).'
  },
  {
    id: 'evt-02',
    timestamp: '11:40:02 PM',
    type: 'SUCCESS',
    source: 'Grid Load Management Engine',
    message: 'Feeder bus voltage stabilized at nominal 230.8V RMS.'
  },
  {
    id: 'evt-03',
    timestamp: '11:35:18 PM',
    type: 'INFO',
    source: 'EV Dispatcher',
    message: 'EV_BAY_01 allocated URGENT priority tier (departure deadline 06:00 AM).'
  },
  {
    id: 'evt-04',
    timestamp: '11:31:40 PM',
    type: 'WARNING',
    source: 'Transformer TF-05',
    message: 'Primary winding temperature reached 41.2°C under sustained evening peak.'
  }
];
