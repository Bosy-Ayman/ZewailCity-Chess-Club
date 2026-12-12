// Scheduled-route authentication. These exercise the real Express app over HTTP;
// every asserted path rejects before touching Mongo, so no database is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const app = require('./httpTestApp');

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
