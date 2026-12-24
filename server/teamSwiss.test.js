const test = require('node:test');
const assert = require('node:assert/strict');
const {
  roundsForTeams,
  colourDifference,
  colourPreference,
  colourForPair,
  firstTeamOfPair,
  byeScoreFor,
  lockBoards,
  boardsFilled,
  scoreTeamMatch,
  groupTeamMatches,
  teamStandings,
  generateTeamRound,
  colourForBoard
} = require('./teamSwiss');

const team = (name, players) => ({
  name,
  captainName: players[0]?.name || '',
  members: players.map(([playerName, rating]) => ({ name: playerName, rating, email: `${playerName.replace(/\s+/g, '.').toLowerCase()}@x.edu.eg` }))
});

const TEAMS = [
  team('Giza Gambiteers', [['Omar Hafez', 1900], ['Ahmed Gamal', 1700], ['Farah Ahmed', 1500]]),
  team('Nile Knights', [['abdelwhab hamdi', 1950], ['Mohamed Ghrabawy', 1600], ['Ahmed Mohamed Elkodairy', 1400]]),
  team('Delta Dragons', [['Abdelrahman Mohamed', 1850], ['Omar Ezz', 1750], ['Hanen yasser ebrahim', 1450]]),
  team('Sinai Scholars', [['Ahmed Ayman Ahmed', 1800], ['Youssef Tarek', 1650], ['Osama Shams', 1300]])
];

const EXTRA = [
  team('Alexandria Aces', [['Kamel Ahmed Mohamed', 1880], ['Ammar Abdelaziz', 1720], ['Khaled Elsayed', 1480]]),
  team('Luxor Lancers', [['Mohamed Emam', 1870], ['Ahmed Fawzy', 1680], ['hazem sailam', 1420]]),
  team('Aswan Arrows', [['Moataz Maged', 1830], ['Ahmed Khaled', 1610], ['Mohamed Eslam', 1380]]),
  team('Port Said Pawns', [['Hassan khairy', 1790], ['Amr Mohamed Ethamsa', 1580], ['Mohsen Waheed', 1350]])
];

const TEN = [...TEAMS, ...EXTRA, team('Tanta Titans', [['Makarios Mofid', 1760], ['Youssef El-Batesh', 1560], ['Ahmed Matar', 1340]]), team('Mansoura Mates', [['Mohamed Tamer', 1740], ['Ahmed Amr Abu Alwafa', 1540], ['Arwa Ali Fathey', 1320]])];
const NINE = [...TEAMS, ...EXTRA, team('Tanta Titans', [['Makarios Mofid', 1760], ['Youssef El-Batesh', 1560], ['Ahmed Matar', 1340]])];

test('rounds follow ceil(log2(teams))', () => {
  assert.equal(roundsForTeams(8), 3);
  assert.equal(roundsForTeams(10), 4);
  assert.equal(roundsForTeams(9), 4);
  assert.equal(roundsForTeams(2), 1);
  assert.equal(roundsForTeams(1), 1);
  assert.equal(roundsForTeams(16), 4);
});

test('board order is fixed by rating and substitutes stay off the boards', () => {
  const locked = lockBoards([
    { name: 'Mixed', members: [
      { name: 'Low', rating: 1200 },
      { name: 'Sub', rating: 2000, substitute: true },
      { name: 'High', rating: 1900 },
      { name: 'Mid', rating: 1500 }
    ] }
  ], 3);
  assert.deepEqual(locked[0].members.map((member) => [member.name, member.board, Boolean(member.substitute)]), [
    ['High', 1, false],
    ['Mid', 2, false],
    ['Low', 3, false],
    ['Sub', 0, true]
  ]);
  assert.equal(boardsFilled(locked[0], 3), 3);
});

test('colours come from the first-named team, boards 1 and 3 white', () => {
  assert.equal(colourForBoard(1, true), 'white');
  assert.equal(colourForBoard(2, true), 'black');
  assert.equal(colourForBoard(3, true), 'white');
  assert.equal(colourForBoard(1, false), 'black');
});

