// The rules that decide a CCL team's division, checked as plain functions: the 30-day peak from
// the archived games, the strength split, the mean of the top four, and the warnings the page
// shows. No database and no Chess.com call is involved.

const test = require('node:test');
const assert = require('node:assert');

const {
  peakInWindow,
  sliceIntoTeams,
  topFourOf,
  teamAverage,
  buildTeamWarnings,
  eligibilityProblems,
  MIN_ROSTER,
  MAX_ROSTER,
  findDoubleMemberships
} = require('./cclTeams');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-01-10T12:00:00Z');
const at = (daysAgo) => Math.floor((NOW.getTime() - daysAgo * DAY) / 1000);

const blitzGame = (handle, rating, daysAgo, extra = {}) => ({
  time_class: 'blitz',
  rules: 'chess',
  end_time: at(daysAgo),
  white: { username: handle, rating },
  black: { username: 'opponent', rating: 1200 },
  ...extra
});

test('the 30-day peak is the highest post-game rating inside the window', () => {
  const games = [
    blitzGame('AhmedGamal', 1840, 25),
    blitzGame('AhmedGamal', 1912, 12),
    blitzGame('AhmedGamal', 1885, 2)
  ];
  const { peak, counted } = peakInWindow(games, 'ahmedgamal', NOW.getTime() - 30 * DAY, NOW.getTime());
  assert.strictEqual(counted, 3);
  assert.strictEqual(peak.value, 1912);
  assert.strictEqual(peak.date.getTime(), at(12) * 1000);
});

test('a game older than 30 days never counts toward the peak', () => {
  const games = [
    blitzGame('AhmedGamal', 2100, 45),
    blitzGame('AhmedGamal', 1750, 5)
  ];
  const { peak, counted } = peakInWindow(games, 'AhmedGamal', NOW.getTime() - 30 * DAY, NOW.getTime());
  assert.strictEqual(counted, 1);
  assert.strictEqual(peak.value, 1750);
});

test('rapid and daily games are ignored, and so is the opponent rating', () => {
  const games = [
    { time_class: 'rapid', rules: 'chess', end_time: at(3), white: { username: 'AhmedGamal', rating: 2200 }, black: { username: 'x', rating: 1100 } },
    { time_class: 'daily', rules: 'chess', end_time: at(3), white: { username: 'x', rating: 2300 }, black: { username: 'AhmedGamal', rating: 2250 } },
    { time_class: 'blitz', rules: 'chess', end_time: at(3), white: { username: 'AhmedGamal', rating: 1600 }, black: { username: 'x', rating: 2400 } }
  ];
  const { peak } = peakInWindow(games, 'AhmedGamal', NOW.getTime() - 30 * DAY, NOW.getTime());
  assert.strictEqual(peak.value, 1600);
});

test('a player with no blitz game in the window has no peak', () => {
  const { peak, counted } = peakInWindow([], 'AhmedGamal', NOW.getTime() - 30 * DAY, NOW.getTime());
  assert.strictEqual(peak, null);
  assert.strictEqual(counted, 0);
});

const member = (name, value, requestId = name) => ({
  requestId,
  name,
  chessComUsername: name.toLowerCase(),
  blitz: { value },
  eligibility: { blitzGames: true, accountAge: true }
});

const sizesOf = (assignment, pool) => {
  const counts = { A: 0, B: 0, C: 0, D: 0, '': 0 };
  pool.forEach((player) => {
    const label = assignment.get(player.requestId);
    counts[label === undefined ? '' : label] += 1;
  });
  return counts;
};

test('fifteen players at four per team come out 4/4/4/3, nobody left over', () => {
  const pool = Array.from({ length: 15 }, (_, index) => member(`p${index}`, 2200 - index * 20));
  const assignment = sliceIntoTeams(pool, 4);
  assert.deepStrictEqual(sizesOf(assignment, pool), { A: 4, B: 4, C: 4, D: 3, '': 0 });
  assert.strictEqual(assignment.get('p0'), 'A');
  assert.strictEqual(assignment.get('p4'), 'B');
  assert.strictEqual(assignment.get('p8'), 'C');
  assert.strictEqual(assignment.get('p14'), 'D');
});

test('a short pool is spread evenly instead of leaving a team empty', () => {
  const pool = Array.from({ length: 10 }, (_, index) => member(`p${index}`, 2000 - index * 10));
  const assignment = sliceIntoTeams(pool, 4);
  assert.deepStrictEqual(sizesOf(assignment, pool), { A: 3, B: 3, C: 2, D: 2, '': 0 });
});

test('a full pool fills every team to the roster size', () => {
  const pool = Array.from({ length: 16 }, (_, index) => member(`p${index}`, 2000 - index * 10));
  const assignment = sliceIntoTeams(pool, 4);
  assert.deepStrictEqual(sizesOf(assignment, pool), { A: 4, B: 4, C: 4, D: 4, '': 0 });
});

