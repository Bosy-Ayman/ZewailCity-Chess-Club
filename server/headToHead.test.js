// Head-to-head and player statistics. What has to stay true: only finished single games count, a
// draw is a draw, colour comes from the stored sides and is never guessed, an unfinished or
// series result never becomes a game, and a member with no games has nothing to show.
const test = require('node:test');
const assert = require('node:assert');
const { buildHeadToHead, buildNameIndex, statsFor } = require('./routes/headToHead');

const tournament = (matches) => ({ title: 'King Quest V', startDate: '2026-12-01', matches });
const statsForMatches = (name, matches, users = []) => {
  const records = buildHeadToHead([tournament(matches)]);
  return statsFor(records, buildNameIndex(users), name);
};

test('wins, losses and draws are counted from each player\'s side', () => {
  const matches = [
    { white: 'Ahmed', black: 'Omar', result: '1-0' },
    { white: 'Ahmed', black: 'Omar', result: '0-1' },
    { white: 'Ahmed', black: 'Omar', result: '1/2-1/2' }
  ];
  const ahmed = statsForMatches('Ahmed', matches).totals;
  const omar = statsForMatches('Omar', matches).totals;
  assert.deepStrictEqual([ahmed.games, ahmed.wins, ahmed.draws, ahmed.losses], [3, 1, 1, 1]);
  assert.deepStrictEqual([omar.games, omar.wins, omar.draws, omar.losses], [3, 1, 1, 1]);
});

test('the win percentage counts wins over games played, one decimal', () => {
  const matches = [
    { white: 'Ahmed', black: 'A', result: '1-0' },
    { white: 'Ahmed', black: 'B', result: '0-1' },
    { white: 'Ahmed', black: 'C', result: '1-0' }
  ];
  const stats = statsForMatches('Ahmed', matches);
  assert.strictEqual(stats.totals.games, 3);
  assert.strictEqual(stats.winPercentage, 66.7);
});

test('colour comes from the stored sides, and a member who played both sides is split by it', () => {
  const matches = [
    { white: 'Ahmed', black: 'Omar', result: '1-0' }, // Ahmed white, won
    { white: 'Omar', black: 'Ahmed', result: '1-0' }, // Ahmed black, lost
    { white: 'Ahmed', black: 'Salma', result: '1/2-1/2' } // Ahmed white, drew
  ];
  const { totals } = statsForMatches('Ahmed', matches);
  assert.deepStrictEqual([totals.asWhite.games, totals.asWhite.wins, totals.asWhite.draws, totals.asWhite.losses], [2, 1, 1, 0]);
  assert.deepStrictEqual([totals.asBlack.games, totals.asBlack.wins, totals.asBlack.draws, totals.asBlack.losses], [1, 0, 0, 1]);
  assert.strictEqual(totals.asWhite.games + totals.asBlack.games, totals.games);
});

test('a member with no finished games gets zeroes and no opponents', () => {
  const stats = statsForMatches('Salma', [{ white: 'Ahmed', black: 'Omar', result: '1-0' }]);
  assert.strictEqual(stats.totals.games, 0);
  assert.strictEqual(stats.winPercentage, null);
  assert.deepStrictEqual(stats.opponents, []);
});

test('unfinished games, series scores and TBD pairings are skipped', () => {
  const stats = statsForMatches('Ahmed', [
    { white: 'Ahmed', black: 'Omar', result: 'pending' },
    { white: 'Ahmed', black: 'Omar', result: '2-0' },
    { white: 'Ahmed', black: 'Omar', result: '0.5-1.5' },
    { white: 'TBD', black: 'Ahmed', result: '1-0' }
  ]);
  assert.strictEqual(stats.totals.games, 0);
});

test('an opponent is linked only when exactly one member carries that name', () => {
  const stats = statsForMatches('Ahmed', [
    { white: 'Ahmed', black: 'Omar', result: '1-0' },
    { white: 'Ahmed', black: 'Salma', result: '0-1' },
    { white: 'Ahmed', black: 'Nour', result: '1-0' }
  ], [
    { name: 'Omar', email: 'omar@example.com' },
    { name: 'Salma', email: 'salma@example.com' },
    { name: 'Salma', email: 'salma2@example.com' }
  ]);
  const byName = Object.fromEntries(stats.opponents.map((row) => [row.name, row.email]));
  assert.strictEqual(byName.Omar, 'omar@example.com');
  assert.strictEqual(byName.Salma, null, 'two members share the name, so no link rather than the wrong one');
  assert.strictEqual(byName.Nour, null, 'a name no member carries keeps the name and gets no link');
});

test('results under an older name count for the member, and the opponent appears once', () => {
  const users = [
    { name: 'Ahmed Hassan', email: 'ahmed@example.com', linkedHistoricalName: 'Ahmed H.' },
    { name: 'Omar', email: 'omar@example.com' }
  ];
  const stats = statsForMatches('Ahmed Hassan', [
    { white: 'Ahmed H.', black: 'Omar', result: '1-0' },
    { white: 'Ahmed Hassan', black: 'Omar', result: '0-1' }
  ], users);
  assert.strictEqual(stats.totals.games, 2);
  assert.strictEqual(stats.opponents.length, 1);
  assert.strictEqual(stats.opponents[0].email, 'omar@example.com');
  assert.deepStrictEqual([stats.opponents[0].wins, stats.opponents[0].losses], [1, 1]);
});
