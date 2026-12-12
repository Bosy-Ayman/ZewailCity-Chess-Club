const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getChessComRating,
  getLichessRating,
  getLinkedChessComRatingFromUser
} = require('./chessRatings');

test('returns both Chess.com rapid and blitz ratings and prefers rapid', () => {
  assert.deepEqual(getChessComRating({
    chess_rapid: { last: { rating: 1820 } },
    chess_blitz: { last: { rating: 1690 } }
  }), {
    rating: 1820,
    ratingType: 'Rapid',
    rapidRating: 1820,
    blitzRating: 1690,
    bulletRating: 0
  });
});

test('uses Chess.com blitz when rapid is unavailable', () => {
  assert.deepEqual(getChessComRating({
    chess_blitz: { last: { rating: 1690 } }
  }), {
    rating: 1690,
    ratingType: 'Blitz',
    rapidRating: 0,
    blitzRating: 1690,
    bulletRating: 0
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
    blitzRating: 1720,
    bulletRating: 0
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
    blitzRating: 1640,
    bulletRating: 0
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
    blitzRating: 0,
    bulletRating: 0
  });
});

test('reads a linked member rating from the controls before the older single field', () => {
  assert.equal(getLinkedChessComRatingFromUser({
    chessComProfileLinked: true,
    chessComRating: 0,
    chessComRapidRating: 1804,
    chessComBlitzRating: 1610,
    chessComBulletRating: 1426
  }), 1804);
});

test('falls through to blitz, then bullet, when rapid is missing', () => {
  assert.equal(getLinkedChessComRatingFromUser({
    chessComProfileLinked: true,
    chessComRating: 0,
    chessComRapidRating: 0,
    chessComBlitzRating: 1394,
    chessComBulletRating: 1327
  }), 1394);
  assert.equal(getLinkedChessComRatingFromUser({
    chessComProfileLinked: true,
    chessComRapidRating: 0,
    chessComBlitzRating: 0,
    chessComBulletRating: 900
  }), 900);
});

test('uses the single field only when no control rating is stored', () => {
  assert.equal(getLinkedChessComRatingFromUser({
    chessComProfileLinked: true,
    chessComRating: 1500,
    chessComRapidRating: 0,
    chessComBlitzRating: 0,
    chessComBulletRating: 0
  }), 1500);
});

test('a member with no linked profile has no Chess.com rating', () => {
  assert.equal(getLinkedChessComRatingFromUser({
    chessComProfileLinked: false,
    chessComRating: 1500,
    chessComRapidRating: 1804
  }), 0);
  assert.equal(getLinkedChessComRatingFromUser(null), 0);
});

test('club strength averages one positive Chess.com rating per rated member', () => {
  const { summarizeClubChessComRatings } = require('./chessRatings');
  assert.deepEqual(summarizeClubChessComRatings([
    { chessComProfileLinked: true, chessComRapidRating: 1500, chessComBlitzRating: 1100, lichessRating: 2400 },
    { chessComProfileLinked: true, chessComBlitzRating: 1200, chessComRapidRating: 0 },
    { chessComProfileLinked: true, chessComBulletRating: 1000 },
    { chessComProfileLinked: true, chessComRating: 1301 },
    { chessComProfileLinked: true, chessComRapidRating: -3, chessComRating: 0, lichessRating: 2100 },
    { chessComProfileLinked: false, chessComRating: 2000 },
  ]), { average: 1250, memberCount: 4 });
  assert.deepEqual(summarizeClubChessComRatings([{ lichessRating: 1900 }]), { average: null, memberCount: 0 });
});
