// Closing a season freezes its top three, so the arithmetic that decides them has to be
// right on the server and has to agree with the table the page shows. The page builds the
// same table in the browser (src/utils/chessHubStandings.js); these cases pin the rules the
// two sides share: points are the sum of every tournament's standings plus the club-game
// points earned inside the season, and the order is points, wins, tournaments, best place,
// then the handle.

const test = require('node:test');
const assert = require('node:assert');
const { buildSeasonStandings, seasonTopThree, playerKeyOf } = require('./chessHubSeasonStandings');

const tournament = (name, results) => ({ name, results });

const standings = buildSeasonStandings([
  tournament('Night one', [
    { place: 1, username: 'omar', memberName: 'Omar Hafez', memberProfileId: 'p1', points: 5 },
    { place: 2, username: 'ahmed', memberName: 'Ahmed Gamal', memberProfileId: 'p2', points: 3 },
    { place: 3, username: 'sara', memberName: 'Sara Adel', memberProfileId: 'p3', points: 1 }
  ]),
  tournament('Night two', [
    { place: 1, username: 'ahmed', memberName: 'Ahmed Gamal', memberProfileId: 'p2', points: 5 },
    { place: 2, username: 'omar', memberName: 'Omar Hafez', memberProfileId: 'p1', points: 2 }
  ])
], [{ memberProfileId: 'p3', memberName: 'Sara Adel', username: 'sara', games: 2, wins: 1, points: 1.5 }]);

test('points are the sum of every night plus the club games played in the season', () => {
  const omar = standings.find((row) => row.key === 'm:p1');
  const ahmed = standings.find((row) => row.key === 'm:p2');
  const sara = standings.find((row) => row.key === 'm:p3');
  assert.strictEqual(omar.points, 7);
  assert.strictEqual(ahmed.points, 8);
  assert.strictEqual(sara.points, 2.5, 'tournament point plus the club-game point');
  assert.strictEqual(omar.tournaments, 2);
  assert.strictEqual(omar.wins, 1);
});

test('the table is ordered by points, then wins, then nights played', () => {
  assert.deepStrictEqual(standings.map((row) => row.memberName), ['Ahmed Gamal', 'Omar Hafez', 'Sara Adel']);
  assert.deepStrictEqual(standings.map((row) => row.seasonPlace), [1, 2, 3]);
});

test('a handle with no member behind it is never merged into a member', () => {
  const table = buildSeasonStandings([
    tournament('Night one', [
      { place: 1, username: 'omar', memberName: 'Omar Hafez', memberProfileId: 'p1', points: 5 },
      { place: 2, username: 'omar', memberName: '', memberProfileId: null, points: 3 }
    ])
  ], []);
  assert.strictEqual(table.length, 2);
  assert.deepStrictEqual(table.map((row) => row.key).sort(), ['m:p1', 'u:omar']);
  assert.strictEqual(playerKeyOf({ username: 'Omar' }), 'u:omar');
});

test('a night with no published points still counts as a night played', () => {
  const table = buildSeasonStandings([
    tournament('Night one', [{ place: null, username: 'nour', points: null }])
  ], []);
  assert.strictEqual(table.length, 1);
  assert.strictEqual(table[0].tournaments, 1);
  assert.strictEqual(table[0].hasPoints, false);
});

test('the frozen top three carry the place, the face and the numbers', () => {
  const top = seasonTopThree(standings);
  assert.strictEqual(top.length, 3);
  assert.deepStrictEqual(top.map((row) => row.place), [1, 2, 3]);
  assert.deepStrictEqual(top.map((row) => row.memberProfileId), ['p2', 'p1', 'p3']);
  assert.deepStrictEqual(top.map((row) => row.points), [8, 7, 2.5]);
  assert.deepStrictEqual(top.map((row) => row.wins), [1, 1, 0]);
});

test('an empty season freezes nothing rather than inventing a winner', () => {
  assert.deepStrictEqual(seasonTopThree(buildSeasonStandings([], [])), []);
});
