// Automatic Chess.com tournament discovery for the Zewail City Chess Club.
//
// Pure logic only (parsing, evidence, confidence, checkpoints). Every HTTP call
// goes through chessComApi.fetchChessComEndpoint so the User-Agent, timeouts,
// ETag revalidation and 404/410 semantics stay in one place.
//
// Verified API facts this module depends on:
//  - /pub/club/{slug} answers for the club SLUG only; /pub/club/696371 is a 404.
//  - /pub/club/{slug}/members is never paginated (weekly/monthly/all_time).
//  - /pub/player/{u}/tournaments returns finished/in_progress/registered.
//  - Live arenas and Live Swiss both report type "swiss"; Daily has no type.
//  - /pub/tournament/{slug} carries no club/group field whatsoever.
//  - Some tournament slugs answer HTTP 500 {"ok":false} deterministically.
//  - settings.type distinguishes the live kinds: "standard" = Club Arena,
//    "multichessgroup" = Multi-Club Arena, "swiss" = Live Swiss. Daily
//    tournaments carry no settings.type at all.
//  - Archive games link Live Swiss as /tournament/live/<slug> but arenas as
//    /tournament/live/redirect-to/<id>, which cannot be resolved: those ids are
//    counted, never guessed.
//  - Live verification (2026-12-08): 126 club members, 2 with a linked account.
//    Scanning both found 2 tournaments; their archives found 9, including six
//    arenas created by ZCChessClub.
const {
  fetchChessComEndpoint,
  parseTournamentUrlId
} = require('./chessComApi');

const CLUB_SLUG = 'zewail-city-ust';
// Display/logging only: the numeric club id is rejected by every club endpoint,
// so it must never be used to build a request path.
const CLUB_NUMERIC_ID = '696371';
const CLUB_URL = 'https://www.chess.com/club/' + CLUB_SLUG;

const CONFIDENCE_LEVELS = ['low', 'medium', 'high', 'verified'];
// Only "verified" candidates are ever registered automatically.
const AUTO_REGISTER_LEVEL = 'verified';
const DISCOVERY_SOURCES = ['tournaments', 'archives', 'admin'];

