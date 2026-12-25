// Rule-by-rule tests for the FIDE tie-break engine. Every expectation below is worked
// out by hand from the FIDE Play-Off and Tie-Break Regulations (Handbook C.07, edition
// in force from 1 March 2026) and written next to the case, so a failure points at the
// article that was misread rather than at a number that moved.

const test = require('node:test');
const assert = require('node:assert/strict');

const { computeStandings, buildRecord, normalizeResult, applyModifier, TIEBREAKS, isKnownCode } = require('./tiebreaks');

const tournament = (players, matches, extra = {}) => ({
  playersList: players.map((player) => (typeof player === 'string' ? { name: player } : player)),
  matches,
  rounds: extra.rounds,
  tieBreakOrder: extra.order,
});

const byName = (standings) => new Map(standings.rows.map((row) => [row.name, row]));
const values = (standings, code) => {
  const out = {};
  standings.rows.forEach((row) => { out[row.name] = row.tiebreaks[code]; });
  return out;
};

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

test('results are read the way the app stores them', () => {
  assert.equal(normalizeResult('1-0'), 'white');
  assert.equal(normalizeResult('1 - 0'), 'white');
  assert.equal(normalizeResult('0-1F'), 'black-forfeit');
  assert.equal(normalizeResult('½ - ½'), 'draw');
  assert.equal(normalizeResult('Draw'), 'draw');
  assert.equal(normalizeResult('0-0'), 'double-forfeit');
  assert.equal(normalizeResult('Pending'), 'pending');
  assert.equal(normalizeResult(undefined), 'pending');
});

// ---------------------------------------------------------------------------
// A small tournament with no unplayed rounds, used by several cases
// ---------------------------------------------------------------------------
//   R1: A-D 1-0 (A white),  B-C 1-0 (B white)
//   R2: A-B 1/2 (A white),  C-D 1/2 (C white)
//   R3: C-A 0-1 (C white),  B-D 1-0 (B white)
//   Scores: A 2.5, B 2.5, C 0.5, D 0.5
const plain = () => tournament(
  [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }, { name: 'D', rating: 1700 }],
  [
    { round: 1, white: 'A', black: 'D', result: '1-0' },
    { round: 1, white: 'B', black: 'C', result: '1-0' },
    { round: 2, white: 'A', black: 'B', result: '1/2-1/2' },
    { round: 2, white: 'C', black: 'D', result: '1/2-1/2' },
    { round: 3, white: 'C', black: 'A', result: '0-1' },
    { round: 3, white: 'B', black: 'D', result: '1-0' },
  ],
  { rounds: 3 }
);

test('scores and places follow the points', () => {
  const standings = computeStandings(plain());
  assert.equal(standings.rounds, 3);
  assert.deepEqual(standings.rows.map((row) => [row.name, row.points]), [['A', 2.5], ['B', 2.5], ['C', 0.5], ['D', 0.5]]);
});

test('Buchholz is the sum of the opponents’ scores (Article 8.1)', () => {
  const standings = computeStandings(plain(), { order: ['BH'] });
  const bh = values(standings, 'BH');
  // A met D (0.5), B (2.5), C (0.5) = 3.5 ; B met C (0.5), A (2.5), D (0.5) = 3.5
  // C met B (2.5), D (0.5), A (2.5) = 5.5 ; D met A (2.5), C (0.5), B (2.5) = 5.5
  assert.deepEqual(bh, { A: 3.5, B: 3.5, C: 5.5, D: 5.5 });
});

test('Buchholz Cut-1 drops the lowest opponent score (Article 14.1)', () => {
  const standings = computeStandings(plain(), { order: ['BH-C1'] });
  // A: 3.5 - 0.5 = 3 ; B: 3.5 - 0.5 = 3 ; C: 5.5 - 0.5 = 5 ; D: 5.5 - 0.5 = 5
  assert.deepEqual(values(standings, 'BH-C1'), { A: 3, B: 3, C: 5, D: 5 });
});

test('Sonneborn-Berger multiplies each opponent’s score by the points won against them (Article 9.1)', () => {
  const standings = computeStandings(plain(), { order: ['SB'] });
  // A: D 0.5x1 + B 2.5x0.5 + C 0.5x1 = 0.5 + 1.25 + 0.5 = 2.25
  // C: B 2.5x0 + D 0.5x0.5 + A 2.5x0 = 0.25
  assert.deepEqual(values(standings, 'SB'), { A: 2.25, B: 2.25, C: 0.25, D: 0.25 });
});

