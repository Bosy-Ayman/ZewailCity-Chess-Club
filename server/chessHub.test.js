// Chess Hub domain tests: overrides, standings parsing, member linking, PGN
// candidate extraction from archives and the achievement derivation.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePublicTournamentData,
  computeHubStatus,
  parseManualStandingsText,
  linkResultsToMembers,
  buildPublicStandings,
  extractTournamentGamesFromArchive,
  deriveMemberAchievements
} = require('./chessHub');

test('admin overrides take precedence over the synced chess.com values', () => {
  const doc = {
    syncedName: 'Bullet Brawl arena',
    syncedTimeClass: 'bullet',
    syncedStartsAt: '2026-01-01T00:00:00Z',
    syncedFinishesAt: '2026-01-01T01:00:00.000Z',
    nameOverride: 'Weekly Club Arena #7',
    sourceUrl: 'https://api.chess.com/pub/tournament/bullet-brawl-4509229'
  };
  const data = resolvePublicTournamentData(doc);
  assert.equal(data.name, 'Weekly Club Arena #7');
  assert.equal(data.timeClass, 'bullet');
  assert.equal(new Date(data.startsAt).toISOString(), '2026-01-01T00:00:00.000Z');
});

test('hub status re-evaluates against the clock so a stale sync degrades correctly', () => {
  const now = new Date('2026-02-01T12:00:00Z');
  assert.equal(computeHubStatus({ syncedStatus: 'live' }, now), 'live');
  assert.equal(computeHubStatus({ syncedStatus: 'live', syncedFinishesAt: '2026-01-31T00:00:00Z' }, now), 'completed');
  assert.equal(computeHubStatus({ statusOverride: 'upcoming' }, now), 'upcoming');
});

test('manual standings parsing accepts the formats admins actually type', () => {
  const rows = parseManualStandingsText(
    '1. Hikaru 12.5\n2 - Maghreb_Chess 11 · note\n penguingm1 10.5'
  );
  assert.deepEqual(rows, [
    { place: 1, username: 'Hikaru', points: 12.5, note: '' },
    { place: 2, username: 'Maghreb_Chess', points: 11, note: 'note' },
    { place: 3, username: 'penguingm1', points: 10.5, note: '' }
  ]);
  assert.deepEqual(parseManualStandingsText('nonsense line without scores \n=== '), []);
});

test('results link to member accounts through their stored chess.com username', () => {
  const members = [
    { chessComUsername: 'hikaru', email: 'a@club.com', name: 'Ahmed 20230123' },
    { chessComUsername: 'PENGUINgm1', email: 'b@club.com', name: 'Mona' }
  ];
  const rows = linkResultsToMembers([
    { place: 1, username: 'hikaru', points: 12 },
    { place: 2, username: 'guest_player', points: 9 }
  ], members);
  assert.equal(rows[0].memberEmail, 'a@club.com');
  assert.equal(rows[0].memberName, 'Ahmed');
  assert.equal(rows[1].memberEmail, '');
});

test('manual rows win their place and auto rows fill the rest in sorted order', () => {
  const doc = {
    autoResults: [
      { place: 1, username: 'auto1', points: 10, memberEmail: 'x@club.com' },
      { place: 2, username: 'auto2', points: 8 },
      { place: 3, username: 'auto3', points: 7 }
    ],
    manualResults: [{ place: 2, username: 'corrected', points: 9 }]
  };
  assert.deepEqual(buildPublicStandings(doc).map((r) => [r.place, r.username]), [
    [1, 'auto1'], [2, 'corrected'], [3, 'auto3']
  ]);
  const autoOnly = buildPublicStandings({ autoResults: doc.autoResults, manualResults: [] });
  assert.equal(autoOnly.length, 3);
});

