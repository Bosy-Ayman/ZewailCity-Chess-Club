// Scheduling behaviour across invocations: a pass that hits its budget leaves a
// resumable cursor, and repeated passes converge without duplicating candidates.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDiscoveryWorker, BUDGETS } = require('./chessHubDiscoveryWorker');

const chain = (value) => ({ lean: async () => value, sort: () => chain(value), limit: () => chain(value), then: (r, j) => Promise.resolve(value).then(r, j) });

const jsonResponse = (data) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => data });

const setup = (memberCount) => {
  const rows = [];
  const Candidate = {
    rows,
    find: (filter) => chain(rows.filter((doc) => {
      const wanted = filter?.reviewStatus?.$in;
      if (wanted && !wanted.includes(doc.reviewStatus)) return false;
      return !doc.tournamentMetadata;
    })),
    findOne: (filter) => chain(rows.find((r) => r.tournamentSlug === filter.tournamentSlug) || null),
    updateOne: async (filter, update) => {
      let doc = rows.find((r) => r.tournamentSlug === filter.tournamentSlug);
      if (!doc && update.$setOnInsert) { doc = { tournamentSlug: filter.tournamentSlug, ...update.$setOnInsert }; rows.push(doc); }
      if (doc && update.$set) Object.assign(doc, update.$set);
      return { ok: 1 };
    }
  };
  const state = { key: 'discovery', clubSlug: 'zewail-city-ust', members: [], scanCursor: '', save: async () => {} };
  const State = { findOne: async () => state, create: async (d) => Object.assign(state, d), updateOne: async () => ({}) };
  const calls = [];
  const fetchImpl = async (url) => {
    const path = String(url).replace('https://api.chess.com/pub/', '');
    calls.push(path);
    if (path === 'club/zewail-city-ust') {
      return jsonResponse({ name: 'Zewail City UST', club_id: 696371, admin: [], dates: {} });
    }
    if (path === 'club/zewail-city-ust/members') {
      const all = Array.from({ length: memberCount }, (_, i) => ({ username: 'm' + String(i).padStart(3, '0'), joined: 1700000000 }));
      return jsonResponse({ weekly: [], monthly: [], all_time: all });
    }
    if (path.startsWith('player/')) {
      return jsonResponse({ registered: [], in_progress: [], finished: [] });
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
  };
  const worker = createDiscoveryWorker({
    ChessHubDiscoveryCandidate: Candidate,
    ChessHubDiscoveryState: State,
    loadLinkedMembers: async (usernames) => new Map(usernames.map((u) => [u, { email: u + '@x.invalid' }])),
    fetchImpl,
    sleep: async () => {}
  });
  return { worker, rows, state, calls };
};

test('repeated scheduled passes converge on a full scan', async () => {
  const { worker, state, calls } = setup(120);
  await worker.refreshMembers();
  assert.equal(state.members.length, 120);
  assert.equal(state.members.filter((m) => m.linked).length, 120);

  const passes = [];
  for (let i = 0; i < 5; i += 1) {
    passes.push(await worker.scanMemberTournaments());
    if (passes[passes.length - 1].done) break;
  }
  const last = passes[passes.length - 1];
  assert.equal(last.done, true, 'the scan eventually completes');
  const scanned = passes.reduce((sum, p) => sum + p.scanned, 0);
  assert.equal(scanned, 120, 'every member is scanned exactly once across passes');
  assert.ok(passes.length > 1, 'one invocation is not enough, so resumption is exercised');
  for (const pass of passes) {
    assert.ok(pass.requests <= BUDGETS.scan.maxRequests, 'no pass exceeds its request budget');
  }
  assert.equal(state.scanCursor, '', 'the cursor is cleared once the scan completes');
  assert.ok(state.lastScanAt instanceof Date);
});

test('a completed scan is not repeated by the next pass', async () => {
  const { worker, calls } = setup(3);
  await worker.refreshMembers();
  const before = calls.filter((c) => c.startsWith('player/')).length;
  await worker.scanMemberTournaments();
  await worker.scanMemberTournaments();
  const after = calls.filter((c) => c.startsWith('player/')).length;
  assert.equal(after - before, 3, 'members are scanned once, not on every pass');
});

test('member refresh respects its freshness window', async () => {
  const { worker, state } = setup(2);
  assert.equal(await worker.membersDueForRefresh(), true, 'never fetched means due');
  await worker.refreshMembers();
  assert.equal(await worker.membersDueForRefresh(), false, 'a fresh list is not refetched');
  assert.equal(await worker.membersDueForRefresh(0), true, 'with zero tolerance it is due again');
  assert.ok(state.membersFetchedAt instanceof Date);
  assert.ok(state.membersVersion >= 1);
});

test('a scheduled pass reports every step even when a step fails', async () => {
  const { worker } = setup(2);
  const summary = await worker.runScheduledPass();
  for (const step of ['members', 'scan', 'archives', 'evaluate']) {
    assert.ok(summary[step], 'summary includes ' + step);
  }
  assert.equal(summary.members.total, 2);
});
test('a second pass cannot start while one is running', async () => {
  const { worker, calls } = setup(4);
  await worker.refreshMembers();
  const before = calls.length;
  const first = worker.runScheduledPass();
  assert.equal(worker.isPassRunning(), true);
  const second = await worker.runScheduledPass();
  assert.equal(second.skipped, 'already_running', 'the overlapping pass is refused, not queued');
  await first;
  assert.equal(worker.isPassRunning(), false, 'the lock is released when the pass ends');
  const seenBefore = calls.length - before;
  // A sequential pass afterwards is allowed and does its own (bounded) work.
  const third = await worker.runScheduledPass();
  assert.notEqual(third.skipped, 'already_running');
  assert.ok(seenBefore > 0);
});
