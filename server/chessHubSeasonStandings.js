// The season table, computed on the server.
//
// The page builds the same table in the browser from the same two inputs, but closing a
// season has to freeze the top three without trusting what a browser posts back, so the
// arithmetic has to exist here too. The rules are the ones the page uses and they must
// stay identical: points are the sum of the Chess.com standings for every tournament in
// the season plus the club-game points earned inside it, and the order is points, wins,
// tournaments, best place, then the handle.
//
// `server/chessHubSeasonStandings.test.js` pins this against the browser's own numbers,
// so a change to one side fails the suite instead of quietly disagreeing on the site.

const playerKeyOf = (row) =>
  row && row.memberProfileId ? `m:${row.memberProfileId}` : `u:${String((row && row.username) || '').toLowerCase()}`;

const rankRows = (results) =>
  (results || [])
    .filter((row) => row && row.username)
    .map((row, index) => ({ ...row, _index: index }))
    .sort((a, b) => {
      const ap = Number.isFinite(Number(a.place)) ? Number(a.place) : Number.POSITIVE_INFINITY;
      const bp = Number.isFinite(Number(b.place)) ? Number(b.place) : Number.POSITIVE_INFINITY;
      if (ap !== bp) return ap - bp;
      return a._index - b._index;
    });

const hasPoints = (row) => row.points !== null && row.points !== undefined;

const blankEntry = (key, row) => ({
  key,
  username: row.username || '',
  memberName: row.memberName || '',
  // The name Chess.com publishes for a handle with no member behind it. It is a real
  // name the account holder wrote, not a guess at who the player is.
  chessComName: row.chessComName || '',
  memberProfileId: row.memberProfileId || null,
  avatarUrl: row.memberAvatarUrl || '',
  points: 0,
  hasPoints: false,
  tournaments: 0,
  wins: 0,
  bestPlace: null,
  clubGames: 0,
  clubWins: 0,
  clubPoints: 0
});

// Tournaments and club tallies in, one ordered table out.
const buildSeasonStandings = (completed, clubTallies) => {
  const players = new Map();

  for (const tournament of completed || []) {
    for (const row of rankRows(tournament.results)) {
      const key = playerKeyOf(row);
      const entry = players.get(key) || blankEntry(key, row);
      entry.tournaments += 1;
      if (hasPoints(row)) {
        entry.points += Number(row.points) || 0;
        entry.hasPoints = true;
      }
      const place = Number(row.place);
      if (Number.isFinite(place) && place >= 1) {
        if (place === 1) entry.wins += 1;
        entry.bestPlace = entry.bestPlace === null ? place : Math.min(entry.bestPlace, place);
      }
      if (!entry.memberProfileId && row.memberProfileId) {
        entry.memberProfileId = row.memberProfileId;
        entry.memberName = row.memberName || '';
      }
      if (!entry.memberName && !entry.chessComName && row.chessComName) entry.chessComName = row.chessComName;
      if (!entry.avatarUrl && row.memberAvatarUrl) entry.avatarUrl = row.memberAvatarUrl;
      players.set(key, entry);
    }
  }

  // Club games join by member profile id: a handle alone is not a person, and club games
  // are only ever recorded between members.
  for (const tally of clubTallies || []) {
    const memberProfileId = tally && tally.memberProfileId;
    if (!memberProfileId) continue;
    const key = `m:${memberProfileId}`;
    const entry = players.get(key) || blankEntry(key, {
      username: tally.username,
      memberName: tally.memberName,
      memberProfileId,
      memberAvatarUrl: ''
    });
    entry.clubGames = Number(tally.games) || 0;
    entry.clubWins = Number(tally.wins) || 0;
    entry.clubPoints = Number(tally.points) || 0;
    if (entry.clubPoints > 0) {
      entry.points += entry.clubPoints;
      entry.hasPoints = true;
    }
    players.set(key, entry);
  }

  const standings = [...players.values()].sort((a, b) =>
    b.points - a.points ||
    b.wins - a.wins ||
    b.tournaments - a.tournaments ||
    (a.bestPlace === null ? 999 : a.bestPlace) - (b.bestPlace === null ? 999 : b.bestPlace) ||
    String(a.username).localeCompare(String(b.username))
  );
  standings.forEach((entry, index) => { entry.seasonPlace = index + 1; });
  return standings;
};

// The three that go into the record and the picture.
const seasonTopThree = (standings) =>
  (standings || []).slice(0, 3).map((entry, index) => ({
    place: index + 1,
    key: entry.key,
    username: entry.username || '',
    memberName: entry.memberName || '',
    chessComName: entry.chessComName || '',
    memberProfileId: entry.memberProfileId || '',
    avatarUrl: entry.avatarUrl || '',
    points: entry.hasPoints ? entry.points : 0,
    wins: entry.wins || 0,
    tournaments: entry.tournaments || 0
  }));

module.exports = { buildSeasonStandings, seasonTopThree, playerKeyOf };
