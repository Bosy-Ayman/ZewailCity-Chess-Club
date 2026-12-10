// Chess Hub domain helpers for chess.com club tournaments, their results and
// featured games. Pure functions only - the mongoose model and routes live in
// server.js, following this project's convention of separating tested logic.

const { stripStudentIdFromName } = require('./emailDelivery');

// Public fields are either what the Chess.com sync last brought in (syncedName,
// syncedTimeClass, ...) or an admin override with precedence.
const resolvePublicTournamentData = (doc) => ({
  name: doc.nameOverride || doc.syncedName || '',
  description: doc.description || doc.syncedDescription || '',
  timeClass: doc.timeClassOverride || doc.syncedTimeClass || '',
  timeControl: doc.timeControlOverride || doc.syncedTimeControl || '',
  startsAt: doc.startsAtOverride || doc.syncedStartsAt || null,
  finishesAt: doc.finishesAtOverride || doc.syncedFinishesAt || null,
  sourceUrl: doc.sourceUrl || ''
});

// Admin-editable status wins; otherwise the synced status is re-evaluated against
// the clock in case the last sync went stale.
const computeHubStatus = (doc, now = new Date()) => {
  if (doc.statusOverride) return String(doc.statusOverride).trim().toLowerCase();
  const startsAt = doc.startsAtOverride || doc.syncedStartsAt;
  const finishesAt = doc.finishesAtOverride || doc.syncedFinishesAt;
  if (finishesAt && now > new Date(finishesAt)) return 'completed';
  if (startsAt && now < new Date(startsAt)) return 'upcoming';
  return String(doc.syncedStatus || 'unknown');
};

// Parses an admin-entered standings list such as:
//   1. hikaru 12.5
//   2 Maghreb_Chess 11 · negotiable whitespace, optional ordinal and dashes.
const parseManualStandingsText = (text) => (Array.isArray(text) ? text : String(text || ''))
  .split(/\r?\n/)
  .map((row) => row.trim())
  .filter(Boolean)
  .map((row) => {
    const match = row.match(/^(?:\d+\s*[-.):\]]\s*)?([A-Za-z0-9_-]{2,40})\s+(?:[-–]?\s*)?(\d+(?:\.\d+)?)\s*(.*)$/);
    if (!match) return null;
    return {
      username: match[1].trim(),
      points: Number(match[2]) || 0,
      note: match[3] ? match[3].replace(/^[-–—·]\s*/, '').trim() : ''
    };
  })
  .filter(Boolean)
  .map((row, index) => ({ place: index + 1, username: row.username, points: row.points, note: row.note }));

// Links results rows to registered members through their stored chess.com username.
const linkResultsToMembers = (results, memberDocs) => {
  const byUsername = new Map(
    (Array.isArray(memberDocs) ? memberDocs : [])
      .map((m) => [String(m.chessComUsername || '').trim().toLowerCase(), m])
      .filter(([username]) => username)
  );
  return (Array.isArray(results) ? results : []).map((row) => {
    const member = byUsername.get(String(row.username || '').trim().toLowerCase());
    if (!member) return { ...row, memberEmail: '', memberName: '' };
    return {
      ...row,
      memberEmail: String(member.email || '').trim().toLowerCase(),
      memberName: stripStudentIdFromName(member.name || '')
    };
  });
};

// Automatic results arrive with a Chess.com username and nothing else, so a row the
// manual paths never touched has no member behind it. This fills the member fields
// from the member's linked Chess.com account. Emails stay admin-only: a row keeps a
// memberEmail it already carried and never gains one here.
const linkStandingsToMembers = (rows, memberDocs) => {
  const byUsername = new Map();
  for (const member of Array.isArray(memberDocs) ? memberDocs : []) {
    const username = String((member && member.chessComUsername) || '').trim().toLowerCase();
    if (username && !byUsername.has(username)) byUsername.set(username, member);
  }
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const username = String((row && row.username) || '').trim().toLowerCase();
    const member = username ? byUsername.get(username) : null;
    if (!member) return row;
    const linked = {
      ...row,
      memberName: stripStudentIdFromName(member.name || '') || row.memberName || ''
    };
    if ('memberEmail' in row) linked.memberEmail = String(member.email || '').trim().toLowerCase();
    if (member._id) linked.memberProfileId = String(member._id);
    return linked;
  });
};

// Merge helper: manual results are the authoritative display when they cover a
// place; auto rows fill the remaining places underneath.
const buildPublicStandings = (doc) => {
  const manual = Array.isArray(doc.manualResults) ? doc.manualResults.filter((r) => r && r.username) : [];
  const auto = Array.isArray(doc.autoResults) ? doc.autoResults.filter((r) => r && r.username) : [];
  if (manual.length === 0) return auto;
  const manualPlaces = new Set(manual.map((r) => Number(r.place)).filter(Number.isFinite));
  const fill = auto.filter((r) => !manualPlaces.has(Number(r.place)));
  return [...manual, ...fill].sort((a, b) => (Number(a.place) || 999) - (Number(b.place) || 999));
};

// The PGN of a candidate game carries the [Tournament "..."] header that chess.com
// fills in for tournament games - exactly how featured games are matched to a hub
// tournament without any private data.
const extractPgnHeader = (pgn, header) => {
  const match = String(pgn || '').match(new RegExp(`\\[${header}\\s+"([^"]*)"\\]`));
  return match ? match[1] : '';
};

