// The season table exists twice: once in the browser, which draws it, and once on the
// server, which freezes the top three when a season closes. If the two ever disagree the
// site would show one champion and announce another. This pins them together: the same
// fixtures go through both, and every row must come out identical.
//
// The browser's copy is an ES module, so it is read as source and evaluated here rather
// than required. That keeps the test honest: it runs the file that ships, not a copy.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const server = require('./chessHubSeasonStandings');

const loadBrowserStandings = () => {
  const file = path.join(__dirname, '..', 'src', 'utils', 'chessHubStandings.js');
  const source = fs.readFileSync(file, 'utf8').replace(/^export /gm, '');
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', `${source}\nmodule.exports = { buildSeasonStandings };`)(mod, mod.exports);
  return mod.exports.buildSeasonStandings;
};

const tournaments = [
  {
    slug: 'night-1',
    name: 'Thursday Tournament',
    startsAt: '2026-10-08T19:00:00.000Z',
    results: [
      { place: 1, username: 'abdelwhab_hamdi', memberName: 'abdelwhab hamdi', memberProfileId: 'p1', points: 39, memberAvatarUrl: 'a.png' },
      { place: 2, username: 'ousama_mohammed', memberName: '', points: 31 },
      { place: 3, username: 'gmmazen_1', memberName: '', points: 28 },
      { place: null, username: 'unranked_player', memberName: '', points: null }
    ]
  },
  {
    slug: 'night-2',
    name: 'Friday Tournament',
    startsAt: '2026-10-09T19:00:00.000Z',
    results: [
      { place: 1, username: 'gmmazen_1', memberName: '', points: 30 },
      { place: 1, username: 'ousama_mohammed', memberName: '', points: 30 },
      { place: 3, username: 'abdelwhab_hamdi', memberName: 'abdelwhab hamdi', memberProfileId: 'p1', points: 22 }
    ]
  }
];

const clubTallies = [
  { memberProfileId: 'p1', memberName: 'abdelwhab hamdi', username: 'abdelwhab_hamdi', games: 6, wins: 4, points: 4.5 },
  { memberProfileId: 'p9', memberName: 'Nour-Eldin Mohamed Abdelrazek', username: 'nour', games: 3, wins: 1, points: 1.25 }
];

test('the server and the browser build the same season table', () => {
  const browser = loadBrowserStandings();
  const fromBrowser = browser(tournaments, clubTallies);
  const fromServer = server.buildSeasonStandings(tournaments, clubTallies);

  const shape = (rows) => rows.map((row) => ({
    key: row.key,
    username: row.username,
    memberName: row.memberName,
    points: row.points,
    wins: row.wins,
    tournaments: row.tournaments,
    bestPlace: row.bestPlace,
    clubPoints: row.clubPoints || 0,
    seasonPlace: row.seasonPlace
  }));

  assert.deepStrictEqual(shape(fromServer), shape(fromBrowser));
});

test('the top three is the first three of that table, in order', () => {
  const standings = server.buildSeasonStandings(tournaments, clubTallies);
  const top = server.seasonTopThree(standings);
  assert.strictEqual(top.length, 3);
  assert.deepStrictEqual(top.map((row) => row.place), [1, 2, 3]);
  assert.deepStrictEqual(top.map((row) => row.key), standings.slice(0, 3).map((row) => row.key));
});

test('a club game joins the member it belongs to, never a handle that looks the same', () => {
  const standings = server.buildSeasonStandings(tournaments, clubTallies);
  const member = standings.find((row) => row.key === 'm:p1');
  assert.ok(member, 'the member row exists');
  assert.strictEqual(member.clubPoints, 4.5);
  // 39 + 22 from the two nights, plus 4.5 from club games.
  assert.strictEqual(member.points, 65.5);
  const nourelDin = standings.find((row) => row.key === 'm:p9');
  assert.ok(nourelDin, 'a member with only club games still appears');
  assert.strictEqual(nourelDin.points, 1.25);
});

test('an unranked row adds a night but no win and no place', () => {
  const standings = server.buildSeasonStandings(tournaments, clubTallies);
  const unranked = standings.find((row) => row.key === 'u:unranked_player');
  assert.ok(unranked, 'the unranked player is in the table');
  assert.strictEqual(unranked.tournaments, 1);
  assert.strictEqual(unranked.wins, 0);
  assert.strictEqual(unranked.bestPlace, null);
  assert.strictEqual(unranked.points, 0);
});

// A handle with no member behind it is still a person with a name: the one the account
// holder published on Chess.com. The table carries it, the frozen top three keeps it,
// and the handle stays beside it so the player can be found on Chess.com.
test('a handle with no member keeps the name Chess.com publishes, and its handle', () => {
  const named = [{
    slug: 'night-3',
    name: 'Saturday Tournament',
    startsAt: '2026-10-10T19:00:00.000Z',
    results: [
      { place: 1, username: 'gmmazen_1', memberName: '', chessComName: 'Mazen Ayman', points: 25 },
      { place: 2, username: 'abdelwhab_hamdi', memberName: 'abdelwhab hamdi', chessComName: 'Abdelwahab Gaber', memberProfileId: 'p1', points: 20 }
    ]
  }];
  const standings = server.buildSeasonStandings(named, []);
  const unlinked = standings.find((row) => row.key === 'u:gmmazen_1');
  assert.strictEqual(unlinked.chessComName, 'Mazen Ayman');
  assert.strictEqual(unlinked.memberName, '');
  assert.strictEqual(unlinked.username, 'gmmazen_1');
  // A member's own name is never replaced by the Chess.com one.
  const member = standings.find((row) => row.key === 'm:p1');
  assert.strictEqual(member.memberName, 'abdelwhab hamdi');
  const top = server.seasonTopThree(standings);
  assert.strictEqual(top[0].chessComName, 'Mazen Ayman');
  assert.strictEqual(top[0].username, 'gmmazen_1');
});
