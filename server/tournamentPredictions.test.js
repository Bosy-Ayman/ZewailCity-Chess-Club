const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPredictionLeaderboard,
  buildPredictionSummaries,
  toPlainPredictionMatch,
  getOpenPredictionMatches,
  getPredictionMatches,
  getPredictionMatchWinner,
  isPredictionAnnouncementDue,
  isPredictionBeforeCutoff,
  isPredictionRoundReady
} = require('./tournamentPredictions');

test('converts mongoose match subdocuments to plain prediction data', () => {
  const subdocument = {
    _id: 'match-1',
    white: 'White Player',
    black: 'Black Player',
    toObject() {
      return {
        _id: this._id,
        white: this.white,
        black: this.black
      };
    }
  };

  assert.deepEqual(toPlainPredictionMatch(subdocument), {
    _id: 'match-1',
    white: 'White Player',
    black: 'Black Player'
  });
});

test('only exposes pending matches with two resolved players for predictions', () => {
  const matches = [
    { _id: 'open', white: 'White Player', black: 'Black Player', result: 'Pending' },
    { _id: 'bye', white: 'White Player', black: 'BYE', result: '1-0' },
    { _id: 'placeholder', white: 'Winner of R1-M1', black: 'Player', result: 'Pending' },
    { _id: 'complete', white: 'A', black: 'B', result: '1-0' }
  ];

  assert.deepEqual(getOpenPredictionMatches(matches).map((match) => match._id), ['open']);
});

test('keeps completed player matchups available for comparing predictions with results', () => {
  const matches = [
    { _id: 'complete', white: 'White Player', black: 'Black Player', result: '1-0' },
    { _id: 'bye', white: 'White Player', black: 'BYE', result: '1-0' }
  ];

  assert.deepEqual(getPredictionMatches(matches).map((match) => match._id), ['complete']);
  assert.equal(
    buildPredictionSummaries(
      [{ ...matches[0], isOpen: false }],
      [{ matchId: 'complete', winnerName: 'White Player', count: 4 }],
      ''
    )[0].whiteVotes,
    4
  );
});

test('leaderboard counts correct picks only for decisive resolved matches', () => {
  const matches = [
    { _id: 'white-win', white: 'White Player', black: 'Black Player', result: '1-0' },
    { _id: 'black-win', white: 'Another White', black: 'Another Black', result: '0-1' },
    { _id: 'draw', white: 'Draw White', black: 'Draw Black', result: '1/2-1/2' },
    { _id: 'pending', white: 'Pending White', black: 'Pending Black', result: 'Pending' }
  ];
  const predictions = [
    { matchId: 'white-win', voterEmail: 'leader@example.com', winnerName: 'White Player' },
    { matchId: 'white-win', voterEmail: 'other@example.com', winnerName: 'Black Player' },
    { matchId: 'black-win', voterEmail: 'leader@example.com', winnerName: 'Another Black' },
    { matchId: 'draw', voterEmail: 'leader@example.com', winnerName: 'Draw White' },
    { matchId: 'pending', voterEmail: 'leader@example.com', winnerName: 'Pending White' }
  ];

  assert.deepEqual(
    buildPredictionLeaderboard(
      matches,
      predictions,
      new Map([['leader@example.com', 'Top Predictor'], ['other@example.com', 'Other Player']])
    ),
    [{ name: 'Top Predictor', correctPredictions: 2 }]
  );
  assert.equal(
    getPredictionMatchWinner({ white: 'White Player', black: 'Black Player', result: '1-1 (Armageddon: Black Wins)' }),
    'Black Player'
  );
});

test('shows every tied top predictor without exposing voter email addresses', () => {
  const matches = [{ _id: 'match-1', white: 'White Player', black: 'Black Player', result: '0-1' }];
  const predictions = [
    { matchId: 'match-1', voterEmail: 'first@example.com', winnerName: 'Black Player' },
    { matchId: 'match-1', voterEmail: 'second@example.com', winnerName: 'Black Player' },
    { matchId: 'match-1', voterEmail: 'wrong@example.com', winnerName: 'White Player' }
  ];

  assert.deepEqual(
    buildPredictionLeaderboard(
      matches,
      predictions,
      new Map([['first@example.com', 'First'], ['second@example.com', 'Second']])
    ),
    [
      { name: 'First', correctPredictions: 1 },
      { name: 'Second', correctPredictions: 1 }
    ]
  );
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
    myVote: 'White Player',
    isOpen: true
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

test('predictions close 15 minutes before their scheduled match and stay open without a schedule', () => {
  const matchStart = new Date('2026-12-01T18:00:00.000Z');

  assert.equal(isPredictionBeforeCutoff(matchStart, new Date('2026-12-01T17:44:59.999Z')), true);
  assert.equal(isPredictionBeforeCutoff(matchStart, new Date('2026-12-01T17:45:00.000Z')), false);
  assert.equal(isPredictionBeforeCutoff(null, new Date('2026-12-01T17:45:00.000Z')), true);
});

test('announcements are due inside the lead window or immediately when no match time is set', () => {
  const now = new Date('2026-12-01T12:00:00.000Z');

  assert.equal(isPredictionAnnouncementDue(null, now), true);
  assert.equal(isPredictionAnnouncementDue(new Date('2026-12-02T12:00:00.000Z'), now), true);
  assert.equal(isPredictionAnnouncementDue(new Date('2026-12-02T12:00:00.001Z'), now), false);
  assert.equal(isPredictionAnnouncementDue(new Date('2026-12-01T11:59:59.999Z'), now), false);
  assert.equal(
    isPredictionAnnouncementDue(new Date('2026-12-02T17:00:00.000Z'), now, 30 * 60 * 60 * 1000),
    true
  );
});

test('closed pairings remain in summaries but are marked unavailable for voting', () => {
  const [summary] = buildPredictionSummaries(
    [{ _id: 'match-1', white: 'White Player', black: 'Black Player', result: 'Pending', isOpen: false }],
    [],
    ''
  );

  assert.equal(summary.isOpen, false);
});
