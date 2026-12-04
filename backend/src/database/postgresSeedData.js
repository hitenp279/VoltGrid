/**
 * PostgreSQL Stage 1 Demo Seed Data
 * Aligned with frontend Mumbai / Navi Mumbai demo stations and 60 kW DC standardisation.
 * Uses NULL for unverified ratings and omits fabricated user accounts.
 */

const DEMO_STATIONS = [
  {
    id: 'station-01',
    name: 'CyberHub Ultra-Fast Depot',
    area: 'Bandra Kurla Complex (BKC), Bandra East',
    location: 'Bandra Kurla Complex (BKC), Bandra East',
    address: 'Bandra Kurla Complex (BKC), Bandra East, Mumbai, MH',
    city: 'Mumbai, MH',
    is_demo_location: true,
    latitude: 19.0595,
    longitude: 72.863,
    distance_km: 0.8,
    rating: null,
    operator: 'VoltGrid Demo Substation #04 (BKC)',
    total_slots: 8,
    available_slots: 3,
    occupied_slots: 4,
    maintenance_slots: 1,
    max_power_kw: 60,
    connector_types: ['CCS2', 'CHAdeMO', 'Type 2'],
    pricing_per_kwh: 14.5,
    status: 'OPTIMAL',
    substation_id: 'SCADA-NODE-05',
    grid_zone: 'BKC Commercial Feeder (Demo)',
    current_grid_demand: 'HIGH',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Tesla Model Y', battery_pct: 78, allocated_power_kw: 7.2, priority: 'URGENT', departure_time: '06:00 AM' },
      { id: 'BAY-02', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Hyundai Ioniq 5', battery_pct: 42, allocated_power_kw: 3.6, priority: 'FLEXIBLE', departure_time: '12:30 PM' },
      { id: 'BAY-03', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-04', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-05', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Kia EV6', battery_pct: 55, allocated_power_kw: 3.6, priority: 'FLEXIBLE', departure_time: '03:00 PM' },
      { id: 'BAY-06', connector: 'CHAdeMO 60kW', connector_type: 'CHAdeMO', rated_power_kw: 60, status: 'MAINTENANCE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-07', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'OCCUPIED', vehicle: 'Tata Nexon EV', battery_pct: 88, allocated_power_kw: 7.2, priority: 'HIGH', departure_time: '07:30 AM' },
      { id: 'BAY-08', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null }
    ]
  },
  {
    id: 'station-02',
    name: 'Central Mumbai Charging Hub',
    area: 'Lower Parel',
    location: 'Lower Parel',
    address: 'Lower Parel, Mumbai, MH',
    city: 'Mumbai, MH',
    is_demo_location: true,
    latitude: 19.003,
    longitude: 72.8303,
    distance_km: 2.4,
    rating: null,
    operator: 'VoltGrid Demo Substation #11 (Lower Parel)',
    total_slots: 8,
    available_slots: 6,
    occupied_slots: 2,
    maintenance_slots: 0,
    max_power_kw: 60,
    connector_types: ['CCS2', 'Type 2'],
    pricing_per_kwh: 13.8,
    status: 'OPTIMAL',
    substation_id: 'SCADA-NODE-08',
    grid_zone: 'Lower Parel Commercial Feeder (Demo)',
    current_grid_demand: 'NORMAL',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-02', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Audi e-tron', battery_pct: 65, allocated_power_kw: 11.0, priority: 'HIGH', departure_time: '08:00 AM' },
      { id: 'BAY-03', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-04', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Mahindra XUV400', battery_pct: 51, allocated_power_kw: 7.2, priority: 'NORMAL', departure_time: '11:00 AM' },
      { id: 'BAY-05', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-06', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-07', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-08', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null }
    ]
  },
  {
    id: 'station-03',
    name: 'Western Express Charging Hub',
    area: 'Andheri East',
    location: 'Andheri East',
    address: 'Andheri East, Mumbai, MH',
    city: 'Mumbai, MH',
    is_demo_location: true,
    latitude: 19.1159,
    longitude: 72.8542,
    distance_km: 4.1,
    rating: null,
    operator: 'VoltGrid Demo Substation #02 (Andheri East)',
    total_slots: 10,
    available_slots: 2,
    occupied_slots: 8,
    maintenance_slots: 0,
    max_power_kw: 60,
    connector_types: ['CCS2', 'CHAdeMO', 'Type 2'],
    pricing_per_kwh: 16.0,
    status: 'HIGH_LOAD',
    substation_id: 'SCADA-NODE-02',
    grid_zone: 'Andheri East Transit Feeder (Demo)',
    current_grid_demand: 'CRITICAL',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Porsche Taycan', battery_pct: 34, allocated_power_kw: 60, priority: 'URGENT', departure_time: '05:30 AM' },
      { id: 'BAY-02', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'BMW i4', battery_pct: 60, allocated_power_kw: 22, priority: 'FLEXIBLE', departure_time: '02:00 PM' },
      { id: 'BAY-03', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-04', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Volvo C40', battery_pct: 45, allocated_power_kw: 50, priority: 'HIGH', departure_time: '07:00 AM' },
      { id: 'BAY-05', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'MG ZS EV', battery_pct: 72, allocated_power_kw: 7.2, priority: 'NORMAL', departure_time: '10:30 AM' },
      { id: 'BAY-06', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Tata Curvv EV', battery_pct: 38, allocated_power_kw: 7.2, priority: 'HIGH', departure_time: '08:15 AM' },
      { id: 'BAY-07', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-08', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'OCCUPIED', vehicle: 'BYD Atto 3', battery_pct: 80, allocated_power_kw: 3.6, priority: 'FLEXIBLE', departure_time: '04:00 PM' },
      { id: 'BAY-09', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'OCCUPIED', vehicle: 'Hyundai Kona', battery_pct: 69, allocated_power_kw: 3.6, priority: 'FLEXIBLE', departure_time: '05:00 PM' },
      { id: 'BAY-10', connector: 'CHAdeMO 60kW', connector_type: 'CHAdeMO', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Nissan Leaf', battery_pct: 91, allocated_power_kw: 3.6, priority: 'NORMAL', departure_time: '09:00 AM' }
    ]
  },
  {
    id: 'station-04',
    name: 'Navi Mumbai Charging Hub',
    area: 'Vashi',
    location: 'Vashi',
    address: 'Vashi, Navi Mumbai, MH',
    city: 'Navi Mumbai, MH',
    is_demo_location: true,
    latitude: 19.066,
    longitude: 73.0025,
    distance_km: 6.7,
    rating: null,
    operator: 'VoltGrid Demo Substation #01 (Vashi)',
    total_slots: 4,
    available_slots: 2,
    occupied_slots: 2,
    maintenance_slots: 0,
    max_power_kw: 60,
    connector_types: ['CCS2', 'Type 2'],
    pricing_per_kwh: 12.5,
    status: 'OPTIMAL',
    substation_id: 'SCADA-NODE-01',
    grid_zone: 'Vashi Commercial Feeder (Demo)',
    current_grid_demand: 'NORMAL',
    image: '/images/ev_charging_station.jpg',
    slots: [
      { id: 'BAY-01', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-02', connector: 'CCS2 60kW', connector_type: 'CCS2', rated_power_kw: 60, status: 'OCCUPIED', vehicle: 'Tata Tiago EV', battery_pct: 49, allocated_power_kw: 7.2, priority: 'NORMAL', departure_time: '09:30 AM' },
      { id: 'BAY-03', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'AVAILABLE', vehicle: null, battery_pct: null, allocated_power_kw: 0, priority: null, departure_time: null },
      { id: 'BAY-04', connector: 'Type 2 22kW', connector_type: 'Type 2', rated_power_kw: 22, status: 'OCCUPIED', vehicle: 'Citroen eC3', battery_pct: 62, allocated_power_kw: 3.3, priority: 'FLEXIBLE', departure_time: '01:00 PM' }
    ]
  }
];

const DEMO_EV_QUEUE = [
  {
    id: 'EV_BAY_01',
    station_id: 'station-01',
    slot_id: 'BAY-01',
    vehicle_name: 'Tesla Model Y',
    license_plate: null,
    battery_pct: 78,
    target_pct: 85,
    departure_time: '06:00 AM',
    time_remaining_minutes: 42,
    priority: 'URGENT',
    priority_reason: 'Departure imminent (< 45 min) with active priority allocation',
    nominal_power_kw: 7.2,
    current_power_kw: 7.2,
    throttled: false,
    status: 'FAST CHARGING',
    connector: 'CCS2 60kW'
  },
  {
    id: 'EV_BAY_02',
    station_id: 'station-01',
    slot_id: 'BAY-02',
    vehicle_name: 'Hyundai Ioniq 5',
    license_plate: null,
    battery_pct: 42,
    target_pct: 85,
    departure_time: '12:30 PM',
    time_remaining_minutes: 240,
    priority: 'FLEXIBLE',
    priority_reason: 'Departure in 6.5 hours; eligible for grid load shedding',
    nominal_power_kw: 3.6,
    current_power_kw: 3.6,
    throttled: false,
    status: 'CHARGING',
    connector: 'CCS2 60kW'
  },
  {
    id: 'EV_BAY_05',
    station_id: 'station-01',
    slot_id: 'BAY-05',
    vehicle_name: 'Kia EV6',
    license_plate: null,
    battery_pct: 55,
    target_pct: 80,
    departure_time: '03:00 PM',
    time_remaining_minutes: 380,
    priority: 'FLEXIBLE',
    priority_reason: 'Long dwell time (> 8 hrs); scheduled during off-peak window',
    nominal_power_kw: 3.6,
    current_power_kw: 3.6,
    throttled: false,
    status: 'CHARGING',
    connector: 'CCS2 60kW'
  },
  {
    id: 'EV_BAY_07',
    station_id: 'station-01',
    slot_id: 'BAY-07',
    vehicle_name: 'Tata Nexon EV',
    license_plate: null,
    battery_pct: 88,
    target_pct: 100,
    departure_time: '07:30 AM',
    time_remaining_minutes: 70,
    priority: 'HIGH',
    priority_reason: 'Departure in 1.2 hours; top-up phase to 100%',
    nominal_power_kw: 7.2,
    current_power_kw: 7.2,
    throttled: false,
    status: 'CHARGING',
    connector: 'Type 2 22kW'
  }
];

const QUEUE_BY_SLOT_KEY = new Map(
  DEMO_EV_QUEUE.map((q) => [`${q.station_id}:${q.slot_id}`, q])
);

const DEMO_CHARGING_SESSIONS = DEMO_STATIONS.flatMap((st) =>
  st.slots
    .filter((sl) => sl.status === 'OCCUPIED')
    .map((sl) => {
      const queueMatch = QUEUE_BY_SLOT_KEY.get(`${st.id}:${sl.id}`);
      const batteryPct = sl.battery_pct;
      const targetPct = queueMatch
        ? Math.max(queueMatch.target_pct, batteryPct + 1)
        : Math.min(100, Math.max(85, batteryPct + 9));
      const powerKw = Number(sl.allocated_power_kw || 7.2);
      return {
        station_id: st.id,
        slot_id: sl.id,
        vehicle_id: null,
        vehicle_name: sl.vehicle,
        is_custom_vehicle: false,
        spec_verification_status: 'DEMO_SEEDED',
        battery_capacity_kwh: null,
        start_soc_pct: batteryPct,
        battery_pct: batteryPct,
        target_pct: targetPct,
        energy_delivered_kwh: 0,
        requested_power_kw: powerKw,
        vehicle_max_kw: null,
        port_max_kw: sl.rated_power_kw,
        grid_allocated_kw: powerKw,
        nominal_power_kw: powerKw,
        current_power_kw: powerKw,
        priority: sl.priority || 'NORMAL',
        departure_time: sl.departure_time || '09:00 AM',
        duration_seconds: 0,
        estimated_minutes_remaining: queueMatch ? queueMatch.time_remaining_minutes : 60,
        connector: sl.connector,
        pricing_per_kwh: st.pricing_per_kwh,
        cost_sofar: 0,
        status: 'CHARGING',
        is_active: true
      };
    })
);

const DEMO_EVENTS = [
  {
    id: 'evt-01',
    display_time: '11:42:15 PM',
    type: 'INFO',
    source: 'SCADA Node #05',
    message: 'Telemetry frame synchronized across 8 bay controllers at CyberHub Ultra-Fast Depot (BKC Demo).'
  },
  {
    id: 'evt-02',
    display_time: '11:40:02 PM',
    type: 'SUCCESS',
    source: 'Grid Load Management Engine',
    message: 'Feeder bus voltage stabilized at nominal 230.8V RMS.'
  },
  {
    id: 'evt-03',
    display_time: '11:35:18 PM',
    type: 'INFO',
    source: 'EV Dispatcher',
    message: 'EV_BAY_01 allocated URGENT priority tier (departure deadline 06:00 AM).'
  },
  {
    id: 'evt-04',
    display_time: '11:31:40 PM',
    type: 'WARNING',
    source: 'Transformer TF-05',
    message: 'Primary winding temperature reached 41.2°C under sustained evening peak.'
  }
];

module.exports = {
  DEMO_STATIONS,
  DEMO_EV_QUEUE,
  DEMO_CHARGING_SESSIONS,
  DEMO_EVENTS
};
