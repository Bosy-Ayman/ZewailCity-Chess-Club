const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createChessComVerificationCode,
  hashChessComVerificationCode,
  matchesChessComVerificationCode,
  getChessComRating,
  getLichessRating
} = require('./chessRatings');

test('creates a unique public-profile verification code and validates it case-insensitively', () => {
  const code = createChessComVerificationCode();
  const hash = hashChessComVerificationCode(code);

  assert.match(code, /^ZCCHESS-[A-F0-9]{32}$/);
  assert.equal(matchesChessComVerificationCode(code.toLowerCase(), hash), true);
  assert.equal(matchesChessComVerificationCode('a different location', hash), false);
  assert.equal(matchesChessComVerificationCode(code, ''), false);
});

test('returns both Chess.com rapid and blitz ratings and prefers rapid', () => {
  assert.deepEqual(getChessComRating({
    chess_rapid: { last: { rating: 1820 } },
    chess_blitz: { last: { rating: 1690 } }
  }), {
    rating: 1820,
    ratingType: 'Rapid',
    rapidRating: 1820,
    blitzRating: 1690
  });
});

test('uses Chess.com blitz when rapid is unavailable', () => {
  assert.deepEqual(getChessComRating({
    chess_blitz: { last: { rating: 1690 } }
  }), {
    rating: 1690,
    ratingType: 'Blitz',
    rapidRating: 0,
    blitzRating: 1690
  });
});

test('returns active Lichess rapid and blitz ratings without falling back to classical', () => {
  assert.deepEqual(getLichessRating({
    classical: { games: 40, rating: 2450 },
    rapid: { games: 20, rating: 1810 },
    blitz: { games: 35, rating: 1720 }
  }), {
    rating: 1810,
    ratingType: 'Rapid',
    rapidRating: 1810,
    blitzRating: 1720
  });
});

test('ignores inactive Lichess ratings and falls back to active blitz', () => {
  assert.deepEqual(getLichessRating({
    rapid: { games: 0, rating: 1500 },
    blitz: { games: 4, rating: 1640 }
  }), {
    rating: 1640,
    ratingType: 'Blitz',
    rapidRating: 0,
    blitzRating: 1640
  });
});

test('does not use Lichess classical rating when rapid and blitz are inactive', () => {
  assert.deepEqual(getLichessRating({
    classical: { games: 40, rating: 2450 },
    rapid: { games: 0, rating: 1500 },
    blitz: { games: 0, rating: 1500 }
  }), {
    rating: 0,
    ratingType: 'Unrated',
    rapidRating: 0,
    blitzRating: 0
  });
});
