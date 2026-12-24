// Team Swiss: the pairing and standings rules for a tournament whose entrants are teams
// of three boards. Pure functions only - nothing here touches the database, so the rules
// can be read and tested on their own. The route layer owns storage.
//
// Rules the club settled:
//   - Rounds = ceil(log2(teams)): 8 teams 3 rounds, 10 teams 4 rounds.
//   - Match points win 2, draw 1, loss 0. Board points decide the individual games only.
//   - An odd number of teams means one team sits out each round: +2 match points, counted
//     as a win, no boards created, nobody marked absent.
//   - Board order is fixed by rating when the teams lock; substitutes sit after the boards.
//   - Colours come from the first-named team (FIDE): boards 1 and 3 white for it, board 2 black.

// The tournament type value. A team event is still a Swiss event: same document, same
// rounds, same pages. The type is what the create form writes and what the team pairing
// checks before it runs.
const TEAM_TYPE = 'Team Swiss';
const isTeamSwiss = (tournament) => {
  if (!tournament) return false;
  if (tournament.teamsMode === true) return true;
  return String(tournament.type || '').trim().toLowerCase() === TEAM_TYPE.toLowerCase();
};

const WIN_MATCH_POINTS = 2;
const DRAW_MATCH_POINTS = 1;
const BYE = 'BYE';

const normalizeName = (value) => String(value == null ? '' : value).trim();
const nameKey = (value) => normalizeName(value).toLowerCase();

const roundsForTeams = (teamCount) => {
  const count = Number(teamCount) || 0;
  if (count < 2) return 1;
  return Math.max(1, Math.ceil(Math.log2(count)));
};

// Board order: strongest player board 1, then down. Ties fall back to the name so two
// runs over the same roster always produce the same order. Substitutes never take a board
// unless a board is empty; they keep their place at the end.
const lockBoards = (teams, boardsPerTeam = 3) => {
  const boards = Math.max(1, Number(boardsPerTeam) || 3);
  return (teams || []).map((team) => {
    const members = (team.members || []).map((member) => ({ ...member }));
    const playing = members
      .filter((member) => !member.substitute)
      .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || normalizeName(a.name).localeCompare(normalizeName(b.name)));
    const subs = members
      .filter((member) => member.substitute)
      .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || normalizeName(a.name).localeCompare(normalizeName(b.name)));
    const ordered = [];
    for (let i = 0; i < boards; i += 1) {
      const player = playing[i] || subs.shift();
      if (!player) continue;
      ordered.push({ ...player, substitute: Boolean(playing[i] ? false : true), board: i + 1 });
    }
    subs.forEach((member) => ordered.push({ ...member, substitute: true, board: 0 }));
    return { ...team, members: ordered };
  });
};

const boardAt = (team, board) => {
  const members = team?.members || [];
  return members.find((member) => Number(member.board) === Number(board)) || null;
};

const boardsFilled = (team, boardsPerTeam = 3) => {
  let filled = 0;
  for (let board = 1; board <= boardsPerTeam; board += 1) {
    if (boardAt(team, board)) filled += 1;
  }
  return filled;
};

// A board's result as points for white and for black. Forfeits follow the existing Swiss
// convention: 1-0F white wins, 0-1F black wins, 0-0 double forfeit scores nobody.
const boardPoints = (result) => {
  const value = String(result == null ? '' : result).trim().toLowerCase().replace(/\s+/g, '');
  if (value === '1-0' || value === '1-0f') return { white: 1, black: 0, decided: true };
  if (value === '0-1' || value === '0-1f') return { white: 0, black: 1, decided: true };
  if (value === '1/2-1/2' || value === '½-½' || value === 'draw' || value === '0.5-0.5') return { white: 0.5, black: 0.5, decided: true };
  if (value === '0-0') return { white: 0, black: 0, decided: true };
  return { white: 0, black: 0, decided: false };
};

const isByeRow = (match) => nameKey(match?.black) === 'bye' || nameKey(match?.teamBlack) === 'bye';

// One team match: the board rows that share a teamMatchId.
const scoreTeamMatch = (rows) => {
  const decided = [];
  let boardWhite = 0;
  let boardBlack = 0;
  (rows || []).forEach((row) => {
    const points = boardPoints(row.result);
    if (!points.decided) return;
    boardWhite += points.white;
    boardBlack += points.black;
    decided.push(row);
  });
  const totalBoards = (rows || []).length;
  const pending = (rows || []).length > decided.length;
  let winner = '';
  if (!pending && decided.length) {
    if (boardWhite > boardBlack) winner = 'white';
    else if (boardBlack > boardWhite) winner = 'black';
    else winner = 'draw';
  }
  return { boardWhite, boardBlack, pending, winner, boards: totalBoards, decidedBoards: decided.length };
};

