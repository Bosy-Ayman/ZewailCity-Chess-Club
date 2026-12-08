// Client for the official Chess.com Published-Data API (https://www.chess.com/announcements/view/published-data-api).
// Only public, documented endpoints are used. Every fetch is server-side, carries the
// required User-Agent header and supports ETag revalidation (the API answers 304 with
// If-None-Match). Nothing here scrapes HTML pages.
//
// Verifying call notes (checked live):
// - Tournament detail works for BOTH daily tournaments and live arenas, but the url-ID
//   differs from the site URL:  chess.com/tournament/live/arena/bullet-brawl-4509229
//   maps to pub/tournament/bullet-brawl-4509229 (the "live/" segment is dropped).
// - pub/club/{clubId-or-slug}/tournaments does NOT exist (404): club tournaments cannot
//   be discovered automatically, admins register them by URL.
// - Arena player lists carry winner flags but no per-player scores; daily tournament
//   results come from pub/tournament/round/{urlId}/{round}/{group} with full PGNs.

const CHESS_COM_API_BASE = 'https://api.chess.com/pub';
const USER_AGENT = 'ZC Chess Club website (https://zewailcitychessclub.com)';
const REQUEST_TIMEOUT_MS = 10000;

// The displayed time-class label: the API uses "lightning" for bullet arenas.
const TIME_CLASS_LABELS = {
  lightning: 'bullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  daily: 'daily'
};

const decodeHtmlEntities = (value) => String(value || '')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&#(?:x[0-9a-f]+|\d+);/gi, (m) => {
    const hex = /^&#x/i.test(m);
    const code = parseInt(m.replace(/&#x?/i, '').replace(/;$/, ''), hex ? 16 : 10);
    return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
  });

const normalizeTimeClass = (value) =>
  TIME_CLASS_LABELS[String(value || '').trim().toLowerCase()] || String(value || '').trim().toLowerCase() || '';

