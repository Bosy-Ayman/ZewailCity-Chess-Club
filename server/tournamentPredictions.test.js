const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPredictionLeaderboard,
  buildPredictionVoterAudit,
  buildPredictionSummaries,
  toPlainPredictionMatch,
  getOpenPredictionMatches,
  getPredictionMatches,
  getPredictionMatchWinner,
  isPredictionAnnouncementDue,
  isPredictionAdminRole,
  isPredictionBeforeCutoff,
  isPredictionRoundReady,
  buildPredictionPersonalStats,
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

test('counts stored predictions when public player names have student IDs removed', () => {
  const [summary] = buildPredictionSummaries(
    [{ _id: 'match-ids', white: 'White Player (202401234)', black: 'Black Player 202409876', result: 'Pending', isOpen: false }],
    [
      { matchId: 'match-ids', winnerName: 'White Player (202401234)', count: 3 },
      { matchId: 'match-ids', voterEmail: 'member@example.com', winnerName: 'Black Player 202409876', count: 0 }
    ],
    'member@example.com'
  );

  assert.equal(summary.white, 'White Player');
  assert.equal(summary.black, 'Black Player');
  assert.equal(summary.totalVotes, 3);
  assert.equal(summary.whitePercent, 100);
  assert.equal(summary.myVote, 'Black Player');
  assert.equal(summary.isOpen, false);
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
    [{ name: 'Top Predictor', correctPredictions: 2, rank: 1, memberId: null, avatarUrl: '' }],
    'the known member shows under their real name'
  );
  assert.equal(
    getPredictionMatchWinner({ white: 'White Player', black: 'Black Player', result: '1-1 (Armageddon: Black Wins)' }),
    'Black Player'
  );
});

test('shows tied top predictors by their real names without exposing voter emails', () => {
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
      { name: 'First', correctPredictions: 1, rank: 1, memberId: null, avatarUrl: '' },
      { name: 'Second', correctPredictions: 1, rank: 1, memberId: null, avatarUrl: '' }
    ]
  );

  // A scorer whose account has vanished falls back to the placeholder name.
  assert.deepEqual(
    buildPredictionLeaderboard(
      matches,
      predictions,
      new Map([['first@example.com', 'First']])
    ),
    [
      { name: 'First', correctPredictions: 1, rank: 1, memberId: null, avatarUrl: '' },
      { name: 'Predictor 2', correctPredictions: 1, rank: 1, memberId: null, avatarUrl: '' }
    ]
  );
});

test('returns the top three leaderboard ranks and includes ties for third place', () => {
  const matches = Array.from({ length: 4 }, (_, index) => ({
    _id: `match-${index + 1}`,
    white: `White ${index + 1}`,
    black: `Black ${index + 1}`,
    result: '1-0'
  }));
  const predictions = [
    ...matches.map((match) => ({ matchId: match._id, voterEmail: 'first@example.com', winnerName: match.white })),
    ...matches.slice(0, 3).map((match) => ({ matchId: match._id, voterEmail: 'second@example.com', winnerName: match.white })),
    ...matches.slice(0, 2).flatMap((match) => [
      { matchId: match._id, voterEmail: 'third-a@example.com', winnerName: match.white },
      { matchId: match._id, voterEmail: 'third-b@example.com', winnerName: match.white }
    ]),
    { matchId: matches[0]._id, voterEmail: 'fourth@example.com', winnerName: matches[0].white }
  ];
  const userNames = new Map([
    ['first@example.com', 'First'],
    ['second@example.com', 'Second'],
    ['third-a@example.com', 'Third A'],
    ['third-b@example.com', 'Third B'],
    ['fourth@example.com', 'Fourth']
  ]);

  assert.deepEqual(buildPredictionLeaderboard(matches, predictions, userNames), [
    { name: 'First', correctPredictions: 4, rank: 1, memberId: null, avatarUrl: '' },
    { name: 'Second', correctPredictions: 3, rank: 2, memberId: null, avatarUrl: '' },
    { name: 'Third A', correctPredictions: 2, rank: 3, memberId: null, avatarUrl: '' },
    { name: 'Third B', correctPredictions: 2, rank: 3, memberId: null, avatarUrl: '' }
  ]);
});

