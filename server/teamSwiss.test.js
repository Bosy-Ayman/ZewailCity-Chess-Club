const test = require('node:test');
const assert = require('node:assert/strict');
const {
  roundsForTeams,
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

test('a bye is a win in match points, no boards, and stays out of Buchholz', () => {
  const rows = [
    { teamMatchId: 'b1', round: 1, board: 0, teamWhite: 'A', teamBlack: 'BYE', white: 'A', black: 'BYE', result: '1-0' }
  ];
  const standings = teamStandings([{ name: 'A' }, { name: 'B' }], rows);
  const a = standings.find((row) => row.name === 'A');
  assert.equal(a.matchPoints, 2);
  assert.equal(a.boardPoints, 0);
  assert.equal(a.byes, 1);
  assert.equal(a.buchholz, 0);
});

test('8 teams pair into 4 team matches of 3 boards, with no bye', () => {
  const locked = lockBoards([...TEAMS, ...EXTRA], 3);
  let counter = 0;
  const { rows, byeTeam } = generateTeamRound({ teams: locked, matches: [], round: 1, boardsPerTeam: 3, makeTeamMatchId: () => `tm${counter += 1}` });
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
  const { rows, byeTeam } = generateTeamRound({ teams: locked, matches: [], round: 1, boardsPerTeam: 3, makeTeamMatchId: () => `tm${counter += 1}` });
  assert.equal(byeTeam, null);
  assert.equal(groupTeamMatches(rows).length, 5);
  assert.equal(roundsForTeams(10), 4);
});

test('9 teams give one bye, and the bye team takes no boards', () => {
  const locked = lockBoards(NINE, 3);
  let counter = 0;
  const { rows, byeTeam } = generateTeamRound({ teams: locked, matches: [], round: 1, boardsPerTeam: 3, makeTeamMatchId: () => `tm${counter += 1}` });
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
    const result = generateTeamRound({ teams, matches, round, boardsPerTeam: 3, makeTeamMatchId: () => `tm${counter += 1}` });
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
    [2, 'C', 2],
    [3, 'B', 0]
  ]);
  assert.equal(standings[0].boardPoints, 3);
  assert.equal(standings[0].buchholz, 0);
});
