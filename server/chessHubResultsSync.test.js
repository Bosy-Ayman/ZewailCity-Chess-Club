'use strict';
// Tests for the automatic results synchronisation worker. The model and the fetch
// layer are injected, so every safety rule is exercised against real control flow.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createResultsSyncWorker,
  isEligible,
  isFinished,
  MAX_TOURNAMENTS_PER_RUN,
  MAX_BACKFILL_PER_RUN
} = require('./chessHubResultsSync');

// --- A tiny in-memory stand-in for the Mongoose model -----------------------
const makeModel = (docs) => {
  const state = docs.map((d) => ({ ...d }));
  const updates = [];
  const apply = (doc, update) => {
    if (update.$set) Object.assign(doc, update.$set);
  };
  const model = {
    state,
    updates,
    find(query) {
      let list = state.slice();
      const chain = {
        select() { return chain; },
        sort(spec) {
          if (spec && spec.syncedFinishesAt) {
            list.sort((a, b) => {
              const at = a.syncedFinishesAt ? new Date(a.syncedFinishesAt).getTime() : Infinity;
              const bt = b.syncedFinishesAt ? new Date(b.syncedFinishesAt).getTime() : Infinity;
              return at - bt;
            });
          }
          return chain;
        },
        lean: async () => list
      };
      return chain;
    },
    async updateOne(filter, update) {
      const doc = state.find((d) => String(d._id) === String(filter._id));
      if (!doc) return { matchedCount: 0 };
      apply(doc, update);
      updates.push({ slug: doc.slug, update });
      return { matchedCount: 1 };
    },
    async countDocuments(filter) {
      return state.filter((d) => !filter.slug || d.slug === filter.slug).length;
    }
  };
  return model;
};

const makeCandidateModel = (docs = []) => ({
  find() {
    const chain = { select() { return chain; }, lean: async () => docs };
    return chain;
  }
});

const finished = { $date: '2026-11-20T21:00:00.000Z' };
const NOW = new Date('2026-12-10T22:00:00.000Z');

const docFor = (overrides = {}) => ({
  _id: 'id-' + (overrides.slug || 'x'),
  slug: 'thursday-tournament-1',
  urlID: 'thursday-tournament-1',
  syncedStatus: 'finished',
  syncedFinishesAt: new Date('2026-11-20T21:00:00.000Z'),
  autoResultsFetchStatus: '',
  published: false,
  manualResults: [],
  ...overrides
});

const goodResult = (overrides = {}) => ({
  format: 'live_arena',
  formatLabel: 'Live Arena',
  completeness: 'complete',
  standingsAvailable: true,
  placesComplete: true,
  placeBasis: 'chess_com_place_finish',
  playerCount: 2,
  entrantCount: 2,
  roundsRead: 1,
  roundsTotal: 1,
  groupCount: 0,
  gamesSeen: 10,
  winners: [{ place: 1, username: 'winner_user' }],
  winnerBasis: 'chess_com_place_finish',
  warnings: [],
  unavailable: [],
  fetchedFrom: 'Chess.com Published Data API (pub/tournament)',
  rows: [
    { place: 1, username: 'winner_user', points: 30, tieBreak: null, advanced: false },
    { place: 2, username: 'second_user', points: 20, tieBreak: null, advanced: false }
  ],
  ...overrides
});

const build = (docs, { result = goodResult, fetchImpl } = {}) => {
  const model = makeModel(docs);
  const calls = [];
  const worker = createResultsSyncWorker({
    ChessHubTournament: model,
    ChessHubDiscoveryCandidate: makeCandidateModel(),
    now: () => NOW,
    logger: { error() {} },
    fetchResults: async (urlID) => {
      calls.push(urlID);
      if (fetchImpl) return fetchImpl(urlID, calls.length);
      return typeof result === 'function' ? result(urlID) : result;
    }
  });
  return { worker, model, calls };
};

// --- Eligibility -----------------------------------------------------------

test('only finished tournaments are eligible', () => {
  assert.equal(isFinished(docFor(), NOW), true);
  const future = docFor({ syncedFinishesAt: new Date('2027-01-01T00:00:00.000Z') });
  assert.equal(isFinished(future, NOW), false);
  assert.equal(isEligible(future, NOW), false, 'a tournament that has not finished is never fetched');
  assert.equal(isEligible(docFor(), NOW), true);
});

