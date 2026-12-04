const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = require('../server');
const config = require('../src/config');

async function runStage5Tests() {
  let serverInfo = null;
  try {
    // 1. Verify production config validation rejects missing secrets or wildcard CORS
    assert.throws(
      () =>
        config.validateProductionConfig({
          env: 'production',
          postgres: { host: 'localhost', password: '' },
          firebase: { projectId: '' },
          server: { corsOrigins: ['*'] }
        }),
      /Invalid production configuration/
    );

    // Valid production config passes
    assert.doesNotThrow(() =>
      config.validateProductionConfig({
        env: 'production',
        postgres: { connectionString: 'postgresql://user:pass@db.example.com:5432/VoltGrid' },
        firebase: { projectId: 'major-project-user' },
        server: { corsOrigins: ['https://voltgrid.example.com'] }
      })
    );

    // 2. Verify /health and /ready endpoints on live server
    serverInfo = await app.startServer({
      port: 0,
      enableAltPort: false,
      startTelemetry: false
    });
    const baseUrl = `http://127.0.0.1:${serverInfo.port}`;

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.status, 'ALIVE');

    const readyRes = await fetch(`${baseUrl}/ready`);
    assert.equal(readyRes.status, 200);
    const readyJson = await readyRes.json();
    assert.equal(readyJson.ok, true);
    assert.equal(readyJson.database, 'connected');
    assert.equal(readyJson.auth.tokenVerificationOperational, true);

    // 3. Verify frontend production dist bundle strips dev hooks, localhost API fallback & backend secrets
    const distDir = path.join(__dirname, '../../frontend/dist/assets');
    assert.ok(fs.existsSync(distDir), 'frontend/dist/assets must exist after npm run build');
    const jsFiles = fs.readdirSync(distDir).filter((f) => f.endsWith('.js'));
    assert.ok(jsFiles.length >= 1, 'Built JS asset must exist');
    for (const file of jsFiles) {
      const content = fs.readFileSync(path.join(distDir, file), 'utf8');
      assert.equal(content.includes('__VOLTGRID_TEST_HOOKS__'), false, `${file} must not expose dev-only test hooks`);
      assert.equal(content.includes('127.0.0.1:8000'), false, `${file} must not bake localhost:8000 into production bundle`);
      assert.equal(content.includes('BEGIN PRIVATE KEY'), false, `${file} must never contain private keys`);
      assert.equal(content.includes('PGPASSWORD'), false, `${file} must never contain DB env names/secrets`);
    }

    console.log('STAGE5_READINESS_TESTS_PASSED: Env validation, /health, /ready & prod bundle hygiene verified.');
  } finally {
    if (serverInfo) {
      await app.stopServer({ closeDbPool: true });
    }
  }
}

runStage5Tests().catch((err) => {
  console.error('❌ Stage 5 readiness tests failed:', err);
  process.exit(1);
});
