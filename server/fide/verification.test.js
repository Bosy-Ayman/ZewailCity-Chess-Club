// Verification against a tournament that was paired, scored and ranked by Swiss Manager,
// the program the club's arbiters actually use.
//
// The case is the LOCARNO Swiss Lake Open 2026 (5 rounds, 33 players, 5 rounds of Swiss
// with pairing-allocated byes, requested half-point byes and two unrated players). Every
// game was read from the published round-by-round results; the expected values are the
// final table published at
//   https://s1.chess-results.com/tnr1195570.aspx?SNode=S0&art=1&flag=30&lan=1&rd=5
// whose tie-break list was: TB1 Buchholz Cut-1, TB2 Buchholz, TB3 Average Rating of
// Opponents (with unrated players counted as 1400, as that tournament's regulations say).
//
// If a rule in the engine is misread, one of the 33 rows below stops matching.

const test = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./__fixtures__/locarno-2026.json');
const { computeStandings } = require('./tiebreaks');

const tournament = (players) => ({
  playersList: players,
  matches: fixture.matches,
  rounds: fixture.rounds,
});

test('the published tournament is the one the fixture holds', () => {
  assert.equal(fixture.rounds, 5);
  assert.equal(fixture.players.length, 33);
  assert.equal(fixture.published.length, 33);
});

test('every player’s score, Buchholz and Buchholz Cut-1 match Swiss Manager', () => {
  const standings = computeStandings(tournament(fixture.players), { order: ['BH-C1', 'BH'] });
  const mine = new Map(standings.rows.map((row) => [row.name, row]));
  const differences = [];
  fixture.published.forEach((published) => {
    const row = mine.get(published.name);
    if (!row) { differences.push(`${published.name}: missing`); return; }
    if (Math.abs(row.points - Number(published.points)) > 1e-9) {
      differences.push(`${published.name}: points ${row.points} vs ${published.points}`);
    }
    if (Math.abs(row.tiebreaks['BH-C1'] - Number(published.bhCut1)) > 1e-9) {
      differences.push(`${published.name}: BH-C1 ${row.tiebreaks['BH-C1']} vs ${published.bhCut1}`);
    }
    if (Math.abs(row.tiebreaks.BH - Number(published.bh)) > 1e-9) {
      differences.push(`${published.name}: BH ${row.tiebreaks.BH} vs ${published.bh}`);
    }
  });
  assert.deepEqual(differences, []);
});

test('with the regulations’ 1400 for unrated players, the whole order matches too', () => {
  // Article 10 drops ratings-based tie-breaks when unrated players are present unless the
  // tournament states how to treat them. This tournament did state it (1400), so the
  // engine is given the same value and must reproduce the published ranking exactly,
  // including the ARO values.
  const players = fixture.players.map((player) => ({
    ...player,
    rating: player.rating > 0 ? player.rating : 1400,
  }));
  const standings = computeStandings(tournament(players), { order: ['BH-C1', 'BH', 'ARO'] });
  const published = fixture.published.slice().sort((a, b) => a.rank - b.rank);

  const differences = [];
  published.forEach((expected, index) => {
    const row = standings.rows[index];
    if (!row) { differences.push(`place ${index + 1}: missing`); return; }
    if (row.name !== expected.name) {
      differences.push(`place ${index + 1}: ${row.name} vs ${expected.name}`);
    }
    if (expected.aro !== '' && Number(expected.aro) !== row.tiebreaks.ARO) {
      differences.push(`${expected.name}: ARO ${row.tiebreaks.ARO} vs ${expected.aro}`);
    }
  });
  assert.deepEqual(differences, []);
});

test('without that regulation the ratings tie-break is refused instead of guessed', () => {
  const standings = computeStandings(tournament(fixture.players), { order: ['BH-C1', 'ARO'] });
  assert.deepEqual(standings.order, ['BH-C1']);
  assert.equal(standings.warnings.length, 1);
});
