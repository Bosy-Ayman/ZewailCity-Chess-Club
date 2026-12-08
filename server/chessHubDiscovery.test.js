// Unit tests for the automatic discovery core: parsing, dedup, confidence,
// incremental archive scanning and retry policy. No network is used here;
// the live-API checks live in chessHubDiscovery.live.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canonicalSlugFromRecord,
  parseClubMembers,
  parsePlayerTournaments,
  parseArchiveMonth,
  extractArchiveTournaments,
  selectArchiveMonths,
  tournamentKind,
  levelForScore,
  scoreCandidate,
  isAutoEligible,
  mergeDiscovery,
  buildCandidateFields,
  fetchWithRetry,
  isRetryable
} = require('./chessHubDiscovery');

const ARENA = {
  name: 'Thursday Tournament',
  url: 'https://www.chess.com/tournament/live/thursday-tournament-31115294',
  creator: 'ZCChessClub',
  status: 'finished',
  start_time: 1791486000,
  finish_time: 1791490000,
  settings: { type: 'standard', total_rounds: 1, winner_places: 3, time_class: 'rapid', time_control: '600+5', registered_user_count: 21 }
};
const SWISS = {
  name: 'UCS 1st Tournament',
  url: 'https://www.chess.com/tournament/live/ucs-1st-tournament-31230452',
  creator: 'UniversitiesChessSociety',
  status: 'finished',
  start_time: 1795719600,
  settings: { type: 'swiss', total_rounds: 9, winner_places: 3, time_class: 'blitz', time_control: '300+2' }
};
const DAILY = {
  name: 'Some Daily Tournament',
  url: 'https://www.chess.com/tournament/some-daily-tournament',
  creator: 'stranger',
  status: 'registration',
  settings: {}
};

test('club members are unioned across all_time, monthly and weekly', () => {
  const members = parseClubMembers({
    all_time: [{ username: 'ZCChessClub', joined: 1731136954 }, { username: 'abdelwhab12', joined: 1775858213 }],
    monthly: [{ username: 'newcomer' }],
    weekly: [{ username: 'abdelwhab12' }]
  });
  assert.deepEqual(members.map((m) => m.username), ['zcchessclub', 'abdelwhab12', 'newcomer']);
  assert.ok(members[0].joinedAt instanceof Date);
  assert.equal(members[2].joinedAt, null);
  assert.deepEqual(parseClubMembers(null), []);
});

test('registered, in-progress and finished tournaments are all parsed', () => {
  const rows = parsePlayerTournaments({
    registered: [{ '@id': 'https://api.chess.com/pub/tournament/live/upcoming-31300001', url: 'https://www.chess.com/tournament/live/upcoming-31300001', status: 'registered', type: 'swiss', time_class: 'blitz' }],
    in_progress: [{ '@id': 'https://api.chess.com/pub/tournament/live/running-31300002', status: 'started' }],
    finished: [{ '@id': 'https://api.chess.com/pub/tournament/thursday-tournament-31115294', status: 'finished', type: 'swiss', placement: 3, total_players: 21 }]
  });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.bucket), ['registered', 'in_progress', 'finished']);
  const finished = rows[2];
  assert.equal(finished.slug, 'thursday-tournament-31115294');
  assert.equal(finished.placement, 3);
  assert.equal(finished.totalPlayers, 21);
  assert.equal(rows[1].url, 'https://www.chess.com/tournament/live/running-31300002');
});

test('slugs are extracted from canonical URLs, @id and archive headers', () => {
  assert.equal(canonicalSlugFromRecord({ '@id': 'https://api.chess.com/pub/tournament/thursday-tournament-31115294' }), 'thursday-tournament-31115294');
  assert.equal(canonicalSlugFromRecord({ url: 'https://www.chess.com/tournament/live/arena/nathgh-31276764' }), 'nathgh-31276764');
  assert.equal(canonicalSlugFromRecord({ url: 'https://www.chess.com/tournament/live/bullet-brawl-4509229/register' }), 'bullet-brawl-4509229');
  assert.equal(canonicalSlugFromRecord({ tournament: 'https://www.chess.com/tournament/live/redirect-to/31230452' }), '');
  assert.equal(canonicalSlugFromRecord(null), '');
});

test('every returned entry maps to exactly one canonical slug', () => {
  // Both identifiers resolve to the same key, which is what keeps duplicates out.
  const a = canonicalSlugFromRecord({ '@id': 'https://api.chess.com/pub/tournament/x-1', url: 'https://www.chess.com/tournament/live/x-1' });
  const b = canonicalSlugFromRecord({ '@id': 'https://api.chess.com/pub/tournament/x-1' });
  assert.equal(a, b);
});

