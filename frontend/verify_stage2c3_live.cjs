const { chromium } = require('C:/Users/Lenovo/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const BACKEND_URL = 'http://127.0.0.1:8000';
const FRONTEND_URL = 'http://localhost:5173';
const SCREENSHOT_DIR = path.join(__dirname, 'test-results', 'stage2c3');

if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

async function apiJson(urlPath, { method = 'GET', body = null } = {}) {
  const res = await fetch(`${BACKEND_URL}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== null ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

async function waitForTelemetrySync(page, predicateFn, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await page.evaluate(predicateFn);
    if (ok) return;
    await page.waitForTimeout(300);
  }
}

async function runStage2c3Playwright() {
  const suffix = Date.now();
  const driverUid = `pw-2c3-driver-${suffix}`;
  const driverEmail = `pw2c3-${suffix}@voltgrid.test`;
  const adminUid = `pw-2c3-admin-${suffix}`;

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  try {
    // Sync driver profile into PostgreSQL
    const profRes = await apiJson('/api/users/profile', {
      method: 'POST',
      body: { uid: driverUid, name: 'Stage 2C.3 Driver', email: driverEmail, role: 'user' }
    });
    assert.equal(profRes.status, 200);

    // 1. Open frontend & authenticate as Driver via test hooks
    await page.goto(FRONTEND_URL, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);

    await page.evaluate(({ uid, email }) => {
      window.__VOLTGRID_TEST_HOOKS__.setAuth({
        isAuthenticated: true,
        isGuest: false,
        role: 'user',
        profileSynced: true,
        profileSyncError: null,
        user: {
          uid,
          name: 'Stage 2C.3 Driver',
          email,
          role: 'user',
          vehicle: 'Tata Motors Nexon EV (45 kWh)',
          plate: 'MH-01-EV-400A'
        },
        loading: false
      });
      window.__VOLTGRID_TEST_HOOKS__.setUserNavTab('stations');
    }, { uid: driverUid, email: driverEmail });
    await page.waitForTimeout(600);

    // ------------------------------------------------------------------
    // Scenario 1: One 60kW EV at full rate via UI StationDetailModal on station-02 BAY-01
    // ------------------------------------------------------------------
    const st2Card = page.locator('div', { hasText: 'Central Mumbai Charging Hub' }).filter({ has: page.locator('button:has-text("Select Charger Bay & Start")') }).last();
    await st2Card.locator('button:has-text("Select Charger Bay & Start")').click();
    await page.waitForSelector('text=Select Charging Bay');

    await page.click('button:has-text("BAY-01")');
    await page.click('button:has-text("Flexible (Grid-Aware)")');
    await page.waitForTimeout(400);
    await page.click('button:has-text("Confirm & Start Active Charging Session")');

    await page.waitForSelector('[data-testid="active-session-status-badge"]');
    await page.waitForTimeout(800);
    const soloStatus = await page.textContent('[data-testid="active-session-status-badge"]');
    assert.equal(soloStatus.trim(), 'CHARGING');
    const soloText = await page.textContent('main');
    assert.ok(soloText.includes('60'), 'Solo 60 kW session should deliver 60 kW');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-one-60kw-ev-full-rate.png'), fullPage: true });
    console.log('✓ 01-one-60kw-ev-full-rate.png');

    // ------------------------------------------------------------------
    // Scenario 2: Four simultaneous 60kW EVs on SCADA-NODE-08 (station-02) -> 373.60 A, WARNING
    // ------------------------------------------------------------------
    for (const [slotId, priority, veh] of [
      ['BAY-03', 'NORMAL', 'MG ZS EV'],
      ['BAY-07', 'HIGH', 'Hyundai IONIQ 5'],
      ['BAY-08', 'URGENT', 'Kia EV6']
    ]) {
      const res = await apiJson(`/api/stations/station-02/slots/${slotId}/session`, {
        method: 'POST',
        body: {
          vehicleName: veh,
          priority,
          startSocPct: 28,
          targetPct: 85,
          vehicleMaxKw: 60,
          requestedPowerKw: 60
        }
      });
      assert.equal(res.status, 200);
    }

    // Switch to Admin Overview
    await page.evaluate(({ uid }) => {
      window.__VOLTGRID_TEST_HOOKS__.setAuth({
        isAuthenticated: true,
        isGuest: false,
        role: 'admin',
        profileSynced: true,
        profileSyncError: null,
        user: {
          uid,
          name: 'Chief SCADA Controller',
          email: 'scada.admin@voltgrid.test',
          role: 'admin',
          vehicle: 'SCADA Admin Node',
          plate: 'SYS-ADMIN-01'
        },
        loading: false
      });
      window.__VOLTGRID_TEST_HOOKS__.setAdminViewMode('admin');
      window.__VOLTGRID_TEST_HOOKS__.setAdminNavTab('overview');
    }, { uid: adminUid });

    await page.evaluate(() => window.__VOLTGRID_TEST_HOOKS__.refreshBackendTelemetry?.());
    await page.waitForSelector('[data-testid="feeder-card-SCADA-NODE-08"]');
    await page.waitForTimeout(3500);

    const sub8FourText = await page.textContent('[data-testid="feeder-card-SCADA-NODE-08"]');
    assert.ok(sub8FourText.includes('373.60 A'), `Expected 373.60 A on SCADA-NODE-08, got: ${sub8FourText}`);
    assert.ok(sub8FourText.includes('WARNING'), 'Expected WARNING state at 93.4%');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-four-60kw-evs-scada-node-08.png'), fullPage: true });
    console.log('✓ 02-four-60kw-evs-scada-node-08.png');

    // ------------------------------------------------------------------
    // Scenario 3: Fifth EV causing contention throttling (BAY-05 22kW HIGH -> BAY-01 FLEXIBLE throttled)
    // ------------------------------------------------------------------
    const fifthRes = await apiJson('/api/stations/station-02/slots/BAY-05/session', {
      method: 'POST',
      body: {
        vehicleName: 'BYD Atto 3 (Contender)',
        priority: 'HIGH',
        startSocPct: 22,
        targetPct: 80,
        vehicleMaxKw: 22,
        requestedPowerKw: 22
      }
    });
    assert.equal(fifthRes.status, 200);
    await page.waitForTimeout(3600);

    const sub8FiveText = await page.textContent('[data-testid="feeder-card-SCADA-NODE-08"]');
    assert.ok(sub8FiveText.includes('CRITICAL'), `Expected CRITICAL state on 5th EV contention, got: ${sub8FiveText}`);
    assert.ok(sub8FiveText.includes('Throttled'), 'Expected Throttled badge on 5th EV contention');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-fifth-ev-contention-throttled.png'), fullPage: true });
    console.log('✓ 03-fifth-ev-contention-throttled.png');

    // Also capture Scenario 7: Driver Curtailed Charging Experience while BAY-01 is THROTTLED
    await page.evaluate(({ uid, email }) => {
      window.__VOLTGRID_TEST_HOOKS__.setAuth({
        isAuthenticated: true,
        isGuest: false,
        role: 'user',
        profileSynced: true,
        profileSyncError: null,
        user: {
          uid,
          name: 'Stage 2C.3 Driver',
          email,
          role: 'user',
          vehicle: 'Tata Motors Nexon EV (45 kWh)',
          plate: 'MH-01-EV-400A'
        },
        loading: false
      });
      window.__VOLTGRID_TEST_HOOKS__.setUserNavTab('session');
    }, { uid: driverUid, email: driverEmail });
    await page.waitForTimeout(3500);
    await page.waitForSelector('[data-testid="active-session-throttled-banner"]');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-driver-curtailed-charging.png'), fullPage: true });
    console.log('✓ 07-driver-curtailed-charging.png');

    // Mobile layout of Driver Active Charging (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '10-mobile-390px-driver-active.png'), fullPage: true });
    console.log('✓ 10-mobile-390px-driver-active.png');
    await page.setViewportSize({ width: 1440, height: 900 });

    // Switch back to Admin and stop BAY-05 so we return to 4 x 60kW before Stress demo
    await apiJson('/api/stations/station-02/slots/BAY-05/stop', { method: 'POST' });
    await page.evaluate(({ uid }) => {
      window.__VOLTGRID_TEST_HOOKS__.setAuth({
        isAuthenticated: true,
        isGuest: false,
        role: 'admin',
        profileSynced: true,
        profileSyncError: null,
        user: {
          uid,
          name: 'Chief SCADA Controller',
          email: 'scada.admin@voltgrid.test',
          role: 'admin',
          vehicle: 'SCADA Admin Node',
          plate: 'SYS-ADMIN-01'
        },
        loading: false
      });
      window.__VOLTGRID_TEST_HOOKS__.setAdminViewMode('admin');
      window.__VOLTGRID_TEST_HOOKS__.setAdminNavTab('overview');
    }, { uid: adminUid });
    await page.waitForTimeout(3600);

    // ------------------------------------------------------------------
    // Scenario 4: External Stress (220A) and Flexible-Session Curtailment / Pausing
    // ------------------------------------------------------------------
    await page.click('button:has-text("Simulate Stress")');
    await page.waitForTimeout(3600);
    const sub8StressText = await page.textContent('[data-testid="feeder-card-SCADA-NODE-08"]');
    assert.ok(sub8StressText.includes('220'), `Expected +220 A external stress on SCADA-NODE-08, got: ${sub8StressText}`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-external-stress-curtailment.png'), fullPage: true });
    console.log('✓ 04-external-stress-curtailment.png');

    // ------------------------------------------------------------------
    // Scenario 6: Admin Telemetry Dashboard with 400A Charts & 30/60/75°C Thermal Diagnostics
    // ------------------------------------------------------------------
    await page.click('button:has-text("Grid Telemetry")');
    await page.waitForSelector('[data-testid="transformer-feeder-panel"]');
    await page.waitForTimeout(1000);
    const telText = await page.textContent('main');
    assert.ok(telText.includes('400 A'), 'Telemetry tab must display 400 A limit');
    assert.ok(telText.includes('60°C Warning') && telText.includes('75°C Critical'), 'Thermal panel must show 30/60/75°C scale');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-admin-telemetry-400a-charts.png'), fullPage: true });
    console.log('✓ 06-admin-telemetry-400a-charts.png');

    // ------------------------------------------------------------------
    // Scenario 5: Stress Removal and Automatic Recovery
    // ------------------------------------------------------------------
    await page.click('button:has-text("Overview")');
    await page.waitForTimeout(600);
    await page.click('button:has-text("Reset Grid")');
    await page.waitForTimeout(3600);
    const sub8RecovText = await page.textContent('[data-testid="feeder-card-SCADA-NODE-08"]');
    assert.ok(sub8RecovText.includes('373.60 A'), `Expected 373.60 A recovered on SCADA-NODE-08, got: ${sub8RecovText}`);
    assert.ok(sub8RecovText.includes('4 Dynamic'), 'Expected 4 Dynamic sessions active after recovery');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-stress-removed-recovery.png'), fullPage: true });
    console.log('✓ 05-stress-removed-recovery.png');

    // Tablet (1024x768) & Mobile (390x844) Admin Feeder Dashboard layouts
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-tablet-1024px-admin-feeders.png'), fullPage: true });
    console.log('✓ 08-tablet-1024px-admin-feeders.png');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09-mobile-390px-admin-feeders.png'), fullPage: true });
    console.log('✓ 09-mobile-390px-admin-feeders.png');

    // Filter out expected benign network errors during cleanup if any; require zero runtime errors
    const fatalConsoleErrors = consoleErrors.filter((e) => !e.includes('favicon'));
    assert.equal(pageErrors.length, 0, `Page errors detected: ${pageErrors.join(' | ')}`);
    assert.equal(fatalConsoleErrors.length, 0, `Console errors detected: ${fatalConsoleErrors.join(' | ')}`);
    console.log('PLAYWRIGHT_STAGE2C3_DEMO_PASSED: All 10 screenshots captured with zero runtime errors.');
  } finally {
    // Release all temporary test bays & stress cleanly
    await apiJson('/api/telemetry/stress', { method: 'POST', body: { enabled: false } }).catch(() => {});
    for (const slotId of ['BAY-01', 'BAY-03', 'BAY-05', 'BAY-07', 'BAY-08']) {
      await apiJson(`/api/stations/station-02/slots/${slotId}/stop`, { method: 'POST' }).catch(() => {});
    }
    await browser.close();
  }
}

runStage2c3Playwright().catch((err) => {
  console.error('❌ Playwright Stage 2C.3 demonstration failed:', err);
  process.exit(1);
});