test('a tournament without a urlID is never eligible', () => {
  assert.equal(isEligible(docFor({ urlID: '' }), NOW), false);
});

test('already-synced tournaments are skipped, failed and partial are retried', () => {
  assert.equal(isEligible(docFor({ autoResultsFetchStatus: 'synced' }), NOW), false);
  assert.equal(isEligible(docFor({ autoResultsFetchStatus: 'failed' }), NOW), true);
  assert.equal(isEligible(docFor({ autoResultsFetchStatus: 'partial' }), NOW), true);
  assert.equal(isEligible(docFor({ autoResultsFetchStatus: '' }), NOW), true);
});

// --- Automatic fetch and persistence ----------------------------------------

test('a completed draft is fetched and its standings persisted', async () => {
  const { worker, model } = build([docFor()]);
  const summary = await worker.runScheduledPass();
  assert.equal(summary.processed, 1);
  assert.equal(summary.synced, 1);
  const doc = model.state[0];
  assert.equal(doc.autoResultsFetchStatus, 'synced');
  assert.deepEqual(doc.autoResults.map((r) => [r.place, r.username, r.points]), [
    [1, 'winner_user', 30],
    [2, 'second_user', 20]
  ]);
  assert.equal(doc.autoResultsFetchedAt.toISOString(), NOW.toISOString());
  assert.ok(doc.autoResultsCompletedAt, 'a complete fetch records a completion time');
  assert.equal(doc.autoResultsDiagnostics.playerCount, 2);
  assert.equal(doc.autoResultsDiagnostics.winners.length, 1);
});

test('fetched rows never carry a null place into storage', async () => {
  const { worker, model } = build([docFor()], {
    result: goodResult({
      completeness: 'partial',
      rows: [
        { place: 1, username: 'winner_user', points: 30 },
        { place: null, username: 'unranked_user', points: 5 }
      ]
    })
  });
  await worker.runScheduledPass();
  assert.deepEqual(model.state[0].autoResults.map((r) => r.username), ['winner_user']);
  assert.equal(model.state[0].autoResultsFetchStatus, 'partial');
});

// --- Historical drafts / backfill --------------------------------------------

test('an existing completed draft with zero results is backfilled', async () => {
  const { worker, model } = build([
    docFor({ _id: 'a', slug: 'old-thursday', urlID: 'old-thursday', autoResults: [], manualResults: [] })
  ]);
  await worker.runBackfill();
  assert.equal(model.state[0].autoResults.length, 2);
});

test('backfill walks history oldest-first and resumes across runs', async () => {
  const docs = [
    docFor({ _id: 'new', slug: 'new-t', urlID: 'new-t', syncedFinishesAt: new Date('2026-11-21T21:00:00.000Z') }),
    docFor({ _id: 'old', slug: 'old-t', urlID: 'old-t', syncedFinishesAt: new Date('2025-01-10T21:00:00.000Z') })
  ];
  const { worker, model, calls } = build(docs);
  await worker.runBackfill();
  assert.deepEqual(calls, ['old-t', 'new-t'], 'the oldest tournament is processed first');
  assert.equal(model.state.every((d) => d.autoResultsFetchStatus === 'synced'), true);

  // A second run has nothing left: synced rows are not refetched.
  calls.length = 0;
  const second = await worker.runBackfill();
  assert.equal(calls.length, 0, 'completed results are never fetched twice');
  assert.equal(second.processed, 0);
});

test('an interrupted backfill resumes with the rows still pending', async () => {
  // 12 pending docs, but one run may only take MAX_TOURNAMENTS_PER_RUN.
  const docs = Array.from({ length: 12 }, (_, i) => docFor({
    _id: 'id' + i,
    slug: 't-' + i,
    urlID: 't-' + i,
    syncedFinishesAt: new Date(Date.UTC(2026, 0, i + 1))
  }));
  const { worker, model, calls } = build(docs);
  const first = await worker.runScheduledPass();
  assert.equal(first.processed, MAX_TOURNAMENTS_PER_RUN);
  assert.equal(first.deferred, 12 - MAX_TOURNAMENTS_PER_RUN);
  assert.equal(model.state.filter((d) => d.autoResultsFetchStatus === 'synced').length, MAX_TOURNAMENTS_PER_RUN);

  calls.length = 0;
  const second = await worker.runScheduledPass();
  assert.equal(second.processed, 12 - MAX_TOURNAMENTS_PER_RUN, 'the next run picks up the remainder');
  assert.equal(model.state.every((d) => d.autoResultsFetchStatus === 'synced'), true);
  assert.equal(new Set(calls).size, calls.length, 'no tournament is fetched twice');
});