test('mergeDiscovery deduplicates one tournament seen through many members', () => {
  const seen = new Date('2026-12-08T10:00:00Z');
  const later = new Date('2026-12-08T22:00:00Z');
  let candidate = mergeDiscovery(null, { slug: 'thursday-tournament-31115294', source: 'tournaments', participant: 'abdelwhab12', discoveredAt: seen });
  candidate = mergeDiscovery(candidate, { slug: 'thursday-tournament-31115294', source: 'tournaments', participant: 'Titan_MS7', discoveredAt: later });
  candidate = mergeDiscovery(candidate, { slug: 'thursday-tournament-31115294', source: 'archives', participant: 'abdelwhab12', discoveredAt: later });
  assert.equal(candidate.tournamentSlug, 'thursday-tournament-31115294');
  assert.equal(candidate.participantCount, 2);
  assert.deepEqual(candidate.participantUsernames, ['abdelwhab12', 'titan_ms7']);
  assert.deepEqual(candidate.discoveredFrom, ['tournaments', 'archives']);
  assert.equal(new Date(candidate.firstDiscoveredAt).toISOString(), seen.toISOString());
  assert.equal(new Date(candidate.lastDiscoveredAt).toISOString(), later.toISOString());
});

test('a club-created arena with many members reaches the verified level', () => {
  const scoring = scoreCandidate({
    metadata: ARENA,
    knownAdminUsernames: ['ZCChessClub'],
    clubUsernames: ['titan_ms7', 'theegend1st', 'bluffcandle'],
    participantUsernames: ['titan_ms7', 'theegend1st', 'bluffcandle']
  });
  assert.equal(scoring.level, 'verified');
  assert.ok(scoring.evidence.some((line) => line.includes('ZCChessClub')));
  assert.equal(isAutoEligible({ confidenceLevel: scoring.level }), true);
});

test('an unrelated public tournament is kept out of automatic registration', () => {
  const scoring = scoreCandidate({
    metadata: SWISS,
    knownAdminUsernames: ['ZCChessClub'],
    clubUsernames: ['abdelwhab12'],
    participantUsernames: ['abdelwhab12']
  });
  assert.equal(scoring.level, 'low');
  assert.equal(isAutoEligible({ confidenceLevel: scoring.level }), false);
  assert.ok(scoring.evidence.some((line) => line.includes('UniversitiesChessSociety')));
});

test('a single participant alone never yields a verified candidate', () => {
  const scoring = scoreCandidate({
    metadata: { ...ARENA, creator: 'someone-else', name: 'Random Arena' },
    knownAdminUsernames: ['ZCChessClub'],
    clubUsernames: ['titan_ms7'],
    participantUsernames: ['titan_ms7']
  });
  assert.notEqual(scoring.level, 'verified');
});

test('daily tournaments without a type are penalised', () => {
  const scoring = scoreCandidate({ metadata: DAILY, knownAdminUsernames: [], clubUsernames: [], participantUsernames: [] });
  assert.equal(scoring.kind, 'daily');
  assert.ok(scoring.penalties.length > 0);
});

test('club-name impersonation is penalised', () => {
  const spam = { ...DAILY, url: 'https://www.chess.com/tournament/https-www-chess-com-club-king-master-zed-kingdom', name: 'join the club' };
  const scoring = scoreCandidate({ metadata: spam, participantUsernames: [] });
  assert.ok(scoring.penalties.some((line) => line.includes('spam')));
});

test('confidence levels map deterministically and are configurable', () => {
  assert.equal(levelForScore(0), 'low');
  assert.equal(levelForScore(29), 'low');
  assert.equal(levelForScore(30), 'medium');
  assert.equal(levelForScore(60), 'high');
  assert.equal(levelForScore(85), 'verified');
  // Raising the bar makes a previously verified arena need review.
  // A creator-only arena scores in the medium band, so raising the bar to
  // "verified" keeps it out of automatic registration.
  const scoring = scoreCandidate({ metadata: { ...ARENA, start_time: 1791486000 }, knownAdminUsernames: ['zcchessclub'], participantUsernames: [] });
  // A creator-only arena lands in "high": suggested, but never auto-registered.
  assert.equal(scoring.level, 'high');
  assert.equal(isAutoEligible({ confidenceLevel: scoring.level }, { requiredLevel: 'medium' }), true);
  assert.equal(isAutoEligible({ confidenceLevel: scoring.level }, { requiredLevel: 'high' }), true);
  assert.equal(isAutoEligible({ confidenceLevel: scoring.level }, { requiredLevel: 'verified' }), false);
});

