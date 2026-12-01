const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPredictionSummaries,
  getOpenPredictionMatches,
  isPredictionRoundReady
} = require('./tournamentPredictions');

test('only exposes pending matches with two resolved players for predictions', () => {
  const matches = [
    { _id: 'open', white: 'White Player', black: 'Black Player', result: 'Pending' },
    { _id: 'bye', white: 'White Player', black: 'BYE', result: '1-0' },
    { _id: 'placeholder', white: 'Winner of R1-M1', black: 'Player', result: 'Pending' },
    { _id: 'complete', white: 'A', black: 'B', result: '1-0' }
  ];

  assert.deepEqual(getOpenPredictionMatches(matches).map((match) => match._id), ['open']);
});

test('summarizes live percentages and returns the signed-in voter’s selection', () => {
  const summaries = buildPredictionSummaries(
    [{ _id: 'match-1', round: 2, white: 'White Player', black: 'Black Player', result: 'Pending' }],
    [
      { matchId: 'match-1', winnerName: 'White Player', count: 2 },
      { matchId: 'match-1', winnerName: 'Black Player', count: 1 },
      { matchId: 'match-1', voterEmail: 'one@example.com', winnerName: 'White Player', count: 0 }
    ],
    'ONE@example.com'
  );

  assert.deepEqual(summaries[0], {
    matchId: 'match-1',
    round: 2,
    white: 'White Player',
    black: 'Black Player',
    totalVotes: 3,
    whiteVotes: 2,
    blackVotes: 1,
    whitePercent: 67,
    blackPercent: 33,
    myVote: 'White Player'
  });
});

test('an empty ballot has no misleading percentage and ignores votes for other players', () => {
  const [summary] = buildPredictionSummaries(
    [{ _id: 'match-1', white: 'White Player', black: 'Black Player', result: 'Pending' }],
    [{ matchId: 'match-1', winnerName: 'Unlisted Player', count: 8 }],
    ''
  );

  assert.equal(summary.totalVotes, 0);
  assert.equal(summary.whitePercent, 0);
  assert.equal(summary.blackPercent, 0);
});

test('a round is ready only when every matchup is resolved and at least one game can be predicted', () => {
  assert.equal(isPredictionRoundReady([
    { white: 'White Player', black: 'BYE', result: '1-0' },
    { white: 'White Player', black: 'Black Player', result: 'Pending' }
  ]), true);
  assert.equal(isPredictionRoundReady([
    { white: 'Player 1', black: 'Player 2', result: 'Pending' },
    { white: 'Winner of R1-M2', black: 'Winner of R1-M3', result: 'Pending' }
  ]), false);
  assert.equal(isPredictionRoundReady([{ white: 'Player 1', black: 'BYE', result: '1-0' }]), false);
});
