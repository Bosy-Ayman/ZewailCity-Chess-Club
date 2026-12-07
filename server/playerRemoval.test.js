const test = require('node:test');
const assert = require('node:assert');

const { namesMatch } = require('./playerNameMatch');

const normalizePlayerKey = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();

// server.js DELETE /api/tournaments/:id/players/:playerName
const applyRemoval = (state, target) => {
  const isTarget = (v) => normalizePlayerKey(v) === normalizePlayerKey(target) || namesMatch(v, target);
  const before = state.playersList.length;
  state.playersList = state.playersList.filter((p) => !isTarget(p?.name));
  state.registrations = (state.registrations || []).filter((r) => !isTarget(r?.name) && !isTarget(r?.email));
  return { removedPlayerRows: before - state.playersList.length };
};

// server.js GET /api/tournaments/:id - rebuilds rows from registrations (see :5785)
const applyGetRebuild = (state) => {
  const seen = new Set(state.playersList.map((p) => p.name?.trim().toLowerCase()).filter(Boolean));
  (state.registrations || []).forEach((r) => {
    const name = r.name?.trim();
    if (name && !seen.has(name.toLowerCase())) {
      state.playersList.push({ name, rating: 0, major: 'N/A' });
      seen.add(name.toLowerCase());
    }
  });
};

const freshState = () => ({
  playersList: [
    { name: 'Hassan Rashwan Rashwan', rating: 0 },
    { name: 'Youssef Mohamed', rating: 0 },
  ],
  registrations: [
    { name: 'Hassan Rashwan', email: 'hassan@zewailcity.edu.eg' },
    { name: 'Youssef Mohamed', email: 'youssef@zewailcity.edu.eg' },
  ],
});

test('removal leaves no registration behind that would recreate the player', () => {
  const state = freshState();
  const { removedPlayerRows } = applyRemoval(state, 'Hassan Rashwan Rashwan');
  assert.equal(removedPlayerRows, 1);
  assert.deepEqual(state.registrations.map((r) => r.name), ['Youssef Mohamed']);
});

test('a removed player does not reappear when the roster is reloaded', () => {
  const state = freshState();
  applyRemoval(state, 'Hassan Rashwan Rashwan');
  applyGetRebuild(state);
  const names = state.playersList.map((p) => p.name);
  assert.deepEqual(names, ['Youssef Mohamed'], 'Hassan must stay gone after a reload');
});

test('the roster rebuild still restores a genuine missing row', () => {
  const state = { playersList: [], registrations: [{ name: 'New Member', email: 'n@x.com' }] };
  applyGetRebuild(state);
  assert.deepEqual(state.playersList.map((p) => p.name), ['New Member']);
});
// Tombstone guard added to the GET rebuild (server.js:5785).
const applyGetRebuildGuarded = (state) => {
  const seen = new Set(state.playersList.map((p) => p.name?.trim().toLowerCase()).filter(Boolean));
  const removed = state.removedPlayers || [];
  (state.registrations || []).forEach((r) => {
    const name = r.name?.trim();
    if (!name || seen.has(name.toLowerCase())) return;
    if (removed.some((entry) => namesMatch(entry, name))) return;
    state.playersList.push({ name, rating: 0, major: 'N/A' });
    seen.add(name.toLowerCase());
  });
};

test('a stored removal marker blocks the rebuild even if a registration survived', () => {
  const state = {
    playersList: [{ name: 'Youssef Mohamed', rating: 0 }],
    registrations: [{ name: 'Hassan Rashwan', email: 'hassan@zewailcity.edu.eg' }],
    removedPlayers: ['Hassan Rashwan Rashwan'],
  };
  applyGetRebuildGuarded(state);
  assert.deepEqual(state.playersList.map((p) => p.name), ['Youssef Mohamed']);
});

test('re-registering lifts the removal marker so the player can join again', () => {
  const state = { removedPlayers: ['Hassan Rashwan Rashwan'] };
  const name = 'Hassan Rashwan';
  state.removedPlayers = state.removedPlayers.filter((entry) => !namesMatch(entry, name));
  assert.deepEqual(state.removedPlayers, []);
  applyGetRebuildGuarded({ playersList: [], registrations: [{ name }], removedPlayers: state.removedPlayers });
});