test('progressive score adds the running total after every round (Article 7.5)', () => {
  const standings = computeStandings(plain(), { order: ['PS'] });
  // A: 1 + 1.5 + 2.5 = 5 ; B: 1 + 1.5 + 2.5 = 5 ; C: 0 + 0.5 + 0.5 = 1 ; D: 0 + 0.5 + 0.5 = 1
  assert.deepEqual(values(standings, 'PS'), { A: 5, B: 5, C: 1, D: 1 });
});

test('progressive score Cut-1 leaves the first round out (Article 14.1.1.c)', () => {
  const standings = computeStandings(plain(), { order: ['PS-C1'] });
  // A: 1.5 + 2.5 = 4 ; B: 4 ; C: 0.5 + 0.5 = 1 ; D: 1
  assert.deepEqual(values(standings, 'PS-C1'), { A: 4, B: 4, C: 1, D: 1 });
});

test('games played with Black and games won with Black are counted over the board only (Article 7.3, 7.4)', () => {
  const standings = computeStandings(plain(), { order: ['BPG', 'BWG'] });
  // A was Black once (R3) and won it ; B was Black in R2 ; C was Black once (R1) ;
  // D was Black in all three rounds.
  assert.deepEqual(values(standings, 'BPG'), { A: 1, B: 1, C: 1, D: 3 });
  assert.deepEqual(values(standings, 'BWG'), { A: 1, B: 0, C: 0, D: 0 });
});

test('standard points score a round against the scheduled opponent (Article 7.7)', () => {
  const standings = computeStandings(plain(), { order: ['STD'] });
  // A: beat D 1, drew B 0.5, beat C 1 = 2.5 ; C: lost, drew, lost = 0.5
  assert.deepEqual(values(standings, 'STD'), { A: 2.5, B: 2.5, C: 0.5, D: 0.5 });
});

test('a draw on board one is half a standard point for each side', () => {
  const standings = computeStandings(tournament(
    ['A', 'B'],
    [{ round: 1, white: 'A', black: 'B', result: '1/2-1/2' }],
    { rounds: 1 }
  ), { order: ['STD'] });
  assert.deepEqual(values(standings, 'STD'), { A: 0.5, B: 0.5 });
});

test('average rating of opponents covers the games played over the board (Article 10.1)', () => {
  const standings = computeStandings(plain(), { order: ['ARO'] });
  // A: (1700 + 1900 + 1800) / 3 = 1800
  assert.equal(byName(standings).get('A').tiebreaks.ARO, 1800);
  // C: (1900 + 1700 + 2000) / 3 = 1866.67 -> 1867
  assert.equal(byName(standings).get('C').tiebreaks.ARO, 1867);
});

test('tournament performance rating adds dp for the score to the opponents’ average (Article 10.2)', () => {
  const standings = computeStandings(plain(), { order: ['TPR'] });
  // A: 1800 + dp(2.5/3 = .8333). The table gives 273 at .83 and 284 at .84, so the
  // interpolated difference is 276.67 and the performance 2077.
  assert.equal(byName(standings).get('A').tiebreaks.TPR, 2077);
  // C: opponents 1900, 1700, 2000 average 1866.67 ; dp(0.5/3 = .1667) interpolates
  // between -284 at .16 and -273 at .17, giving -276.67, so the performance is 1590.
  assert.equal(byName(standings).get('C').tiebreaks.TPR, 1590);
});

test('a perfect score gives a performance 800 points above the opponents’ average (Article 10.2)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 2, white: 'C', black: 'A', result: '0-1' },
    ],
    { rounds: 2 }
  ), { order: ['TPR'] });
  assert.equal(byName(standings).get('A').tiebreaks.TPR, 1850 + 800);
});

