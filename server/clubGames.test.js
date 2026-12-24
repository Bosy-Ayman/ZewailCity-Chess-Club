'use strict';

// Tests for the member-vs-member club games pass: what counts as a club game, and
// that re-reading the same month can never record a game twice.
const test = require('node:test');
const assert = require('node:assert');

const {
  parseClubGame,
  outcomeOf,
  monthKeyOf,
  monthKeyBefore,
  notificationText,
  createClubGamesSync
} = require('./clubGames');

const member = (id, name, username, email) => ({
  _id: id,
  name,
  email: email || `${id}@club.test`,
  chessComUsername: username
});

const members = [
  member('id-1', 'Ahmed Elkodairy', 'elkhodairy13'),
  member('id-2', 'Mohamed Ghrabawy', 'ghrabawy585')
];

const byUsername = new Map(members.map((m) => [m.chessComUsername, m]));

const game = (overrides = {}) => ({
  uuid: 'uuid-1',
  url: 'https://www.chess.com/game/live/1',
  rules: 'chess',
  rated: true,
  time_class: 'blitz',
  end_time: 1796303826,
  white: { username: 'ELKHODAIRY13', result: 'win', rating: 2050 },
  black: { username: 'Ghrabawy585', result: 'resigned', rating: 1939 },
  ...overrides
});

test('outcomeOf maps Chess.com result words onto win, draw and loss', () => {
  assert.equal(outcomeOf('win'), 'win');
  assert.equal(outcomeOf('resigned'), 'loss');
  assert.equal(outcomeOf('timeout'), 'loss');
  assert.equal(outcomeOf('repetition'), 'draw');
  assert.equal(outcomeOf('agreed'), 'draw');
  assert.equal(outcomeOf(''), '');
});

test('a standard game between two members becomes one record', () => {
  const record = parseClubGame(game(), byUsername);
  assert.ok(record);
  assert.equal(record.uuid, 'uuid-1');
  assert.equal(record.winner, 'white');
  assert.equal(record.white.memberProfileId, 'id-1');
  assert.equal(record.black.memberProfileId, 'id-2');
  assert.equal(record.white.username, 'elkhodairy13');
  assert.equal(record.black.outcome, 'loss');
  assert.equal(record.rated, true);
  assert.equal(record.playedAt.getTime(), 1796303826 * 1000);
});

test('an unrated friendly is recorded, with the flag kept', () => {
  const record = parseClubGame(game({ rated: false }), byUsername);
  assert.ok(record);
  assert.equal(record.rated, false);
});

test('a variant, a non-member opponent, an abandoned game and a game with no uuid are all skipped', () => {
  assert.equal(parseClubGame(game({ rules: 'chess960' }), byUsername), null);
  assert.equal(parseClubGame(game({ black: { username: 'somebody', result: 'resigned' } }), byUsername), null);
  assert.equal(parseClubGame(game({ black: { username: 'Ghrabawy585', result: 'abandoned' } }), byUsername), null);
  assert.equal(parseClubGame(game({ uuid: '' }), byUsername), null);
});

test('a game still in play has no result yet and is not recorded', () => {
  const pending = game({ white: { username: 'elkhodairy13', result: '' }, black: { username: 'ghrabawy585', result: '' } });
  assert.equal(parseClubGame(pending, byUsername), null);
});

test('month keys are UTC and step back a month at a time', () => {
  assert.equal(monthKeyOf(new Date('2026-12-24T15:00:00Z')), '2026-12');
  assert.equal(monthKeyBefore(new Date('2026-01-15T00:00:00Z'), 1), '2025-12');
  assert.equal(monthKeyBefore(new Date('2026-12-24T15:00:00Z'), 4), '2026-08');
});

test('the notification is written from the opponent\'s point of view', () => {
  const record = parseClubGame(game(), byUsername);
  assert.equal(notificationText(record, 'white'), 'You beat Mohamed Ghrabawy in a blitz rated game on Chess.com.');
  assert.equal(notificationText(record, 'black'), 'Ahmed Elkodairy beat you in a blitz rated game on Chess.com.');
});

// --- the sync itself, with in-memory models standing in for Mongo ---

