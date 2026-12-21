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
  MAX_ROSTER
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

test('the strength split fills A, then B, then C, at the chosen roster size', () => {
  const pool = [
    member('low', 1200), member('top', 2100), member('third', 1800), member('second', 1950),
    member('fifth', 1700), member('sixth', 1650), member('seventh', 1500), member('eighth', 1400),
    member('ninth', 1300)
  ];
  const assignment = sliceIntoTeams(pool, 4);
  assert.strictEqual(assignment.get('top'), 'A');
  assert.strictEqual(assignment.get('second'), 'A');
  assert.strictEqual(assignment.get('third'), 'A');
  assert.strictEqual(assignment.get('fifth'), 'A');
  assert.strictEqual(assignment.get('sixth'), 'B');
  assert.strictEqual(assignment.get('eighth'), 'B');
  assert.strictEqual(assignment.get('ninth'), 'B');
  // the ninth-ranked player is the last of B's four; the weakest player falls to C
  assert.strictEqual(assignment.get('low'), 'C');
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