test('players past the last team capacity stay unplaced', () => {
  const pool = Array.from({ length: 20 }, (_, index) => member(`p${index}`, 2000 - index * 10));
  const assignment = sliceIntoTeams(pool, 4);
  assert.deepStrictEqual(sizesOf(assignment, pool), { A: 4, B: 4, C: 4, D: 4, '': 4 });
});

test('an ineligible player is never placed on a team', () => {
  const pool = [
    member('strong', 2100),
    { ...member('ineligible', 2050), eligibility: { blitzGames: false, accountAge: true } },
    member('third', 1900),
    member('fourth', 1800)
  ];
  const assignment = sliceIntoTeams(pool, 4);
  assert.strictEqual(assignment.get('ineligible'), undefined);
  assert.strictEqual(assignment.get('strong'), 'A');
  assert.strictEqual(assignment.get('third'), 'B');
});

test('the split never puts a stronger player on a lower team', () => {
  const pool = Array.from({ length: 14 }, (_, index) => member(`p${index}`, 2200 - index * 25));
  const assignment = sliceIntoTeams(pool, 4);
  const order = ['A', 'B', 'C', 'D'];
  const best = new Map(order.map((label) => [label, -Infinity]));
  const worst = new Map(order.map((label) => [label, Infinity]));
  pool.forEach((player) => {
    const label = assignment.get(player.requestId);
    if (!label) return;
    best.set(label, Math.max(best.get(label), player.blitz.value));
    worst.set(label, Math.min(worst.get(label), player.blitz.value));
  });
  for (let i = 1; i < order.length; i += 1) {
    const higher = order[i - 1];
    const lower = order[i];
    if (best.get(lower) === -Infinity) continue;
    assert.ok(worst.get(higher) >= best.get(lower), `${higher} must not be weaker than ${lower}`);
  }
});

test('the team number is the mean of the top four, rounded', () => {
  const members = [member('a', 2001), member('b', 1900), member('c', 1800), member('d', 1700), member('e', 900)];
  assert.strictEqual(topFourOf(members).length, 4);
  assert.strictEqual(teamAverage(members), Math.round((2001 + 1900 + 1800 + 1700) / 4));
});

test('a team of three still gets an average of the players it has', () => {
  assert.strictEqual(teamAverage([member('a', 1500), member('b', 1400), member('c', 1300)]), 1400);
});

test('warnings cover a short roster, an oversized roster and an ineligible player', () => {
  const teams = [
    { label: 'A', members: [member('a', 2000), member('b', 1900), member('c', 1800)] },
    {
      label: 'B',
      members: [
        member('d', 1700), member('e', 1600), member('f', 1500), member('g', 1400),
        member('h', 1300), member('i', 1200), member('j', 1100), member('k', 1000), member('l', 900)
      ]
    }
  ];
  const warnings = buildTeamWarnings(teams);
  assert.ok(warnings.A.some((line) => line.includes(`at least ${MIN_ROSTER}`)));
  assert.ok(warnings.B.some((line) => line.includes(`at most ${MAX_ROSTER}`)));

  const ineligible = [{ label: 'A', members: [{ ...member('a', 2000), eligibility: { blitzGames: false, accountAge: true } }] }];
  assert.ok(buildTeamWarnings(ineligible).A.some((line) => line.includes('not yet eligible')));
});

test('a lower team carrying a player above a higher team top four is flagged', () => {
  const teams = [
    { label: 'A', members: [member('a1', 2000), member('a2', 1950), member('a3', 1900), member('a4', 1850)] },
    { label: 'B', members: [member('b1', 1800), member('b2', 1750), member('b3', 1700), member('b4', 1650)] }
  ];
  assert.strictEqual(buildTeamWarnings(teams).B.filter((line) => line.includes('rated above')).length, 0);

  teams[1].members[0] = member('b1', 1875);
  const flagged = buildTeamWarnings(teams).B;
  assert.strictEqual(flagged.filter((line) => line.includes('rated above')).length, 1);
  assert.ok(flagged.some((line) => line.includes('Team A')));
});

test('eligibility names exactly what is missing', () => {
  const problems = eligibilityProblems({
    eligibility: { blitzGames: false, accountAge: false },
    blitz: { totalBlitzGames: 4, accountAgeDays: 30 }
  });
  assert.strictEqual(problems.length, 2);
  assert.deepStrictEqual(eligibilityProblems({ eligibility: { blitzGames: true, accountAge: true } }), []);
});

test('a player cannot hold two teams in one season', () => {
  const clean = [
    { _id: '1', userId: 'u1', team: 'A' },
    { _id: '2', userId: 'u2', team: 'A' },
    { _id: '3', userId: 'u3', team: '' }
  ];
  assert.deepStrictEqual(findDoubleMemberships(clean), []);

  const duplicated = [...clean, { _id: '4', userId: 'u1', team: 'B' }];
  const clashes = findDoubleMemberships(duplicated);
  assert.strictEqual(clashes.length, 1);
  assert.strictEqual(clashes[0].first, 'A');
  assert.strictEqual(clashes[0].second, 'B');
});

