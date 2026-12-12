const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const app = require('./httpTestApp');
const User = mongoose.model('User');
const Tournament = mongoose.model('Tournament');
const LichessOAuthState = mongoose.model('LichessOAuthState');
const userId = '507f1f77bcf86cd799439011';
const tournamentId = '507f1f77bcf86cd799439012';
const email = 'member@example.com';
const returnTo = `/tournamentdetails?id=${tournamentId}#participants`;
let server, base;
test.before(async () => {
  server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise(resolve => server.close(resolve)));
function post(path, body) {
  return fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ userId, email }, process.env.JWT_SECRET)}` }, body: JSON.stringify(body),
  });
}

test('new knockout joins need saved availability and one linked account', async (t) => {
  const user = { availability: [], followers: [] };
  const fixture = { type: 'Knockout', status: 'Upcoming', registrations: [], playersList: [] };
  const writes = [];
  t.mock.method(User, 'findOne', async () => user);
  t.mock.method(Tournament, 'findById', async () => ({ ...fixture, registrations: [], playersList: [], async save() { writes.push(this.registrations[0]); return { toObject: () => ({ title: 'Fixture' }) }; } }));
  const join = () => post(`/api/tournaments/${tournamentId}/register`, { email, name: 'Fixture Member' });
  let response = await join();
  assert.equal(response.status, 400);
  assert.equal((await response.json()).requiresAvailability, true);
  user.availability = [{ day: 'Sunday', from: '09:00', to: '10:00' }];
  user.chessComUsername = 'NotLinked';
  response = await join();
  assert.equal(response.status, 400);
  assert.equal((await response.json()).requiresChessIdentity, true);
  assert.equal(writes.length, 0);
  user.chessComProfileLinked = true;
  response = await join();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).message, 'Successfully joined tournament!');
  user.chessComProfileLinked = false;
  user.lichessUserId = 'lichess-fixture';
  user.lichessUsername = 'Lichess-Fixture';
  response = await join();
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(writes.length, 2);
});

test('Chess.com rejects a malformed username before calling the provider', async (t) => {
  t.mock.method(User, 'findById', async () => ({ _id: userId }));
  const response = await post('/api/profile/chesscom/connect', { username: 'https://example.com' });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'Enter a valid Chess.com username');
});

test('Lichess OAuth preserves the tournament return through saved state, and rejects external paths', async (t) => {
  let saved;
  t.mock.method(User, 'findById', async () => ({ _id: userId }));
  t.mock.method(LichessOAuthState, 'deleteMany', async () => {});
  t.mock.method(LichessOAuthState, 'create', async (item) => { saved = item; });
  t.mock.method(LichessOAuthState, 'findOneAndDelete', async (filter) => saved?.stateHash === filter.stateHash ? saved : null);
  for (const [path, expected] of [[returnTo, returnTo], ['//example.com/tournaments', ''], ['/\\example.com/tournaments', ''], ['/admin', '']]) {
    const start = await post('/api/profile/lichess/connect', { knockoutReturnTo: path });
    assert.equal(start.status, 200);
    const location = new URL((await start.json()).authorizationUrl);
    assert.equal(location.origin, 'https://lichess.org');
    assert.equal(saved.knockoutReturnTo, expected);
    const state = location.searchParams.get('state');
    const response = await fetch(`${base}/api/profile/lichess/callback?error=access_denied&state=${state}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const next = new URL(response.headers.get('location'));
    assert.equal(next.pathname, '/profile');
    assert.equal(next.searchParams.get('lichess'), 'denied');
    assert.equal(next.searchParams.get('tab'), expected ? 'availability' : 'settings');
    assert.equal(next.searchParams.get('returnTo'), expected || null);
  }
});
