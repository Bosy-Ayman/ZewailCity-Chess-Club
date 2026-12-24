// Push is an extra. If the library that sends pushes cannot be loaded - a serverless bundle
// that failed to trace it is the real case - the push routes must answer 503 and everything
// else on the site must keep working. This pins that.
const test = require('node:test');
const assert = require('node:assert');

// Make the library look absent before anything requires it. It is loaded with a dynamic
// import (web-push ships as an ES module), so the seam swaps the importer instead of the
// require cache.
const pushLibrary = require('/home/sandbox/zc/server/pushNotifications.js');
pushLibrary.__setWebPushImporter(async () => { throw new Error('library missing'); });

const { registerPushRoutes } = require('/home/sandbox/zc/server/routes/pushRoutes.js');

const routes = [];
const app = {
  get: (p, ...h) => routes.push({ method: 'get', path: p, handlers: h }),
  post: (p, ...h) => routes.push({ method: 'post', path: p, handlers: h }),
  delete: () => {}, patch: () => {}, put: () => {}
};

const api = registerPushRoutes(app, {
  User: {},
  PushSubscription: { find: async () => [], deleteMany: async () => {} },
  PushKey: { findOne: () => ({ lean: async () => null }), create: async () => ({}) },
  getVerifiedRequestUser: async () => ({ _id: 'u1', email: 'bosy@x.edu' })
});

const call = (path) => new Promise((resolve) => {
  const route = routes.find((entry) => entry.path === path);
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { resolve({ status: this.statusCode, body }); return this; }
  };
  route.handlers[route.handlers.length - 1]({ params: {}, query: {}, headers: {}, body: {} }, res);
});

test('the public key route answers 503, not a crash, when the push library is missing', async () => {
  const { status, body } = await call('/api/push/public-key');
  assert.equal(status, 503);
  assert.equal(body.available, false);
});

test('sending a push without the library reports nothing sent instead of throwing', async () => {
  const result = await api.pushToMember({ email: 'bosy@x.edu', payload: { title: 't', body: 'b' } });
  assert.deepEqual(result, { sent: 0, failed: 0, gone: [] });
});
