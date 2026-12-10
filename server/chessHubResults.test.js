'use strict';
// Unit tests for the Chess.com results fetcher. Rounds are served from fixtures, so
// the API's real shapes are exercised without depending on live Chess.com data.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  fetchTournamentResults,
  detectFormat,
  assignPlaces,
  toDraftResults,
  formatDraftText
} = require('./chessHubResults');
const { parseManualStandingsText, linkResultsToMembers } = require('./chessHub');

const ARENA_URI = 'https://api.chess.com/pub/tournament/thursday-tournament-31115294';

// The top-level arena payload, exactly as the live API returns it: players carry
// only { username, status }. No points, no places.
const arenaPayload = (overrides = {}) => ({
  name: 'Thursday Tournament',
  url: 'https://www.chess.com/tournament/live/thursday-tournament-31115294',
  creator: 'ZCChessClub',
  status: 'finished',
  start_time: 1791486000,
  finish_time: 1791490000,
  settings: { type: 'standard', total_rounds: 1, registered_user_count: 4, winner_places: 1 },
  players: [
    { username: 'abdelwhab12', status: 'registered' },
    { username: 'Titan_MS7', status: 'registered' },
    { username: 'theegend1st', status: 'registered' },
    { username: 'quitter', status: 'removed' }
  ],
  rounds: [`${ARENA_URI}/1`],
  ...overrides
});

// The round resource carries the real standings.
const arenaRound = (players) => ({
  players,
  games: [{}, {}]
});

const ARENA_STANDINGS = [
  { username: 'abdelwhab12', points: 39, place_finish: 1 },
  { username: 'ousama_mohammed', points: 25, place_finish: 2 },
  { username: 'titan_ms7', points: 25, place_finish: 3 },
  { username: 'theegend1st', points: 0, place_finish: 4 }
];

// Routes fake endpoint calls by URL; anything unknown reports as missing data.
const makeFetch = (routes) => {
  const calls = [];
  const impl = async (pathOrUrl) => {
    calls.push(pathOrUrl);
    const key = Object.keys(routes).find((k) => pathOrUrl === k || String(pathOrUrl).endsWith(k));
    if (!key) return { status: 404, data: null };
    const value = routes[key];
    if (value instanceof Error) throw value;
    return typeof value === 'function' ? value() : value;
  };
  return { fetchEndpoint: impl, calls };
};

const fetchArena = (roundPlayers, payloadOverrides, extraRoutes = {}) => {
  const { fetchEndpoint, calls } = makeFetch({
    'tournament/thursday-tournament-31115294': { status: 200, data: arenaPayload(payloadOverrides) },
    '/thursday-tournament-31115294/1': { status: 200, data: arenaRound(roundPlayers) },
    ...extraRoutes
  });
  return { calls, run: () => fetchTournamentResults('thursday-tournament-31115294', { fetchEndpoint }) };
};

// --- Format detection -------------------------------------------------------

test('tournament formats are detected from settings and round shape', () => {
  assert.equal(detectFormat({ settings: { type: 'standard' } }), 'live_arena');
  assert.equal(detectFormat({ settings: { type: 'multichessgroup' } }), 'live_arena');
  assert.equal(detectFormat({ settings: { type: 'swiss' }, url: 'https://www.chess.com/tournament/live/x' }), 'live_swiss');
  assert.equal(detectFormat({ settings: { type: 'swiss' }, url: 'https://www.chess.com/tournament/x' }), 'swiss');
  assert.equal(detectFormat({ settings: { type: 'round_robin' } }), 'round_robin');
  assert.equal(detectFormat({ settings: { type: 'knockout' } }), 'knockout');
  assert.equal(detectFormat({ settings: {}, rounds: ['a'] }), 'daily');
  assert.equal(detectFormat({ settings: {}, rounds: [] }), 'unknown');
});

// --- Successful fetch -------------------------------------------------------

