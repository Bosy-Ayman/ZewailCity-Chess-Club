'use strict';

// The Manage / Edit Info save on a finished knockout.
//
// This is the path an organiser uses to set how long the final is, and it is the path that
// failed twice in a row: the save was refused whole because the form posted a default rating
// source, and a save that carried status Completed re-announced the champion. Both are the
// route's own rules, so they are tested here against the real handler, with the database
// stubbed: what reaches the update is what the database would have been given.
const test = require('node:test');
const assert = require('node:assert');

const { registerTournamentAdminRoutes } = require('./routes/tournamentWriteRoutes');

// The tournament as it stands: a finished knockout whose champion is already recorded, and
// whose rating source was never set.
const storedTournament = () => ({
  _id: '6b0854a446592074b20d2b11',
  title: 'Crown Elimination II',
  type: 'Single Elimination',
  status: 'Ongoing',
  winner: 'Farah Ahmed',
  ratingSource: { source: '', timeControl: 'blitz', fallback: 1400 },
  thirdPlaceResult: '0-2',
  matches: [
    { _id: 'm5', round: 5, bracket: 'upper', white: 'Ahmed Gamal', black: 'Farah Ahmed', result: '0-2', matchCode: 'R5-M1' }
  ],
  podium: [],
  save: async () => {}
});

// The handler is registered on a tiny stand-in for the Express app, so the test calls the
// same function the server does, not a copy of it.
const registerRoute = (deps) => {
  const routes = new Map();
  const app = {
    get: () => {},
    post: () => {},
    delete: () => {},
    put: (path, middleware, handler) => routes.set(path, { middleware, handler })
  };
  registerTournamentAdminRoutes(app, deps);
  return routes.get('/api/tournaments/:id').handler;
};

const runSave = async (body, { stored = storedTournament() } = {}) => {
  const seen = { updates: [], broadcasts: [], history: [] };
  const handler = registerRoute({
    Tournament: {
      findById: () => ({
        select: () => ({ lean: async () => ({ ...stored }) }),
        lean: async () => ({ ...stored })
      }),
      findByIdAndUpdate: async (id, update) => {
        seen.updates.push(update);
        return { ...stored, ...(update.$set || {}) };
      }
    },
    TournamentPrediction: { deleteMany: async () => {} },
    User: {},
    ClubGame: {},
    getVerifiedRequestUser: async () => ({ email: 'chesszc@zewailcity.edu.eg' }),
    requireCapability: () => (req, res, next) => next(),
    clearCache: () => {},
    isMockId: () => false,
    getMockTournament: () => null,
    MockTournamentDoc: function MockTournamentDoc() {},
    mockTournaments: new Map(),
    isRealMatchPlayerName: (name) => Boolean(name) && !/^(bye|tbd)$/i.test(String(name)),
    broadcastWinnerNotification: async (payload) => { seen.broadcasts.push(payload); },
    syncChampionClubHistoryRecord: async (payload) => { seen.history.push(payload); },
    stripStudentIdFromName: (name) => String(name || ''),
    createNotification: async () => {},
    namesMatch: () => false,
    findClosestName: () => null,
    notifyTournamentPairings: async () => {},
    send15MinuteMatchReminder: async () => {},
    findPlayerContact: () => null,
    formatKnockoutSeriesDetails: () => '',
    generateClubEmailHtml: () => '',
    isValidEmail: () => false,
    matchAlertAlreadySent: async () => true,
    sendMatchTimeCorrection: async () => {},
    sendUniqueMatchEmail: async () => {}
  });

  let statusCode = 200;
  let body_ = null;
  const res = {
    status: (code) => { statusCode = code; return res; },
    json: (payload) => { body_ = payload; return res; }
  };
  await handler({ params: { id: '6b0854a446592074b20d2b11' }, body }, res);
  return { statusCode, body: body_, seen };
};

// What the edit form sends once the organiser has chosen a five-game final: the form's own
// fields, the final length, and no rating source (an untouched field is left out).
const formSave = (overrides = {}) => ({
  title: 'Crown Elimination II',
  type: 'Single Elimination',
  status: 'Completed',
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  time: '10+2 Rapid',
  location: 'Study Room',
  organisers: [],
  rounds: 5,
  finalBestOf: 5,
  tieBreakOrder: ['DE', 'BH-C1', 'SB'],
  description: 'Keep checking the pairings.',
  ...overrides
});

test('the edit form writes the final length onto the tournament', async () => {
  const { statusCode, seen } = await runSave(formSave());
  assert.equal(statusCode, 200);
  assert.equal(seen.updates.length, 1);
  assert.equal(seen.updates[0].$set.finalBestOf, 5);
});

test('a tournament whose rating source was never set can still be saved', async () => {
  // The form posts its default source on a build that predates the fix.
  const { statusCode, seen } = await runSave(formSave({ ratingSource: { source: 'chesscom', timeControl: 'blitz', fallback: '1400' } }));
  assert.equal(statusCode, 200);
  assert.equal(seen.updates[0].$set.finalBestOf, 5);
});

test('a save that leaves an already published rating source alone is accepted', async () => {
  const stored = { ...storedTournament(), ratingSource: { source: 'chesscom', timeControl: 'blitz', fallback: 1400 } };
  const { statusCode } = await runSave(formSave({ ratingSource: { source: 'chesscom', timeControl: 'blitz', fallback: '1400' } }), { stored });
  assert.equal(statusCode, 200);
});

test('changing an already published rating source is still refused', async () => {
  const stored = { ...storedTournament(), ratingSource: { source: 'chesscom', timeControl: 'blitz', fallback: 1400 } };
  const { statusCode, seen } = await runSave(formSave({ ratingSource: { source: 'fide', timeControl: 'blitz', fallback: '1400' } }), { stored });
  assert.equal(statusCode, 400);
  assert.equal(seen.updates.length, 0);
});

test('saving a tournament that already has a champion does not announce it again', async () => {
  const { seen } = await runSave(formSave());
  assert.deepEqual(seen.broadcasts, []);
});

test('a tournament that gains its first champion is announced', async () => {
  const stored = { ...storedTournament(), winner: '', status: 'Ongoing' };
  const { seen } = await runSave(formSave({ winner: 'Farah Ahmed' }), { stored });
  assert.equal(seen.broadcasts.length, 1);
});

test('the final length is clamped, and recorded as a choice', async () => {
  const { seen } = await runSave(formSave({ finalBestOf: 99 }));
  assert.equal(seen.updates[0].$set.finalBestOf, 9);
  assert.equal(seen.updates[0].$set.finalBestOfChosen, true);
  const low = await runSave(formSave({ finalBestOf: 1 }));
  // Below two games is not a final anyone can play: it puts the length back to "not chosen".
  assert.equal(low.seen.updates[0].$set.finalBestOf, 0);
  assert.equal(low.seen.updates[0].$set.finalBestOfChosen, false);
});

test('a saved final length is marked as chosen, so the default cannot override it', async () => {
  const { seen } = await runSave(formSave({ finalBestOf: 3 }));
  assert.equal(seen.updates[0].$set.finalBestOf, 3);
  assert.equal(seen.updates[0].$set.finalBestOfChosen, true);
});
