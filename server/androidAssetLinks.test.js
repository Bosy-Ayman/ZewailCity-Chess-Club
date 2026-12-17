// Digital Asset Links. What has to stay true: the file is served only once it names a real
// signing fingerprint, because a placeholder does not fail loudly - it just leaves the address
// bar visible in the Android app and nobody notices.
const test = require('node:test');
const assert = require('node:assert');
const { evaluateAssetLinks, registerAndroidAssetLinks, assetLinksStatus } = require('./androidAssetLinks');

const entry = (fingerprint, packageName = 'com.zewailcity.chessclub') => ([{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: [fingerprint] }
}]);

const REAL = 'AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89';

test('the committed file is not ready until a real fingerprint is in it', () => {
  const status = evaluateAssetLinks(entry('__SHA256_CERT_FINGERPRINT__'));
  assert.strictEqual(status.ready, false);
  assert.match(status.reason, /placeholder/);
});

test('a fingerprint of the wrong shape is refused, not served', () => {
  assert.strictEqual(evaluateAssetLinks(entry('not-a-fingerprint')).ready, false);
  assert.strictEqual(evaluateAssetLinks(entry('AB:CD:EF')).ready, false);
});

test('a real SHA-256 fingerprint makes the file servable', () => {
  const status = evaluateAssetLinks(entry(REAL));
  assert.strictEqual(status.ready, true);
  assert.strictEqual(status.reason, '');
});

test('a missing package name is refused', () => {
  const broken = entry(REAL);
  broken[0].target.package_name = '';
  assert.strictEqual(evaluateAssetLinks(broken).ready, false);
});

test('the route serves the committed file as JSON, with no redirect', () => {
  const routes = {};
  const app = { get: (route, handler) => { routes[route] = handler; } };
  registerAndroidAssetLinks(app);
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; },
    redirect() { throw new Error('assetlinks must never redirect'); }
  };
  routes['/.well-known/assetlinks.json']({}, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.headers['Content-Type'], 'application/json');
  const served = JSON.parse(res.body);
  assert.strictEqual(served[0].target.package_name, 'app.vercel.zc_chess_club.twa');
  assert.deepStrictEqual(served[0].target.sha256_cert_fingerprints, ['4A:7A:D9:B5:EB:AF:45:4C:E6:08:73:63:B3:22:B8:69:4A:2C:1D:00:82:F7:E0:E3:78:EF:53:56:E3:F5:F9:CB']);
});

// The committed file itself: whatever the values are, it must never go back to a placeholder or
// a fingerprint-shaped string that is not one.
test('the file in the repo is servable, not a placeholder', () => {
  const status = assetLinksStatus();
  assert.strictEqual(status.ready, true, status.reason);
  const target = status.entries[0].target;
  assert.match(target.package_name, /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/);
  assert.ok(target.sha256_cert_fingerprints.every((value) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(value)));
});