test('a team match scores its boards and turns them into match points', () => {
  const rows = [
    { teamMatchId: 'm1', round: 1, board: 1, teamWhite: 'A', teamBlack: 'B', result: '1-0' },
    { teamMatchId: 'm1', round: 1, board: 2, teamWhite: 'A', teamBlack: 'B', result: '0-1' },
    { teamMatchId: 'm1', round: 1, board: 3, teamWhite: 'A', teamBlack: 'B', result: '1/2-1/2' }
  ];
  const score = scoreTeamMatch(rows);
  assert.equal(score.boardWhite, 1.5);
  assert.equal(score.boardBlack, 1.5);
  assert.equal(score.winner, 'draw');
  assert.equal(score.pending, false);

  const standings = teamStandings([{ name: 'A' }, { name: 'B' }], rows);
  assert.deepEqual(standings.map((row) => [row.name, row.matchPoints, row.boardPoints]), [
    ['A', 1, 1.5],
    ['B', 1, 1.5]
  ]);
});

test('an unfinished board leaves the team match pending and scores nobody', () => {
  const rows = [
    { teamMatchId: 'm1', round: 1, board: 1, teamWhite: 'A', teamBlack: 'B', result: '1-0' },
    { teamMatchId: 'm1', round: 1, board: 2, teamWhite: 'A', teamBlack: 'B', result: 'Pending' },
    { teamMatchId: 'm1', round: 1, board: 3, teamWhite: 'A', teamBlack: 'B', result: 'Pending' }
  ];
  const standings = teamStandings([{ name: 'A' }, { name: 'B' }], rows);
  assert.deepEqual(standings.map((row) => [row.name, row.matchPoints, row.played]), [['A', 0, 0], ['B', 0, 0]]);
});

test('a bye scores as a draw by default, and as a win when the competition says so', () => {
  const rows = [
    { teamMatchId: 'b1', round: 1, board: 0, teamWhite: 'A', teamBlack: 'BYE', white: 'A', black: 'BYE', result: '1-0' }
  ];
  const byDefault = teamStandings([{ name: 'A' }, { name: 'B' }], rows, { boardsPerTeam: 3 });
  const a = byDefault.find((row) => row.name === 'A');
  assert.equal(a.matchPoints, 1);
  assert.equal(a.boardPoints, 1.5);
  assert.equal(a.byes, 1);
  assert.equal(a.buchholz, 0);

  const asWin = teamStandings([{ name: 'A' }, { name: 'B' }], rows, { boardsPerTeam: 3, byeScoresWin: true });
  const b = asWin.find((row) => row.name === 'A');
  assert.equal(b.matchPoints, 2);
  assert.equal(b.boardPoints, 3);
  assert.deepEqual(byeScoreFor({ boardsPerTeam: 3 }), { matchPoints: 1, gamePoints: 1.5 });
  assert.deepEqual(byeScoreFor({ boardsPerTeam: 3, byeScoresWin: true }), { matchPoints: 2, gamePoints: 3 });
});

test('the colour preference follows the colour difference and the last two colours', () => {
  assert.equal(colourDifference({ white: 2, black: 0 }), 2);
  assert.equal(colourPreference({ white: 2, black: 0, colours: ['white', 'white'] }), 'black');
  assert.equal(colourPreference({ white: 0, black: 2, colours: ['black', 'black'] }), 'white');
  assert.equal(colourPreference({ white: 1, black: 1, colours: ['white', 'black'] }), null);
  assert.equal(colourPreference({ white: 0, black: 2, colours: ['black', 'black'] }), 'white');
  assert.equal(colourPreference({ white: 2, black: 0, colours: ['white', 'white'] }), 'black');
  // CD 0 and both recent games black: prefers white.
  assert.equal(colourPreference({ white: 1, black: 1, colours: ['black', 'black'] }), 'white');
  // CD 0 and both recent games white: prefers black.
  assert.equal(colourPreference({ white: 1, black: 1, colours: ['white', 'white'] }), 'black');
  assert.equal(colourPreference({ white: 0, black: 0, colours: [] }), null);
});

