// Load the real Express app without opening a database or starting standalone jobs.
// Each HTTP test file has its own Node test process and closes its own HTTP listener.
const { mock } = require('node:test');
const mongoose = require('mongoose');

Object.assign(process.env, {
  NODE_ENV: 'production',
  VERCEL: '1', // Production serverless mode has no in-process reminder/rating timers.
  ZC_SKIP_DOTENV: '1',
  ZC_SKIP_DB: '1',
  MONGO_URI: 'mongodb://127.0.0.1:1/zc_http_test',
  JWT_SECRET: 'zc-http-test-only',
  ADMIN_EMAILS: '',
});
mongoose.set('bufferCommands', false);
// Only the test listener is reachable. Diagnostics/avatar code must not depend on an upstream.
const fetchHttp = global.fetch;
mock.method(global, 'fetch', (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url || input.href);
  if (url.protocol === 'http:' && url.hostname === '127.0.0.1') return fetchHttp(input, options);
  return Promise.resolve(new Response(null, { status: 404 }));
});
const startupConnect = mock.method(mongoose, 'connect', async () => {
  throw new Error('MongoDB is disabled in this HTTP test');
});
let app;
try {
  app = require('./server');
} finally {
  startupConnect.mock.restore();
}
module.exports = app;
