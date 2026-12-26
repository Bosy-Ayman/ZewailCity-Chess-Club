// The standings the API hands to the page. Everything FIDE-shaped lives in ./fide; this
// file is the adapter between a stored tournament and that engine, so the server and the
// browser never each carry their own copy of the rules.

const { computeStandings } = require('./fide/tiebreaks');
const { isTeamSwiss } = require('./teamSwiss');

const isSwissTournament = (tournament) => {
  if (!tournament) return false;
  const type = String(tournament.type || '').trim().toLowerCase();
  return type === 'swiss' || type.includes('swiss');
};

// Where a tournament's ratings come from. C.07 Article 10 allows the rating tie-breaks
// only when the regulations, published before the start, say where the rating comes from
// and what happens to a player who has none — this is that rule, per tournament.
const RATING_SOURCES = {
  fide: 'FIDE rating from the member profile',
  chesscom: 'Chess.com rating',
  club: 'the club rating',
  fixed: 'the fixed number',
};

const CHESSCOM_FIELDS = {
  rapid: 'chessComRapidRating',
  blitz: 'chessComBlitzRating',
  bullet: 'chessComBulletRating',
};

const ratingSettingOf = (tournament) => {
  const setting = tournament && tournament.ratingSource ? tournament.ratingSource : {};
  const source = ['fide', 'chesscom', 'club', 'fixed'].includes(String(setting.source || '').toLowerCase())
    ? String(setting.source).toLowerCase()
    : 'chesscom';
  const timeControl = ['rapid', 'blitz', 'bullet'].includes(String(setting.timeControl || '').toLowerCase())
    ? String(setting.timeControl).toLowerCase()
    : 'blitz';
  const fallback = Number(setting.fallback);
  return {
    source,
    timeControl,
    // The fixed number is the safety net: a player with nothing in the chosen source still
    // gets a rating, so the rating tie-breaks always have something to work with.
    fallback: Number.isFinite(fallback) && fallback > 0
      ? Math.round(fallback)
      : (Number(tournament && tournament.unratedTieBreakRating) > 0 ? Math.round(Number(tournament.unratedTieBreakRating)) : 0),
  };
};

const ratingFromProfile = (profile, setting) => {
  if (!profile) return 0;
  if (setting.source === 'fixed') return 0;
  if (setting.source === 'fide') return Number(profile.fideRating) || 0;
  if (setting.source === 'club') return Number(profile.rating) || 0;
  return Number(profile[CHESSCOM_FIELDS[setting.timeControl]]) || 0;
};

// name (lower case) -> the rating the chosen source gives that player.
const ratingsFor = (players, profiles, setting) => {
  const map = new Map();
  if (!profiles) return map;
  const byLower = new Map(Object.entries(profiles).map(([key, value]) => [String(key).trim().toLowerCase(), value]));
  (players || []).forEach((player) => {
    const name = String(player && player.name || '').trim();
    if (!name) return;
    const profile = profiles[name] || byName(byLower, name);
    const rating = ratingFromProfile(profile, setting);
    if (rating > 0) map.set(name.toLowerCase(), rating);
  });
  return map;
};

const byName = (byLower, name) => byLower.get(String(name).trim().toLowerCase()) || null;

const describeRatingSource = (setting) => {
  if (setting.source === 'chesscom') {
    const control = setting.timeControl.charAt(0).toUpperCase() + setting.timeControl.slice(1);
    return `Chess.com ${control} rating`;
  }
  return RATING_SOURCES[setting.source] || RATING_SOURCES.chesscom;
};

// Only individual Swiss tournaments get a standings block: knockout brackets are decided
// on the board, and a team event is ranked by teamSwiss.teamStandings.
// `profiles` is the name-keyed member profile map the tournament response already builds.
const standingsFor = (tournament, { profiles = null } = {}) => {
  if (!isSwissTournament(tournament) || isTeamSwiss(tournament)) return null;
  const players = Array.isArray(tournament.playersList)
    ? tournament.playersList
    : (Array.isArray(tournament.players) ? tournament.players : []);
  if (!players.length) return null;
  const setting = ratingSettingOf(tournament);
  const result = computeStandings(
    {
      playersList: players,
      matches: Array.isArray(tournament.matches) ? tournament.matches : [],
      rounds: tournament.rounds,
      tieBreakOrder: tournament.tieBreakOrder,
      unratedTieBreakRating: setting.fallback,
    },
    {
      order: tournament.tieBreakOrder,
      ratings: ratingsFor(players, profiles, setting),
    }
  );
  result.ratingSource = {
    ...setting,
    label: describeRatingSource(setting),
    fallback: setting.fallback || null,
    // True only when an organiser picked a source for this tournament; false means the
    // club default is in force, which the Rules tab states as such.
    chosen: Boolean(tournament && tournament.ratingSource && String(tournament.ratingSource.source || '').trim()),
  };
  return result;
};

module.exports = {
  standingsFor,
  isSwissTournament,
  ratingSettingOf,
  ratingsFor,
  describeRatingSource,
  RATING_SOURCES,
};
