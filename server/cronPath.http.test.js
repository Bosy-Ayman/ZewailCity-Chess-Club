// The scheduled paths are still wired after the split.
//
// A cron that stops firing looks green from the outside: the route answers, the site works,
// and the damage only shows up days later as stale ratings. So this file calls every cron
// path the app registers, once with the secret and once without, and requires:
//
//   with the right secret    the handler reaches the job body (anything but 401 or 503;
//                            without a database the job itself throws, and that 500 is the
//                            handler having run)
//   without the secret       401, so the gate has not moved
//
// The routes are listed here rather than discovered, so deleting one from the app fails the
// test instead of quietly dropping a job.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const app = require('./httpTestApp');

const CRON_SECRET = 'cron-path-test-secret';
process.env.CRON_SECRET = CRON_SECRET;

// Every path the app registers under /api/cron, and the three vercel.json schedules.
const CRON_PATHS = [
  '/api/cron/puzzle-notifications',
  '/api/cron/match-reminders',
  '/api/cron/email-queue',
  '/api/cron/profile-ratings',
  '/api/cron/chesshub-results',
  '/api/cron/chesshub-discovery'
];

const VERCEL_SCHEDULED = [
  '/api/cron/email-queue',
  '/api/cron/chesshub-discovery',
  '/api/cron/chesshub-results'
];

let server;
let base;

test.before(async () => {
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.close().catch(() => {});
});

const callCron = async (path, { secret = CRON_SECRET } = {}) => {
  const response = await fetch(base + path, {
    headers: secret ? { Authorization: `Bearer ${secret}` } : {}
  });
  let payload = null;
  try { payload = await response.json(); } catch (error) { payload = null; }
  return { status: response.status, payload };
};

for (const path of CRON_PATHS) {
  test(`the scheduled job runs behind its secret: ${path}`, async () => {
    const result = await callCron(path);
    assert.notEqual(result.status, 401, `${path} refused the configured secret`);
    assert.notEqual(result.status, 503, `${path} says CRON_SECRET is not configured`);
    assert.notEqual(result.status, 404, `${path} is not registered`);
    // 200 when the job completes, 500 when the stubbed database refuses it. Either way the
    // handler ran, which is what this test is for.
    assert.ok([200, 500].includes(result.status), `${path} answered ${result.status} ${JSON.stringify(result.payload)}`);
  });

  test(`the scheduled job still refuses a caller without the secret: ${path}`, async () => {
    const result = await callCron(path, { secret: null });
    assert.equal(result.status, 401, `${path} answered ${result.status} to an unauthenticated caller`);
  });
}

test('the three paths vercel.json schedules are all registered cron paths', () => {
  for (const path of VERCEL_SCHEDULED) {
    assert.ok(CRON_PATHS.includes(path), `${path} is scheduled but not covered here`);
  }
  assert.equal(CRON_PATHS.length, 6);
});