// Accepts a full chess.com tournament URL, an api URL, or a bare url-ID, and returns
// the url-ID used by pub/tournament/{url-ID} (the "live/" segment dropped).
const parseTournamentUrlId = (input) => {
  let value = String(input || '').trim();
  if (!value) return '';
  // Some pasted links keep a trailing path such as /register or /standings or a query string.
  const urlMatch = value.match(/chess\.com\/(?:tournaments?|play\/arena)\/(.+)$/i);
  if (urlMatch) value = decodeURIComponent(urlMatch[1].split(/[?#]/)[0]);
  value = value.replace(/^\/+/, '').replace(/\/+$/, '');
  value = value.replace(/^(?:live\/(?:arena\/)?)|(?:^live\/)/i, '');
  value = value.replace(/\/(?:register|standings|pairings|games|crosstable|players|chat|details)$/i, '');
  return value.replace(/\/+$/, '');
};

// The API documents 301/304/404/410 semantics and ETag revalidation.
const fetchChessComEndpoint = async (pathOrUrl, { etag } = {}, fetchImpl = fetch) => {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : `${CHESS_COM_API_BASE}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  if (etag) headers['If-None-Match'] = etag;

  let response;
  try {
    response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (networkError) {
    const err = new Error('Chess.com request could not be completed (network error).');
    err.code = 'CHESS_COM_NETWORK_ERROR';
    throw err;
  }

  if (response.status === 304) return { status: 304, data: null, etag };
  if (response.status === 410) return { status: 410, data: null, etag: null };
  if (response.status !== 200) {
    const err = new Error(`Chess.com request failed (HTTP ${response.status}).`);
    err.code = response.status === 404 ? 'CHESS_COM_NOT_FOUND' : 'CHESS_COM_ERROR';
    err.httpStatus = response.status;
    throw err;
  }
  const data = await response.json().catch(() => {
    const err = new Error('Chess.com returned an unreadable response.');
    err.code = 'CHESS_COM_INVALID_DATA';
    throw err;
  });
  return { status: 200, data, etag: response.headers?.get?.('etag') || null };
};

const fetchChessComTournament = async (urlId, cacheEntry = null, fetchImpl = fetch) => {
  const response = await fetchChessComEndpoint(`tournament/${encodeURIComponent(urlId)}`, {
    etag: cacheEntry?.etag || null
  }, fetchImpl);
  if (response.status === 304) return { revalidated: true, data: cacheEntry?.data || null, etag: cacheEntry?.etag || null };
  return { revalidated: false, data: response.data, etag: response.etag };
};

// Maps the API's tournament status onto the Chess Hub status vocabulary.
const mapTournamentStatus = (sourceStatus, startsAt, finishesAt, now = new Date()) => {
  const normalized = String(sourceStatus || '').trim().toLowerCase();
  if (normalized === 'finished') return 'completed';
  if (normalized === 'started') {
    // The API can leave a scheduled tournament marked "started" and let dates lie;
    // the clock is authoritative when both timestamps are known.
    if (startsAt && now < startsAt) return 'upcoming';
    if (finishesAt && now > finishesAt) return 'completed';
    return 'live';
  }
  if (normalized === 'pending') {
    if (finishesAt && now > finishesAt) return 'completed';
    return 'upcoming';
  }
  return 'unknown';
};

// Normalizes a pub/tournament payload into the fields the Chess Hub displays.
const extractTournamentSummary = (data, now = new Date()) => {
  if (!data || typeof data !== 'object') return null;
  const settings = data.settings || {};
  const startsAt = Number.isFinite(data.start_time) ? new Date(data.start_time * 1000) : null;
  const finishesAt = Number.isFinite(data.finish_time) ? new Date(data.finish_time * 1000) : null;
  const players = Array.isArray(data.players) ? data.players : [];
  // Arenas only flag winners; keep them ordered so winner flags imply final places.
  const topWinners = players
    .map((player, index) => ({
      username: String(player.username || ''),
      status: String(player.status || '').trim().toLowerCase(),
      autoPlace: player.status === 'winner' ? index + 1 : null
    }))
    .filter((player) => player.username && player.status === 'winner');

  return {
    name: String(data.name || '').trim(),
    description: decodeHtmlEntities(String(data.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()),
    sourceUrl: String(data.url || ''),
    timeClass: normalizeTimeClass(settings.time_class),
    timeControl: settings.time_control ? String(settings.time_control) : '',
    isRated: Boolean(settings.is_rated),
    startsAt,
    finishesAt,
    sourceStatus: String(data.status || ''),
    status: mapTournamentStatus(data.status, startsAt, finishesAt, now),
    registeredUserCount: Number(settings.registered_user_count) || players.length || null,
    autoResults: topWinners,
    totalRounds: Number(settings.total_rounds) || null,
    rounds: Array.isArray(data.rounds) ? data.rounds : []
  };
};

// Daily tournament standings: walk the round group endpoints (each response carries
// players with points/tie_break/is_advancing and games with full PGNs). Bounded to
// keep the number of requests sane.
const MAX_RESULT_FETCHES = 12;

const fetchChessComDailyTournamentResults = async (urlId, rounds = [], fetchImpl = fetch, fetchLimit = MAX_RESULT_FETCHES) => {
  // Each round entry is an absolute pub URL in the tournament payload.
  const roundUrls = (Array.isArray(rounds) ? rounds : []).slice(0, 8);
  const standings = new Map();
  let fetches = 0;

  for (const roundUrl of roundUrls) {
    if (fetches >= fetchLimit) break;
    const roundResponse = await fetchChessComEndpoint(roundUrl, {}, fetchImpl);
    fetches += 1;
    if (roundResponse.status !== 200 || !Array.isArray(roundResponse.data?.players)) continue;
    for (const player of roundResponse.data.players) {
      const username = String(player.username || '').trim();
      if (!username) continue;
      const existing = standings.get(username) || {
        username,
        points: 0,
        tieBreak: 0,
        advanced: false
      };
      existing.points += Number(player.points) || 0;
      existing.tieBreak += Number(player.tie_break) || 0;
      existing.advanced = Boolean(existing.advanced || player.is_advancing);
      standings.set(username, existing);
    }
  }

  const rows = [...standings.values()].sort((a, b) =>
    b.points - a.points || b.tieBreak - a.tieBreak || a.username.localeCompare(b.username, 'en'));
  return rows.map((row, index) => ({ place: index + 1, username: row.username, points: row.points, advanced: row.advanced }));
};

module.exports = {
  CHESS_COM_API_BASE,
  USER_AGENT,
  TIME_CLASS_LABELS,
  normalizeTimeClass,
  parseTournamentUrlId,
  fetchChessComEndpoint,
  fetchChessComTournament,
  fetchChessComDailyTournamentResults,
  mapTournamentStatus,
  extractTournamentSummary,
  MAX_RESULT_FETCHES
};