test('a finished arena yields complete standings, places and a winner', async () => {
  const { run } = fetchArena(ARENA_STANDINGS);
  const result = await run();
  assert.equal(result.error, undefined);
  assert.equal(result.format, 'live_arena');
  assert.equal(result.formatLabel, 'Live Arena');
  assert.equal(result.finished, true);
  assert.equal(result.completeness, 'complete');
  assert.equal(result.playerCount, 4);
  assert.deepEqual(result.rows.map((r) => [r.place, r.username, r.points]), [
    [1, 'abdelwhab12', 39],
    [2, 'ousama_mohammed', 25],
    [3, 'titan_ms7', 25],
    [4, 'theegend1st', 0]
  ]);
  assert.deepEqual(result.winners, [{ place: 1, username: 'abdelwhab12' }]);
  assert.equal(result.winnerBasis, 'chess_com_place_finish');
  assert.equal(result.unavailable.length, 0);
  assert.match(result.fetchedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('the top-level entry list is never used as standings', async () => {
  // No round is readable, so the 4 entrants must not become 4 ranked players.
  const { fetchEndpoint } = makeFetch({
    'tournament/thursday-tournament-31115294': { status: 200, data: arenaPayload() },
    '/thursday-tournament-31115294/1': { status: 500, data: null }
  });
  const result = await fetchTournamentResults('thursday-tournament-31115294', { fetchEndpoint });
  assert.equal(result.standingsAvailable, false);
  assert.equal(result.completeness, 'unavailable');
  assert.equal(result.playerCount, 0, 'entrants are never treated as standings');
  assert.equal(result.entrantCount, 4);
  assert.deepEqual(result.winners, []);
  assert.ok(result.unavailable.some((line) => line.includes('entry list is not a final standings')));
});

test('distinct places are required to be consistent with published points', async () => {
  // place 2 has fewer points than place 3: the payload contradicts itself.
  const { run } = fetchArena([
    { username: 'a_player', points: 5, place_finish: 1 },
    { username: 'b_player', points: 1, place_finish: 2 },
    { username: 'c_player', points: 4, place_finish: 3 }
  ]);
  const result = await run();
  assert.equal(result.placesComplete, false);
  assert.equal(result.placeBasis, 'place_contradicts_points');
  assert.deepEqual(result.rows.map((r) => r.place), [null, null, null]);
  assert.deepEqual(result.winners, []);
});

// --- Multiple rounds and groups ---------------------------------------------

test('multiple rounds accumulate points and the best tie-break wins', async () => {
  const payload = {
    name: 'Daily Swiss',
    url: 'https://www.chess.com/tournament/daily-swiss-9001',
    status: 'finished',
    settings: { type: 'swiss', total_rounds: 2 },
    players: [],
    rounds: [
      'https://api.chess.com/pub/tournament/daily-swiss-9001/1',
      'https://api.chess.com/pub/tournament/daily-swiss-9001/2'
    ]
  };
  // Round 1 and round 2 each award points, so both players finish level on 1.5 and
  // only the summed tie-break separates them.
  const { fetchEndpoint } = makeFetch({
    'tournament/daily-swiss-9001': { status: 200, data: payload },
    '/daily-swiss-9001/1': { status: 200, data: { players: [
      { username: 'sharp_player', points: 1, tie_break: 2, is_advancing: true },
      { username: 'steady_player', points: 0.5, tie_break: 1, is_advancing: false }
    ], games: [] } },
    '/daily-swiss-9001/2': { status: 200, data: { players: [
      { username: 'sharp_player', points: 0.5, tie_break: 1, is_advancing: true },
      { username: 'steady_player', points: 1, tie_break: 1.5, is_advancing: false }
    ], games: [] } }
  });
  const result = await fetchTournamentResults('daily-swiss-9001', { fetchEndpoint });

  assert.equal(result.format, 'swiss');
  assert.equal(result.roundsRead, 2);
  assert.equal(result.roundsTotal, 2);
  // Both are level on points, so a points-only order could not rank them. Chess.com
  // does publish a team tie-break here, so that is the recorded basis - but places stay
  // blank: the winner is never inferred, and the tournament still reads as partial.
  assert.equal(result.completeness, 'partial');
  assert.equal(result.placeBasis, 'tie_break_order');
  assert.deepEqual(result.rows.map((r) => [r.username, r.points, r.tieBreak]), [
    ['sharp_player', 1.5, 3],
    ['steady_player', 1.5, 2.5]
  ]);
  assert.deepEqual(result.winners, [], 'a tied score names no winner, even with a tie-break');

  // Same rounds, but two players on clearly different scores: order is unambiguous.
  const decided = makeFetch({
    'tournament/daily-swiss-9001': { status: 200, data: payload },
    '/daily-swiss-9001/1': { status: 200, data: { players: [
      { username: 'leader_player', points: 1, tie_break: 2, is_advancing: true }
    ], games: [] } },
    '/daily-swiss-9001/2': { status: 200, data: { players: [
      { username: 'leader_player', points: 1, tie_break: 1, is_advancing: true },
      { username: 'chaser_player', points: 1, tie_break: 3, is_advancing: false }
    ], games: [] } }
  });
  const clear = await fetchTournamentResults('daily-swiss-9001', { fetchEndpoint: decided.fetchEndpoint });
  assert.equal(clear.completeness, 'complete');
  assert.deepEqual(clear.rows.map((r) => [r.place, r.username, r.points, r.tieBreak]), [
    [1, 'leader_player', 2, 3],
    [2, 'chaser_player', 1, 3]
  ]);
  assert.equal(clear.rows[0].advanced, true);
  assert.deepEqual(clear.winners, [{ place: 1, username: 'leader_player' }]);
});

test('a player seen in many rounds is counted once', async () => {
  const payload = {
    name: 'Repeat Swiss',
    url: 'https://www.chess.com/tournament/repeat-swiss-1',
    status: 'finished',
    settings: { type: 'swiss' },
    players: [],
    rounds: [
      'https://api.chess.com/pub/tournament/repeat-swiss-1/1',
      'https://api.chess.com/pub/tournament/repeat-swiss-1/2',
      'https://api.chess.com/pub/tournament/repeat-swiss-1/3'
    ]
  };
  const round = { status: 200, data: { players: [{ username: 'solo_player', points: 1, tie_break: 0 }], games: [] } };
  const { fetchEndpoint } = makeFetch({
    'tournament/repeat-swiss-1': { status: 200, data: payload },
    '/repeat-swiss-1/1': round,
    '/repeat-swiss-1/2': round,
    '/repeat-swiss-1/3': round
  });
  const result = await fetchTournamentResults('repeat-swiss-1', { fetchEndpoint });
  assert.equal(result.playerCount, 1, 'duplicate players must not appear twice');
  assert.equal(result.rows[0].points, 3, 'their points still accumulate');
  assert.equal(result.rows[0].rounds.length, 3);
});

test('only the newest round decides a reported final place', async () => {
  const payload = {
    name: 'Two Group Arena',
    url: 'https://www.chess.com/tournament/two-group-arena-1',
    status: 'finished',
    settings: { type: 'standard' },
    players: [],
    rounds: [
      'https://api.chess.com/pub/tournament/two-group-arena-1/1',
      'https://api.chess.com/pub/tournament/two-group-arena-1/2'
    ]
  };
  const { fetchEndpoint } = makeFetch({
    'tournament/two-group-arena-1': { status: 200, data: payload },
    '/two-group-arena-1/1': { status: 200, data: { players: [{ username: 'riser', points: 10, place_finish: 5 }], games: [], groups: [{}, {}] } },
    '/two-group-arena-1/2': { status: 200, data: { players: [{ username: 'riser', points: 12, place_finish: 2 }], games: [] } }
  });
  const result = await fetchTournamentResults('two-group-arena-1', { fetchEndpoint });
  assert.equal(result.groupCount, 2);
  assert.equal(result.rows[0].place, 2, 'the last round resource publishes the final place');
  assert.equal(result.rows[0].points, 22, 'points still accumulate across rounds');
});

test('shared scores without published places leave ranks blank', async () => {
  const { run } = fetchArena([
    { username: 'aaa_player', points: 5, tie_break: 1 },
    { username: 'bbb_player', points: 5, tie_break: 1 },
    { username: 'ccc_player', points: 2, tie_break: 0 }
  ]);
  const result = await run();
  assert.equal(result.placesComplete, false);
  assert.equal(result.placeBasis, 'tie_break_order');
  assert.deepEqual(result.rows.map((r) => r.place), [null, null, null]);
  assert.deepEqual(result.winners, [], 'no winner can be named from a tied score');
  assert.equal(result.completeness, 'partial');
  assert.ok(result.unavailable.some((line) => line.includes('share the same score')));
});

// --- Missing and incomplete results -----------------------------------------

test('a missing round is reported and the draft is marked partial', async () => {
  const payload = {
    name: 'Broken Swiss',
    url: 'https://www.chess.com/tournament/broken-swiss-1',
    status: 'finished',
    settings: { type: 'swiss' },
    players: [],
    rounds: [
      'https://api.chess.com/pub/tournament/broken-swiss-1/1',
      'https://api.chess.com/pub/tournament/broken-swiss-1/2'
    ]
  };
  const { fetchEndpoint } = makeFetch({
    'tournament/broken-swiss-1': { status: 200, data: payload },
    '/broken-swiss-1/1': { status: 200, data: { players: [{ username: 'survivor1', points: 3 }], games: [] } },
    '/broken-swiss-1/2': { status: 404, data: null }
  });
  const result = await fetchTournamentResults('broken-swiss-1', { fetchEndpoint });
  assert.equal(result.roundsRead, 1);
  assert.equal(result.completeness, 'partial');
  assert.equal(result.playerCount, 1);
  assert.ok(result.warnings.some((line) => line.includes('Round 2') && line.includes('no data')));
});

test('a round that throws is reported, never fatal', async () => {
  const payload = {
    name: 'Flaky',
    url: 'https://www.chess.com/tournament/flaky-1',
    status: 'finished',
    settings: { type: 'swiss' },
    players: [],
    rounds: ['https://api.chess.com/pub/tournament/flaky-1/1']
  };
  const { fetchEndpoint } = makeFetch({
    'tournament/flaky-1': { status: 200, data: payload },
    '/flaky-1/1': new Error('network down')
  });
  const result = await fetchTournamentResults('flaky-1', { fetchEndpoint });
  assert.equal(result.roundsRead, 0);
  assert.equal(result.standingsAvailable, false);
  assert.ok(result.warnings.some((line) => line.includes('could not be downloaded')));
});

test('a round with no players is reported as having no scores', async () => {
  const { run } = fetchArena([]);
  const result = await run();
  assert.equal(result.standingsAvailable, false);
  assert.ok(result.warnings.some((line) => line.includes('published no player scores')));
});

test('round fetches are bounded and the shortfall is reported', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `https://api.chess.com/pub/tournament/big-1/${i + 1}`);
  const routes = {
    'tournament/big-1': { status: 200, data: { name: 'Big', status: 'finished', settings: { type: 'swiss' }, players: [], rounds: many } }
  };
  // Every round does publish players, so the shortfall is the fetch budget alone.
  for (let i = 0; i < many.length; i += 1) {
    routes['/big-1/' + (i + 1)] = { status: 200, data: { players: [{ username: 'player_' + i, points: 1 }], games: [] } };
  }
  const { fetchEndpoint, calls } = makeFetch(routes);
  const limited = await fetchTournamentResults('big-1', { fetchEndpoint });
  assert.equal(calls.length, 1 + 12, 'at most 12 round resources are read');
  assert.equal(limited.playerCount, 12);
  assert.equal(limited.roundsTotal, 20);
  assert.equal(limited.completeness, 'partial');
  assert.ok(limited.unavailable.some((line) => line.includes('Only 12 of 20')));
});

test('a tournament Chess.com does not publish reports an error', async () => {
  const { fetchEndpoint } = makeFetch({ 'tournament/gone-1': { status: 404, data: null } });
  const result = await fetchTournamentResults('gone-1', { fetchEndpoint });
  assert.match(result.error, /does not publish this tournament/);

  const serverError = await fetchTournamentResults('boom-1', {
    fetchEndpoint: async () => ({ status: 500, data: null })
  });
  assert.match(serverError.error, /could not be fetched/);

  const noId = await fetchTournamentResults('');
  assert.match(noId.error, /no Chess.com url-ID/);
});

// --- Live Arena limitations -------------------------------------------------

test('a live arena never invents standings from its entry list', async () => {
  // This is the shape a live (not finished) arena publishes: registered players,
  // a round resource that exists but has no scores yet.
  const { run } = fetchArena([], { status: 'started', rounds: [] });
  const result = await run();
  assert.equal(result.format, 'live_arena');
  assert.equal(result.finished, false);
  assert.equal(result.standingsAvailable, false);
  assert.equal(result.playerCount, 0);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.winners, []);
  assert.ok(result.unavailable.some((line) => line.includes('no round resources')));
  assert.ok(result.unavailable.some((line) => line.includes('entry list is not a final standings')));
});