// Conservative starting budget: keeps one scheduled invocation inside a
// serverless wall clock. It is not a claim about Chess.com's rate limit, which
// is undocumented.
const DEFAULT_RULES = {
  // The single hard link the API gives us is the tournament creator.
  creatorAdminWeight: 55,
  // The club's official tournament administrator. It is configured rather than
  // read only from the API so the hard link survives a failed or changed
  // club/<slug> call; the live admin list is still honoured on top of this.
  knownCreatorAdmins: ['ZCChessClub'],
  // Member overlap is real but weak: 124 of the 125 Live tournaments our
  // members played in had exactly one club member.
  memberWeights: { 2: 20, 3: 30, 5: 40 },
  clubSlotWeight: 10,
  nameWeight: 10,
  dailyWithoutTypePenalty: 30,
  impersonationPenalty: 40,
  requiredLevel: AUTO_REGISTER_LEVEL,
  clubSlotHoursUtc: [17, 18, 19, 20],
  clubNameTokens: ['zewail', 'zc-', 'zcc', 'zcchess'],
  impersonationHints: ['chess-com-club', 'zewailcitychessclub', 'king-master-zed']
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const levelForScore = (score) => {
  if (score >= 85) return 'verified';
  if (score >= 60) return 'high';
  if (score >= 30) return 'medium';
  return 'low';
};

// A url-ID is a single path segment: no slashes, and never the bare "live"
// segment that parseTournamentUrlId leaves behind for .../tournament/live/... links.
const normalizeSlug = (value) => {
  const slug = String(value || '').trim().toLowerCase();
  if (!slug || slug.includes('/') || slug === 'live' || slug === 'tournament') return '';
  return slug;
};

// Arenas are linked from games as /tournament/live/redirect-to/<arenaId>. The
// published API cannot resolve those (verified 404s), so the id must never be
// recorded as if it were a slug.
const REDIRECT_TO_PATTERN = /\/redirect-to\/(\d+)\/?$/i;

// Tournament entries carry both `@id` and `url`; both are authoritative.
const canonicalSlugFromRecord = (record) => {
  if (!record || typeof record !== 'object') return '';
  const candidates = [record['@id'], record.url, record.tournament];
  for (const raw of candidates) {
    const value = String(raw || '').trim();
    if (!value) continue;
    if (REDIRECT_TO_PATTERN.test(value)) continue;
    // pub/tournament/<url-ID> only; a longer path is not itself a url-ID, so it
    // falls through to the shared parser below.
    const fromApi = value.match(/\/pub\/tournament\/([^/?#]+)\/?$/i);
    if (fromApi) return normalizeSlug(decodeURIComponent(fromApi[1]));
    // The shared parser understands the documented URL shapes (and strips
    // /register, /standings...). It returns an unrecognised full URL untouched, so
    // an API-shaped /pub/tournament/... link falls back to its last segment.
    let slug = normalizeSlug(parseTournamentUrlId(value));
    if (!slug && /^https?:\/\//i.test(value)) {
      const segment = value.split(/[?#]/)[0].replace(/\/+$/, '').split('/').filter(Boolean).pop() || '';
      slug = normalizeSlug(segment);
    }
    if (slug) return slug;
  }
  return '';
};

const canonicalUrlForSlug = (slug) => 'https://www.chess.com/tournament/live/' + slug;

// Daily tournaments live under /tournament/<slug> with no "live" segment.
const urlForSlug = (slug, kind) => (kind === 'daily' ? 'https://www.chess.com/tournament/' + slug : canonicalUrlForSlug(slug));
const normalizeUsername = (value) => String(value || '').trim().toLowerCase();

// Pulls usernames out of /pub/club/{slug}/members. The endpoint reports
// all_time/weekly/monthly and we union them so a member appearing only in a
// window list is never missed.
const parseClubMembers = (data) => {
  if (!data || typeof data !== 'object') return [];
  const seen = new Map();
  for (const key of ['all_time', 'monthly', 'weekly']) {
    const list = Array.isArray(data[key]) ? data[key] : [];
    for (const entry of list) {
      const username = normalizeUsername(entry && entry.username);
      if (!username || seen.has(username)) continue;
      const joined = Number(entry && entry.joined);
      seen.set(username, Number.isFinite(joined) && joined > 0 ? new Date(joined * 1000) : null);
    }
  }
  return [...seen.entries()].map(([username, joinedAt]) => ({ username, joinedAt }));
};

// Flattens the three buckets into one participation list. The bucket is kept
// because `status` is unreliable: Daily entrants stay "registered" forever.
const parsePlayerTournaments = (data) => {
  if (!data || typeof data !== 'object') return [];
  const rows = [];
  for (const bucket of ['registered', 'in_progress', 'finished']) {
    const list = Array.isArray(data[bucket]) ? data[bucket] : [];
    for (const entry of list) {
      const slug = canonicalSlugFromRecord(entry);
      if (!slug) continue;
      const totalPlayers = Number(entry.total_players);
      const placement = Number(entry.placement);
      rows.push({
        slug,
        url: String(entry.url || canonicalUrlForSlug(slug)),
        bucket,
        status: String(entry.status || '').trim().toLowerCase(),
        type: String(entry.type || '').trim().toLowerCase(),
        timeClass: String(entry.time_class || '').trim().toLowerCase(),
        placement: Number.isFinite(placement) && placement > 0 ? placement : null,
        totalPlayers: Number.isFinite(totalPlayers) && totalPlayers > 0 ? totalPlayers : null
      });
    }
  }
  return rows;
};

const parseArchiveMonth = (url) => {
  const match = String(url || '').match(/\/games\/(\d{4})\/(\d{2})\/?$/);
  if (!match) return '';
  return match[1] + '-' + match[2];
};

// Finished live games carry a `tournament` URL. Arenas appear as
// .../tournament/live/redirect-to/<arenaId>, which the published API cannot
// resolve; those are reported separately instead of being guessed at.
const extractArchiveTournaments = (games) => {
  const found = new Map();
  const unresolved = new Set();
  for (const game of Array.isArray(games) ? games : []) {
    const raw = String((game && game.tournament) || '').trim();
    if (!raw) continue;
    const redirect = raw.match(REDIRECT_TO_PATTERN);
    if (redirect) {
      unresolved.add(redirect[1]);
      continue;
    }
    const slug = canonicalSlugFromRecord({ tournament: raw });
    if (!slug) continue;
    const record = found.get(slug) || { slug, url: canonicalUrlForSlug(slug), games: [] };
    record.games.push({ url: String(game.url || ''), pgn: String(game.pgn || '') });
    found.set(slug, record);
  }
  return { tournaments: [...found.values()], unresolvedArenaIds: [...unresolved] };
};

// Months that are new or newer than the last completed scan, so a rescan never
// walks the whole history again.
const selectArchiveMonths = (archives, lastScannedMonth, { maxMonths = 2 } = {}) => {
  const months = (Array.isArray(archives) ? archives : [])
    .map((url) => ({ url: String(url || ''), month: parseArchiveMonth(url) }))
    .filter((entry) => entry.month)
    .sort((a, b) => a.month.localeCompare(b.month));
  const fresh = lastScannedMonth ? months.filter((entry) => entry.month > lastScannedMonth) : months;
  return fresh.slice(-maxMonths);
};

const tournamentKind = (metadata) => {
  const settings = (metadata && metadata.settings) || {};
  const type = String(settings.type || '').trim().toLowerCase();
  const url = String((metadata && metadata.url) || '');
  // Verified live: arenas publish settings.type "standard" (one round, winner
  // places), while real Swiss events publish "swiss" with total_rounds > 1.
  // Player-list records, by contrast, label both as "swiss".
  const rounds = Number(settings.total_rounds);
  const winners = Number(settings.winner_places);
  if (type === 'swiss') return 'live_swiss';
  // Verified live: a Club Arena publishes type "standard" (one round, winner
  // places); a Multi-Club Arena publishes type "multichessgroup" with the same
  // shape. Both are single-round point-scoring arenas.
  if (type === 'multichessgroup') return 'multi_club_arena';
  if (type === 'standard') return rounds === 1 || winners > 0 ? 'live_arena' : 'live_swiss';
  if (type === 'round_robin' || type === 'knockout') return 'daily';
  if (type) return type;
  if (/\/tournament\/live\//i.test(url)) return 'live_unknown';
  return 'daily';
};

// Builds the evidence list and confidence score for one candidate.
const scoreCandidate = (input, rules = {}) => {
  const config = { ...DEFAULT_RULES, ...rules };
  const metadata = input.metadata || null;
  // The configured admin is always known; the live club API adds the rest.
  const adminUsernames = new Set([
    ...(config.knownCreatorAdmins || []),
    ...(input.knownAdminUsernames || [])
  ].map(normalizeUsername).filter(Boolean));
  const clubMembers = new Set((input.clubUsernames || []).map(normalizeUsername));
  const participants = [...new Set((input.participantUsernames || []).map(normalizeUsername))].filter(Boolean);
  const clubParticipants = participants.filter((username) => clubMembers.has(username));
  const evidence = [];
  const penalties = [];
  let score = 0;

  if (!metadata) {
    // Without a tournament payload nothing can be verified.
    return {
      score: 0,
      level: 'low',
      kind: 'unknown',
      evidence: ['Chess.com has not returned tournament metadata for this slug yet.'],
      penalties,
      clubParticipants
    };
  }

  const kind = tournamentKind(metadata);
  const creator = normalizeUsername(metadata.creator);
  // Only metadata.creator is trusted here. The tournament name and URL are
  // attacker-controlled text and are scored separately, far more cheaply.
  if (creator && adminUsernames.has(creator)) {
    score += config.creatorAdminWeight;
    // Report the name exactly as Chess.com published it; match case-insensitively.
    evidence.push('Created by known Zewail City Chess Club admin (' + (metadata.creator || creator) + ').');
  } else if (creator) {
    evidence.push('Created by ' + (metadata.creator || creator) + ', which is not a known club admin.');
  } else {
    evidence.push('Chess.com did not publish a tournament creator.');
  }

  const overlap = clubParticipants.length;
  const thresholds = Object.keys(config.memberWeights).map(Number).sort((a, b) => b - a);
  const reached = thresholds.find((threshold) => overlap >= threshold);
  if (reached) {
    score += config.memberWeights[reached];
    evidence.push(overlap + ' linked club members took part.');
  } else if (overlap > 0) {
    evidence.push('Only ' + overlap + ' linked club member took part.');
  }

  const startsAt = Number(metadata.start_time);
  if (Number.isFinite(startsAt) && startsAt > 0) {
    const hour = new Date(startsAt * 1000).getUTCHours();
    if (config.clubSlotHoursUtc.includes(hour)) {
      score += config.clubSlotWeight;
      evidence.push('Starts at ' + String(hour).padStart(2, '0') + ':00 UTC, inside the club slot.');
    }
  }

  const haystack = (String(metadata.name || '') + ' ' + String(metadata.url || '')).toLowerCase();
  if (config.clubNameTokens.some((token) => haystack.includes(token))) {
    score += config.nameWeight;
    evidence.push('Name or slug mentions the club.');
  }

  if (kind === 'daily' && !String((metadata.settings || {}).type || '')) {
    score -= config.dailyWithoutTypePenalty;
    penalties.push('Daily tournament: the public API exposes no type or club link for these.');
  }
  if (config.impersonationHints.some((hint) => haystack.includes(hint))) {
    score -= config.impersonationPenalty;
    penalties.push('Name looks like club-name spam rather than a real club event.');
  }

  const bounded = clamp(Math.round(score), 0, 100);
  return {
    score: bounded,
    level: levelForScore(bounded),
    kind,
    evidence,
    penalties,
    clubParticipants
  };
};

// Whether a candidate may be registered without a human looking at it.
const isAutoEligible = (candidate, rules = {}) => {
  const required = rules.requiredLevel || AUTO_REGISTER_LEVEL;
  const level = String((candidate && candidate.confidenceLevel) || 'low');
  return CONFIDENCE_LEVELS.indexOf(level) >= CONFIDENCE_LEVELS.indexOf(required);
};

// Merges one sighting into a candidate accumulator. Identity is the canonical
// slug, never the display name, so one tournament found through five members
// stays one candidate.
const mergeDiscovery = (existing, sighting) => {
  const now = sighting.discoveredAt || new Date();
  const candidate = existing ? { ...existing } : {
    tournamentSlug: sighting.slug,
    tournamentUrl: sighting.url || canonicalUrlForSlug(sighting.slug),
    firstDiscoveredAt: now,
    lastDiscoveredAt: now,
    discoveredFrom: [],
    participantUsernames: [],
    sourceUsernames: [],
    participantCount: 0,
    reviewStatus: 'pending'
  };
  candidate.lastDiscoveredAt = now;
  const sources = new Set(candidate.discoveredFrom || []);
  const participants = new Set(candidate.participantUsernames || []);
  const survivors = new Set(candidate.sourceUsernames || []);
  const participant = normalizeUsername(sighting.participant);
  if (participant) participants.add(participant);
  if (sighting.source === 'archives') sources.add('archives');
  else if (sighting.source === 'admin') sources.add('admin');
  else sources.add('tournaments');
  if (participant && sighting.source !== 'admin') survivors.add(participant);
  candidate.discoveredFrom = DISCOVERY_SOURCES.filter((source) => sources.has(source));
  candidate.participantUsernames = [...participants].filter(Boolean).sort();
  candidate.sourceUsernames = [...survivors].filter(Boolean).sort();
  candidate.participantCount = candidate.participantUsernames.length;
  return candidate;
};

// Sighting -> stored field values, shared by the worker and the API.
const buildCandidateFields = (candidate, scoring, metadata, now = new Date()) => {
  const settings = (metadata && metadata.settings) || {};
  const asDate = (seconds) => (Number.isFinite(Number(seconds)) && Number(seconds) > 0 ? new Date(Number(seconds) * 1000) : null);
  return {
    tournamentSlug: candidate.tournamentSlug,
    tournamentUrl: candidate.tournamentUrl,
    canonicalUrl: canonicalUrlForSlug(candidate.tournamentSlug),
    firstDiscoveredAt: candidate.firstDiscoveredAt,
    lastDiscoveredAt: candidate.lastDiscoveredAt,
    discoveredFrom: candidate.discoveredFrom,
    participantUsernames: candidate.participantUsernames,
    participantCount: candidate.participantCount,
    sourceUsernames: candidate.sourceUsernames,
    tournamentKind: scoring.kind,
    confidence: scoring.score,
    confidenceLevel: scoring.level,
    evidence: [...scoring.evidence, ...scoring.penalties.map((penalty) => 'Penalty: ' + penalty)],
    tournamentMetadata: metadata ? {
      name: String(metadata.name || '').trim(),
      creator: String(metadata.creator || ''),
      status: String(metadata.status || ''),
      url: String(metadata.url || ''),
      startsAt: asDate(metadata.start_time),
      finishesAt: asDate(metadata.finish_time),
      type: String(settings.type || ''),
      timeClass: String(settings.time_class || ''),
      timeControl: String(settings.time_control || ''),
      registeredUserCount: Number(settings.registered_user_count) || 0,
      totalRounds: Number(settings.total_rounds) || 0,
      rounds: (metadata.rounds || []).slice(0, 20)
    } : null,
    lastCheckedAt: now
  };
};

// Review decisions are pure so the routes cannot drift from the tested rules.
const approvalFields = ({ registeredSlug, email, note = '', at = new Date() }) => ({
  reviewStatus: 'registered',
  reviewedBy: String(email || '').trim().toLowerCase(),
  reviewedAt: at,
  reviewNote: String(note || '').slice(0, 500),
  registeredSlug: String(registeredSlug || ''),
  syncError: ''
});

const rejectionFields = ({ email, note = '', at = new Date() }) => ({
  reviewStatus: 'rejected',
  reviewedBy: String(email || '').trim().toLowerCase(),
  reviewedAt: at,
  reviewNote: String(note || '').slice(0, 500)
});

// A failed approval must not silently mark a candidate as done.
const failedApprovalFields = ({ error, at = new Date() }) => ({
  reviewStatus: 'pending',
  syncError: String(error || 'Chess.com did not return this tournament.'),
  lastCheckedAt: at
});

const RETRY_DEFAULTS = { attempts: 3, baseDelayMs: 800, maxDelayMs: 8000 };

const isRetryable = (error) => {
  if (!error) return false;
  if (error.code === 'CHESS_COM_NETWORK_ERROR') return true;
  const status = Number(error.httpStatus);
  if (status === 429) return true;
  return status >= 500 && status < 600;
};

// Bounded exponential backoff. 429 and 5xx are retried; 404/410 are final
// because the API answers them deterministically.
const fetchWithRetry = async (path, { etag } = {}, options = {}) => {
  const policy = { ...RETRY_DEFAULTS, ...(options.retry || {}) };
  const fetchImpl = options.fetchImpl || fetch;
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let lastError = null;
  let attempts = 0;
  for (let attempt = 0; attempt < policy.attempts; attempt += 1) {
    attempts += 1;
    try {
      const response = await fetchChessComEndpoint(path, { etag }, fetchImpl);
      return { ...response, attempts };
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === policy.attempts - 1) throw error;
      const delay = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** attempt);
      await sleep(delay);
    }
  }
  throw lastError;
};

const serializeCandidate = (doc) => {
  const meta = doc.tournamentMetadata || {};
  const slug = doc.tournamentSlug;
  return {
  tournamentSlug: slug,
  // Flattened for the review UI; the stored shape stays nested.
  slug,
  name: meta.name || '',
  url: meta.url || doc.tournamentUrl || '',
  creator: meta.creator || '',
  startsAt: meta.startsAt || null,
  finishesAt: meta.finishesAt || null,
  status: meta.status || '',
  timeClass: meta.timeClass || '',
  registeredUserCount: meta.registeredUserCount || 0,
  totalRounds: meta.totalRounds || 0,
  tournamentUrl: doc.tournamentUrl,
  canonicalUrl: doc.canonicalUrl || canonicalUrlForSlug(doc.tournamentSlug),
  firstDiscoveredAt: doc.firstDiscoveredAt,
  lastDiscoveredAt: doc.lastDiscoveredAt,
  discoveredFrom: doc.discoveredFrom || [],
  participantUsernames: doc.participantUsernames || [],
  participantCount: doc.participantCount || 0,
  sourceUsernames: doc.sourceUsernames || [],
  tournamentKind: doc.tournamentKind || 'unknown',
  confidence: doc.confidence || 0,
  confidenceLevel: doc.confidenceLevel || 'low',
  evidence: doc.evidence || [],
  tournamentMetadata: doc.tournamentMetadata || null,
  reviewStatus: doc.reviewStatus || 'pending',
  reviewedBy: doc.reviewedBy || '',
  reviewedAt: doc.reviewedAt || null,
  reviewNote: doc.reviewNote || '',
  registeredSlug: doc.registeredSlug || '',
  lastCheckedAt: doc.lastCheckedAt || null,
  checkFailures: doc.checkFailures || 0,
  syncError: doc.syncError || ''
  };
};

module.exports = {
  CLUB_SLUG,
  CLUB_NUMERIC_ID,
  CLUB_URL,
  CONFIDENCE_LEVELS,
  AUTO_REGISTER_LEVEL,
  DISCOVERY_SOURCES,
  DEFAULT_RULES,
  RETRY_DEFAULTS,
  normalizeSlug,
  canonicalSlugFromRecord,
  canonicalUrlForSlug,
  urlForSlug,
  normalizeUsername,
  parseClubMembers,
  parsePlayerTournaments,
  parseArchiveMonth,
  extractArchiveTournaments,
  selectArchiveMonths,
  tournamentKind,
  levelForScore,
  scoreCandidate,
  isAutoEligible,
  mergeDiscovery,
  buildCandidateFields,
  isRetryable,
  fetchWithRetry,
  approvalFields,
  rejectionFields,
  failedApprovalFields,
  serializeCandidate
};
