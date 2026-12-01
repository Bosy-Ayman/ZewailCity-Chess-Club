import {
  getCrowdPredictionComparison,
  summarizeCrowdPredictionResults
} from './tournamentPredictionResults';

test('compares the crowd favorite with a completed match winner', () => {
  const comparison = getCrowdPredictionComparison(
    { white: 'White Player', black: 'Black Player', result: '1-0' },
    { whiteVotes: 8, blackVotes: 3 }
  );

  expect(comparison).toMatchObject({
    crowdPick: 'White Player',
    actualResult: 'White Player',
    comparisonLabel: 'Correct pick',
    comparisonType: 'correct',
    isScored: true,
    isCorrect: true
  });
});

test('marks a different crowd favorite as missed and does not score draws', () => {
  const missed = getCrowdPredictionComparison(
    { white: 'White Player', black: 'Black Player', result: '0-1' },
    { whiteVotes: 5, blackVotes: 2 }
  );
  const draw = getCrowdPredictionComparison(
    { white: 'White Player', black: 'Black Player', result: '1/2-1/2' },
    { whiteVotes: 5, blackVotes: 2 }
  );

  expect(missed.comparisonType).toBe('incorrect');
  expect(draw.comparisonType).toBe('draw');
  expect(draw.isScored).toBe(false);
});

test('leaves pending results and tied or empty crowd votes out of accuracy', () => {
  const pending = getCrowdPredictionComparison(
    { white: 'White Player', black: 'Black Player', result: 'Pending' },
    { whiteVotes: 4, blackVotes: 1 }
  );
  const tied = getCrowdPredictionComparison(
    { white: 'White Player', black: 'Black Player', result: '1-0' },
    { whiteVotes: 2, blackVotes: 2 }
  );
  const noVotes = getCrowdPredictionComparison(
    { white: 'White Player', black: 'Black Player', result: '1-0' },
    {}
  );

  expect(pending.comparisonType).toBe('pending');
  expect(tied.comparisonType).toBe('tie');
  expect(noVotes.comparisonType).toBe('no-pick');
  expect(summarizeCrowdPredictionResults([pending, tied, noVotes])).toEqual({
    correct: 0,
    scored: 0,
    accuracy: null
  });
});
