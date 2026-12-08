// Scheduled-route authentication. These exercise the real Express app over HTTP;
// every asserted path rejects before touching Mongo, so no database is needed.
//
// Requiring server.js also starts its own background sync timers, so this file
// runs its own harness and exits explicitly instead of relying on node:test's
// default runner exit.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Never let server.js load a developer .env: this suite asserts the config
// contract itself and must not reach a real database.
process.env.ZC_SKIP_DOTENV = '1';
process.env.NODE_ENV = 'production'; // never bind the app's own port
// Route-level assertions only: skip the DB middleware so no connection is made.
process.env.ZC_SKIP_DB = '1';
// Startup contract only; the routes below never reach these.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-for-requests';
process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/zc_test_never_connected';

const app = require('./server');

const withServer = async (fn) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await fn('http://127.0.0.1:' + port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};
test('the discovery cron route refuses requests without the secret', async () => {
  const previous = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  try {
    await withServer(async (base) => {
      const unconfigured = await fetch(base + '/api/cron/chesshub-discovery');
      assert.equal(unconfigured.status, 503, 'no secret configured is a 503, never an open door');

      process.env.CRON_SECRET = 'integration-secret-value';
      assert.equal((await fetch(base + '/api/cron/chesshub-discovery')).status, 401, 'missing header');
      assert.equal((await fetch(base + '/api/cron/chesshub-discovery', { headers: { authorization: 'Bearer nope' } })).status, 401, 'wrong bearer');
      assert.equal((await fetch(base + '/api/cron/chesshub-discovery?secret=nope')).status, 401, 'wrong query secret');
    });
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
});

test('discovery admin routes require staff authentication', async () => {
  await withServer(async (base) => {
    const cases = [
      ['GET', '/api/chesshub/admin/candidates'],
      ['PUT', '/api/chesshub/admin/candidates/some-slug/approve'],
      ['PUT', '/api/chesshub/admin/candidates/some-slug/reject'],
      ['POST', '/api/chesshub/admin/discovery/run']
    ];
    for (const [method, path] of cases) {
      const response = await fetch(base + path, { method });
      assert.equal(response.status, 401, path + ' must not be public');
    }
  });
});

test('the existing manual registration route is still protected', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/api/chesshub/admin/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.chess.com/tournament/live/arena/bullet-brawl-4509229' })
    });
    assert.equal(response.status, 401, 'manual registration stays behind staff auth');
  });
});

// server.js keeps background timers alive, so report and exit deterministically.
let failures = 0;
let passed = 0;
test.afterEach((t) => { if (t.error) failures += 1; else passed += 1; });
test.after(() => {
  console.log('# pass ' + passed);
  console.log('# fail ' + failures);
  setTimeout(() => process.exit(failures > 0 ? 1 : 0), 50).unref();
});
