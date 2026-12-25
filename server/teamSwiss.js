// Team Swiss: the pairing, colour and standings rules for a tournament whose entrants are
// teams of three boards. Pure functions only - nothing here touches the database, so the
// rules can be read and tested on their own. The route layer owns storage.
//
// The rules follow FIDE Handbook C.04.6 (Swiss team pairing system, in force from
// 1 February 2026):
//   - Rounds = ceil(log2(teams)): 8 teams 3 rounds, 10 teams 4 rounds.
//   - Match points win 2, draw 1, loss 0 are the primary score; game points (the boards)
//     are the secondary score and decide the individual games only.
//   - The team's colour in a match is the colour of its board 1. Inside the match the
//     boards alternate: board 1 white, board 2 black, board 3 white for the first-named
//     team, and the opponent mirrors.
//   - Colours are allocated by Article 4, not by a fixed rule: each team's colour
//     difference and recent colours decide its preference, and the pairs then run down a
//     priority ladder.
//   - The pairing-allocated bye scores as a draw unless the competition says otherwise.
//   - Board order is fixed by rating when the teams lock; substitutes sit after the boards.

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

const WHITE = 'white';
const BLACK = 'black';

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
// The tournament pairing number (TPN) comes from the average rating of the team's starters,
// the strongest average getting TPN 1. An unrated player counts as zero. Teams level on
// average are separated by lot: the order they were handed in stands in for the draw.
const tpnOrder = (teams, boardsPerTeam = 3) => {
  // The average is over the players who actually take a board, so it follows the tournament's
  // board count rather than a fixed three.
  const boards = Math.max(1, Number(boardsPerTeam) || 3);
  const rated = (teams || []).map((team, index) => {
    const starters = (team.members || [])
      .filter((member) => !member.substitute)
      .slice(0, boards);
    const total = starters.reduce((sum, member) => sum + (Number(member.rating) || 0), 0);
    return { team, index, average: starters.length ? total / starters.length : 0 };
  });
  rated.sort((a, b) => b.average - a.average || a.index - b.index);
  const numbers = new Map();
  rated.forEach((entry, position) => numbers.set(entry.team, position + 1));
  return numbers;
};