const matchPointsFor = (winner) => {
  if (winner === 'white' || winner === 'black') return { winner: WIN_MATCH_POINTS, loser: 0 };
  if (winner === 'draw') return { winner: DRAW_MATCH_POINTS, loser: DRAW_MATCH_POINTS };
  return { winner: 0, loser: 0 };
};

// Group the flat match rows into team matches, keyed by teamMatchId, keeping round order.
const groupTeamMatches = (matches) => {
  const groups = new Map();
  (matches || []).forEach((match) => {
    const key = normalizeName(match?.teamMatchId);
    if (!key) return;
    if (!groups.has(key)) {
      groups.set(key, {
        teamMatchId: key,
        round: Number(match.round) || 1,
        teamWhite: normalizeName(match.teamWhite),
        teamBlack: normalizeName(match.teamBlack),
        rows: []
      });
    }
    const group = groups.get(key);
    group.rows.push(match);
    if (!group.teamWhite && match.teamWhite) group.teamWhite = normalizeName(match.teamWhite);
    if (!group.teamBlack && match.teamBlack) group.teamBlack = normalizeName(match.teamBlack);
  });
  groups.forEach((group) => {
    group.rows.sort((a, b) => (Number(a.board) || 0) - (Number(b.board) || 0));
  });
  return Array.from(groups.values()).sort((a, b) => a.round - b.round || a.teamMatchId.localeCompare(b.teamMatchId));
};

// Team standings: match points first, then board points, then Buchholz (the sum of the
// match points of the teams actually faced). A bye adds match points and no board points,
// and is left out of Buchholz because there was no opponent.
const averageRating = (members) => {
  const playing = (members || []).filter((member) => !member.substitute && Number(member.board) !== 0);
  const rated = (playing.length ? playing : members || []).map((member) => Number(member.rating) || 0).filter((value) => value > 0);
  if (!rated.length) return 0;
  return rated.reduce((total, value) => total + value, 0) / rated.length;
};

const teamStandings = (teams, matches) => {
  const table = new Map();
  (teams || []).forEach((team) => {
    const key = nameKey(team.name);
    if (!key) return;
    table.set(key, {
      name: normalizeName(team.name),
      captainName: normalizeName(team.captainName),
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      byes: 0,
      matchPoints: 0,
      boardPoints: 0,
      boardPointsAgainst: 0,
      buchholz: 0,
      opponents: [],
      // Used only as the last tie-break: before anyone has played, it is what puts the
      // stronger teams at the top of round 1, so the first round is 1 v 2, 3 v 4 and so on.
      rating: averageRating(team.members),
      members: team.members || []
    });
  });

  const groups = groupTeamMatches(matches);
  const opponentsOf = new Map();

  groups.forEach((group) => {
    const white = table.get(nameKey(group.teamWhite));
    const black = table.get(nameKey(group.teamBlack));

    if (nameKey(group.teamBlack) === 'bye') {
      if (white) {
        white.byes += 1;
        white.matchPoints += WIN_MATCH_POINTS;
      }
      return;
    }
    if (!white || !black) return;

    const score = scoreTeamMatch(group.rows);
    white.boardPoints += score.boardWhite;
    white.boardPointsAgainst += score.boardBlack;
    black.boardPoints += score.boardBlack;
    black.boardPointsAgainst += score.boardWhite;

    if (!opponentsOf.has(nameKey(white.name))) opponentsOf.set(nameKey(white.name), []);
    if (!opponentsOf.has(nameKey(black.name))) opponentsOf.set(nameKey(black.name), []);
    opponentsOf.get(nameKey(white.name)).push(black.name);
    opponentsOf.get(nameKey(black.name)).push(white.name);

    if (score.pending) return; // an unfinished match scores nobody yet

    white.played += 1;
    black.played += 1;
    if (score.winner === 'draw') {
      white.drawn += 1;
      black.drawn += 1;
      white.matchPoints += DRAW_MATCH_POINTS;
      black.matchPoints += DRAW_MATCH_POINTS;
      return;
    }
    if (score.winner === 'white') {
      white.won += 1;
      black.lost += 1;
      white.matchPoints += WIN_MATCH_POINTS;
      return;
    }
    black.won += 1;
    white.lost += 1;
    black.matchPoints += WIN_MATCH_POINTS;
  });

  const rows = Array.from(table.values());
  const byName = new Map(rows.map((row) => [nameKey(row.name), row]));
  rows.forEach((row) => {
    const faced = opponentsOf.get(nameKey(row.name)) || [];
    row.opponents = faced.slice();
    row.buchholz = faced.reduce((total, name) => total + (byName.get(nameKey(name))?.matchPoints || 0), 0);
  });

  rows.sort((a, b) =>
    b.matchPoints - a.matchPoints ||
    b.boardPoints - a.boardPoints ||
    b.buchholz - a.buchholz ||
    b.rating - a.rating ||
    normalizeName(a.name).localeCompare(normalizeName(b.name)));

  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
};

