'use strict';

// Puzzle answers belong on the server.
//
// The public read of a puzzle challenge used to carry correctMoves, so anyone could open
// the API and read every solution without solving anything. These helpers are the one
// place that decides what a puzzle looks like to a given viewer, and the one place that
// decides whether a submitted line is right and what it is worth.

const HINT_POINT_PENALTY = 25;
const BASE_SOLVE_POINTS = 100;
const TIME_BONUS_PER_SECOND = 1.5;

// What a puzzle looks like to one viewer. `includeAnswers` is true only for staff, and for
// a participant who is playing: the board needs the continuation to answer an opponent's
// reply, so removing it outright would break play. Everyone else gets the position and the
// mate length and nothing else.
const publicPuzzleView = (puzzle, { includeAnswers = false } = {}) => {
  if (!puzzle) return null;
  const source = typeof puzzle.toObject === 'function' ? puzzle.toObject() : { ...puzzle };
  const view = {
    _id: source._id,
    initialFen: source.initialFen,
    mateIn: source.mateIn,
    description: source.description || '',
    timeLimit: source.timeLimit === undefined ? null : source.timeLimit
  };
  if (includeAnswers) view.correctMoves = Array.isArray(source.correctMoves) ? source.correctMoves : [];
  return view;
};

// Whether the moves a player actually played are the stored line. Only a whole line counts:
// a prefix is not a solve, and extra moves past the end are refused.
const evaluateAnswer = (correctMoves, playedMoves) => {
  const expected = (Array.isArray(correctMoves) ? correctMoves : []).map((m) => String(m || '').toLowerCase());
  const played = (Array.isArray(playedMoves) ? playedMoves : []).map((m) => String(m || '').toLowerCase());
  if (!expected.length || !played.length) return { correct: false, reason: 'empty' };
  if (played.length !== expected.length) {
    // A longer line is wrong; a shorter one is an unfinished attempt, not a failure.
    return { correct: false, reason: played.length > expected.length ? 'too_many_moves' : 'incomplete' };
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (expected[i] !== played[i]) return { correct: false, reason: 'mismatch', at: i };
  }
  return { correct: true, reason: 'solved' };
};

// The same rule the board uses, computed where the player cannot edit it.
const pointsForSolve = ({ timeRemaining = 0, hintUsed = false } = {}) => {
  const seconds = Math.max(0, Number(timeRemaining) || 0);
  const timeBonus = Math.floor(seconds * TIME_BONUS_PER_SECOND);
  return Math.max(0, BASE_SOLVE_POINTS + timeBonus - (hintUsed ? HINT_POINT_PENALTY : 0));
};

module.exports = {
  HINT_POINT_PENALTY,
  BASE_SOLVE_POINTS,
  publicPuzzleView,
  evaluateAnswer,
  pointsForSolve
};
