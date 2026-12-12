const toPositiveRating = (value) => {
  const rating = Number(value);
  return Number.isFinite(rating) && rating > 0 ? rating : 0;
};

const getChessComRating = (stats = {}) => {
  const playerStats = stats && typeof stats === 'object' ? stats : {};
  const rapidRating = toPositiveRating(playerStats.chess_rapid?.last?.rating);
  const blitzRating = toPositiveRating(playerStats.chess_blitz?.last?.rating);
  const bulletRating = toPositiveRating(playerStats.chess_bullet?.last?.rating);
  const rating = rapidRating || blitzRating;

  return {
    rating,
    ratingType: rapidRating ? 'Rapid' : blitzRating ? 'Blitz' : 'Unrated',
    rapidRating,
    blitzRating,
    bulletRating
  };
};

const getLichessRating = (perfs = {}) => {
  const performances = perfs && typeof perfs === 'object' ? perfs : {};
  const getActiveRating = (perf) => Number(perf?.games) > 0 ? toPositiveRating(perf.rating) : 0;
  const rapidRating = getActiveRating(performances.rapid);
  const blitzRating = getActiveRating(performances.blitz);
  const bulletRating = getActiveRating(performances.bullet);
  const rating = rapidRating || blitzRating;

  return {
    rating,
    ratingType: rapidRating ? 'Rapid' : blitzRating ? 'Blitz' : 'Unrated',
    rapidRating,
    blitzRating,
    bulletRating
  };
};

// The Chess.com number a member's card should lead with: rapid, then blitz, then
// bullet. The single chessComRating field predates those three controls and can lag
// behind them, so it is the last resort rather than the first answer.
const getLinkedChessComRatingFromUser = (user) => {
  if (!user || !user.chessComProfileLinked) return 0;
  return toPositiveRating(user.chessComRapidRating)
    || toPositiveRating(user.chessComBlitzRating)
    || toPositiveRating(user.chessComBulletRating)
    || toPositiveRating(user.chessComRating);
};

const summarizeClubChessComRatings = (members) => {
  let total = 0;
  let memberCount = 0;
  for (const member of members) {
    const rating = getLinkedChessComRatingFromUser(member);
    if (rating > 0) {
      total += rating;
      memberCount++;
    }
  }
  return { average: memberCount ? Math.round(total / memberCount) : null, memberCount };
};

module.exports = {
  getChessComRating,
  getLichessRating,
  getLinkedChessComRatingFromUser,
  summarizeClubChessComRatings
};