test('the first team of a pair is the one with more match points, then game points, then the lower pairing number', () => {
  const standings = new Map([
    ['alpha', { name: 'Alpha', matchPoints: 4, boardPoints: 5, pairingNumber: 3 }],
    ['beta', { name: 'Beta', matchPoints: 2, boardPoints: 6, pairingNumber: 1 }],
    ['gamma', { name: 'Gamma', matchPoints: 2, boardPoints: 6, pairingNumber: 2 }]
  ]);
  assert.equal(firstTeamOfPair('Alpha', 'Beta', standings), 'Alpha');
  assert.equal(firstTeamOfPair('Beta', 'Gamma', standings), 'Beta');
});

test('colour ladder: two teams that have not played get the initial colour by pairing number', () => {
  const standings = new Map([
    ['one', { name: 'One', matchPoints: 0, boardPoints: 0, pairingNumber: 1 }],
    ['two', { name: 'Two', matchPoints: 0, boardPoints: 0, pairingNumber: 2 }]
  ]);
  const records = new Map();
  // Odd pairing number takes the initial colour, even takes the opposite.
  assert.equal(colourForPair({ firstTeam: 'One', secondTeam: 'Two', records, standingsByName: standings, initialColour: 'white' }), 'white');
  assert.equal(colourForPair({ firstTeam: 'Two', secondTeam: 'One', records, standingsByName: standings, initialColour: 'white' }), 'black');
  assert.equal(colourForPair({ firstTeam: 'One', secondTeam: 'Two', records, standingsByName: standings, initialColour: 'black' }), 'black');
});

test('colour ladder: one preference is granted, opposite preferences are both granted', () => {
  const standings = new Map([
    ['a', { name: 'A', matchPoints: 2, boardPoints: 3, pairingNumber: 1 }],
    ['b', { name: 'B', matchPoints: 2, boardPoints: 3, pairingNumber: 2 }]
  ]);
  // A wants white (two blacks, CD -2), B has no preference.
  const records = new Map([
    ['a', { white: 0, black: 2, colours: ['black', 'black'], rounds: [{ round: 1, colour: 'black', opponent: 'B', opponentColour: 'white' }, { round: 2, colour: 'black', opponent: 'C', opponentColour: 'white' }] }],
    ['b', { white: 1, black: 1, colours: ['white', 'black'], rounds: [] }]
  ]);
  assert.equal(colourForPair({ firstTeam: 'B', secondTeam: 'A', records, standingsByName: standings }), 'black');

  // A wants white, B wants black: both granted, the first team is A, so A is white.
  const oppositeRecords = new Map([
    ['a', { white: 0, black: 2, colours: ['black', 'black'], rounds: [] }],
    ['b', { white: 2, black: 0, colours: ['white', 'white'], rounds: [] }]
  ]);
  assert.equal(colourForPair({ firstTeam: 'A', secondTeam: 'B', records: oppositeRecords, standingsByName: standings }), 'white');
});

test('colour ladder: the lower colour difference gets white', () => {
  const standings = new Map([
    ['a', { name: 'A', matchPoints: 2, boardPoints: 3, pairingNumber: 1 }],
    ['b', { name: 'B', matchPoints: 2, boardPoints: 3, pairingNumber: 2 }]
  ]);
  // Neither has a type A preference (CD 0 with mixed last colours, CD -1 with mixed), so the
  // lower colour difference decides.
  const records = new Map([
    ['a', { white: 1, black: 1, colours: ['white', 'black'], rounds: [] }],
    ['b', { white: 1, black: 2, colours: ['black', 'white', 'black'], rounds: [] }]
  ]);
  assert.equal(colourForPair({ firstTeam: 'A', secondTeam: 'B', records, standingsByName: standings }), 'black');
});

