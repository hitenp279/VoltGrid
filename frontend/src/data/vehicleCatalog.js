/**
 * Verified EV Vehicle Catalogue for VoltGrid.
 *
 * All specifications are anchored to manufacturer brochures and Indian/global
 * EV technical sheets for the exact listed battery variants. Never fabricate
 * unverified fields — leave unavailable attributes as null and mark status.
 */

export const SUPPORTED_CONNECTOR_TYPES = ['CCS2', 'Type 2', 'CHAdeMO'];

export const VEHICLE_CATALOG = [
  {
    id: 'tata-nexon-ev-45',
    manufacturer: 'Tata Motors',
    model: 'Nexon EV',
    variant: '45 kWh',
    batteryCapacityKwh: 45,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 7.2,
    maxDcPowerKw: 60,
    image: null,
    specSource: 'Tata.ev Nexon.ev 45 Technical Specifications (CCS2 port, 7.2 kW AC wallbox, 60 kW DC fast charger)',
    verificationStatus: 'Verified'
  },
  {
    id: 'tata-punch-ev-35',
    manufacturer: 'Tata Motors',
    model: 'Punch EV',
    variant: '35 kWh Long Range',
    batteryCapacityKwh: 35,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 7.2,
    maxDcPowerKw: 50,
    image: null,
    specSource: 'Tata Motors Punch.ev 35 kWh Long Range Brochure (CCS2 port, up to 7.2 kW AC wallbox, 50 kW DC)',
    verificationStatus: 'Verified'
  },
  {
    id: 'mahindra-be-6-59',
    manufacturer: 'Mahindra',
    model: 'BE 6',
    variant: '59 kWh',
    batteryCapacityKwh: 59,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 11.2,
    maxDcPowerKw: 140,
    image: null,
    specSource: 'Mahindra Electric SUV BE 6 59 kWh Specifications (CCS2 port, up to 11.2 kW AC, 140 kW DC)',
    verificationStatus: 'Verified'
  },
  {
    id: 'mahindra-xev-9e-59',
    manufacturer: 'Mahindra',
    model: 'XEV 9e',
    variant: '59 kWh',
    batteryCapacityKwh: 59,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 11.2,
    maxDcPowerKw: 140,
    image: null,
    specSource: 'Mahindra Electric SUV XEV 9e 59 kWh Specifications (CCS2 port, up to 11.2 kW AC, 140 kW DC)',
    verificationStatus: 'Verified'
  },
  {
    id: 'mg-zs-ev-50',
    manufacturer: 'MG Motor',
    model: 'ZS EV',
    variant: '50.3 kWh',
    batteryCapacityKwh: 50.3,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 7.4,
    maxDcPowerKw: 50,
    image: null,
    specSource: 'MG Motor India ZS EV 50.3 kWh Specifications (CCS2 port, 7.4 kW AC, 50 kW DC)',
    verificationStatus: 'Verified'
  },
  {
    id: 'hyundai-ioniq-5-72',
    manufacturer: 'Hyundai',
    model: 'IONIQ 5',
    variant: '72.6 kWh RWD',
    batteryCapacityKwh: 72.6,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 11,
    maxDcPowerKw: 350,
    image: null,
    specSource: 'Hyundai India IONIQ 5 72.6 kWh Brochure (CCS2 800V E-GMP, 11 kW AC, up to 350 kW DC)',
    verificationStatus: 'Verified'
  },
  {
    id: 'byd-atto-3-60',
    manufacturer: 'BYD',
    model: 'Atto 3',
    variant: '60.48 kWh',
    batteryCapacityKwh: 60.48,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 7,
    maxDcPowerKw: 80,
    image: null,
    specSource: 'BYD Auto India Atto 3 60.48 kWh Blade Battery Brochure (CCS2 port, 7 kW AC, 80 kW DC)',
    verificationStatus: 'Verified'
  },
  {
    id: 'tesla-model-y-lr-75',
    manufacturer: 'Tesla',
    model: 'Model Y',
    variant: 'Long Range AWD (75 kWh)',
    batteryCapacityKwh: 75,
    supportedConnectors: ['CCS2', 'Type 2'],
    maxAcPowerKw: 11,
    maxDcPowerKw: 250,
    image: null,
    specSource: 'EV-Database Tesla Model Y Long Range AWD 75 kWh usable CCS2 Specifications (11 kW AC, 250 kW DC)',
    verificationStatus: 'Verified'
  }
];

export function formatVehicleDisplayName(vehicle) {
  if (!vehicle) return '';
  if (vehicle.isCustom) {
    return (vehicle.model || vehicle.displayName || '').trim();
  }
  const base = [vehicle.manufacturer, vehicle.model].filter(Boolean).join(' ').trim();
  return vehicle.variant ? `${base} (${vehicle.variant})` : base;
}

export function getCatalogVehicleById(vehicleId) {
  if (!vehicleId) return null;
  return VEHICLE_CATALOG.find(v => v.id === vehicleId) || null;
}

export function findDefaultCatalogVehicle(profileVehicleName) {
  if (typeof profileVehicleName !== 'string' || !profileVehicleName.trim()) {
    return null;
  }
  const normalized = profileVehicleName.toLowerCase();
  return (
    VEHICLE_CATALOG.find(v =>
      normalized.includes(v.model.toLowerCase()) &&
      (v.manufacturer ? normalized.includes(v.manufacturer.toLowerCase()) || true : true)
    ) || null
  );
}

export function filterVehicleCatalog(query = '') {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) return VEHICLE_CATALOG;
  return VEHICLE_CATALOG.filter(v => {
    const haystack = [
      v.manufacturer,
      v.model,
      v.variant,
      `${v.batteryCapacityKwh} kwh`,
      ...(v.supportedConnectors || [])
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
