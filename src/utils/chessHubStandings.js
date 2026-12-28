// Shared Chess Hub standings maths.
//
// The Season table and a single player's page both read the standings the site
// already stores, so both call these functions instead of each keeping a copy. That
// is what stops the two pages from ever disagreeing about a player's points.

// Standings map to a stable display order without inventing information: rows that
// Chess.com did not rank (place === null) stay unranked, at the end, in API order.
export const rankRows = (results) =>
  (results || [])
    .filter((row) => row && row.username)
    .map((row, index) => ({ ...row, _index: index }))
    .sort((a, b) => {
      const ap = Number.isFinite(Number(a.place)) ? Number(a.place) : Number.POSITIVE_INFINITY;
      const bp = Number.isFinite(Number(b.place)) ? Number(b.place) : Number.POSITIVE_INFINITY;
      if (ap !== bp) return ap - bp;
      return a._index - b._index;
    });

export const hasPoints = (row) => row.points !== null && row.points !== undefined;

// A linked member is the real person, so they are keyed by profile id. A raw Chess.com
// handle is only a handle, so it is keyed by the handle itself and never merged into a
// member just because the names look alike.
export const playerKeyOf = (row) =>
  row && row.memberProfileId
    ? `m:${row.memberProfileId}`
    : `u:${String((row && row.username) || "").toLowerCase()}`;

export const playerPath = (key) => `/chesshub/player/${encodeURIComponent(key)}`;

// Where a person's chess lives: their profile section for a linked member, and the
// standalone player page only for a Chess.com handle with no member behind it.
export const memberChessPath = (memberProfileId) => `/profile?id=${encodeURIComponent(memberProfileId)}#chess`;

export const playerHref = (row) =>
  (row && row.memberProfileId ? memberChessPath(row.memberProfileId) : playerPath(playerKeyOf(row)));

export const playerDisplayName = (entry) => (entry && (entry.memberName || entry.chessComName || entry.username)) || "";

// The handle a person plays under, shown beside their name so a reader can still find
// them on Chess.com. Empty when the name already is the handle.
export const playerHandle = (entry) => {
  const handle = String((entry && entry.username) || "").trim();
  if (!handle) return "";
  return handle.toLowerCase() === playerDisplayName(entry).toLowerCase() ? "" : handle;
};

// A handle or a hyphenated tournament name is one long word to CSS, so a narrow
// screen would break it in the middle. A zero-width space after each separator
// gives it a natural place to wrap instead, and the text still reads as one word.
export const breakableText = (value) => String(value || "").replace(/([_.\-\/])/g, "$1\u200B");

// A member-vs-member club game scores on the same scale as a tournament game: a rated
// win is one point and a rated draw half; an unrated friendly is worth half of that.
// The server computes the tally (it is the only place that sees the rated flag of every
// stored game), so this file only adds the number it is given.
export const CLUB_GAME_POINTS = { ratedWin: 1, ratedDraw: 0.5, unratedWin: 0.5, unratedDraw: 0.25 };

const blankEntry = (key, row) => ({
  key,
  username: row.username,
  memberName: row.memberName,
  // The name Chess.com publishes for a handle with no member behind it.
  chessComName: row.chessComName || "",
  memberProfileId: row.memberProfileId || null,
  avatarUrl: row.memberAvatarUrl || "",
  chessComAvatarUrl: row.memberChessComAvatarUrl || "",
  rapidRating: row.memberRapidRating || null,
  blitzRating: row.memberBlitzRating || null,
  bulletRating: row.memberBulletRating || null,
  usernameSource: row.memberUsernameSource || "",
  tournaments: 0,
  points: 0,
  hasPoints: false,
  wins: 0,
  bestPlace: null,
  clubGames: 0,
  clubWins: 0,
  clubPoints: 0,
  played: []
});

// One entry per player across every completed tournament, with the tournaments they
// played listed underneath so a player page needs no second source. Club games (a
// second argument) add their own tally, so a member whose chess happens on a Tuesday
// night with a friend still appears in the season table.
export const buildSeasonStandings = (completed, clubTallies) => {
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
        entry.memberName = row.memberName;
      }
      if (!entry.memberName && !entry.chessComName && row.chessComName) entry.chessComName = row.chessComName;
      // The face and the provenance follow the member row, wherever it appears.
      if (!entry.avatarUrl && row.memberAvatarUrl) entry.avatarUrl = row.memberAvatarUrl;
      if (!entry.chessComAvatarUrl && row.memberChessComAvatarUrl) entry.chessComAvatarUrl = row.memberChessComAvatarUrl;
      if (!entry.rapidRating && row.memberRapidRating) entry.rapidRating = row.memberRapidRating;
      if (!entry.blitzRating && row.memberBlitzRating) entry.blitzRating = row.memberBlitzRating;
      if (!entry.bulletRating && row.memberBulletRating) entry.bulletRating = row.memberBulletRating;
      if (row.memberUsernameSource === "admin") entry.usernameSource = "admin";
      else if (row.memberUsernameSource && !entry.usernameSource) entry.usernameSource = row.memberUsernameSource;
      entry.played.push({
        slug: tournament.slug,
        name: tournament.name,
        startsAt: tournament.startsAt,
        place: Number.isFinite(place) && place >= 1 ? place : null,
        points: hasPoints(row) ? Number(row.points) || 0 : null
      });
      players.set(key, entry);
    }
  }

  // Club games join by member profile id: a handle alone is not a person, and the
  // club games are only ever recorded between members, so there is nothing to merge.
  for (const tally of clubTallies || []) {
    const memberProfileId = tally && tally.memberProfileId;
    if (!memberProfileId) continue;
    const key = `m:${memberProfileId}`;
    const entry = players.get(key) || blankEntry(key, {
      username: tally.username,
      memberName: tally.memberName,
      memberProfileId,
      memberAvatarUrl: "",
      memberChessComAvatarUrl: ""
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
  for (const entry of standings) {
    entry.played.sort((a, b) => new Date(b.startsAt || 0) - new Date(a.startsAt || 0));
  }
  return standings;
};
