// Worker tests: dedup, resuming an interrupted scan, incremental archive
// checkpoints and idempotent re-runs. Chess.com is replaced by a fake fetcher and
// Mongo by a tiny in-memory model shim, so these assert our own logic only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDiscoveryWorker, BudgetExceeded } = require('./chessHubDiscoveryWorker');
const { approvalFields, rejectionFields, failedApprovalFields } = require('./chessHubDiscovery');

const jsonResponse = (data) => ({
  ok: true, status: 200, headers: { get: (name) => (name === 'etag' ? 'W/"' + JSON.stringify(data).length + '"' : null) },
  json: async () => data,
  text: async () => JSON.stringify(data)
});

// Minimal query shim: find/findOne return chains that support the calls the
// worker makes (.lean(), .sort(), .limit(), await).
const makeCandidateModel = (rows) => {
  const list = rows || [];
  const chain = (value) => ({
    lean: async () => value,
    sort: () => chain(value),
    limit: () => chain(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject)
  });
  return {
    rows: list,
    find: (filter) => chain(list.filter((doc) => !filter.reviewStatus || (filter.reviewStatus.$in ? filter.reviewStatus.$in.includes(doc.reviewStatus) : doc.reviewStatus === filter.reviewStatus))),
    findOne: (filter) => chain(list.find((doc) => doc.tournamentSlug === filter.tournamentSlug) || null),
    updateOne: async (filter, update) => {
      let doc = list.find((entry) => entry.tournamentSlug === filter.tournamentSlug);
      if (!doc && update.$setOnInsert) { doc = { tournamentSlug: filter.tournamentSlug, ...update.$setOnInsert }; list.push(doc); }
      if (doc && update.$set) Object.assign(doc, update.$set);
      if (doc && update.$inc) for (const [key, value] of Object.entries(update.$inc)) doc[key] = (doc[key] || 0) + value;
      return { ok: 1 };
    }
  };
};

const makeStateModel = () => {
  const store = { key: 'discovery', clubSlug: 'zewail-city-ust', members: [], scanCursor: '', save: async () => {} };
  const model = {
    findOne: async () => store,
    create: async (doc) => Object.assign(store, doc),
    updateOne: async () => ({ ok: 1 }),
    store
  };
  return model;
};

const CLUB = {
  name: 'Zewail City UST', club_id: 696371, members_count: 126,
  admin: ['https://api.chess.com/pub/player/zcchessclub', 'https://api.chess.com/pub/player/bosyplays']
};

const makeFetcher = (handlers) => {
  const calls = [];
  const impl = async (url) => {
    const path = String(url).replace('https://api.chess.com/pub/', '');
    calls.push(path);
    const handler = handlers(path);
    if (!handler) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({ code: 0 }) };
    return jsonResponse(handler);
  };
  impl.calls = calls;
  return impl;
};

test('a tournament seen through several members stays one candidate', async () => {
  const candidates = makeCandidateModel([]);
  const state = makeStateModel();
  state.store.members = ['zzz', 'bbb'].map((username) => ({ username, linked: true, lastScannedMonth: '', archiveComplete: true }));
  state.store.membersFetchedAt = new Date();
  const fetchImpl = makeFetcher((path) => {
    if (path === 'club/zewail-city-ust') return CLUB;
    if (path.startsWith('player/')) {
      return { registered: [], in_progress: [], finished: [{ '@id': 'https://api.chess.com/pub/tournament/thursday-tournament-31115294', status: 'finished' }] };
    }
    return null;
  });
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  const result = await worker.scanMemberTournaments();
  assert.equal(result.scanned, 2);
  assert.equal(candidates.rows.length, 1, 'one row per canonical slug');
  assert.equal(candidates.rows[0].participantCount, 2);
  assert.deepEqual(candidates.rows[0].participantUsernames, ['bbb', 'zzz']);
});

test('re-running the scan is idempotent and does not duplicate rows', async () => {
  const candidates = makeCandidateModel([]);
  const state = makeStateModel();
  state.store.members = [{ username: 'aaa', linked: true, lastScannedMonth: '', archiveComplete: true }];
  const fetchImpl = makeFetcher((path) => {
    if (path === 'club/zewail-city-ust') return CLUB;
    if (path.startsWith('player/')) return { registered: [], in_progress: [], finished: [{ '@id': 'https://api.chess.com/pub/tournament/x-1' }] };
    return null;
  });
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  await worker.scanMemberTournaments();
  const firstAt = candidates.rows[0].firstDiscoveredAt;
  state.store.scanCursor = '';
  await worker.scanMemberTournaments();
  assert.equal(candidates.rows.length, 1);
  assert.equal(new Date(candidates.rows[0].firstDiscoveredAt).getTime(), new Date(firstAt).getTime(), 'first sighting is preserved');
});

test('an interrupted scan resumes from its cursor instead of restarting', async () => {
  const candidates = makeCandidateModel([]);
  const state = makeStateModel();
  state.store.members = ['aaa', 'bbb', 'ccc'].map((username) => ({ username, linked: true, lastScannedMonth: '', archiveComplete: true }));
  const fetchImpl = makeFetcher((path) => {
    if (path === 'club/zewail-city-ust') return CLUB;
    if (path.startsWith('player/')) return { registered: [], in_progress: [], finished: [] };
    return null;
  });
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  // First pass stops after 'aaa' because the next call is denied.
  let allow = 2; // club + one member
  const gated = async (url) => { if (allow-- <= 0) return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) }; return fetchImpl(url); };
  const first = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl: gated, sleep: async () => {} });
  await first.scanMemberTournaments();
  assert.equal(state.store.scanCursor, 'aaa');
  assert.equal(state.store.lastScanAt, undefined, 'an unfinished pass does not claim completion');
  const requestsBefore = fetchImpl.calls.length;
  const second = await worker.scanMemberTournaments();
  assert.equal(second.scanned, 2, 'only the remaining members are scanned');
  assert.equal(fetchImpl.calls.length - requestsBefore, 3, 'club + bbb + ccc');
  assert.equal(state.store.scanCursor, '');
  assert.ok(state.store.lastScanAt instanceof Date);
});

