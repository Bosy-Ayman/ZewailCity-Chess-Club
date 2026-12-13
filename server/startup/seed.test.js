// The seeds moved out of server.js into createSeeds(). They still run once inside the
// connection block, and a mistake in the injection would only show up on a cold start of a
// fresh database, which nothing else here exercises. So this runs the moved code against
// stand-in models and checks what it would have written.
//
// It also reads server.js, because the failure that matters most is a call site that stops
// passing a model: the function still exists, the suite still goes green, and the seed
// silently writes nothing on the day the database is empty.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { createSeeds } = require('./seed');
const { CLUB_HISTORY_SEED } = require('../clubHistorySeed');

const makeModel = () => {
  const saved = [];
  class Model {
    constructor(fields) {
      Object.assign(this, fields);
    }
    async save() {
      saved.push(this);
      return this;
    }
  }
  Model.countDocuments = async () => saved.length;
  Model.saved = saved;
  return Model;
};

const makeDeps = (overrides = {}) => {
  const User = makeModel();
  const PuzzleTournament = makeModel();
  const bulkWrites = [];
  const ClubHistoryRecord = {
    bulkWrite: async (operations) => {
      bulkWrites.push(operations);
      return { upsertedCount: operations.length };
    }
  };
  const tombstones = [];
  const ClubHistoryDeletion = {
    find: () => ({ select: () => ({ lean: async () => tombstones.map((stableId) => ({ stableId })) }) })
  };
  const bcrypt = { hash: async (plain) => `hashed:${plain}` };
  return {
    User, PuzzleTournament, ClubHistoryRecord, ClubHistoryDeletion, bcrypt,
    _saved: { User: User.saved, PuzzleTournament: PuzzleTournament.saved, bulkWrites },
    _tombstones: tombstones,
    ...overrides
  };
};

test('seedAdminUser writes one admin when there are no users', async () => {
  const deps = makeDeps();
  const { seedAdminUser } = createSeeds(deps);
  await seedAdminUser();
  assert.strictEqual(deps._saved.User.length, 1);
  assert.strictEqual(deps._saved.User[0].role, 'admin');
  assert.match(deps._saved.User[0].password, /^hashed:/);
  assert.ok(deps._saved.User[0].email, 'admin needs an email');
});

test('seedAdminUser leaves an existing users collection alone', async () => {
  const deps = makeDeps();
  const { seedAdminUser } = createSeeds(deps);
  await deps.User.saved.push({ email: 'existing@example.com' });
  await seedAdminUser();
  assert.strictEqual(deps._saved.User.length, 1, 'must not add a second admin');
});

test('seedPuzzleTournament seeds the two-puzzle starter only into an empty collection', async () => {
  const deps = makeDeps();
  const { seedPuzzleTournament } = createSeeds(deps);
  await seedPuzzleTournament();
  assert.strictEqual(deps._saved.PuzzleTournament.length, 1);
  assert.strictEqual(deps._saved.PuzzleTournament[0].puzzles.length, 2);

  await seedPuzzleTournament();
  assert.strictEqual(deps._saved.PuzzleTournament.length, 1, 'second run must skip');
});

test('seedClubHistory upserts every seed record and honours tombstones', async () => {
  const deps = makeDeps();
  const { seedClubHistory } = createSeeds(deps);
  await seedClubHistory();
  assert.strictEqual(deps._saved.bulkWrites.length, 1);
  const operations = deps._saved.bulkWrites[0];
  assert.strictEqual(operations.length, CLUB_HISTORY_SEED.length);
  for (const op of operations) {
    assert.ok(op.updateOne.filter.stableId, 'every upsert is keyed by stableId');
    assert.ok(op.updateOne.update.$setOnInsert, 're-running must never overwrite an admin edit');
    assert.strictEqual(op.updateOne.upsert, true);
  }

  const doomed = CLUB_HISTORY_SEED[0].stableId;
  const second = makeDeps();
  second._tombstones.push(doomed);
  const seeds = createSeeds(second);
  await seeds.seedClubHistory();
  const kept = second._saved.bulkWrites[0].map((op) => op.updateOne.filter.stableId);
  assert.ok(!kept.includes(doomed), 'a deleted record must not come back');
  assert.strictEqual(kept.length, CLUB_HISTORY_SEED.length - 1);
});

test('seedDatabase still runs all three seeds', async () => {
  const deps = makeDeps();
  const seeds = createSeeds(deps);
  await seeds.seedDatabase();
  assert.strictEqual(deps._saved.User.length, 1);
  assert.strictEqual(deps._saved.PuzzleTournament.length, 1);
  assert.strictEqual(deps._saved.bulkWrites.length, 1);
});

test('a model that throws is logged, not thrown out of the seed', async () => {
  const deps = makeDeps();
  deps.User.countDocuments = async () => {
    throw new Error('mongo is down');
  };
  const { seedAdminUser } = createSeeds(deps);
  await assert.doesNotReject(() => seedAdminUser(), 'a failed seed must not take the boot down');
});

test('server.js injects all five dependencies and still calls the three seeds on connect', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const injection = source.match(/createSeeds\(\{([^}]*)\}\)/);
  assert.ok(injection, 'server.js must build the seeds through createSeeds');
  for (const dep of ['User', 'bcrypt', 'PuzzleTournament', 'ClubHistoryRecord', 'ClubHistoryDeletion']) {
    assert.match(injection[1], new RegExp(`\\b${dep}\\b`), `createSeeds is called without ${dep}`);
  }
  // The connection block is the last mongoose.connect in the file (the other one is the
  // per-request lazy connect inside connectDB).
  const connectBlock = source.slice(source.lastIndexOf('mongoose.connect(uri'));
  const called = connectBlock.slice(0, connectBlock.indexOf('}).catch'));
  const order = ['seedAdminUser()', 'seedPuzzleTournament()', 'seedClubHistory()'].map((name) => called.indexOf(name));
  assert.deepStrictEqual(order.filter((index) => index < 0), [], 'a seed dropped out of the connect handler');
  assert.deepStrictEqual([...order].sort((a, b) => a - b), order, 'seeds must keep their original order');
});
