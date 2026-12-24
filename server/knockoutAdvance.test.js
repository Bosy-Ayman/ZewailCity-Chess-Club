'use strict';

// Tests for the shared bracket advancement: the same behaviour the tournament update
// route had inline, now callable by anything that decides a knockout match.
const test = require('node:test');
const assert = require('node:assert');

const { getMatchWinner, getMatchLoser, advanceWinnerToNextRound } = require('./knockoutAdvance');

const m = (id, round, white, black, result, extra = {}) => ({ _id: id, round, white, black, result, ...extra });

const bracket = () => ({
  type: 'Single Elimination',
  matches: [
    m('r1m1', 1, 'Ahmed', 'Omar', '1-0', { matchCode: 'R1-M1' }),
    m('r1m2', 1, 'Ghrabawy', 'Farah', 'pending', { matchCode: 'R1-M2' }),
    m('r2m1', 2, 'TBD', 'TBD', 'pending', { matchCode: 'R2-M1' })
  ]
});

test('a decided match sends its winner into the white slot of the next round', () => {
  const tournament = bracket();
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[0] });
  assert.equal(result.targetMatch._id, 'r2m1');
  assert.equal(result.targetMatch.white, 'Ahmed');
  assert.equal(result.targetMatch.black, 'TBD');
  assert.equal(result.pairingChanged, true);
});

test('the second match of a round sends its winner into the black slot', () => {
  const tournament = bracket();
  tournament.matches[1].result = '0-1';
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[1] });
  assert.equal(result.targetMatch.black, 'Farah');
  assert.equal(result.targetMatch.white, 'TBD');
});

test('an undecided match writes a placeholder instead of a name', () => {
  const tournament = bracket();
  tournament.matches[1].result = 'Pending';
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[1] });
  assert.equal(result.targetMatch.black, 'Winner of R1-M2');
  assert.equal(result.targetMatch.result, 'Pending');
});

// The old inline code compared against 'Pending' with a capital P, so a row still
// holding the schema default 'pending' left the next round alone. Kept exactly as it
// was: changing it here would move live brackets in the same commit that moved code.
test('a lowercase pending result leaves the next round untouched, as before', () => {
  const tournament = bracket();
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[1] });
  assert.equal(result.targetMatch.black, 'TBD');
  assert.equal(result.pairingChanged, false);
});

test('a bye is located by its match code, not by its position in the round', () => {
  const tournament = {
    type: 'Single Elimination',
    matches: [
      m('r1m1', 1, 'Ahmed', 'Omar', '1-0', { matchCode: 'R1-M1' }),
      m('bye', 1, 'Sara', 'BYE', '1-0', { matchCode: 'R1-M3' }),
      m('r2m1', 2, 'TBD', 'TBD', 'pending', { matchCode: 'R2-M1' }),
      m('r2m2', 2, 'TBD', 'TBD', 'pending', { matchCode: 'R2-M2' })
    ]
  };
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[1], isBye: true });
  assert.equal(result.targetMatch._id, 'r2m2');
  assert.equal(result.targetMatch.white, 'Sara');
});

test('a double elimination bracket is left alone', () => {
  const tournament = bracket();
  tournament.type = 'Double Elimination';
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[0] });
  assert.equal(result.targetMatch, null);
  assert.equal(result.pairingChanged, false);
});

test('nothing changes when the winner is already in the slot', () => {
  const tournament = bracket();
  tournament.matches[2].white = 'Ahmed';
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[0] });
  assert.equal(result.pairingChanged, false);
});

test('a match with no next round is not an error', () => {
  const tournament = bracket();
  const result = advanceWinnerToNextRound({ tournament, match: tournament.matches[2] });
  assert.equal(result.targetMatch, null);
});

test('the result words still read the way the site writes them', () => {
  assert.equal(getMatchWinner('1-0', 'A', 'B'), 'A');
  assert.equal(getMatchWinner('0-1', 'A', 'B'), 'B');
  assert.equal(getMatchWinner('2-0', 'A', 'B'), 'A');
  assert.equal(getMatchWinner('0.5-1.5', 'A', 'B'), 'B');
  assert.equal(getMatchWinner('1/2-1/2', 'A', 'B'), null);
  assert.equal(getMatchWinner('Pending', 'A', 'B'), null);
  assert.equal(getMatchWinner('Armageddon: black wins', 'A', 'B'), 'B');
  assert.equal(getMatchLoser('1-0', 'A', 'B'), 'B');
});