test('archive scanning only fetches months newer than the checkpoint', async () => {
  const candidates = makeCandidateModel([]);
  const state = makeStateModel();
  state.store.members = [{ username: 'aaa', linked: true, lastScannedMonth: '2025-12', archiveComplete: false }];
  const fetchImpl = makeFetcher((path) => {
    if (path === 'club/zewail-city-ust') return CLUB;
    if (path === 'player/aaa/games/archives') return { archives: ['https://api.chess.com/pub/player/aaa/games/2025/11', 'https://api.chess.com/pub/player/aaa/games/2025/12', 'https://api.chess.com/pub/player/aaa/games/2026/01'] };
    if (path === 'player/aaa/games/2026/01') return { games: [{ url: 'g1', tournament: 'https://www.chess.com/tournament/live/thursday-tournament-31115294' }] };
    return null;
  });
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  const result = await worker.scanArchives();
  assert.equal(result.months, 1);
  assert.ok(fetchImpl.calls.includes('player/aaa/games/2026/01'));
  assert.ok(!fetchImpl.calls.includes('player/aaa/games/2025/11'), 'old months are never refetched');
  assert.equal(state.store.members[0].lastScannedMonth, '2026-01');
});

test('candidate metadata is scored from live evidence and cached by ETag', async () => {
  const candidates = makeCandidateModel([{
    tournamentSlug: 'thursday-tournament-31115294', tournamentUrl: 'https://www.chess.com/tournament/live/thursday-tournament-31115294',
    participantUsernames: ['titan_ms7', 'bluffcandle'], participantCount: 2, reviewStatus: 'pending',
    firstDiscoveredAt: new Date(), lastDiscoveredAt: new Date(), discoveredFrom: ['tournaments']
  }]);
  const state = makeStateModel();
  state.store.members = [{ username: 'titan_ms7', linked: true }, { username: 'bluffcandle', linked: true }];
  const fetchImpl = makeFetcher((path) => {
    if (path === 'club/zewail-city-ust') return CLUB;
    if (path === 'tournament/thursday-tournament-31115294') return {
      name: 'Thursday Tournament', creator: 'ZCChessClub', status: 'finished', start_time: 1791486000,
      url: 'https://www.chess.com/tournament/live/thursday-tournament-31115294',
      settings: { type: 'standard', total_rounds: 1, winner_places: 3 }
    };
    return null;
  });
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  const result = await worker.evaluateCandidates();
  assert.equal(result.enriched, 1);
  const row = candidates.rows[0];
  assert.equal(row.confidenceLevel, 'verified');
  assert.equal(row.tournamentKind, 'live_arena');
  assert.ok(row.etag);
  assert.ok(row.evidence.some((line) => line.includes('ZCChessClub')));
});

test('a 404 during evaluation records the failure without dropping the candidate', async () => {
  const candidates = makeCandidateModel([{
    tournamentSlug: 'gone-1', tournamentUrl: 'https://www.chess.com/tournament/live/gone-1',
    participantUsernames: [], participantCount: 0, reviewStatus: 'pending',
    firstDiscoveredAt: new Date(), lastDiscoveredAt: new Date(), discoveredFrom: ['tournaments']
  }]);
  const state = makeStateModel();
  const fetchImpl = makeFetcher((path) => (path === 'club/zewail-city-ust' ? CLUB : null));
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  const result = await worker.evaluateCandidates();
  assert.equal(result.failed, 1);
  assert.equal(candidates.rows.length, 1, 'the candidate survives');
  assert.match(candidates.rows[0].syncError, /404/);
});

test('approval, rejection and failure transitions are explicit', () => {
  assert.deepEqual(Object.keys(approvalFields({ registeredSlug: 'x-1', email: 'Admin@Site.com' })).sort(), ['registeredSlug', 'reviewNote', 'reviewStatus', 'reviewedAt', 'reviewedBy', 'syncError']);
  assert.equal(approvalFields({ registeredSlug: 'x-1', email: 'Admin@Site.com' }).reviewStatus, 'registered');
  assert.equal(approvalFields({ registeredSlug: 'x-1', email: 'Admin@Site.com' }).reviewedBy, 'admin@site.com');
  assert.equal(rejectionFields({ email: 'a@b.com' }).reviewStatus, 'rejected');
  assert.equal(failedApprovalFields({ error: 'nope' }).reviewStatus, 'pending', 'a failed approval stays pending');
  // Rejection must never carry a registration side effect.
  assert.ok(!('registeredSlug' in rejectionFields({ email: 'a@b.com' })));
});

test('the request budget stops a pass instead of overrunning it', async () => {
  const candidates = makeCandidateModel([]);
  const state = makeStateModel();
  state.store.members = Array.from({ length: 80 }, (_, i) => ({ username: 'user' + String(i).padStart(3, '0'), linked: true }));
  const fetchImpl = makeFetcher((path) => (path === 'club/zewail-city-ust' ? CLUB : { registered: [], in_progress: [], finished: [] }));
  const worker = createDiscoveryWorker({ ChessHubDiscoveryCandidate: candidates, ChessHubDiscoveryState: state, loadLinkedMembers: async () => new Map(), fetchImpl, sleep: async () => {} });
  const result = await worker.scanMemberTournaments();
  assert.equal(result.done, false, 'the pass reports that it did not finish');
  assert.ok(result.requests <= 50);
  assert.ok(state.store.scanCursor);
});
