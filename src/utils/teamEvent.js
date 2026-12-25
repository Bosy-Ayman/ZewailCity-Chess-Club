// Team Swiss on the page: the same rules the server pairs with, read back for display.
// A team match is the board rows that share a teamMatchId. Match points are 2 for a win,
// 1 for a draw, 0 for a loss; board points only decide the games. A bye is a win with no
// boards. Nothing here changes an individual Swiss tournament: it only runs when the
// tournament is a team event.

export const TEAM_WIN_POINTS = 2;
export const TEAM_DRAW_POINTS = 1;

const clean = (value) => String(value == null ? '' : value).trim();
const key = (value) => clean(value).toLowerCase();

export const isTeamEvent = (tournament) =>
  Boolean(tournament && (tournament.teamsMode === true || key(tournament.type).includes('team')));

export const boardsPerTeamOf = (tournament) => {
  const value = Number(tournament?.teamSettings?.boardsPerTeam);
  return value > 0 ? value : 3;
};

export const boardsFilled = (team, boardsPerTeam = 3) => {
  const members = Array.isArray(team?.members) ? team.members : [];
  let filled = 0;
  for (let board = 1; board <= boardsPerTeam; board += 1) {
    if (members.some((member) => Number(member.board) === board)) filled += 1;
  }
  return filled;
};

const boardPointsOf = (result) => {
  const value = clean(result).toLowerCase().replace(/\s+/g, '');
  if (value === '1-0' || value === '1-0f') return { white: 1, black: 0, decided: true };
  if (value === '0-1' || value === '0-1f') return { white: 0, black: 1, decided: true };
  if (value === '1/2-1/2' || value === '½-½' || value === 'draw' || value === '0.5-0.5') return { white: 0.5, black: 0.5, decided: true };
  if (value === '0-0') return { white: 0, black: 0, decided: true };
  return { white: 0, black: 0, decided: false };
};

export const groupTeamMatches = (matches) => {
  const groups = new Map();
  (Array.isArray(matches) ? matches : []).forEach((match) => {
    const id = clean(match?.teamMatchId);
    if (!id) return;
    if (!groups.has(id)) {
      groups.set(id, {
        teamMatchId: id,
        round: Number(match.round) || 1,
        teamWhite: clean(match.teamWhite),
        teamBlack: clean(match.teamBlack),
        rows: []
      });
    }
    const group = groups.get(id);
    group.rows.push(match);
    if (!group.teamWhite) group.teamWhite = clean(match.teamWhite);
    if (!group.teamBlack) group.teamBlack = clean(match.teamBlack);
  });
  groups.forEach((group) => {
    group.rows.sort((a, b) => (Number(a.board) || 0) - (Number(b.board) || 0));
  });
  return Array.from(groups.values()).sort((a, b) => a.round - b.round || a.teamMatchId.localeCompare(b.teamMatchId));
};

export const teamMatchScore = (rows) => {
  let white = 0;
  let black = 0;
  let decided = 0;
  (rows || []).forEach((row) => {
    const points = boardPointsOf(row.result);
    if (!points.decided) return;
    white += points.white;
    black += points.black;
    decided += 1;
  });
  const pending = (rows || []).length > decided;
  let winner = '';
  if (!pending && decided) {
    winner = white > black ? 'white' : black > white ? 'black' : 'draw';
  }
  return { white, black, pending, winner };
};

// Standings rows, shaped like the player standings rows the page already renders, so a team
// event reads in the same table with the same columns.
// FIDE scores the pairing-allocated bye as a draw unless the competition says otherwise:
// one match point and half the boards. A competition that scores it as a win gets two match
// points and the full boards.
export const byeScore = (tournament) => {
  const boards = boardsPerTeamOf(tournament);
  if (tournament?.teamSettings?.byeScoresWin === true) return { matchPoints: TEAM_WIN_POINTS, gamePoints: boards };
  return { matchPoints: TEAM_DRAW_POINTS, gamePoints: boards / 2 };
};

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
    case 'WON': return row.wins;
    case 'TPN': return -(row.pairingNumber || 0);
    case 'MPvGP': return row.boardPoints;
    default: return 0;
  }
};