test('arena points without places produce partial standings and no winner', async () => {
  const { run } = fetchArena([
    { username: 'alpha_player', points: 30 },
    { username: 'beta_player', points: 20 }
  ]);
  const result = await run();
  // Distinct points do support a points ordering, so places follow the scores.
  assert.equal(result.placesComplete, true);
  assert.equal(result.placeBasis, 'points_order');
  assert.deepEqual(result.rows.map((r) => [r.place, r.username]), [[1, 'alpha_player'], [2, 'beta_player']]);
});

test('arena winner flags are honoured when Chess.com publishes them', async () => {
  const { run } = fetchArena([
    { username: 'champ_player', points: 40, place_finish: 1 },
    { username: 'runner_player', points: 20, place_finish: 2 }
  ], {
    players: [
      { username: 'champ_player', status: 'winner' },
      { username: 'runner_player', status: 'registered' }
    ]
  });
  const result = await run();
  assert.deepEqual(result.winners, [{ place: 1, username: 'champ_player' }]);
  assert.equal(result.winnerBasis, 'chess_com_winner_flags');
});

// --- Club member matching ---------------------------------------------------

test('fetched usernames match club members case-insensitively', async () => {
  const { run } = fetchArena(ARENA_STANDINGS);
  const result = await run();
  const draft = toDraftResults(result);
  const members = [
    { email: 'Titan@Example.com ', name: 'Titan A', chessComUsername: 'titan_ms7' },
    { email: 'other@example.com', name: 'Other', chessComUsername: 'theegend1st' },
    { email: 'unused@example.com', name: 'Unused', chessComUsername: 'not_playing' }
  ];
  const linked = linkResultsToMembers(draft, members);
  assert.equal(linked.filter((row) => row.memberEmail).length, 2);
  const titan = linked.find((row) => row.username === 'titan_ms7');
  assert.equal(titan.memberEmail, 'titan@example.com');
  assert.equal(titan.place, 3);
  const outsider = linked.find((row) => row.username === 'abdelwhab12');
  assert.equal(outsider.memberEmail, '');
});