test('the admin backfill sweep processes more than a scheduled pass', async () => {
  const docs = Array.from({ length: MAX_BACKFILL_PER_RUN + 3 }, (_, i) => docFor({
    _id: 'b' + i, slug: 'b-' + i, urlID: 'b-' + i,
    syncedFinishesAt: new Date(Date.UTC(2026, 0, 1) + i * 3600000)
  }));
  const { worker, model } = build(docs);
  const summary = await worker.runBackfill();
  assert.equal(summary.processed, MAX_BACKFILL_PER_RUN);
  assert.equal(summary.deferred, 3);
  assert.equal(model.state.filter((d) => d.autoResultsFetchStatus === 'synced').length, MAX_BACKFILL_PER_RUN);
});

// --- Retry after unavailable results ----------------------------------------

test('a previously unavailable tournament is retried on the next run', async () => {
  let attempt = 0;
  const { worker, model } = build([docFor()], {
    fetchImpl: async () => {
      attempt += 1;
      if (attempt === 1) return { error: 'Chess.com does not publish this tournament.' };
      return goodResult();
    }
  });
  const first = await worker.runScheduledPass();
  assert.equal(first.failed, 1);
  assert.equal(model.state[0].autoResultsFetchStatus, 'failed');
  assert.match(model.state[0].autoResultsFetchError, /does not publish/);

  const second = await worker.runScheduledPass();
  assert.equal(second.synced, 1, 'the failed row is retried');
  assert.equal(model.state[0].autoResultsFetchStatus, 'synced');
  assert.equal(model.state[0].autoResultsFetchError, '');
});

test('a failed fetch preserves standings that are already stored', async () => {
  const existing = [{ place: 1, username: 'kept_user', points: 12 }];
  const { worker, model } = build([
    docFor({ autoResults: existing, autoResultsFetchStatus: 'failed' })
  ], { fetchImpl: async () => { throw new Error('network down'); } });
  await worker.runScheduledPass();
  assert.deepEqual(model.state[0].autoResults, existing, 'valid rows survive a failure');
  assert.equal(model.state[0].autoResultsFetchStatus, 'failed');
});

test('an empty fetch keeps existing rows instead of erasing them', async () => {
  const existing = [{ place: 1, username: 'kept_user', points: 12 }];
  const { worker, model } = build([
    docFor({ autoResults: existing, autoResultsFetchStatus: 'partial' })
  ], {
    result: goodResult({ completeness: 'unavailable', standingsAvailable: false, rows: [] })
  });
  await worker.runScheduledPass();
  assert.deepEqual(model.state[0].autoResults, existing, 'an empty result never clears the table');
  assert.equal(model.state[0].autoResultsFetchStatus, 'partial');
});

test('a throwing fetch is recorded, not propagated', async () => {
  const { worker } = build([docFor()], {
    fetchImpl: async () => { throw new Error('boom'); }
  });
  const summary = await worker.runScheduledPass();
  assert.equal(summary.failed, 1);
  assert.match(summary.results[0].error, /boom/);
});

// --- Partial results ---------------------------------------------------------

test('partial results are stored but never labelled complete', async () => {
  const { worker, model } = build([docFor()], {
    result: goodResult({ completeness: 'partial', placesComplete: false, placeBasis: 'shared_scores' })
  });
  const summary = await worker.runScheduledPass();
  assert.equal(summary.partial, 1);
  const doc = model.state[0];
  assert.equal(doc.autoResultsFetchStatus, 'partial');
  assert.equal(doc.autoResultsCompletedAt, undefined, 'a partial fetch is not a completion');
  assert.equal(doc.autoResultsDiagnostics.completeness, 'partial');
  // Partial rows stay eligible for a later retry.
  assert.equal(isEligible(doc, NOW), true);
});

test('the 12-round limit is reported when it is hit', async () => {
  const { worker, model } = build([docFor()], {
    result: goodResult({ roundsRead: 12, roundsTotal: 20, completeness: 'partial' })
  });
  await worker.runScheduledPass();
  assert.equal(model.state[0].autoResultsDiagnostics.roundLimitReached, true);
  assert.equal(model.state[0].autoResultsFetchStatus, 'partial');
});

