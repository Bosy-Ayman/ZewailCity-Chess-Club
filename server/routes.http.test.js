// A smoke net over the whole HTTP surface, through the real middleware.
//
// The server is one 13,900-line file today and the plan is to split it into domains. The risk
// in that refactor is not a compile error, it is a route that quietly stops being wired, or a
// gate that moves behind a database call and starts answering 500 instead of 401. This test
// boots the app and calls every route in server/routeContract.json with no session, then
// checks the class each route must answer:
//
//   session  a route that needs a signed-in member: 401 or 403, never 500
//   cron     a scheduled route: 401 without the cron secret
//   public   a route anyone may call: never 401 or 403, and never the router's own 404
//
// The database is bypassed (ZC_SKIP_DB) and queries fail immediately, so a public route that
// reads the database answers 500 from its handler. That 500 is the handler being reached,
// which is what this net is checking. Payload correctness is not its job.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const mongoose = require('mongoose');
const app = require('./httpTestApp');
process.env.CRON_SECRET = 'routes-smoke-cron-secret';

const contract = JSON.parse(fs.readFileSync(path.join(__dirname, 'routeContract.json'), 'utf8'));

const OBJECT_ID = '507f1f77bcf86cd799439011';
const concrete = (routePath) => routePath.replace(/:[A-Za-z]+/g, (token) => (
  /email/i.test(token) ? 'nobody@zc.test' : OBJECT_ID
));

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.close().catch(() => {});
});

// No token, no cookies, no cron secret: a stranger knocking.
const knock = async (route) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(base + concrete(route.path), {
      method: route.method,
      headers: { 'Content-Type': 'application/json' },
      body: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method) ? '{}' : undefined,
      signal: controller.signal
    });
    const contentType = response.headers.get('content-type') || '';
    const body = await response.text();
    return { status: response.status, contentType, body };
  } catch (error) {
    return { status: 0, contentType: '', body: String(error.message || error) };
  } finally {
    clearTimeout(timer);
  }
};

// A handful at a time: the whole surface in one pass, without waiting on a slow outbound call
// for each route in turn.
const knockAll = async (routes) => {
  const results = [];
  const queue = routes.slice();
  const workers = Array.from({ length: 8 }, async () => {
    while (queue.length) {
      const route = queue.shift();
      results.push({ route, response: await knock(route) });
    }
  });
  await Promise.all(workers);
  return results;
};

const isRouterOwn404 = (response) => (
  response.status === 404 && /<html/i.test(response.body) && /Cannot (GET|POST|PUT|PATCH|DELETE)/i.test(response.body)
);

const label = (route) => `${route.method} ${route.path}`;

let cachedResults = null;
const allResults = async () => {
  if (!cachedResults) cachedResults = await knockAll(contract.routes);
  return cachedResults;
};

test('every route the server defines is classified in the contract', (t) => {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const defined = new Set();
  const pattern = /^app\.(get|post|put|patch|delete)\(\s*'([^']+)'/gm;
  let match = pattern.exec(source);
  while (match) {
    defined.add(`${match[1].toUpperCase()} ${match[2]}`);
    match = pattern.exec(source);
  }
  const classified = new Set(contract.routes.map(label));
  const missing = [...defined].filter((route) => !classified.has(route));
  const stale = [...classified].filter((route) => !defined.has(route));
  assert.deepStrictEqual(missing, [], `routes defined but not in server/routeContract.json: ${missing.join(', ')}`);
  assert.deepStrictEqual(stale, [], `routes in the contract that server.js no longer defines: ${stale.join(', ')}`);
  assert.strictEqual(contract.routes.length, defined.size);
  t.diagnostic(`contract covers ${defined.size} routes`);
});

test('routes that need a session answer 401 or 403, never 500', async (t) => {
  const routes = contract.routes.filter((route) => route.access === 'session');
  const results = (await allResults()).filter(({ route }) => route.access === 'session');
  const wrong = results
    .filter(({ response }) => response.status !== 401 && response.status !== 403)
    .map(({ route, response }) => `${label(route)} answered ${response.status}`);
  assert.deepStrictEqual(wrong, []);
  const serverErrors = results.filter(({ response }) => response.status >= 500).map(({ route }) => label(route));
  assert.deepStrictEqual(serverErrors, [], 'a gate is sitting behind a database call');
  t.diagnostic(`${routes.length} session routes answer 401 or 403 without a session`);
});

test('cron routes answer 401 without the cron secret', async (t) => {
  const routes = contract.routes.filter((route) => route.access === 'cron');
  const results = (await allResults()).filter(({ route }) => route.access === 'cron');
  assert.ok(routes.length >= 6, `expected the scheduled routes, found ${routes.length}`);
  const wrong = results
    .filter(({ response }) => response.status !== 401)
    .map(({ route, response }) => `${label(route)} answered ${response.status}`);
  assert.deepStrictEqual(wrong, []);
  t.diagnostic(`${routes.length} cron routes answer 401 without the secret`);
});

test('public routes never demand a session', async (t) => {
  const results = (await allResults()).filter(({ route }) => route.access === 'public');
  const gated = results
    .filter(({ response }) => response.status === 401 || response.status === 403)
    .map(({ route, response }) => `${label(route)} answered ${response.status}`);
  assert.deepStrictEqual(gated, []);
  t.diagnostic(`${results.length} public routes are reachable without a session`);
});

test('public routes are wired, not dropped', async () => {
  const results = (await allResults()).filter(({ route }) => route.access === 'public');
  const dropped = results
    .filter(({ route, response }) => isRouterOwn404(response) && !route.deferToRouter)
    .map(({ route }) => `${label(route)} fell through to the router's own 404`);
  assert.deepStrictEqual(dropped, []);
});

test('no route answers with a server error before it has decided about the caller', async () => {
  // A 500 on an anonymous call is only acceptable where the handler was reached: public
  // routes reading a bypassed database. Session and cron routes must decide first.
  const results = await allResults();
  const premature = results
    .filter(({ route, response }) => route.access !== 'public' && response.status >= 500)
    .map(({ route, response }) => `${label(route)} answered ${response.status}`);
  assert.deepStrictEqual(premature, []);
});

test('an unknown path answers 404', async () => {
  const response = await knock({ method: 'GET', path: '/api/this-route-does-not-exist' });
  assert.strictEqual(response.status, 404);
  const post = await knock({ method: 'POST', path: '/api/this-route-does-not-exist' });
  assert.strictEqual(post.status, 404);
});


test('profile photo writes explain the missing session for both methods', async () => {
  for (const method of ['PUT', 'POST']) {
    const response = await fetch(`${base}/api/profile/image`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fixture@example.test' }),
    });
    assert.strictEqual(response.status, 401);
    assert.strictEqual((await response.json()).code, 'NO_AUTH_HEADER');
  }
});