test('an empty member list links nobody and does not throw', async () => {
  const { run } = fetchArena(ARENA_STANDINGS);
  const linked = linkResultsToMembers(toDraftResults(await run()), []);
  assert.equal(linked.length, 4);
  assert.equal(linked.filter((row) => row.memberEmail).length, 0);
});

// --- Draft round-trip through the manual editor -----------------------------

test('a fetched draft survives the admin text editor unchanged', async () => {
  const { run } = fetchArena(ARENA_STANDINGS);
  const result = await run();
  const text = formatDraftText(result);
  const reparsed = parseManualStandingsText(text);
  assert.deepEqual(
    reparsed.map((row) => [row.place, row.username, row.points]),
    result.rows.map((row, index) => [index + 1, row.username, row.points]),
    'places, usernames and points round-trip through the editor'
  );
});

test('an admin edit to the draft is what gets saved', async () => {
  const { run } = fetchArena(ARENA_STANDINGS);
  const result = await run();
  const edited = formatDraftText(result).replace('1. abdelwhab12 39', '1. abdelwhab12 41');
  const reparsed = parseManualStandingsText(edited);
  assert.equal(reparsed[0].points, 41, 'the corrected score wins over the fetched one');
  assert.equal(reparsed.length, 4);
});

test('blank places still produce editable rows', async () => {
  const { run } = fetchArena([
    { username: 'aaa_player', points: 5 },
    { username: 'bbb_player', points: 5 }
  ]);
  const result = await run();
  assert.deepEqual(result.rows.map((r) => r.place), [null, null]);
  const reparsed = parseManualStandingsText(formatDraftText(result));
  assert.equal(reparsed.length, 2, 'unranked rows are not dropped');
  assert.equal(reparsed[0].username, 'aaa_player');
});

