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

// Only individual Swiss tournaments get a standings block: knockout brackets are decided
// on the board, and a team event is ranked by teamSwiss.teamStandings.
const standingsFor = (tournament) => {
  if (!isSwissTournament(tournament) || isTeamSwiss(tournament)) return null;
  const players = Array.isArray(tournament.playersList)
    ? tournament.playersList
    : (Array.isArray(tournament.players) ? tournament.players : []);
  if (!players.length) return null;
  const result = computeStandings(
    {
      playersList: players,
      matches: Array.isArray(tournament.matches) ? tournament.matches : [],
      rounds: tournament.rounds,
      tieBreakOrder: tournament.tieBreakOrder,
    },
    { order: tournament.tieBreakOrder }
  );
  return result;
};

module.exports = { standingsFor, isSwissTournament };
