// Two people opening the online bracket at the same moment must not both read Chess.com
// and both notify the same players: the second caller is told a check is already running.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const lookupPath = require.resolve('/home/sandbox/zc/server/clubGameLookup.js');
let release;
const gate = new Promise((resolve) => { release = resolve; });
let lookups = 0;
require.cache[lookupPath] = {
  id: lookupPath, filename: lookupPath, loaded: true, exports: {
    createGameLookup: () => ({
      findGameBetween: async () => { lookups += 1; await gate; return null; }
    })
  }
};

const { registerTournamentAdminRoutes } = require('/home/sandbox/zc/server/routes/tournamentWriteRoutes.js');

const routes = [];
const app = { post: (p, ...h) => routes.push({ method: 'post', path: p, handlers: h }), get: () => {}, put: () => {}, patch: () => {}, delete: () => {} };

const doc = {
  _id: '65a1b2c3d4e5f60718293a09',
  type: 'Online Knockout',
  organizerEmail: 'organizer@example.com',
  startDate: '2026-12-20',
  endDate: '2027-01-10',
  entrants: [
    { memberId: 'm1', name: 'Ahmed Gamal', email: 'ahmed@example.com', chessComUsername: 'ahmedgamalil' },
    { memberId: 'm2', name: 'Farah Ahmed', email: 'farah@example.com', chessComUsername: 'sleepy23987' }
  ],
  matches: [{ matchCode: 'R1-M1', round: 1, white: 'Ahmed Gamal', black: 'Farah Ahmed', whiteMemberId: 'm1', blackMemberId: 'm2', result: 'Pending' }],
  save: async () => {}
};

registerTournamentAdminRoutes(app, {
  Tournament: { findById: async () => doc },
  User: {},
  ClubGame: null,
  getVerifiedRequestUser: async () => ({ email: 'ahmed@example.com', name: 'Ahmed Gamal', role: 'member' }),
  requireCapability: () => (req, res, next) => next(),
  clearCache: () => {}, isMockId: () => false, getMockTournament: () => null,
  MockTournamentDoc: function () {}, mockTournaments: {},
  isRealMatchPlayerName: () => true, broadcastWinnerNotification: () => {}, syncChampionClubHistoryRecord: () => {}, stripStudentIdFromName: (s) => s
});

const route = routes.find((r) => r.path === '/api/tournaments/:id/online/check');
assert.ok(route, 'the check route is registered');

const call = () => new Promise((resolve) => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { resolve({ status: this.statusCode, body }); return this; }
  };
  route.handlers[route.handlers.length - 1]({ params: { id: doc._id }, body: {}, headers: {} }, res);
});

test('a second check on the same tournament is skipped, not run twice', async () => {
  const first = call();
  await new Promise((r) => setTimeout(r, 20));
  const second = await call();
  assert.equal(second.status, 200);
  assert.equal(second.body.skipped, 'already_running');
  assert.equal(lookups, 1, 'Chess.com is asked once');

  release();
  const done = await first;
  assert.equal(done.status, 200);
  assert.equal(done.body.skipped, undefined);
  assert.ok(Array.isArray(done.body.matches) && done.body.matches.length === 1);
  assert.equal(done.body.checked, 1);
});

test('a later check runs again once the first has finished', async () => {
  const again = await call();
  assert.equal(again.status, 200);
  assert.equal(again.body.skipped, undefined);
  assert.equal(lookups, 2);
});
