// Tests for the Chess.com Published-Data API client, run with node like every
// other test file in this project: node server/chessComApi.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseTournamentUrlId,
  parsePlayArenaId,
  playArenaResolutionHelp,
  fetchChessComTournament,
  fetchChessComDailyTournamentResults,
  mapTournamentStatus,
  extractTournamentSummary,
  normalizeTimeClass
} = require('./chessComApi');

const jsonResponse = (body, headers = {}) => ({
  status: 200,
  ok: true,
  headers: { get: (k) => headers[String(k).toLowerCase()] || null },
  json: async () => body
});

test('parses chess.com tournament URLs of every documented shape into the pub url-ID', () => {
  assert.equal(parseTournamentUrlId('https://www.chess.com/tournament/live/arena/bullet-brawl-4509229'), 'bullet-brawl-4509229');
  assert.equal(parseTournamentUrlId('https://www.chess.com/tournament/live/weekly-blitz-2025'), 'weekly-blitz-2025');
  assert.equal(parseTournamentUrlId('https://www.chess.com/tournament/-33rd-chesscom-quick-knockouts-1401-1600'), '-33rd-chesscom-quick-knockouts-1401-1600');
  assert.equal(parseTournamentUrlId('https://www.chess.com/tournament/-33rd-chesscom-quick-knockouts-1401-1600'), '-33rd-chesscom-quick-knockouts-1401-1600');
  assert.equal(parseTournamentUrlId('  weekly-rapid-2026-01  '), 'weekly-rapid-2026-01');
  assert.equal(parseTournamentUrlId(''), '');
});

test('numeric Play Arena links are arena ids, while slug links keep working unchanged', () => {
  assert.equal(parsePlayArenaId('https://www.chess.com/play/arena/31276760'), '31276760');
  assert.equal(parsePlayArenaId('http://chess.com/play/arena/31276760?ref=club'), '31276760');
  assert.equal(parsePlayArenaId('https://www.chess.com/play/arena/31276760/'), '31276760');
  assert.equal(parsePlayArenaId('31276760'), '31276760');
  // A tournament page pasted with only the bare number dead-ends the same way.
  assert.equal(parsePlayArenaId('https://www.chess.com/tournament/live/arena/31276760'), '31276760');
  assert.equal(parsePlayArenaId('https://www.chess.com/tournament/live/arena/bullet-brawl-4509229'), '');
  assert.equal(parsePlayArenaId('https://www.chess.com/tournament/live/arena/nathgh-31276764'), '');
  assert.equal(parsePlayArenaId('weekly-rapid-2026-01'), '');
  assert.equal(parsePlayArenaId(''), '');
  // Normal tournament URLs register exactly as before: the slug is still the url-ID.
  assert.equal(parseTournamentUrlId('https://www.chess.com/tournament/live/arena/nathgh-31276764'), 'nathgh-31276764');
});

test('play arena help names the id, the link to open and the slug shape to paste', () => {
  const help = playArenaResolutionHelp('31276760');
  assert.match(help, /\b31276760\b/);
  assert.match(help, /https:\/\/www\.chess\.com\/play\/arena\/31276760/);
  assert.match(help, /tournament\/live\/arena\/<arena-name>-31276760/);
  assert.match(help, /name slug/i);
});

test('the tournament client caches with ETags and revalidates with 304', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, headers: options.headers });
    if (calls.length === 1) return jsonResponse({ name: 'Arena' }, { etag: '"v1"' });
    return { status: 304, headers: { get: () => null } };
  };
  const first = await fetchChessComTournament('bullet-brawl-4509229', null, fetchImpl);
  assert.equal(first.revalidated, false);
  assert.equal(first.data.name, 'Arena');
  assert.equal(first.etag, '"v1"');

  const second = await fetchChessComTournament('bullet-brawl-4509229', { etag: '"v1"', data: first.data }, fetchImpl);
  assert.equal(second.revalidated, true);
  assert.equal(second.data.name, 'Arena');
  assert.equal(calls[1].headers['If-None-Match'], '"v1"');
  assert.match(calls[0].url, /api\.chess\.com\/pub\/tournament\/bullet-brawl-4509229$/);
});