const makeModels = () => {
  const saved = new Map();
  const notifications = [];
  const ClubGame = {
    updateOne: async (filter, update) => {
      if (saved.has(filter.uuid)) return { upsertedCount: 0, matchedCount: 1 };
      saved.set(filter.uuid, update.$setOnInsert);
      return { upsertedCount: 1, matchedCount: 0 };
    }
  };
  const state = { key: 'club-games', cursor: 0, months: {}, save: async () => {} };
  const ClubGameSyncState = function ClubGameSyncState(init) {
    Object.assign(this, init);
    this.save = async () => {};
  };
  ClubGameSyncState.findOne = async () => state;
  const User = {
    find: () => ({
      select: () => ({ lean: async () => members })
    })
  };
  return { saved, notifications, state, ClubGame, ClubGameSyncState, User };
};

const syncWith = (models, months) => createClubGamesSync({
  ClubGame: models.ClubGame,
  ClubGameSyncState: models.ClubGameSyncState,
  User: models.User,
  fetchMonth: async (username, month) => (months[month] || []),
  createNotification: async (payload) => { models.notifications.push(payload); },
  now: () => new Date('2026-12-24T15:00:00Z'),
  maxMembersPerRun: 2,
  monthsPerMemberPerRun: 1,
  backfillMonths: 2,
  logger: { warn: () => {} }
});

test('the same month read twice records each game once', async () => {
  const models = makeModels();
  const run = syncWith(models, { '2026-12': [game(), game({ uuid: 'uuid-2', end_time: 1796303000 })] });

  const first = await run();
  assert.equal(first.recorded, 2);
  assert.equal(models.saved.size, 2);

  const second = await run();
  assert.equal(second.recorded, 0);
  assert.equal(models.saved.size, 2);
});

test('a new game from live play notifies both players; an old one does not', async () => {
  const models = makeModels();
  const fresh = game({ uuid: 'uuid-fresh', end_time: Math.floor(Date.parse('2026-12-23T12:00:00Z') / 1000) });
  const stale = game({ uuid: 'uuid-stale', end_time: Math.floor(Date.parse('2026-06-01T12:00:00Z') / 1000) });
  const run = syncWith(models, { '2026-12': [fresh, stale] });

  const summary = await run();
  assert.equal(summary.recorded, 2);
  assert.equal(summary.notified, 2);
  assert.deepEqual(
    models.notifications.map((n) => n.recipientEmail).sort(),
    ['id-1@club.test', 'id-2@club.test']
  );
  assert.ok(models.notifications.every((n) => n.type === 'club_game'));
});

test('a month that cannot be read is counted as a failure and not marked done', async () => {
  const models = makeModels();
  const run = createClubGamesSync({
    ClubGame: models.ClubGame,
    ClubGameSyncState: models.ClubGameSyncState,
    User: models.User,
    fetchMonth: async () => { throw new Error('Chess.com request failed (HTTP 500).'); },
    createNotification: async () => {},
    now: () => new Date('2026-12-24T15:00:00Z'),
    maxMembersPerRun: 1,
    monthsPerMemberPerRun: 1,
    backfillMonths: 1,
    logger: { warn: () => {} }
  });
  const summary = await run();
  assert.equal(summary.failed, 1);
  assert.equal(summary.recorded, 0);
});

test('the pass rotates through members instead of always reading the first ones', async () => {
  const models = makeModels();
  const run = syncWith(models, { '2026-12': [game()] });
  const first = await run();
  assert.equal(first.members, 2);
  assert.equal(models.state.cursor, 0);
});

test('a pass that dies partway keeps the members it finished', async () => {
  const models = makeModels();
  // The first member's month records a live game and notifies; the second member's
  // notification throws, standing in for the function being cut off mid-pass.
  let calls = 0;
  const run = createClubGamesSync({
    ClubGame: models.ClubGame,
    ClubGameSyncState: models.ClubGameSyncState,
    User: models.User,
    fetchMonth: async (username) => [game({
      uuid: `uuid-${username}`,
      end_time: Math.floor(Date.parse('2026-12-23T12:00:00Z') / 1000)
    })],
    createNotification: async () => {
      calls += 1;
      if (calls > 2) throw new Error('FUNCTION_INVOCATION_TIMEOUT');
    },
    now: () => new Date('2026-12-24T15:00:00Z'),
    maxMembersPerRun: 2,
    monthsPerMemberPerRun: 1,
    backfillMonths: 1,
    logger: { warn: () => {} }
  });

  await assert.rejects(() => run(), /FUNCTION_INVOCATION_TIMEOUT/);
  // Two notifications per recorded game (one per player), so the first member finished.
  assert.equal(models.saved.size, 2);
  // The cursor moved past that member, so the next run starts with the one that failed.
  assert.equal(models.state.cursor, 1);
  assert.deepEqual(Object.keys(models.state.months), ['elkhodairy13']);
});