test('prediction leaderboards expose anonymous labels, never voter names or emails', () => {
  const matches = [{ _id: 'match-1', white: 'White Player', black: 'Black Player', result: '1-0' }];
  const leaders = buildPredictionLeaderboard(matches, [
    { matchId: 'match-1', voterEmail: 'person@example.com', winnerName: 'White Player' }
  ]);
  assert.deepEqual(leaders, [{ name: 'Predictor 1', correctPredictions: 1, rank: 1, memberId: null, avatarUrl: '' }]);
  assert.equal(JSON.stringify(leaders).includes('person@example.com'), false);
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

test('the staff vote audit lists every pick with member names and no rank data leaked', () => {
  const matches = [
    { _id: 'm1', round: 1, white: 'White Player', black: 'Black Player', result: '1-0' },
    { _id: 'm2', round: 2, white: 'White 2', black: 'Black 2', result: '0-1' }
  ];
  const audit = buildPredictionVoterAudit(matches, [
    { matchId: 'm2', voterEmail: 'b@example.com', winnerName: 'Black 2', createdAt: '2026-01-02T00:00:00Z' },
    { matchId: 'm1', voterEmail: 'a@example.com', winnerName: 'White Player', createdAt: '2026-01-01T00:00:00Z' }
  ], new Map([['a@example.com', 'Ahmed 20230123'], ['b@example.com', 'Mona Adel']]));

  assert.deepEqual(audit, [
    { matchId: 'm1', round: 1, white: 'White Player', black: 'Black Player', voterName: 'Ahmed 20230123', voterEmail: 'a@example.com', winnerName: 'White Player', updatedAt: '2026-01-01T00:00:00Z' },
    { matchId: 'm2', round: 2, white: 'White 2', black: 'Black 2', voterName: 'Mona Adel', voterEmail: 'b@example.com', winnerName: 'Black 2', updatedAt: '2026-01-02T00:00:00Z' }
  ]);
});

test('personal stats count one vote per voter per match, matching the leaderboard', () => {
  const matches = [{ _id: 'm1', white: 'White Player', black: 'Black Player', result: '1-0' }];
  // Legacy duplicate rows (pre-unique-index): one right, one wrong.
  const predictions = [
    { matchId: 'm1', voterEmail: 'v@example.com', winnerName: 'White Player' },
    { matchId: 'm1', voterEmail: 'v@example.com', winnerName: 'Black Player' }
  ];
  const stats = buildPredictionPersonalStats(matches, predictions, 'v@example.com');
  leaderboardless: {
    const { buildPredictionLeaderboard } = require('./tournamentPredictions');
    assert.equal(stats.correctPredictions, 1, 'same number the leaderboard shows');
    const leaders = buildPredictionLeaderboard(matches, predictions);
    assert.equal(leaders[0]?.correctPredictions, 1);
    break leaderboardless;
  }
});

test('the vote audit includes votes on undecided matches, not only decided ones', () => {
  const matches = [
    { _id: 'decided', round: 1, white: 'White Player', black: 'Black Player', result: '1-0' },
    { _id: 'pending', round: 2, white: 'White 2', black: 'Black 2', result: 'Pending' }
  ];
  const audit = buildPredictionVoterAudit(matches, [
    { matchId: 'decided', round: 1, voterEmail: 'a@example.com', winnerName: 'White Player' },
    { matchId: 'pending', round: 2, voterEmail: 'b@example.com', winnerName: 'Black 2' }
  ]);
  assert.equal(audit.length, 2, 'votes cast for upcoming matches appear too');
  assert.ok(audit.some(v => v.matchId === 'pending' && v.voterEmail === 'b@example.com'));
});

test('a predictor who is a member carries their face and profile id, and a stranger carries neither', () => {
  const matches = [
    { _id: 'match-1', white: 'White Player', black: 'Black Player', result: '1-0' },
    { _id: 'match-2', white: 'White Two', black: 'Black Two', result: '0-1' }
  ];
  const predictions = [
    { matchId: 'match-1', voterEmail: 'member@example.com', winnerName: 'White Player' },
    { matchId: 'match-2', voterEmail: 'member@example.com', winnerName: 'Black Two' },
    { matchId: 'match-1', voterEmail: 'gone@example.com', winnerName: 'White Player' }
  ];
  const leaders = buildPredictionLeaderboard(
    matches,
    predictions,
    new Map([['member@example.com', 'Member Player']]),
    new Map([['member@example.com', { id: 'member-id-1', avatarUrl: '/api/members/member-id-1/photo' }]])
  );

  assert.deepEqual(leaders, [
    {
      name: 'Member Player',
      correctPredictions: 2,
      rank: 1,
      memberId: 'member-id-1',
      avatarUrl: '/api/members/member-id-1/photo'
    },
    {
      name: 'Predictor 2',
      correctPredictions: 1,
      rank: 2,
      memberId: null,
      avatarUrl: ''
    }
  ], 'the member gets a link target and a face; the vanished account gets neither');
});

test('a member with no picture is still linkable, with no picture URL', () => {
  const matches = [{ _id: 'match-1', white: 'White Player', black: 'Black Player', result: '1-0' }];
  const predictions = [{ matchId: 'match-1', voterEmail: 'plain@example.com', winnerName: 'White Player' }];
  const leaders = buildPredictionLeaderboard(
    matches,
    predictions,
    new Map([['plain@example.com', 'Plain Member']]),
    new Map([['plain@example.com', { id: 'member-id-2', avatarUrl: '' }]])
  );

  assert.deepEqual(leaders, [{
    name: 'Plain Member',
    correctPredictions: 1,
    rank: 1,
    memberId: 'member-id-2',
    avatarUrl: ''
  }], 'a member with no photo keeps the link and gets the placeholder face');
});