test('a fetch inside the round budget does not look truncated', async () => {
  const { worker, model } = build([docFor()], {
    result: goodResult({ roundsRead: 3, roundsTotal: 3 })
  });
  await worker.runScheduledPass();
  assert.equal(model.state[0].autoResultsDiagnostics.roundLimitReached, false);
});

// --- Manual precedence --------------------------------------------------------

test('manual results are never touched by the sync', async () => {
  const manual = [{ place: 1, username: 'admin_edit', points: 99 }];
  const { worker, model } = build([docFor({ manualResults: manual })]);
  await worker.runScheduledPass();
  assert.deepEqual(model.state[0].manualResults, manual, 'manualStandings are authoritative');
  // The sync still records what Chess.com published, side by side.
  assert.equal(model.state[0].autoResultsFetchStatus, 'synced');
});

test('no update ever writes manualResults or published', async () => {
  const { worker, model } = build([docFor()]);
  await worker.runScheduledPass();
  for (const { update } of model.updates) {
    const keys = Object.keys(update.$set || {});
    assert.ok(!keys.includes('manualResults'), 'the sync must never write manualResults');
    assert.ok(!keys.includes('published'), 'the sync must never publish');
    assert.ok(!keys.includes('reviewStatus'), 'the sync must never change review state');
  }
});

// --- Repeated runs and duplicates ---------------------------------------------

test('repeated runs do not duplicate rows', async () => {
  const { worker, model } = build([docFor()], { force: true });
  await worker.runScheduledPass();
  const first = model.state[0].autoResults.length;
  // Force a re-fetch by clearing eligibility, then run again.
  model.state[0].autoResultsFetchStatus = '';
  await worker.runScheduledPass();
  assert.equal(model.state[0].autoResults.length, first, 'rows are replaced, never appended');
  const names = model.state[0].autoResults.map((r) => r.username);
  assert.equal(new Set(names).size, names.length, 'no duplicate players');
});

test('overlapping runs are single-flighted', async () => {
  let inFetch = 0;
  let maxConcurrent = 0;
  const { worker } = build([docFor({ _id: 'a', slug: 'a', urlID: 'a' })], {
    fetchImpl: async () => {
      inFetch += 1;
      maxConcurrent = Math.max(maxConcurrent, inFetch);
      await new Promise((r) => setTimeout(r, 10));
      inFetch -= 1;
      return goodResult();
    }
  });
  const [a, b] = await Promise.all([worker.runScheduledPass(), worker.runScheduledPass()]);
  assert.equal(maxConcurrent, 1, 'a second pass cannot run concurrently');
  assert.ok(a.skipped || b.skipped, 'the overlapping call reports that it was skipped');
});

// --- Candidate reconciliation --------------------------------------------------

test('approved candidates whose tournament is missing are reported', async () => {
  const model = makeModel([docFor({ slug: 'exists-1', urlID: 'exists-1' })]);
  const worker = createResultsSyncWorker({
    ChessHubTournament: model,
    ChessHubDiscoveryCandidate: makeCandidateModel([
      { tournamentSlug: 'exists-1', reviewStatus: 'registered', registeredSlug: 'exists-1' },
      { tournamentSlug: 'orphan-1', reviewStatus: 'approved', registeredSlug: '' }
    ]),
    now: () => NOW,
    logger: { error() {} },
    fetchResults: async () => goodResult()
  });
  const summary = await worker.runBackfill();
  assert.equal(summary.approvedCandidatesWithoutTournament, 1);
});

test('a scheduled pass does not report candidate reconciliation', async () => {
  const { worker } = build([docFor()]);
  const summary = await worker.runScheduledPass();
  assert.equal(summary.approvedCandidatesWithoutTournament, 0);
});

// --- Progress reporting ---------------------------------------------------------

test('a run reports durable progress across the whole backlog', async () => {
  const docs = [
    docFor({ _id: 'a', slug: 'a', urlID: 'a', autoResultsFetchStatus: 'synced' }),
    docFor({ _id: 'b', slug: 'b', urlID: 'b', autoResultsFetchStatus: '' })
  ];
  const { worker } = build(docs);
  const summary = await worker.runScheduledPass();
  assert.equal(summary.progress.total, 2);
  assert.equal(summary.progress.synced, 2);
});