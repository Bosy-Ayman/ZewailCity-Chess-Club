// The HTTP stack moved out of server.js into applyHttpStack(). What can break silently:
// the registration order, the raw-body hook, and the limiter split. None of those show up
// as a failing route: the site still answers, and the first symptom is a webhook signature
// that stops verifying or a limiter that stops limiting.
//
// So this pins the order, exercises the hooks the way express calls them, and then boots a
// real express app through the same function to prove a JSON body still arrives parsed.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const { applyHttpStack, connectDB, describeMongoFailure, getMongoUri, getMongoOptions } = require('./http');

const makeDeps = (overrides = {}) => {
  const calls = [];
  const deps = {
    express: {
      json: (options) => ({ name: 'json', options }),
      urlencoded: (options) => ({ name: 'urlencoded', options })
    },
    cors: (options) => ({ name: 'cors', options }),
    getAppBaseUrl: () => 'https://zc-chess-club.vercel.app',
    publicApiRateLimit: (req, res, next) => {
      calls.push('publicApiRateLimit');
      next();
    },
    publicMutationRateLimit: (req, res, next) => {
      calls.push('publicMutationRateLimit');
      next();
    },
    ensureEmailDeliveryIndexes: async () => {},
    dbState: { promise: null },
    ...overrides
  };
  return { deps, calls };
};

const recordApp = () => {
  const registered = [];
  return {
    registered,
    use: (pathOrHandler, maybeHandler) => {
      if (typeof pathOrHandler === 'string') registered.push({ path: pathOrHandler, handler: maybeHandler });
      else registered.push({ path: null, handler: pathOrHandler });
    }
  };
};

test('the stack registers in the order it was written inline', () => {
  const { deps } = makeDeps();
  const app = recordApp();
  applyHttpStack(app, deps);
  const names = app.registered.map((entry) => entry.path || entry.handler.name);
  assert.deepEqual(names, ['cors', 'json', 'urlencoded', '/api', '', 'connectDB']);
  assert.equal(app.registered[5].handler, connectDB, 'the database guard must mount last, after the limiter');
});

test('the raw-body hook captures the Resend webhook and nothing else', () => {
  const { deps } = makeDeps();
  const app = recordApp();
  applyHttpStack(app, deps);
  const jsonOptions = app.registered.find((entry) => entry.handler.name === 'json').handler.options;
  assert.equal(jsonOptions.limit, '15mb');

  const webhook = { originalUrl: '/api/email/webhooks/resend', rawBody: undefined };
  jsonOptions.verify(webhook, {}, Buffer.from('{"type":"email.delivered"}'));
  assert.ok(Buffer.isBuffer(webhook.rawBody), 'the webhook needs its raw bytes for signature verification');
  assert.equal(webhook.rawBody.toString(), '{"type":"email.delivered"}');

  const ordinary = { originalUrl: '/api/tournaments', rawBody: undefined };
  jsonOptions.verify(ordinary, {}, Buffer.from('{}'));
  assert.equal(ordinary.rawBody, undefined, 'ordinary requests must not carry a copy of the body');
});

test('the /api limiter still splits reads from writes', () => {
  const { deps, calls } = makeDeps();
  const app = recordApp();
  applyHttpStack(app, deps);
  const limiter = app.registered.find((entry) => entry.path === '/api').handler;
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    limiter({ method }, {}, () => {});
  }
  limiter({ method: 'POST' }, {}, () => {});
  limiter({ method: 'DELETE' }, {}, () => {});
  assert.deepEqual(calls, [
    'publicApiRateLimit', 'publicApiRateLimit', 'publicApiRateLimit',
    'publicMutationRateLimit', 'publicMutationRateLimit'
  ]);
});

test('the security headers are still set, and HSTS only over https', () => {
  const { deps } = makeDeps();
  const app = recordApp();
  applyHttpStack(app, deps);
  const headers = app.registered.find((entry) => entry.path === null && typeof entry.handler === 'function' && entry.handler.name === '');

  // express's res.set takes either an object of headers or (name, value).
  const collector = (into) => ({ set: (nameOrValues, value) => {
    if (typeof nameOrValues === 'string') into[nameOrValues] = value;
    else Object.assign(into, nameOrValues);
  } });
  const plain = {};
  const plainRes = collector(plain);
  headers.handler({ secure: false, headers: {} }, plainRes, () => {});
  assert.equal(plain['X-Frame-Options'], 'DENY');
  assert.equal(plain['Strict-Transport-Security'], undefined);

  const secure = {};
  const secureRes = collector(secure);
  headers.handler({ secure: true, headers: {} }, secureRes, () => {});
  assert.match(secure['Strict-Transport-Security'], /max-age=31536000/);
});

test('a JSON body still arrives parsed through the moved stack', async () => {
  process.env.ZC_SKIP_DB = '1';
  const { deps } = makeDeps({ express, cors: () => (req, res, next) => next() });
  const app = express();
  applyHttpStack(app, deps);
  app.post('/api/echo', (req, res) => res.json({ body: req.body }));
  app.post('/api/email/webhooks/resend', (req, res) => res.json({ raw: (req.rawBody || Buffer.alloc(0)).toString() }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const echo = await fetch(`${base}/api/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'King Quest IV' })
    });
    assert.deepEqual(await echo.json(), { body: { title: 'King Quest IV' } });

    const webhook = await fetch(`${base}/api/email/webhooks/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'email.delivered' })
    });
    assert.deepEqual(await webhook.json(), { raw: '{"type":"email.delivered"}' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    delete process.env.ZC_SKIP_DB;
  }
});

test('the connection helper refuses to run without a URI and names the failure in one line', () => {
  const saved = process.env.MONGO_URI;
  delete process.env.MONGO_URI;
  try {
    assert.throws(() => getMongoUri(), /MONGO_URI must be configured/);
  } finally {
    if (saved !== undefined) process.env.MONGO_URI = saved;
  }
  assert.match(describeMongoFailure({ code: 'ENOTFOUND', message: 'querySrv ENOTFOUND\n  more' }), /^ENOTFOUND: querySrv ENOTFOUND more$/);
  assert.equal(getMongoOptions().tls, true);
});

test('connectDB passes through when the database is deliberately skipped', async () => {
  process.env.ZC_SKIP_DB = '1';
  try {
    let called = false;
    await connectDB({ path: '/api/tournaments', url: '/api/tournaments' }, {}, () => { called = true; });
    assert.equal(called, true);
  } finally {
    delete process.env.ZC_SKIP_DB;
  }
});
