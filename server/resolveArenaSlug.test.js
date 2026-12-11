// The bare arena id has to be turned into the name-slug form the published-data API uses.
// These tests drive the resolver with a fake fetch, so they describe the rule without
// touching Chess.com.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveArenaSlug } = require('./chessComApi');

const respond = (bodies) => async (url) => {
  const slug = decodeURIComponent(String(url).split('/tournament/')[1] || '');
  if (bodies[slug]) {
    return {
      status: 200,
      headers: { get: () => null },
      json: async () => bodies[slug]
    };
  }
  return { status: 404, headers: { get: () => null }, json: async () => ({}) };
};

test('finds the weekday-tournament form for a bare arena id', async () => {
  const fetchImpl = respond({ 'friday-tournament-31291020': { name: 'Friday Tournament' } });
  assert.equal(await resolveArenaSlug('31291020', fetchImpl), 'friday-tournament-31291020');
});

test('finds an earlier arena the same way', async () => {
  const fetchImpl = respond({ 'thursday-tournament-31256622': { name: 'Thursday Tournament' } });
  assert.equal(await resolveArenaSlug('31256622', fetchImpl), 'thursday-tournament-31256622');
});

test('returns nothing when no form resolves, so the caller keeps its own guidance', async () => {
  assert.equal(await resolveArenaSlug('31291020', respond({})), '');
});

test('ignores anything that is not an arena id', async () => {
  assert.equal(await resolveArenaSlug('friday-tournament-31291020', respond({})), '');
  assert.equal(await resolveArenaSlug('', respond({})), '');
});

test('stops searching when Chess.com rate limits the lookups', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { status: 429, headers: { get: () => null }, json: async () => ({}) };
  };
  assert.equal(await resolveArenaSlug('31291020', fetchImpl), '');
  assert.equal(calls, 1);
});
