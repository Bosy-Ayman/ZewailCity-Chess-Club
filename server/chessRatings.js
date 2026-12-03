const toPositiveRating = (value) => {
  const rating = Number(value);
  return Number.isFinite(rating) && rating > 0 ? rating : 0;
};

const getChessComRating = (stats = {}) => {
  const playerStats = stats && typeof stats === 'object' ? stats : {};
  const rapidRating = toPositiveRating(playerStats.chess_rapid?.last?.rating);
  const blitzRating = toPositiveRating(playerStats.chess_blitz?.last?.rating);
  const rating = rapidRating || blitzRating;

  return {
    rating,
    ratingType: rapidRating ? 'Rapid' : blitzRating ? 'Blitz' : 'Unrated',
    rapidRating,
    blitzRating
  };
};

const getLichessRating = (perfs = {}) => {
  const performances = perfs && typeof perfs === 'object' ? perfs : {};
  const getActiveRating = (perf) => Number(perf?.games) > 0 ? toPositiveRating(perf.rating) : 0;
  const rapidRating = getActiveRating(performances.rapid);
  const blitzRating = getActiveRating(performances.blitz);
  const rating = rapidRating || blitzRating;

  return {
    rating,
    ratingType: rapidRating ? 'Rapid' : blitzRating ? 'Blitz' : 'Unrated',
    rapidRating,
    blitzRating
  };
};

module.exports = {
  getChessComRating,
  getLichessRating
};