test('the same chess.com account cannot hold two teams either', () => {
  const clashes = findDoubleMemberships([
    { _id: '1', chessComUsername: 'ahmedgamal', team: 'A' },
    { _id: '2', chessComUsername: 'ahmedgamal', team: 'C' }
  ]);
  assert.strictEqual(clashes.length, 1);
});

// A season that predates teams becomes a season with exactly one team, built from the fields it
// already holds. Nothing is lost, nothing is invented, and running it twice changes nothing.
test('a legacy season migrates to one team with its own squad and matches', () => {
  const { teamsFromLegacyFields } = require('./cclSeasons');
  const record = {
    name: 'Fall 2026',
    teamName: 'ZCST',
    captain: 'OSAMA MOHAMED',
    archiveUrl: 'https://example.test/zcst',
    roster: [{ name: 'RAPHAEL SAMY', rating: 1742 }, { name: 'OMAR HAFEZ', rating: 1674 }],
    matches: [{ stage: 'Final', round: 'Final', date: 'Sun 22 Nov, 9:00 PM', opponent: 'TAMUG', score: '9-7', result: 'Won' }],
    result: { division: 16, placement: 'Champions', won: true, summary: 'Beat TAMUG 9-7 in the final on 22 November.' }
  };
  const teams = teamsFromLegacyFields(record);
  assert.equal(teams.length, 1);
  assert.equal(teams[0].key, 'ZCST');
  assert.equal(teams[0].name, 'ZCST');
  assert.equal(teams[0].boardLabel, '');
  assert.equal(teams[0].placement, 'Champions');
  assert.equal(teams[0].division, 16);
  assert.equal(teams[0].captain, 'OSAMA MOHAMED');
  assert.equal(teams[0].squad.length, 2);
  assert.equal(teams[0].squad[0].rating, 1742);
  assert.equal(teams[0].squad[0].memberId, '');
  assert.equal(teams[0].matches.length, 1);
  assert.equal(teams[0].matches[0].opponent, 'TAMUG');
  assert.equal(teams[0].result.placement, 'Champions');
  assert.equal(teams[0].result.won, true);
  // The season's own fields are read, never consumed.
  assert.equal(record.roster.length, 2);
  assert.equal(record.teamName, 'ZCST');
});

test('a season with nothing recorded gets no invented team', () => {
  const { teamsFromLegacyFields } = require('./cclSeasons');
  assert.deepEqual(teamsFromLegacyFields({ name: 'Spring 2027', roster: [], matches: [], teamName: '', captain: '' }), []);
});

// The cap list: the Open division first, then each division's ceiling, strongest first. A team sits
// in the weakest division whose ceiling still admits its average, and above every ceiling it is the
// Open division. The number of rows is the season's own, so nothing counts on a particular length.
test('the division estimate reads a season cap list', () => {
  const { estimateDivisionFromCaps, CCL_DIVISION_REFERENCE } = require('./cclDivisions');
  const caps = [
    { label: 'Open', cap: null },
    { label: '', cap: 2900 },
    { label: '', cap: 2650 },
    { label: '', cap: 2100 },
    { label: '', cap: 650 }
  ];
  assert.equal(estimateDivisionFromCaps(2100, caps).division, 4);
  assert.equal(estimateDivisionFromCaps(2099, caps).division, 4);
  assert.equal(estimateDivisionFromCaps(2200, caps).division, 3);
  assert.equal(estimateDivisionFromCaps(3200, caps).division, 1);
  assert.equal(estimateDivisionFromCaps(400, caps).division, 5);
  // No list on the season, no estimate from it: the caller falls back to the older table.
  assert.equal(estimateDivisionFromCaps(2000, []), null);
  assert.equal(estimateDivisionFromCaps(2000, null), null);
  // A shorter season is not a broken one: five rows are read like twenty-seven.
  assert.equal(estimateDivisionFromCaps(2000, caps.slice(0, 3)).division, 3);
});

// The estimate reads the table on the season when it has one, and falls back to the code table
// when it does not - so a later season is measured against the season before it.
test('the division estimate uses the season table when there is one', () => {
  const { estimateDivision, CCL_DIVISION_REFERENCE } = require('./cclDivisions');
  const fallback = estimateDivision(1681);
  assert.equal(fallback.division, 16);
  assert.equal(fallback.referenceSeason, 'Fall 2026');

  const own = { season: 'Spring 2027', stage: 'playoffs', teams: [
    { division: 1, rating: 3000, team: 'Strong University' },
    { division: 2, rating: 1700, team: 'Another University' }
  ] };
  const estimate = estimateDivision(1681, own);
  assert.equal(estimate.division, 2);
  assert.equal(estimate.referenceSeason, 'Spring 2027');
  assert.equal(estimate.referenceTeam, 'Another University');
  // An empty table on the record is not a table: the code one is used instead.
  assert.equal(estimateDivision(1681, { season: 'Spring 2027', teams: [] }).division, CCL_DIVISION_REFERENCE.teams.length ? fallback.division : null);
});