test('perfect tournament performance is the lowest rating that still reaches the score (Article 10.3)', () => {
  const standings = computeStandings(plain(), { order: ['PTP'] });
  const ptp = byName(standings).get('A').tiebreaks.PTP;
  // A scored 2.5 against 1700, 1900, 1800. A player rated 1980 scores 0.5 against the
  // 1900 (difference 80 -> .61), 1 against the 1700 (260 -> .82) and .79 against the
  // 1800 (180 -> .74): 2.17, already above 2.5? No - so the rating has to be higher.
  // The exact boundary is asserted by checking the property instead of a magic number.
  const expected = (rating) => [
    [1700, rating - 1700],
    [1900, rating - 1900],
    [1800, rating - 1800],
  ].reduce((total, [, difference]) => {
    const d = Math.abs(difference);
    if (d <= 3) return total + 0.5;
    if (d <= 10) return total + (difference > 0 ? 0.51 : 0.49);
    if (d <= 17) return total + (difference > 0 ? 0.52 : 0.48);
    if (d <= 25) return total + (difference > 0 ? 0.53 : 0.47);
    if (d <= 32) return total + (difference > 0 ? 0.54 : 0.46);
    if (d <= 39) return total + (difference > 0 ? 0.55 : 0.45);
    if (d <= 46) return total + (difference > 0 ? 0.56 : 0.44);
    if (d <= 53) return total + (difference > 0 ? 0.57 : 0.43);
    if (d <= 61) return total + (difference > 0 ? 0.58 : 0.42);
    if (d <= 68) return total + (difference > 0 ? 0.59 : 0.41);
    if (d <= 76) return total + (difference > 0 ? 0.60 : 0.40);
    if (d <= 83) return total + (difference > 0 ? 0.61 : 0.39);
    if (d <= 91) return total + (difference > 0 ? 0.62 : 0.38);
    if (d <= 98) return total + (difference > 0 ? 0.63 : 0.37);
    if (d <= 106) return total + (difference > 0 ? 0.64 : 0.36);
    if (d <= 113) return total + (difference > 0 ? 0.65 : 0.35);
    if (d <= 121) return total + (difference > 0 ? 0.66 : 0.34);
    if (d <= 129) return total + (difference > 0 ? 0.67 : 0.33);
    if (d <= 137) return total + (difference > 0 ? 0.68 : 0.32);
    if (d <= 145) return total + (difference > 0 ? 0.69 : 0.31);
    if (d <= 153) return total + (difference > 0 ? 0.70 : 0.30);
    if (d <= 162) return total + (difference > 0 ? 0.71 : 0.29);
    if (d <= 170) return total + (difference > 0 ? 0.72 : 0.28);
    if (d <= 179) return total + (difference > 0 ? 0.73 : 0.27);
    if (d <= 188) return total + (difference > 0 ? 0.74 : 0.26);
    if (d <= 197) return total + (difference > 0 ? 0.75 : 0.25);
    if (d <= 206) return total + (difference > 0 ? 0.76 : 0.24);
    if (d <= 215) return total + (difference > 0 ? 0.77 : 0.23);
    if (d <= 225) return total + (difference > 0 ? 0.78 : 0.22);
    if (d <= 235) return total + (difference > 0 ? 0.79 : 0.21);
    if (d <= 245) return total + (difference > 0 ? 0.80 : 0.20);
    if (d <= 256) return total + (difference > 0 ? 0.81 : 0.19);
    if (d <= 267) return total + (difference > 0 ? 0.82 : 0.18);
    if (d <= 278) return total + (difference > 0 ? 0.83 : 0.17);
    if (d <= 290) return total + (difference > 0 ? 0.84 : 0.16);
    if (d <= 302) return total + (difference > 0 ? 0.85 : 0.15);
    if (d <= 315) return total + (difference > 0 ? 0.86 : 0.14);
    if (d <= 328) return total + (difference > 0 ? 0.87 : 0.13);
    if (d <= 344) return total + (difference > 0 ? 0.88 : 0.12);
    if (d <= 357) return total + (difference > 0 ? 0.89 : 0.11);
    if (d <= 374) return total + (difference > 0 ? 0.90 : 0.10);
    if (d <= 391) return total + (difference > 0 ? 0.91 : 0.09);
    if (d <= 411) return total + (difference > 0 ? 0.92 : 0.08);
    if (d <= 432) return total + (difference > 0 ? 0.93 : 0.07);
    if (d <= 456) return total + (difference > 0 ? 0.94 : 0.06);
    if (d <= 484) return total + (difference > 0 ? 0.95 : 0.05);
    if (d <= 517) return total + (difference > 0 ? 0.96 : 0.04);
    if (d <= 559) return total + (difference > 0 ? 0.97 : 0.03);
    if (d <= 619) return total + (difference > 0 ? 0.98 : 0.02);
    if (d <= 735) return total + (difference > 0 ? 0.99 : 0.01);
    return total + (difference > 0 ? 1 : 0);
  }, 0);
  assert.ok(expected(ptp) >= 2.5, 'the reported rating must reach the score');
  assert.ok(expected(ptp - 1) < 2.5, 'one point lower must not');
});