const toChessComGameUrl = (headerValue) => {
  const value = String(headerValue || '').trim();
  if (!value) return '';
  // PGN Link headers point at the live page; https://www.chess.com/game/live/<id>
  // is the canonical public page.
  const match = value.match(/live\/(\d+)/);
  return match ? `https://www.chess.com/game/live/${match[1]}` : value;
};

const toGameCandidate = (game) => {
  const pgn = String(game?.pgn || '');
  if (!pgn) return null;
  const white = extractPgnHeader(pgn, 'White') || String(game?.white || '');
  const black = extractPgnHeader(pgn, 'Black') || String(game?.black || '');
  const whiteElo = Number(extractPgnHeader(pgn, 'WhiteElo')) || null;
  const blackElo = Number(extractPgnHeader(pgn, 'BlackElo')) || null;
  const result = extractPgnHeader(pgn, 'Result') || ' * ';
  const endTime = Number(game?.end_time) || null;
  // The archive entry's own url is the canonical public page; the PGN Link header is
  // a fallback for PGNs pasted without a full game object (live#r=<id> fragment).
  const canonicalUrl = String(game?.url || '').trim();
  const url = canonicalUrl || toChessComGameUrl(extractPgnHeader(pgn, 'Link'));
  return {
    url,
    pgn,
    white,
    black,
    whiteElo,
    blackElo,
    result: String(result).trim(),
    endTime,
    tournamentUrlHeader: extractPgnHeader(pgn, 'Tournament')
  };
};

// Filters archive payloads (pub/player/{user}/games/{Y}/{M} responses) down to the
// games that belong to one tournament url-ID.
const extractTournamentGamesFromArchive = (archiveData, urlId) => {
  const expected = String(urlId || '');
  return (Array.isArray(archiveData?.games) ? archiveData.games : [])
    .map(toGameCandidate)
    .filter(Boolean)
    .filter((game) => {
      const header = String(game.tournamentUrlHeader || '');
      return expected && new RegExp(`(?:^|/)${expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(header);
    });
};

// Heuristic "best game" scoring for featured-game candidates. This is a display
// suggestion only — it never changes results, standings, or what an admin picks.
// Components:
//   - decisive result beats a draw (checkmate finish scores highest)
//   - longer, eventful games score higher than 8-move trades
//   - upsets: a lower-rated player beating a clearly higher-rated one
//   - rated games count for more than unrated ones
const scoreGameCandidate = (game) => {
  if (!game || !game.pgn) return { score: 0, reasons: [] };
  const pgn = String(game.pgn);
  const result = String(game.result || '').trim();
  const reasons = [];
  let score = 0;

  const moves = (pgn.match(/\d+\./g) || []).length;
  if (moves >= 30) { score += 20; reasons.push('long game'); }
  else if (moves >= 18) { score += 12; reasons.push('full-length game'); }
  else if (moves >= 8) { score += 5; }

  const whiteWon = result === '1-0';
  const blackWon = result === '0-1';
  if (whiteWon || blackWon) {
    score += 20;
    reasons.push('decisive result');
    // A game that ended on the board with a mate ends its movetext with "#".
    const movetext = pgn.slice(pgn.lastIndexOf(']') + 1).trim();
    if (/#[^#]*$/.test(movetext.replace(/(1-0|0-1)\s*$/, '').trim())) {
      score += 10;
      reasons.push('checkmate finish');
    }
  } else if (result === '1/2-1/2') {
    score += 6;
    reasons.push('hard-fought draw');
  }

  const whiteElo = Number(game.whiteElo) || null;
  const blackElo = Number(game.blackElo) || null;
  const bothRated = whiteElo && blackElo;
  if (bothRated) {
    score += 5;
    const gap = Math.abs(whiteElo - blackElo);
    if (gap >= 100) {
      const favouriteLost = (whiteElo > blackElo && blackWon) || (blackElo > whiteElo && whiteWon);
      if (favouriteLost) {
        score += Math.min(25, Math.round(gap / 20));
        reasons.push(`upset (${gap} rating gap)`);
      }
    }
    if (/time_control|TimeControl/.test(pgn)) score += 0;
  }

  return { score, reasons };
};

// Deriving a member's achievements from published hub tournaments: the manual
// results are authoritative, auto rows fill in the remaining places. Only top-3
// placements count as reportable achievements. XP is intentionally not touched.
const deriveMemberAchievements = (tournaments, email) => {
  const targetEmail = String(email || '').trim().toLowerCase();
  const achievements = [];
  for (const tournament of Array.isArray(tournaments) ? tournaments : []) {
    if (!tournament?.published) continue;
    const standings = buildPublicStandings(tournament);
    const own = standings.find((row) => String(row.memberEmail || '').trim().toLowerCase() === targetEmail);
    if (!own || !(Number(own.place) >= 1 && Number(own.place) <= 3)) continue;
    achievements.push({
      tournamentSlug: tournament.slug || '',
      tournamentName: resolvePublicTournamentData(tournament).name,
      place: Number(own.place),
      points: Number(own.points) || 0,
      timeClass: resolvePublicTournamentData(tournament).timeClass,
      date: tournament.finishesAt || tournament.startsAt || null,
      featuredGame: Boolean(tournament.featuredGame?.pgn)
    });
  }
  return achievements.sort((a, b) => (a.place || 9) - (b.place || 9))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
};

module.exports = {
  resolvePublicTournamentData,
  computeHubStatus,
  parseManualStandingsText,
  linkResultsToMembers,
  linkStandingsToMembers,
  buildPublicStandings,
  extractPgnHeader,
  toChessComGameUrl,
  toGameCandidate,
  extractTournamentGamesFromArchive,
  scoreGameCandidate,
  deriveMemberAchievements
};
