const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPuzzleAccuracyHistory,
  getUtcWeekStart,
  isWithinPuzzleReminderWindow
} = require('./puzzleProgress');

test('builds accuracy from attempted puzzles and ignores empty progress', () => {
  const history = buildPuzzleAccuracyHistory([
    {
      _id: 'older',
      title: 'Older week',
      startDate: '2025-01-06',
      puzzles: [{}, {}, {}, {}],
      leaderboard: [{ email: 'PLAYER@example.com', solvedCount: 2, progress: null, completed: true }]
    },
    {
      _id: 'newer',
      title: 'Newer week',
      startDate: '2025-01-13',
      puzzles: [{}, {}, {}, {}, {}],
      leaderboard: [{ email: 'player@example.com', solvedCount: 2, progress: 3, completed: false }]
    },
    {
      _id: 'empty',
      title: 'No attempts',
      startDate: '2025-01-20',
      puzzles: [{}],
      leaderboard: [{ email: 'player@example.com', solvedCount: 0, progress: 0, completed: false }]
    }
  ], 'Player@example.com');

  assert.deepEqual(history.map(({ tournamentId, solved, attempted, accuracy }) => ({
    tournamentId,
    solved,
    attempted,
    accuracy
  })), [
    { tournamentId: 'older', solved: 2, attempted: 4, accuracy: 50 },
    { tournamentId: 'newer', solved: 2, attempted: 3, accuracy: 67 }
  ]);
});

test('uses Monday UTC as the assessment week start', () => {
  assert.equal(getUtcWeekStart('2025-01-08T22:15:00.000Z'), '2025-01-06');
  assert.equal(getUtcWeekStart('invalid-date'), null);
});

test('reminder window includes the next 24 hours but not due deadlines', () => {
  const now = new Date('2025-01-01T00:00:00.000Z');
  assert.equal(isWithinPuzzleReminderWindow('2025-01-02T00:00:00.000Z', now), true);
  assert.equal(isWithinPuzzleReminderWindow('2025-01-02T00:00:01.000Z', now), false);
  assert.equal(isWithinPuzzleReminderWindow('2024-12-31T23:59:59.000Z', now), false);
});