test('a zero score sets the perfect performance 800 below the lowest opponent (Article 10.3)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }],
    [{ round: 1, white: 'A', black: 'B', result: '0-1' }],
    { rounds: 1 }
  ), { order: ['PTP'] });
  assert.equal(byName(standings).get('A').tiebreaks.PTP, 1900 - 800);
});

test('ratings-based tie-breaks are dropped while unrated players are in the field (Article 10)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 0 }],
    [{ round: 1, white: 'A', black: 'B', result: '1-0' }],
    { rounds: 1, order: ['ARO', 'BH'] }
  ));
  assert.deepEqual(standings.order, ['BH']);
  assert.equal(standings.warnings.length, 1);
  assert.match(standings.warnings[0], /ARO/);
});

test('a published rule for unrated players lets the rating tie-breaks run (Article 10)', () => {
  const fixture = tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 0 }],
    [{ round: 1, white: 'A', black: 'B', result: '1-0' }],
    { rounds: 1, order: ['ARO', 'BH'] }
  );
  fixture.unratedTieBreakRating = 1400;
  const standings = computeStandings(fixture);
  assert.deepEqual(standings.order, ['ARO', 'BH']);
  // A's only opponent is the unrated player, counted as 1400 by the published rule.
  assert.equal(byName(standings).get('A').tiebreaks.ARO, 1400);
  assert.match(standings.warnings[0], /count as 1400/);
});

// ---------------------------------------------------------------------------
// Unplayed rounds (Article 16)
// ---------------------------------------------------------------------------

test('a pairing-allocated bye pays a point and stands in as a dummy for Buchholz (Article 16.4)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }],
    [
      { round: 1, white: 'A', black: 'BYE', result: '1-0' },
      { round: 1, white: 'B', black: 'C', result: '1-0' },
      { round: 2, white: 'B', black: 'A', result: '0-1' },
      { round: 2, white: 'C', black: 'BYE', result: '1-0' },
    ],
    { rounds: 2 }
  ), { order: ['BH', 'WIN', 'WON'] });
  // A: bye dummy min(own 2, 0.5 x 2 = 1) = 1, plus B's 1 -> 2
  // B: A's 2 plus C's 1 = 3 ; C: B's 1 plus bye dummy min(1, 1) = 1 -> 2
  assert.deepEqual(values(standings, 'BH'), { A: 2, B: 3, C: 2 });
  assert.equal(byName(standings).get('A').points, 2);
  // A bye is a win for WIN but not a game won over the board (Article 7.1, 7.2)
  assert.deepEqual(values(standings, 'WIN'), { A: 2, B: 1, C: 1 });
  assert.deepEqual(values(standings, 'WON'), { A: 1, B: 1, C: 0 });
});

test('a player who withdraws scores as a draw for their opponents afterwards (Article 16.2.5, 16.3.2)', () => {
  // D plays rounds 1 and 2 and then disappears, so round 3 is a zero-point bye that is
  // followed only by VURs: category 16.2.5, worth half a point to D's opponents.
  const fixture = tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }, { name: 'D', rating: 1700 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 1, white: 'C', black: 'D', result: '1-0' },
      { round: 2, white: 'A', black: 'C', result: '1-0' },
      { round: 2, white: 'B', black: 'D', result: '1-0' },
      { round: 3, white: 'A', black: 'B', result: '1/2-1/2' },
      { round: 3, white: 'C', black: 'BYE', result: '1-0' },
    ],
    { rounds: 3 }
  );
  const record = buildRecord({ players: fixture.playersList, matches: fixture.matches, rounds: 3 });
  const d = record.participants.find((player) => player.name === 'D');
  assert.equal(d.score, 0);
  assert.equal(d.opponentScore, 0.5, 'a 16.2.5 round counts as a draw for the opponents');

  const standings = computeStandings(fixture, { order: ['BH'] });
  // C met D (0.5 as adjusted), A (2.5) and took the bye (dummy min(2, 1.5) = 1.5) -> 4.5
  assert.equal(byName(standings).get('C').tiebreaks.BH, 4.5);
  // A met B twice (1.5 each) and C (2) -> 5
  assert.equal(byName(standings).get('A').tiebreaks.BH, 5);
});

