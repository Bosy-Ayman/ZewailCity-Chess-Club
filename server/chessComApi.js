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

// A https://www.chess.com/play/arena/31276760 link carries the arena's numeric id, NOT the
// url-ID the published-data API needs. No public endpoint maps one onto the other (verified:
// pub/arena/{id} and pub/tournament/{id} 404, the play page redirects to a login wall, and the
// arena page exposes no reverse link), so the number is only useful as the trailing segment of
// the arena's url-ID: tournament/live/arena/<arena-name>-31276760 -> <arena-name>-31276760.
const parsePlayArenaId = (input) => {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const playUrl = raw.match(/chess\.com\/play\/arena\/(\d{5,})(?:[/?#]|$)/i);
  if (playUrl) return playUrl[1];
  // A tournament page pasted with only the numeric id, or the bare id itself, dead-ends the same way.
  const urlId = parseTournamentUrlId(raw);
  return /^\d{5,}$/.test(urlId) ? urlId : '';
};

const playArenaResolutionHelp = (arenaId) => {
  const id = String(arenaId || '').trim();
  return [
    `Chess.com reads ${id} as a Play Arena id, and its public API only addresses tournaments by the arena's name slug, so the number cannot be converted into one.`,
    `Open https://www.chess.com/play/arena/${id} while signed in to Chess.com and copy the arena's standings page URL (it looks like https://www.chess.com/tournament/live/arena/<arena-name>-${id}), then paste that URL here.`,
    `Keep the trailing ${id} in it so you know it is the same arena.`
  ].join(' ');
};

// The club's arenas are named for the weekday they run, and the arena's url-ID is always
// <name>-<arena id>: friday-tournament-31291020, thursday-tournament-31256622 and so on.
// Chess.com publishes no endpoint that maps a bare arena id onto its name (pub/tournament/{id}
// 404s, and the upcoming-arena listing is rendered in the browser, not in its HTML), so the
// name is found by asking the public API for the handful of forms this club actually uses.
// Every lookup is a plain read of a public endpoint, and the first hit wins.
const ARENA_NAME_FORMS = [
  'friday-tournament',
  'thursday-tournament',
  'saturday-tournament',
  'sunday-tournament',
  'monday-tournament',
  'tuesday-tournament',
  'wednesday-tournament'
];

// Returns the full url-ID for a bare arena id, or '' when no form resolves. A rate limit
// stops the search instead of hammering the API with the remaining forms.
const resolveArenaSlug = async (arenaId, fetchImpl = fetch) => {
  const id = String(arenaId || '').trim();
  if (!/^\d{5,}$/.test(id)) return '';
  for (const form of ARENA_NAME_FORMS) {
    const candidate = `${form}-${id}`;
    try {
      const result = await fetchChessComTournament(candidate, null, fetchImpl);
      if (result?.data?.name) return candidate;
    } catch (err) {
      if (err?.httpStatus === 429 || err?.code === 'CHESS_COM_NETWORK_ERROR') return '';
    }
  }
  return '';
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
  if (response.status === 404) {
    const err = new Error('Chess.com did not find this tournament in its public API (HTTP 404). Check the tournament page URL and its name slug (e.g. https://www.chess.com/tournament/live/arena/<name-slug>).');
    err.code = 'CHESS_COM_NOT_FOUND';
    err.httpStatus = 404;
    throw err;
  }
  if (response.status !== 200) {
    const err = new Error(`Chess.com request failed (HTTP ${response.status}).`);
    err.code = 'CHESS_COM_ERROR';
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
  parsePlayArenaId,
  playArenaResolutionHelp,
  resolveArenaSlug,
  fetchChessComEndpoint,
  fetchChessComTournament,
  fetchChessComDailyTournamentResults,
  mapTournamentStatus,
  extractTournamentSummary,
  MAX_RESULT_FETCHES
};