const defaultMatchId = () => {
  // eslint-disable-next-line global-require
  const crypto = require('crypto');
  return `tm_${crypto.randomBytes(8).toString('hex')}`;
};

// Colours from the first-named team: boards 1 and 3 white for it, board 2 black.
const colourForBoard = (board, teamIsFirstNamed) => {
  const firstNamedWhite = Number(board) % 2 === 1;
  if (teamIsFirstNamed) return firstNamedWhite ? 'white' : 'black';
  return firstNamedWhite ? 'black' : 'white';
};

// The team that takes the bye: the lowest-ranked team that has not had one yet, and if
// every team has had one, the lowest-ranked team.
const chooseByeTeam = (standings) => {
  for (let i = standings.length - 1; i >= 0; i -= 1) {
    if (!standings[i].byes) return standings[i].name;
  }
  return standings.length ? standings[standings.length - 1].name : null;
};

// Pair teams top-down within the standings order, avoiding a rematch. A single pass of
// adjacent swaps is enough for the sizes this event runs at, and the last resort allows a
// rematch rather than leaving a team unpaired.
const pairTeams = (orderedNames, opponentsByTeam) => {
  const remaining = orderedNames.slice();
  const pairs = [];
  while (remaining.length >= 2) {
    const first = remaining.shift();
    let pickedIndex = remaining.findIndex((candidate) => !(opponentsByTeam.get(nameKey(first)) || []).includes(nameKey(candidate)));
    if (pickedIndex === -1) pickedIndex = 0;
    const second = remaining.splice(pickedIndex, 1)[0];
    pairs.push([first, second]);
  }
  return pairs;
};

// Build one round of team matches. `teams` is the roster list, `matches` every match row
// already stored for this tournament. Returns the rows to append plus the bye team.
const generateTeamRound = ({ teams, matches, round, boardsPerTeam = 3, makeTeamMatchId = defaultMatchId } = {}) => {
  const boards = Math.max(1, Number(boardsPerTeam) || 3);
  const standings = teamStandings(teams, matches);
  const opponentsByTeam = new Map();
  standings.forEach((row) => {
    opponentsByTeam.set(nameKey(row.name), (row.opponents || []).map(nameKey));
  });

  const orderedNames = standings.map((row) => row.name);
  let byeTeam = null;
  if (orderedNames.length % 2 !== 0) {
    byeTeam = chooseByeTeam(standings);
    const index = orderedNames.findIndex((name) => nameKey(name) === nameKey(byeTeam));
    if (index !== -1) orderedNames.splice(index, 1);
  }

  const pairs = pairTeams(orderedNames, opponentsByTeam);
  const byName = new Map((teams || []).map((team) => [nameKey(team.name), team]));
  const rows = [];

  pairs.forEach(([firstName, secondName]) => {
    const teamMatchId = makeTeamMatchId();
    const first = byName.get(nameKey(firstName));
    const second = byName.get(nameKey(secondName));
    for (let board = 1; board <= boards; board += 1) {
      const firstPlayer = boardAt(first, board);
      const secondPlayer = boardAt(second, board);
      if (!firstPlayer || !secondPlayer) continue; // an unfilled board is simply not played
      const colour = colourForBoard(board, true);
      rows.push({
        round: Number(round) || 1,
        teamMatchId,
        board,
        teamWhite: normalizeName(firstName),
        teamBlack: normalizeName(secondName),
        white: colour === 'white' ? normalizeName(firstPlayer.name) : normalizeName(secondPlayer.name),
        black: colour === 'white' ? normalizeName(secondPlayer.name) : normalizeName(firstPlayer.name),
        result: 'Pending'
      });
    }
  });

  if (byeTeam) {
    rows.push({
      round: Number(round) || 1,
      teamMatchId: makeTeamMatchId(),
      board: 0,
      teamWhite: normalizeName(byeTeam),
      teamBlack: BYE,
      white: normalizeName(byeTeam),
      black: BYE,
      result: '1-0'
    });
  }

  return { rows, byeTeam };
};

module.exports = {
  TEAM_TYPE,
  isTeamSwiss,
  BYE,
  WIN_MATCH_POINTS,
  DRAW_MATCH_POINTS,
  roundsForTeams,
  lockBoards,
  boardAt,
  boardsFilled,
  boardPoints,
  scoreTeamMatch,
  groupTeamMatches,
  teamStandings,
  generateTeamRound,
  colourForBoard
};