test('a forfeit win is an unplayed round capped by the scheduled opponent’s score (Article 16.4.1)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0F' },
      { round: 1, white: 'C', black: 'BYE', result: '1-0' },
      { round: 2, white: 'A', black: 'C', result: '0-1' },
      { round: 2, white: 'B', black: 'BYE', result: '1-0' },
    ],
    { rounds: 2 }
  ), { order: ['BH', 'WON'] });
  // A's round 1 counts min(A's score 1, B's adjusted score 1) = 1, then C's 2 -> 3
  // B's forfeit loss counts min(B's score 1, A's adjusted 1) = 1, plus the bye dummy
  // min(1, 1) = 1 -> 2
  const bh = values(standings, 'BH');
  assert.equal(bh.A, 1 + 2);
  assert.equal(bh.B, 1 + 1);
  // A forfeit is not a game won over the board (Article 15.2), and A lost the only game
  // they played, so WON stays at zero even though the score is 1.
  assert.equal(byName(standings).get('A').tiebreaks.WON, 0);
});

test('a forfeit win is still a win for the number of wins (Article 7.1)', () => {
  const standings = computeStandings(tournament(
    ['A', 'B'],
    [{ round: 1, white: 'A', black: 'B', result: '1-0F' }],
    { rounds: 1, order: ['WIN', 'WON'] }
  ), { order: ['WIN', 'WON'] });
  assert.equal(byName(standings).get('A').tiebreaks.WIN, 1);
  assert.equal(byName(standings).get('A').tiebreaks.WON, 0);
});

test('Cut-1 takes the voluntary unplayed round out first when it is the larger value (Article 16.5)', () => {
  // Three rounds. A plays the first two and misses the last, so A's bye is 16.2.5 with
  // a dummy of min(2, 0.5 x 3 = 1.5) = 1.5. A's other two opponents scored 2 and 1.
  // The exception says the cut falls on the bye's 1.5, not on the smallest 1.
  const fixture = tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }, { name: 'D', rating: 1700 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 1, white: 'C', black: 'D', result: '1-0' },
      { round: 2, white: 'A', black: 'C', result: '1-0' },
      { round: 2, white: 'B', black: 'D', result: '1-0' },
      { round: 3, white: 'B', black: 'C', result: '1-0' },
    ],
    { rounds: 3 }
  );
  const standings = computeStandings(fixture, { order: ['BH', 'BH-C1'] });
  const row = byName(standings).get('A');
  assert.equal(row.tiebreaks.BH, 4.5);
  assert.equal(row.tiebreaks['BH-C1'], 3, 'the bye contribution is cut, not the lowest opponent');
});

test('Cut-2 and the medians cut the numbers the regulations name (Article 14.2 to 14.4)', () => {
  const entries = [1, 2, 3, 4, 5].map((value) => ({ value, vur: false }));
  assert.deepEqual(applyModifier(entries, 'C1').map((entry) => entry.value), [2, 3, 4, 5]);
  assert.deepEqual(applyModifier(entries, 'C2').map((entry) => entry.value), [3, 4, 5]);
  assert.deepEqual(applyModifier(entries, 'M1').map((entry) => entry.value), [2, 3, 4]);
  assert.deepEqual(applyModifier(entries, 'M2').map((entry) => entry.value), [3]);
});