test('8 teams pair into 4 team matches of 3 boards, with no bye', () => {
  const locked = lockBoards([...TEAMS, ...EXTRA], 3);
  let counter = 0;
  const { rows, byeTeam } = generateTeamRound({ teams: locked, matches: [], round: 1, boardsPerTeam: 3, teamSettings: { boardsPerTeam: 3 }, makeTeamMatchId: () => `tm${counter += 1}` });
  assert.equal(byeTeam, null);
  assert.equal(rows.length, 12);
  const groups = groupTeamMatches(rows);
  assert.equal(groups.length, 4);
  groups.forEach((group) => assert.equal(group.rows.length, 3));
  const first = groups[0];
  assert.deepEqual(first.rows.map((row) => row.board), [1, 2, 3]);
  assert.equal(first.rows[0].white, first.rows[0].white);
  // Round 1 with nobody having played yet: strongest average rating first, so the top two
  // teams meet on boards 1 to 3.
  assert.equal(first.rows[0].teamWhite, 'Giza Gambiteers');
  assert.equal(first.rows[0].teamBlack, 'Alexandria Aces');
  assert.deepEqual(first.rows.map((row) => row.board), [1, 2, 3]);
  // The first-named team is white on boards 1 and 3, black on board 2.
  assert.equal(first.rows[0].white, 'Omar Hafez');
  assert.equal(first.rows[1].white, 'Ammar Abdelaziz');
  assert.equal(first.rows[2].white, 'Farah Ahmed');
});

test('10 teams make 5 team matches and 4 rounds', () => {
  const locked = lockBoards(TEN, 3);
  let counter = 0;
  const { rows, byeTeam } = generateTeamRound({ teams: locked, matches: [], round: 1, boardsPerTeam: 3, teamSettings: { boardsPerTeam: 3 }, makeTeamMatchId: () => `tm${counter += 1}` });
  assert.equal(byeTeam, null);
  assert.equal(groupTeamMatches(rows).length, 5);
  assert.equal(roundsForTeams(10), 4);
});

test('9 teams give one bye, and the bye team takes no boards', () => {
  const locked = lockBoards(NINE, 3);
  let counter = 0;
  const { rows, byeTeam } = generateTeamRound({ teams: locked, matches: [], round: 1, boardsPerTeam: 3, teamSettings: { boardsPerTeam: 3 }, makeTeamMatchId: () => `tm${counter += 1}` });
  assert.ok(byeTeam);
  const groups = groupTeamMatches(rows);
  assert.equal(groups.length, 5);
  const byeGroup = groups.find((group) => group.teamBlack === 'BYE');
  assert.equal(byeGroup.rows.length, 1);
  assert.equal(byeGroup.rows[0].board, 0);
  assert.equal(groups.filter((group) => group.teamBlack !== 'BYE').length, 4);
});

test('nobody is paired twice, and the bye rotates to a team that has not had one', () => {
  let teams = lockBoards(NINE, 3);
  let matches = [];
  let counter = 0;
  const byes = [];
  for (let round = 1; round <= 4; round += 1) {
    const result = generateTeamRound({ teams, matches, round, boardsPerTeam: 3, teamSettings: { boardsPerTeam: 3 }, makeTeamMatchId: () => `tm${counter += 1}` });
    byes.push(result.byeTeam);
    matches = matches.concat(result.rows);
  }
  assert.equal(new Set(byes).size, byes.length, `byes repeated: ${byes.join(', ')}`);
  const seen = new Set();
  groupTeamMatches(matches).forEach((group) => {
    if (group.teamBlack === 'BYE') return;
    const key = [group.round, [group.teamWhite, group.teamBlack].sort().join('|')].join(':');
    assert.equal(seen.has(key), false, `rematch in round ${group.round}`);
    seen.add(key);
  });
});

test('standings order by match points, then board points, then Buchholz', () => {
  const teams = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
  const matches = [
    { teamMatchId: 'r1a', round: 1, board: 1, teamWhite: 'A', teamBlack: 'B', result: '1-0' },
    { teamMatchId: 'r1a', round: 1, board: 2, teamWhite: 'A', teamBlack: 'B', result: '1-0' },
    { teamMatchId: 'r1a', round: 1, board: 3, teamWhite: 'A', teamBlack: 'B', result: '1-0' },
    { teamMatchId: 'r1b', round: 1, board: 0, teamWhite: 'C', teamBlack: 'BYE', white: 'C', black: 'BYE', result: '1-0' }
  ];
  const standings = teamStandings(teams, matches);
  assert.deepEqual(standings.map((row) => [row.rank, row.name, row.matchPoints]), [
    [1, 'A', 2],
    [2, 'C', 1],
    [3, 'B', 0]
  ]);
  assert.equal(standings[0].boardPoints, 3);
  // The bye scores as a draw by default: one match point and half the boards.
  assert.equal(standings[1].boardPoints, 1.5);
  assert.equal(standings[0].buchholz, 0);
});