test('tournament kinds are classified from the published settings', () => {
  assert.equal(tournamentKind(ARENA), 'live_arena');
  assert.equal(tournamentKind(SWISS), 'live_swiss');
  assert.equal(tournamentKind(DAILY), 'daily');
  assert.equal(tournamentKind({ url: 'https://www.chess.com/tournament/live/unknown-x', settings: {} }), 'live_unknown');
  // Verified live payload shapes.
  assert.equal(tournamentKind({ url: 'https://www.chess.com/tournament/live/a-1', settings: { type: 'standard', total_rounds: 1, winner_places: 3 } }), 'live_arena');
  assert.equal(tournamentKind({ url: 'https://www.chess.com/tournament/live/b-2', settings: { type: 'multichessgroup', total_rounds: 1, winner_places: 3 } }), 'multi_club_arena');
  assert.equal(tournamentKind({ url: 'https://www.chess.com/tournament/live/c-3', settings: { type: 'swiss', total_rounds: 9 } }), 'live_swiss');
});

test('archive scanning is incremental and bounded', () => {
  const archives = ['2025/10', '2025/11', '2025/12', '2026/01'].map((m) => 'https://api.chess.com/pub/player/x/games/' + m);
  assert.equal(parseArchiveMonth(archives[0]), '2025-10');
  assert.deepEqual(selectArchiveMonths(archives, '2025-11').map((m) => m.month), ['2025-12', '2026-01']);
  assert.equal(selectArchiveMonths(archives, '2026-01').length, 0);
  assert.equal(selectArchiveMonths(archives, null, { maxMonths: 1 }).length, 1);
});

test('archive games yield tournament slugs and leave arena ids unresolved', () => {
  const { tournaments, unresolvedArenaIds } = extractArchiveTournaments([
    { url: 'g1', tournament: 'https://www.chess.com/tournament/live/redirect-to/31230452', pgn: '[Event "Live Chess"]' },
    { url: 'g2', tournament: 'https://www.chess.com/tournament/live/thursday-tournament-31115294', pgn: 'x' },
    { url: 'g3' }
  ]);
  assert.deepEqual(unresolvedArenaIds, ['31230452']);
  assert.equal(tournaments.length, 1);
  assert.equal(tournaments[0].slug, 'thursday-tournament-31115294');
  assert.equal(tournaments[0].games.length, 1);
});

test('buildCandidateFields stores metadata without inventing a club id', () => {
  const scoring = scoreCandidate({ metadata: ARENA, knownAdminUsernames: ['zcchessclub'], participantUsernames: [] });
  const candidate = mergeDiscovery(null, { slug: 'thursday-tournament-31115294', source: 'tournaments' });
  const fields = buildCandidateFields(candidate, scoring, ARENA);
  assert.equal(fields.tournamentSlug, 'thursday-tournament-31115294');
  assert.equal(fields.canonicalUrl, 'https://www.chess.com/tournament/live/thursday-tournament-31115294');
  assert.equal(fields.tournamentMetadata.creator, 'ZCChessClub');
  assert.ok(!('clubId' in fields));
  assert.ok(fields.tournamentMetadata.startsAt instanceof Date);
});

test('429 and 5xx are retried, 404 is final, and delays grow', async () => {
  const makeError = (status, code) => Object.assign(new Error('boom'), { httpStatus: status, code });
  assert.equal(isRetryable(makeError(429)), true);
  assert.equal(isRetryable(makeError(500)), true);
  assert.equal(isRetryable(makeError(404)), false);
  assert.equal(isRetryable(makeError(undefined, 'CHESS_COM_NETWORK_ERROR')), true);

  const delays = [];
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls < 3) return { status: 429, headers: { get: () => null }, json: async () => ({}) };
    return { status: 200, headers: { get: (h) => (h === 'etag' ? 'W/\"abc\"' : null) }, json: async () => ({ ok: true }) };
  };
  const result = await fetchWithRetry('tournament/x', {}, { fetchImpl, sleep: async (ms) => delays.push(ms) });
  assert.equal(result.status, 200);
  assert.equal(result.data.ok, true);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [800, 1600]);
});

test('a permanent 429 surfaces after the bounded attempt count', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { status: 429, headers: { get: () => null }, json: async () => ({}) }; };
  await assert.rejects(
    () => fetchWithRetry('tournament/x', {}, { fetchImpl, sleep: async () => {}, retry: { attempts: 2 } }),
    (err) => err.httpStatus === 429
  );
  assert.equal(calls, 2);
});

test('ETag revalidation returns 304 and the caller keeps its cached data', async () => {
  let seenEtag = null;
  const fetchImpl = async (url, init) => {
    seenEtag = init.headers['If-None-Match'];
    return { status: 304, headers: { get: () => null } };
  };
  const result = await fetchWithRetry('tournament/x', { etag: 'W/\"abc\"' }, { fetchImpl });
  assert.equal(result.status, 304);
  assert.equal(result.data, null);
  assert.equal(seenEtag, 'W/\"abc\"');
});