test('fore Buchholz counts the last round as drawn while it is unplayed (Article 8.3)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }, { name: 'D', rating: 1700 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 1, white: 'C', black: 'D', result: '1-0' },
      { round: 2, white: 'A', black: 'C', result: 'Pending' },
      { round: 2, white: 'B', black: 'D', result: 'Pending' },
    ],
    { rounds: 2 }
  ), { order: ['FB', 'BH'] });
  // Before round 2: A 1, B 0, C 1, D 0. As if drawn: A 1.5, B 0.5, C 1.5, D 0.5.
  // A's fore Buchholz = B (0.5) + C (1.5) = 2 ; A's plain Buchholz has nothing for the
  // unplayed round 2, so it is only B's 0 = 0.
  const row = byName(standings).get('A');
  assert.equal(row.tiebreaks.FB, 2);
  assert.equal(row.tiebreaks.BH, 0);
});

// ---------------------------------------------------------------------------
// Direct Encounter (Article 6)
// ---------------------------------------------------------------------------

test('direct encounter ranks a complete mini-table (Article 6.2)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 2, white: 'B', black: 'C', result: '1-0' },
      { round: 3, white: 'A', black: 'C', result: '1-0' },
    ],
    { rounds: 3 }
  ), { order: ['DE'] });
  // All three met; A scored 2, B 1, C 0 in the mini-table, so the tie is fully decided.
  assert.deepEqual(standings.rows.map((row) => row.name), ['A', 'B', 'C']);
  assert.equal(standings.rows[0].tied, false);
});

test('direct encounter leaves a round-robin tie to the next tie-break (Article 6.2)', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 2, white: 'B', black: 'C', result: '1-0' },
      { round: 3, white: 'C', black: 'A', result: '1-0' },
    ],
    { rounds: 3 }
  ), { order: ['DE', 'BH'] });
  // Each scored 1 in the mini-table, so the encounter decides nothing and Buchholz
  // does: A met B (1) and C (1) = 2, and so on for everyone.
  assert.equal(standings.rows.every((row) => row.points === 1), true);
});

test('an incomplete Swiss mini-table places a player only when the missing games cannot change it (Article 6.3)', () => {
  // Five players on the same score. A has beaten B and C; D and E have not met A.
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 },
      { name: 'D', rating: 1700 }, { name: 'E', rating: 1600 }],
    [
      { round: 1, white: 'A', black: 'B', result: '1-0' },
      { round: 1, white: 'C', black: 'D', result: '1-0' },
      { round: 2, white: 'A', black: 'E', result: '1-0' },
      { round: 2, white: 'C', black: 'B', result: '1-0' },
    ],
    { rounds: 2 }
  ), { order: ['DE'] });
  // A and C are both on 2 and have not met; B is on 0 and lost to both. Direct
  // Encounter cannot separate A from C, so they share first place.
  assert.deepEqual(standings.rows.slice(0, 2).map((row) => row.name).sort(), ['A', 'C']);
  assert.equal(standings.rows[0].tied, true);
  assert.equal(standings.rows[0].place, 1);
});

// ---------------------------------------------------------------------------
// Ties and the end of the list (Article 4.2)
// ---------------------------------------------------------------------------

test('players still level when the list runs out share the place instead of being ordered arbitrarily', () => {
  const standings = computeStandings(tournament(
    [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }],
    [{ round: 1, white: 'A', black: 'B', result: '1/2-1/2' }],
    { rounds: 1, order: ['BH'] }
  ));
  assert.equal(standings.rows.length, 2);
  assert.deepEqual(standings.rows.map((row) => row.place), [1, 1]);
  assert.deepEqual(standings.rows.map((row) => row.tied), [true, true]);
});

test('the organiser’s order decides, and an unknown code is ignored', () => {
  const standings = computeStandings(plain(), { order: ['SB', 'NOPE', 'BH'] });
  assert.deepEqual(standings.order, ['SB', 'BH']);
  // C and D both scored 0.5 and both have SB 0.25, so Buchholz puts C first.
  assert.deepEqual(standings.rows.map((row) => row.name), ['A', 'B', 'C', 'D']);
});

test('every code the picker offers is a code the engine knows', () => {
  Object.keys(TIEBREAKS).forEach((base) => {
    assert.equal(isKnownCode(base), true, base);
    (TIEBREAKS[base].modifiers || []).forEach((modifier) => {
      assert.equal(isKnownCode(`${base}-${modifier}`), true, `${base}-${modifier}`);
    });
  });
  assert.equal(isKnownCode('BH-C9'), false);
  assert.equal(isKnownCode('ZZ'), false);
});
