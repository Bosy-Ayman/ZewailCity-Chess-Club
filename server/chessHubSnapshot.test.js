// The Chess Hub page reads a stored snapshot instead of rebuilding itself on every request.
// Two things can go wrong silently: the route goes back to building on the request path, or a
// missing snapshot turns into an empty page. This pins both.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { ChessHubSnapshot, readChessHubSnapshot, saveChessHubSnapshot, PUBLIC_SNAPSHOT_KEY } = require('./chessHubSnapshot');

const withStub = async (stub, run) => {
  const originalFind = ChessHubSnapshot.findOne;
  const originalUpdate = ChessHubSnapshot.updateOne;
  ChessHubSnapshot.findOne = stub.findOne || originalFind;
  ChessHubSnapshot.updateOne = stub.updateOne || originalUpdate;
  try {
    return await run();
  } finally {
    ChessHubSnapshot.findOne = originalFind;
    ChessHubSnapshot.updateOne = originalUpdate;
  }
};

test('a stored snapshot comes back with the time it was built', async () => {
  const generatedAt = new Date('2026-12-13T12:00:00Z');
  const payload = { upcoming: [{ name: 'Club Night' }], live: [], completed: [], featuredGames: [], lastUpdated: generatedAt.toISOString() };
  const found = await withStub({
    findOne: () => ({ lean: async () => ({ key: PUBLIC_SNAPSHOT_KEY, payload, generatedAt }) })
  }, () => readChessHubSnapshot());
  assert.deepStrictEqual(found.payload, payload);
  assert.strictEqual(found.generatedAt.toISOString(), generatedAt.toISOString());
});

test('no snapshot reads as null, so the route can tell the difference from an empty one', async () => {
  const found = await withStub({ findOne: () => ({ lean: async () => null }) }, () => readChessHubSnapshot());
  assert.strictEqual(found, null);
});

test('a stored document with no payload is treated as missing rather than served blank', async () => {
  const found = await withStub({ findOne: () => ({ lean: async () => ({ key: PUBLIC_SNAPSHOT_KEY }) }) }, () => readChessHubSnapshot());
  assert.strictEqual(found, null);
});

test('saving writes one document, keyed, with the payload and the time', async () => {
  let written = null;
  const generatedAt = await withStub({
    updateOne: async (filter, update, options) => {
      written = { filter, update, options };
      return { acknowledged: true };
    }
  }, () => saveChessHubSnapshot({ upcoming: [], live: [], completed: [], featuredGames: [] }));
  assert.strictEqual(written.filter.key, PUBLIC_SNAPSHOT_KEY);
  assert.deepStrictEqual(written.options, { upsert: true });
  assert.deepStrictEqual(written.update.$set.payload, { upcoming: [], live: [], completed: [], featuredGames: [] });
  assert.ok(written.update.$set.generatedAt instanceof Date);
  assert.ok(generatedAt instanceof Date);
});

test('the route reads the snapshot before it builds anything', () => {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const start = source.indexOf("app.get('/api/chesshub',");
  assert.ok(start > 0, 'the Chess Hub route is gone');
  const route = source.slice(start, source.indexOf('// Registered before /:slug', start));
  const readAt = route.indexOf('readChessHubSnapshot()');
  const buildAt = route.indexOf('refreshChessHubSnapshot()');
  assert.ok(readAt > 0, 'the route no longer reads the snapshot');
  assert.ok(buildAt > readAt, 'the route must only build when there is no snapshot');
  assert.ok(!route.includes('syncChessHubDocuments'), 'the outbound sync is back on the request path');
  assert.ok(!route.includes('attachMemberAvatars'), 'the member attachment is back on the request path');
});

test('both Chess Hub jobs rebuild the snapshot, and a failure there cannot fail the sync', () => {
  const source = fs.readFileSync(path.join(__dirname, 'routes', 'cronRoutes.js'), 'utf8');
  const calls = source.match(/await rebuildChessHubSnapshot\(\)/g) || [];
  assert.strictEqual(calls.length, 2, 'expected the results job and the discovery job to rebuild it');
  assert.ok(source.includes('catch (err)'), 'a snapshot failure must be caught');
  assert.ok(source.includes('refreshChessHubSnapshot'), 'the builder is not injected');
});