test('the tournament client reports missing data and network failures gracefully', async () => {
  const notFound = async () => ({ status: 404, headers: { get: () => null } });
  await assert.rejects(() => fetchChessComTournament('missing-tournament', null, notFound));
  const broken = async () => { throw new Error('offline'); };
  await assert.rejects(() => fetchChessComTournament('bullet-brawl-4509229', null, broken),
    /network error/i);
  const gone = async () => ({ status: 410, headers: { get: () => null } });
  const response = await fetchChessComTournament('old-tournament', null, gone);
  assert.equal(response.data, null);
});

test('maps source status onto the hub vocabulary and trusts the clock about staleness', () => {
  const hour = 60 * 60 * 1000;
  const now = new Date('2026-01-10T12:00:00Z');
  assert.equal(mapTournamentStatus('finished'), 'completed');
  assert.equal(mapTournamentStatus('started', new Date(now.getTime() - hour), new Date(now.getTime() + hour), now), 'live');
  assert.equal(mapTournamentStatus('started', new Date(now.getTime() + hour), new Date(now.getTime() + 3 * hour), now), 'upcoming');
  assert.equal(mapTournamentStatus('started', new Date(now.getTime() - 3 * hour), new Date(now.getTime() - hour), now), 'completed');
  assert.equal(mapTournamentStatus('pending'), 'upcoming');
  assert.equal(mapTournamentStatus('weird-new-value'), 'unknown');
});

test('arena summaries escape HTML in descriptions and expose winner flags as places', () => {
  const summary = extractTournamentSummary({
    name: 'Weekly Blitz',
    description: '<p>Club&nbsp;arena</p>',
    status: 'finished',
    start_time: 1762016400,
    finish_time: 1762023601,
    settings: { type: 'standard', time_class: 'lightning', time_control: '60', is_rated: true, winner_places: 3, registered_user_count: 151 },
    players: [
      { username: 'penguingm1', status: 'winner' },
      { username: 'hikaru', status: 'registered' },
      { username: 'oleksandr_bortnyk', status: 'winner' }
    ]
  });
  assert.equal(summary.description, 'Club arena');
  assert.equal(summary.timeClass, 'bullet');
  assert.equal(summary.timeControl, '60');
  assert.equal(summary.status, 'completed');
  assert.deepEqual(summary.autoResults.map((row) => [row.username, row.autoPlace]),
    [['penguingm1', 1], ['oleksandr_bortnyk', 3]]);
});

test('daily tournament standings aggregate points across round groups', async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/1')) return jsonResponse({ players: [{ username: 'a', points: 3, tie_break: 5, is_advancing: true }] });
    if (String(url).endsWith('/2')) {
      return jsonResponse({ players: [
        { username: 'b', points: 4, tie_break: 2, is_advancing: true },
        { username: 'a', points: 1.5, tie_break: 1, is_advancing: false }
      ] });
    }
    throw new Error('unexpected url');
  };
  const rows = await fetchChessComDailyTournamentResults('daily-club-open', [
    'https://api.chess.com/pub/tournament/daily-club-open/1',
    'https://api.chess.com/pub/tournament/daily-club-open/2'
  ], fetchImpl);
  assert.deepEqual(rows, [
    { place: 1, username: 'a', points: 4.5, advanced: true },
    { place: 2, username: 'b', points: 4, advanced: true }
  ]);
});

test('bullet time class normalizes the lightning label used by arenas', () => {
  assert.equal(normalizeTimeClass('lightning'), 'bullet');
  assert.equal(normalizeTimeClass('rapid'), 'rapid');
  assert.equal(normalizeTimeClass(''), '');
});