const lockBoards = (teams, boardsPerTeam = 3) => {
  const boards = Math.max(1, Number(boardsPerTeam) || 3);
  const numbers = tpnOrder(teams, boards);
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
    return {
      ...team,
      // The pairing number is what breaks a tie between two teams on the same score and what
      // seeds the colour rules, so it has to be stable. It is the average-rating order above;
      // a number already recorded on the team wins, so re-running the lock never reshuffles.
      pairingNumber: Number(team.pairingNumber) || numbers.get(team) || 0,
      members: ordered
    };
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

const averageRating = (members) => {
  const playing = (members || []).filter((member) => !member.substitute && Number(member.board) !== 0);
  const rated = (playing.length ? playing : members || []).map((member) => Number(member.rating) || 0).filter((value) => value > 0);
  if (!rated.length) return 0;
  return rated.reduce((total, value) => total + value, 0) / rated.length;
};

// Bye scoring. C.04.6 scores the pairing-allocated bye as a draw unless the competition
// says otherwise: one match point, and half the boards as game points. A competition that
// scores it as a win gets two match points and the full boards.
const byeScoreFor = (teamSettings = {}) => {
  const boards = Math.max(1, Number(teamSettings.boardsPerTeam) || 3);
  if (teamSettings.byeScoresWin === true) return { matchPoints: WIN_MATCH_POINTS, gamePoints: boards };
  return { matchPoints: DRAW_MATCH_POINTS, gamePoints: boards / 2 };
};

// Which tie-break decides two teams level on match points and game points. Article 13 of
// the FIDE tie-break regulations applies the individual tie-breaks to teams as well, with
// match points (or game points) as the reference score, so the organiser's published order
// is what runs here. Codes the team engine does not know yet (the extended Sonneborn-Berger
// family) are skipped rather than silently treated as equal.
const TEAM_LADDER = ['DE', 'BH-C1', 'BH', 'WIN', 'TPN'];

const teamLadder = (order) => {
  const codes = (Array.isArray(order) ? order : [])
    .map((code) => String(code || '').trim().toUpperCase())
    .filter((code) => ['DE', 'BH', 'BH-C1', 'BH-C2', 'WIN', 'WON', 'TPN', 'MPvGP'].includes(code));
  return codes.length ? codes : TEAM_LADDER;
};

const teamValue = (code, row) => {
  switch (code) {
    case 'DE': return row.directEncounter;
    case 'BH': return row.buchholz;
    case 'BH-C1': return row.buchholzCut1;
    case 'BH-C2': return row.buchholzCut2;
    case 'WIN':
    case 'WON': return row.won;
    case 'TPN': return -(row.pairingNumber || 0);
    case 'MPvGP': return row.boardPoints;
    default: return 0;
  }
};

// Team standings: match points first, then game points (the boards), then Buchholz (the sum
// of the match points of the teams actually faced). A bye adds its bye score and no board
// points of its own, and is left out of Buchholz because there was no opponent.
const teamStandings = (teams, matches, teamSettings = {}) => {
  const table = new Map();
  const byeScore = byeScoreFor(teamSettings);
  (teams || []).forEach((team, index) => {
    const key = nameKey(team.name);
    if (!key) return;
    table.set(key, {
      name: normalizeName(team.name),
      captainName: normalizeName(team.captainName),
      pairingNumber: Number(team.pairingNumber) || index + 1,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      byes: 0,
      matchPoints: 0,
      boardPoints: 0,
      boardPointsAgainst: 0,
      buchholz: 0,
      directEncounter: 0,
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
        white.matchPoints += byeScore.matchPoints;
        white.boardPoints += byeScore.gamePoints;
      }
      return;
    }
    if (!white || !black) return;

    // A team that fields fewer than two players loses the match: the opponent takes two
    // match points and the full boards. No boards were played, so the short team scores
    // nothing on either count.
    const boardsActuallyPlayed = group.rows.filter((row) => Number(row.board) > 0).length;
    if (boardsActuallyPlayed < 2) {
      white.lost += 1;
      black.won += 1;
      black.matchPoints += WIN_MATCH_POINTS;
      black.boardPoints += Math.max(1, Number(teamSettings.boardsPerTeam) || 3);
      white.played += 1;
      black.played += 1;
      return;
    }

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
    const opponentPoints = faced
      .map((name) => byName.get(nameKey(name))?.matchPoints || 0)
      .sort((a, b) => a - b);
    row.buchholz = opponentPoints.reduce((total, value) => total + value, 0);
    // The Cut modifiers drop the weakest match points first, exactly as they do for players.
    row.buchholzCut1 = opponentPoints.length > 1 ? row.buchholz - opponentPoints[0] : row.buchholz;
    row.buchholzCut2 = opponentPoints.length > 2 ? row.buchholz - opponentPoints[0] - opponentPoints[1] : row.buchholzCut1;
  });

  // Article 14.2: match points, then game points, then the result of the match between the
  // tied teams, then the number of matches won, then lots. The direct encounter is counted
  // only inside the group of teams level on match points, which is what the article means.
  const byMatchPoints = new Map();
  rows.forEach((row) => {
    const key = row.matchPoints;
    if (!byMatchPoints.has(key)) byMatchPoints.set(key, []);
    byMatchPoints.get(key).push(row);
  });
  byMatchPoints.forEach((group) => {
    const keys = new Set(group.map((row) => nameKey(row.name)));
    group.forEach((row) => {
      let points = 0;
      groups.forEach((matchGroup) => {
        if (nameKey(matchGroup.teamBlack) === 'bye') return;
        const inGroup = keys.has(nameKey(matchGroup.teamWhite)) && keys.has(nameKey(matchGroup.teamBlack));
        if (!inGroup) return;
        const score = scoreTeamMatch(matchGroup.rows);
        if (score.pending) return;
        if (nameKey(matchGroup.teamWhite) === nameKey(row.name)) {
          points += score.winner === 'white' ? WIN_MATCH_POINTS : score.winner === 'draw' ? DRAW_MATCH_POINTS : 0;
        } else {
          points += score.winner === 'black' ? WIN_MATCH_POINTS : score.winner === 'draw' ? DRAW_MATCH_POINTS : 0;
        }
      });
      row.directEncounter = points;
    });
  });

  // Match points, then the game points the boards earned, then the published tie-break
  // order. Two teams still level on every one of those share a place: the regulations
  // leave that to the drawing of lots (Article 4.2), not to the alphabet.
  const ladder = teamLadder(teamSettings.tieBreakOrder);
  const compare = (a, b) => {
    if (b.matchPoints !== a.matchPoints) return b.matchPoints - a.matchPoints;
    if (b.boardPoints !== a.boardPoints) return b.boardPoints - a.boardPoints;
    for (const code of ladder) {
      const difference = teamValue(code, b) - teamValue(code, a);
      if (difference) return difference;
    }
    return 0;
  };
  const levelOn = (a, b) => compare(a, b) === 0;
  rows.sort((a, b) => compare(a, b) || (a.pairingNumber || 0) - (b.pairingNumber || 0));

  let place = 0;
  return rows.map((row, index) => {
    if (index === 0 || !levelOn(rows[index - 1], row)) place = index + 1;
    return { ...row, rank: place, tied: index + 1 < rows.length ? levelOn(row, rows[index + 1]) : false };
  });
};

const defaultMatchId = () => {
  // eslint-disable-next-line global-require
  const crypto = require('crypto');
  return `tm_${crypto.randomBytes(8).toString('hex')}`;
};

// Inside a match the boards alternate from the team's colour: board 1 is the team's own
// colour, board 2 the other, board 3 the team's own again.
const colourForBoard = (board, teamIsFirstNamed) => {
  const firstNamedWhite = Number(board) % 2 === 1;
  if (teamIsFirstNamed) return firstNamedWhite ? WHITE : BLACK;
  return firstNamedWhite ? BLACK : WHITE;
};

// Every team's colour record from the matches already played: how many whites, how many
// blacks, the colour difference, the colours in order and the round last played.
// A bye has no colour, so it is skipped.
const colourRecords = (matches) => {
  const records = new Map();
  const recordFor = (name) => {
    const key = nameKey(name);
    if (!records.has(key)) {
      records.set(key, { white: 0, black: 0, colours: [], lastRound: 0, lastOpponentColour: null, rounds: [] });
    }
    return records.get(key);
  };
  groupTeamMatches(matches).forEach((group) => {
    if (nameKey(group.teamBlack) === 'bye') return;
    const whiteRecord = recordFor(group.teamWhite);
    const blackRecord = recordFor(group.teamBlack);
    whiteRecord.white += 1;
    whiteRecord.colours.push(WHITE);
    whiteRecord.rounds.push({ round: group.round, colour: WHITE, opponent: group.teamBlack, opponentColour: BLACK });
    whiteRecord.lastRound = Math.max(whiteRecord.lastRound, group.round);
    blackRecord.black += 1;
    blackRecord.colours.push(BLACK);
    blackRecord.rounds.push({ round: group.round, colour: BLACK, opponent: group.teamWhite, opponentColour: WHITE });
    blackRecord.lastRound = Math.max(blackRecord.lastRound, group.round);
  });
  return records;
};

const emptyRecord = { white: 0, black: 0, colours: [], lastRound: 0, rounds: [] };

const colourDifference = (record) => (record?.white || 0) - (record?.black || 0);

// Article 4.3, the type A colour preference: WHITE, BLACK or none.
const colourPreference = (record) => {
  const played = record?.colours?.length || 0;
  if (!played) return null;
  const cd = colourDifference(record);
  const lastTwo = record.colours.slice(-2);
  const hadBlackTwice = lastTwo.length === 2 && lastTwo.every((colour) => colour === BLACK);
  const hadWhiteTwice = lastTwo.length === 2 && lastTwo.every((colour) => colour === WHITE);
  if (cd < -1) return WHITE;
  if ((cd === 0 || cd === -1) && hadBlackTwice) return WHITE;
  if (cd > 1) return BLACK;
  if ((cd === 0 || cd === 1) && hadWhiteTwice) return BLACK;
  return null;
};

const opposite = (colour) => (colour === WHITE ? BLACK : WHITE);

// Article 4.2: the first team of a pair is the one with more match points, then more game
// points, then the lower pairing number.
const firstTeamOfPair = (teamA, teamB, standingsByName) => {
  const a = standingsByName.get(nameKey(teamA));
  const b = standingsByName.get(nameKey(teamB));
  const aMatch = a?.matchPoints || 0;
  const bMatch = b?.matchPoints || 0;
  if (aMatch !== bMatch) return aMatch > bMatch ? teamA : teamB;
  const aGame = a?.boardPoints || 0;
  const bGame = b?.boardPoints || 0;
  if (aGame !== bGame) return aGame > bGame ? teamA : teamB;
  const aNumber = a?.pairingNumber || 0;
  const bNumber = b?.pairingNumber || 0;
  return aNumber <= bNumber ? teamA : teamB;
};

// Article 4.4: the colour of the first team in the pair, walking the priority ladder.
const colourForPair = ({ firstTeam, secondTeam, records, standingsByName, initialColour = WHITE }) => {
  const first = standingsByName.get(nameKey(firstTeam));
  const second = standingsByName.get(nameKey(secondTeam));
  const firstRecord = records.get(nameKey(firstTeam)) || emptyRecord;
  const secondRecord = records.get(nameKey(secondTeam)) || emptyRecord;
  const firstPlayed = (firstRecord.colours || []).length > 0;
  const secondPlayed = (secondRecord.colours || []).length > 0;
  const firstPref = colourPreference(firstRecord);
  const secondPref = colourPreference(secondRecord);

  // (a) neither team has played yet: the first team gets the initial colour if its pairing
  // number is odd, and the opposite colour if it is even.
  if (!firstPlayed && !secondPlayed) {
    const number = Number(first?.pairingNumber) || 0;
    return number % 2 === 1 ? initialColour : opposite(initialColour);
  }

  // (b) only one team has a preference: grant it.
  if (firstPref && !secondPref) return firstPref;
  if (secondPref && !firstPref) return opposite(secondPref);

  // (c) opposite preferences: grant both.
  if (firstPref && secondPref && firstPref !== secondPref) return firstPref;

  // (d) give white to the team with the lower colour difference.
  const firstCd = colourDifference(firstRecord);
  const secondCd = colourDifference(secondRecord);
  if (firstCd !== secondCd) return firstCd < secondCd ? WHITE : BLACK;

  // (e) alternate to the most recent match in which one team had white and the other black.
  const findMostRecent = (record, wantedOpponentColour) => {
    const rounds = (record?.rounds || []).slice().sort((a, b) => b.round - a.round);
    const hit = rounds.find((entry) => entry.opponentColour === wantedOpponentColour);
    return hit || null;
  };
  const firstAgainstBlack = findMostRecent(firstRecord, BLACK);
  const secondAgainstBlack = findMostRecent(secondRecord, BLACK);
  const firstAgainstWhite = findMostRecent(firstRecord, WHITE);
  const secondAgainstWhite = findMostRecent(secondRecord, WHITE);
  const candidates = [];
  if (firstAgainstBlack) candidates.push({ colour: WHITE, round: firstAgainstBlack.round });
  if (secondAgainstBlack) candidates.push({ colour: BLACK, round: secondAgainstBlack.round });
  if (firstAgainstWhite) candidates.push({ colour: BLACK, round: firstAgainstWhite.round });
  if (secondAgainstWhite) candidates.push({ colour: WHITE, round: secondAgainstWhite.round });
  if (candidates.length) {
    candidates.sort((a, b) => b.round - a.round);
    return candidates[0].colour;
  }

  // (f) grant the first team's preference.
  if (firstPref) return firstPref;

  // (g) alternate the first team's colour from its last played round.
  if (firstPlayed) return opposite(firstRecord.colours[firstRecord.colours.length - 1]);

  // (h) alternate the other team's colour from its last played round.
  if (secondPlayed) return secondRecord.colours[secondRecord.colours.length - 1];

  return initialColour;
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
const generateTeamRound = ({ teams, matches, round, boardsPerTeam = 3, teamSettings = {}, makeTeamMatchId = defaultMatchId } = {}) => {
  const boards = Math.max(1, Number(boardsPerTeam) || 3);
  const standings = teamStandings(teams, matches, { ...teamSettings, boardsPerTeam: boards });
  const standingsByName = new Map(standings.map((row) => [nameKey(row.name), row]));
  const opponentsByTeam = new Map();
  standings.forEach((row) => {
    opponentsByTeam.set(nameKey(row.name), (row.opponents || []).map(nameKey));
  });
  const records = colourRecords(matches);
  const initialColour = teamSettings.initialColour === BLACK ? BLACK : WHITE;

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
  const colours = [];

  pairs.forEach(([teamA, teamB]) => {
    const teamMatchId = makeTeamMatchId();
    const firstTeam = firstTeamOfPair(teamA, teamB, standingsByName);
    const secondTeam = nameKey(firstTeam) === nameKey(teamA) ? teamB : teamA;
    const firstColour = colourForPair({ firstTeam, secondTeam, records, standingsByName, initialColour });
    // The team that plays white is the team whose board 1 is white; the other team's board 1
    // is black. Boards then alternate inside the match.
    const whiteTeamName = firstColour === WHITE ? firstTeam : secondTeam;
    const blackTeamName = nameKey(whiteTeamName) === nameKey(firstTeam) ? secondTeam : firstTeam;
    const whiteTeam = byName.get(nameKey(whiteTeamName));
    const blackTeam = byName.get(nameKey(blackTeamName));
    colours.push({ teamMatchId, round: Number(round) || 1, whiteTeam: normalizeName(whiteTeamName), blackTeam: normalizeName(blackTeamName) });

    for (let board = 1; board <= boards; board += 1) {
      // Boards alternate inside the match: board 1 white, board 2 black, board 3 white for
      // the team that has white on board 1. The other team mirrors.
      const whiteSide = board % 2 === 1 ? whiteTeam : blackTeam;
      const blackSide = board % 2 === 1 ? blackTeam : whiteTeam;
      const whitePlayer = boardAt(whiteSide, board);
      const blackPlayer = boardAt(blackSide, board);
      if (!whitePlayer || !blackPlayer) continue; // an unfilled board is simply not played
      rows.push({
        round: Number(round) || 1,
        teamMatchId,
        board,
        teamWhite: normalizeName(whiteTeamName),
        teamBlack: normalizeName(blackTeamName),
        white: normalizeName(whitePlayer.name),
        black: normalizeName(blackPlayer.name),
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

  return { rows, byeTeam, colours };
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
  colourForBoard,
  colourDifference,
  colourPreference,
  firstTeamOfPair,
  colourForPair,
  byeScoreFor
};