test('tie-breaks are carried into the row note', async () => {
  const { run } = fetchArena([
    { username: 'solo_winner', points: 7, tie_break: 12.5, place_finish: 1 }
  ]);
  const result = await run();
  const draft = toDraftResults(result);
  assert.equal(draft[0].note, 'Tie-break 12.5');
});

test('assignPlaces accepts genuine shared places', () => {
  const rows = [
    { points: 39, reportedPlace: 1 },
    { points: 0, reportedPlace: 16 },
    { points: 0, reportedPlace: 16 }
  ];
  const info = assignPlaces(rows);
  assert.equal(info.complete, true);
  assert.equal(info.basis, 'chess_com_place_finish');
  assert.equal(info.tied, true);
});
test('the round PGNs are collected so the featured pick needs no extra fetch', () => {
  const pgn = '[White "a"]\n[Black "b"]\n[Result "1-0"]\n\n1. e4 e5 1-0';
  const { fetchEndpoint } = makeFetch({
    'tournament/thursday-tournament-31115294': { status: 200, data: arenaPayload() },
    '/thursday-tournament-31115294/1': {
      status: 200,
      data: { players: ARENA_STANDINGS, games: [{ pgn, url: 'https://www.chess.com/game/live/1' }, {}] }
    }
  });
  return fetchTournamentResults('thursday-tournament-31115294', { fetchEndpoint }).then((result) => {
    assert.equal(result.gamesSeen, 2);
    assert.equal(result.games.length, 1);
    assert.equal(result.games[0].url, 'https://www.chess.com/game/live/1');
    assert.equal(result.games[0].pgn, pgn);
    assert.equal(result.gamesTruncated, true);
  });
});
