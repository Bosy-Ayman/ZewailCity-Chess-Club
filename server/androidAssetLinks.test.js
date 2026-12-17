// Digital Asset Links. What has to stay true: the file is served only once it names a real
// signing fingerprint, because a placeholder does not fail loudly - it just leaves the address
// bar visible in the Android app and nobody notices.
const test = require('node:test');
const assert = require('node:assert');
const { evaluateAssetLinks, registerAndroidAssetLinks } = require('./androidAssetLinks');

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

test('the route answers 404 with a reason while the placeholder is there', () => {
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
    send(payload) { this.body = payload; return this; }
  };
  routes['/.well-known/assetlinks.json']({}, res);
  assert.strictEqual(res.statusCode, 404);
  assert.match(res.body.detail, /placeholder/);
});