test('featured game candidates are extracted from member game archives by tournament header', () => {
  const archive = { games: [
    {
      url: 'https://www.chess.com/game/live/124302530065',
      pgn: '[Event "Weekly Arena"]\n[White "Hikaru"]\n[Black "penguingm1"]\n[Result "1-0"]\n[WhiteElo "2800"]\n[BlackElo "2700"]\n[Tournament "https://www.chess.com/tournament/live/arena/bullet-brawl-4509229"]\n[Link "https://www.chess.com/live#r=124302530065"]\n\n1. e4 e5 2. Nf3 1-0',
      end_time: 1762020000
    },
    {
      url: 'https://www.chess.com/game/live/124302530066',
      pgn: '[White "Stranger"]\n[Black "Rival"]\n[Result "0-1"]\n[Tournament "https://www.chess.com/tournament/live/arena/some-other-arena-1"]\n\n1. d4 0-1'
    }
  ] };
  const games = extractTournamentGamesFromArchive(archive, 'bullet-brawl-4509229');
  assert.equal(games.length, 1);
  assert.equal(games[0].white, 'Hikaru');
  assert.equal(games[0].result, '1-0');
  assert.equal(games[0].whiteElo, 2800);
  assert.equal(games[0].url, 'https://www.chess.com/game/live/124302530065');
});

test('member achievements derive from published tournaments only, top three only', () => {
  const tournaments = [
    {
      slug: 'weekly-arena-7',
      syncedName: 'Weekly Club Arena #7',
      syncedTimeClass: 'blitz',
      finishesAt: '2026-01-01T01:00:00Z',
      published: true,
      manualResults: [
        { place: 1, username: 'hikaru', points: 12, memberEmail: 'a@club.com' },
        { place: 2, username: 'dave', points: 10, memberEmail: 'b@club.com' },
        { place: 4, username: 'frank', points: 7, memberEmail: 'd@club.com' }
      ]
    },
    {
      slug: 'hidden-not-published',
      syncedName: 'Secret Arena',
      published: false,
      manualResults: [{ place: 1, username: 'hikaru', points: 9, memberEmail: 'a@club.com' }]
    },
    {
      slug: 'unfinished-no-results',
      syncedName: 'Running arena',
      published: true,
      manualResults: []
    }
  ];
  const achievements = deriveMemberAchievements(tournaments, 'A@club.com');
  assert.equal(achievements.length, 1);
  assert.equal(achievements[0].tournamentSlug, 'weekly-arena-7');
  assert.equal(achievements[0].place, 1);
  assert.equal(achievements[0].points, 12);
  assert.equal(achievements[0].timeClass, 'blitz');
  assert.deepEqual(deriveMemberAchievements(tournaments, 'unknown@club.com'), []);
});

// Best-game suggestion scoring: a display heuristic, never used for standings.
const { scoreGameCandidate } = require('./chessHub');

test('scoreGameCandidate prefers decisive, longer games and upsets over short draws', () => {
  const shortDraw = scoreGameCandidate({
    pgn: '[White "a"]\n[Black "b"]\n[Result "1/2-1/2"]\n\n1. e4 e5 2. Nf3 1/2-1/2',
    result: '1/2-1/2'
  });
  const decisiveMate = scoreGameCandidate({
    pgn: '[White "a"]\n[Black "b"]\n[WhiteElo "1500"]\n[BlackElo "1700"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 ' + '3. Bb5 a6 '.repeat(40) + '43. Qh5 # 1-0',
    result: '1-0', whiteElo: 1500, blackElo: 1700
  });
  assert.ok(shortDraw.score > 0, 'a draw still gets a baseline score');
  assert.ok(decisiveMate.score > shortDraw.score, 'decisive mate with upset outscores a quick draw');
  assert.ok(decisiveMate.reasons.includes('decisive result'));
  assert.ok(decisiveMate.reasons.includes('upset (200 rating gap)'));
});

test('scoreGameCandidate ignores empty or unscoreable games', () => {
  assert.deepEqual(scoreGameCandidate(null), { score: 0, reasons: [] });
  assert.deepEqual(scoreGameCandidate({ pgn: '' }), { score: 0, reasons: [] });
  const unratedWin = scoreGameCandidate({
    pgn: '[White "a"]\n[Black "b"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0',
    result: '1-0'
  });
  assert.ok(unratedWin.score > 0);
});