test('pairing numbers come from the average rating of the three starters, unrated counted as zero', () => {
  const locked = lockBoards([
    { name: 'Weak', members: [{ name: 'W1', rating: 1200 }, { name: 'W2', rating: 1100 }, { name: 'W3', rating: 1000 }] },
    { name: 'Strong', members: [{ name: 'S1', rating: 2000 }, { name: 'S2', rating: 1900 }, { name: 'S3', rating: 1800 }] },
    { name: 'Unrated', members: [{ name: 'U1' }, { name: 'U2' }, { name: 'U3' }] }
  ], 3);
  const numbers = Object.fromEntries(locked.map((team) => [team.name, team.pairingNumber]));
  assert.equal(numbers.Strong, 1);
  assert.equal(numbers.Weak, 2);
  assert.equal(numbers.Unrated, 3);
});

test('a team that fields fewer than two players loses the match and the opponent takes the boards', () => {
  const teams = [{ name: 'Short' }, { name: 'Full' }];
  const matches = [
    { teamMatchId: 'x1', round: 1, board: 1, teamWhite: 'Short', teamBlack: 'Full', result: '1-0' }
  ];
  const standings = teamStandings(teams, matches, { boardsPerTeam: 3 });
  const short = standings.find((row) => row.name === 'Short');
  const full = standings.find((row) => row.name === 'Full');
  assert.equal(full.matchPoints, 2);
  assert.equal(full.boardPoints, 3);
  assert.equal(short.matchPoints, 0);
  assert.equal(short.boardPoints, 0);
});

// ---- The board count is the tournament's, not a fixed three ----

test('a four-board tournament ranks teams by the average of their four starters', () => {
  const locked = lockBoards([
    // Three strong starters and a weak fourth: best on three boards, second best on four.
    { name: 'Top three', members: [{ name: 'A', rating: 2000 }, { name: 'B', rating: 1900 }, { name: 'C', rating: 1800 }, { name: 'D', rating: 400 }] },
    // Even but solid: second on three boards, best on four.
    { name: 'Solid four', members: [{ name: 'E', rating: 1600 }, { name: 'F', rating: 1600 }, { name: 'G', rating: 1600 }, { name: 'H', rating: 1600 }] }
  ], 4);
  const numbers = Object.fromEntries(locked.map((team) => [team.name, team.pairingNumber]));
  assert.equal(numbers['Solid four'], 1, 'four starters of 1600 average 1600, above 1525');
  assert.equal(numbers['Top three'], 2);
  assert.deepEqual(locked.find((team) => team.name === 'Solid four').members.map((m) => m.board), [1, 2, 3, 4]);
});

test('a round on four boards draws four boards per team match', () => {
  const teams = lockBoards([
    { name: 'Alpha', members: [{ name: 'A1', rating: 2000 }, { name: 'A2', rating: 1900 }, { name: 'A3', rating: 1800 }, { name: 'A4', rating: 1700 }] },
    { name: 'Beta', members: [{ name: 'B1', rating: 1950 }, { name: 'B2', rating: 1850 }, { name: 'B3', rating: 1750 }, { name: 'B4', rating: 1650 }] }
  ], 4);
  const { rows } = generateTeamRound({ teams, matches: [], round: 1, boardsPerTeam: 4, teamSettings: { boardsPerTeam: 4 } });
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((row) => row.board).sort((a, b) => a - b), [1, 2, 3, 4]);
});

test('the bye is worth the tournament\'s board count, not three', () => {
  assert.deepEqual(byeScoreFor({ boardsPerTeam: 4 }), { matchPoints: 1, gamePoints: 2 });
  assert.deepEqual(byeScoreFor({ boardsPerTeam: 4, byeScoresWin: true }), { matchPoints: 2, gamePoints: 4 });
  assert.deepEqual(byeScoreFor({ boardsPerTeam: 5, byeScoresWin: true }), { matchPoints: 2, gamePoints: 5 });
});
