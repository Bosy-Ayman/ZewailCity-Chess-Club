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
// Chess.com names the same tournament two ways: the API path we store
// ("saturdays-tournament-31238462") and the id inside the game's PGN header
// (".../redirect-to/31238462"). Matching only the stored form silently found nothing for
// every tournament registered by slug, so both forms are accepted, each as a whole id at
// the end of the header rather than a loose substring.
// Exported so the admin diagnostics can print the exact ids being compared, instead of a
// zero match leaving the committee to guess what was looked for.
const tournamentIdForms = (urlId) => {
  const raw = String(urlId || '').trim();
  const numeric = (raw.match(/(\d+)$/) || [])[1] || '';
  return [...new Set([raw, numeric].filter(Boolean))];
};

const tournamentIdPatterns = (urlId) => tournamentIdForms(urlId)
  .map((id) => new RegExp(`(?:^|[/-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));

// Whether one PGN [Tournament "..."] header belongs to the given stored tournament id.
const matchesTournamentId = (header, urlId) => {
  const value = String(header || '');
  if (!value) return false;
  return tournamentIdPatterns(urlId).some((pattern) => pattern.test(value));
};

const extractTournamentGamesFromArchive = (archiveData, urlId) => {
  if (!tournamentIdForms(urlId).length) return [];
  return (Array.isArray(archiveData?.games) ? archiveData.games : [])
    .map(toGameCandidate)
    .filter(Boolean)
    .filter((game) => matchesTournamentId(game.tournamentUrlHeader, urlId));
};

// Heuristic "best game" scoring for featured-game candidates. This is a display
// suggestion only — it never changes results, standings, or what an admin picks.
// Components:
//   - decisive result beats a draw (checkmate finish scores highest)
//   - longer, eventful games score higher than 8-move trades
//   - rating gaps: a lower-rated player beating a clearly higher-rated one (profile
//     ratings; club arena games are unrated)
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
        reasons.push(`rating gap (${gap} points)`);
      }
    }
    if (/time_control|TimeControl/.test(pgn)) score += 0;
  }

  return { score, reasons };
};

// --- Automatic featured-game pick -------------------------------------------------
// There is no chess engine here, so nothing claims a game is "best". The pick is a
// stated rule over facts the PGN already carries:
//   * the game must have a decisive result (1-0 or 0-1); draws are never picked,
//   * the game must last at least 20 moves, so an early blunder is not a highlight,
//   * among the games that pass those two, the highest scoreGameCandidate wins,
//     which favours a checkmate finish, a longer game and a large rating gap.
// Everything the pick used is returned as plain signals so the interface can name
// them instead of pretending to know which game was prettiest.

const MOVE_TOKENS = /\d+\.{1,3}/g;

// Bare SAN moves from a PGN movetext: comments (clock annotations included),
// variations, move numbers and the result token are removed.
const parsePgnMoves = (pgn) => {
  const text = String(pgn || '');
  const movetext = text.includes('\n\n') ? text.slice(text.indexOf('\n\n') + 2) : text;
  return movetext
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(MOVE_TOKENS, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token && !['1-0', '0-1', '1/2-1/2', '*'].includes(token));
};

const FEATURED_PICK_RULE = 'a decisive result and at least 20 full moves';

// parsePgnMoves counts plies; a chess "move" in the ordinary sense is a move by each
// side, so a 40-ply game is 20 moves.
const fullMoveCount = (moves) => Math.ceil((Array.isArray(moves) ? moves.length : 0) / 2);

// Signals a pick is allowed to state out loud. Each one is a fact in the PGN.
const describePick = (candidate, moves) => {
  const signals = ['decisive result', fullMoveCount(moves) + ' moves'];
  if (moves.length && /#$/.test(moves[moves.length - 1])) signals.push('checkmate finish');
  const whiteElo = Number(candidate.whiteElo) || null;
  const blackElo = Number(candidate.blackElo) || null;
  if (whiteElo && blackElo) {
    const gap = Math.abs(whiteElo - blackElo);
    const whiteWon = candidate.result === '1-0';
    const favouriteLost = (whiteElo > blackElo && !whiteWon) || (blackElo > whiteElo && whiteWon);
    if (gap >= 100 && favouriteLost) {
      const winner = whiteWon ? candidate.white : candidate.black;
      // Club games are unrated, so this is the players' profile rating, not a rating
      // at stake in the game. The wording has to say that and nothing more.
      signals.push('rating gap: ' + winner + ' was rated ' + gap + ' points lower on their profile');
    }
  }
  return signals;
};

// Picks one game for a tournament. `games` may be raw Chess.com round games (with a
// pgn) or candidates from toGameCandidate; both are normalised here.
const pickFeaturedGame = (games) => {
  const list = Array.isArray(games) ? games : [];
  const candidates = [];
  for (const game of list) {
    const candidate = toGameCandidate(game);
    if (!candidate) continue;
    const moves = parsePgnMoves(candidate.pgn);
    const decisive = candidate.result === '1-0' || candidate.result === '0-1';
    const qualified = decisive && fullMoveCount(moves) >= 20;
    const scored = scoreGameCandidate(candidate);
    candidates.push({
      candidate,
      moves,
      decisive,
      qualified,
      score: scored.score,
      signals: qualified ? describePick(candidate, moves) : []
    });
  }
  const qualifying = candidates.filter((entry) => entry.qualified);
  qualifying.sort((a, b) =>
    b.score - a.score ||
    b.moves.length - a.moves.length ||
    (b.candidate.endTime || 0) - (a.candidate.endTime || 0) ||
    String(a.candidate.url || '').localeCompare(String(b.candidate.url || ''))
  );
  const best = qualifying[0] || null;
  return {
    rule: FEATURED_PICK_RULE,
    considered: candidates.length,
    qualifying: qualifying.length,
    qualified: Boolean(best),
    game: best ? best.candidate : null,
    moveCount: best ? fullMoveCount(best.moves) : 0,
    score: best ? best.score : 0,
    signals: best ? best.signals : []
  };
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
  tournamentIdForms,
  matchesTournamentId,
  scoreGameCandidate,
  pickFeaturedGame,
  parsePgnMoves,
  FEATURED_PICK_RULE,
  deriveMemberAchievements
};