export const teamStandingsRows = (tournament) => {
  const teams = Array.isArray(tournament?.teams) ? tournament.teams : [];
  const matches = Array.isArray(tournament?.matches) ? tournament.matches : [];
  const bye = byeScore(tournament);
  const table = new Map();

  teams.forEach((team) => {
    const teamKey = key(team.name);
    if (!teamKey) return;
    table.set(teamKey, {
      name: clean(team.name),
      captainName: clean(team.captainName),
      members: team.members || [],
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      byes: 0,
      points: 0,
      boardPoints: 0,
      boardPointsAgainst: 0,
      buchholz: 0,
      directEncounter: 0,
      pairingNumber: Number(team.pairingNumber) || 0,
      roundResults: {}
    });
  });

  const faced = new Map();
  groupTeamMatches(matches).forEach((group) => {
    const white = table.get(key(group.teamWhite));
    const black = table.get(key(group.teamBlack));

    if (key(group.teamBlack) === 'bye') {
      if (!white) return;
      white.byes += 1;
      white.points += bye.matchPoints;
      white.boardPoints += bye.gamePoints;
      white.roundResults[group.round] = { value: 'BYE', label: 'Bye: a win, no boards', tone: 'win' };
      return;
    }
    if (!white || !black) return;

    const score = teamMatchScore(group.rows);
    white.boardPoints += score.white;
    white.boardPointsAgainst += score.black;
    black.boardPoints += score.black;
    black.boardPointsAgainst += score.white;
    if (!faced.has(key(white.name))) faced.set(key(white.name), []);
    if (!faced.has(key(black.name))) faced.set(key(black.name), []);
    faced.get(key(white.name)).push(black.name);
    faced.get(key(black.name)).push(white.name);

    if (score.pending) {
      white.roundResults[group.round] = { value: '—', label: 'Not finished', tone: 'pending' };
      black.roundResults[group.round] = { value: '—', label: 'Not finished', tone: 'pending' };
      return;
    }

    white.played += 1;
    black.played += 1;
    const whiteTone = score.winner === 'white' ? 'win' : score.winner === 'draw' ? 'draw' : 'loss';
    const blackTone = score.winner === 'black' ? 'win' : score.winner === 'draw' ? 'draw' : 'loss';
    white.roundResults[group.round] = { value: `${score.white}-${score.black}`, label: `${score.white}-${score.black}`, tone: whiteTone };
    black.roundResults[group.round] = { value: `${score.black}-${score.white}`, label: `${score.black}-${score.white}`, tone: blackTone };

    if (score.winner === 'draw') {
      white.draws += 1;
      black.draws += 1;
      white.points += TEAM_DRAW_POINTS;
      black.points += TEAM_DRAW_POINTS;
      return;
    }
    if (score.winner === 'white') {
      white.wins += 1;
      black.losses += 1;
      white.points += TEAM_WIN_POINTS;
      return;
    }
    black.wins += 1;
    white.losses += 1;
    black.points += TEAM_WIN_POINTS;
  });

  const rows = Array.from(table.values());
  const byName = new Map(rows.map((row) => [key(row.name), row]));
  rows.forEach((row) => {
    const opponents = faced.get(key(row.name)) || [];
    const opponentPoints = opponents
      .map((name) => byName.get(key(name))?.points || 0)
      .sort((a, b) => a - b);
    row.buchholz = opponentPoints.reduce((total, value) => total + value, 0);
    row.buchholzCut1 = opponentPoints.length > 1 ? row.buchholz - opponentPoints[0] : row.buchholz;
    row.buchholzCut2 = opponentPoints.length > 2 ? row.buchholz - opponentPoints[0] - opponentPoints[1] : row.buchholzCut1;
    row.sonnebornBerger = 0;
    const ratings = (row.members || []).map((member) => Number(member.rating) || 0).filter((value) => value > 0);
    row.rating = ratings.length ? Math.round(ratings.reduce((total, value) => total + value, 0) / ratings.length) : 0;
  });

  // Article 14.2 of the club's regulations: match points, then game points, then the result
  // of the match between the tied teams, then matches won, then lots (the TPN order).
  const byPoints = new Map();
  rows.forEach((row) => {
    if (!byPoints.has(row.points)) byPoints.set(row.points, []);
    byPoints.get(row.points).push(row);
  });
  const allGroups = groupTeamMatches(matches);
  byPoints.forEach((group) => {
    const keys = new Set(group.map((row) => key(row.name)));
    group.forEach((row) => {
      let earned = 0;
      allGroups.forEach((matchGroup) => {
        if (key(matchGroup.teamBlack) === 'bye') return;
        if (!keys.has(key(matchGroup.teamWhite)) || !keys.has(key(matchGroup.teamBlack))) return;
        const score = teamMatchScore(matchGroup.rows);
        if (score.pending) return;
        if (key(matchGroup.teamWhite) === key(row.name)) {
          earned += score.winner === 'white' ? TEAM_WIN_POINTS : score.winner === 'draw' ? TEAM_DRAW_POINTS : 0;
        } else {
          earned += score.winner === 'black' ? TEAM_WIN_POINTS : score.winner === 'draw' ? TEAM_DRAW_POINTS : 0;
        }
      });
      row.directEncounter = earned;
    });
  });

  // Match points, then the board points, then the organiser's published tie-break order
  // (Article 13 applies the individual tie-breaks to teams). Teams still level on every
  // criterion share the place instead of being ordered by name.
  const ladder = teamLadder(tournament?.tieBreakOrder);
  const compare = (a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.boardPoints !== a.boardPoints) return b.boardPoints - a.boardPoints;
    for (const code of ladder) {
      const difference = teamValue(code, b) - teamValue(code, a);
      if (difference) return difference;
    }
    return 0;
  };
  const levelOn = (a, b) => compare(a, b) === 0;
  rows.sort((a, b) => compare(a, b) || a.pairingNumber - b.pairingNumber);

  let place = 0;
  return rows.map((row, index) => {
    if (index === 0 || !levelOn(rows[index - 1], row)) place = index + 1;
    return { ...row, rank: place, tied: index + 1 < rows.length ? levelOn(row, rows[index + 1]) : false };
  });
};
