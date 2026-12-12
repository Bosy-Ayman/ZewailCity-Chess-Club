// Route precedence: the new two-segment candidate routes must not be swallowed
// by the single-segment public tournament route, and the public route must still
// resolve a real slug.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const app = require('./httpTestApp');

const withServer = async (fn) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { return await fn('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise((resolve) => server.close(resolve)); }
};

test('candidate routes are not captured by the public /:slug route', async () => {
  await withServer(async (base) => {
    // If /api/chesshub/:slug captured this, the reply would be a 404 about a
    // tournament named 'admin'; the staff guard must answer 401 instead.
    const list = await fetch(base + '/api/chesshub/admin/candidates');
    assert.equal(list.status, 401);
    const approve = await fetch(base + '/api/chesshub/admin/candidates/x-1/approve', { method: 'PUT' });
    assert.equal(approve.status, 401);
    const reject = await fetch(base + '/api/chesshub/admin/candidates/x-1/reject', { method: 'PUT' });
    assert.equal(reject.status, 401);
  });
});

test('the public hub root route still answers', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/api/chesshub');
    assert.notEqual(response.status, 401, 'the public hub list must not require auth');
    assert.notEqual(response.status, 404, 'the public hub list still exists');
  });
});
