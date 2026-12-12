const test = require('node:test');
const assert = require('node:assert/strict');
const { publicPuzzleView, evaluateAnswer, pointsForSolve } = require('./puzzleAnswers');

const puzzle = {
  _id: 'p1',
  initialFen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
  mateIn: 1,
  correctMoves: ['h5f7'],
  description: 'Friday Tournament',
  timeLimit: 60
};

test('a public puzzle carries no answers', () => {
  const view = publicPuzzleView(puzzle);
  assert.equal(view.correctMoves, undefined);
  assert.equal(JSON.stringify(view).includes('h5f7'), false);
  assert.equal(view.initialFen, puzzle.initialFen);
  assert.equal(view.mateIn, 1);
});

test('staff and players still get the line', () => {
  const view = publicPuzzleView(puzzle, { includeAnswers: true });
  assert.deepEqual(view.correctMoves, ['h5f7']);
});

test('the exact stored line is a solve', () => {
  assert.equal(evaluateAnswer(['h5f7'], ['h5f7']).correct, true);
  assert.equal(evaluateAnswer(['h5f7', 'a1a8'], ['H5F7', 'a1a8']).correct, true);
});

test('a wrong move, an unfinished line and an overlong line are not solves', () => {
  assert.equal(evaluateAnswer(['h5f7'], ['h5f8']).correct, false);
  assert.equal(evaluateAnswer(['h5f7', 'a1a8'], ['h5f7']).reason, 'incomplete');
  assert.equal(evaluateAnswer(['h5f7'], ['h5f7', 'a1a8']).reason, 'too_many_moves');
});

test('nothing to compare is never a solve', () => {
  assert.equal(evaluateAnswer([], ['h5f7']).correct, false);
  assert.equal(evaluateAnswer(['h5f7'], []).correct, false);
});

test('points follow the board rule, computed on the server', () => {
  assert.equal(pointsForSolve({ timeRemaining: 0 }), 100);
  assert.equal(pointsForSolve({ timeRemaining: 20 }), 130);
  assert.equal(pointsForSolve({ timeRemaining: 20, hintUsed: true }), 105);
  assert.equal(pointsForSolve({ timeRemaining: -5 }), 100);
});

const { resolvePuzzleMove } = require('./puzzleAnswers');

test('a correct move returns only the opponent reply, not the rest of the line', () => {
  const line = ['h5f7', 'a1a8', 'e2e4'];
  const step = resolvePuzzleMove(line, { from: 'h5', to: 'f7', ply: 0 });
  assert.equal(step.correct, true);
  assert.equal(step.opponentMove, 'a1a8');
  assert.equal(step.done, false);
});

test('the last player move ends the puzzle', () => {
  const step = resolvePuzzleMove(['h5f7'], { from: 'h5', to: 'f7', ply: 0 });
  assert.equal(step.correct, true);
  assert.equal(step.opponentMove, null);
  assert.equal(step.done, true);
});

test('a wrong move is refused and reveals nothing', () => {
  const step = resolvePuzzleMove(['h5f7', 'a1a8'], { from: 'h5', to: 'f6', ply: 0 });
  assert.equal(step.correct, false);
  assert.equal(step.opponentMove, undefined);
});

test('a ply past the end of the line is refused', () => {
  assert.equal(resolvePuzzleMove(['h5f7'], { from: 'h5', to: 'f7', ply: 5 }).reason, 'out_of_range');
});
