const express = require('express');
const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const fs = require('fs');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const dns = require('dns');
const crypto = require('crypto');
const {
  buildPuzzleAccuracyHistory,
  getUtcWeekStart,
  isWithinPuzzleReminderWindow
} = require('./puzzleProgress');
const {
  getChessComRating,
  getLichessRating,
  getLinkedChessComRatingFromUser
} = require('./chessRatings');
const { buildClubTopPlayers } = require('./topPlayers');
const { generateOtp, hashOtp, evaluateOtp, otpExpiry, canResendOtp, MAX_ATTEMPTS: OTP_MAX_ATTEMPTS, RESEND_COOLDOWN_MS } = require('./signupOtp');
const {
  claimUniqueSendLog,
  releaseUniqueSendLog,
  isHardBounce,
  runEmailQueueBatch,
  sendWithRetry,
  stripStudentIdFromName,
  validateEmailAddress
} = require('./emailDelivery');
const { emailLookupCandidates } = require('./emailIdentity');
const { namesMatch, findClosestName } = require('./playerNameMatch');
const { propagateRename } = require('./namePropagation');
const { resolveMissingAvailability, sanitizePlayersAvailability } = require('./availabilityJoin');
const { pickNameMatch } = require('./playerContact');
const { memberAvatarUrl } = require('./memberAvatar');

// Pushes a member's new name into every collection that stores a copy of it, then drops
// the caches that served the old one. Tournaments key players by name, so without this a
// rename shows on the profile but nowhere else, and the member's own history detaches.
const applyNameChangeEverywhere = async (oldName, newName, email) => {
  const summary = await propagateRename(
    { Tournament, PuzzleTournament, TournamentFeedback, CommunityPost },
    { oldName, newName, email }
  );
  clearCache();
  return summary;
};
const {
  canRestoreRoles,
  canReviewMember,
  canRevokeWarning,
  canViewMemberHistory,
  canWarnMember,
  computeThirdWarningTransition,
  sanitizeFeedbackForMember,
  validateFeedbackPayload,
  validateReasonPayload,
  validateWarningPayload
} = require('./feedbackWarnings');
const { getEntrantEligibilityRound, getNewlyCreatedPairings, getPairingIdentity } = require('./tournamentPairings');
const { planFixtureNotice, correctionNoticeKey, normalizeMatchTime } = require('./matchNotices');
const { clubFromAddress, clubReplyToAddress } = require('./mailIdentity');
const {
  buildPredictionVoterAudit,
  isPredictionAdminRole,
  buildPredictionLeaderboard,
  buildPredictionPersonalStats,
  buildPredictionSummaries,
  toPlainPredictionMatch,
  getOpenPredictionMatches,
  getPredictionMatches,
  isPredictionAnnouncementDue,
  isPredictionBeforeCutoff,
  getPredictionMatchWinner,
  isPredictionRoundReady,
} = require('./tournamentPredictions');
const { publicPuzzleView, evaluateAnswer, resolvePuzzleMove, pointsForSolve } = require('./puzzleAnswers');
const {
  parseTournamentUrlId,
  parsePlayArenaId,
  playArenaResolutionHelp,
  resolveArenaSlug,
  fetchChessComTournament,
  fetchChessComDailyTournamentResults,
  fetchChessComEndpoint,
  extractTournamentSummary,
  normalizeTimeClass
} = require('./chessComApi');
const {
  resolvePublicTournamentData,
  computeHubStatus,
  parseManualStandingsText,
  linkResultsToMembers,
  linkStandingsToMembers,
  buildPublicStandings,
  extractTournamentGamesFromArchive,
  extractPgnHeader,
  tournamentIdForms,
  matchesTournamentId,
  toGameCandidate,
  scoreGameCandidate,
  pickFeaturedGame,
  deriveMemberAchievements
} = require('./chessHub');
const { fetchTournamentResults, toDraftResults, formatDraftText } = require('./chessHubResults');
const { CLUB_HISTORY_SEED, validateClubHistorySeed, slug, filterSeedAgainstTombstones } = require('./clubHistorySeed');
const { findCardForName, recordAchievement, tournamentCategory, computeBoysPodium } = require('./hallOfFame');
const { createDiscoveryWorker } = require('./chessHubDiscoveryWorker');
const { createResultsSyncWorker } = require('./chessHubResultsSync');
const {
  normalizeChessComUsername,
  usernameSource,
  planUsernameAttach,
  initialsOf,
  safeAvatarUrl
} = require('./chessHubMemberUsername');
const { CLUB_TIME_ZONE, CLUB_TOURNAMENT_DAY_NAMES, clubWallClockToDate, getClubDateKey, getClubWeekdayName, isClubTournamentDay, nextClubTournamentNight } = require('./clubSchedule');
const {
  scoreCandidate,
  mergeDiscovery,
  buildCandidateFields,
  serializeCandidate,
  isAutoEligible,
  normalizeUsername,
  canonicalUrlForSlug,
  approvalFields,
  rejectionFields,
  failedApprovalFields
} = require('./chessHubDiscovery');
const {
  getTomorrowPairings,
  renderPairingSchedulePng
} = require('./tournamentPairingSchedule');
const { toPublicUser, toPublicNetworkUser, sanitizePublicPersonalData } = require('./publicUser');

// DNS override removed because it breaks Serverless functions on AWS Lambda (Vercel)
// Tests set their own environment contract and must not inherit a developer's
// .env (which would point them at a real database).
if (process.env.ZC_SKIP_DOTENV !== '1') {
  require('dotenv').config({ path: path.join(__dirname, '.env') });
}

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
let nodemailer;
try {
  nodemailer = require('nodemailer');
} catch (e) {
  console.warn('Nodemailer not found.');
}

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be configured in production.');
}
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID || '963065836254-h2pdhhkdgt5c9p4vim5ervkdc13iqhl9.apps.googleusercontent.com');

const isAdminEmail = (email) => {
  if (!email) return false;
  const e = email.toLowerCase().trim();
  const configuredAdmins = String(process.env.ADMIN_EMAILS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  return configuredAdmins.includes(e);
};

// Staff access is one table, shared with the client: server/capabilities.js. Every
// endpoint below names the capability it needs, and the admin tabs, buttons and fetch guards
// are derived from the same file, so a section the drawer offers is one the server accepts.
const {
  capabilitiesForUser: capabilitiesForUserRecord,
  hasCapability,
  labelForCapability
} = require('./capabilities.js');

const capabilitiesOfUser = (user) => capabilitiesForUserRecord(user, { isAdminEmail });

const userHasCapability = (user, capability) => hasCapability(capabilitiesOfUser(user), capability);

async function authorizeCapabilityRequest(req, res, next, capability) {
  const header = req.headers.authorization || '';
  // A client that forgets to attach the token is the most common cause of a 401 here, and
  // it looks like a permission problem to whoever is signed in. Say which one it is.
  if (!header) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required: the sign-in token was sent in an unreadable format.', code: 'BAD_AUTH_HEADER' });
  try {
    const claims = jwt.verify(header.slice(7), JWT_SECRET);
    const email = String(claims.email || '').trim().toLowerCase();
    if (!claims.userId || !email) return res.status(401).json({ error: 'A valid signed-in account is required.' });
    const user = await User.findById(claims.userId).select('email name role clubRoles').lean();
    if (!user || String(user.email || '').trim().toLowerCase() !== email) {
      return res.status(401).json({ error: 'The signed-in account could not be verified.' });
    }
    const capabilities = capabilitiesOfUser(user);
    if (!hasCapability(capabilities, capability)) {
      return res.status(403).json({
        error: `You need ${labelForCapability(capability)} access for this action.`,
        code: 'CAPABILITY_REQUIRED',
        capability
      });
    }
    req.authUser = user;
    req.authEmail = email;
    req.authCapabilities = capabilities;
    next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

const requireCapability = (capability) => (req, res, next) => authorizeCapabilityRequest(req, res, next, capability);

const rateLimitBuckets = new Map();
const createRateLimiter = ({ windowMs, max }) => (req, res, next) => {
  const now = Date.now();
  const key = `${req.baseUrl}${req.path}:${req.ip || req.socket.remoteAddress || 'unknown'}`;
  let bucket = rateLimitBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) bucket = { count: 0, resetAt: now + windowMs };
  bucket.count += 1;
  rateLimitBuckets.set(key, bucket);
  if (rateLimitBuckets.size > 5000) {
    for (const [bucketKey, value] of rateLimitBuckets) if (value.resetAt <= now) rateLimitBuckets.delete(bucketKey);
  }
  res.set('RateLimit-Limit', String(max));
  res.set('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
  if (bucket.count > max) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  next();
};
const loginRateLimit = createRateLimiter({ windowMs: 60_000, max: 10 });
const signupRateLimit = createRateLimiter({ windowMs: 60_000, max: 5 });
const predictionRateLimit = createRateLimiter({ windowMs: 60_000, max: 30 });
const publicApiRateLimit = createRateLimiter({ windowMs: 60_000, max: 180 });
const publicMutationRateLimit = createRateLimiter({ windowMs: 60_000, max: 30 });
const app = express();

// Edge caching for the read-only, non-personalised API. Vercel's edge serves a repeat
// without running the function, which is the cheapest CPU there is. One place, not route
// by route, and a route that already set its own Cache-Control keeps it.
// Every entry below is a read that returns the same bytes for every anonymous visitor.
// A signed-in request carries an Authorization header or a cookie and skips this whole
// middleware, so nothing member-specific can be served from the edge by mistake.
const EDGE_CACHE_RULES = [
  // The one payload the homepage is built from: tournaments, the live board, the puzzle
  // challenges and the member list, all aggregated in a single invocation.
  { test: (p) => p === '/api/homepage', sMaxAge: 60, swr: 300 },
  { test: (p) => p === '/api/chesshub' || p.startsWith('/api/chesshub/'), sMaxAge: 60, swr: 300 },
  { test: (p) => p === '/api/tournaments' || p === '/api/tournaments/live' || /^\/api\/tournaments\/[^/]+$/.test(p), sMaxAge: 60, swr: 300 },
  { test: (p) => p === '/api/puzzle-tournaments' || /^\/api\/puzzle-tournaments\/[^/]+$/.test(p), sMaxAge: 60, swr: 300 },
  { test: (p) => p === '/api/announcements' || /^\/api\/announcements\/[^/]+$/.test(p), sMaxAge: 120, swr: 600 },
  { test: (p) => p === '/api/users', sMaxAge: 60, swr: 300 },
  // Presence is the most-requested read in the app: every open tab polls it. The answer is
  // identical for every viewer, so the edge can hold it for half a minute.
  { test: (p) => p === '/api/users/online' || p === '/api/presence/online', sMaxAge: 30, swr: 60 },
  { test: (p) => p === '/api/players/avatars', sMaxAge: 300, swr: 600 },
  { test: (p) => p.startsWith('/api/community/'), sMaxAge: 120, swr: 600 },
  { test: (p) => p === '/api/history' || p.startsWith('/api/history/'), sMaxAge: 300, swr: 900 },
  { test: (p) => p === '/api/events' || p === '/api/calendar' || p.startsWith('/api/calendar/'), sMaxAge: 120, swr: 600 },
  { test: (p) => p === '/api/profile', sMaxAge: 30, swr: 300 },
  { test: (p) => /^\/api\/users\/[^/]+\/tournaments$/.test(p), sMaxAge: 60, swr: 300 }
];

const edgeCacheMiddleware = (req, res, next) => {
  if (req.method !== 'GET') return next();
  const personalised = Boolean(req.headers.authorization || req.headers.cookie)
    || req.query.me === '1' || req.query.me === 1;
  if (personalised) return next();
  const rule = EDGE_CACHE_RULES.find((entry) => entry.test(req.path || ''));
  if (!rule) return next();
  // Set it up front as well as at send time: some handlers replace the header, and the
  // edge directive has to survive either way.
  res.set('Cache-Control', `public, s-maxage=${rule.sMaxAge}, stale-while-revalidate=${rule.swr}`);
  const sendJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode === 200) {
      const existing = String(res.get('Cache-Control') || '');
      // A route that set a browser max-age keeps it; the edge directive is added here so
      // a repeat view never runs the function. Anything already edge-cacheable is left
      // exactly as the route wrote it.
      if (!/s-maxage/i.test(existing)) {
        const browserPart = existing && !/no-store|private/i.test(existing) ? `${existing}, ` : '';
        res.set('Cache-Control', `${browserPart}public, s-maxage=${rule.sMaxAge}, stale-while-revalidate=${rule.swr}`);
      }
    }
    return sendJson(body);
  };
  return next();
};

app.use(edgeCacheMiddleware);

// One rule for every member avatar in the app: the app photo, then the Chess.com face
// of the account they linked, then a linked handle the photo route can resolve on
// demand. Everything is served by our own photo route.
// The version travels in the URL, so a new picture is a new URL: the browser and the
// CDN treat it as a miss and fetch the new face, while the old URL ages out on its own.
// It is derived from the picture itself, which changes exactly when the picture changes
// and needs no extra write to stay true; a member whose picture only exists as a linked
// Chess.com account falls back to the timestamps we do keep.
const memberPhotoVersion = (member) => {
  const photo = String((member && (member.profileImage || member.chessComAvatarUrl)) || '');
  if (photo) {
    return crypto.createHash('sha1').update(photo).digest('hex').slice(0, 12);
  }
  const stamp = member && (member.photoUpdatedAt || member.chessComAvatarFetchedAt || member.updatedAt);
  const time = stamp ? new Date(stamp).getTime() : 0;
  if (time > 0) return String(time);
  // Nothing stored yet: the face is still going to be resolved from the linked handle,
  // so the handle itself seeds the version. Every member then has a versioned URL, and
  // the first resolution replaces this seed with the picture's own hash.
  const handle = String((member && member.chessComUsername) || '').trim().toLowerCase();
  return handle ? crypto.createHash('sha1').update(`handle:${handle}`).digest('hex').slice(0, 12) : '';
};

const memberPhotoUrl = (member) => {
  if (!member || !member._id) return '';
  const hasPicture = Boolean(member.profileImage || member.chessComAvatarUrl);
  const linkedHandle = Boolean(member.chessComProfileLinked && member.chessComUsername);
  if (!hasPicture && !linkedHandle) return '';
  const version = memberPhotoVersion(member);
  const base = `/api/members/${member._id}/photo`;
  return version ? `${base}?v=${version}` : base;
};

app.set('trust proxy', 1);
app.disable('x-powered-by');
const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

// --- Middlewares ---
app.use(cors({
  origin: (origin, callback) => {
    const configuredOrigins = String(process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
    const allowedOrigins = new Set([...configuredOrigins, getAppBaseUrl(), 'http://localhost:3000', 'http://127.0.0.1:3000']);
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS.'));
  },
  credentials: true
}));
app.use(express.json({
  limit: '15mb',
  verify: (req, res, buffer) => {
    if (req.originalUrl.startsWith('/api/email/webhooks/resend')) req.rawBody = Buffer.from(buffer);
  }
}));
app.use(express.urlencoded({ limit: '15mb', extended: true }));
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return publicApiRateLimit(req, res, next);
  return publicMutationRateLimit(req, res, next);
});
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-site',
    'Content-Security-Policy-Report-Only': "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
  });
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// A MongoDB failure, said in one line without the connection string. The driver's message
// names the cause (bad auth, a missing role, an unresolvable host, a refused IP) and is the
// difference between a five minute fix and an afternoon of guessing.
const describeMongoFailure = (err) => {
  const message = String((err && (err.message || err.reason)) || err || 'unknown error');
  const code = err && (err.code || err.cause && err.cause.code);
  return `${code ? code + ': ' : ''}${message}`.replace(/\s+/g, ' ').slice(0, 300);
};

// Serverless-friendly database connection manager with global promise caching
let cachedDbPromise = null;

const getMongoUri = () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI must be configured.');
  return process.env.MONGO_URI;
};

const sanitizeTournamentNames = (tournament) => {
  if (!tournament || typeof tournament !== 'object') return tournament;
  const data = sanitizePublicPersonalData(tournament);
  const withoutPersonalContact = (entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const safeEntry = { ...entry };
    for (const key of ['email', 'phone', 'idNumber', 'studentId', 'studentID', 'fideId']) delete safeEntry[key];
    return safeEntry;
  };
  if (Array.isArray(data.playersList)) data.playersList = data.playersList.map(player => ({
    ...withoutPersonalContact(player), name: stripStudentIdFromName(player?.name)
  }));
  if (Array.isArray(data.registrations)) data.registrations = data.registrations.map(registration => ({
    ...withoutPersonalContact(registration), name: stripStudentIdFromName(registration?.name)
  }));
  if (Array.isArray(data.matches)) data.matches = data.matches.map(match => ({
    ...match,
    white: ['BYE', 'TBD'].includes(String(match?.white || '').toUpperCase()) || /^Winner of\b/i.test(String(match?.white || '')) ? match.white : stripStudentIdFromName(match?.white),
    black: ['BYE', 'TBD'].includes(String(match?.black || '').toUpperCase()) || /^Winner of\b/i.test(String(match?.black || '')) ? match.black : stripStudentIdFromName(match?.black)
  }));
  if (Array.isArray(data.podium)) data.podium = data.podium.map(player => ({ ...withoutPersonalContact(player), name: stripStudentIdFromName(player?.name) }));
  if (data.winner) data.winner = stripStudentIdFromName(data.winner);
  // Availability windows are schedule data, not contact data: ship a key-sanitized copy
  // so the mutual free-hours panel keeps working (an earlier privacy pass dropped the
  // map entirely and silently disabled the feature).
  const safePlayersAvailability = sanitizePlayersAvailability(data.playersAvailability);
  delete data.playersAvailability;
  if (Object.keys(safePlayersAvailability).length > 0) data.playersAvailability = safePlayersAvailability;
  for (const mapName of ['playerProfiles', 'playerAvatars']) {
    if (!data[mapName] || typeof data[mapName] !== 'object') continue;
    data[mapName] = Object.fromEntries(Object.entries(data[mapName]).map(([key, value]) => {
      if (key.includes('@')) return null;
      const safeKey = /\d{5,}/.test(key) ? stripStudentIdFromName(key) : key;
      const safeValue = value && typeof value === 'object' && value.name
        ? { ...value, name: stripStudentIdFromName(value.name) }
        : value;
      return [safeKey, safeValue];
    }).filter(Boolean));
  }
  return data;
};

// In-memory micro-cache to smoothly handle high-concurrency spikes (100+ concurrent users)
const memCache = new Map();
const getCached = (key) => {
  const item = memCache.get(key);
  if (item && item.expiry > Date.now()) return item.data;
  memCache.delete(key);
  return null;
};
const setCached = (key, data, ttlMs = 5000) => {
  memCache.set(key, { data, expiry: Date.now() + ttlMs });
};
const clearCache = (prefix = '') => {
  if (!prefix) return memCache.clear();
  for (const key of memCache.keys()) {
    if (key.startsWith(prefix)) memCache.delete(key);
  }
};

const getMongoOptions = () => ({
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 15000,
  socketTimeoutMS: 30000,
  tls: true,
  maxPoolSize: process.env.VERCEL ? 2 : 25, // Auto-scales to 25 connections in standalone node server (supports 100+ concurrent users effortlessly)
  minPoolSize: 0,
  maxIdleTimeMS: 15000
});

const connectDB = async (req, res, next) => {
  // Bypass database connection check for the diagnostics endpoint itself
  if (req.path.includes('db-test') || req.url.includes('db-test')) {
    return next();
  }
  // Test harness escape hatch: lets route-level tests (auth, validation) run
  // without a database. Never set outside the test suites.
  if (process.env.ZC_SKIP_DB === '1') {
    return next();
  }

  const state = mongoose.connection.readyState;
  
  // 1 = connected
  if (state === 1) {
    try {
      await ensureEmailDeliveryIndexes();
      return next();
    } catch (err) {
      console.error('Email delivery indexes could not be initialized:', err.message);
      return res.status(503).json({ error: 'Email delivery storage is unavailable' });
    }
  }

  try {
    if (!cachedDbPromise || state === 0 || state === 3) {
      console.log('Establishing MongoDB Atlas connection (serverless)...');
      const uri = getMongoUri();
      cachedDbPromise = mongoose.connect(uri, getMongoOptions());
    }
    await cachedDbPromise;
    await ensureEmailDeliveryIndexes();
    next();
  } catch (err) {
    // The driver's own reason is the only thing that makes this diagnosable: "bad auth",
    // "not authorized on <db>", "querySrv ENOTFOUND", a timeout. It never contains the
    // connection string, so keep it in the log and keep it out of the public response.
    console.error('Database connection failed in middleware:', describeMongoFailure(err));
    cachedDbPromise = null;
    res.status(500).json({ error: 'Database connection failed (middleware connect)' });
  }
};

app.use(connectDB);

// --- MongoDB Schema & Model ---
const ApplicationSchema = new mongoose.Schema({
  name: { type: String, required: true, default: 'Applicant' },
  email: { type: String, required: true },
  idNumber: { type: String, default: '' },
  phone: { type: String, default: '' },
  major: { type: String, default: 'General' },
  batch: { type: String, default: '2026' },
  roleTitle: { type: String, default: 'Member' },
  department: { type: String, default: 'General Committee' },
  status: { type: String, default: 'Pending', enum: ['Pending', 'Accepted', 'Rejected'] },
  roleSpecificData: { type: mongoose.Schema.Types.Mixed, default: {} },
  submissionDate: { type: Date, default: Date.now }
});

const Application = mongoose.model('Application', ApplicationSchema, 'chess_club');

// --- Tournament Schema & Model ---
const TournamentSchema = new mongoose.Schema({
  title: { type: String, required: true, default: 'Untitled Tournament' },
  type: { type: String, default: 'Swiss' },
  status: { type: String, default: 'Upcoming' },
  startDate: { type: String, default: () => new Date().toISOString().split('T')[0] }, // Format: YYYY-MM-DD
  endDate: { type: String, default: 'Unknown' }, // Format: YYYY-MM-DD or 'Unknown'
  time: { type: String, default: 'TBD' },
  location: { type: String, default: 'Zewail Chess Club' },
  description: { type: String, default: '' },
  image: { type: String, default: '' },
  players: { type: Number, default: 0 },
  detailsUrl: { type: String, default: '' },
  playersList: [{
    name: { type: String, default: 'Player' },
    rating: { type: Number, default: 1200 },
    major: { type: String, default: 'General' },
    eligibleFromRound: { type: Number, default: 1, min: 1 }
  }],
  registrations: [{
    email: { type: String, required: true },
    name: { type: String, required: true },
    status: { type: String, default: 'Pending', enum: ['Pending', 'Approved', 'Rejected'] }
  }],
  matches: [{
    round: { type: Number, default: 1 },
    white: { type: String, default: 'TBD' },
    black: { type: String, default: 'TBD' },
    result: { type: String, default: 'pending' },
    bracket: { type: String, default: 'upper' },
    matchTime: { type: String, default: '' },
    location: { type: String, default: '' },
    reminderSent15Min: { type: Boolean, default: false }
  }],
  // Players a staff member removed. The roster rebuild below recreates any registration
  // that has no matching row, so without this a removed player reappears on reload.
  removedPlayers: { type: [String], default: [] },
  predictionsEnabled: { type: Boolean, default: false },
  predictionEmailNoticeKeys: { type: [String], default: [] },
  dailyPairingPngNoticeKeys: { type: [String], default: [] },
  rounds: { type: Number, default: 0 }, // Total planned rounds
  tieBreakOrder: { type: [String], default: ['DE', 'BH-C1', 'SB'] },
  winner: { type: String, default: '' },
  podium: [{
    place: { type: Number },
    name: { type: String },
    points: { type: Number }
  }],
  createdAt: { type: Date, default: Date.now }
});

TournamentSchema.index({ startDate: 1 });
TournamentSchema.index({ status: 1, startDate: 1 });
TournamentSchema.index({ 'registrations.email': 1 });
const Tournament = mongoose.model('Tournament', TournamentSchema, 'tournaments');

const TournamentPredictionSchema = new mongoose.Schema({
  tournamentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', required: true },
  matchId: { type: String, required: true },
  round: { type: Number, required: true },
  voterEmail: { type: String, required: true, lowercase: true, trim: true },
  winnerName: { type: String, required: true, trim: true }
}, { timestamps: true });
TournamentPredictionSchema.index({ tournamentId: 1, matchId: 1, voterEmail: 1 }, { unique: true });
const TournamentPrediction = mongoose.model('TournamentPrediction', TournamentPredictionSchema, 'tournament_predictions');

// --- Chess Hub: chess.com club tournaments, results and featured games ---
const ChessHubTournamentSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
  urlID: { type: String, required: true, trim: true },
  sourceUrl: { type: String, trim: true },
  // Values brought in by the chess.com sync (never edited directly).
  syncedName: { type: String, trim: true },
  syncedDescription: { type: String, trim: true, default: '' },
  syncedTimeClass: { type: String, trim: true, lowercase: true, default: '' },
  syncedTimeControl: { type: String, trim: true, default: '' },
  syncedStartsAt: Date,
  syncedFinishesAt: Date,
  syncedStatus: { type: String, trim: true, lowercase: true, default: 'unknown' },
  autoResults: [{ place: Number, username: String, points: Number, advanced: Boolean }],
  // Automatic results sync. autoResults holds the fetched standings; these fields
  // describe where they came from. manualResults are never touched by the sync and
  // still take precedence when both exist.
  autoResultsFetchStatus: { type: String, enum: ['', 'pending', 'synced', 'partial', 'failed'], default: '' },
  autoResultsFetchedAt: Date,
  autoResultsCompletedAt: Date,
  autoResultsAttemptedAt: Date,
  autoResultsFetchError: { type: String, trim: true, default: '' },
  autoResultsDiagnostics: {
    source: { type: String, trim: true, default: '' },
    format: { type: String, trim: true, default: '' },
    formatLabel: { type: String, trim: true, default: '' },
    completeness: { type: String, trim: true, default: '' },
    placesComplete: Boolean,
    placeBasis: { type: String, trim: true, default: '' },
    playerCount: Number,
    entrantCount: Number,
    roundsRead: Number,
    roundsTotal: Number,
    roundLimitReached: Boolean,
    groupCount: Number,
    gamesSeen: Number,
    winners: [{ place: Number, username: String }],
    winnerBasis: { type: String, trim: true, default: '' },
    warnings: [String],
    unavailable: [String],
    savedRows: Boolean,
    fetchedAt: Date
  },
  // Admin-entered layer: overrides win over synced values and are never overwritten by sync.
  nameOverride: { type: String, trim: true, default: '' },
  description: { type: String, trim: true, default: '' },
  timeClassOverride: { type: String, trim: true, lowercase: true, default: '' },
  timeControlOverride: { type: String, trim: true, default: '' },
  startsAtOverride: Date,
  finishesAtOverride: Date,
  statusOverride: { type: String, enum: ['', 'upcoming', 'live', 'completed', 'unknown'], default: '' },
  manualResults: [{
    place: Number,
    username: { type: String, trim: true },
    points: Number,
    note: { type: String, trim: true, default: '' },
    memberEmail: { type: String, trim: true, lowercase: true, default: '' },
    memberName: { type: String, trim: true, default: '' }
  }],
  // When an admin last wrote standings by hand (or saved a fetched draft). Used to
  // warn before a freshly fetched draft would replace manual work.
  manualResultsUpdatedAt: Date,
  featuredGame: {
    pgn: { type: String, default: '' },
    white: { type: String, default: '' },
    black: { type: String, default: '' },
    result: { type: String, default: '' },
    whiteElo: Number,
    blackElo: Number,
    url: { type: String, default: '' },
    description: { type: String, trim: true, default: '' },
    selectedBy: { type: String, trim: true, lowercase: true, default: '' },
    selectedAt: Date,
    // How this game got here: the club picked it, or the Hub's stated rule did.
    pickedBy: { type: String, enum: ['', 'admin', 'auto'], default: '' },
    pickRule: { type: String, trim: true, default: '' },
    pickSignals: { type: [String], default: [] },
    moveCount: Number
  },
  // The automatic pick's own bookkeeping, so a tournament that has no qualifying
  // game is recorded rather than retried on every run.
  featuredPickStatus: { type: String, trim: true, default: '' },
  featuredPickAttemptedAt: Date,
  featuredPickRule: { type: String, trim: true, default: '' },
  featuredPickConsidered: Number,
  published: { type: Boolean, default: false },
  syncedAt: Date,
  syncError: { type: String, default: '' },
  createdBy: { type: String, trim: true, lowercase: true, default: '' }
}, { timestamps: true });
ChessHubTournamentSchema.index({ statusOverride: 1, syncedStatus: 1, 'syncedStartsAt': -1 });
ChessHubTournamentSchema.index({ published: 1, syncedFinishesAt: -1 });
const ChessHubTournament = mongoose.model('ChessHubTournament', ChessHubTournamentSchema, 'chesshub_tournaments');

// --- Automatic Chess.com tournament discovery ---------------------------------
// Candidates live in their own collection so nothing here can leak into the public
// Chess Hub. A candidate only becomes a ChessHubTournament when an admin approves
// it (or when the confidence rules mark it verified); approval reuses the existing
// register + sync path so there is exactly one way tournaments are created.
const ChessHubDiscoveryCandidateSchema = new mongoose.Schema({
  tournamentSlug: { type: String, required: true, unique: true, trim: true, lowercase: true },
  tournamentUrl: { type: String, trim: true, default: '' },
  canonicalUrl: { type: String, trim: true, default: '' },
  firstDiscoveredAt: Date,
  lastDiscoveredAt: Date,
  discoveredFrom: [{ type: String, enum: ['tournaments', 'archives', 'admin'] }],
  participantUsernames: [{ type: String, trim: true, lowercase: true }],
  participantCount: { type: Number, default: 0, min: 0 },
  sourceUsernames: [{ type: String, trim: true, lowercase: true }],
  tournamentKind: { type: String, trim: true, default: 'unknown' },
  confidence: { type: Number, default: 0, min: 0, max: 100 },
  confidenceLevel: { type: String, enum: ['low', 'medium', 'high', 'verified'], default: 'low' },
  evidence: [{ type: String, trim: true }],
  tournamentMetadata: {
    name: { type: String, trim: true, default: '' },
    creator: { type: String, trim: true, default: '' },
    status: { type: String, trim: true, default: '' },
    url: { type: String, trim: true, default: '' },
    startsAt: Date,
    finishesAt: Date,
    type: { type: String, trim: true, default: '' },
    timeClass: { type: String, trim: true, default: '' },
    timeControl: { type: String, trim: true, default: '' },
    registeredUserCount: { type: Number, default: 0 },
    totalRounds: { type: Number, default: 0 },
    rounds: [{ type: String }]
  },
  reviewStatus: { type: String, enum: ['pending', 'approved', 'rejected', 'registered'], default: 'pending', index: true },
  reviewedBy: { type: String, trim: true, lowercase: true, default: '' },
  reviewedAt: Date,
  reviewNote: { type: String, trim: true, default: '' },
  registeredSlug: { type: String, trim: true, default: '' },
  lastCheckedAt: Date,
  checkFailures: { type: Number, default: 0, min: 0 },
  syncError: { type: String, trim: true, default: '' },
  etag: { type: String, trim: true, default: '' }
}, { timestamps: true });
// Review queue ordering and the dedup guarantee.
ChessHubDiscoveryCandidateSchema.index({ reviewStatus: 1, confidence: -1 });
ChessHubDiscoveryCandidateSchema.index({ lastDiscoveredAt: -1 });
const ChessHubDiscoveryCandidate = mongoose.model('ChessHubDiscoveryCandidate', ChessHubDiscoveryCandidateSchema, 'chesshub_discovery_candidates');

// --- Announcements -------------------------------------------------------------
// The homepage news cards were a hardcoded array in the React page: changing a card
// meant a deploy. An announcement is now a record the club edits in the admin panel,
// with its own image, and the homepage reads whatever is published.
const AnnouncementSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
  title: { type: String, required: true, trim: true },
  body: { type: String, default: '' },
  category: { type: String, default: 'club', trim: true },
  categoryLabel: { type: String, default: 'Club', trim: true },
  link: { type: String, default: '', trim: true },
  linkLabel: { type: String, default: '', trim: true },
  pinned: { type: Boolean, default: false },
  status: { type: String, enum: ['draft', 'published'], default: 'draft' },
  publishedAt: { type: Date, default: null },
  // Uploaded pictures live in the document and are served only by our own route. The
  // version is a hash of the bytes, so replacing a picture is a new URL and the old one
  // ages out of every cache by itself.
  image: {
    data: Buffer,
    contentType: String,
    version: String,
    byteSize: Number
  },
  // A picture that already ships with the site (the seeded card) keeps its file path.
  imagePath: { type: String, default: '' },
  createdBy: { type: String, default: '' }
}, { timestamps: true });

const Announcement = mongoose.model('Announcement', AnnouncementSchema, 'announcements');

const ANNOUNCEMENT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ANNOUNCEMENT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

// One validator for every announcement picture: only a real image data URL, only the
// three types a browser can draw, and a hard size ceiling after decoding.
const parseAnnouncementImage = (value) => {
  const raw = String(value || '').trim();
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!match) return { error: 'The picture must be a PNG, JPEG or WebP image.' };
  const contentType = match[1].toLowerCase();
  if (!ANNOUNCEMENT_IMAGE_TYPES.includes(contentType)) {
    return { error: 'The picture must be a PNG, JPEG or WebP image.' };
  }
  let buffer;
  try {
    buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  } catch (_) {
    return { error: 'That picture could not be read.' };
  }
  if (!buffer || buffer.length === 0) return { error: 'That picture could not be read.' };
  if (buffer.length > ANNOUNCEMENT_IMAGE_MAX_BYTES) {
    return { error: 'That picture is larger than 2 MB. Please choose a smaller one.' };
  }
  const version = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
  return { buffer, contentType, version, byteSize: buffer.length };
};

const announcementSlug = (title, fallbackId) => {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 70);
  return base || `announcement-${fallbackId || Date.now()}`;
};

const announcementImageUrl = (doc) => {
  if (doc?.image?.data && doc.image.contentType) {
    return `/api/announcements/${encodeURIComponent(doc.slug)}/image?v=${doc.image.version || ''}`;
  }
  return doc?.imagePath || '';
};

const serializeAnnouncement = (doc) => ({
  id: String(doc._id),
  slug: doc.slug,
  title: doc.title,
  body: doc.body || '',
  category: doc.category || 'club',
  categoryLabel: doc.categoryLabel || 'Club',
  link: doc.link || '',
  linkLabel: doc.linkLabel || '',
  pinned: Boolean(doc.pinned),
  status: doc.status || 'draft',
  publishedAt: doc.publishedAt || null,
  date: doc.publishedAt
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date(doc.publishedAt))
    : '',
  image: announcementImageUrl(doc),
  hasImage: Boolean(doc?.image?.data || doc?.imagePath)
});

// Seeded once, and only when the collection is empty, so the homepage keeps the
// announcement it is showing today while it moves from the hardcoded array to records.
const ensureAnnouncementSeed = async () => {
  try {
    const existing = await Announcement.estimatedDocumentCount();
    if (existing > 0) return;
    await Announcement.create([
      {
        slug: 'introducing-chess-hub',
        title: '\u2694\ufe0f Introducing Chess Hub',
        body: 'Every club night now has a home. All Chess.com club tournaments in one page: who played, where you finished, and the points you earned.\n\nPawn 0 \u00b7 Knight 25 \u00b7 Bishop 55 \u00b7 Rook 90 \u00b7 King 140\n\nLink your Chess.com account on your profile and your results show up automatically.',
        category: 'chesshub',
        categoryLabel: 'Chess Hub',
        link: '/chesshub',
        linkLabel: 'Open Chess Hub',
        pinned: true,
        status: 'published',
        publishedAt: new Date('2026-12-11T10:00:00Z'),
        imagePath: '/Images/News/chesshub-season-card.jpg',
        createdBy: 'seed'
      },
      {
        slug: 'weekly-puzzle-is-live',
        title: 'Weekly Puzzle is Live!',
        body: 'A new tactical puzzle challenge has been posted. Solve it to earn points and climb the leaderboard.',
        category: 'puzzle',
        categoryLabel: 'Puzzle Challenge',
        link: '/puzzlechallenge',
        linkLabel: 'Solve Now',
        pinned: false,
        status: 'draft',
        createdBy: 'seed'
      },
      {
        slug: 'club-applications-now-open',
        title: 'Club Applications Now Open',
        body: 'We are recruiting for the Organizing Committee, HR, PR, Multimedia, and Training departments. Apply before spots fill up!',
        category: 'recruitment',
        categoryLabel: 'Join Us',
        link: '/clubroles',
        linkLabel: 'Apply Now',
        pinned: false,
        status: 'draft',
        createdBy: 'seed'
      }
    ]);
    console.log('[Announcements] Seeded the first announcements.');
  } catch (error) {
    console.warn('[Announcements] Seed skipped:', error.message);
  }
};

// Singleton checkpoint document: one per club. Every scan step resumes from here.
const ChessHubDiscoveryStateSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'discovery' },
  clubSlug: { type: String, trim: true, default: 'zewail-city-ust' },
  members: [{
    username: { type: String, trim: true, lowercase: true },
    joinedAt: Date,
    linked: { type: Boolean, default: false },
    displayName: { type: String, trim: true, default: '' },
    memberEmail: { type: String, trim: true, lowercase: true, default: '' },
    lastScannedMonth: { type: String, trim: true, default: '' },
    archiveComplete: { type: Boolean, default: false }
  }],
  membersFetchedAt: Date,
  membersVersion: { type: Number, default: 0 },
  scanCursor: { type: String, trim: true, default: '' },
  // Which member-list version the last completed scan covered. A scan is only
  // repeated when membersVersion moves past it, so cron passes stay cheap.
  scannedMembersVersion: { type: Number, default: 0 },
  lastScanAt: Date,
  lastArchiveScanAt: Date,
  lastRunAt: Date,
  lastRunSummary: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: true });
const ChessHubDiscoveryState = mongoose.model('ChessHubDiscoveryState', ChessHubDiscoveryStateSchema, 'chesshub_discovery_state');

// Hall of Fame & Winners + High Board History — single source of truth for the
// club's historical records (migrated from the static content in History.jsx).
// One collection, discriminated by `kind`: 'winner' (champions gallery),
// 'podium' (curated boys/girls podium slot) and 'highboard_term' (academic year).
const ClubHistoryRecordSchema = new mongoose.Schema({
  kind: { type: String, enum: ['winner', 'podium', 'highboard_term'], required: true },
  stableId: { type: String, unique: true, sparse: true },
  order: { type: Number, default: 0 },
  // winner + podium fields
  name: String,
  role: String,
  desc: String,
  image: String,
  trophies: String,
  category: String,
  podium: String,
  place: String,
  firstName: String,
  stats: String,
  badge: String,
  avatar: String,
  tied: [{ name: String, avatar: String, badge: String }],
  // One card per person: the wins behind the card (eventKey is the idempotency
  // key), other spellings of the person's name, and the card that absorbed this
  // one when two cards for the same person were merged (the read endpoint skips it).
  achievements: [{ eventKey: String, label: String, place: Number, category: String, _id: false }],
  aliases: [String],
  legacyDesc: String,
  legacyTrophies: String,
  supersededBy: String,
  placementOverride: Boolean,
  // highboard_term fields
  year: String,
  isCurrent: Boolean,
  // A member entry is one person holding one position for (part of) a term.
  // The same person may appear multiple times within a term (position changes
  // with individual start/end dates) or across terms — that is history, not a
  // duplicate. `email` optionally references their registered app account;
  // `name: 'Unknown'` marks an unidentified historical position.
  members: [{
    name: String,
    role: String,
    major: String,
    batch: String,
    image: String,
    email: String,
    startedAt: String,
    endedAt: String,
    note: String
  }],
  // highboard terms supersede each other: only one may be current at a time
  supersededAt: Date
}, { timestamps: true });
const ClubHistoryRecord = mongoose.model('ClubHistoryRecord', ClubHistoryRecordSchema, 'club_history_records');

// Deletion tombstones: a record an admin removed must not be resurrected by the
// startup seed on the next cold start.
const ClubHistoryDeletionSchema = new mongoose.Schema({
  stableId: { type: String, unique: true },
  deletedAt: { type: Date, default: Date.now },
  deletedBy: String
}, { timestamps: true });
const ClubHistoryDeletion = mongoose.model('ClubHistoryDeletion', ClubHistoryDeletionSchema, 'club_history_deletions');


const TournamentFeedbackSchema = new mongoose.Schema({
  tournamentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', required: true },
  tournamentTitle: { type: String, required: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  playerName: { type: String, required: true },
  contributions: [{ type: String }],
  otherText: { type: String, default: '', maxlength: 500 },
  rating: { type: Number, required: true, min: 1, max: 5 },
  highlightTags: [{ type: String }],
  improvements: { type: String, default: '', maxlength: 3000 },
  submittedAt: { type: Date, default: Date.now }
}, { timestamps: true });
TournamentFeedbackSchema.index({ tournamentId: 1, email: 1 }, { unique: true });
const TournamentFeedback = mongoose.model('TournamentFeedback', TournamentFeedbackSchema, 'tournament_feedback');

// --- In-Memory Mock Tournament Sandbox (Zero MongoDB impact) ---
// Any tournament created with isMock: true, or with id starting with "mock-",
// lives 100% in local server memory and NEVER writes to or touches MongoDB.
const mockTournaments = new Map();

class MockTournamentDoc {
  constructor(data) {
    this._id = data._id || `mock-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
    this.title = data.title || 'Mock Test Tournament';
    this.type = data.type || 'Swiss';
    this.status = data.status || 'Upcoming';
    this.startDate = data.startDate || new Date().toISOString().split('T')[0];
    this.endDate = data.endDate || 'Unknown';
    this.time = data.time || 'TBD';
    this.location = data.location || 'Local Sandbox';
    this.description = data.description || '';
    this.image = data.image || '';
    this.players = data.players || (data.playersList ? data.playersList.length : 0);
    this.detailsUrl = data.detailsUrl || '';
    this.rounds = data.rounds || 0;
    this.predictionsEnabled = Boolean(data.predictionsEnabled);
    this.predictionEmailNoticeKeys = Array.isArray(data.predictionEmailNoticeKeys) ? [...data.predictionEmailNoticeKeys] : [];
    this.dailyPairingPngNoticeKeys = Array.isArray(data.dailyPairingPngNoticeKeys) ? [...data.dailyPairingPngNoticeKeys] : [];
    this.tieBreakOrder = Array.isArray(data.tieBreakOrder) ? [...data.tieBreakOrder] : ['DE', 'BH-C1', 'SB'];
    this.winner = data.winner || '';
    this.podium = data.podium || [];
    this.playersList = Array.isArray(data.playersList) ? [...data.playersList] : [];
    this.registrations = Array.isArray(data.registrations) ? [...data.registrations] : [];
    this.matches = Array.isArray(data.matches) ? data.matches.map(m => ({
      _id: m._id || new mongoose.Types.ObjectId().toString(),
      round: m.round || 1,
      white: m.white || 'TBD',
      black: m.black || 'TBD',
      result: m.result || 'pending',
      bracket: m.bracket || 'upper',
      matchTime: m.matchTime || '',
      location: m.location || '',
      reminderSent15Min: false
    })) : [];
    this.isMock = true;
    this.createdAt = data.createdAt || new Date();

    // Attach matches.id subdocument lookup
    this.matches.id = (matchId) => {
      return this.matches.find(m => String(m._id) === String(matchId));
    };
  }

  async save() {
    // Ensure all matches have an _id
    if (Array.isArray(this.matches)) {
      this.matches.forEach(m => {
        if (!m._id) m._id = new mongoose.Types.ObjectId().toString();
      });
      this.matches.id = (matchId) => {
        return this.matches.find(m => String(m._id) === String(matchId));
      };
    }
    mockTournaments.set(String(this._id), this);
    return this;
  }

  toObject() {
    return {
      _id: this._id,
      title: this.title,
      type: this.type,
      status: this.status,
      startDate: this.startDate,
      endDate: this.endDate,
      time: this.time,
      location: this.location,
      description: this.description,
      image: this.image,
      players: this.players,
      detailsUrl: this.detailsUrl,
      rounds: this.rounds,
      predictionsEnabled: this.predictionsEnabled,
      predictionEmailNoticeKeys: this.predictionEmailNoticeKeys,
      dailyPairingPngNoticeKeys: this.dailyPairingPngNoticeKeys,
      tieBreakOrder: this.tieBreakOrder,
      winner: this.winner,
      podium: this.podium,
      playersList: this.playersList,
      registrations: this.registrations,
      matches: this.matches,
      isMock: true,
      createdAt: this.createdAt
    };
  }
}

const isMockId = (id) => String(id || '').startsWith('mock-');

// Helper to auto-generate sample mock tournament on demand
const createSample42pSwissMock = () => {
  const t = new MockTournamentDoc({
    _id: 'mock-swiss-42p',
    title: 'Sandbox 42-Player 5-Round Swiss Test',
    type: 'Swiss',
    status: 'Ongoing',
    rounds: 5,
    location: 'Zewail City Campus Lounge',
    description: 'In-memory sandbox test tournament for FIDE 5-round Swiss pairing validation (Never stored in MongoDB).'
  });

  const majors = ['CSAI', 'Nanotechnology', 'Aerospace', 'BMS', 'CIE', 'Physics'];
  const playersList = [];
  for (let i = 1; i <= 42; i++) {
    playersList.push({
      name: `Player ${String(i).padStart(2, '0')}`,
      email: `player${String(i).padStart(2, '0')}@zewailcity.edu.eg`,
      rating: 1200 + ((i * 23) % 850),
      major: majors[i % majors.length]
    });
  }
  t.playersList = playersList;
  t.players = 42;

  // Pre-seed 5 completed rounds with matches
  // Sort seeded players by rating
  const sorted = [...playersList].sort((a, b) => b.rating - a.rating);
  let currentScores = {};
  sorted.forEach(p => currentScores[p.name] = 0);

  for (let r = 1; r <= 5; r++) {
    // Pair adjacent in score group
    const roundPlayers = [...sorted].sort((a, b) => {
      if (currentScores[b.name] !== currentScores[a.name]) return currentScores[b.name] - currentScores[a.name];
      return b.rating - a.rating;
    });

    for (let i = 0; i < roundPlayers.length; i += 2) {
      const p1 = roundPlayers[i];
      const p2 = roundPlayers[i + 1];
      const outcome = (i % 3 === 0) ? "1-0" : (i % 3 === 1) ? "0-1" : "1/2-1/2";
      if (outcome === "1-0") currentScores[p1.name] += 1;
      else if (outcome === "0-1") currentScores[p2.name] += 1;
      else { currentScores[p1.name] += 0.5; currentScores[p2.name] += 0.5; }

      t.matches.push({
        _id: new mongoose.Types.ObjectId().toString(),
        round: r,
        white: (r % 2 === 1) ? p1.name : p2.name,
        black: (r % 2 === 1) ? p2.name : p1.name,
        result: outcome,
        bracket: 'upper'
      });
    }
  }

  // Mark completed and set podium/winner for completed swiss test
  const finalStandings = [...sorted].sort((a, b) => {
    if (currentScores[b.name] !== currentScores[a.name]) return currentScores[b.name] - currentScores[a.name];
    return b.rating - a.rating;
  });
  t.status = 'Completed';
  t.winner = finalStandings[0]?.name || 'Player 01';
  t.podium = [
    { place: 1, name: finalStandings[0]?.name || 'Player 01' },
    { place: 2, name: finalStandings[1]?.name || 'Player 02' },
    { place: 3, name: finalStandings[2]?.name || 'Player 03' }
  ];

  mockTournaments.set('mock-swiss-42p', t);
  return t;
};

const getMockTournament = (id) => {
  const key = String(id || '');
  if (!mockTournaments.has(key) && key === 'mock-swiss-42p') {
    return createSample42pSwissMock();
  }
  return mockTournaments.get(key);
};

app.get('/api/health', (req, res) => {
  const databaseState = mongoose.connection.readyState;
  res.status(databaseState === 1 ? 200 : 503).json({
    ok: databaseState === 1,
    database: databaseState === 1 ? 'connected' : 'unavailable',
    timestamp: new Date().toISOString()
  });
});

// --- User Schema & Model ---
const UserSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  googleId: { type: String, default: undefined },
  name: { type: String, default: "" },
  idNumber: { type: String, default: "" },
  phone: { type: String, default: "" },
  major: { type: String, default: "" },
  batch: { type: String, default: "" },
  role: { type: String, default: 'member' },
  profileImage: { type: String, default: "" },
  // When the picture last changed, so the photo URL can carry a version even for a
  // member whose face comes from a linked Chess.com account.
  photoUpdatedAt: { type: Date, default: null },
  
  // Chess Profile & Rating Fields
  fideRating: { type: Number, default: 0 },
  fideId: { type: String, default: "" },
  chessComRating: { type: Number, default: 0 },
  chessComRapidRating: { type: Number, default: 0 },
  chessComBlitzRating: { type: Number, default: 0 },
  chessComBulletRating: { type: Number, default: 0 },
  chessComPlayerId: { type: Number, default: null },
  chessComUsername: { type: String, default: "" },
  chessComProfileLinked: { type: Boolean, default: false },
  chessComPendingUsername: { type: String, default: "" },
  chessComPendingPlayerId: { type: Number, default: null },
  chessComVerificationChallengeHash: { type: String, default: "" },
  chessComVerificationExpiresAt: { type: Date, default: null },
  chessComRatingType: { type: String, default: "" },
  chessComLastSyncedAt: { type: Date, default: null },
  lichessRating: { type: Number, default: 0 },
  lichessRapidRating: { type: Number, default: 0 },
  lichessBlitzRating: { type: Number, default: 0 },
  lichessBulletRating: { type: Number, default: 0 },
  lichessUsername: { type: String, default: "" },
  lichessUserId: { type: String, default: undefined },
  lichessProfileLinkedAt: { type: Date, default: null },
  lichessRatingType: { type: String, default: "" },
  lichessLastSyncedAt: { type: Date, default: null },
  ratingHistory: [{
    recordedAt: { type: Date, default: Date.now },
    weekStart: { type: String, default: '' },
    fideRating: { type: Number, default: 0 },
    chessComRating: { type: Number, default: 0 },
    lichessRating: { type: Number, default: 0 },
    source: { type: String, default: 'rating_update' }
  }],
  chessTitle: { type: String, default: "" },
  favOpening: { type: String, default: "" },
  bio: { type: String, default: "" },
  followers: [{ type: String }],
  following: [{ type: String }],
  challenges: [{
    fromEmail: { type: String, required: true },
    fromName: { type: String, required: true },
    timeControl: { type: String, default: '3+2 Blitz' },
    location: { type: String, default: 'Academic Building Lounge' },
    message: { type: String, default: '' },
    status: { type: String, default: 'Pending', enum: ['Pending', 'Accepted', 'Declined'] },
    createdAt: { type: Date, default: Date.now }
  }],
  verified: { type: Boolean, default: false },
  cheers: { type: Number, default: 0 },
  // Password signups start unverified; Google accounts arrive with a verified email.
  // A missing emailVerified field (older accounts) counts as verified.
  emailVerified: { type: Boolean, default: true },
  signupOtpHash: { type: String, default: '' },
  signupOtpExpiresAt: { type: Number, default: 0 },
  signupOtpAttempts: { type: Number, default: 0 },
  signupOtpLastSentAt: { type: Date },
  xpPoints: { type: Number, default: 0 },
  clubRoles: [{
    department: { type: String },
    position: { type: String },
    assignedAt: { type: Date, default: Date.now }
  }],
  lastSeen: { type: Date, default: Date.now },
  playstyle: { type: String, default: "" },
  linkedHistoricalName: { type: String, default: "" },
  availability: [{
    day: { type: String, enum: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], default: 'Sunday' },
    from: { type: String, default: '08:00' },
    to: { type: String, default: '10:00' },
    note: { type: String, default: '' }
  }],

  createdAt: { type: Date, default: Date.now }
});

UserSchema.index({ googleId: 1 }, { unique: true, sparse: true });
UserSchema.index({ name: 1 });
UserSchema.index({ lichessUserId: 1 }, { unique: true, sparse: true });
const User = mongoose.model('User', UserSchema, 'users');

// One place that answers "is this email already used?". Exact match first, then the weaker
// canonical form, so a re-used mailbox cannot slip through as a second account.
const EMAIL_REGEX_UNSAFE = /[-[\]{}()*+?.,\\^$|#\s]/g;
const findUserByEmail = async (value) => {
  const candidates = emailLookupCandidates(value);
  if (!candidates.length) return null;
  const pattern = new RegExp('^(' + candidates.map((c) => c.replace(EMAIL_REGEX_UNSAFE, '\\$&')).join('|') + ')$', 'i');
  return User.findOne({ email: pattern });
};

async function getVerifiedRequestUser(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const claims = jwt.verify(header.slice(7), JWT_SECRET);
    if (!claims.userId || !claims.email) return null;
    const user = await User.findById(claims.userId).select('email role clubRoles').lean();
    return user && String(user.email || '').trim().toLowerCase() === String(claims.email).trim().toLowerCase()
      ? user
      : null;
  } catch (error) {
    return null;
  }
}

const EmailSendLogSchema = new mongoose.Schema({
  playerId: { type: String, default: undefined },
  matchId: { type: String, default: undefined },
  emailType: { type: String, default: 'email' },
  recipient: { type: String, default: '' },
  subject: { type: String, default: '' },
  status: { type: String, enum: ['sending', 'sent', 'simulated', 'failed', 'hard_bounce', 'skipped'], default: 'sending' },
  attempts: { type: Number, default: 0 },
  attemptErrors: [{ attempt: Number, message: String, at: Date }],
  messageId: { type: String, default: '' },
  lastError: { type: String, default: '' },
  sentAt: { type: Date, default: null }
}, { timestamps: true, collection: 'email_send_logs' });
EmailSendLogSchema.index(
  { playerId: 1, matchId: 1, emailType: 1 },
  {
    unique: true,
    name: 'unique_player_match_email_type',
    partialFilterExpression: {
      playerId: { $type: 'string' },
      matchId: { $type: 'string' },
      emailType: { $type: 'string' }
    }
  }
);
const EmailSendLog = mongoose.model('EmailSendLog', EmailSendLogSchema);

const emailLogFingerprint = (email) => crypto.createHash('sha256')
  .update(String(email || '').trim().toLowerCase())
  .digest('hex');
const redactSensitiveLogText = (value) => String(value || '')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email redacted]')
  .replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, '[database URI redacted]')
  .replace(/(api[_ -]?key|authorization|bearer)\s*[:= ]\s*[^\s,;]+/gi, '$1 [secret redacted]');
const safeErrorDetails = (error) => process.env.NODE_ENV === 'production'
  ? 'The request could not be completed.'
  : redactSensitiveLogText(error?.message || 'Unknown error');

const EmailQueueJobSchema = new mongoose.Schema({
  idempotencyKey: { type: String, unique: true, sparse: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  deliveryLogId: { type: mongoose.Schema.Types.ObjectId, default: null },
  state: { type: String, enum: ['queued', 'processing', 'sent', 'failed'], default: 'queued' },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 3 },
  runAt: { type: Date, default: Date.now },
  lockedUntil: { type: Date, default: null },
  error: { type: String, default: '' }
}, { timestamps: true, collection: 'email_queue' });
EmailQueueJobSchema.index({ state: 1, runAt: 1 });
const EmailQueueJob = mongoose.model('EmailQueueJob', EmailQueueJobSchema);

const EmailPreferenceSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  unsubscribeTokenHash: { type: String, default: undefined, unique: true, sparse: true },
  notificationsEnabled: { type: Boolean, default: true },
  invalidAt: { type: Date, default: null },
  invalidReason: { type: String, default: '' },
  unsubscribedAt: { type: Date, default: null }
}, { timestamps: true, collection: 'email_preferences' });
const EmailPreference = mongoose.model('EmailPreference', EmailPreferenceSchema);

const EmailDailyCounterSchema = new mongoose.Schema({
  dayKey: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 }
}, { timestamps: true, collection: 'email_daily_counters' });
const EmailDailyCounter = mongoose.model('EmailDailyCounter', EmailDailyCounterSchema);

const EmailWebhookEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  eventType: { type: String, default: '' },
  receivedAt: { type: Date, default: Date.now }
}, { collection: 'email_webhook_events' });
const EmailWebhookEvent = mongoose.model('EmailWebhookEvent', EmailWebhookEventSchema);

let emailDeliveryIndexesPromise = null;
const hashHistoricalEmailRecipients = async () => {
  const oldLogs = await EmailSendLog.find({ recipient: /@/ }).select('_id recipient').lean();
  if (oldLogs.length === 0) return;
  await EmailSendLog.bulkWrite(oldLogs.map(log => ({
    updateOne: { filter: { _id: log._id }, update: { $set: { recipient: emailLogFingerprint(log.recipient) } } }
  })));
};
const ensureEmailDeliveryIndexes = () => {
  if (!emailDeliveryIndexesPromise) {
    emailDeliveryIndexesPromise = Promise.all([
      EmailSendLog.createIndexes(),
      EmailQueueJob.createIndexes(),
      EmailPreference.createIndexes(),
      EmailDailyCounter.createIndexes(),
      EmailWebhookEvent.createIndexes()
    ]).then(hashHistoricalEmailRecipients).catch(error => {
      emailDeliveryIndexesPromise = null;
      throw error;
    });
  }
  return emailDeliveryIndexesPromise;
};

const EmailChangeVerificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
  newEmail: { type: String, required: true, lowercase: true, trim: true },
  codeHash: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });
EmailChangeVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const EmailChangeVerification = mongoose.model(
  'EmailChangeVerification',
  EmailChangeVerificationSchema,
  'email_change_verifications'
);

const LichessOAuthStateSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  stateHash: { type: String, required: true, unique: true },
  codeVerifier: { type: String, required: true },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });
LichessOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const LichessOAuthState = mongoose.model(
  'LichessOAuthState',
  LichessOAuthStateSchema,
  'lichess_oauth_states'
);

const TrainingAssessmentSchema = new mongoose.Schema({
  traineeEmail: { type: String, required: true, lowercase: true, trim: true },
  traineeName: { type: String, default: '' },
  trainerEmail: { type: String, required: true, lowercase: true, trim: true },
  trainerName: { type: String, default: '' },
  weekStart: { type: String, required: true },
  skillTier: { type: String, required: true, enum: ['new', 'beginner', 'intermediate', 'advanced'] },
  notes: { type: String, default: '', maxlength: 500 },
  updatedAt: { type: Date, default: Date.now }
});
TrainingAssessmentSchema.index({ traineeEmail: 1, weekStart: 1 }, { unique: true });
const TrainingAssessment = mongoose.model('TrainingAssessment', TrainingAssessmentSchema, 'training_assessments');

const TrainingAttendanceSchema = new mongoose.Schema({
  traineeEmail: { type: String, required: true, lowercase: true, trim: true },
  traineeName: { type: String, required: true },
  sessionDate: { type: String, required: true },
  present: { type: Boolean, required: true },
  trainerEmail: { type: String, required: true, lowercase: true, trim: true },
  updatedAt: { type: Date, default: Date.now }
});
TrainingAttendanceSchema.index({ traineeEmail: 1, sessionDate: 1 }, { unique: true });
const TrainingAttendance = mongoose.model('TrainingAttendance', TrainingAttendanceSchema, 'training_attendance');

// Training access comes from the shared capability table, like every other staff right.
const hasTrainingStaffRole = (user) => userHasCapability(user, 'training.manage');

const getAuthenticatedTrainingUser = async (req) => {
  const authorization = req.headers.authorization || '';
  if (!authorization.startsWith('Bearer ')) return null;
  try {
    const decoded = jwt.verify(authorization.slice(7), JWT_SECRET);
    if (!decoded.userId) return null;
    return await User.findById(decoded.userId);
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return null;
    throw error;
  }
};

const appendRatingSnapshotIfChanged = (user, updateFields, source) => {
  const ratingFields = ['fideRating', 'chessComRating', 'lichessRating'];
  const hasChanged = ratingFields.some((field) =>
    updateFields[field] !== undefined &&
    (Number(updateFields[field]) || 0) !== (Number(user?.[field]) || 0)
  );
  if (!hasChanged) return;

  const snapshot = {
    recordedAt: new Date(),
    weekStart: getUtcWeekStart(),
    fideRating: updateFields.fideRating !== undefined ? Number(updateFields.fideRating) || 0 : Number(user?.fideRating) || 0,
    chessComRating: updateFields.chessComRating !== undefined ? Number(updateFields.chessComRating) || 0 : getLinkedChessComRating(user),
    lichessRating: updateFields.lichessRating !== undefined ? Number(updateFields.lichessRating) || 0 : getLinkedLichessRating(user),
    source
  };
  updateFields.ratingHistory = [...(user?.ratingHistory || []), snapshot];
};

const getLinkedLichessRating = (user) => user?.lichessUserId
  ? Number(user.lichessRating) || 0
  : 0;
// The Chess.com number every list, standings table and profile shows for a member.
// It reads the three control ratings first, because the single chessComRating field
// is the older one and can still hold zero while rapid is real.
const getLinkedChessComRating = (user) => (user?.chessComProfileLinked
  ? getLinkedChessComRatingFromUser(user)
  : 0);

const createExternalApiError = (message, statusCode = 502) => Object.assign(new Error(message), { statusCode });
const fetchExternalApi = async (url, options, provider) => {
  try {
    return await fetch(url, options);
  } catch {
    throw createExternalApiError(`${provider} API request could not be completed`);
  }
};

const fetchChessComProfile = async (username) => {
  const headers = { 'User-Agent': `ZC Chess Club (${getAppBaseUrl()})` };
  const profileResponse = await fetchExternalApi(`https://api.chess.com/pub/player/${encodeURIComponent(username)}`, {
    headers,
    signal: AbortSignal.timeout(10000)
  }, 'Chess.com');
  if (profileResponse.status === 404) throw createExternalApiError('Chess.com username was not found', 404);
  if (profileResponse.status === 429) throw createExternalApiError('Chess.com is rate limiting profile requests. Please retry shortly.', 429);
  if (!profileResponse.ok) throw createExternalApiError(`Chess.com profile lookup failed (HTTP ${profileResponse.status})`);
  const player = await profileResponse.json();
  if (!player?.username) throw createExternalApiError('Chess.com returned an invalid player profile');
  const playerId = Number(player.player_id);

  const statsResponse = await fetchExternalApi(`https://api.chess.com/pub/player/${encodeURIComponent(player.username)}/stats`, {
    headers,
    signal: AbortSignal.timeout(10000)
  }, 'Chess.com');
  let stats = {};
  if (statsResponse.ok) {
    stats = await statsResponse.json();
  } else if (statsResponse.status !== 404) {
    if (statsResponse.status === 429) {
      throw createExternalApiError('Chess.com is rate limiting rating requests. Please retry shortly.', 429);
    }
    throw createExternalApiError(`Chess.com ratings could not be loaded (HTTP ${statsResponse.status})`);
  }

  return {
    username: player.username,
    // The name and picture the player chose on Chess.com. The admin control shows
    // them so the club can see it found the right person before saving.
    displayName: String(player.name || '').trim(),
    avatarUrl: safeAvatarUrl(player.avatar),
    profileUrl: String(player.url || `https://www.chess.com/member/${encodeURIComponent(player.username)}`),
    playerId: Number.isSafeInteger(playerId) && playerId > 0 ? playerId : null,
    location: player.location || '',
    ...getChessComRating(stats)
  };
};

// Just the picture. The Hub only needs the avatar, and asking for the stats as well
// meant a slow or failing ratings call could take the picture down with it.
const fetchChessComAvatarOnly = async (username) => {
  const headers = { 'User-Agent': `ZC Chess Club (${getAppBaseUrl()})` };
  const response = await fetchExternalApi(`https://api.chess.com/pub/player/${encodeURIComponent(username)}`, {
    headers,
    signal: AbortSignal.timeout(8000)
  }, 'Chess.com');
  if (!response.ok) throw createExternalApiError(`Chess.com profile lookup failed (HTTP ${response.status})`);
  const player = await response.json();
  return safeAvatarUrl(player && player.avatar);
};

const fetchLichessPublicProfile = async (username) => {
  const response = await fetchExternalApi(`https://lichess.org/api/user/${encodeURIComponent(username)}`, {
    headers: { 'User-Agent': `ZC Chess Club (${getAppBaseUrl()})` },
    signal: AbortSignal.timeout(10000)
  }, 'Lichess');
  if (response.status === 404) throw createExternalApiError('Lichess username was not found', 404);
  if (response.status === 429) throw createExternalApiError('Lichess is rate limiting profile requests. Please retry shortly.', 429);
  if (!response.ok) throw createExternalApiError(`Lichess ratings could not be loaded (HTTP ${response.status})`);
  const account = await response.json();
  if (!account?.id || !account.username) throw createExternalApiError('Lichess returned an invalid player profile');
  return { account, ...getLichessRating(account.perfs) };
};

const getLichessClientId = () => (process.env.LICHESS_CLIENT_ID || '').trim() || new URL(getAppBaseUrl()).host;

const syncConnectedProfileRatings = async () => {
  const users = await User.find({
    $or: [
      { chessComProfileLinked: true },
      { lichessUserId: { $exists: true, $nin: [null, ''] } }
    ]
  });
  const summary = { chessComSynced: 0, lichessSynced: 0, failed: 0 };

  for (const user of users) {
    if (user.chessComProfileLinked && user.chessComUsername) {
      try {
        const profile = await fetchChessComProfile(user.chessComUsername);
        appendRatingSnapshotIfChanged(user, { chessComRating: profile.rating }, 'chesscom_auto_sync');
        user.chessComUsername = profile.username;
        user.chessComRating = profile.rating;
        user.chessComRapidRating = profile.rapidRating;
        user.chessComBlitzRating = profile.blitzRating;
        user.chessComBulletRating = profile.bulletRating;
        user.chessComPlayerId = profile.playerId || null;
        user.chessComRatingType = profile.ratingType;
        user.chessComLastSyncedAt = new Date();
        await user.save();
        summary.chessComSynced += 1;
      } catch (error) {
        summary.failed += 1;
        console.warn('[Automatic rating sync] Chess.com sync failed:', error.message);
      }
    }

    if (user.lichessUserId && user.lichessUsername) {
      try {
        const profile = await fetchLichessPublicProfile(user.lichessUsername);
        if (profile.account.id.toLowerCase() !== user.lichessUserId) {
          throw new Error('The linked Lichess account no longer matches the saved account ID');
        }
        appendRatingSnapshotIfChanged(user, { lichessRating: profile.rating }, 'lichess_auto_sync');
        user.lichessUsername = profile.account.username;
        user.lichessRating = profile.rating;
        user.lichessRapidRating = profile.rapidRating;
        user.lichessBlitzRating = profile.blitzRating;
        user.lichessBulletRating = profile.bulletRating;
        user.lichessRatingType = profile.ratingType;
        user.lichessLastSyncedAt = new Date();
        await user.save();
        summary.lichessSynced += 1;
      } catch (error) {
        summary.failed += 1;
        console.warn('[Automatic rating sync] Lichess sync failed:', error.message);
      }
    }
  }

  if (summary.chessComSynced > 0 || summary.lichessSynced > 0) {
    clearCache('community_top_players_v1');
  }

  return summary;
};

let capturedRatingSnapshotWeek = '';
const captureWeeklyRatingSnapshots = async () => {
  const weekStart = getUtcWeekStart();
  if (!weekStart || capturedRatingSnapshotWeek === weekStart) return;

  const users = await User.find({
    $or: [
      { fideRating: { $gt: 0 } },
      { chessComRating: { $gt: 0 } },
      { lichessRating: { $gt: 0 } }
    ]
  }).select('fideRating chessComRating chessComProfileLinked lichessRating lichessUserId');

  for (const user of users) {
    await User.updateOne(
      { _id: user._id, 'ratingHistory.weekStart': { $ne: weekStart } },
      {
        $push: {
          ratingHistory: {
            recordedAt: new Date(),
            weekStart,
            fideRating: Number(user.fideRating) || 0,
            chessComRating: getLinkedChessComRating(user),
            lichessRating: getLinkedLichessRating(user),
            source: 'weekly_snapshot'
          }
        }
      }
    );
  }
  capturedRatingSnapshotWeek = weekStart;
};

const CommunityPostSchema = new mongoose.Schema({
  authorEmail: { type: String, required: true, index: true },
  authorName: { type: String, default: 'Club member' },
  authorAvatar: { type: String, default: '' },
  content: { type: String, required: true, maxlength: 500 },
  likes: [{ type: String }],
  createdAt: { type: Date, default: Date.now, index: true }
});
const CommunityPost = mongoose.model('CommunityPost', CommunityPostSchema, 'communityposts');

// --- Notification Schema & Model ---
const NotificationSchema = new mongoose.Schema({
  recipientEmail: { type: String, required: true, index: true },
  type: { type: String, default: 'system' },
  actorName: { type: String, default: '' },
  actorEmail: { type: String, default: '' },
  actorAvatar: { type: String, default: '' },
  message: { type: String, required: true },
  link: { type: String, default: '/' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

const Notification = mongoose.model('Notification', NotificationSchema, 'notifications');

// --- Broadcast & Email Log Schema & Model ---
const BroadcastLogSchema = new mongoose.Schema({
  adminEmail: { type: String, required: true },
  recipientType: { type: String, default: 'all' }, // 'all' | 'specific' | 'tournament'
  targetEmail: { type: String, default: '' },
  tournamentId: { type: String, default: '' },
  recipientCount: { type: Number, default: 0 },
  title: { type: String, required: true },
  message: { type: String, required: true },
  link: { type: String, default: '/' },
  channels: {
    inApp: { type: Boolean, default: true },
    email: { type: Boolean, default: true }
  },
  inAppCount: { type: Number, default: 0 },
  emailCount: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});

const BroadcastLog = mongoose.model('BroadcastLog', BroadcastLogSchema, 'broadcast_logs');

// --- Online Session & Presence Schema & Model ---
const OnlineSessionSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true },
  email: { type: String, default: '' },
  name: { type: String, default: 'Tactician' },
  role: { type: String, default: 'member' },
  avatar: { type: String, default: '' },
  currentPage: { type: String, default: 'Online' },
  currentPath: { type: String, default: '/' },
  lastSeen: { type: Date, default: Date.now, index: { expires: 300 } }
});

const OnlineSession = mongoose.model('OnlineSession', OnlineSessionSchema, 'online_sessions');

// Helper: create a notification record
async function createNotification({ recipientEmail, type, actorName, actorEmail, actorAvatar, message, link }) {
  try {
    if (!recipientEmail || !message) return;
    // Avoid self-notifications
    if (recipientEmail.toLowerCase() === actorEmail?.toLowerCase()) return;
    await Notification.create({ recipientEmail: recipientEmail.toLowerCase(), type, actorName, actorEmail, actorAvatar, message, link });
  } catch (err) {
    console.error('createNotification error:', err.message);
  }
}

// Dynamic resolution for application base URL in emails & notifications
const getAppBaseUrl = () => {
  if (process.env.CLIENT_URL && process.env.CLIENT_URL.trim()) {
    const url = process.env.CLIENT_URL.trim();
    return url.startsWith('http') ? url.replace(/\/+$/, '') : `https://${url.replace(/\/+$/, '')}`;
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL && process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()) {
    const url = process.env.VERCEL_PROJECT_PRODUCTION_URL.trim();
    return url.startsWith('http') ? url.replace(/\/+$/, '') : `https://${url.replace(/\/+$/, '')}`;
  }
  if (process.env.VERCEL_URL && process.env.VERCEL_URL.trim()) {
    const url = process.env.VERCEL_URL.trim();
    return url.startsWith('http') ? url.replace(/\/+$/, '') : `https://${url.replace(/\/+$/, '')}`;
  }
  if (process.env.VERCEL_BRANCH_URL && process.env.VERCEL_BRANCH_URL.trim()) {
    const url = process.env.VERCEL_BRANCH_URL.trim();
    return url.startsWith('http') ? url.replace(/\/+$/, '') : `https://${url.replace(/\/+$/, '')}`;
  }
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    return 'https://zc-chess-club.vercel.app';
  }
  return 'https://zc-chess-club.vercel.app';
};

const generateWinnerCelebrationEmailHtml = ({
  tournamentTitle,
  tournamentType,
  recipientName,
  winnerName,
  winnerScoreOrPoints,
  runnerUpName,
  runnerUpScoreOrPoints,
  thirdPlaceName,
  thirdPlaceScoreOrPoints,
  actionUrl
}) => {
  const appBaseUrl = getAppBaseUrl();
  const targetUrl = actionUrl ? (actionUrl.startsWith('http') ? actionUrl : `${appBaseUrl}${actionUrl}`) : appBaseUrl;

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #100e0b; color: #f5f0e6; }
        .wrapper { max-width: 620px; margin: 20px auto; background-color: #17140e; border: 1.5px solid rgba(243, 193, 68, 0.45); border-radius: 18px; overflow: hidden; box-shadow: 0 12px 36px rgba(0,0,0,0.75); }
        .header { background: radial-gradient(circle at 50% 0%, #2e2415 0%, #15120c 100%); padding: 32px 20px 24px; text-align: center; border-bottom: 2px solid #f3c144; }
        .trophy-icon { font-size: 44px; line-height: 1; margin-bottom: 8px; }
        .logo-title { color: #f3c144; font-size: 20px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase; margin: 0; }
        .event-badge { display: inline-block; background: rgba(243, 193, 68, 0.15); border: 1px solid rgba(243, 193, 68, 0.35); color: #f3c144; font-size: 11px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; padding: 4px 14px; border-radius: 999px; margin-top: 8px; }
        .content { padding: 32px 26px; }
        .champ-headline { color: #ffffff; font-size: 24px; font-weight: 900; margin: 0 0 10px; text-align: center; }
        .champ-sub { color: #bab19c; font-size: 14px; text-align: center; margin: 0 0 24px; line-height: 1.5; }
        
        .podium-table { width: 100%; border-collapse: separate; border-spacing: 0 10px; margin: 20px 0; }
        .place-row { border-radius: 12px; }
        .gold-cell { background: linear-gradient(135deg, rgba(61, 48, 22, 0.9) 0%, rgba(30, 24, 14, 0.95) 100%); border: 1.5px solid #f3c144; padding: 14px 18px; border-radius: 12px; }
        .silver-cell { background: linear-gradient(135deg, rgba(43, 46, 51, 0.8) 0%, rgba(22, 24, 27, 0.9) 100%); border: 1.5px solid rgba(209, 213, 219, 0.5); padding: 12px 18px; border-radius: 12px; }
        .bronze-cell { background: linear-gradient(135deg, rgba(51, 35, 26, 0.8) 0%, rgba(27, 19, 14, 0.9) 100%); border: 1.5px solid rgba(205, 127, 50, 0.5); padding: 12px 18px; border-radius: 12px; }
        
        .cta-container { text-align: center; margin: 32px 0 12px; }
        .cta-btn { display: inline-block; background: linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%); color: #12100d !important; font-weight: 900; font-size: 15px; text-decoration: none; padding: 14px 36px; border-radius: 999px; box-shadow: 0 4px 18px rgba(243, 193, 68, 0.45); }
        .footer { padding: 22px 20px; text-align: center; background: #0f0d0a; border-top: 1px solid rgba(255,255,255,0.06); color: #888072; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="wrapper">
        <div class="header">
          <img src="https://zc-chess-club.vercel.app/Icons/chess-clublogo.png" alt="ZC Chess Club Logo" width="48" height="48" style="display: block; margin: 0 auto 8px; border-radius: 8px;" />
          <h1 class="logo-title">Zewail City Chess Club</h1>
          <span class="event-badge">${tournamentType || 'Championship Tournament'}</span>
        </div>
        <div class="content">
          <h2 class="champ-headline">Official Tournament Results! 👑</h2>
          <p class="champ-sub">
            Dear <strong>${recipientName}</strong>, the decisive games of <strong>${tournamentTitle}</strong> have concluded. Congratulations to our podium champions!
          </p>
          
          <table class="podium-table" cellpadding="0" cellspacing="0">
            <!-- 1st Place -->
            <tr>
              <td class="gold-cell">
                <table width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td width="42" valign="middle" style="font-size: 26px;">🥇</td>
                    <td valign="middle">
                      <div style="font-size: 18px; font-weight: 800; color: #ffffff;">${winnerName}</div>
                      <div style="font-size: 13px; color: #f3c144; font-weight: 700; margin-top: 2px;">${winnerScoreOrPoints || 'Grand Champion'}</div>
                    </td>
                    <td align="right" valign="middle">
                      <span style="background: linear-gradient(135deg, #f7ce68, #f3c144); color: #12100d; font-size: 11px; font-weight: 900; padding: 4px 12px; border-radius: 999px;">CHAMPION</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- 2nd Place -->
            ${runnerUpName && runnerUpName !== 'BYE' && runnerUpName !== 'TBD' ? `
            <tr>
              <td style="height: 10px;"></td>
            </tr>
            <tr>
              <td class="silver-cell">
                <table width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td width="42" valign="middle" style="font-size: 24px;">🥈</td>
                    <td valign="middle">
                      <div style="font-size: 16px; font-weight: 800; color: #ffffff;">${runnerUpName}</div>
                      <div style="font-size: 13px; color: #d1d5db; margin-top: 2px;">${runnerUpScoreOrPoints || 'Runner-Up / 2nd Place'}</div>
                    </td>
                    <td align="right" valign="middle">
                      <span style="font-size: 12px; font-weight: 800; color: #d1d5db;">RUNNER-UP</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            ` : ''}

            <!-- 3rd Place -->
            ${thirdPlaceName && thirdPlaceName !== 'BYE' && thirdPlaceName !== 'TBD' ? `
            <tr>
              <td style="height: 10px;"></td>
            </tr>
            <tr>
              <td class="bronze-cell">
                <table width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td width="42" valign="middle" style="font-size: 24px;">🥉</td>
                    <td valign="middle">
                      <div style="font-size: 16px; font-weight: 800; color: #ffffff;">${thirdPlaceName}</div>
                      <div style="font-size: 13px; color: #cd7f32; margin-top: 2px;">${thirdPlaceScoreOrPoints || '3rd Place'}</div>
                    </td>
                    <td align="right" valign="middle">
                      <span style="font-size: 12px; font-weight: 800; color: #cd7f32;">3RD PLACE</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            ` : ''}
          </table>

          <p style="color: #c4bcae; font-size: 14px; line-height: 1.6; text-align: center; margin: 24px 0 16px;">
            Thank you to all participants for competing with tactical excellence. Check out the full bracket tree, match scores, and updated ratings directly on the platform.
          </p>

          <div class="cta-container">
            <a href="${targetUrl}" class="cta-btn">View Official Standings & Podium →</a>
          </div>

          <div style="text-align: center; margin: 24px auto 8px;">
            <img src="https://zc-chess-club.vercel.app/Icons/official-stamp.png" alt="Official Zewail City Chess Club Seal" width="95" height="95" style="display: inline-block; transform: rotate(-5.2deg); filter: drop-shadow(0 4px 12px rgba(243, 193, 68, 0.4));" />
          </div>
        </div>
        <div class="footer">
          <p>© ${new Date().getFullYear()} Zewail City Chess Club. All rights reserved.</p>
          <p>Zewail City of Science, Technology and Innovation • Giza, Egypt</p>
        </div>
      </div>
    </body>
    </html>
  `;
};

// Helper: Broadcast Champion / Winner Announcement & Email to all registered members
async function broadcastWinnerNotification({
  tournamentTitle,
  tournamentType,
  winnerName,
  winnerEmail,
  winnerAvatar,
  winnerScoreOrPoints,
  runnerUpName,
  runnerUpScoreOrPoints,
  thirdPlaceName,
  thirdPlaceScoreOrPoints,
  link
}) {
  try {
    if (!tournamentTitle || !winnerName || winnerName === 'BYE' || winnerName === 'TBD') return;

    // Resolve winner's avatar if not provided
    let finalAvatar = winnerAvatar || '';
    if (!finalAvatar) {
      const winnerUser = await User.findOne({
        $or: [
          { name: new RegExp(`^${winnerName.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') },
          { email: new RegExp(`^${(winnerEmail || winnerName).trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') }
        ]
      }).select('profileImage email');
      if (winnerUser) {
        if (winnerUser.profileImage) finalAvatar = winnerUser.profileImage;
        if (!winnerEmail && winnerUser.email) winnerEmail = winnerUser.email;
      }
    }

    // Resolve runner-up & 3rd place avatars if possible
    let finalRunnerUpAvatar = '';
    let finalThirdPlaceAvatar = '';

    if (runnerUpName && runnerUpName !== 'BYE' && runnerUpName !== 'TBD') {
      const runnerUser = await User.findOne({
        name: new RegExp(`^${runnerUpName.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i')
      }).select('profileImage');
      if (runnerUser && runnerUser.profileImage) finalRunnerUpAvatar = runnerUser.profileImage;
    }

    if (thirdPlaceName && thirdPlaceName !== 'BYE' && thirdPlaceName !== 'TBD') {
      const thirdUser = await User.findOne({
        name: new RegExp(`^${thirdPlaceName.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i')
      }).select('profileImage');
      if (thirdUser && thirdUser.profileImage) finalThirdPlaceAvatar = thirdUser.profileImage;
    }

    const allUsers = await User.find({}, 'name email');
    if (!allUsers || allUsers.length === 0) return;

    const formatBadge = tournamentType || 'Tournament';
    const notifMessage = `🏆 CHAMPION CROWNED: ${winnerName} won the ${tournamentTitle} (${formatBadge})! 👑`;
    const targetLink = link || '/tournaments';

    const podiumData = {
      tournamentTitle,
      tournamentType: formatBadge,
      winner: {
        name: winnerName,
        points: winnerScoreOrPoints || 'Champion',
        avatar: finalAvatar
      },
      runnerUp: (runnerUpName && runnerUpName !== 'BYE' && runnerUpName !== 'TBD') ? {
        name: runnerUpName,
        points: runnerUpScoreOrPoints || 'Runner-Up Finalist',
        avatar: finalRunnerUpAvatar
      } : null,
      thirdPlace: (thirdPlaceName && thirdPlaceName !== 'BYE' && thirdPlaceName !== 'TBD') ? {
        name: thirdPlaceName,
        points: thirdPlaceScoreOrPoints || '3rd Place',
        avatar: finalThirdPlaceAvatar
      } : null
    };

    // 1. In-App Notifications for all users
    const notifDocs = allUsers.map(u => ({
      recipientEmail: u.email.toLowerCase(),
      type: 'winner',
      actorName: winnerName,
      actorEmail: winnerEmail || 'chesszc@zewailcity.edu.eg',
      actorAvatar: finalAvatar,
      message: notifMessage,
      link: targetLink,
      metadata: podiumData,
      read: false,
      createdAt: new Date()
    }));

    if (notifDocs.length > 0) {
      await Notification.insertMany(notifDocs);
    }
    console.log(`[Winner Broadcast] In-App alerts dispatched to ${notifDocs.length} tacticians!`);

    // 2. Real Branded Emails for all registered users
    const appBaseUrl = getAppBaseUrl();
    const emailPromises = allUsers
      .filter(u => u.email)
      .map(u => {
        const html = generateWinnerCelebrationEmailHtml({
          tournamentTitle: stripStudentIdFromName(tournamentTitle),
          tournamentType: formatBadge,
          recipientName: stripStudentIdFromName(u.name || u.email.split('@')[0]),
          winnerName: stripStudentIdFromName(winnerName),
          winnerScoreOrPoints,
          runnerUpName: stripStudentIdFromName(runnerUpName),
          runnerUpScoreOrPoints,
          thirdPlaceName: stripStudentIdFromName(thirdPlaceName),
          thirdPlaceScoreOrPoints,
          actionUrl: targetLink
        });

        return sendEmail({
          to: u.email,
          subject: `🏆 [ZC Chess Club] Champion Crowned: ${winnerName} won ${tournamentTitle}!`,
          html,
          text: `🏆 CHAMPION CROWNED: ${stripStudentIdFromName(winnerName)} won ${stripStudentIdFromName(tournamentTitle)} (${formatBadge})!\n\n🥇 1st Place: ${stripStudentIdFromName(winnerName)} (${winnerScoreOrPoints || 'Champion'})\n🥈 2nd Place: ${stripStudentIdFromName(runnerUpName) || 'Finalist'}\n🥉 3rd Place: ${stripStudentIdFromName(thirdPlaceName) || '3rd Place'}\n\nView Results: ${appBaseUrl}${targetLink}`
        });
      });

    const sendResults = await Promise.allSettled(emailPromises);
    const successCount = sendResults.filter(r => r.status === 'fulfilled' && r.value?.success && !r.value?.simulated).length;
    const simulatedCount = sendResults.filter(r => r.status === 'fulfilled' && r.value?.simulated).length;
    const failedCount = sendResults.filter(r => r.status === 'rejected' || (r.status === 'fulfilled' && !r.value?.success)).length;

    console.log(`[Winner Broadcast] Podium emails summary: ${successCount} dispatched live, ${simulatedCount} simulated, ${failedCount} failed of ${allUsers.length} members.`);
  } catch (err) {
    console.warn('[Winner Broadcast Error]', err.message);
  }
}

// --- Email Service & SMTP Transporter ---
const getEmailTransporter = () => {
  if (!nodemailer) return null;
  const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();

  if (!host || !user || !pass) {
    return null;
  }

  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const isSecure = process.env.SMTP_SECURE === 'true' || port === 465;

  return nodemailer.createTransport({
    host,
    port: port,
    secure: isSecure,
    auth: {
      user: user,
      pass: pass
    },
    tls: {
      rejectUnauthorized: true
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000
  });
};

const sendWithResend = async (mailOptions) => {
  const payload = {
    from: mailOptions.from,
    ...(mailOptions.replyTo ? { reply_to: mailOptions.replyTo } : {}),
    to: [mailOptions.to],
    subject: mailOptions.subject,
    text: mailOptions.text,
    ...(mailOptions.html ? { html: mailOptions.html } : {}),
    ...(mailOptions.headers ? { headers: mailOptions.headers } : {}),
    ...(mailOptions.attachments?.length ? {
      attachments: mailOptions.attachments.map(attachment => ({
        filename: attachment.filename,
        content: Buffer.isBuffer(attachment.content)
          ? attachment.content.toString('base64')
          : String(attachment.content || '')
      }))
    } : {})
  };
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || data.name || `Resend request failed (${response.status})`);
    error.statusCode = response.status;
    error.response = JSON.stringify(data);
    error.code = data.name || '';
    throw error;
  }
  return { messageId: data.id, accepted: [mailOptions.to], rejected: [] };
};

const createEmailPreferenceToken = (email) => crypto.createHmac('sha256', JWT_SECRET)
  .update(String(email || '').trim().toLowerCase())
  .digest('hex');

const getEmailPreferenceUrl = (email) =>
  `${getAppBaseUrl()}/api/email/unsubscribe?token=${encodeURIComponent(createEmailPreferenceToken(email))}`;

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

const generateClubEmailHtml = ({ title, recipientName, message, actionLabel, actionUrl, senderName, preferenceEmail }) => {
  const appBaseUrl = getAppBaseUrl();
  title = stripStudentIdFromName(title);
  recipientName = stripStudentIdFromName(recipientName);
  // stripStudentIdFromName collapses all whitespace, which would turn the message's
  // intended line breaks into spaces and render the whole body as one crowded line.
  // Strip identifiers line by line so the line structure survives into the <br> pass.
  message = String(message || '')
    .split(/\r?\n/)
    .map((line) => stripStudentIdFromName(line))
    .join('\n');
  let targetUrl = appBaseUrl;
  try {
    const parsedActionUrl = new URL(actionUrl || '/', appBaseUrl);
    if (parsedActionUrl.origin === new URL(appBaseUrl).origin) targetUrl = parsedActionUrl.toString();
  } catch (error) {}
  const safeTitle = escapeHtml(title || 'Official Club Announcement');
  const safeRecipientName = escapeHtml(recipientName || 'Tactician');
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
  const safeActionLabel = escapeHtml(actionLabel || 'Open ZC Chess Club →');
  const safeSenderName = escapeHtml(senderName || 'Club Administration');
  const safeTargetUrl = escapeHtml(targetUrl);
  const preferenceLink = preferenceEmail ? getEmailPreferenceUrl(preferenceEmail) : '';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 0; background-color: #12100d; color: #f5f0e6; }
        .wrapper { max-width: 600px; margin: 20px auto; background-color: #18150f; border: 1px solid rgba(243, 193, 68, 0.35); border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.6); }
        .header { background: linear-gradient(135deg, #241f15 0%, #15120c 100%); padding: 26px; text-align: center; border-bottom: 2px solid #f3c144; }
        .logo-text { color: #f3c144; font-size: 20px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; margin: 6px 0 0; }
        .content { padding: 32px 28px; }
        .title { color: #ffffff; font-size: 22px; font-weight: 800; margin: 0 0 16px; }
        .greeting { color: #c4bcae; font-size: 15px; margin-bottom: 14px; }
        .message-box { background: rgba(243, 193, 68, 0.06); border: 1px solid rgba(243, 193, 68, 0.25); border-radius: 12px; padding: 20px; color: #e8e2d6; font-size: 15px; line-height: 1.65; margin: 20px 0; white-space: pre-wrap; }
        .btn-container { text-align: center; margin: 28px 0 16px; }
        .cta-btn { display: inline-block; background: linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%); color: #12100d !important; font-weight: 800; font-size: 15px; text-decoration: none; padding: 13px 32px; border-radius: 999px; box-shadow: 0 4px 16px rgba(243, 193, 68, 0.4); }
        .footer { padding: 20px; text-align: center; background: #110f0b; border-top: 1px solid rgba(255,255,255,0.06); color: #888072; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="wrapper">
        <div class="header">
          <img src="https://zc-chess-club.vercel.app/Icons/chess-clublogo.png" alt="ZC Chess Club Logo" width="48" height="48" style="display: block; margin: 0 auto 8px; border-radius: 8px;" />
          <p class="logo-text">Zewail City Chess Club</p>
        </div>
        <div class="content">
          <h1 class="title">${safeTitle}</h1>
          <p class="greeting">Dear ${safeRecipientName},</p>
          <div class="message-box">${safeMessage}</div>
          <div class="btn-container">
            <a href="${safeTargetUrl}" class="cta-btn">${safeActionLabel}</a>
          </div>
          <p style="font-size: 13px; color: #9c9484; text-align: center; margin-top: 24px;">
            Dispatched by <strong>${safeSenderName}</strong>
          </p>
        </div>
        <div class="footer">
          <p>© ${new Date().getFullYear()} Zewail City Chess Club. All rights reserved.</p>
          <p>Zewail City of Science, Technology and Innovation • Giza, Egypt</p>
          ${preferenceLink ? `<p>You’re receiving tournament notifications. <a href="${preferenceLink}" style="color:#f3c144">Unsubscribe from email notifications</a>.</p>` : ''}
        </div>
      </div>
    </body>
    </html>
  `;
};

const getDailyEmailCap = () => {
  const configuredCap = Number.parseInt(process.env.EMAIL_DAILY_SEND_CAP || '500', 10);
  return Number.isFinite(configuredCap) && configuredCap > 0 ? configuredCap : 500;
};

const reserveDailyEmailCapacity = async () => {
  const dayKey = new Date().toISOString().slice(0, 10);
  const counter = await EmailDailyCounter.findOneAndUpdate(
    { dayKey },
    { $inc: { count: 1 }, $setOnInsert: { dayKey } },
    { new: true, upsert: true }
  );
  if (counter.count <= getDailyEmailCap()) return true;
  await EmailDailyCounter.updateOne({ dayKey }, { $inc: { count: -1 } });
  return false;
};

const updateEmailSendLog = async (logId, fields) => {
  if (!logId) return;
  try {
    await EmailSendLog.updateOne({ _id: logId }, { $set: fields });
  } catch (error) {
    console.error('[Email Service] Could not update send log:', error.message);
  }
};

const deliverEmailNow = async ({
  to,
  bcc,
  subject,
  html,
  text,
  attachments,
  emailType = 'general',
  respectPreferences = false,
  preferenceEmail,
  deliveryLogId
}) => {
  if (Array.isArray(bcc) && bcc.length > 0) {
    const recipients = Array.from(new Set(bcc.map(email => String(email || '').trim().toLowerCase()).filter(Boolean)));
    const results = await Promise.all(recipients.map(recipient => deliverEmailNow({
      to: recipient,
      subject,
      html,
      text,
      attachments,
      emailType,
      respectPreferences,
      preferenceEmail: recipient
    })));
    return {
      success: results.every(result => result.success),
      recipientResults: results,
      sentCount: results.filter(result => result.success && !result.simulated).length,
      failedCount: results.filter(result => !result.success).length
    };
  }

  const recipient = String(to || '').trim().toLowerCase();
  let logId = deliveryLogId;
  try {
    if (!logId) {
      const auditLog = await EmailSendLog.create({
        recipient: emailLogFingerprint(recipient),
        subject: String(subject || '').slice(0, 500),
        emailType,
        status: 'sending'
      });
      logId = auditLog._id;
    }

    const validation = validateEmailAddress(recipient);
    if (!validation.valid) {
      await updateEmailSendLog(logId, { status: 'failed', attempts: 0, lastError: validation.reason });
      return { success: false, error: validation.reason, code: 'INVALID_EMAIL' };
    }

    const emailPreference = await EmailPreference.findOne({ email: validation.email }).lean();
    if (emailPreference?.invalidAt) {
      const error = 'This address was marked invalid after a hard bounce.';
      await updateEmailSendLog(logId, { status: 'hard_bounce', attempts: 0, lastError: error });
      return { success: false, error, hardBounce: true };
    }
    if (respectPreferences && emailPreference?.notificationsEnabled === false) {
      const error = 'Recipient unsubscribed from email notifications.';
      await updateEmailSendLog(logId, { status: 'skipped', attempts: 0, lastError: error });
      return { success: false, skipped: true, error };
    }

    const resendConfigured = Boolean(String(process.env.RESEND_API_KEY || '').trim());
    const transporter = resendConfigured ? null : getEmailTransporter();
    if (!resendConfigured && !transporter && process.env.NODE_ENV !== 'production') {
      console.log(`[Email Service - Simulated] Recipient fingerprint: ${emailLogFingerprint(validation.email)} | Subject: ${String(subject || '').slice(0, 120)}`);
      await updateEmailSendLog(logId, { status: 'simulated', attempts: 0, sentAt: new Date(), lastError: '' });
      return { success: true, simulated: true };
    }

    const fromAddress = clubFromAddress(process.env);
    if (!fromAddress || (!resendConfigured && !transporter)) {
      const error = 'No transactional email provider is configured. Set RESEND_API_KEY and RESEND_FROM, or SMTP_USER and SMTP_PASS (with optional SMTP_HOST, defaulting to smtp.gmail.com).';
      await updateEmailSendLog(logId, { status: 'failed', attempts: 0, lastError: error });
      return { success: false, error };
    }
    if (preferenceEmail) {
      await EmailPreference.findOneAndUpdate(
        { email: validation.email },
        { $set: { unsubscribeTokenHash: createEmailPreferenceToken(validation.email) } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }
    const preferenceLink = preferenceEmail ? getEmailPreferenceUrl(preferenceEmail) : '';
    const mailOptions = {
      from: fromAddress,
      // One place, for every message the club sends: a reply reaches the club's real
      // published inbox instead of the address the transport happens to send from.
      replyTo: clubReplyToAddress(process.env),
      to: validation.email,
      subject,
      text: text || subject,
      html,
      ...(attachments?.length ? { attachments } : {}),
      ...(preferenceLink ? {
        headers: {
          'List-Unsubscribe': `<${preferenceLink}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
        }
      } : {})
    };

    const result = await sendWithRetry(async () => {
      if (!await reserveDailyEmailCapacity()) {
        return { success: false, error: Object.assign(new Error('Daily email send cap reached.'), { code: 'EMAIL_DAILY_CAP' }) };
      }
      try {
        const info = resendConfigured ? await sendWithResend(mailOptions) : await transporter.sendMail(mailOptions);
        if (Array.isArray(info.rejected) && info.rejected.length > 0 && (!info.accepted || info.accepted.length === 0)) {
          throw Object.assign(new Error(info.response || 'Recipient rejected by mail server'), {
            responseCode: info.responseCode,
            response: info.response
          });
        }
        return { success: true, messageId: info.messageId };
      } catch (error) {
        return { success: false, error };
      }
    }, { maxAttempts: 3, backoffMs: [1000, 4000] });

    const attemptErrors = result.errors.map(error => ({
      ...error,
      message: redactSensitiveLogText(error.message),
      at: new Date()
    }));
    if (result.hardBounce) {
      await EmailPreference.findOneAndUpdate(
        { email: validation.email },
        { $set: { invalidAt: new Date(), invalidReason: result.error, notificationsEnabled: false } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }
    await updateEmailSendLog(logId, {
      status: result.success ? 'sent' : result.hardBounce ? 'hard_bounce' : 'failed',
      attempts: result.attempts,
      attemptErrors,
      messageId: result.messageId || '',
      sentAt: result.success ? new Date() : null,
      lastError: result.success ? '' : redactSensitiveLogText(result.error || 'Email delivery failed')
    });
    if (result.success) {
      console.log(`[Email Service - Sent] MessageId: ${result.messageId} recipient: ${emailLogFingerprint(validation.email)}`);
      return result;
    }
    console.error(`[Email Service - Error] Failed recipient ${emailLogFingerprint(validation.email)}: ${redactSensitiveLogText(result.error)}`);
    return result;
  } catch (error) {
    await updateEmailSendLog(logId, { status: 'failed', lastError: error.message });
    console.error(`[Email Service - Error] Failed recipient ${emailLogFingerprint(recipient)}:`, redactSensitiveLogText(error.message));
    return { success: false, error: error.message };
  }
};

const sendEmail = async (payload) => {
  if (Array.isArray(payload.bcc) && payload.bcc.length > 0) {
    const recipients = Array.from(new Set(payload.bcc.map(email => String(email || '').trim().toLowerCase()).filter(Boolean)));
    const results = await Promise.all(recipients.map(recipient => sendEmail({ ...payload, bcc: undefined, to: recipient, preferenceEmail: recipient })));
    return { success: results.every(result => result.success), queued: results.every(result => result.queued), recipientResults: results };
  }
  const deliveryLogId = payload.deliveryLogId || null;
  const idempotencyKey = deliveryLogId ? `send-log:${String(deliveryLogId)}` : undefined;
  try {
    const createdJob = await EmailQueueJob.create({
      ...(idempotencyKey ? { idempotencyKey } : {}),
      payload,
      deliveryLogId,
      state: 'queued',
      runAt: new Date()
    });
    return { success: true, queued: true, jobId: String(createdJob._id) };
  } catch (error) {
    if (error.code === 11000 && idempotencyKey) return { success: true, queued: true, duplicate: true };
    console.error('[Email Queue] Could not enqueue email:', error.message);
    return { success: false, error: 'Email could not be queued.' };
  }
};

const processSpecificEmailJob = async (jobId) => {
  if (!jobId || !mongoose.Types.ObjectId.isValid(jobId)) {
    return { attempted: false, sent: false, error: 'Invalid queue job id.' };
  }
  const now = new Date();
  const job = await EmailQueueJob.findOneAndUpdate(
    { _id: jobId, state: 'queued' },
    { $set: { state: 'processing', lockedUntil: new Date(now.getTime() + 2 * 60 * 1000) } },
    { new: true }
  ).lean();
  if (!job) {
    return { attempted: false, sent: false, error: 'Job already claimed or processed.' };
  }
  const result = await deliverEmailNow({ ...job.payload, deliveryLogId: job.deliveryLogId || job.payload.deliveryLogId });
  const success = Boolean(result?.success);
  const nextAttempt = (job.attempts || 0) + 1;
  if (success) {
    await EmailQueueJob.updateOne(
      { _id: job._id, state: 'processing' },
      { $set: { state: 'sent', attempts: nextAttempt, error: '', lockedUntil: null } }
    );
    return { attempted: true, sent: true };
  }
  if (result?.dailyCapReached || result?.code === 'EMAIL_DAILY_CAP') {
    const { getNextUtcDayStart } = require('./emailDelivery');
    await EmailQueueJob.updateOne(
      { _id: job._id, state: 'processing' },
      { $set: { state: 'queued', runAt: getNextUtcDayStart(new Date()), lockedUntil: null, error: 'Daily email cap reached; deferred until next UTC day reset.' } }
    );
    return { attempted: true, sent: false, deferred: true, error: result.error || 'Daily email cap reached.' };
  }
  await EmailQueueJob.updateOne(
    { _id: job._id, state: 'processing' },
    {
      $set: {
        state: nextAttempt < (job.maxAttempts || 3) && !result?.hardBounce ? 'queued' : 'failed',
        attempts: nextAttempt,
        runAt: new Date(Date.now() + nextAttempt * 5 * 60 * 1000),
        error: String(result?.error || 'Delivery failed').slice(0, 1000),
        lockedUntil: null
      }
    }
  );
  return { attempted: true, sent: false, error: String(result?.error || 'Email delivery failed.') };
};

const processEmailQueue = async (limit = 5, delayMs = 600) => runEmailQueueBatch({
  EmailQueueJob,
  deliver: (job) => deliverEmailNow({ ...job.payload, deliveryLogId: job.deliveryLogId || job.payload.deliveryLogId }),
  limit,
  delayMs
});

const deliverDirectOrQueueEmail = async (payload) => {
  try {
    const result = await deliverEmailNow(payload);
    if (result?.success) {
      return {
        attempted: true,
        sent: !result.simulated,
        simulated: Boolean(result.simulated),
        messageId: result.messageId || ''
      };
    }
    const shouldQueue = !result?.hardBounce && result?.code !== 'INVALID_EMAIL';
    let queued = false;
    if (shouldQueue) {
      const q = await sendEmail(payload).catch(() => ({ success: false }));
      queued = Boolean(q?.success);
    }
    return {
      attempted: true,
      sent: false,
      deferred: Boolean(result?.dailyCapReached),
      queued,
      error: String(result?.error || 'Email delivery failed.')
    };
  } catch (err) {
    return { attempted: true, sent: false, error: err?.message || 'Email delivery failed.' };
  }
};

const sendUniqueMatchEmail = async ({ playerId, matchId, emailType, ...mail }) => {
  let claim = null;
  const key = { playerId: String(playerId), matchId: String(matchId), emailType };

  let claimed = false;
  try {
    claimed = await claimUniqueSendLog(EmailSendLog, key, {
      recipient: emailLogFingerprint(mail.to),
      subject: String(mail.subject || '').slice(0, 500)
    });
  } catch (error) {
    console.warn('[Email Service] Unique-send claim failed:', error.message);
    return { success: false, error: 'Unique-send claim failed.' };
  }
  if (!claimed) {
    console.log(`[Email Service] Skipped duplicate ${emailType} for player ${playerId}, match ${matchId}`);
    return { success: false, duplicate: true };
  }
  claim = await EmailSendLog.findOne(key).select('_id').lean();

  let result;
  try {
    // Deliver directly first: the queue is only drained by /api/cron/email-queue, which
    // is not scheduled on serverless deployments - queue-only sends sat there forever.
    result = await deliverDirectOrQueueEmail({
      ...mail,
      emailType,
      respectPreferences: true,
      preferenceEmail: mail.to,
      deliveryLogId: claim?._id
    });
  } catch (error) {
    result = { success: false, error: error?.message || 'Delivery failed.' };
  }

  // Do not let a failed delivery keep its claim: the email would be lost forever with
  // every retry answered as a duplicate. Permanent dead ends keep the claim marked.
  if (!result?.success && !result?.queued) {
    const keepClaim = Boolean(result?.hardBounce || result?.skipped || result?.code === 'INVALID_EMAIL');
    await releaseUniqueSendLog(EmailSendLog, claim?._id, { keep: keepClaim, error: result?.error }).catch(() => {});
    return result;
  }
  return result;
};

// Helper: Resolve player contact email and display name for alerts
async function findPlayerContact(nameOrEmail, tournament) {
  if (!nameOrEmail || nameOrEmail === 'BYE' || nameOrEmail === 'TBD' || nameOrEmail.startsWith('Winner of')) {
    return null;
  }
  const clean = nameOrEmail.trim();

  // 1. Check tournament registrations
  if (tournament && Array.isArray(tournament.registrations)) {
    const reg = tournament.registrations.find(r => 
      (r.name && r.name.toLowerCase() === clean.toLowerCase()) ||
      (r.email && r.email.toLowerCase() === clean.toLowerCase())
    );
    if (reg && reg.email) {
      const email = String(reg.email).trim().toLowerCase();
      const user = await User.findOne({ email }).select('_id').lean();
      return {
        playerId: String(user?._id || `email:${email}`),
        name: stripStudentIdFromName(reg.name || clean),
        email
      };
    }
  }

  // 2. Query User collection
  try {
    const user = await User.findOne({
      $or: [
        { name: new RegExp(`^${clean.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') },
        { email: new RegExp(`^${clean.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') }
      ]
    }).select('_id name email');

    if (user && user.email) {
      return {
        playerId: String(user._id),
        name: stripStudentIdFromName(user.name || clean),
        email: user.email.toLowerCase()
      };
    }

    // 3. Tolerant fallback: match spellings drift from the member's stored name
    // (a dropped middle word, a pasted student ID). Accept only the single unambiguous
    // member so a look-alike can never receive someone else's match email. ID-like words
    // and single letters are dropped from the query — the stored name never contains the
    // student ID, and pickNameMatch ignores them too.
    const looseWords = String(clean).split(/\s+/)
      .filter((w) => w && !/^\d+$/.test(w) && w.length > 1)
      .map((w) => new RegExp(w.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i'));
    if (looseWords.length) {
      const candidates = await User.find({ name: { $all: looseWords } }).select('_id name email').lean();
      const match = pickNameMatch(candidates, clean);
      if (match && match.email) {
        return {
          playerId: String(match._id),
          name: stripStudentIdFromName(match.name || clean),
          email: match.email.toLowerCase()
        };
      }
    }
  } catch (err) {
    console.warn('findPlayerContact lookup error:', err.message);
  }

  if (clean.includes('@')) {
    const email = clean.toLowerCase();
    return { playerId: `email:${email}`, name: stripStudentIdFromName(clean.split('@')[0]), email };
  }

  return null;
}

const isValidEmail = (email) => validateEmailAddress(email).valid;

async function getAllValidUserEmailRecipients() {
  const users = await User.find({ email: { $exists: true, $ne: '' } })
    .select('_id name email')
    .lean();
  const recipients = new Map();
  users.forEach(user => {
    const email = String(user.email || '').trim().toLowerCase();
    if (isValidEmail(email)) {
      recipients.set(email, { playerId: user._id, name: stripStudentIdFromName(user.name || email.split('@')[0]) });
    }
  });
  return Array.from(recipients, ([email, value]) => ({ email, ...value }));
}

const isRealMatchPlayerName = (name) => {
  const normalizedName = String(name || '').trim();
  return Boolean(normalizedName &&
    !['BYE', 'TBD'].includes(normalizedName.toUpperCase()) &&
    !/^Winner of\b/i.test(normalizedName));
};

const formatKnockoutSeriesDetails = (whiteName, blackName) => `\n\n⚔️ KNOCKOUT SERIES — TWO GAMES:
• Game 1: ${whiteName} plays White; ${blackName} plays Black.
• Game 2: Colors switch — ${blackName} plays White and ${whiteName} plays Black.
• Each game scores 1 point for a win and 0.5 for a draw. If the total is tied 1–1 after Game 2, play Armageddon.
• Armageddon: players secretly bid a time for Black; the lower bidder gets Black and plays with that clock. Black has draw odds, so White must win.
• 📺 Armageddon guide: https://www.youtube.com/watch?v=JAYrNhOG-OM`;

async function sendPredictionPairingEmails(
  tournament,
  round,
  maxLeadTimeMs = 24 * 60 * 60 * 1000
) {
  const roundNumber = Number(round);
  if (
    !tournament ||
    tournament.isMock ||
    !tournament.predictionsEnabled ||
    !Number.isInteger(roundNumber)
  ) return false;

  const roundMatches = (tournament.matches || []).filter(match => Number(match.round) === roundNumber);
  if (!isPredictionRoundReady(roundMatches)) return false;

  const predictionMatches = getOpenPredictionMatches(roundMatches)
    .filter(match => isTournamentMatchPredictionOpen(tournament, match));
  if (predictionMatches.length === 0) return false;
  const scheduledStartTimes = predictionMatches
    .map(match => parseMatchDateTime(match.matchTime, tournament.startDate))
    .filter(Boolean)
    .sort((left, right) => left.getTime() - right.getTime());
  if (!isPredictionAnnouncementDue(scheduledStartTimes[0] || null, new Date(), maxLeadTimeMs)) {
    return false;
  }

  const recipientsList = await getAllValidUserEmailRecipients();
  if (recipientsList.length === 0) return false;

  const pairingList = predictionMatches.map((match, index) =>
    `Board ${index + 1}: ${stripStudentIdFromName(match.white)} vs ${stripStudentIdFromName(match.black)}`
  ).join('\n');
  const actionUrl = `/tournamentdetails?id=${tournament._id}#tournament-predictions`;
  const message = `Round ${roundNumber} predictions are open for ${tournament.title}.\n\n${pairingList}\n\nSign in with any ZC Chess Club account to choose who you think will win each matchup. Predictions close 15 minutes before each scheduled match. Percentages update live on the tournament page.`;
  const emailResults = [];
  for (const { email, name, playerId } of recipientsList) {
      const html = generateClubEmailHtml({
        title: `♟️ Round ${roundNumber} Predictions Are Open`,
        recipientName: name,
        message,
        actionLabel: 'Make Your Predictions →',
        actionUrl,
        senderName: 'ZC Chess Club',
        preferenceEmail: email
      });
      const result = await sendUniqueMatchEmail({
        playerId: playerId || `email:${email}`,
        matchId: `prediction:${tournament._id}:round:${roundNumber}`,
        emailType: 'prediction_open',
        to: email,
        subject: `[ZC Chess Club] Predictions are open for Round ${roundNumber}`,
        html,
        text: message,
        preferenceEmail: email
      });
      emailResults.push({ status: 'fulfilled', value: result });
  }
  const failedEmails = emailResults.filter(result =>
    result.status === 'rejected' || (result.status === 'fulfilled' && !result.value?.success && !result.value?.simulated)
  ).length;
  if (failedEmails > 0) {
    console.warn(`[Tournament Predictions] ${failedEmails} of ${recipientsList.length} Round ${roundNumber} emails failed for "${tournament.title}".`);
  }
  return true;
}

// Helper: Automatically dispatch in-app notifications and branded emails for match pairings
async function notifyTournamentPairings(tournament, matchesList) {
  if (!tournament || !Array.isArray(matchesList) || matchesList.length === 0) return;

  const candidateIds = new Set(matchesList.map(match => String(match._id || '')));
  const priorMatches = (tournament.matches || []).filter(match => !candidateIds.has(String(match._id || '')));
  matchesList = getNewlyCreatedPairings(priorMatches, matchesList);
  if (!matchesList.length) return;

  const rounds = [...new Set(matchesList.map(match => Number(match.round)).filter(Number.isInteger))];
  for (const round of rounds) {
    try { await sendPredictionPairingEmails(tournament, round); }
    catch (error) { console.warn(`[Tournament Predictions] Could not email Round ${round} pairings:`, error.message); }
  }

  const pageUrl = `/tournamentdetails?id=${tournament._id}`;
  const isKnockout = /knockout|elimination|single|double/i.test(String(tournament.type || ''));
  for (const match of matchesList) {
    if (match.result && String(match.result).trim().toLowerCase() !== 'pending') continue;
    if (!isRealMatchPlayerName(match.white) || !isRealMatchPlayerName(match.black)) continue;
    const roundNumber = Number(match.round) || 1;
    const roundMatches = (tournament.matches || []).filter(item => Number(item.round) === roundNumber);
    const boardNumber = Math.max(0, roundMatches.findIndex(item => String(item._id) === String(match._id))) + 1;
    const matchStart = parseMatchDateTime(match.matchTime, tournament.startDate);
    const dateTime = matchStart
      ? new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(matchStart)
      : (match.matchTime || 'Time to be announced');
    const white = await findPlayerContact(match.white, tournament);
    const black = await findPlayerContact(match.black, tournament);
    const recipients = [
      { player: white, opponent: black, color: 'White', marker: '⚪' },
      { player: black, opponent: white, color: 'Black', marker: '⚫' }
    ];
    for (const { player, opponent, color, marker } of recipients) {
      if (!player?.email || !isValidEmail(player.email)) continue;
      const playerName = stripStudentIdFromName(player.name || 'Player');
      const opponentName = stripStudentIdFromName(opponent?.name || 'Opponent');
      const subject = `[ZC Chess Club] ${tournament.title} R${roundNumber}: you vs ${opponentName}, ${dateTime}`;
      const details = `Opponent: ${opponentName}\nColor: ${color} ${marker}\nBoard: ${boardNumber}\nDate and time: ${dateTime}${isKnockout ? '\nKnockout series colors switch in game two.' : ''}`;
      const html = generateClubEmailHtml({
        title: 'Match Alert', recipientName: playerName,
        message: `Your match is scheduled.\n\n${details}`,
        actionLabel: 'View tournament and rules →', actionUrl: pageUrl,
        senderName: 'ZC Chess Club', preferenceEmail: player.email
      });
      try {
        const result = await sendUniqueMatchEmail({
          playerId: player.playerId || `email:${player.email.toLowerCase()}`,
          matchId: getPairingIdentity(match), emailType: 'match_alert', to: player.email,
          subject, html, text: `${tournament.title} · R${roundNumber} · You vs ${opponentName} · ${color} · Board ${boardNumber} · ${dateTime}\n${isKnockout ? 'Knockout series colors switch in game two.\n' : ''}Tournament details and rules: ${pageUrl}`,
          preferenceEmail: player.email
        });
        if (!result.duplicate) await createNotification({
          recipientEmail: player.email, type: 'tournament_start',
          actorName: 'ZC Chess Club Administration', actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
          message: `${tournament.title} · R${roundNumber} · You vs ${opponentName} · ${color} · Board ${boardNumber} · ${dateTime}`,
          link: pageUrl
        });
      } catch (error) { console.warn(`[Pairing] Match alert to ${player.email} failed:`, error.message); }
    }
  }
}
// Has this board already been announced to its players? The unique send log is the
// record, so a second save can tell the difference between a new board and a repeat.
const matchAlertAlreadySent = async (pairingIdentity) => {
  if (!pairingIdentity) return false;
  try {
    return Boolean(await EmailSendLog.exists({ matchId: String(pairingIdentity), emailType: 'match_alert' }));
  } catch (_) {
    return false;
  }
};

// A board keeps the announcement it already had; this is the one line that says the
// time moved, and it names the new time rather than repeating the whole notice.
async function sendMatchTimeCorrection(tournament, match, previousTime) {
  const pairingIdentity = getPairingIdentity(match);
  if (!pairingIdentity) return;
  const matchStart = parseMatchDateTime(match.matchTime, tournament.startDate);
  const newTimeLabel = matchStart
    ? new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(matchStart)
    : (normalizeMatchTime(match.matchTime) || 'Time to be announced');
  const oldTimeLabel = normalizeMatchTime(previousTime) || 'the earlier time';
  const roundNumber = Number(match.round) || 1;
  const roundMatches = (tournament.matches || []).filter(item => Number(item.round) === roundNumber);
  const boardNumber = Math.max(0, roundMatches.findIndex(item => String(item._id) === String(match._id))) + 1;
  const pageUrl = `/tournamentdetails?id=${tournament._id}`;
  const white = await findPlayerContact(match.white, tournament);
  const black = await findPlayerContact(match.black, tournament);
  const recipients = [
    { player: white, opponent: black, color: 'White', marker: '\u26aa' },
    { player: black, opponent: white, color: 'Black', marker: '\u26ab' }
  ];
  for (const { player, opponent, color, marker } of recipients) {
    if (!player?.email || !isValidEmail(player.email)) continue;
    const playerName = stripStudentIdFromName(player.name || 'Player');
    const opponentName = stripStudentIdFromName(opponent?.name || 'Opponent');
    const message = `The time for your Round ${roundNumber} match against ${opponentName} has changed.\n\nNew time: ${newTimeLabel}\nWas: ${oldTimeLabel}\nBoard: ${boardNumber}\nYour color: ${color} ${marker}`;
    try {
      const result = await sendUniqueMatchEmail({
        playerId: player.playerId || `email:${player.email.toLowerCase()}`,
        matchId: correctionNoticeKey(pairingIdentity, match.matchTime),
        emailType: 'match_time_correction',
        to: player.email,
        subject: `[ZC Chess Club] New time: ${tournament.title} R${roundNumber} vs ${opponentName}`,
        html: generateClubEmailHtml({
          title: 'Match time changed',
          recipientName: playerName,
          message,
          actionLabel: 'View tournament \u2192',
          actionUrl: pageUrl,
          senderName: 'ZC Chess Club',
          preferenceEmail: player.email
        }),
        text: `${message}\n\nTournament details: ${pageUrl}`,
        preferenceEmail: player.email
      });
      if (!result.duplicate) {
        await createNotification({
          recipientEmail: player.email,
          type: 'tournament_start',
          actorName: 'ZC Chess Club Administration',
          actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
          message: `${tournament.title} \u00b7 R${roundNumber} \u00b7 new time ${newTimeLabel} vs ${opponentName}`,
          link: pageUrl
        });
      }
    } catch (error) {
      console.warn(`[Match correction] to ${player.email} failed:`, error.message);
    }
  }
}

// Helper: Parse tournament local date/time (Egypt/Cairo timezone) into a UTC Date object
function parseTournamentDateTime(dateStr, timeStr, isEnd = false) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const cleanDate = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    const direct = new Date(cleanDate);
    return isNaN(direct.getTime()) ? null : direct;
  }

  const defaultTime = isEnd ? '23:59:59' : '00:00:00';
  let time = timeStr ? timeStr.trim() : defaultTime;
  if (/^\d{1,2}:\d{2}$/.test(time)) {
    time = `${time}:${isEnd ? '59' : '00'}`;
  }

  const isoString = `${cleanDate}T${time}`;

  try {
    const [y, m, d] = cleanDate.split('-').map(Number);
    const [hh, mm, ss] = time.split(':').map(Number);
    const utcMock = new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0, ss || 0));

    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
      hour12: false
    });

    const parts = formatter.formatToParts(utcMock);
    const p = {};
    for (const part of parts) {
      p[part.type] = part.value;
    }

    const cairoHour = parseInt(p.hour, 10) === 24 ? 0 : parseInt(p.hour, 10);
    const cairoDate = new Date(Date.UTC(
      parseInt(p.year, 10),
      parseInt(p.month, 10) - 1,
      parseInt(p.day, 10),
      cairoHour,
      parseInt(p.minute, 10),
      parseInt(p.second, 10)
    ));

    const offsetMs = cairoDate.getTime() - utcMock.getTime();
    const realUtcDate = new Date(utcMock.getTime() - offsetMs);
    if (!isNaN(realUtcDate.getTime())) {
      return realUtcDate;
    }
  } catch (e) {
    console.warn('[parseTournamentDateTime error]:', e.message);
  }

  const fallback = new Date(isoString);
  return isNaN(fallback.getTime()) ? null : fallback;
}

// Helper: Parse matchTime string into a valid Date object for countdown checking
function parseMatchDateTime(matchTimeStr, fallbackDateStr = null) {
  if (!matchTimeStr || typeof matchTimeStr !== 'string') return null;
  const str = matchTimeStr.trim();
  if (!str || str === 'TBD' || str === 'Pending') return null;
  // The club types match times in Africa/Cairo, so a value without an explicit
  // zone is a Cairo wall clock, never the runtime's own (UTC on Vercel).
  const hasExplicitZone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(str);

  // Pattern 1: ISO or standard YYYY-MM-DD HH:MM
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const iso = str.replace(' ', 'T');
    if (hasExplicitZone) {
      const zoned = new Date(iso);
      if (!isNaN(zoned.getTime())) return zoned;
    } else {
      const isoParts = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (isoParts) {
        const cairoMatch = clubWallClockToDate(
          parseInt(isoParts[1], 10),
          parseInt(isoParts[2], 10) - 1,
          parseInt(isoParts[3], 10),
          parseInt(isoParts[4] || '0', 10),
          parseInt(isoParts[5] || '0', 10),
          parseInt(isoParts[6] || '0', 10)
        );
        if (cairoMatch) return cairoMatch;
      }
    }
  }

  // Pattern 2: "Oct 4, 10:00 AM" or "Sep 15, 2:30 PM" or "Jan 1, 14:00"
  const m = str.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
  if (m) {
    const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const monthIdx = monthNames.indexOf(m[1].toLowerCase().slice(0, 3));
    if (monthIdx >= 0) {
      const day = parseInt(m[2], 10);
      const fallbackDate = String(fallbackDateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const clubTodayKey = getClubDateKey();
      let year = fallbackDate
        ? parseInt(fallbackDate[1], 10)
        : (clubTodayKey ? parseInt(clubTodayKey.slice(0, 4), 10) : new Date().getFullYear());
      if (fallbackDate) {
        const fallbackMonth = parseInt(fallbackDate[2], 10) - 1;
        const fallbackDay = parseInt(fallbackDate[3], 10);
        if (monthIdx < fallbackMonth || (monthIdx === fallbackMonth && day < fallbackDay)) year += 1;
      }
      let hour = 12;
      let minute = 0;
      if (m[3] && m[4]) {
        hour = parseInt(m[3], 10);
        minute = parseInt(m[4], 10);
        const ampm = (m[5] || '').toUpperCase();
        if (ampm === 'PM' && hour < 12) hour += 12;
        if (ampm === 'AM' && hour === 12) hour = 0;
      }
      return clubWallClockToDate(year, monthIdx, day, hour, minute, 0);
    }
  }

  // Pattern 3: Time only like "14:30" or "2:30 PM" with fallbackDateStr (e.g. tournament.startDate)
  if (fallbackDateStr && /^\d{1,2}:\d{2}/.test(str)) {
    const timeMatch = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (timeMatch) {
      let hour = parseInt(timeMatch[1], 10);
      const minute = parseInt(timeMatch[2], 10);
      const ampm = (timeMatch[3] || '').toUpperCase();
      if (ampm === 'PM' && hour < 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
      const fallbackKey = String(fallbackDateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (fallbackKey) {
        const cairoMatch = clubWallClockToDate(
          parseInt(fallbackKey[1], 10),
          parseInt(fallbackKey[2], 10) - 1,
          parseInt(fallbackKey[3], 10),
          hour,
          minute,
          0
        );
        if (cairoMatch) return cairoMatch;
      }
    }
  }

  const directDate = new Date(str);
  if (!isNaN(directDate.getTime())) {
    if (hasExplicitZone) return directDate;
    const cairoMatch = clubWallClockToDate(
      directDate.getFullYear(),
      directDate.getMonth(),
      directDate.getDate(),
      directDate.getHours(),
      directDate.getMinutes(),
      directDate.getSeconds()
    );
    return cairoMatch || directDate;
  }
  return null;
}

const isTournamentMatchPredictionOpen = (tournament, match, now = new Date()) =>
  getOpenPredictionMatches([match]).length > 0 &&
  isPredictionBeforeCutoff(parseMatchDateTime(match?.matchTime, tournament?.startDate), now);

const getTournamentPredictionMatches = (tournament, matches = tournament?.matches, now = new Date()) =>
  getPredictionMatches(matches).map(match => ({
    ...toPlainPredictionMatch(match),
    white: stripStudentIdFromName(match.white),
    black: stripStudentIdFromName(match.black),
    isOpen: isTournamentMatchPredictionOpen(tournament, match, now)
  }));

async function checkAndDispatchPredictionAnnouncements(maxLeadTimeMs = 24 * 60 * 60 * 1000) {
  const tournaments = await Tournament.find({ predictionsEnabled: true });

  for (const tournament of tournaments) {
    const rounds = Array.from(new Set(
      (tournament.matches || [])
        .map(match => Number(match.round))
        .filter(Number.isInteger)
    ));

    for (const round of rounds) {
      try {
        await sendPredictionPairingEmails(tournament, round, maxLeadTimeMs);
      } catch (error) {
        console.warn(`[Tournament Predictions] Could not dispatch Round ${round} email for "${tournament.title}":`, error.message);
      }
    }
  }
}

async function checkAndSendTomorrowPairingPngEmails(now = new Date()) {
  const recipients = await getAllValidUserEmailRecipients();
  if (recipients.length === 0) return { tournamentsWithPairings: 0, emailBatchesSent: 0 };

  const tournaments = await Tournament.find({});
  let tournamentsWithPairings = 0;
  let emailBatchesSent = 0;

  for (const tournament of tournaments) {
    if (tournament.isMock || String(tournament.status || '').toLowerCase() === 'completed') continue;

    try {
      const schedule = getTomorrowPairings(tournament, now);
      if (schedule.matches.length === 0) continue;

      const scheduleSignature = crypto.createHash('sha256')
        .update(schedule.matches.map(match =>
          `${match.matchId}:${match.round}:${match.white}:${match.black}:${match.matchTime}`
        ).join('|'))
        .digest('hex')
        .slice(0, 16);
      const noticeKey = `${schedule.dateKey}:${scheduleSignature}`;
      const filenameTitle = String(tournament.title || 'Tournament')
        .replace(/[^\w-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'Tournament';
      const filename = `${filenameTitle}_Pairings_${schedule.dateKey}.png`;
      const png = renderPairingSchedulePng({
        tournamentTitle: tournament.title || 'Tournament',
        dateLabel: schedule.dateLabel,
        matches: schedule.matches.map(match => ({ ...match, white: stripStudentIdFromName(match.white), black: stripStudentIdFromName(match.black) })),
        isKnockout: schedule.isKnockout
      });

      const noticeClaim = await Tournament.updateOne(
        { _id: tournament._id, dailyPairingPngNoticeKeys: { $ne: noticeKey } },
        { $addToSet: { dailyPairingPngNoticeKeys: noticeKey } }
      );
      const noticeClaimed = Number(noticeClaim.modifiedCount ?? noticeClaim.nModified) > 0;
      if (!noticeClaimed) continue;

      const escapedTitle = String(tournament.title || 'Tournament')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
      const tournamentSection = String(tournament.type || '').toLowerCase().includes('swiss')
        ? 'tournament-pairings'
        : 'tournament-bracket';
      const actionUrl = `${getAppBaseUrl()}/tournamentdetails?id=${encodeURIComponent(String(tournament._id))}#${tournamentSection}`;
      const html = `
        <div style="font-family:Arial,sans-serif;background:#15120c;color:#f5f0e6;padding:28px;border-radius:12px">
          <h1 style="color:#f3c144">Tomorrow's match pairings</h1>
          <p><strong>${escapedTitle}</strong> · ${schedule.dateLabel}</p>
          <p>The PNG with pairings and scheduled times is attached. Times are shown in Cairo local time.</p>
          <p><a href="${actionUrl}" style="color:#f3c144">Open tournament pairings</a></p>
        </div>`;
      const text = `Tomorrow's match pairings for ${tournament.title || 'Tournament'} (${schedule.dateLabel}) are attached as a PNG. Times are Cairo local time.\n\n${actionUrl}`;
      const emailResults = [];

      for (let index = 0; index < recipients.length; index += 50) {
        const batch = recipients.slice(index, index + 50);
        emailResults.push(...await Promise.allSettled([sendEmail({
          to: 'undisclosed-recipients:;',
          bcc: batch.map(recipient => recipient.email),
          subject: `[ZC Chess Club] Tomorrow's pairings - ${tournament.title || 'Tournament'}`,
          html,
          text,
          attachments: [{ filename, content: png, contentType: 'image/png' }]
        })]));
      }

      const successfulBatches = emailResults.filter(result =>
        result.status === 'fulfilled' && result.value?.success
      ).length;
      const failedBatches = emailResults.length - successfulBatches;
      tournamentsWithPairings += 1;
      emailBatchesSent += successfulBatches;
      console.log(
        `[Daily Pairing PNG] ${tournament.title}: ${schedule.matches.length} match(es), ` +
        `${successfulBatches} email batch(es) sent, ${failedBatches} failed.`
      );
    } catch (error) {
      console.warn(`[Daily Pairing PNG] Could not email ${tournament.title}:`, error.message);
    }
  }

  return { tournamentsWithPairings, emailBatchesSent };
}

// Helper: Dispatch 15-Minute Countdown Reminder Email and In-App notification
async function send15MinuteMatchReminder(tournament, match, boardIndex = 1) {
  if (!tournament || !match) return false;
  if (!isRealMatchPlayerName(match.white) || !isRealMatchPlayerName(match.black)) return false;

  const typeStr = (tournament.type || '').toLowerCase();
  const isDoubleKnockout = typeStr.includes('double');
  const isKnockout = typeStr.includes('knockout') || typeStr.includes('elimination') || isDoubleKnockout;
  
  const whitePlayer = await findPlayerContact(match.white, tournament);
  const blackPlayer = await findPlayerContact(match.black, tournament);
  const seriesDetails = isKnockout
    ? formatKnockoutSeriesDetails(whitePlayer?.name || match.white, blackPlayer?.name || match.black)
    : '';

  const boardNumber = boardIndex;
  const roundNumber = match.round || 1;
  const locationStr = match.location || tournament.location || 'ZC Chess Club Lounge';
  const matchTimeStr = match.matchTime || 'Soon';

  const roundName = match.bracket === 'grand_finals' ? 'Grand Finals' :
                    match.bracket === 'lower' ? `Lower Bracket Round ${roundNumber}` :
                    match.bracket === 'upper' ? `Upper Bracket Round ${roundNumber}` :
                    `Round ${roundNumber}`;

  let rulesQuickSummary = '';
  if (isDoubleKnockout) {
    rulesQuickSummary = `\n\n⚡ DOUBLE KNOCKOUT: a first loss moves you to the Losers Bracket; a second loss eliminates you.`;
  } else if (isKnockout) {
    rulesQuickSummary = `\n\n⚔️ SINGLE KNOCKOUT: the winner of the series advances; the loser is eliminated.`;
  }

  // Notify White player
  if (whitePlayer && whitePlayer.email) {
    const oppName = blackPlayer ? blackPlayer.name : (match.black || 'Opponent');
    const msg = `⏰ 15-MINUTE ${isKnockout ? 'SERIES' : 'MATCH'} ALERT: Your ${roundName} ${isKnockout ? 'series' : 'match'} in "${tournament.title}" starts in 15 minutes! You are White ⚪ vs ${oppName} ⚫ on Board #${boardNumber} at ${locationStr}.${isKnockout ? `${seriesDetails}` : ''} Please head to your board!`;

    await createNotification({
      recipientEmail: whitePlayer.email,
      type: 'tournament_start',
      actorName: 'Tournament Arbiters',
      actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
      message: msg,
      link: `/tournamentdetails?id=${tournament._id}`
    });

    const emailHtml = generateClubEmailHtml({
      title: `⏰ 15-Minute Warning: Match Starting Soon!`,
      recipientName: whitePlayer.name,
      message: `Your scheduled tournament ${isKnockout ? 'series' : 'match'} is starting in approximately 15 minutes:\n\n• Tournament: ${tournament.title}\n• Stage: ${roundName}\n• Board: #${boardNumber}\n• Your Starting Color: White ⚪ (Game 1)\n• Opponent: ${oppName} ⚫\n• Location: ${locationStr}\n• Scheduled Time: ${matchTimeStr}${seriesDetails}${rulesQuickSummary}\n\nPlease proceed to the match board and prepare your scoresheet and student ID. Clocks will start promptly!`,
      actionLabel: 'View Live Tournament Board →',
      actionUrl: `/tournamentdetails?id=${tournament._id}`,
      senderName: 'Tournament Arbiters & ZC Chess Club',
      preferenceEmail: whitePlayer.email
    });

    sendUniqueMatchEmail({
      playerId: whitePlayer.playerId || `email:${whitePlayer.email.toLowerCase()}`,
      matchId: getPairingIdentity(match),
      emailType: 'match_reminder',
      to: whitePlayer.email,
      subject: `[ZC Chess Club] ⏰ 15-Minute Alert: Your Match in ${tournament.title} Starts Soon!`,
      html: emailHtml,
      text: `${msg}${rulesQuickSummary}`,
      preferenceEmail: whitePlayer.email
    }).catch(e => console.warn('15-min reminder email to white failed:', e.message));
  }

  // Notify Black player
  if (blackPlayer && blackPlayer.email) {
    const oppName = whitePlayer ? whitePlayer.name : (match.white || 'Opponent');
    const msg = `⏰ 15-MINUTE ${isKnockout ? 'SERIES' : 'MATCH'} ALERT: Your ${roundName} ${isKnockout ? 'series' : 'match'} in "${tournament.title}" starts in 15 minutes! You are Black ⚫ vs ${oppName} ⚪ on Board #${boardNumber} at ${locationStr}.${isKnockout ? `${seriesDetails}` : ''} Please head to your board!`;

    await createNotification({
      recipientEmail: blackPlayer.email,
      type: 'tournament_start',
      actorName: 'Tournament Arbiters',
      actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
      message: msg,
      link: `/tournamentdetails?id=${tournament._id}`
    });

    const emailHtml = generateClubEmailHtml({
      title: `⏰ 15-Minute Warning: Match Starting Soon!`,
      recipientName: blackPlayer.name,
      message: `Your scheduled tournament ${isKnockout ? 'series' : 'match'} is starting in approximately 15 minutes:\n\n• Tournament: ${tournament.title}\n• Stage: ${roundName}\n• Board: #${boardNumber}\n• Your Starting Color: Black ⚫ (Game 1)\n• Opponent: ${oppName} ⚪\n• Location: ${locationStr}\n• Scheduled Time: ${matchTimeStr}${seriesDetails}${rulesQuickSummary}\n\nPlease proceed to the match board and prepare your scoresheet and student ID. Clocks will start promptly!`,
      actionLabel: 'View Live Tournament Board →',
      actionUrl: `/tournamentdetails?id=${tournament._id}`,
      senderName: 'Tournament Arbiters & ZC Chess Club',
      preferenceEmail: blackPlayer.email
    });

    sendUniqueMatchEmail({
      playerId: blackPlayer.playerId || `email:${blackPlayer.email.toLowerCase()}`,
      matchId: getPairingIdentity(match),
      emailType: 'match_reminder',
      to: blackPlayer.email,
      subject: `[ZC Chess Club] ⏰ 15-Minute Alert: Your Match in ${tournament.title} Starts Soon!`,
      html: emailHtml,
      text: `${msg}${rulesQuickSummary}`,
      preferenceEmail: blackPlayer.email
    }).catch(e => console.warn('15-min reminder email to black failed:', e.message));
  }

  return true;
}

// Background 15-minute match reminder worker (Runs every 60 seconds)
async function checkAndDispatch15MinuteReminders() {
  try {
    await captureWeeklyRatingSnapshots();
    const now = Date.now();
    const tournaments = await Tournament.find({
      status: { $in: ['Ongoing', 'Upcoming', 'Active'] }
    });

    for (const t of tournaments) {
      if (!Array.isArray(t.matches) || t.matches.length === 0) continue;
      // A cancelled or finished tournament has no fixtures left to remind anybody about.
      const tournamentState = String(t.status || '').trim().toLowerCase();
      if (tournamentState === 'cancelled' || tournamentState === 'canceled' || tournamentState === 'completed') continue;
      let tournamentUpdated = false;

      for (let i = 0; i < t.matches.length; i++) {
        const m = t.matches[i];
        const resStr = String(m.result || '').toLowerCase().trim();
        const isFinished = resStr === '1-0' || resStr === '0-1' || resStr === '1/2-1/2' || resStr === '2-0' || resStr === '0-2' || resStr === '1.5-0.5' || resStr === '0.5-1.5' || resStr.includes('wins') || resStr.includes('armageddon');
        
        if (isFinished) continue;
        if (!m.matchTime || m.reminderSent15Min) continue;
        if (!isRealMatchPlayerName(m.white) || !isRealMatchPlayerName(m.black)) continue;

        const matchDate = parseMatchDateTime(m.matchTime, t.startDate);
        if (!matchDate) continue;

        const timeDiffMs = matchDate.getTime() - now;
        // Trigger window: between 0 and 18 minutes before match start (approx 15 min)
        if (timeDiffMs > 0 && timeDiffMs <= 18 * 60 * 1000) {
          console.log(`[Auto-Reminder] Dispatching 15-min alert for match: ${m.white} vs ${m.black} in "${t.title}" (starts in ${Math.round(timeDiffMs / 60000)} mins)`);
          await send15MinuteMatchReminder(t, m, i + 1);
          m.reminderSent15Min = true;
          tournamentUpdated = true;
        }
      }

      if (tournamentUpdated) {
        await t.save();
      }
    }

    await checkAndDispatchPredictionAnnouncements();

    // Also auto-broadcast closed puzzle tournaments
    await checkAndAutoBroadcastPuzzleTournaments();
  } catch (err) {
    console.warn('[Auto-Reminder Error]:', err.message);
  }
}

// Start recurring 15-min reminder and auto-broadcast checker on long-running servers (not serverless functions)
if (!process.env.VERCEL) {
  setInterval(checkAndDispatch15MinuteReminders, 60 * 1000);
  setTimeout(checkAndDispatch15MinuteReminders, 3000);
  setTimeout(() => {
    syncConnectedProfileRatings().catch(error => {
      console.error('[Automatic rating sync] Could not query linked accounts:', error.message);
    });
  }, 5000);
  setInterval(() => {
    syncConnectedProfileRatings().catch(error => {
      console.error('[Automatic rating sync] Could not query linked accounts:', error.message);
    });
  }, 24 * 60 * 60 * 1000);
}

app.get('/api/cron/puzzle-notifications', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  }
  if (req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized cron request' });
  }

  try {
    await captureWeeklyRatingSnapshots();
    await checkAndAutoBroadcastPuzzleTournaments(true);
    const tomorrowPairingPngs = await checkAndSendTomorrowPairingPngEmails();
    await checkAndDispatchPredictionAnnouncements(30 * 60 * 60 * 1000);
    res.json({ success: true, checkedAt: new Date().toISOString(), tomorrowPairingPngs });
  } catch (error) {
    res.status(500).json({ error: 'Failed to run scheduled notifications' });
  }
});

const isValidCronSecret = (req, expectedSecret) => {
  if (!expectedSecret) return false;
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const querySecret = typeof req.query?.secret === 'string' ? req.query.secret.trim() : '';
  const provided = bearerToken || querySecret;
  if (!provided || provided.length !== expectedSecret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expectedSecret));
};

// Serverless (Vercel) has no long-lived process, so the 15-minute match reminder
// check is driven over HTTP by an external scheduler instead of setInterval.
app.get('/api/cron/match-reminders', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  }
  if (!isValidCronSecret(req, cronSecret)) {
    return res.status(401).json({ error: 'Unauthorized cron request' });
  }

  try {
    await checkAndDispatch15MinuteReminders();
    res.json({ success: true, checkedAt: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ error: 'Failed to run match reminders' });
  }
});

let emailQueueInFlight = null;

app.get('/api/cron/email-queue', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  }
  if (!isValidCronSecret(req, cronSecret)) {
    return res.status(401).json({ error: 'Unauthorized cron request' });
  }
  if (emailQueueInFlight) {
    return res.json({ processed: 0, succeeded: 0, skipped: 'already_running' });
  }
  try {
    emailQueueInFlight = processEmailQueue(5, 600);
    const outcomes = await emailQueueInFlight;
    return res.json({ processed: outcomes.length, succeeded: outcomes.filter(item => item.success).length });
  } catch (error) {
    console.error('[Email Queue] Worker failed:', error.message);
    return res.status(500).json({ error: 'Email queue processing failed.' });
  } finally {
    emailQueueInFlight = null;
  }
});

app.get('/api/cron/profile-ratings', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  }
  if (req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized cron request' });
  }

  try {
    const ratingSync = await syncConnectedProfileRatings();
    await captureWeeklyRatingSnapshots();
    res.json({ success: true, checkedAt: new Date().toISOString(), ratingSync });
  } catch (error) {
    res.status(500).json({ error: 'Failed to sync connected profile ratings' });
  }
});

// --- Puzzle Tournament Schema & Model ---
const PuzzleSchema = new mongoose.Schema({
  initialFen: { type: String, required: true },
  mateIn: { type: Number, required: true, min: 0, max: 10, default: 1 },
  correctMoves: [{ type: String, required: true }],
  description: { type: String, default: "" },
  timeLimit: { type: Number, default: null } // Custom seconds for this specific puzzle (e.g. 45, 90, 120)
});

const PuzzleTournamentSchema = new mongoose.Schema({
  title: { type: String, required: true },
  startDate: { type: String, required: true }, // Beginning Date: YYYY-MM-DD
  startTime: { type: String, default: "" },    // Beginning Time: HH:MM
  endDate: { type: String, default: "" },      // Ending Date: YYYY-MM-DD
  endTime: { type: String, default: "" },      // Ending Time: HH:MM
  timeLimit: { type: Number, required: true, default: 60 }, // seconds per puzzle
  image: { type: String, default: "" },
  puzzles: [PuzzleSchema],
  participants: [{
    email: { type: String, required: true },
    name: { type: String, required: true },
    registeredAt: { type: Date, default: Date.now }
  }],
  leaderboard: [{
    email: { type: String, required: true },
    name: { type: String, required: true },
    score: { type: Number, required: true },
    solvedCount: { type: Number, required: true },
    progress: { type: Number, default: null },
    completed: { type: Boolean, default: true },
    // What this player actually solved, as validated on the server. When this is present the
    // score and solved count are read from it, never from the number a client posts.
    solvedPuzzles: [{
      puzzleId: { type: String, required: true },
      points: { type: Number, required: true },
      solvedAt: { type: Date, default: Date.now }
    }]
  }],
  startBroadcasted: { type: Boolean, default: false },
  deadlineReminderSent: { type: Boolean, default: false },
  recapNotificationSent: { type: Boolean, default: false },
  winnersBroadcasted: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

const PuzzleTournament = mongoose.model('PuzzleTournament', PuzzleTournamentSchema, 'puzzle_tournaments');

const canMarkTrainingAttendance = (user) => userHasCapability(user, 'training.manage');

const canViewTrainingAttendance = (user) => userHasCapability(user, 'training.view');

const isValidTrainingDate = (dateValue) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return false;
  const date = new Date(dateValue + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === dateValue;
};

const getTraineeRoster = async () => {
  const [users, acceptedApplications] = await Promise.all([
    User.find({
      $or: [
        { role: 'trainee' },
        { 'clubRoles.department': 'Trainee Development Pathway' }
      ]
    }).select('email name').lean(),
    Application.find({
      status: 'Accepted',
      $or: [
        { roleTitle: /trainee/i },
        { department: /trainee/i }
      ]
    }).select('email name').lean()
  ]);
  const uniqueTrainees = new Map();
  acceptedApplications.forEach((application) => {
    const email = String(application.email || '').trim().toLowerCase();
    if (!email) return;
    uniqueTrainees.set(email, {
      email,
      name: application.name || email.split('@')[0]
    });
  });
  users.forEach((user) => {
    const email = String(user.email || '').trim().toLowerCase();
    if (!email) return;
    uniqueTrainees.set(email, {
      email,
      name: user.name || email.split('@')[0]
    });
  });
  return [...uniqueTrainees.values()].sort((first, second) => first.name.localeCompare(second.name));
};

app.get('/api/training/attendance', async (req, res) => {
  try {
    const viewer = await getAuthenticatedTrainingUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to view trainee attendance' });
    if (!canViewTrainingAttendance(viewer)) {
      return res.status(403).json({ error: 'Training staff access is required to view attendance' });
    }
    const sessionDate = String(req.query.date || '');
    if (!isValidTrainingDate(sessionDate)) {
      return res.status(400).json({ error: 'Choose a valid training session date' });
    }

    const trainees = await getTraineeRoster();
    const traineeEmails = trainees.map((trainee) => trainee.email);
    const attendance = traineeEmails.length
      ? await TrainingAttendance.find({ sessionDate, traineeEmail: { $in: traineeEmails } })
          .select('traineeEmail present')
          .lean()
      : [];
    res.json({
      sessionDate,
      trainees,
      attendance,
      canMarkAttendance: canMarkTrainingAttendance(viewer)
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load trainee attendance' });
  }
});

app.put('/api/training/attendance', async (req, res) => {
  try {
    const trainer = await getAuthenticatedTrainingUser(req);
    if (!trainer) return res.status(401).json({ error: 'Sign in to update trainee attendance' });
    if (!canMarkTrainingAttendance(trainer)) {
      return res.status(403).json({ error: 'Training staff access is required to update attendance' });
    }

    const sessionDate = String(req.body.sessionDate || '');
    const attendanceEntries = req.body.attendance;
    if (!isValidTrainingDate(sessionDate)) {
      return res.status(400).json({ error: 'Choose a valid training session date' });
    }
    if (!Array.isArray(attendanceEntries) || attendanceEntries.length > 500) {
      return res.status(400).json({ error: 'Attendance must contain up to 500 trainee records' });
    }

    const trainees = await getTraineeRoster();
    const traineeByEmail = new Map(trainees.map((trainee) => [trainee.email, trainee]));
    const seenEmails = new Set();
    const normalizedEntries = [];
    for (const entry of attendanceEntries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return res.status(400).json({ error: 'Each attendance record must describe a trainee' });
      }
      const email = String(entry?.email || '').trim().toLowerCase();
      if (!email || !traineeByEmail.has(email)) {
        return res.status(400).json({ error: 'Attendance includes an account outside the trainee group' });
      }
      if (seenEmails.has(email)) {
        return res.status(400).json({ error: 'Attendance includes a trainee more than once' });
      }
      if (entry.present !== null && typeof entry.present !== 'boolean') {
        return res.status(400).json({ error: 'Attendance status must be present, absent, or unmarked' });
      }
      seenEmails.add(email);
      normalizedEntries.push({ email, present: entry.present, trainee: traineeByEmail.get(email) });
    }

    if (normalizedEntries.length === 0) {
      return res.json({ sessionDate, updatedCount: 0 });
    }
    const now = new Date();
    const operations = normalizedEntries.map(({ email, present, trainee }) => present === null
      ? { deleteOne: { filter: { traineeEmail: email, sessionDate } } }
      : {
          updateOne: {
            filter: { traineeEmail: email, sessionDate },
            update: {
              $set: {
                traineeEmail: email,
                traineeName: trainee.name,
                sessionDate,
                present,
                trainerEmail: trainer.email.toLowerCase(),
                updatedAt: now
              }
            },
            upsert: true
          }
        }
    );
    await TrainingAttendance.bulkWrite(operations);
    res.json({ sessionDate });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save trainee attendance' });
  }
});

// Helper: Broadcast live announcement when a puzzle challenge starts
async function broadcastPuzzleStartNotification(tournament) {
  try {
    const allUsers = await User.find({}).select('email name role profileImage');
    if (!allUsers || allUsers.length === 0) return;

    // 1. In-app notifications
    try {
      const notifDocs = allUsers.map(u => ({
        recipientEmail: u.email.toLowerCase(),
        type: 'puzzle_start',
        actorName: 'ZC Chess Club Tactics Arena',
        actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
        message: `♟️ Tactics Arena Live: "${tournament.title}" has officially begun! Solve puzzles, earn speed bonus points, and claim your spot on the leaderboard.`,
        link: '/puzzlechallenge',
        read: false,
        createdAt: new Date()
      }));

      if (notifDocs.length > 0) {
        await Notification.insertMany(notifDocs);
        console.log(`[Puzzle Start Broadcast] In-App alerts dispatched to ${notifDocs.length} tacticians!`);
      }
    } catch (notifErr) {
      console.warn('[Puzzle Start Broadcast - InApp Error]:', notifErr.message);
    }

    // 2. Real Emails
    const puzzleCount = (tournament.puzzles || []).length;
    const puzzleText = `${puzzleCount} tactical puzzle${puzzleCount > 1 ? 's' : ''}`;

    const emailPromises = allUsers
      .filter(u => u.email)
      .map(u => {
        const emailHtml = generateClubEmailHtml({
          title: `♟️ Puzzle Arena Live: ${tournament.title}`,
          recipientName: u.name || u.email.split('@')[0],
          message: `A new Puzzle Challenge tournament is now officially live and open for participation!\n\n• Challenge Arena: ${tournament.title}\n• Begins: ${tournament.startDate}${tournament.startTime ? ` at ${tournament.startTime}` : ''}\n• Ends: ${tournament.endDate || 'TBD'}${tournament.endTime ? ` at ${tournament.endTime}` : ''}\n• Time Limit: ${tournament.timeLimit || 60}s per puzzle\n• Challenge Size: ${puzzleText}\n\nEach tactician gets 1 official attempt with 3 trials per puzzle. Speed bonuses are awarded for rapid calculation.\n\nGood luck!`,
          actionLabel: '⚡ Enter Puzzle Arena Now →',
          actionUrl: '/puzzlechallenge',
          senderName: 'ZC Chess Club Arbiters'
        });

        return sendEmail({
          to: u.email,
          subject: `[ZC Chess Club] ♟️ Challenge Live: "${tournament.title}" is now open!`,
          html: emailHtml,
          text: `♟️ Tactics Arena Live: "${tournament.title}" is now open! Play at /puzzlechallenge`
        });
      });

    await Promise.allSettled(emailPromises);
    console.log(`[Puzzle Start Broadcast] Dispatched start alert emails for "${tournament.title}" to ${allUsers.length} tacticians!`);
  } catch (err) {
    console.warn('[Puzzle Start Broadcast Error]:', err.message);
  }
}

async function notifyPuzzleParticipantsOnce(tournament, marker, type, message) {
  const claimed = await PuzzleTournament.findOneAndUpdate(
    { _id: tournament._id, [marker]: { $ne: true } },
    { $set: { [marker]: true } },
    { new: true }
  );
  if (!claimed) return;

  const recipients = new Map();
  [...(claimed.participants || []), ...(claimed.leaderboard || [])].forEach((entry) => {
    const email = String(entry.email || '').trim().toLowerCase();
    if (email && !recipients.has(email)) {
      recipients.set(email, String(entry.name || email.split('@')[0]));
    }
  });

  try {
    if (recipients.size > 0) {
      const createdAt = new Date();
      await Notification.insertMany([...recipients.entries()].map(([recipientEmail]) => ({
        recipientEmail,
        type,
        actorName: 'ZC Chess Club Tactics Arena',
        actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
        message,
        link: '/puzzlechallenge',
        metadata: { tournamentId: String(claimed._id) },
        read: false,
        createdAt
      })));
    }
  } catch (error) {
    await PuzzleTournament.updateOne(
      { _id: claimed._id, [marker]: true },
      { $set: { [marker]: false } }
    );
    throw error;
  }
}

// A closed puzzle arena has no winner field: its champion is the leaderboard top.
const puzzleArenaChampionCard = (arena, sortedLeaderboard) => {
  const [p1, p2, p3] = sortedLeaderboard;
  return {
    stableId: `winner-puzzle-${arena._id}`,
    championName: p1.name,
    championEmail: p1.email,
    role: 'Puzzle Arena Champion',
    desc: `🥇 ${arena.title} • ${p1.score} pts (${p1.solvedCount || 0} solved)${p2 ? ` • 🥈 ${stripStudentIdFromName(p2.name)}` : ''}${p3 ? ` • 🥉 ${stripStudentIdFromName(p3.name)}` : ''}`,
    trophies: '1x 🥇',
    eventLabel: String(arena.title || 'Puzzle Challenge'),
    category: 'puzzle'
  };
};

// Helper: Automatically check puzzle arenas for start and closed announcements
async function checkAndAutoBroadcastPuzzleTournaments(surfaceErrors = false) {
  try {
    const now = new Date();

    // 1. Check arenas that have started and need a "Live / Started" announcement
    const unbroadcastedLive = await PuzzleTournament.find({ startBroadcasted: { $ne: true } });
    for (const t of unbroadcastedLive) {
      if (!t.startDate || !t.puzzles || t.puzzles.length === 0) continue;
      const startAt = parseTournamentDateTime(t.startDate, t.startTime, false);
      const endAt = parseTournamentDateTime(t.endDate, t.endTime, true);

      if (!startAt || isNaN(startAt.getTime()) || now < startAt) continue;
      if (endAt && now > endAt) {
        // Tournament already concluded without start announcement, mark start as handled
        t.startBroadcasted = true;
        await t.save();
        continue;
      }

      console.log(`[Auto-Broadcast] Puzzle Arena "${t.title}" is now LIVE! Broadcasting start announcement...`);
      await broadcastPuzzleStartNotification(t);
      t.startBroadcasted = true;
      await t.save();
    }

    // Remind registered players once during the 24 hours before the deadline.
    const reminderCandidates = await PuzzleTournament.find({
      deadlineReminderSent: { $ne: true },
      endDate: { $ne: '' }
    });
    for (const t of reminderCandidates) {
      const endAt = parseTournamentDateTime(t.endDate, t.endTime, true);
      if (!endAt || isNaN(endAt.getTime())) continue;
      if (!isWithinPuzzleReminderWindow(endAt, now)) continue;

      await notifyPuzzleParticipantsOnce(
        t,
        'deadlineReminderSent',
        'puzzle_deadline',
        `⏳ "${t.title}" closes within 24 hours. Finish your weekly puzzle challenge before the deadline!`
      );
    }

    // Tell participants when the solutions become available after the deadline.
    const recapCandidates = await PuzzleTournament.find({
      recapNotificationSent: { $ne: true },
      endDate: { $ne: '' }
    });
    for (const t of recapCandidates) {
      const endAt = parseTournamentDateTime(t.endDate, t.endTime, true);
      if (!endAt || isNaN(endAt.getTime()) || now < endAt) continue;

      await notifyPuzzleParticipantsOnce(
        t,
        'recapNotificationSent',
        'puzzle_recap',
        `♟️ The solution recap for "${t.title}" is available. Review the tactics and replay each solution.`
      );
    }

    // 2. Check closed arenas that need a "Champions / Podium" announcement
    const closedTournaments = await PuzzleTournament.find({ winnersBroadcasted: { $ne: true } });
    for (const t of closedTournaments) {
      if (!t.endDate) continue;
      const endAt = parseTournamentDateTime(t.endDate, t.endTime, true);
      if (!endAt || isNaN(endAt.getTime()) || now < endAt) continue;

      // Arena deadline has passed (Closed)
      if (Array.isArray(t.leaderboard) && t.leaderboard.length > 0) {
        const sorted = [...t.leaderboard].sort((a, b) => (b.score || 0) - (a.score || 0));
        const p1 = sorted[0];
        const p2 = sorted[1];
        const p3 = sorted[2];

        console.log(`[Auto-Broadcast] Puzzle Arena "${t.title}" deadline reached! Broadcasting champion ${p1.name}...`);
        await broadcastWinnerNotification({
          tournamentTitle: t.title,
          tournamentType: "Puzzle Tactics Arena",
          winnerName: p1.name,
          winnerEmail: p1.email,
          winnerScoreOrPoints: `${p1.score} pts (${p1.solvedCount || 0} solved)`,
          runnerUpName: p2 ? p2.name : '',
          runnerUpScoreOrPoints: p2 ? `${p2.score} pts (${p2.solvedCount || 0} solved)` : '',
          thirdPlaceName: p3 ? p3.name : '',
          thirdPlaceScoreOrPoints: p3 ? `${p3.score} pts (${p3.solvedCount || 0} solved)` : '',
          link: `/puzzlechallenge`
        });

        await syncChampionClubHistoryRecord(puzzleArenaChampionCard(t, sorted));
      }

      t.winnersBroadcasted = true;
      await t.save();
    }

    // Arenas that closed before the Hall of Fame existed still get their card.
    // One lookup for the cards that exist keeps the steady state write-free.
    const arenas = await PuzzleTournament.find({ winnersBroadcasted: true, 'leaderboard.0': { $exists: true } })
      .select('title leaderboard').lean();
    if (arenas.length > 0) {
      const existingCards = await ClubHistoryRecord.find({ stableId: { $regex: '^winner-puzzle-' } }).select('stableId').lean();
      const mergedWins = await ClubHistoryRecord.distinct('achievements.eventKey', { kind: 'winner', 'achievements.category': 'puzzle' });
      const knownCards = new Set([...existingCards.map((card) => card.stableId), ...mergedWins]);
      for (const arena of arenas) {
        if (knownCards.has(`winner-puzzle-${arena._id}`)) continue;
        const sorted = [...arena.leaderboard].sort((a, b) => (b.score || 0) - (a.score || 0));
        if (!sorted[0]) continue;
        await syncChampionClubHistoryRecord(puzzleArenaChampionCard(arena, sorted));
      }
    }
  } catch (err) {
    console.warn('[Auto-Broadcast Error]:', err.message);
    if (surfaceErrors) throw err;
  }
}

// --- Contact Message Schema & Model ---
const ContactMessageSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true },
  category: { type: String, default: "General Inquiry" },
  subject: { type: String, default: "" },
  message: { type: String, required: true },
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

const ContactMessage = mongoose.model('ContactMessage', ContactMessageSchema, 'contact_messages');

// --- MongoDB Connection ---
const MONGO_URI = getMongoUri();

// Removed bufferCommands: false to allow Mongoose to wait for DB connection in serverless

mongoose.connection.on('connected', () => console.log('Mongoose connected to DB'));
mongoose.connection.on('error', (err) => console.error('Mongoose connection error:', describeMongoFailure(err)));
mongoose.connection.on('disconnected', () => console.warn('Mongoose disconnected'));

// Initialize connection on startup
if (mongoose.connection.readyState === 0) {
  const uri = getMongoUri();
  cachedDbPromise = mongoose.connect(uri, getMongoOptions()).then(async () => {
    seedAdminUser();
    seedPuzzleTournament();
    seedClubHistory();
  }).catch(err => {
    console.error('Initial background MongoDB connection failed:', describeMongoFailure(err));
  });
}

async function seedAdminUser() {
  try {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      console.log('No users found in database. Seeding default admin user...');
      const hashedPassword = await bcrypt.hash('chessadmin123', 10);
      const defaultAdmin = new User({
        email: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
        password: hashedPassword,
        role: 'admin'
      });
      await defaultAdmin.save();
      console.log('Default admin user successfully seeded:', process.env.SMTP_USER, '/ chessadmin123');
    } else {
      console.log('Users collection is not empty. Seeding skipped.');
    }
  } catch (err) {
    console.error('Error seeding default admin user:', err.message);
  }
}

async function seedPuzzleTournament() {
  try {
    const count = await PuzzleTournament.countDocuments();
    if (count === 0) {
      console.log('No puzzle tournaments found in database. Seeding default tournaments...');
      const defaultTournament = new PuzzleTournament({
        title: 'Weekly Tactics Arena',
        startDate: new Date().toISOString().split('T')[0],
        timeLimit: 60,
        puzzles: [
          {
            initialFen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
            mateIn: 1,
            correctMoves: ['h5f7'],
            description: 'Find the classic Scholar\'s Mate in 1 move!'
          },
          {
            initialFen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
            mateIn: 1,
            correctMoves: ['a1a8'],
            description: 'Exploit the weak back rank to deliver mate in 1!'
          }
        ],
        leaderboard: []
      });
      await defaultTournament.save();
      console.log('Default puzzle tournament successfully seeded!');
    } else {
      console.log('Puzzle tournaments collection is not empty. Seeding skipped.');
    }
  } catch (err) {
    console.error('Error seeding puzzle tournament:', err.message);
  }
}



async function seedDatabase() {
  await seedAdminUser();
  await seedPuzzleTournament();
  await seedClubHistory();
}

// Hall of Fame & High Board migration: one-time historical content moved from
// the static History page into the database. Idempotent by construction — each
// seed record is only $setOnInsert for its stableId, so re-running never
// duplicates records and never overwrites later admin edits.
async function seedClubHistory() {
  try {
    const problems = validateClubHistorySeed(CLUB_HISTORY_SEED);
    if (problems.length > 0) {
      console.error('Club history seed validation failed; seeding skipped:', problems.join('; '));
      return;
    }
    // Admin deletions win: tombstoned stableIds are never re-inserted, and
    // $setOnInsert never overwrites records an admin edited after migration.
    const tombstonedIds = (await ClubHistoryDeletion.find({}).select('stableId').lean()).map((d) => d.stableId);
    const seed = filterSeedAgainstTombstones(CLUB_HISTORY_SEED, tombstonedIds);
    const operations = seed.map((record) => ({
      updateOne: {
        filter: { stableId: record.stableId },
        update: { $setOnInsert: { ...record, supersededAt: null } },
        upsert: true
      }
    }));
    const result = await ClubHistoryRecord.bulkWrite(operations);
    const inserted = result.upsertedCount || 0;
    if (inserted > 0) console.log(`Club history seeding: migrated ${inserted} historical record(s).`);
  } catch (err) {
    console.error('Error seeding club history:', err.message);
  }
}

// --- Routes ---

// The old database diagnostic route lived here. It held a live MongoDB Atlas connection
// string in plain text, which put working database credentials in this public repository,
// and it let any anonymous visitor drop and reopen the app's database connection. It is
// gone: the app connects once, from MONGO_URI in the environment.

// POST: submit new application
app.post('/api/applications', async (req, res) => {
  try {
    const { name, email, idNumber, phone, major, batch, roleTitle, department, ...roleSpecificData } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email is required to submit an application.' });
    }

    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });
    const cleanEmail = emailCheck.email;
    const cleanRoleTitle = (roleTitle || 'Member').trim();
    const cleanDept = (department || roleTitle || 'General Committee').trim();

    // Prevent multiple submissions for the same role/department at once
    // It is ok to apply again if previous application was Rejected, but NOT while Pending or Accepted
    const existingActiveApp = await Application.findOne({
      email: cleanEmail,
      $or: [
        { roleTitle: cleanRoleTitle },
        { department: cleanDept }
      ],
      status: { $in: ['Pending', 'Accepted'] }
    }).sort({ submissionDate: -1 });

    if (existingActiveApp) {
      const isAccepted = existingActiveApp.status === 'Accepted';
      return res.status(409).json({
        error: isAccepted
          ? `You have already been accepted for ${cleanRoleTitle} (${cleanDept})! Duplicate application rejected.`
          : `You already have an active application under review for ${cleanRoleTitle} (${cleanDept}). You cannot apply multiple times at once.`
      });
    }

    const derivedBatch = batch || (idNumber && /^\d{4}/.test(String(idNumber).trim()) ? String(idNumber).trim().slice(0, 4) : '2026');

    const newApp = new Application({
      name: name || 'Applicant',
      email: cleanEmail,
      idNumber: idNumber || '',
      phone: phone || '',
      major: major || 'General',
      batch: derivedBatch,
      roleTitle: cleanRoleTitle,
      department: cleanDept,
      roleSpecificData: roleSpecificData || {}
    });

    const savedApp = await newApp.save();
    clearCache('applications');
    res.status(201).json({ message: 'Application submitted!', data: savedApp });
  } catch (error) {
    if (error.name === 'ValidationError') return res.status(400).json({ error: 'Validation failed' });
    if (error.code === 11000) return res.status(409).json({ error: 'Email already exists' });
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE: delete an application (for removing duplicates or cleanup)
app.delete('/api/applications/:id', requireCapability('applications.review'), async (req, res) => {
  try {
    const deleted = await Application.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Application not found' });
    }
    clearCache('applications');
    res.json({ message: 'Application deleted successfully', id: req.params.id });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete application' });
  }
});

// GET: fetch all applications
app.get('/api/applications', requireCapability('applications.review'), async (req, res) => {
  try {
    const cached = getCached('applications_all');
    if (cached) return res.json(cached);

    const apps = await Application.find().sort({ submissionDate: -1 }).lean();
    setCached('applications_all', apps, 5000);
    res.json(apps);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch applications' });
  }
});

// --- Real-time Online Presence & Heartbeat API ---
const handleHeartbeat = async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    const { sessionId, currentPage, currentPath } = req.body;
    const cleanEmail = String(requestUser?.email || '').trim().toLowerCase();
    const suppliedSessionId = String(sessionId || '').trim().slice(0, 100);
    const sessionIdentity = suppliedSessionId || cleanEmail || `guest_${crypto.randomBytes(12).toString('hex')}`;
    const id = crypto.createHash('sha256').update(sessionIdentity.toLowerCase()).digest('hex');
    const now = new Date();

    let resolvedName = 'Guest Tactician';
    let resolvedAvatar = '';
    let resolvedRole = 'guest';

    // If email provided, verify and enrich with User record if available
    if (cleanEmail) {
      try {
        const u = await User.findOne({ email: cleanEmail }).select('name profileImage role chessComUsername chessComProfileLinked chessComAvatarUrl');
        if (u) {
          if (u.name) resolvedName = stripStudentIdFromName(u.name);
          if (!resolvedAvatar) resolvedAvatar = memberPhotoUrl(u);
          if (u.role) resolvedRole = u.role;
          await User.updateOne({ _id: u._id }, { $set: { lastSeen: now } }).catch(() => {});
        }
      } catch (lookupErr) {}
    }

    await OnlineSession.findOneAndUpdate(
      { sessionId: id },
      {
        $set: {
          sessionId: id,
          email: cleanEmail,
          name: resolvedName,
          role: resolvedRole,
          avatar: resolvedAvatar,
          currentPage: String(currentPage || 'Online').slice(0, 80),
          currentPath: String(currentPath || '/').slice(0, 200),
          lastSeen: now
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    res.json({ success: true, timestamp: now });
  } catch (err) {
    console.error('Heartbeat endpoint error:', err.message);
    res.status(500).json({ error: 'Heartbeat error' });
  }
};

const handleGetOnlineUsers = async (req, res) => {
  try {
    // Every signed-in tab asks for this on a timer, and the answer is the same for all of
    // them: build it once per instance per 30 seconds instead of once per request.
    const cachedOnline = getCached('users_online_v1');
    if (cachedOnline) {
      res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
      return res.json(cachedOnline);
    }
    const cutoff = new Date(Date.now() - 3 * 60 * 1000); // active within last 3 minutes
    const rawSessions = await OnlineSession.find({ lastSeen: { $gte: cutoff } })
      .sort({ lastSeen: -1 })
      .limit(60)
      .lean();

    // Deduplicate in case a user has multiple tabs open
    const seenKeys = new Set();
    const activeUsers = [];

    for (const s of rawSessions) {
      const key = s.email ? s.email.toLowerCase() : s.sessionId;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      activeUsers.push({
        id: s.sessionId,
        name: s.name || 'Tactician',
        role: s.role || 'member',
        avatar: s.avatar || '',
        // The widget's 📍 line and its page-category tabs both come from this field.
        currentPage: s.currentPage || '',
        currentPath: s.currentPath || ''
      });
    }

    const payload = { count: activeUsers.length, users: activeUsers };
    setCached('users_online_v1', payload, 30_000);
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.json(payload);
  } catch (err) {
    console.error('Get online users error:', err.message);
    res.status(500).json({ error: 'Failed to fetch online users', count: 0, users: [] });
  }
};

app.post('/api/heartbeat', handleHeartbeat);
app.post('/api/presence/heartbeat', handleHeartbeat);
app.get('/api/users/online', handleGetOnlineUsers);
app.get('/api/presence/online', handleGetOnlineUsers);

// POST: Admin login
app.post('/api/admin/login', loginRateLimit, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    // Email sign-in is case-insensitive: the address the visitor types need not match the
    // stored casing exactly (sign-up already normalizes, this tolerates older records).
    const user = await findUserByEmail(email);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    let isMatch = false;
    if (user.password.startsWith('$2a$') || user.password.startsWith('$2b$')) {
      isMatch = await bcrypt.compare(password, user.password);
    } else {
      isMatch = user.password === password;
    }

    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // A password account that has not verified its email does not get a session yet.
    if (user.emailVerified === false) {
      return res.status(403).json({
        error: 'Verify your email first - we sent a 6-digit code there. Request a new one from the sign-up page if it never arrived.',
        code: 'EMAIL_NOT_VERIFIED'
      });
    }

    const token = jwt.sign(
      { userId: user._id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Login successful!',
      token: token,
      user: {
        email: user.email,
        role: user.role,
        name: user.name,
        picture: user.profileImage
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Server error during login' });
  }
});

// POST: Admin Google login
app.post('/api/admin/google-login', loginRateLimit, async (req, res) => {
  try {
    const { credential, name, idNumber, phone, major, batch } = req.body;
    if (!credential) {
      return res.status(400).json({ error: 'Google credential is required' });
    }

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID || '963065836254-h2pdhhkdgt5c9p4vim5ervkdc13iqhl9.apps.googleusercontent.com'
      });
      payload = ticket.getPayload();
    } catch (verifyError) {
      console.error('Google ID token verification failed:', verifyError.message);
      return res.status(401).json({ error: 'Invalid Google authentication token' });
    }

    const email = payload?.email;
    if (!email || payload.email_verified !== true || !payload.sub) {
      return res.status(401).json({ error: 'Google authentication must include a verified email and account ID' });
    }
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });

    let user = await User.findOne({ googleId: payload.sub });
    if (!user) {
      user = await findUserByEmail(email);
    }
    if (!user) {
      // Prevent auto-register from simple login attempt
      if (!idNumber || !phone || !major) {
        return res.status(404).json({ error: 'Account not found. Please sign up first.' });
      }
      
      const derivedBatch = batch || (idNumber && /^\d{4}/.test(String(idNumber).trim()) ? String(idNumber).trim().slice(0, 4) : '2026');
      
      // Auto-register google users when they provide sign-up profile fields
      user = new User({
        email,
        password: `google-auth-${Date.now()}`,
        googleId: payload.sub,
        name: name || payload.name || "",
        idNumber: idNumber || "",
        phone: phone || "",
        major: major || "",
        batch: derivedBatch,
        role: isAdminEmail(email) ? 'admin' : 'member',
        profileImage: payload.picture || ""
      });
      await user.save();
    } else {
      if (user.googleId && user.googleId !== payload.sub) {
        return res.status(409).json({ error: 'This account is already connected to a different Google account' });
      }

      // A password account that has never been linked must NOT be taken over by whoever
      // completes this form: that would let any visitor re-write another member's name,
      // student ID and phone number just by typing their email. The signed-in member
      // links Google from their own profile (see /auth/google/link), which is proof of
      // ownership of the session.
      const hasUnlinkedPassword = Boolean(user.password) && !String(user.password).startsWith('google-auth-') && !user.googleId;
      if (hasUnlinkedPassword) {
        return res.status(409).json({
          error: 'An account with this email already exists. Sign in with your password, then connect Google from your profile.',
          code: 'EMAIL_EXISTS_UNLINKED',
          signInProvider: 'password'
        });
      }

      user.googleId = payload.sub;
      // Only fill profile fields that are still empty, so returning users keep their data.
      if (name && !user.name) user.name = name;
      if (idNumber && !user.idNumber) {
        user.idNumber = idNumber;
        if (!user.batch || user.batch === '2026') {
          const autoB = String(idNumber).trim().slice(0, 4);
          if (/^\d{4}/.test(autoB)) user.batch = autoB;
        }
      }
      if (phone && !user.phone) user.phone = phone;
      if (major && !user.major) user.major = major;
      if (batch && !user.batch) user.batch = batch;
      if (payload.picture && !user.profileImage) {
        user.profileImage = payload.picture;
      }
      if (isAdminEmail(user.email) && user.role !== 'admin') {
        user.role = 'admin';
      }
      // Google issued a verified email: signing in through it also verifies the account,
      // including one that previously signed up with a password and never confirmed.
      user.emailVerified = true;
      user.signupOtpHash = '';
      user.signupOtpAttempts = 0;
      user.signupOtpExpiresAt = 0;
      await user.save();
    }

    const token = jwt.sign(
      { userId: user._id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Google login successful!',
      token: token,
      user: {
        email: user.email,
        role: user.role,
        name: user.name,
        picture: user.profileImage,
        googleConnected: Boolean(user.googleId)
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Server error during Google login' });
  }
});

app.post('/api/profile/google-link', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to connect Google' });

    const { credential } = req.body;
    if (!credential) return res.status(400).json({ error: 'Google credential is required' });

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID || '963065836254-h2pdhhkdgt5c9p4vim5ervkdc13iqhl9.apps.googleusercontent.com'
      });
      payload = ticket.getPayload();
    } catch (verifyError) {
      console.error('Google account-link token verification failed:', verifyError.message);
      return res.status(401).json({ error: 'Invalid Google authentication token' });
    }

    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({ error: 'Google authentication must include a verified email and account ID' });
    }

    const linkedUser = await User.findOne({ googleId: payload.sub });
    if (linkedUser && String(linkedUser._id) !== String(user._id)) {
      return res.status(409).json({ error: 'This Google account is already connected to another club account' });
    }

    user.googleId = payload.sub;
    await user.save();
    res.json({ success: true, googleConnected: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to connect Google account' });
  }
});

app.post('/api/profile/chesscom/connect', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to connect Chess.com' });

    const username = String(req.body.username || '').trim();
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(username)) {
      return res.status(400).json({ error: 'Enter a valid Chess.com username' });
    }

    const chessComProfile = await fetchChessComProfile(username);
    appendRatingSnapshotIfChanged(user, { chessComRating: chessComProfile.rating }, 'chesscom_public_profile_sync');
    user.chessComRating = chessComProfile.rating;
    user.chessComRatingType = chessComProfile.ratingType;
    applyChessComIdentity(user, chessComProfile, { source: 'member', setByEmail: user.email });
    user.chessComPendingUsername = '';
    user.chessComPendingPlayerId = null;
    user.chessComVerificationChallengeHash = '';
    user.chessComVerificationExpiresAt = null;
    user.chessComLastSyncedAt = new Date();
    await user.save();
    clearCache('community_top_players_v1');

    res.json({
      success: true,
      chessComProfileLinked: true,
      username: user.chessComUsername,
      rating: user.chessComRating,
      ratingType: user.chessComRatingType,
      rapidRating: user.chessComRapidRating,
      blitzRating: user.chessComBlitzRating,
      bulletRating: user.chessComBulletRating
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Could not connect Chess.com profile' });
  }
});

app.post('/api/profile/chesscom/refresh', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to refresh Chess.com ratings' });
    if (!user.chessComProfileLinked || !user.chessComUsername) {
      return res.status(409).json({ error: 'Connect a Chess.com public profile before refreshing ratings' });
    }

    const chessComProfile = await fetchChessComProfile(user.chessComUsername);
    appendRatingSnapshotIfChanged(user, { chessComRating: chessComProfile.rating }, 'chesscom_sync');
    user.chessComUsername = chessComProfile.username;
    user.chessComRating = chessComProfile.rating;
    user.chessComRapidRating = chessComProfile.rapidRating;
    user.chessComBlitzRating = chessComProfile.blitzRating;
    user.chessComBulletRating = chessComProfile.bulletRating;
    user.chessComPlayerId = chessComProfile.playerId || null;
    user.chessComRatingType = chessComProfile.ratingType;
    user.chessComLastSyncedAt = new Date();
    await user.save();
    clearCache('community_top_players_v1');

    res.json({
      success: true,
      username: user.chessComUsername,
      rating: user.chessComRating,
      ratingType: user.chessComRatingType,
      rapidRating: user.chessComRapidRating,
      blitzRating: user.chessComBlitzRating,
      bulletRating: user.chessComBulletRating
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Could not refresh Chess.com ratings' });
  }
});

app.post('/api/profile/chesscom/disconnect', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to disconnect Chess.com' });

    appendRatingSnapshotIfChanged(user, { chessComRating: 0 }, 'chesscom_disconnect');
    user.chessComUsername = '';
    user.chessComRating = 0;
    user.chessComRapidRating = 0;
    user.chessComBlitzRating = 0;
    user.chessComBulletRating = 0;
    user.chessComPlayerId = null;
    user.chessComRatingType = '';
    user.chessComProfileLinked = false;
    user.chessComPendingUsername = '';
    user.chessComPendingPlayerId = null;
    user.chessComVerificationChallengeHash = '';
    user.chessComVerificationExpiresAt = null;
    user.chessComLastSyncedAt = null;
    await user.save();
    clearCache('community_top_players_v1');
    res.json({ success: true, chessComProfileLinked: false });
  } catch (error) {
    res.status(500).json({ error: 'Could not disconnect Chess.com profile' });
  }
});

app.post('/api/profile/lichess/connect', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to connect Lichess' });

    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(64).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    const redirectUri = `${getAppBaseUrl()}/api/profile/lichess/callback`;
    const clientId = getLichessClientId();

    await LichessOAuthState.deleteMany({ userId: user._id });
    await LichessOAuthState.create({
      userId: user._id,
      stateHash,
      codeVerifier,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000)
    });

    const authorizationUrl = new URL('https://lichess.org/oauth');
    authorizationUrl.searchParams.set('response_type', 'code');
    authorizationUrl.searchParams.set('client_id', clientId);
    authorizationUrl.searchParams.set('redirect_uri', redirectUri);
    authorizationUrl.searchParams.set('code_challenge_method', 'S256');
    authorizationUrl.searchParams.set('code_challenge', codeChallenge);
    authorizationUrl.searchParams.set('state', state);

    res.json({ authorizationUrl: authorizationUrl.toString() });
  } catch (error) {
    res.status(500).json({ error: 'Could not start Lichess account connection' });
  }
});

app.get('/api/profile/lichess/callback', async (req, res) => {
  const redirectToSettings = (status) => {
    const destination = new URL('/profile', getAppBaseUrl());
    destination.searchParams.set('tab', 'settings');
    destination.searchParams.set('lichess', status);
    return res.redirect(destination.toString());
  };

  let accessToken = '';
  try {
    const state = String(req.query.state || '');
    if (!/^[A-Za-z0-9_-]{32,}$/.test(state)) return redirectToSettings('error');

    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    const oauthState = await LichessOAuthState.findOneAndDelete({
      stateHash,
      expiresAt: { $gt: new Date() }
    });
    if (!oauthState) return redirectToSettings('expired');
    if (req.query.error) return redirectToSettings('denied');

    const code = String(req.query.code || '');
    if (!/^[A-Za-z0-9_]{1,512}$/.test(code)) return redirectToSettings('error');

    const redirectUri = `${getAppBaseUrl()}/api/profile/lichess/callback`;
    const clientId = getLichessClientId();
    const tokenResponse = await fetch('https://lichess.org/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': `ZC Chess Club (${getAppBaseUrl()})`
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: oauthState.codeVerifier,
        redirect_uri: redirectUri,
        client_id: clientId
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!tokenResponse.ok) throw new Error(`Lichess token exchange failed (HTTP ${tokenResponse.status})`);
    const tokenData = await tokenResponse.json();
    accessToken = tokenData.access_token;
    if (!accessToken) throw new Error('Lichess did not return an access token');

    const accountResponse = await fetch('https://lichess.org/api/account', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': `ZC Chess Club (${getAppBaseUrl()})`
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!accountResponse.ok) throw new Error(`Lichess account verification failed (HTTP ${accountResponse.status})`);
    const account = await accountResponse.json();
    if (typeof account?.id !== 'string' || !account.id || typeof account.username !== 'string' || !account.username) {
      throw new Error('Lichess returned an invalid account profile');
    }

    const linkedUser = await User.findOne({ lichessUserId: account.id.toLowerCase() });
    if (linkedUser && String(linkedUser._id) !== String(oauthState.userId)) {
      return redirectToSettings('already-linked');
    }

    const user = await User.findById(oauthState.userId);
    if (!user) return redirectToSettings('error');

    const rating = getLichessRating(account.perfs);
    appendRatingSnapshotIfChanged(user, { lichessRating: rating.rating }, 'lichess_oauth_sync');
    user.lichessUserId = account.id.toLowerCase();
    user.lichessUsername = account.username;
    user.lichessRating = rating.rating;
    user.lichessRapidRating = rating.rapidRating;
    user.lichessBlitzRating = rating.blitzRating;
    user.lichessBulletRating = rating.bulletRating;
    user.lichessRatingType = rating.ratingType;
    user.lichessProfileLinkedAt = new Date();
    user.lichessLastSyncedAt = new Date();
    await user.save();
    clearCache('community_top_players_v1');
    return redirectToSettings('connected');
  } catch (error) {
    console.error('Lichess account connection failed:', error.message);
    if (error.code === 11000) return redirectToSettings('already-linked');
    return redirectToSettings('error');
  } finally {
    if (accessToken) {
      try {
        const revokeResponse = await fetch('https://lichess.org/api/token', {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'User-Agent': `ZC Chess Club (${getAppBaseUrl()})`
          },
          signal: AbortSignal.timeout(10000)
        });
        if (!revokeResponse.ok) console.warn(`Lichess token revocation failed (HTTP ${revokeResponse.status})`);
      } catch (error) {
        console.warn('Lichess token revocation failed:', error.message);
      }
    }
  }
});

app.post('/api/profile/lichess/refresh', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to refresh Lichess ratings' });
    if (!user.lichessUserId || !user.lichessUsername) {
      return res.status(409).json({ error: 'Connect a Lichess account before refreshing ratings' });
    }

    const lichessProfile = await fetchLichessPublicProfile(user.lichessUsername);
    if (lichessProfile.account.id.toLowerCase() !== user.lichessUserId) {
      return res.status(409).json({ error: 'The linked Lichess account no longer matches this username. Reconnect your account.' });
    }

    appendRatingSnapshotIfChanged(user, { lichessRating: lichessProfile.rating }, 'lichess_sync');
    user.lichessUsername = lichessProfile.account.username;
    user.lichessRating = lichessProfile.rating;
    user.lichessRapidRating = lichessProfile.rapidRating;
    user.lichessBlitzRating = lichessProfile.blitzRating;
    user.lichessBulletRating = lichessProfile.bulletRating;
    user.lichessRatingType = lichessProfile.ratingType;
    user.lichessLastSyncedAt = new Date();
    await user.save();
    clearCache('community_top_players_v1');

    res.json({
      success: true,
      username: user.lichessUsername,
      rating: user.lichessRating,
      ratingType: user.lichessRatingType,
      rapidRating: user.lichessRapidRating,
      blitzRating: user.lichessBlitzRating,
      bulletRating: user.lichessBulletRating
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Could not refresh Lichess ratings' });
  }
});

app.post('/api/profile/lichess/disconnect', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to disconnect Lichess' });

    appendRatingSnapshotIfChanged(user, { lichessRating: 0 }, 'lichess_disconnect');
    user.lichessUserId = undefined;
    user.lichessProfileLinkedAt = null;
    user.lichessUsername = '';
    user.lichessRating = 0;
    user.lichessRapidRating = 0;
    user.lichessBlitzRating = 0;
    user.lichessBulletRating = 0;
    user.lichessRatingType = '';
    user.lichessLastSyncedAt = null;
    await user.save();
    clearCache('community_top_players_v1');
    res.json({ success: true, lichessProfileLinked: false });
  } catch (error) {
    res.status(500).json({ error: 'Could not disconnect Lichess profile' });
  }
});

app.post('/api/profile/email-change/request', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to change your email' });

    const newEmail = String(req.body.newEmail || '').trim().toLowerCase();
    const emailCheck = validateEmailAddress(newEmail);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason || 'Enter a valid email address' });
    if (newEmail === String(user.email || '').trim().toLowerCase()) {
      return res.status(400).json({ error: 'This is already the email on your account' });
    }

    const escapedEmail = newEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const existingUser = await User.findOne({ email: new RegExp(`^${escapedEmail}$`, 'i') });
    if (existingUser) return res.status(409).json({ error: 'That email is already used by another account' });

    const existingRequest = await EmailChangeVerification.findOne({ userId: user._id });
    if (existingRequest && Date.now() - existingRequest.createdAt.getTime() < 60 * 1000) {
      return res.status(429).json({ error: 'Please wait a minute before requesting another verification code' });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const delivery = await sendEmail({
      to: newEmail,
      subject: '[ZC Chess Club] Verify your new email address',
      text: `Your ZC Chess Club email verification code is ${code}. It expires in 15 minutes.`,
      html: `<p>Your ZC Chess Club email verification code is <strong>${code}</strong>.</p><p>It expires in 15 minutes.</p>`
    });

    if (!delivery.success || delivery.simulated) {
      return res.status(503).json({ error: 'Email verification could not be sent. Please try again later.' });
    }

    await EmailChangeVerification.findOneAndUpdate(
      { userId: user._id },
      {
        $set: {
          newEmail,
          codeHash,
          attempts: 0,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000)
        }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json({ success: true, message: 'A verification code has been sent to your new email address' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to request email change' });
  }
});

app.post('/api/profile/email-change/verify', async (req, res) => {
  try {
    const user = await getAuthenticatedTrainingUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again to change your email' });

    const code = String(req.body.code || '').trim();
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the six-digit verification code' });

    const verification = await EmailChangeVerification.findOneAndUpdate(
      {
        userId: user._id,
        expiresAt: { $gt: new Date() },
        attempts: { $lt: 5 }
      },
      { $inc: { attempts: 1 } },
      { new: true }
    );
    if (!verification) {
      const lockedRequest = await EmailChangeVerification.exists({
        userId: user._id,
        expiresAt: { $gt: new Date() },
        attempts: { $gte: 5 }
      });
      if (lockedRequest) {
        return res.status(429).json({ error: 'Too many incorrect codes. Request a new verification code.' });
      }
      return res.status(400).json({ error: 'The verification code is missing or expired. Request a new code.' });
    }

    const submittedHash = crypto.createHash('sha256').update(code).digest('hex');
    const submittedBuffer = Buffer.from(submittedHash, 'hex');
    const storedBuffer = Buffer.from(verification.codeHash, 'hex');
    if (submittedBuffer.length !== storedBuffer.length || !crypto.timingSafeEqual(submittedBuffer, storedBuffer)) {
      return res.status(400).json({ error: 'The verification code is incorrect' });
    }

    const claimedVerification = await EmailChangeVerification.findOneAndDelete({
      _id: verification._id,
      userId: user._id,
      attempts: verification.attempts,
      expiresAt: { $gt: new Date() }
    });
    if (!claimedVerification) {
      return res.status(400).json({ error: 'The verification code has already been used or expired. Request a new code.' });
    }

    const oldEmail = String(user.email || '').trim();
    const newEmail = claimedVerification.newEmail;
    const escapedOldEmail = oldEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const oldEmailRegex = new RegExp(`^${escapedOldEmail}$`, 'i');
    let updatedUser;
    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const duplicate = await User.findOne({
          email: new RegExp(`^${newEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i'),
          _id: { $ne: user._id }
        }).session(session);
        if (duplicate) throw new Error('That email is already used by another account');

        await Application.updateMany({ email: oldEmailRegex }, { $set: { email: newEmail } }, { session });
        await Tournament.updateMany(
          { 'registrations.email': oldEmailRegex },
          { $set: { 'registrations.$[registration].email': newEmail } },
          { arrayFilters: [{ 'registration.email': oldEmailRegex }], session }
        );
        await TournamentPrediction.updateMany({ voterEmail: oldEmailRegex }, { $set: { voterEmail: newEmail } }, { session });
        await TournamentFeedback.updateMany({ email: oldEmailRegex }, { $set: { email: newEmail } }, { session });
        await User.updateMany(
          {
            $or: [
              { followers: oldEmailRegex },
              { following: oldEmailRegex },
              { 'challenges.fromEmail': oldEmailRegex }
            ]
          },
          {
            $set: {
              'followers.$[follower]': newEmail,
              'following.$[followed]': newEmail,
              'challenges.$[challenge].fromEmail': newEmail
            }
          },
          {
            arrayFilters: [
              { follower: oldEmailRegex },
              { followed: oldEmailRegex },
              { 'challenge.fromEmail': oldEmailRegex }
            ],
            session
          }
        );
        await TrainingAssessment.updateMany({ traineeEmail: oldEmailRegex }, { $set: { traineeEmail: newEmail } }, { session });
        await TrainingAssessment.updateMany({ trainerEmail: oldEmailRegex }, { $set: { trainerEmail: newEmail } }, { session });
        await TrainingAttendance.updateMany({ traineeEmail: oldEmailRegex }, { $set: { traineeEmail: newEmail } }, { session });
        await TrainingAttendance.updateMany({ trainerEmail: oldEmailRegex }, { $set: { trainerEmail: newEmail } }, { session });
        await CommunityPost.updateMany({ authorEmail: oldEmailRegex }, { $set: { authorEmail: newEmail } }, { session });
        await CommunityPost.updateMany(
          { likes: oldEmailRegex },
          { $set: { 'likes.$[like]': newEmail } },
          { arrayFilters: [{ like: oldEmailRegex }], session }
        );
        await Notification.updateMany({ recipientEmail: oldEmailRegex }, { $set: { recipientEmail: newEmail } }, { session });
        await Notification.updateMany({ actorEmail: oldEmailRegex }, { $set: { actorEmail: newEmail } }, { session });
        await PuzzleTournament.updateMany(
          {
            $or: [
              { 'participants.email': oldEmailRegex },
              { 'leaderboard.email': oldEmailRegex }
            ]
          },
          {
            $set: {
              'participants.$[participant].email': newEmail,
              'leaderboard.$[entry].email': newEmail
            }
          },
          {
            arrayFilters: [
              { 'participant.email': oldEmailRegex },
              { 'entry.email': oldEmailRegex }
            ],
            session
          }
        );
        await OnlineSession.updateMany({ email: oldEmailRegex }, { $set: { email: newEmail } }, { session });

        updatedUser = await User.findById(user._id).session(session);
        if (!updatedUser) throw new Error('User account not found');
        updatedUser.email = newEmail;
        await updatedUser.save({ session });
      });
    } finally {
      await session.endSession();
    }

    const token = jwt.sign(
      { userId: updatedUser._id, email: updatedUser.email, role: updatedUser.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.json({ success: true, message: 'Email updated successfully', email: updatedUser.email, token });
  } catch (error) {
    if (error.message === 'That email is already used by another account') {
      return res.status(409).json({ error: error.message });
    }
    res.status(500).json({ error: 'Failed to update account email' });
  }
});

// POST: Admin/Member Signup
app.get('/api/email/unsubscribe', (req, res) => {
  try {
    const token = String(req.query.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).send('Invalid unsubscribe link.');
    }
    res.type('html').send(`<!doctype html><html><body style="font-family:Arial;max-width:520px;margin:60px auto;padding:24px"><h1>Email preferences</h1><p>Stop tournament and prediction emails?</p><form method="post" action="/api/email/unsubscribe"><input type="hidden" name="token" value="${token}"><button type="submit">Unsubscribe</button></form></body></html>`);
  } catch (error) { res.status(400).send('This unsubscribe link is invalid or expired.'); }
});

app.post('/api/email/unsubscribe', async (req, res) => {
  try {
    const token = String(req.body.token || req.query.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).send('Invalid unsubscribe link.');
    }
    const preference = await EmailPreference.findOneAndUpdate(
      { unsubscribeTokenHash: token },
      { $set: { notificationsEnabled: false, unsubscribedAt: new Date() } },
      { new: true }
    );
    if (!preference) return res.status(400).send('Invalid unsubscribe link.');
    res.type('html').send('<!doctype html><html><body style="font-family:Arial;max-width:520px;margin:60px auto;padding:24px"><h1>You are unsubscribed</h1><p>You will no longer receive tournament and prediction emails.</p></body></html>');
  } catch (error) { res.status(400).send('This unsubscribe link is invalid or expired.'); }
});

app.post('/api/email/webhooks/resend', async (req, res) => {
  const webhookSecret = String(process.env.RESEND_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret || !req.rawBody) return res.status(503).json({ error: 'Email webhook verification is not configured.' });
  try {
    const eventId = String(req.headers['svix-id'] || '');
    const timestamp = String(req.headers['svix-timestamp'] || '');
    const signatures = String(req.headers['svix-signature'] || '').split(' ');
    const timestampSeconds = Number(timestamp);
    if (!eventId || !timestampSeconds || Math.abs(Date.now() / 1000 - timestampSeconds) > 5 * 60) {
      return res.status(400).json({ error: 'Invalid email webhook signature headers.' });
    }
    const secretValue = webhookSecret.startsWith('whsec_') ? webhookSecret.slice(6) : webhookSecret;
    const signingKey = Buffer.from(secretValue, 'base64');
    const signedContent = `${eventId}.${timestamp}.${req.rawBody.toString('utf8')}`;
    const expectedSignature = crypto.createHmac('sha256', signingKey).update(signedContent).digest('base64');
    const validSignature = signatures.some(value => {
      const [version, signature] = value.split(',');
      if (version !== 'v1' || !signature) return false;
      const expected = Buffer.from(expectedSignature);
      const received = Buffer.from(signature);
      return expected.length === received.length && crypto.timingSafeEqual(expected, received);
    });
    if (!validSignature) return res.status(400).json({ error: 'Invalid email webhook signature.' });

    const event = req.body || {};
    try {
      await EmailWebhookEvent.create({ eventId, eventType: event.type || '' });
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    const data = event.data || {};
    const recipients = (Array.isArray(data.to) ? data.to : [data.to]).map(value => String(value || '').trim().toLowerCase()).filter(Boolean);
    if (event.type === 'email.bounced' && String(data.bounce?.type || '').toLowerCase() === 'permanent') {
      await Promise.all(recipients.map(async email => {
        const reason = String(data.bounce?.message || 'Permanent bounce reported by Resend');
        await EmailPreference.findOneAndUpdate(
          { email }, { $set: { invalidAt: new Date(), invalidReason: reason, notificationsEnabled: false } },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        await EmailSendLog.updateOne(
          { messageId: String(data.email_id || '') },
          { $set: { status: 'hard_bounce', lastError: reason }, $push: { attemptErrors: { attempt: 0, message: reason, at: new Date() } } }
        );
      }));
    } else if (event.type === 'email.complained') {
      await Promise.all(recipients.map(email => EmailPreference.findOneAndUpdate(
        { email }, { $set: { notificationsEnabled: false, unsubscribedAt: new Date() } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      )));
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error('[Email Webhook] Could not process verified event:', error.message);
    return res.status(500).json({ error: 'Email webhook processing failed.' });
  }
});

// Lets the sign-up form report an already-used email while the visitor is still typing,
// instead of after they have filled in every field.
// Answers only yes/no existence: no names or ids are disclosed by this endpoint.
app.post('/api/admin/signup/check-email', async (req, res) => {
  try {
    const emailCheck = validateEmailAddress(req.body?.email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });

    const existingUser = await findUserByEmail(emailCheck.email);
    if (!existingUser) return res.json({ available: true, exists: false });

    const hasPassword = Boolean(existingUser.password && !String(existingUser.password).startsWith('google-auth-'));
    return res.json({
      available: false,
      exists: true,
      signInProvider: hasPassword ? 'password' : (existingUser.googleId ? 'google' : 'password'),
      message: 'An account with this email already exists. Sign in instead.'
    });
  } catch (error) {
    console.error('[POST /api/admin/signup/check-email] Error:', error.message);
    res.status(500).json({ error: 'Could not check this email right now.' });
  }
});

// Generates a fresh signup OTP for an unverified account, stores only its hash, and
// emails the plain code. Returns whether the email actually went out.
async function issueSignupOtp(user) {
  const code = generateOtp();
  const filter = { _id: user._id };
  const update = {
    signupOtpHash: hashOtp(code, JWT_SECRET),
    signupOtpExpiresAt: otpExpiry(),
    signupOtpAttempts: 0,
    signupOtpLastSentAt: new Date()
  };
  await User.updateOne(filter, { $set: update });

  const emailHtml = generateClubEmailHtml({
    title: 'Verify Your Email',
    recipientName: user.name || 'Tactician',
    message: `Welcome to the Zewail City Chess Club!\n\nYour email verification code is:\n\n${code}\n\nIt is valid for 10 minutes and can be used once. If you did not request this account, you can ignore this email.`,
    actionLabel: 'Open Sign Up page →',
    actionUrl: '/signup',
    senderName: 'ZC Chess Club'
  });
  const result = await deliverDirectOrQueueEmail({
    to: user.email,
    subject: '[ZC Chess Club] Your verification code',
    html: emailHtml,
    text: `Your ZC Chess Club verification code is ${code}. It is valid for 10 minutes.`,
    emailType: 'signup_otp'
  }).catch((err) => ({ success: false, error: err?.message }));
  if (!result?.success) console.warn('[Signup OTP] Verification email did not send for', emailLogFingerprint(user.email), '-', result?.error);
  return Boolean(result?.success);
}


app.post('/api/admin/signup', signupRateLimit, async (req, res) => {
  try {
    const { email, password, name, idNumber, phone, major, batch } = req.body;
    const cleanName = String(name || '').trim();
    const cleanIdNumber = String(idNumber || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanMajor = String(major || '').trim();

    if (!email || !password || !cleanName || !cleanIdNumber || !cleanPhone || !cleanMajor) {
      return res.status(400).json({ error: 'All fields (Full Name, Email, Student ID, Phone Number, Major, and Password) are required' });
    }
    if (!/^\d+$/.test(cleanIdNumber)) {
      return res.status(400).json({ error: 'Student ID must contain numbers only' });
    }
    if (!/^\d+$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Phone Number must contain numbers only' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });
    const cleanEmail = emailCheck.email;

    const existingUser = await findUserByEmail(cleanEmail);
    if (existingUser) {
      return res.status(409).json({
        error: 'An account with this email already exists. Sign in instead.',
        code: 'EMAIL_IN_USE',
        signInProvider: existingUser.googleId && String(existingUser.password || '').startsWith('google-auth-') ? 'google' : 'password'
      });
    }

    const derivedBatch = batch || (idNumber && /^\d{4}/.test(String(idNumber).trim()) ? String(idNumber).trim().slice(0, 4) : '2026');

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({
      email: cleanEmail,
      password: hashedPassword,
      name: name || "",
      idNumber: idNumber || "",
      phone: phone || "",
      major: major || "",
      batch: derivedBatch,
      role: isAdminEmail(cleanEmail) ? 'admin' : 'member',
      emailVerified: false
    });

    const savedUser = await newUser.save();
    await issueSignupOtp(savedUser);

    res.status(201).json({
      success: true,
      otpRequired: true,
      email: savedUser.email,
      message: 'Account created! A 6-digit verification code was sent to your email.'
    });
  } catch (error) {
    res.status(500).json({ error: 'Server error during signup' });
  }
});

// POST: verify the signup OTP; only a verified email gets the session token.
app.post('/api/admin/signup/verify-otp', signupRateLimit, async (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: 'Email and verification code are required' });

    const user = await findUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'No pending account found for this email' });

    // Idempotent: a re-verification of an already-verified account just hands out a session.
    if (user.emailVerified !== false) {
      const token = jwt.sign({ userId: user._id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
      return res.json({
        success: true,
        message: 'Email already verified!',
        token,
        user: { email: user.email, role: user.role }
      });
    }

    const verdict = evaluateOtp(
      { storedHash: user.signupOtpHash, code, expiresAt: user.signupOtpExpiresAt, attempts: user.signupOtpAttempts || 0 },
      { pepper: JWT_SECRET }
    );

    if (verdict.verdict === 'locked') {
      return res.status(429).json({ error: 'Too many wrong attempts. Request a new code.', code: 'OTP_LOCKED' });
    }
    if (verdict.verdict === 'expired') {
      return res.status(400).json({ error: 'This code has expired. Request a new one.', code: 'OTP_EXPIRED' });
    }
    if (verdict.verdict === 'mismatch') {
      const attemptsLeft = OTP_MAX_ATTEMPTS - ((user.signupOtpAttempts || 0) + 1);
      await User.updateOne({ _id: user._id }, { $inc: { signupOtpAttempts: 1 } });
      if (attemptsLeft <= 0) {
        return res.status(429).json({ error: 'Too many wrong attempts. Request a new code.', code: 'OTP_LOCKED' });
      }
      return res.status(400).json({ error: `Wrong code. ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} left.` });
    }

    await User.updateOne(
      { _id: user._id },
      { $set: { emailVerified: true }, $unset: { signupOtpHash: '', signupOtpExpiresAt: '', signupOtpAttempts: '' } }
    );

    const token = jwt.sign({ userId: user._id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({
      success: true,
      message: 'Email verified successfully!',
      token,
      user: { email: user.email, role: user.role }
    });
  } catch (error) {
    console.error('verify-otp failed:', error.message);
    res.status(500).json({ error: 'Server error while verifying the code' });
  }
});

// POST: send a fresh verification code, throttled by a per-user cooldown.
app.post('/api/admin/signup/resend-otp', signupRateLimit, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const user = await findUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'No pending account found for this email' });
    if (user.emailVerified !== false) {
      return res.status(409).json({ error: 'This email is already verified. Sign in instead.' });
    }
    if (!canResendOtp(user.signupOtpLastSentAt)) {
      return res.status(429).json({ error: 'A code was sent recently. Wait a minute and try again.' });
    }

    const sent = await issueSignupOtp(user);
    res.json({
      success: true,
      message: sent ? 'A new verification code is on its way.' : 'We could not send the email right now — please try again shortly.'
    });
  } catch (error) {
    console.error('resend-otp failed:', error.message);
    res.status(500).json({ error: 'Server error while resending the code' });
  }
});

// GET: Retrieve user profile (supports email or name query)
// --- Announcements -------------------------------------------------------------
// Public reads. Only published announcements are ever listed, pinned first, newest
// after that, so the homepage shows exactly what the club chose to publish.
app.get('/api/announcements', async (req, res) => {
  try {
    await ensureAnnouncementSeed();
    const docs = await Announcement.find({ status: 'published' })
      .select('-image.data')
      .sort({ pinned: -1, publishedAt: -1 })
      .lean();
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return res.json(docs.map(serializeAnnouncement));
  } catch (error) {
    console.error('Announcements read failed:', error.message);
    return res.status(500).json({ error: 'Failed to load announcements.' });
  }
});

app.get('/api/announcements/:slug', async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return res.status(400).json({ error: 'Invalid announcement.' });
    const doc = await Announcement.findOne({ slug, status: 'published' }).select('-image.data').lean();
    if (!doc) return res.status(404).json({ error: 'Announcement not found.' });
    return res.json(serializeAnnouncement(doc));
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load the announcement.' });
  }
});

// The picture route serves one thing only: the bytes stored on an announcement, with
// the content type stored beside them. No path, no id lookup into another collection,
// and nothing at all when the document has no image.
app.get('/api/announcements/:slug/image', async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return res.status(400).end();
    const doc = await Announcement.findOne({ slug }).select('image imagePath').lean();
    if (!doc) return res.status(404).end();
    if (!doc?.image?.data || !doc.image.contentType) {
      // A seeded announcement whose picture already ships with the site.
      if (doc.imagePath) return res.redirect(302, doc.imagePath);
      return res.status(404).end();
    }
    if (!ANNOUNCEMENT_IMAGE_TYPES.includes(String(doc.image.contentType))) return res.status(404).end();
    res.set({
      'Content-Type': doc.image.contentType,
      'Content-Length': String(doc.image.data.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff'
    });
    return res.end(doc.image.data);
  } catch (error) {
    return res.status(500).end();
  }
});

// Admin reads and writes. Editing is open to tournament staff; publishing and deleting
// are admin actions, because those are what members see.
app.get('/api/admin/announcements', requireCapability('announcements.manage'), async (req, res) => {
  try {
    const docs = await Announcement.find().select('-image.data').sort({ pinned: -1, updatedAt: -1 }).lean();
    return res.json(docs.map(serializeAnnouncement));
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load announcements.' });
  }
});

const announcementWriteFields = (body, { forCreate }) => {
  const fields = {};
  if (forCreate || body.title !== undefined) {
    const title = String(body.title || '').trim();
    if (title.length < 3 || title.length > 140) {
      return { error: 'The title must be between 3 and 140 characters.' };
    }
    fields.title = title;
  }
  if (body.body !== undefined) fields.body = String(body.body || '').slice(0, 8000);
  if (body.category !== undefined) fields.category = String(body.category || 'club').slice(0, 40);
  if (body.categoryLabel !== undefined) fields.categoryLabel = String(body.categoryLabel || 'Club').slice(0, 40);
  if (body.link !== undefined) {
    const link = String(body.link || '').trim();
    if (link && !/^(\/[^\s]*|https?:\/\/[^\s]+)$/.test(link)) {
      return { error: 'The link must be a site path or a full https URL.' };
    }
    fields.link = link;
  }
  if (body.linkLabel !== undefined) fields.linkLabel = String(body.linkLabel || '').slice(0, 40);
  if (body.pinned !== undefined) fields.pinned = Boolean(body.pinned);
  return { fields };
};

app.post('/api/admin/announcements', requireCapability('announcements.manage'), express.json({ limit: '4mb' }), async (req, res) => {
  try {
    const { fields, error } = announcementWriteFields(req.body || {}, { forCreate: true });
    if (error) return res.status(400).json({ error });
    const slugBase = announcementSlug(fields.title);
    let slug = slugBase;
    for (let attempt = 2; attempt < 50; attempt += 1) {
      const clash = await Announcement.exists({ slug });
      if (!clash) break;
      slug = `${slugBase}-${attempt}`;
    }
    const created = await Announcement.create({
      ...fields,
      slug,
      status: 'draft',
      createdBy: String((await getVerifiedRequestUser(req))?.email || '')
    });
    if (fields.pinned) await Announcement.updateMany({ _id: { $ne: created._id } }, { $set: { pinned: false } });
    return res.status(201).json(serializeAnnouncement(created.toObject()));
  } catch (err) {
    console.error('Announcement create failed:', err.message);
    return res.status(500).json({ error: 'Failed to create the announcement.' });
  }
});

app.put('/api/admin/announcements/:id', requireCapability('announcements.manage'), express.json({ limit: '4mb' }), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid announcement id.' });
    }
    const { fields, error } = announcementWriteFields(req.body || {}, { forCreate: false });
    if (error) return res.status(400).json({ error });
    const updated = await Announcement.findByIdAndUpdate(req.params.id, { $set: fields }, { new: true, runValidators: true });
    if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
    if (fields.pinned === true) await Announcement.updateMany({ _id: { $ne: updated._id } }, { $set: { pinned: false } });
    return res.json(serializeAnnouncement(updated.toObject()));
  } catch (err) {
    return res.status(500).json({ error: 'Failed to save the announcement.' });
  }
});

app.post('/api/admin/announcements/:id/image', requireCapability('announcements.manage'), express.json({ limit: '4mb' }), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid announcement id.' });
    }
    const parsed = parseAnnouncementImage(req.body?.image);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const updated = await Announcement.findByIdAndUpdate(
      req.params.id,
      { $set: { image: { data: parsed.buffer, contentType: parsed.contentType, version: parsed.version, byteSize: parsed.byteSize }, imagePath: '' } },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
    return res.json(serializeAnnouncement(updated.toObject()));
  } catch (err) {
    return res.status(500).json({ error: 'Failed to save the picture.' });
  }
});

app.put('/api/admin/announcements/:id/publish', requireCapability('announcements.publish'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid announcement id.' });
    }
    const publish = req.body?.publish !== false;
    const doc = await Announcement.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Announcement not found.' });
    doc.status = publish ? 'published' : 'draft';
    if (publish && !doc.publishedAt) doc.publishedAt = new Date();
    await doc.save();
    clearCache();
    return res.json(serializeAnnouncement(doc.toObject()));
  } catch (err) {
    return res.status(500).json({ error: 'Failed to change the announcement.' });
  }
});

app.delete('/api/admin/announcements/:id', requireCapability('announcements.publish'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid announcement id.' });
    }
    const removed = await Announcement.findByIdAndDelete(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Announcement not found.' });
    clearCache();
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete the announcement.' });
  }
});

app.get('/api/profile', async (req, res) => {
  try {
    const { id, email, name } = req.query;
    if (!id && !email && !name) {
      if (req.query.me !== '1') return res.status(400).json({ error: 'A profile name or authenticated account is required.' });
    }

    const requestUser = await getVerifiedRequestUser(req);
    if (req.query.me === '1' && !requestUser) return res.status(401).json({ error: 'Sign in to view your private profile.' });
    let user = null;
    if (req.query.me === '1') {
      user = await User.findById(requestUser._id);
    } else if (id && mongoose.Types.ObjectId.isValid(String(id).trim())) {
      user = await User.findById(String(id).trim());
    } else if (email) {
      const cleanEmail = email.trim();
      const emailRegex = new RegExp(`^${cleanEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
      user = await User.findOne({ email: emailRegex });
    }
    if (!user && name) {
      const cleanName = name.trim();
      const escapedName = cleanName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
      
      // Stage 1: Exact case-insensitive name match (prefer account with availability/ratings when duplicate names exist)
      const exactMatches = await User.find({ name: new RegExp(`^${escapedName}$`, 'i') });
      if (exactMatches.length > 0) {
        exactMatches.sort((a, b) => {
          const aAvail = Array.isArray(a.availability) && a.availability.length > 0 ? 1 : 0;
          const bAvail = Array.isArray(b.availability) && b.availability.length > 0 ? 1 : 0;
          if (bAvail !== aAvail) return bAvail - aAvail;
          const aScore = (a.fideRating || 0) + (a.chessComRating || 0) + (a.lichessRating || 0) + (a.xpPoints || 0);
          const bScore = (b.fideRating || 0) + (b.chessComRating || 0) + (b.lichessRating || 0) + (b.xpPoints || 0);
          return bScore - aScore;
        });
        user = exactMatches[0];
      }

      // Stage 2: Name contains cleanName substring
      if (!user) {
        user = await User.findOne({ name: new RegExp(escapedName, 'i') });
      }

      // Stage 3: Match tokens (e.g. "Salma" AND "Ashraf")
      if (!user) {
        const parts = cleanName.split(/\s+/).filter(Boolean);
        if (parts.length > 0) {
          const tokenRegexes = parts.map(p => new RegExp(p.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i'));
          user = await User.findOne({ $and: tokenRegexes.map(r => ({ name: r })) });
        }
      }

      // Stage 4: Email contains cleanName or name parts
      if (!user) {
        const parts = cleanName.split(/\s+/).filter(Boolean);
        const emailRegexes = parts.map(p => new RegExp(p.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i'));
        user = await User.findOne({ $and: emailRegexes.map(r => ({ email: r })) });
      }
    }

    if (!user) {
      return res.status(404).json({ 
        error: 'Tactician profile not found. This player has not registered an account on the website yet.',
        unregistered: true 
      });
    }

    const cleanViewer = String(requestUser?.email || '').trim().toLowerCase();
    const isOwner = Boolean(cleanViewer && cleanViewer === String(user.email || '').trim().toLowerCase());
    const isAdminViewer = Boolean(
      requestUser && userHasCapability(requestUser, 'members.admin')
    );
    const canViewPrivateContact = isOwner || isAdminViewer;

    let isFollowing = false;
    let followsViewer = false;
    if (cleanViewer) {
      const cleanUserEmail = (user.email || '').trim().toLowerCase();
      isFollowing = (user.followers || []).some(f => (f || '').trim().toLowerCase() === cleanViewer);
      followsViewer = (user.following || []).some(f => (f || '').trim().toLowerCase() === cleanViewer);

      // Bi-directional check: if targetUser.followers didn't have viewer, check if viewerDoc.following has target
      if (!isFollowing) {
        const viewerDoc = await User.findOne({ email: new RegExp(`^${cleanViewer.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') });
        if (viewerDoc) {
          if ((viewerDoc.following || []).some(f => (f || '').trim().toLowerCase() === cleanUserEmail)) {
            isFollowing = true;
            // Self-heal: ensure user has cleanViewer in followers
            await User.updateOne({ _id: user._id }, { $addToSet: { followers: cleanViewer } });
          }
          if (!followsViewer && (viewerDoc.followers || []).some(f => (f || '').trim().toLowerCase() === cleanUserEmail)) {
            followsViewer = true;
            await User.updateOne({ _id: user._id }, { $addToSet: { following: cleanViewer } });
          }
        }
      }
    }

    // Populate user details for followers and following lists
    const followerEmails = (user.followers || []).map(e => (e || '').trim().toLowerCase()).filter(Boolean);
    const followingEmails = (user.following || []).map(e => (e || '').trim().toLowerCase()).filter(Boolean);

    const followersList = followerEmails.length > 0
      ? await User.find(
          { email: { $in: followerEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
          { _id: 1, name: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, chessComUsername: 1, chessComProfileLinked: 1, chessComAvatarUrl: 1 }
        )
      : [];

    const followingList = followingEmails.length > 0
      ? await User.find(
          { email: { $in: followingEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
          { _id: 1, name: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, chessComUsername: 1, chessComProfileLinked: 1, chessComAvatarUrl: 1 }
        )
      : [];

    if (!req.headers.authorization && !req.headers.cookie && req.query.me !== '1') {
      res.set('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
    }
    res.json({
      id: user._id,
      name: stripStudentIdFromName(user.name || ""),
      ...(canViewPrivateContact ? { email: user.email, idNumber: user.idNumber || "", phone: user.phone || "" } : {}),
      major: user.major || "",
      batch: user.batch || "",
      role: user.role || "member",
      profileImage: user.profileImage || "",
      // The picture the profile shows, served through our own route. Empty for a member
      // with neither an app photo nor a stored Chess.com face, so the placeholder path
      // is exactly what it was for everyone else.
      avatarUrl: memberPhotoUrl(user),
      fideRating: user.fideRating || 0,
      fideId: isOwner ? user.fideId || "" : "",
      chessComRating: getLinkedChessComRating(user),
      chessComRapidRating: user.chessComProfileLinked ? user.chessComRapidRating || 0 : 0,
      chessComBlitzRating: user.chessComProfileLinked ? user.chessComBlitzRating || 0 : 0,
      chessComBulletRating: user.chessComProfileLinked ? user.chessComBulletRating || 0 : 0,
      chessComUsername: user.chessComProfileLinked ? user.chessComUsername || "" : "",
      lichessRating: getLinkedLichessRating(user),
      lichessRapidRating: user.lichessUserId ? user.lichessRapidRating || 0 : 0,
      lichessBlitzRating: user.lichessUserId ? user.lichessBlitzRating || 0 : 0,
      lichessBulletRating: user.lichessUserId ? user.lichessBulletRating || 0 : 0,
      lichessUsername: user.lichessUserId ? user.lichessUsername || "" : "",
      chessTitle: user.chessTitle || "",
      favOpening: user.favOpening || "",
      bio: user.bio || "",
      playstyle: user.playstyle || "",
      linkedHistoricalName: user.linkedHistoricalName || "",
      verified: user.verified || false,
      googleConnected: isOwner && Boolean(user.googleId),
      chessComProfileLinked: Boolean(user.chessComProfileLinked),
      chessComRatingType: user.chessComProfileLinked ? user.chessComRatingType || "" : "",
      lichessProfileLinked: Boolean(user.lichessUserId),
      lichessRatingType: user.lichessUserId ? user.lichessRatingType || "" : "",
      cheers: user.cheers || 0,
      xpPoints: user.xpPoints || 0,
      level: Math.floor(Math.sqrt((user.xpPoints || 0) / 100)) + 1,
      createdAt: user.createdAt || null,
      followersCount: Math.max(followersList.length, (user.followers || []).length),
      followingCount: Math.max(followingList.length, (user.following || []).length),
      followers: [],
      following: [],
      followersList: followersList.map((member) => toPublicNetworkUser({ ...member, profileImage: memberPhotoUrl(member) })),
      followingList: followingList.map((member) => toPublicNetworkUser({ ...member, profileImage: memberPhotoUrl(member) })),
      challenges: isOwner ? (user.challenges || []).map(challenge => {
        const safeChallenge = challenge.toObject ? challenge.toObject() : { ...challenge };
        delete safeChallenge.fromEmail;
        return safeChallenge;
      }) : [],
      availability: Array.isArray(user.availability) ? user.availability : [],
      clubRoles: user.clubRoles || [],
      isFollowing,
      followsViewer
    });
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching user profile' });
  }
});

// GET: Fetch network (followers and following) with full user objects
app.get('/api/users/:email/network', async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser || String(req.params.email).toLowerCase() !== 'me') {
      return res.status(403).json({ error: 'You can only access your own network.' });
    }
    const cleanEmail = requestUser.email.trim().toLowerCase();
    const user = await User.findOne({ email: new RegExp(`^${cleanEmail}$`, 'i') });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const followerEmails = (user.followers || []).map(e => e.toLowerCase());
    const followingEmails = (user.following || []).map(e => e.toLowerCase());

    const followers = followerEmails.length > 0
      ? await User.find(
          { email: { $in: followerEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
          { name: 1, email: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, followers: 1, following: 1 }
        )
      : [];

    const following = followingEmails.length > 0
      ? await User.find(
          { email: { $in: followingEmails.map(e => new RegExp(`^${e}$`, 'i')) } },
          { name: 1, email: 1, profileImage: 1, role: 1, chessTitle: 1, fideRating: 1, chessComRating: 1, major: 1, verified: 1, followers: 1, following: 1 }
        )
      : [];

    res.json({ followers: followers.map(toPublicNetworkUser), following: following.map(toPublicNetworkUser) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch network' });
  }
});

// POST: Follow or Unfollow a player
app.post('/api/users/follow', express.json(), async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) return res.status(401).json({ error: 'Sign in to follow a member.' });
    const targetUserId = String(req.body.targetUserId || '');
    if (!mongoose.isValidObjectId(targetUserId)) return res.status(400).json({ error: 'A valid target user is required.' });
    const followerUser = await User.findById(requestUser._id);
    const targetUser = await User.findById(targetUserId);
    const cleanFollower = String(requestUser.email).trim().toLowerCase();
    const cleanTarget = String(targetUser?.email || '').trim().toLowerCase();
    if (!cleanTarget) return res.status(404).json({ error: 'Target member not found.' });
    if (String(targetUser._id) === String(followerUser._id)) return res.status(400).json({ error: 'Cannot follow yourself' });

    if (!targetUser || !followerUser) {
      return res.status(404).json({ error: 'One or both users not found in club directory' });
    }

    const isFollowing = (targetUser.followers || []).some(f => (f || '').trim().toLowerCase() === cleanFollower) ||
                        (followerUser.following || []).some(f => (f || '').trim().toLowerCase() === cleanTarget);

    if (isFollowing) {
      // Unfollow: sanitize both arrays cleanly
      const newTargetFollowers = (targetUser.followers || []).filter(f => (f || '').trim().toLowerCase() !== cleanFollower);
      const newFollowerFollowing = (followerUser.following || []).filter(f => (f || '').trim().toLowerCase() !== cleanTarget);
      await User.updateOne({ _id: targetUser._id }, { $set: { followers: newTargetFollowers } });
      await User.updateOne({ _id: followerUser._id }, { $set: { following: newFollowerFollowing } });

      return res.json({
        success: true,
        isFollowing: false,
        followersCount: newTargetFollowers.length,
        message: `Unfollowed ${targetUser.name || cleanTarget}`
      });
    } else {
      // Follow: ensure unique lowercased emails in both arrays
      const newTargetFollowers = Array.from(new Set([...(targetUser.followers || []).map(f => (f || '').trim().toLowerCase()).filter(Boolean), cleanFollower]));
      const newFollowerFollowing = Array.from(new Set([...(followerUser.following || []).map(f => (f || '').trim().toLowerCase()).filter(Boolean), cleanTarget]));
      await User.updateOne({ _id: targetUser._id }, { $set: { followers: newTargetFollowers } });
      const updatedFollower = await User.findOneAndUpdate({ _id: followerUser._id }, { $set: { following: newFollowerFollowing }, $inc: { xpPoints: 2 } }, { new: true });

      // Notify the target that someone followed them
      await createNotification({
        recipientEmail: cleanTarget,
        type: 'follow',
        actorName: followerUser.name || cleanFollower,
        actorEmail: cleanFollower,
        actorAvatar: followerUser.profileImage || '',
        message: `${followerUser.name || cleanFollower} started following you`,
        link: `/profile?email=${encodeURIComponent(cleanFollower)}`
      });

      return res.json({
        success: true,
        isFollowing: true,
        followersCount: newTargetFollowers.length,
        xpPoints: updatedFollower?.xpPoints || followerUser.xpPoints || 2,
        level: Math.floor(Math.sqrt((updatedFollower?.xpPoints || 2) / 100)) + 1,
        message: `Now following ${targetUser.name || cleanTarget}`
      });
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to update follow status' });
  }
});

// POST: Cheer for a player (increment their cheer count + optional notification)
app.post('/api/users/cheer', express.json(), async (req, res) => {
  try {
    const { targetEmail, targetName, cheererName, targetUserId } = req.body;
    if (!targetUserId && !targetEmail && !targetName) return res.status(400).json({ error: 'A target member is required.' });

    let query = null;
    if (targetUserId && mongoose.isValidObjectId(String(targetUserId))) {
      query = { _id: targetUserId };
    } else if (targetEmail) {
      const cleanTarget = targetEmail.trim().toLowerCase();
      query = { email: new RegExp(`^${cleanTarget.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') };
    } else if (targetName) {
      const cleanName = targetName.trim();
      query = { name: new RegExp(`^${cleanName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') };
    }

    let updatedUser = await User.findOneAndUpdate(
      query,
      { $inc: { cheers: 1 } },
      { returnDocument: 'after' }
    );

    // If query by email failed but targetName was also provided, try targetName
    if (!updatedUser && targetEmail && targetName) {
      const cleanName = targetName.trim();
      updatedUser = await User.findOneAndUpdate(
        { name: new RegExp(`^${cleanName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') },
        { $inc: { cheers: 1 } },
        { returnDocument: 'after' }
      );
    }

    if (!updatedUser) return res.status(404).json({ error: 'User not found' });

    const requestUser = await getVerifiedRequestUser(req);
    const cheererEmail = requestUser?.email || '';
    const cleanTargetEmail = updatedUser.email ? updatedUser.email.toLowerCase() : '';
    let cheererXp = null;
    if (cheererEmail && cleanTargetEmail && cheererEmail.toLowerCase().trim() !== cleanTargetEmail) {
      cheererXp = await User.findOneAndUpdate(
        { email: new RegExp(`^${cheererEmail.trim().toLowerCase().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') },
        { $inc: { xpPoints: 1 } },
        { new: true }
      );
    }

    // Optional: notify the person being cheered
    if (cheererEmail && cleanTargetEmail && cheererEmail.toLowerCase() !== cleanTargetEmail) {
      await createNotification({
        recipientEmail: cleanTargetEmail,
        type: 'system',
        actorName: cheererName || cheererEmail,
        actorEmail: cheererEmail.toLowerCase(),
        actorAvatar: '',
        message: `${cheererName || cheererEmail} cheered for you! 👏`,
        link: `/profile?email=${encodeURIComponent(cheererEmail.toLowerCase())}`
      });
    }

    res.json({ success: true, cheers: updatedUser.cheers || 0, xpPoints: cheererXp?.xpPoints });
  } catch (err) {
    res.status(500).json({ error: 'Failed to cheer' });
  }
});

// POST: Send a friendly campus challenge
app.post('/api/challenges', express.json(), async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) return res.status(401).json({ error: 'Sign in to send a challenge.' });
    const targetUserId = String(req.body.targetUserId || '');
    if (!mongoose.isValidObjectId(targetUserId)) return res.status(400).json({ error: 'A valid target member is required.' });
    const targetUser = await User.findById(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'Target tactician not found' });
    }
    if (String(targetUser._id) === String(requestUser._id)) return res.status(400).json({ error: 'You cannot challenge yourself.' });
    const fromEmail = requestUser.email;
    const sender = await User.findById(requestUser._id).select('name');
    const fromName = String(req.body.fromName || sender?.name || 'Club member').trim().slice(0, 80);
    const timeControl = String(req.body.timeControl || '3+2 Blitz').trim().slice(0, 40);
    const location = String(req.body.location || 'Academic Building Lounge').trim().slice(0, 120);
    const message = String(req.body.message || '').trim().slice(0, 500);
    const cleanTarget = String(targetUser.email).trim().toLowerCase();

    const senderDisplayName = fromName || fromEmail.split('@')[0];
    const matchTimeControl = timeControl || '3+2 Blitz';
    const matchLocation = location || 'Academic Building Lounge';

    const newChallenge = {
      fromEmail: fromEmail.trim().toLowerCase(),
      fromName: senderDisplayName,
      timeControl: matchTimeControl,
      location: matchLocation,
      message,
      status: 'Pending',
      createdAt: new Date()
    };

    await User.updateOne(
      { _id: targetUser._id },
      { $push: { challenges: newChallenge } }
    );

    // 🔔 1. In-App Notification for Challenged Student
    await createNotification({
      recipientEmail: cleanTarget,
      type: 'system',
      actorName: senderDisplayName,
      actorEmail: fromEmail.trim().toLowerCase(),
      actorAvatar: '',
      message: `⚔️ Duel Challenge: ${senderDisplayName} challenged you to a ${matchTimeControl} match at ${matchLocation}!`,
      link: '/profile'
    });

    // 📧 2. Instant Branded Email Invite with Accept / Respond details
    const emailHtml = generateClubEmailHtml({
      title: `⚔️ 1-on-1 Chess Duel Challenge!`,
      recipientName: targetUser.name || cleanTarget.split('@')[0],
      message: `${senderDisplayName} has challenged you to an official 1-on-1 chess duel on campus!\n\n• Time Control: ${matchTimeControl}\n• Location: ${matchLocation}${message ? `\n• Note from ${senderDisplayName}: "${message}"` : ''}\n\nReady to battle on the 64 squares? Open your profile dashboard to accept or decline the challenge.`,
      actionLabel: 'Accept / Decline Challenge →',
      actionUrl: '/profile',
      senderName: senderDisplayName
    });

    const appBaseUrl = getAppBaseUrl();
    sendEmail({
      to: cleanTarget,
      subject: `[ZC Chess Club] ⚔️ Match Challenge from ${senderDisplayName}! (${matchTimeControl})`,
      html: emailHtml,
      text: `${senderDisplayName} challenged you to a ${matchTimeControl} chess match at ${matchLocation}! Visit ${appBaseUrl}/profile to respond.`
    }).catch(e => console.warn('Challenge invite email error:', e.message));

    res.json({
      success: true,
      message: `Friendly challenge delivered to ${targetUser.name || cleanTarget}!`,
      challenge: newChallenge
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send challenge' });
  }
});

// PUT: Respond to a campus challenge (Accept / Decline)
app.put('/api/challenges/respond', express.json(), async (req, res) => {
  try {
    const { challengeId, status } = req.body;
    if (!challengeId || !['Accepted', 'Declined'].includes(status)) {
      return res.status(400).json({ error: 'A valid challengeId and Accepted or Declined status are required.' });
    }
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) return res.status(401).json({ error: 'Sign in to respond to a challenge.' });
    const userDoc = await User.findById(requestUser._id);
    if (!userDoc) return res.status(404).json({ error: 'User not found' });
    const cleanEmail = userDoc.email.trim().toLowerCase();

    const challenge = (userDoc.challenges || []).find(c => c._id && c._id.toString() === challengeId.toString());

    if (!challenge) return res.status(404).json({ error: 'Challenge not found.' });
    await User.updateOne(
      { _id: userDoc._id, "challenges._id": challengeId },
      { $set: { "challenges.$.status": status } }
    );

    // 🔔 Notify challenger about the response
    if (challenge && challenge.fromEmail) {
      const challengerEmail = challenge.fromEmail.toLowerCase().trim();
      const responderName = userDoc.name || cleanEmail.split('@')[0];
      const isAccepted = status.toLowerCase() === 'accepted';
      const statusIcon = isAccepted ? '✅' : '❌';
      const msg = `⚔️ Challenge ${status}: ${responderName} has ${status.toLowerCase()} your ${challenge.timeControl} duel invite!`;

      await createNotification({
        recipientEmail: challengerEmail,
        type: 'system',
        actorName: responderName,
        actorEmail: cleanEmail,
        actorAvatar: userDoc.profileImage || '',
        message: msg,
        link: '/profile'
      });

      const emailHtml = generateClubEmailHtml({
        title: `${statusIcon} Challenge ${status}: ${responderName}`,
        recipientName: challenge.fromName || challengerEmail.split('@')[0],
        message: `${responderName} has ${status.toLowerCase()} your challenge for a ${challenge.timeControl} match at ${challenge.location}.\n\n${isAccepted ? '🎉 Get ready for battle! Coordinate with your opponent and set up the clock.' : 'The player declined this challenge. You can challenge other tacticians in the Community Hub.'}`,
        actionLabel: 'Open Profile & Challenges →',
        actionUrl: '/profile',
        senderName: 'ZC Chess Club Match Arbiter'
      });

      sendEmail({
        to: challengerEmail,
        subject: `[ZC Chess Club] ${statusIcon} Challenge ${status} by ${responderName}`,
        html: emailHtml,
        text: msg
      }).catch(e => console.warn('Challenge response email failed:', e.message));
    }

    res.json({ success: true, message: `Challenge ${status.toLowerCase()}ed successfully.` });
  } catch (err) {
    res.status(500).json({ error: 'Failed to respond to challenge' });
  }
});

// GET: Community Stats (Real Active Online Tacticians & Emails)
app.get('/api/community/stats', async (req, res) => {
  try {
    // Two collection counts per call, and the header asks on a timer for every visitor.
    const cachedStats = getCached('community_stats_v1');
    if (cachedStats) {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      return res.json(cachedStats);
    }
    const total = await User.countDocuments({});
    const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000);
    const realOnlineCount = await User.countDocuments({ lastSeen: { $gte: twoMinsAgo } });
    const stats = {
      success: true,
      totalTacticians: total || 1,
      activeNow: realOnlineCount
    };
    setCached('community_stats_v1', stats, 60_000);
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// GET: Club Top Players across 6 platform/time-control leaderboards (cached, DB-only, public fields only)
app.get('/api/community/top-players', async (req, res) => {
  try {
    const cacheKey = 'community_top_players_v1';
    const cached = getCached(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const users = await User.find({
      email: { $ne: 'chesszc@zewailcity.edu.eg' },
      $or: [
        { chessComProfileLinked: true },
        { lichessUserId: { $exists: true, $nin: [null, ''] } }
      ]
    })
      .select(
        'name profileImage email chessComProfileLinked chessComUsername chessComRapidRating chessComBlitzRating chessComBulletRating chessComLastSyncedAt lichessUserId lichessProfileLinked lichessProfileLinkedAt lichessRapidRating lichessBlitzRating lichessBulletRating lichessLastSyncedAt ratingHistory'
      )
      .lean();

    const payload = {
      success: true,
      boards: buildClubTopPlayers(users, { limit: 3 }),
      cachedAt: new Date().toISOString()
    };
    setCached(cacheKey, payload, 60 * 1000);
    return res.json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load club top players' });
  }
});

// Community posts: newest and most liked posts are ranked first.
app.get('/api/community/posts', async (req, res) => {
  try {
    const viewer = await getVerifiedRequestUser(req);
    const viewerEmail = String(viewer?.email || '').trim().toLowerCase();
    const posts = await CommunityPost.find({}).sort({ createdAt: -1 }).limit(100).lean();
    posts.sort((a, b) => (b.likes?.length || 0) - (a.likes?.length || 0) || new Date(b.createdAt) - new Date(a.createdAt));
    res.json(posts.slice(0, 20).map(post => ({
      _id: post._id,
      authorName: stripStudentIdFromName(post.authorName),
      authorAvatar: post.authorAvatar,
      content: post.content,
      likes: post.likes?.length || 0,
      createdAt: post.createdAt,
      likedByViewer: !!viewerEmail && (post.likes || []).some(email => email.toLowerCase() === viewerEmail)
    })));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch community posts' });
  }
});

app.post('/api/community/posts', async (req, res) => {
  try {
    const signedInUser = await getVerifiedRequestUser(req);
    const authorEmail = String(signedInUser?.email || '').trim().toLowerCase();
    const content = (req.body.content || '').trim();
    if (!authorEmail) return res.status(401).json({ error: 'Sign in before posting.' });
    if (!content) return res.status(400).json({ error: 'Write a post first.' });
    if (content.length > 500) return res.status(400).json({ error: 'Posts must be 500 characters or fewer.' });
    const author = await User.findOne({ email: new RegExp(`^${authorEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') });
    if (!author) return res.status(404).json({ error: 'Club member not found.' });
    const post = await CommunityPost.create({ authorEmail, authorName: author.name || authorEmail, authorAvatar: author.profileImage || '', content });
    const updatedAuthor = await User.findByIdAndUpdate(author._id, { $inc: { xpPoints: 5 } }, { new: true });
    res.status(201).json({
      _id: post._id,
      authorName: stripStudentIdFromName(post.authorName),
      authorAvatar: post.authorAvatar,
      content: post.content,
      likes: 0,
      createdAt: post.createdAt,
      likedByViewer: false,
      xpPoints: updatedAuthor?.xpPoints || 5
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to publish post' });
  }
});

app.post('/api/community/posts/:id/like', async (req, res) => {
  try {
    const signedInUser = await getVerifiedRequestUser(req);
    const email = String(signedInUser?.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Sign in to react to a post.' });
    const post = await CommunityPost.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    const actor = await User.findOne({ email: new RegExp(`^${email.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') });
    if (!actor) return res.status(404).json({ error: 'Club member not found.' });
    const alreadyLiked = (post.likes || []).some(like => like.toLowerCase() === email);
    if (alreadyLiked) {
      post.likes = post.likes.filter(like => like.toLowerCase() !== email);
      await post.save();
      return res.json({ liked: false, likes: post.likes.length, xpPoints: actor.xpPoints || 0 });
    }
    post.likes.addToSet(email);
    await post.save();
    const updatedActor = await User.findByIdAndUpdate(actor._id, { $inc: { xpPoints: 1 } }, { new: true });
    res.json({ liked: true, likes: post.likes.length, xpPoints: updatedActor?.xpPoints || 1 });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update reaction' });
  }
});

// GET: Dynamic Club Activity & Winner Feed
app.get('/api/activity', async (req, res) => {
  try {
    const activities = [];

    // 1. Check for tournaments and recent winners / status
    const tournaments = await Tournament.find({}).sort({ updatedAt: -1, createdAt: -1 }).limit(5);
    tournaments.forEach(t => {
      if (t.status === 'Completed' && (t.winner || (t.playersList && t.playersList[0]))) {
        const winnerName = t.winner || t.playersList[0].name;
        activities.push({
          id: `tour-win-${t._id}`,
          type: 'tournament_win',
          title: `🏆 ${winnerName} won ${t.title}!`,
          description: `Crowned Champion of the campus ${t.type} tournament.`,
          badge: 'Champion',
          timestamp: t.endDate || t.createdAt || new Date(),
          icon: 'trophy'
        });
      } else if (t.status === 'Ongoing') {
        activities.push({
          id: `tour-ongoing-${t._id}`,
          type: 'tournament_live',
          title: `⚡ ${t.title} is LIVE!`,
          description: `Round battles currently in progress at ${t.location || 'ZC Campus'}.`,
          badge: 'Live Tournament',
          timestamp: t.startDate || t.createdAt || new Date(),
          icon: 'swords'
        });
      }
    });

    // 2. Fetch challenges from registered users
    const usersWithChallenges = await User.find(
      { "challenges.0": { $exists: true } },
      { name: 1, email: 1, challenges: 1 }
    ).limit(10);

    usersWithChallenges.forEach(u => {
      (u.challenges || []).slice(-3).forEach((c, idx) => {
        activities.push({
          id: `chal-${u._id}-${c._id || idx}`,
          type: 'challenge',
          title: `⚔️ ${c.fromName || 'A member'} challenged ${u.name || 'a member'}`,
          description: `${c.timeControl} at ${c.location} • Status: ${c.status}`,
          badge: c.status === 'Accepted' ? 'Accepted' : 'Duel Invite',
          timestamp: c.createdAt || new Date(),
          icon: 'swords'
        });
      });
    });

    // 3. New registered club members
    const recentUsers = await User.find({}, { name: 1, email: 1, chessTitle: 1, role: 1, createdAt: 1 })
      .sort({ _id: -1 })
      .limit(6);

    recentUsers.forEach(u => {
      activities.push({
        id: `user-${u._id}`,
        type: 'member_joined',
        title: `♟️ ${u.name || u.email.split('@')[0]} joined the Club`,
        description: u.chessTitle ? `Titled ${u.chessTitle}` : (u.role === 'admin' ? 'Officer & Administrator' : 'Active Member'),
        badge: 'New Member',
        timestamp: u.createdAt || new Date(),
        icon: 'user'
      });
    });

    // Sort by timestamp descending
    activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    res.json(activities.slice(0, 15));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch activity feed' });
  }
});


// PUT: Admin management for player accounts
app.put('/api/admin/manage-user', requireCapability('users.manage'), async (req, res) => {
  try {
    const { 
      adminEmail, 
      targetEmail, 
      name,
      idNumber,
      phone,
      major,
      batch,
      fideRating,
      fideId,
      favOpening,
      chessTitle, 
      bio, 
      playstyle,
      linkedHistoricalName,
      role, 
      clubRoles,
      verified,
      profileImage
    } = req.body;
    if (!targetEmail) return res.status(400).json({ error: 'targetEmail is required' });

    // The acting admin comes from the verified token, never from the request body.
    const admin = req.authUser;
    const actorEmail = req.authEmail || adminEmail;

    const updateFields = {};
    if (name !== undefined) updateFields.name = name;
    if (idNumber !== undefined) updateFields.idNumber = idNumber;
    if (phone !== undefined) updateFields.phone = phone;
    if (major !== undefined) updateFields.major = major;
    if (batch !== undefined) updateFields.batch = batch;
    if (fideRating !== undefined) updateFields.fideRating = Number(fideRating) || 0;
    if (fideId !== undefined) updateFields.fideId = fideId;
    if (favOpening !== undefined) updateFields.favOpening = favOpening;
    if (chessTitle !== undefined) updateFields.chessTitle = chessTitle;
    if (bio !== undefined) updateFields.bio = bio;
    if (playstyle !== undefined) updateFields.playstyle = playstyle;
    if (linkedHistoricalName !== undefined) updateFields.linkedHistoricalName = linkedHistoricalName;
    if (role !== undefined) updateFields.role = role;
    if (clubRoles !== undefined) updateFields.clubRoles = Array.isArray(clubRoles) ? clubRoles : [];
    if (verified !== undefined) updateFields.verified = !!verified;
    if (profileImage !== undefined) updateFields.profileImage = profileImage;

    if ((role !== undefined || clubRoles !== undefined) && !hasCapability(req.authCapabilities || [], 'roles.manage')) {
      return res.status(403).json({
        error: 'Only the executive can assign club roles.',
        code: 'CAPABILITY_REQUIRED',
        capability: 'roles.manage'
      });
    }

    const existingUser = await User.findOne({ email: new RegExp(`^${targetEmail.trim()}$`, 'i') });
    appendRatingSnapshotIfChanged(existingUser, updateFields, 'admin_update');

    const roleLabels = {
      president: '👑 President / Club Leader',
      vice_president: '⭐ Vice President / Deputy Club Leader',
      admin: '👑 High Board Executive / Administrator',
      oc: '⚡ Head of Tournament Organizing Committee (OC)',
      vice_head_oc: '⚡ Vice Head of Tournament Organizing Committee (OC)',
      member_oc: '✨ Member of Tournament Organizing Committee (OC)',
      hr: '👥 Head of Human Resources (HR)',
      vice_head_hr: '👥 Vice Head of Human Resources (HR)',
      member_hr: '✨ Member of Human Resources (HR)',
      pr: '📢 Head of Public Relations (PR)',
      vice_head_pr: '📢 Vice Head of Public Relations (PR)',
      member_pr: '✨ Member of Public Relations (PR)',
      media: '🎨 Head of Multimedia & Design',
      vice_head_media: '🎨 Vice Head of Multimedia & Design',
      member_media: '✨ Member of Multimedia & Design',
      trainer: '🎓 Head of Training & Masterclasses',
      vice_head_trainer: '🎓 Vice Head of Training & Masterclasses',
      member_trainer: '🎓 Trainer Member',
      trainee: '♟️ Dedicated Club Trainee',
      member: '♟️ Official Club Member'
    };

    // Two-way synchronization between role and clubRoles
    if (role !== undefined && clubRoles === undefined) {
      updateFields.role = role;
      const deptMap = {
        president: [{ department: 'Executive High Board', position: 'President', assignedAt: new Date().toISOString() }],
        vice_president: [{ department: 'Executive High Board', position: 'Vice President', assignedAt: new Date().toISOString() }],
        admin: [{ department: 'Executive High Board', position: 'President', assignedAt: new Date().toISOString() }],
        oc: [{ department: 'Tournament Organizing Committee', position: 'Head', assignedAt: new Date().toISOString() }],
        vice_head_oc: [{ department: 'Tournament Organizing Committee', position: 'Vice Head', assignedAt: new Date().toISOString() }],
        member_oc: [{ department: 'Tournament Organizing Committee', position: 'Member', assignedAt: new Date().toISOString() }],
        hr: [{ department: 'Human Resources', position: 'Head', assignedAt: new Date().toISOString() }],
        vice_head_hr: [{ department: 'Human Resources', position: 'Vice Head', assignedAt: new Date().toISOString() }],
        member_hr: [{ department: 'Human Resources', position: 'Member', assignedAt: new Date().toISOString() }],
        pr: [{ department: 'Public Relations', position: 'Head', assignedAt: new Date().toISOString() }],
        vice_head_pr: [{ department: 'Public Relations', position: 'Vice Head', assignedAt: new Date().toISOString() }],
        member_pr: [{ department: 'Public Relations', position: 'Member', assignedAt: new Date().toISOString() }],
        media: [{ department: 'Multimedia & Design', position: 'Head', assignedAt: new Date().toISOString() }],
        vice_head_media: [{ department: 'Multimedia & Design', position: 'Vice Head', assignedAt: new Date().toISOString() }],
        member_media: [{ department: 'Multimedia & Design', position: 'Member', assignedAt: new Date().toISOString() }],
        trainer: [{ department: 'Training & Masterclasses', position: 'Head', assignedAt: new Date().toISOString() }],
        vice_head_trainer: [{ department: 'Training & Masterclasses', position: 'Vice Head', assignedAt: new Date().toISOString() }],
        member_trainer: [{ department: 'Training & Masterclasses', position: 'Member', assignedAt: new Date().toISOString() }],
        trainee: [{ department: 'Trainee Development Pathway', position: 'Trainee', assignedAt: new Date().toISOString() }],
        member: []
      };
      if (deptMap[role] !== undefined) {
        updateFields.clubRoles = deptMap[role];
      }
    } else if (clubRoles !== undefined && Array.isArray(clubRoles)) {
      updateFields.clubRoles = clubRoles;
      
      // Auto-derive synchronized authority role from assigned positions
      let derivedRole = 'member';
      if (clubRoles.some(r => r.department === 'Executive High Board' && r.position === 'President')) derivedRole = 'president';
      else if (clubRoles.some(r => r.department === 'Executive High Board' && r.position === 'Vice President')) derivedRole = 'vice_president';
      else if (clubRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Head')) derivedRole = 'oc';
      else if (clubRoles.some(r => r.department === 'Human Resources' && r.position === 'Head')) derivedRole = 'hr';
      else if (clubRoles.some(r => r.department === 'Public Relations' && r.position === 'Head')) derivedRole = 'pr';
      else if (clubRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Head')) derivedRole = 'media';
      else if (clubRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Head')) derivedRole = 'trainer';
      else if (clubRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Vice Head')) derivedRole = 'vice_head_oc';
      else if (clubRoles.some(r => r.department === 'Human Resources' && r.position === 'Vice Head')) derivedRole = 'vice_head_hr';
      else if (clubRoles.some(r => r.department === 'Public Relations' && r.position === 'Vice Head')) derivedRole = 'vice_head_pr';
      else if (clubRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Vice Head')) derivedRole = 'vice_head_media';
      else if (clubRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Vice Head')) derivedRole = 'vice_head_trainer';
      else if (clubRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Member')) derivedRole = 'member_oc';
      else if (clubRoles.some(r => r.department === 'Human Resources' && r.position === 'Member')) derivedRole = 'member_hr';
      else if (clubRoles.some(r => r.department === 'Public Relations' && r.position === 'Member')) derivedRole = 'member_pr';
      else if (clubRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Member')) derivedRole = 'member_media';
      else if (clubRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Member')) derivedRole = 'member_trainer';
      else if (clubRoles.some(r => r.department === 'Executive High Board')) derivedRole = 'president';
      else if (clubRoles.some(r => r.department === 'Trainee Development Pathway')) derivedRole = 'trainee';
      else if (role && role !== 'member') derivedRole = role;

      updateFields.role = derivedRole;
    }

    const profileFieldLabels = {
      name: 'Name',
      idNumber: 'Student ID',
      phone: 'Phone',
      major: 'Major',
      batch: 'Batch',
      fideRating: 'FIDE Rating',
      fideId: 'FIDE ID',
      favOpening: 'Favorite Opening',
      chessTitle: 'Chess Title',
      bio: 'Bio',
      playstyle: 'Playstyle',
      linkedHistoricalName: 'Linked Historical Name',
      verified: 'Verification Status',
      profileImage: 'Profile Photo'
    };
    const changedProfileFields = Object.entries(profileFieldLabels)
      .filter(([key]) => updateFields[key] !== undefined && (!existingUser || String(existingUser[key] ?? '') !== String(updateFields[key] ?? '')))
      .map(([, label]) => label);

    const isRoleChanged = role !== undefined && (!existingUser || existingUser.role !== (updateFields.role || role));
    const isClubRolesChanged = (clubRoles !== undefined || updateFields.clubRoles !== undefined) && (
      !existingUser || JSON.stringify(existingUser.clubRoles || []) !== JSON.stringify(updateFields.clubRoles || clubRoles || [])
    );

    const defaultPassword = await bcrypt.hash(`guest-${Date.now()}`, 10);
    const updatedUser = await User.findOneAndUpdate(
      { email: new RegExp(`^${targetEmail.trim()}$`, 'i') },
      { 
        $set: updateFields,
        $setOnInsert: {
          email: targetEmail.trim().toLowerCase(),
          password: defaultPassword
        }
      },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
    );

    let renameWarning = '';
    if (name !== undefined && existingUser?.name && name !== existingUser.name) {
      try {
        await applyNameChangeEverywhere(existingUser.name, name, updatedUser.email);
      } catch (renameError) {
        // The profile itself is already saved; say so rather than reporting a generic failure.
        console.error('manage-user: name could not be propagated:', renameError.message);
        renameWarning = ' The profile was saved, but the new name could not be applied to tournament records; please retry.';
      }
    }

    // Dispatch instant In-App Notification and Queued Email whenever roles or profile fields are updated
    if (isRoleChanged || isClubRolesChanged || changedProfileFields.length > 0) {
      const prevRoles = Array.isArray(existingUser?.clubRoles) ? existingUser.clubRoles : [];
      const nextRoles = Array.isArray(updatedUser.clubRoles) ? updatedUser.clubRoles : [];
      const sameRoleEntry = (a, b) => a.department === b.department && a.position === b.position;
      const removedRoles = prevRoles.filter(pr => !nextRoles.some(nr => sameRoleEntry(pr, nr)));
      const addedRoles = nextRoles.filter(nr => !prevRoles.some(pr => sameRoleEntry(pr, nr)));

      const appointedRoleTitle = roleLabels[updatedUser.role] || `🎖️ ${String(updatedUser.role).toUpperCase()} Role`;
      const departmentList = nextRoles.length > 0
        ? nextRoles.map(r => `• ${r.department} — ${r.position}`).join('\n')
        : '• None (General ZC Student)';
      const removedList = removedRoles.length > 0
        ? removedRoles.map(r => `• ${r.department} — ${r.position}`).join('\n')
        : '';

      const onlyRemoved = (isRoleChanged || isClubRolesChanged) && removedRoles.length > 0 && addedRoles.length === 0;
      const onlyProfileEdited = !isRoleChanged && !isClubRolesChanged && changedProfileFields.length > 0;
      const emailTitle = onlyProfileEdited
        ? 'Profile Updated by Club Administration'
        : onlyRemoved ? 'Club Role Removed' : '✨ Official Club Role Updated';
      const emailSubject = onlyProfileEdited
        ? '[ZC Chess Club] Your Profile Was Updated'
        : onlyRemoved
          ? '[ZC Chess Club] Club Role Removed'
          : '[ZC Chess Club] ✨ Official Club Role Assigned';
      const notifMessage = onlyProfileEdited
        ? `Profile Update: Your profile (${changedProfileFields.join(', ')}) was updated by ${admin.name || 'Club Leadership'}.`
        : onlyRemoved
          ? `Club Role Update: ${removedRoles.map(r => `${r.position} (${r.department})`).join(', ')} removed by ${admin.name || 'Club Leadership'}.`
          : `✨ Club Role Update: You have been assigned ${appointedRoleTitle} by ${admin.name || 'Club Leadership'}.`;

      let appointmentDetails = `Dear ${updatedUser.name || 'Tactician'},\n\nYour club account has been updated by the Zewail City Chess Club Leadership.\n\n`;
      if (changedProfileFields.length > 0) {
        appointmentDetails += `• Updated Profile Fields: ${changedProfileFields.join(', ')}\n\n`;
      }
      if (removedList) {
        appointmentDetails += `• Removed Role(s):\n${removedList}\n\n`;
      }
      if (isRoleChanged || isClubRolesChanged) {
        appointmentDetails += `• Current Club Role: ${appointedRoleTitle}\n• Current Department Assignments:\n${departmentList}\n`;
      }
      appointmentDetails += `• Updated By: ${admin.name || actorEmail} (Executive High Board)`;

      // 1. Direct In-App Notification
      await createNotification({
        recipientEmail: updatedUser.email,
        type: 'general',
        actorName: admin.name || 'Executive High Board',
        actorEmail: actorEmail,
        message: notifMessage,
        link: updatedUser.role === 'admin' ? '/admin' : '/profile'
      });

      // 2. Queued Branded HTML Email + immediate queue pass
      const emailHtml = generateClubEmailHtml({
        title: emailTitle,
        recipientName: updatedUser.name || 'Member',
        message: appointmentDetails,
        actionLabel: updatedUser.role === 'admin' ? 'Open Executive Dashboard →' : 'View Your Member Profile →',
        actionUrl: updatedUser.role === 'admin' ? '/admin' : '/profile',
        senderName: 'ZC Chess Club Executive Board'
      });

      await deliverDirectOrQueueEmail({
        to: updatedUser.email,
        subject: emailSubject,
        html: emailHtml,
        text: appointmentDetails,
        emailType: 'club_role_update'
      });
    }

    clearCache('homepage_public_v1');

    res.json({
      success: true,
      message: `Player ${updatedUser?.name || targetEmail} updated successfully by Admin.${renameWarning}`,
      user: updatedUser
    });
  } catch (err) {
    console.error('manage-user failed:', err.message);
    res.status(500).json({ error: 'Failed to manage user' });
  }
});

// Helper function to update profile fields
const updateProfileHandler = async (req, res) => {
  try {
    const {
      email,
      name,
      phone,
      idNumber,
      major,
      batch,
      fideRating,
      fideId,
      chessTitle,
      favOpening,
      bio,
      playstyle,
      linkedHistoricalName,
      availability,
      password
    } = req.body;

    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) return res.status(401).json({ error: 'Sign in to update your profile.' });
    if (email && String(email).trim().toLowerCase() !== requestUser.email.trim().toLowerCase()) {
      return res.status(403).json({ error: 'You can only update your own profile.' });
    }
    const cleanEmail = requestUser.email.trim();
    const updateFields = {};
    if (name !== undefined) updateFields.name = name;
    if (phone !== undefined) updateFields.phone = phone;
    if (idNumber !== undefined) updateFields.idNumber = idNumber;
    if (major !== undefined) updateFields.major = major;
    if (batch !== undefined) updateFields.batch = batch;
    if (fideRating !== undefined) updateFields.fideRating = Number(fideRating) || 0;
    if (fideId !== undefined) updateFields.fideId = fideId;
    if (chessTitle !== undefined) updateFields.chessTitle = chessTitle;
    if (favOpening !== undefined) updateFields.favOpening = favOpening;
    if (bio !== undefined) updateFields.bio = bio;
    if (playstyle !== undefined) updateFields.playstyle = playstyle;
    if (linkedHistoricalName !== undefined) updateFields.linkedHistoricalName = linkedHistoricalName;
    if (Array.isArray(availability)) updateFields.availability = availability;

    if (password && password.trim().length > 0) {
      updateFields.password = await bcrypt.hash(password.trim(), 10);
    }

    const emailRegex = new RegExp(`^${cleanEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const existingUser = await User.findOne({ email: emailRegex });
    if (!existingUser) {
      return res.status(404).json({ error: 'User account not found. Please register first.' });
    }
    appendRatingSnapshotIfChanged(existingUser, updateFields, 'profile_update');

    const user = await User.findOneAndUpdate(
      { email: emailRegex },
      { $set: updateFields },
      { returnDocument: 'after' }
    );

    if (!user) {
      return res.status(404).json({ error: 'User account not found. Please register first.' });
    }

    let renameWarning = '';
    if (name !== undefined && existingUser?.name && name !== existingUser.name) {
      try {
        await applyNameChangeEverywhere(existingUser.name, name, user.email);
      } catch (renameError) {
        console.error('profile update: name could not be propagated:', renameError.message);
        renameWarning = ' Your name was saved, but tournament records still show the old one; please retry.';
      }
    }

    res.json({
      message: `Profile updated successfully${renameWarning}`,
      user: {
        name: user.name || "",
        email: user.email,
        idNumber: user.idNumber || "",
        phone: user.phone || "",
        major: user.major || "",
        batch: user.batch || "",
        role: user.role || "member",
        profileImage: user.profileImage || "",
        fideRating: user.fideRating || 0,
        fideId: user.fideId || "",
        chessComRating: getLinkedChessComRating(user),
        chessComUsername: user.chessComProfileLinked ? user.chessComUsername || "" : "",
        lichessRating: getLinkedLichessRating(user),
        lichessUsername: user.lichessUserId ? user.lichessUsername || "" : "",
        chessTitle: user.chessTitle || "",
        favOpening: user.favOpening || "",
        bio: user.bio || "",
        playstyle: user.playstyle || "",
        linkedHistoricalName: user.linkedHistoricalName || "",
        availability: user.availability || []
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update profile' });
  }
};

// PUT & POST profile updates
app.put('/api/profile', express.json(), updateProfileHandler);
app.post('/api/profile', express.json(), updateProfileHandler);
app.post('/api/profile/update', express.json(), updateProfileHandler);

// GET: Fetch player availability
app.get('/api/users/:email/availability', async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser || String(req.params.email).toLowerCase() !== 'me') {
      return res.status(403).json({ error: 'You can only view your own availability.' });
    }
    const cleanEmail = requestUser.email.trim();
    const emailRegex = new RegExp(`^${cleanEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const user = await User.findOne({ email: emailRegex }).select('name email availability');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ name: user.name, availability: user.availability || [] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch availability' });
  }
});

// POST & PUT: Update player availability
const updateAvailabilityHandler = async (req, res) => {
  try {
    const { email, availability } = req.body;
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) {
      return res.status(401).json({ error: 'Please sign in again to update your availability.' });
    }
    if (email && requestUser.email.trim().toLowerCase() !== String(email).trim().toLowerCase()) {
      return res.status(403).json({ error: 'You can only update your own availability.' });
    }
    if (!Array.isArray(availability)) return res.status(400).json({ error: 'Availability must be an array of time slots' });

    const user = await User.findByIdAndUpdate(
      requestUser._id,
      { $set: { availability } },
      { returnDocument: 'after' }
    );
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ message: 'Availability updated successfully', availability: user.availability || [] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update availability' });
  }
};

app.get('/api/users/me/availability', async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    const user = await User.findById(requestUser._id).select('availability').lean();
    return res.json({ availability: Array.isArray(user?.availability) ? user.availability : [] });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load availability' });
  }
});

app.post('/api/users/availability', express.json(), updateAvailabilityHandler);
app.put('/api/users/availability', express.json(), updateAvailabilityHandler);

// PUT & POST: Update user profile image (base64 or URL).
// Authorization: any signed-in user may update their own photo.
// The executive (and the ADMIN_EMAILS accounts) may also update another member's
// photo — the admin "Change Member Photo" button depends on this rule, so denying it
// there would silently break the UI.
const updateProfileImageHandler = async (req, res) => {
  try {
    const { email, profileImage } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) {
      if (!req.headers.authorization) {
        return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
      }
      return res.status(401).json({ error: 'The signed-in account could not be verified.' });
    }

    const requesterEmail = String(requestUser.email || '').trim().toLowerCase();
    const targetEmail = String(email || '').trim().toLowerCase();
    const isSelf = requesterEmail === targetEmail;
    const isPlatformAdmin = userHasCapability(requestUser, 'members.admin');

    if (!isSelf && !isPlatformAdmin) {
      return res.status(403).json({ error: 'You can only update your own profile image.' });
    }

    const emailRegex = new RegExp(`^${targetEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');

    const user = await User.findOneAndUpdate(
      { email: emailRegex },
      { $set: { profileImage, photoUpdatedAt: new Date() } },
      { returnDocument: 'after' }
    );

    if (!user) {
      return res.status(404).json({ error: 'User account not found' });
    }

    // Every cached list that carries this member's face has to let go of it, and the
    // photo URL's version changes with the picture so the image cache misses too.
    clearCache();

    res.json({
      message: 'Profile image updated successfully',
      profileImage: user.profileImage,
      photoUrl: memberPhotoUrl(user),
      photoVersion: memberPhotoVersion(user)
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update profile image' });
  }
};

app.put('/api/profile/image', express.json({limit: '15mb'}), updateProfileImageHandler);
app.post('/api/profile/image', express.json({limit: '15mb'}), updateProfileImageHandler);

// GET: List all emails of users who have actually registered on the website
app.get('/api/users/registered-emails', requireCapability('users.view'), async (req, res) => {
  try {
    const users = await User.find({}, { email: 1, _id: 0 });
    const registeredEmails = users.map(u => (u.email || '').toLowerCase().trim());
    res.json({ registeredEmails });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch registered emails' });
  }
});

// GET: fetch tournaments & puzzle challenges registered/completed by user email or name
app.get('/api/users/:email/tournaments', async (req, res) => {
  try {
    const requestedIdentifier = decodeURIComponent(req.params.email || '').trim();
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser || requestedIdentifier.toLowerCase() !== 'me') {
      return res.status(403).json({ error: 'You can only view your own tournament history.' });
    }
    const rawParam = requestUser.email.trim();

    const emailRegex = new RegExp(`^${rawParam.replace(/[-\[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const user = await User.findOne({
      $or: [
        { email: emailRegex },
        { name: emailRegex }
      ]
    });

    const userEmail = (user?.email || rawParam).toLowerCase().trim();
    const userName = (user?.name || rawParam).trim();
    const cleanUserEmailRegex = new RegExp(`^${userEmail.replace(/[-\[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const cleanUserNameRegex = userName ? new RegExp(`^${userName.replace(/[-\[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') : cleanUserEmailRegex;

    // 1. Find standard Tournaments
    const tournaments = await Tournament.find({
      $or: [
        { 'registrations.email': cleanUserEmailRegex },
        { 'registrations.name': cleanUserNameRegex },
        { 'playersList.name': cleanUserNameRegex },
        { 'playersList.name': cleanUserEmailRegex },
        { 'players.name': cleanUserNameRegex },
        { 'players.email': cleanUserEmailRegex },
        { winner: cleanUserNameRegex },
        { winner: cleanUserEmailRegex },
        { 'podium.name': cleanUserNameRegex }
      ]
    }).sort({ startDate: -1 });

    // 2. Find Puzzle Tournaments (Tactics Arenas)
    const puzzleTournaments = await PuzzleTournament.find({
      $or: [
        { 'participants.email': cleanUserEmailRegex },
        { 'participants.name': cleanUserNameRegex },
        { 'leaderboard.email': cleanUserEmailRegex },
        { 'leaderboard.name': cleanUserNameRegex },
        { 'solvers.email': cleanUserEmailRegex },
        { 'solvers.name': cleanUserNameRegex }
      ]
    }).sort({ createdAt: -1 });

    const results = [];

    // Format standard tournaments
    tournaments.forEach(t => {
      const isCompleted = t.status === 'Completed' || t.status === 'Finished';
      let userPlace = null;
      let userRankStr = '';
      let userScore = '';
      let isChamp = false;

      // Check winner
      const winName = (t.winner || '').toLowerCase().trim();
      if (winName && (winName === userName.toLowerCase() || winName === userEmail)) {
        userPlace = 1;
        userRankStr = '🥇 1st Place Champion';
        isChamp = true;
      }

      // Check podium
      if (Array.isArray(t.podium) && t.podium.length > 0) {
        const podEntry = t.podium.find(p => p.name && (p.name.toLowerCase() === userName.toLowerCase() || p.name.toLowerCase() === userEmail));
        if (podEntry) {
          userPlace = podEntry.place || userPlace;
          if (podEntry.points != null) userScore = `${podEntry.points} pts`;
          if (userPlace === 1) {
            userRankStr = '🥇 1st Place Champion';
            isChamp = true;
          } else if (userPlace === 2) {
            userRankStr = '🥈 2nd Place';
          } else if (userPlace === 3) {
            userRankStr = '🥉 3rd Place';
          } else if (userPlace) {
            userRankStr = `#${userPlace} Place`;
          }
        }
      }

      // Check players list / swiss points
      if (Array.isArray(t.players) && t.players.length > 0) {
        const pObj = t.players.find(p => p.name && (p.name.toLowerCase() === userName.toLowerCase() || p.name.toLowerCase() === userEmail));
        if (pObj && pObj.points != null && !userScore) {
          userScore = `${pObj.points} pts`;
        }
      }

      if (isCompleted && !userRankStr) {
        userRankStr = 'Honored Competitor';
      }

      results.push({
        _id: t._id,
        title: t.title,
        type: t.type || t.format || 'Swiss Championship',
        format: t.format || t.type || 'Swiss Championship',
        category: 'tournament',
        startDate: t.startDate,
        location: t.location || 'Zewail City of Science and Technology',
        status: t.status,
        players: t.players || t.playersList?.length || 0,
        playersList: t.playersList || [],
        registrations: t.registrations || [],
        winner: t.winner,
        podium: t.podium,
        matches: t.matches || [],
        userResult: {
          place: userPlace,
          rank: userRankStr,
          score: userScore,
          isChampion: isChamp
        }
      });
    });

    // Format puzzle tournaments
    puzzleTournaments.forEach(pt => {
      const isClosed = pt.status === 'closed' || (pt.endDate && new Date(pt.endDate) < new Date());
      const rawLeaderboard = (pt.leaderboard || []).sort((a, b) => (b.score || 0) - (a.score || 0));
      
      const userLbIdx = rawLeaderboard.findIndex(e => 
        (e.email && e.email.toLowerCase() === userEmail) ||
        (e.name && e.name.toLowerCase() === userName.toLowerCase())
      );

      let userPlace = userLbIdx !== -1 ? userLbIdx + 1 : null;
      let userScore = '';
      let userRankStr = '';
      let isChamp = false;

      if (userLbIdx !== -1) {
        const entry = rawLeaderboard[userLbIdx];
        const solved = entry.solvedCount || (entry.solvedPuzzles || []).length || 0;
        userScore = `${entry.score || 0} pts (${solved} solved)`;
        if (userPlace === 1) {
          userRankStr = '🥇 1st Place Champion';
          isChamp = true;
        } else if (userPlace === 2) {
          userRankStr = '🥈 Runner-Up (2nd Place)';
        } else if (userPlace === 3) {
          userRankStr = '🥉 3rd Place';
        } else if (userPlace) {
          userRankStr = `#${userPlace} Rank Solver`;
        }
      } else if (isClosed) {
        userRankStr = 'Honored Tactician';
      }

      results.push({
        _id: pt._id,
        title: pt.title,
        type: 'Puzzle Tactics Arena',
        format: 'Puzzle Tactics Arena',
        category: 'puzzle',
        startDate: pt.startDate || (pt.createdAt ? new Date(pt.createdAt).toISOString().split('T')[0] : ''),
        endDate: pt.endDate,
        location: 'Zewail City Chess Arena',
        status: isClosed ? 'Completed' : 'Active',
        players: (pt.participants || []).length || (pt.leaderboard || []).length,
        playersList: (pt.participants || []).map(p => ({ name: p.name, email: p.email })),
        registrations: (pt.participants || []).map(p => ({ name: p.name, email: p.email, status: 'Approved' })),
        leaderboard: pt.leaderboard || [],
        userResult: {
          place: userPlace,
          rank: userRankStr,
          score: userScore,
          isChampion: isChamp
        }
      });
    });

    res.json(sanitizePublicPersonalData(results));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch user tournaments' });
  }
});

// GET: one member's tournament record, keyed by member id and readable by anyone.
// The profile page reads this for every view, including a visitor's, so a profile
// always shows the numbers of the person it belongs to. Only that member's own facts
// travel: their registration status, their place, their own games. No other member's
// registration, placement or contact details are in the payload.
app.get('/api/members/:id/tournaments', async (req, res) => {
  try {
    const memberId = String(req.params.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(memberId)) {
      return res.status(400).json({ error: 'Invalid member id.' });
    }
    const member = await User.findById(memberId).lean();
    if (!member) return res.status(404).json({ error: 'Member not found.' });

    const escapeRegex = (value) => String(value || '').replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const userEmail = (member.email || '').toLowerCase().trim();
    const userName = (member.name || '').trim();
    if (!userEmail && !userName) return res.json([]);

    const emailRegex = userEmail ? new RegExp(`^${escapeRegex(userEmail)}$`, 'i') : null;
    const nameRegex = userName ? new RegExp(`^${escapeRegex(userName)}$`, 'i') : null;
    const matchesMember = (value) => {
      if (!value) return false;
      const text = String(value).trim();
      return Boolean((nameRegex && nameRegex.test(text)) || (emailRegex && emailRegex.test(text)));
    };

    const filter = { $or: [] };
    if (emailRegex) {
      filter.$or.push({ 'registrations.email': emailRegex }, { 'players.email': emailRegex }, { 'playersList.email': emailRegex });
    }
    if (nameRegex) {
      filter.$or.push(
        { 'registrations.name': nameRegex },
        { 'playersList.name': nameRegex },
        { 'players.name': nameRegex },
        { winner: nameRegex },
        { 'podium.name': nameRegex }
      );
    }

    const tournaments = await Tournament.find(filter).sort({ startDate: -1 }).lean();
    const results = tournaments.map((t) => {
      const isCompleted = t.status === 'Completed' || t.status === 'Finished';
      const myRegistration = Array.isArray(t.registrations)
        ? t.registrations.find((r) => matchesMember(r.email) || matchesMember(r.name))
        : null;
      const myPlayersList = Array.isArray(t.playersList)
        ? t.playersList.some((p) => (typeof p === 'string' ? matchesMember(p) : matchesMember(p.name) || matchesMember(p.email)))
        : false;
      const myPlayersObject = Array.isArray(t.players)
        ? t.players.some((p) => matchesMember(p.name) || matchesMember(p.email))
        : false;

      let place = null;
      let rank = '';
      let score = '';
      let isChampion = false;

      if (matchesMember(t.winner)) {
        place = 1;
        rank = '\u{1F947} 1st Place Champion';
        isChampion = true;
      }
      if (Array.isArray(t.podium)) {
        const podEntry = t.podium.find((p) => matchesMember(p.name));
        if (podEntry) {
          place = podEntry.place || place;
          if (podEntry.points != null) score = `${podEntry.points} pts`;
          if (place === 1) {
            rank = '\u{1F947} 1st Place Champion';
            isChampion = true;
          } else if (place === 2) {
            rank = '\u{1F948} 2nd Place';
          } else if (place === 3) {
            rank = '\u{1F949} 3rd Place';
          } else if (place) {
            rank = `#${place} Place`;
          }
        }
      }
      if (Array.isArray(t.players)) {
        const pObj = t.players.find((p) => matchesMember(p.name));
        if (pObj && pObj.points != null && !score) score = `${pObj.points} pts`;
      }
      if (isCompleted && !rank) rank = 'Honored Competitor';

      const myMatches = Array.isArray(t.matches)
        ? t.matches.filter((m) => matchesMember(m.white) || matchesMember(m.black))
        : [];

      return {
        _id: t._id,
        title: t.title,
        type: t.type || t.format || 'Swiss Championship',
        format: t.format || t.type || 'Swiss Championship',
        category: 'tournament',
        startDate: t.startDate,
        location: t.location || 'Zewail City of Science and Technology',
        status: t.status,
        players: (t.players && t.players.length) || (t.playersList && t.playersList.length) || 0,
        participated: true,
        myRegistration: myRegistration ? { status: myRegistration.status || null } : null,
        myPlayersList: myPlayersList || myPlayersObject,
        matches: myMatches,
        userResult: { place, rank, score, isChampion }
      };
    });

    const puzzleFilter = { $or: [] };
    if (emailRegex) {
      puzzleFilter.$or.push({ 'participants.email': emailRegex }, { 'leaderboard.email': emailRegex }, { 'solvers.email': emailRegex });
    }
    if (nameRegex) {
      puzzleFilter.$or.push({ 'participants.name': nameRegex }, { 'leaderboard.name': nameRegex }, { 'solvers.name': nameRegex });
    }
    const puzzleTournaments = puzzleFilter.$or.length
      ? await PuzzleTournament.find(puzzleFilter).sort({ createdAt: -1 }).lean()
      : [];

    puzzleTournaments.forEach((pt) => {
      const isClosed = pt.status === 'closed' || (pt.endDate && new Date(pt.endDate) < new Date());
      const leaderboard = [...(pt.leaderboard || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
      const myIndex = leaderboard.findIndex((e) => matchesMember(e.email) || matchesMember(e.name));

      let place = myIndex !== -1 ? myIndex + 1 : null;
      let score = '';
      let rank = '';
      let isChampion = false;

      if (myIndex !== -1) {
        const entry = leaderboard[myIndex];
        const solved = entry.solvedCount || (entry.solvedPuzzles || []).length || 0;
        score = `${entry.score || 0} pts (${solved} solved)`;
        if (place === 1) {
          rank = '\u{1F947} 1st Place Champion';
          isChampion = true;
        } else if (place === 2) {
          rank = '\u{1F948} Runner-Up (2nd Place)';
        } else if (place === 3) {
          rank = '\u{1F949} 3rd Place';
        } else if (place) {
          rank = `#${place} Rank Solver`;
        }
      } else if (isClosed) {
        rank = 'Honored Tactician';
      }

      results.push({
        _id: pt._id,
        title: pt.title,
        type: 'Puzzle Tactics Arena',
        format: 'Puzzle Tactics Arena',
        category: 'puzzle',
        startDate: pt.startDate || (pt.createdAt ? new Date(pt.createdAt).toISOString().split('T')[0] : ''),
        endDate: pt.endDate,
        location: 'Zewail City Chess Arena',
        status: isClosed ? 'Completed' : 'Active',
        players: (pt.participants || []).length || (pt.leaderboard || []).length,
        participated: true,
        myRegistration: { status: 'Approved' },
        myPlayersList: true,
        matches: [],
        userResult: { place, rank, score, isChampion }
      });
    });

    res.json(results);
  } catch (error) {
    console.error('Member tournaments read failed:', error);
    res.status(500).json({ error: 'Failed to fetch member tournaments' });
  }
});

// GET: fetch all users (for admin dashboard / public directory)
// --- Club history (Hall of Fame & Winners + High Board History) --------------

const serializeClubHistoryRecord = (doc) => {
  const source = typeof doc?.toObject === 'function' ? doc.toObject() : (doc || {});
  const { _id, kind, stableId, order, createdAt, updatedAt, aliases, legacyDesc, legacyTrophies, supersededBy, placementOverride, ...rest } = source;
  // /api/club-history is public: the optional member email is an internal
  // account reference and must never be exposed in the payload.
  if (Array.isArray(rest.members)) {
    rest.members = rest.members.map(({ email, ...member }) => member);
  }
  return { _id, kind, stableId, order, ...rest };
};

// Public read: the frontend renders whichever records exist; if the collection
// is somehow empty the page falls back to the same static content that was migrated.
app.get('/api/club-history', async (req, res) => {
  try {
    const records = await ClubHistoryRecord.find({}).sort({ order: 1 }).lean();
    const winners = [];
    const podiums = [];
    const highboard = [];
    for (const doc of records) {
      if (doc.kind === 'winner') { if (!doc.supersededBy) winners.push(serializeClubHistoryRecord(doc)); }
      else if (doc.kind === 'podium') podiums.push(serializeClubHistoryRecord(doc));
      else if (doc.kind === 'highboard_term') highboard.push(serializeClubHistoryRecord(doc));
    }
    // Podiums group into {boys:{gold,silver,bronze}, girls:{...}} exactly like the
    // original static object; terms sort newest academic year first.
    const podiumBoys = {};
    const podiumGirls = {};
    for (const p of podiums) {
      const bucket = p.podium === 'girls' ? podiumGirls : podiumBoys;
      bucket[p.place] = p;
    }
    // The boys / open podium is computed from the winner cards' achievements
    // (golds, then silvers, then bronzes; campus and team events only). The
    // stored slots stay as the fallback when no card carries achievements yet.
    const computedBoys = computeBoysPodium(records);
    if (computedBoys) {
      for (const place of ['gold', 'silver', 'bronze']) {
        if (computedBoys[place]) podiumBoys[place] = computedBoys[place];
        else delete podiumBoys[place];
      }
    }
    highboard.sort((a, b) => String(b.year || '').localeCompare(String(a.year || '')));
    return res.json({ winners, podiumBoys, podiumGirls, highboard });
  } catch (err) {
    console.error('Club history read error:', err.message);
    return res.status(500).json({ error: 'Failed to load club history.' });
  }
});

// Admin write: create or update one record. Upserts by stableId (auto-derived
// when absent, so re-sending the same champion/term never duplicates). A newly
// current highboard term supersedes the previous one.
app.post('/api/club-history', requireCapability('history.manage'), async (req, res) => {
  try {
    const body = req.body || {};
    const kind = String(body.kind || '').trim();
    if (!['winner', 'podium', 'highboard_term'].includes(kind)) {
      return res.status(400).json({ error: 'kind must be winner, podium or highboard_term.' });
    }
    let stableId = String(body.stableId || '').trim();
    if (!stableId) {
      if (kind === 'winner') stableId = `winner-${slug(body.name)}`;
      else if (kind === 'podium') stableId = `podium-${slug(body.podium)}-${slug(body.place)}`;
      else stableId = `highboard-${slug(body.year)}`;
    }
    if (kind === 'winner' && !body.name) return res.status(400).json({ error: 'A champion name is required.' });
    if (kind === 'podium' && !(body.podium && body.place)) return res.status(400).json({ error: 'A podium (boys/girls) and place (gold/silver/bronze) are required.' });
    if (kind === 'highboard_term' && !body.year) return res.status(400).json({ error: 'An academic year is required.' });

    const allowed = ['name', 'role', 'desc', 'image', 'trophies', 'category', 'stats', 'badge', 'avatar', 'firstName'];
    const update = { kind, stableId };
    for (const field of allowed) {
      if (body[field] !== undefined) update[field] = body[field];
    }
    if (Array.isArray(body.tied)) update.tied = body.tied.filter((t) => t && t.name);
    if (body.order !== undefined && Number.isFinite(Number(body.order))) update.order = Number(body.order);
    if (kind === 'highboard_term') {
      update.year = String(body.year).trim();
      update.isCurrent = Boolean(body.isCurrent);
      const seen = new Set();
      update.members = (Array.isArray(body.members) ? body.members : [])
        .filter((m) => m && (m.name || m.role))
        .map((m) => ({
          name: m.name || 'Unknown',
          role: m.role || '',
          ...(m.major ? { major: m.major } : {}),
          ...(m.batch ? { batch: m.batch } : {}),
          image: m.image || '/Icons/unknown.png',
          // Optional registered-account reference and individual service period.
          // The same name may legitimately appear twice in a term (position
          // change) or across terms, so only *identical* entries are collapsed.
          ...(m.email ? { email: String(m.email).trim().toLowerCase() } : {}),
          ...(m.startedAt ? { startedAt: String(m.startedAt) } : {}),
          ...(m.endedAt ? { endedAt: String(m.endedAt) } : {}),
          ...(m.note ? { note: String(m.note) } : {})
        }))
        .filter((m) => {
          const key = [m.name, m.role, m.startedAt || '', m.endedAt || ''].join('|').toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    }

    const doc = await ClubHistoryRecord.findOneAndUpdate(
      { stableId },
      { $set: update },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // Re-adding a previously deleted stableId clears its tombstone so the seed
    // treats it as live data again.
    await ClubHistoryDeletion.deleteOne({ stableId });
    if (kind === 'highboard_term' && doc.isCurrent) {
      await ClubHistoryRecord.updateMany(
        { kind: 'highboard_term', stableId: { $ne: stableId }, isCurrent: true },
        { $set: { isCurrent: false, supersededAt: new Date() } }
      );
    }
    return res.json(serializeClubHistoryRecord(doc));
  } catch (err) {
    console.error('Club history write error:', err.message);
    return res.status(500).json({ error: 'Failed to save the club history record.' });
  }
});

app.delete('/api/club-history/:stableId', requireCapability('history.manage'), async (req, res) => {
  try {
    const stableId = String(req.params.stableId || '');
    const doc = await ClubHistoryRecord.findOneAndDelete({ stableId });
    if (!doc) return res.status(404).json({ error: 'Club history record not found.' });
    // Tombstone the stableId so the startup seed never re-inserts this record.
    await ClubHistoryDeletion.updateOne(
      { stableId },
      { $set: { deletedAt: new Date(), deletedBy: req.authEmail || null } },
      { upsert: true }
    );
    return res.json({ success: true });
  } catch (err) {
    console.error('Club history delete error:', err.message);
    return res.status(500).json({ error: 'Failed to delete the club history record.' });
  }
});

// A completed tournament or a closed puzzle arena becomes one Hall of Fame card.
// The stableId is keyed to the event itself, so re-saving the tournament or the
// next cron pass updates the same card instead of adding a second one.
const findPersonCard = async (name) => {
  const cards = await ClubHistoryRecord.find({ kind: 'winner', supersededBy: { $exists: false } })
    .select('-image').lean();
  return findCardForName(cards, name);
};

const syncChampionClubHistoryRecord = async ({ stableId, championName, championEmail, role, desc, trophies, eventLabel, category, place = 1 }) => {
  try {
    if (!stableId || !isRealMatchPlayerName(championName)) return null;
    // A card an admin deleted on purpose stays deleted.
    const tombstone = await ClubHistoryDeletion.findOne({ stableId }).lean();
    if (tombstone) return null;
    // An event card that was merged into a person's card is not recreated.
    const merged = await ClubHistoryRecord.findOne({ stableId, $or: [{ supersededBy: { $exists: true } }, { placementOverride: true }] }).select('_id').lean();
    if (merged) return null;
    const achievement = eventLabel ? { eventKey: stableId.replace(/-(silver|bronze)$/, ''), label: eventLabel, place, category: category || 'open' } : null;
    const championUserByEmail = championEmail
      ? await User.findOne({ email: String(championEmail).trim().toLowerCase() }).select('name profileImage')
      : null;
    const peopleName = championUserByEmail?.name || championName;
    if (achievement) {
      const person = await findPersonCard(peopleName) || (peopleName !== championName ? await findPersonCard(championName) : null);
      if (person) return await recordAchievement(ClubHistoryRecord, person, achievement);
    }

    let image = '';
    const championUser = championUserByEmail || await User.findOne({
        name: new RegExp(`^\\s*${String(championName).trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}\\s*$`, 'i')
      }).select('profileImage');
    if (championUser && championUser.profileImage) image = championUser.profileImage;

    return await ClubHistoryRecord.findOneAndUpdate(
      { stableId },
      { $setOnInsert: { kind: 'winner', stableId, name: stripStudentIdFromName(championName), role, desc, trophies, image: image || '/Icons/unknown.png', ...(achievement ? { achievements: [achievement] } : {}) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    console.warn('[Club History] Could not sync champion card:', err.message);
    return null;
  }
};

app.get('/api/users', async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    const userRole = String(requestUser?.role || '').toLowerCase();
    const isAdmin = Boolean(requestUser && userHasCapability(requestUser, 'members.admin'));
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(250, Math.max(1, Number.parseInt(req.query.limit, 10) || 250));

    // The member list is the same for every anonymous visitor and costs a full users scan
    // plus a completed-tournament scan. Build it once per instance per minute instead of
    // once per request: the edge cache covers repeat traffic, this covers requests that
    // arrive together or land on a different instance.
    const listCacheKey = requestUser ? null : `users_list_${page}_${pageSize}`;
    if (listCacheKey) {
      const cachedList = getCached(listCacheKey);
      if (cachedList) {
        res.set('X-Total-Count', String(cachedList.total))
          .set('X-Page', String(page))
          .set('X-Page-Size', String(pageSize))
          .set('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
        return res.json(cachedList.users);
      }
    }

    // Phone is private: only returned to authenticated admins
    const privateProviderFields = '-googleId -lichessProfileLinkedAt -chessComOwnershipVerified -chessComPlayerId -chessComPendingUsername -chessComPendingPlayerId -chessComVerificationChallengeHash -chessComVerificationExpiresAt -chessComRatingType -lichessRatingType';
    const projection = isAdmin
      ? `-password ${privateProviderFields} -ratingHistory`
      : 'name role profileImage fideRating chessComRating chessComRapidRating chessComBlitzRating chessComBulletRating chessComProfileLinked chessComUsername lichessRating lichessRapidRating lichessBlitzRating lichessBulletRating lichessUsername chessTitle major batch bio favOpening playstyle verified cheers xpPoints clubRoles linkedHistoricalName lastSeen followers following';
    const userQuery = isAdmin ? {} : { email: { $ne: 'chesszc@zewailcity.edu.eg' } };
    const [users, totalUsers] = await Promise.all([
      User.find(userQuery).select(projection).sort({ _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      User.countDocuments(userQuery)
    ]);
    const completedTournaments = await Tournament.find({ status: 'Completed' }).select('winner playersList.name title').lean();
    
    // Track winners from both live completed tournaments and historical input championships
    const tournamentWinners = new Map();

    const historicalWinners = [
      { name: "abdelrahman mohamed", title: "Spring 2026 Swiss Championship" },
      { name: "abdelrahman mohamed", title: "Fast Clock Blitz 2026" },
      { name: "bosy ayman", title: "Inter-University Championship 2026 (Girls)" },
      { name: "omar ezz", title: "Night Knockout 2026" },
      { name: "omar ezz", title: "Squad Tournament 2025 (Knights)" },
      { name: "ahmed elkodariy", title: "Squad Tournament 2025 (Knights)" },
      { name: "omar hafez", title: "Squad Tournament 2025 (Knights)" }
    ];
    historicalWinners.forEach(hw => {
      const arr = tournamentWinners.get(hw.name) || [];
      arr.push(hw.title);
      tournamentWinners.set(hw.name, arr);
    });

    completedTournaments.forEach(t => {
      let winName = (t.winner || '').toLowerCase().trim();
      if (!winName && t.playersList && t.playersList[0] && t.playersList[0].name) {
        winName = t.playersList[0].name.toLowerCase().trim();
      }
      if (winName) {
        const arr = tournamentWinners.get(winName) || [];
        arr.push(t.title);
        tournamentWinners.set(winName, arr);
      }
    });

    const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000);
    const usersWithOnlineStatus = users.map(u => {
      const uObj = { ...u };
      const chessComProfileLinked = Boolean(uObj.chessComProfileLinked);
      if (!chessComProfileLinked) {
        uObj.chessComUsername = '';
        uObj.chessComRating = 0;
        uObj.chessComRapidRating = 0;
        uObj.chessComBlitzRating = 0;
        uObj.chessComBulletRating = 0;
      } else {
        // Every list reads this one field, so it answers from the control ratings
        // rather than the older copy that can be zero while the member is rated.
        uObj.chessComRating = getLinkedChessComRating(uObj);
      }
      const lichessOAuthLinked = Boolean(uObj.lichessUserId);
      uObj.lichessProfileLinked = lichessOAuthLinked;
      if (!lichessOAuthLinked) {
        uObj.lichessUsername = '';
        uObj.lichessRating = 0;
        uObj.lichessRapidRating = 0;
        uObj.lichessBlitzRating = 0;
        uObj.lichessBulletRating = 0;
      }
      delete uObj.lichessUserId;
      uObj.isOnline = uObj.lastSeen ? (new Date(uObj.lastSeen) >= twoMinsAgo) : false;

      const nameClean = (uObj.name || '').toLowerCase().trim();
      const wonList = tournamentWinners.get(nameClean) || [];
      const isOnline = Boolean(uObj.lastSeen && new Date(uObj.lastSeen) >= twoMinsAgo);
      if (isAdmin) uObj.avatarUrl = memberAvatarUrl(uObj);
      return isAdmin ? uObj : toPublicUser(uObj, {
        isOnline,
        isChampion: wonList.length > 0,
        wonTournaments: wonList,
        isFollowing: Boolean(requestUser && (uObj.followers || []).some(email => String(email).toLowerCase() === String(requestUser.email).toLowerCase())),
        followsViewer: Boolean(requestUser && (uObj.following || []).some(email => String(email).toLowerCase() === String(requestUser.email).toLowerCase())),
        isSelf: Boolean(requestUser && String(uObj._id) === String(requestUser._id))
      });
    });
    res.set('X-Total-Count', String(totalUsers)).set('X-Page', String(page)).set('X-Page-Size', String(pageSize));
    if (requestUser) res.set('Cache-Control', 'private, no-store');
    else {
      res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
      if (listCacheKey) setCached(listCacheKey, { users: usersWithOnlineStatus, total: totalUsers }, 60_000);
    }
    res.json(usersWithOnlineStatus);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// DELETE: remove a user
app.delete('/api/users/:id', requireCapability('users.delete'), async (req, res) => {
  try {
    const deletedUser = await User.findByIdAndDelete(req.params.id);
    if (!deletedUser) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// --- Tournament Routes ---

// GET: fetch all tournaments
app.get('/api/tournaments', async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(250, Math.max(1, Number.parseInt(req.query.limit, 10) || 250));
    const cached = getCached('tournaments_all');
    if (cached) {
      res.set('X-Total-Count', String(cached.length)).set('X-Page', String(page)).set('X-Page-Size', String(pageSize));
      return res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
        .json(cached.slice((page - 1) * pageSize, page * pageSize));
    }

    const tournaments = await Tournament.find().sort({ startDate: 1 }).lean();
    // Dynamically compute player count. Registrations are authoritative; older
    // player records may not contain the registration email.
    const dynamicTournaments = tournaments.map(t => {
      t.players = t.playersList
        ? new Set(t.playersList.map(player => stripStudentIdFromName(player.name).toLowerCase()).filter(Boolean)).size
        : 0;
      return sanitizeTournamentNames(t);
    });
    setCached('tournaments_all', dynamicTournaments, 5000);
    res.set('X-Total-Count', String(dynamicTournaments.length)).set('X-Page', String(page)).set('X-Page-Size', String(pageSize));
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
      .json(dynamicTournaments.slice((page - 1) * pageSize, page * pageSize));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch tournaments' });
  }
});

// A small, indexed endpoint lets the home banner render without waiting for
// the full tournament directory and player-profile enrichment.
app.get('/api/tournaments/live', async (req, res) => {
  try {
    const cached = getCached('tournament_live');
    if (cached) {
      return res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=15').json(cached);
    }
    const tournament = await Tournament.find({ status: { $in: ['Ongoing', 'In Progress'] } })
      .select('title type status startDate location players playersList.name matches rounds currentRound')
      .sort({ startDate: -1 })
      .limit(1)
      .lean();
    const liveTournament = tournament[0] ? sanitizeTournamentNames(tournament[0]) : null;
    if (liveTournament) setCached('tournament_live', liveTournament, 5000);
    return res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=15').json(liveTournament);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to fetch the live tournament.' });
  }
});

// Combined lightweight homepage payload: returns only the fields HomePage needs
// in parallel, while heavy avatar payloads load separately after main content.
app.get('/api/homepage', async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    const cacheKey = requestUser ? null : 'homepage_public_v1';
    if (cacheKey) {
      const cached = getCached(cacheKey);
      if (cached) {
        return res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=30').json(cached);
      }
    }

    const userQuery = { email: { $ne: 'chesszc@zewailcity.edu.eg' } };
    const userProjection = 'name role fideRating chessComRating chessComProfileLinked lichessRating lichessUserId major batch bio favOpening verified cheers xpPoints clubRoles lastSeen followers following';

    const [tournamentsRaw, puzzleRaw, usersRaw] = await Promise.all([
      Tournament.find()
        .select('title name type status startDate location image winner podium playersList.name matches rounds currentRound')
        .sort({ startDate: 1 })
        .lean(),
      PuzzleTournament.find()
        .select('title startDate startTime endDate endTime image leaderboard')
        .sort({ startDate: -1 })
        .limit(20)
        .lean(),
      User.find(userQuery)
        .select(userProjection)
        .sort({ _id: 1 })
        .limit(120)
        .lean(),
    ]);

    const tournaments = tournamentsRaw.map((t) => {
      const sanitized = sanitizeTournamentNames({
        ...t,
        players: t.playersList
          ? new Set(t.playersList.map((player) => stripStudentIdFromName(player.name).toLowerCase()).filter(Boolean)).size
          : 0,
      });
      return {
        _id: sanitized._id,
        title: sanitized.title,
        name: sanitized.name,
        type: sanitized.type,
        status: sanitized.status,
        startDate: sanitized.startDate,
        location: sanitized.location,
        image: sanitized.image,
        winner: sanitized.winner,
        podium: sanitized.podium,
        players: sanitized.players,
        playersCount: sanitized.players,
        matchesCount: Array.isArray(sanitized.matches) ? sanitized.matches.length : 0,
        currentRound: sanitized.currentRound,
      };
    });

    const liveRaw = tournamentsRaw
      .filter((t) => t.status === 'Ongoing' || t.status === 'In Progress')
      .sort((left, right) => new Date(right.startDate || 0) - new Date(left.startDate || 0))[0] || null;

    // The live board card draws a face for both sides of every match, so those names are
    // resolved to members here, the same way the tournament page does it: app photo first,
    // then the linked Chess.com face, through the one member photo route. A player who is
    // only a name in the bracket keeps the client's own fallback.
    const livePlayerAvatars = {};
    if (liveRaw) {
      const boardNames = new Set();
      (liveRaw.matches || []).forEach((match) => {
        [match.white, match.black].forEach((name) => {
          const clean = String(name || '').trim();
          if (clean) boardNames.add(clean);
        });
      });
      const nameArray = Array.from(boardNames);
      if (nameArray.length) {
        const liveRegistrations = await Tournament.findById(liveRaw._id).select('registrations').lean().catch(() => null);
        const registrationEmails = new Set(
          (liveRegistrations?.registrations || [])
            .map((r) => String(r.email || '').trim().toLowerCase())
            .filter(Boolean)
        );
        // Match rows carry the name with the student ID stripped, while an account name
        // keeps it, so the lookup has to accept the stripped form as a prefix.
        const namePrefixFilters = nameArray.map((name) => ({
          name: new RegExp(`^${name.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}(?:\\s|$)`, 'i')
        }));
        const liveUsers = await User.find({
          $or: [
            ...namePrefixFilters,
            { email: { $in: nameArray } },
            { email: { $in: Array.from(registrationEmails) } }
          ]
        })
          .select('name email profileImage photoUpdatedAt chessComProfileLinked chessComUsername chessComAvatarUrl chessComAvatarFetchedAt')
          .lean()
          .catch(() => []);
        const registrationNamesByEmail = new Map();
        (liveRegistrations?.registrations || []).forEach((r) => {
          const email = String(r.email || '').trim().toLowerCase();
          const name = String(r.name || '').trim();
          if (!email || !name) return;
          if (!registrationNamesByEmail.has(email)) registrationNamesByEmail.set(email, []);
          registrationNamesByEmail.get(email).push(name);
        });
        liveUsers.forEach((u) => {
          const photo = memberPhotoUrl(u);
          if (!photo) return;
          const rawName = String(u.name || '').trim();
          const strippedName = stripStudentIdFromName(rawName);
          if (rawName) livePlayerAvatars[rawName] = photo;
          if (strippedName) livePlayerAvatars[strippedName] = livePlayerAvatars[strippedName] || photo;
          if (u.email) livePlayerAvatars[String(u.email).trim()] = photo;
          // Key the map by the exact string the board row prints.
          nameArray.forEach((boardName) => {
            if (stripStudentIdFromName(boardName).toLowerCase() === strippedName.toLowerCase()) {
              livePlayerAvatars[boardName] = photo;
            }
          });
          const aliases = registrationNamesByEmail.get(String(u.email || '').trim().toLowerCase()) || [];
          aliases.forEach((alias) => {
            livePlayerAvatars[alias] = photo;
            const strippedAlias = stripStudentIdFromName(alias);
            if (strippedAlias) livePlayerAvatars[strippedAlias] = livePlayerAvatars[strippedAlias] || photo;
          });
        });
      }
    }
    const liveTournament = liveRaw ? sanitizeTournamentNames({
      _id: liveRaw._id,
      title: liveRaw.title,
      name: liveRaw.name,
      type: liveRaw.type,
      status: liveRaw.status,
      startDate: liveRaw.startDate,
      location: liveRaw.location,
      players: liveRaw.playersList
        ? new Set(liveRaw.playersList.map((player) => stripStudentIdFromName(player.name).toLowerCase()).filter(Boolean)).size
        : 0,
      matches: liveRaw.matches || [],
      rounds: liveRaw.rounds || [],
      currentRound: liveRaw.currentRound,
      playerAvatars: livePlayerAvatars,
    }) : null;

    const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000);
    const users = requestUser
      ? usersRaw.map((u) => {
          const uObj = { ...u };
          if (!uObj.chessComProfileLinked) {
            uObj.chessComRating = 0;
          }
          if (!uObj.lichessUserId) {
            uObj.lichessRating = 0;
          }
          delete uObj.lichessUserId;
          const isOnline = Boolean(uObj.lastSeen && new Date(uObj.lastSeen) >= twoMinsAgo);
          return toPublicUser(uObj, {
            isOnline,
            isFollowing: Boolean((uObj.followers || []).some((email) => String(email).toLowerCase() === String(requestUser.email).toLowerCase())),
            followsViewer: Boolean((uObj.following || []).some((email) => String(email).toLowerCase() === String(requestUser.email).toLowerCase())),
            isSelf: Boolean(String(uObj._id) === String(requestUser._id)),
          });
        })
      : [];

    const puzzleTournaments = puzzleRaw.map((pt) => ({
      _id: pt._id,
      title: pt.title,
      startDate: pt.startDate,
      startTime: pt.startTime,
      endDate: pt.endDate,
      endTime: pt.endTime,
      image: pt.image,
      leaderboard: Array.isArray(pt.leaderboard) ? pt.leaderboard.slice(0, 3) : [],
    }));

    const profile = requestUser
      ? {
          _id: requestUser._id,
          name: requestUser.name,
          email: requestUser.email,
          role: requestUser.role,
          clubRoles: requestUser.clubRoles || [],
          fideRating: requestUser.fideRating || 0,
          chessComRating: requestUser.chessComRating || 0,
          lichessRating: requestUser.lichessRating || 0,
        }
      : null;

    const payload = {
      liveTournament,
      tournaments,
      puzzleTournaments,
      users,
      profile,
    };

    if (cacheKey) {
      setCached(cacheKey, payload, 5000);
      res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
    } else {
      res.set('Cache-Control', 'private, no-store');
    }

    return res.json(payload);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load homepage summary' });
  }
});

// GET: fetch a single tournament by ID (with dynamic player avatars and profiles)
app.get('/api/tournaments/:id', async (req, res) => {
  try {
    let tournament;
    if (isMockId(req.params.id)) {
      tournament = getMockTournament(req.params.id);
    } else if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: "Tournament not found" });
    } else {
      tournament = await Tournament.findById(req.params.id);
    }
    if (!tournament) {
      return res.status(404).json({ error: "Tournament not found" });
    }
    const obj = typeof tournament.toObject === 'function' ? tournament.toObject() : { ...tournament };
    obj.players = obj.playersList ? obj.playersList.length : 0;

    // Keep the participant list in sync with registrations for older records
    // that contain a registration but missed the corresponding player row.
    if (Array.isArray(obj.registrations) && Array.isArray(obj.playersList)) {
      const registeredNames = new Set(
        obj.playersList.map(player => player.name?.trim().toLowerCase()).filter(Boolean)
      );
      // Never rebuild a row for someone staff removed: deleting the player and their
      // registration used to leave them visible again after the next reload.
      const removed = obj.removedPlayers || [];
      const isTombstoned = (name) => removed.some(entry => namesMatch(entry, name));
      obj.registrations.forEach(registration => {
        const name = registration.name?.trim();
        if (name && !registeredNames.has(name.toLowerCase()) && !isTombstoned(name)) {
          obj.playersList.push({
            name,
            rating: 0,
            major: 'N/A'
          });
          registeredNames.add(name.toLowerCase());
        }
      });
      obj.players = obj.playersList.length;
    }

    // Collect all player names in this tournament
    const playerNames = new Set();
    if (obj.playersList) {
      obj.playersList.forEach(p => { if (p.name) playerNames.add(p.name.trim()); });
    }
    if (obj.matches) {
      obj.matches.forEach(m => {
        if (m.white && m.white !== 'TBD' && m.white !== 'BYE') playerNames.add(m.white.trim());
        if (m.black && m.black !== 'TBD' && m.black !== 'BYE') playerNames.add(m.black.trim());
      });
    }

    const nameArray = Array.from(playerNames);
    const registrationEmails = new Set();
    const registrationNamesByEmail = new Map();
    (obj.registrations || []).forEach(registration => {
      const email = registration.email?.trim().toLowerCase();
      const name = registration.name?.trim();
      if (!email) return;
      registrationEmails.add(email);
      if (name) {
        const names = registrationNamesByEmail.get(email) || [];
        names.push(name);
        registrationNamesByEmail.set(email, names);
      }
    });
    (obj.playersList || []).forEach(player => {
      const email = player.email?.trim().toLowerCase();
      if (email) registrationEmails.add(email);
    });
    const users = await User.find({
      $or: [
        { name: { $in: nameArray } },
        { email: { $in: nameArray } },
        { email: { $in: Array.from(registrationEmails) } }
      ]
    }).select('name email profileImage photoUpdatedAt major batch fideRating fideId chessComRating chessComProfileLinked chessComUsername chessComAvatarUrl lichessRating lichessUserId rating chessTitle favOpening bio cheers availability').lean().catch(() => []);

    const playerAvatars = {};
    const playerProfiles = {};
    const playersAvailability = {};
    // Names are stored with the student ID stripped (see POST /register), so two members
    // can share one display name. Process the users who actually registered for THIS
    // tournament last, so they own the name-keyed profile/avatar/availability entries
    // instead of whichever document MongoDB happened to return last.
    const isRegisteredEmail = (value) => Boolean(value) && registrationEmails.has(value);
    users.sort((a, b) => {
      const aRegistered = isRegisteredEmail(a.email?.trim().toLowerCase()) ? 1 : 0;
      const bRegistered = isRegisteredEmail(b.email?.trim().toLowerCase()) ? 1 : 0;
      return aRegistered - bRegistered;
    });
    users.forEach(u => {
      const email = u.email?.trim().toLowerCase();
      const registrationAliases = email ? (registrationNamesByEmail.get(email) || []) : [];
      // The same avatar rule as everywhere else: app photo, then the linked Chess.com
      // face, then a handle the photo route resolves. The results table reads this map,
      // which is why it was still showing initials for members with a Chess.com picture.
      const photo = memberPhotoUrl(u);
      if (photo) {
        if (u.name) playerAvatars[u.name.trim()] = photo;
        if (u.email) playerAvatars[u.email.trim()] = photo;
        registrationAliases.forEach(name => { playerAvatars[name] = photo; });
      }
      const effectiveRating = (getLinkedChessComRating(u) > 0 && getLinkedChessComRating(u)) ||
                              (u.fideRating > 0 && u.fideRating) ||
                              (getLinkedLichessRating(u) > 0 && getLinkedLichessRating(u)) ||
                              (u.rating > 0 && u.rating) ||
                              0;
      const profileData = {
        id: String(u._id),
        name: u.name,
        email: u.email,
        profileImage: u.profileImage || "",
        major: u.major || "",
        batch: u.batch || "",
        fideRating: u.fideRating || 0,
        chessComRating: getLinkedChessComRating(u),
        lichessRating: getLinkedLichessRating(u),
        rating: u.rating || 0,
        effectiveRating: effectiveRating,
        fideId: u.fideId || "",
        chessTitle: u.chessTitle || "",
        favOpening: u.favOpening || "",
        bio: u.bio || "",
        cheers: u.cheers || 0
      };
      if (u.name) {
        playerProfiles[u.name.trim()] = profileData;
        playersAvailability[u.name.trim()] = u.availability || [];
        playersAvailability[u.name.trim().toLowerCase()] = u.availability || [];
      }
      registrationAliases.forEach(name => {
        playerProfiles[name] = profileData;
        playersAvailability[name] = u.availability || [];
        playersAvailability[name.toLowerCase()] = u.availability || [];
      });
      if (u.email) {
        playerProfiles[u.email.trim().toLowerCase()] = profileData;
        playersAvailability[u.email.trim().toLowerCase()] = u.availability || [];
      }
    });

    // Roster names are typed by humans and often differ slightly from the member's stored
    // name, which silently removes that player from mutual free-hours. For any name the
    // exact join missed, fall back to the unambiguous tolerant match.
    const missingNames = nameArray.filter((name) =>
      name && playersAvailability[name] === undefined && playersAvailability[name.toLowerCase()] === undefined);
    const coveredNames = nameArray.filter((name) => name && playersAvailability[name] !== undefined);
    for (const [name, avail] of Object.entries(resolveMissingAvailability(users, missingNames, coveredNames))) {
      playersAvailability[name] = avail;
      playersAvailability[name.toLowerCase()] = avail;
    }

    obj.playerAvatars = playerAvatars;
    obj.playerProfiles = playerProfiles;
    obj.playersAvailability = playersAvailability;

    res.json(sanitizeTournamentNames(obj));
  } catch (error) {
    console.error('[GET /api/tournaments/:id] Error:', error.message);
    res.status(500).json({ error: 'Failed to fetch tournament details' });
  }
});

async function getTournamentPredictionSummaries(tournamentId, matches, voterEmail) {
  const matchIds = matches.map(match => String(match._id));
  if (matchIds.length === 0) return [];
  const normalizedVoterEmail = String(voterEmail || '').trim().toLowerCase();

  const [voteCounts, voterVotes] = await Promise.all([
    TournamentPrediction.aggregate([
      { $match: { tournamentId, matchId: { $in: matchIds } } },
      { $group: { _id: { matchId: '$matchId', winnerName: '$winnerName' }, count: { $sum: 1 } } },
      { $project: { _id: 0, matchId: '$_id.matchId', winnerName: '$_id.winnerName', count: 1 } }
    ]),
    normalizedVoterEmail
      ? TournamentPrediction.find({ tournamentId, matchId: { $in: matchIds }, voterEmail: normalizedVoterEmail })
        .select('matchId voterEmail winnerName').lean()
      : []
  ]);
  const summaryVotes = [
    ...voteCounts,
    ...voterVotes.map(vote => ({ ...vote, count: 0 }))
  ];
  return buildPredictionSummaries(matches, summaryVotes, normalizedVoterEmail);
}

async function getTournamentPredictionLeaderboard(tournamentId, matches, voterEmail, { includeAllVotes = false } = {}) {
  const decidedMatches = getPredictionMatches(matches)
    .filter(match => getPredictionMatchWinner(match));
  if (decidedMatches.length === 0) {
    if (includeAllVotes) {
      // Nothing decided yet — the audit is still fully available.
      const auditPredictions = await TournamentPrediction.find({ tournamentId })
        .select('matchId voterEmail winnerName round createdAt').lean();
      const auditEmails = [...new Set(
        (Array.isArray(auditPredictions) ? auditPredictions : []).map(p => String(p.voterEmail || '').trim().toLowerCase()).filter(Boolean)
      )];
      const voters = auditEmails.length > 0
        ? await User.find({ email: { $in: auditEmails } }).select('name email').lean().catch(() => [])
        : [];
      const userNames = new Map(voters.map(v => [String(v.email || '').trim().toLowerCase(), stripStudentIdFromName(v.name || '')]));
      return {
        leaders: [],
        personal: voterEmail ? { correctPredictions: 0, rank: null, participantCount: auditEmails.length, currentStreak: 0 } : null,
        adminVotes: buildPredictionVoterAudit(matches, auditPredictions, userNames)
      };
    }
    return {
      leaders: [],
      personal: voterEmail ? { correctPredictions: 0, rank: null, participantCount: 0, currentStreak: 0 } : null
    };
  }

  const matchIds = decidedMatches.map(match => String(match._id));
  const predictions = await TournamentPrediction.find({
    tournamentId,
    matchId: { $in: matchIds }
  }).select('matchId voterEmail winnerName round createdAt').lean();

  // Show the predictors' real member names on the leaderboard instead of 'Predictor N'.
  const voterEmails = [...new Set(
    (Array.isArray(predictions) ? predictions : []).map(p => String(p.voterEmail || '').trim().toLowerCase()).filter(Boolean)
  )];
  const voters = voterEmails.length > 0
    ? await User.find({ email: { $in: voterEmails } }).select('name email').lean().catch(() => [])
    : [];
  const userNames = new Map(voters.map(v => [String(v.email || '').trim().toLowerCase(), stripStudentIdFromName(v.name || '')]));

  const response = {
    leaders: buildPredictionLeaderboard(decidedMatches, predictions, userNames),
    personal: buildPredictionPersonalStats(decidedMatches, predictions, voterEmail)
  };
  if (includeAllVotes) {
    // The audit covers the whole tournament: votes on upcoming, undecided matches are
    // just as audit-worthy as votes on decided ones.
    const auditPredictions = await TournamentPrediction.find({ tournamentId })
      .select('matchId voterEmail winnerName round createdAt').lean();
    const auditEmails = [...new Set(
      (Array.isArray(auditPredictions) ? auditPredictions : []).map(p => String(p.voterEmail || '').trim().toLowerCase()).filter(Boolean)
    )].filter((email) => !userNames.has(email));
    if (auditEmails.length > 0) {
      const moreVoters = await User.find({ email: { $in: auditEmails } }).select('name email').lean().catch(() => []);
      for (const v of moreVoters) userNames.set(String(v.email || '').trim().toLowerCase(), stripStudentIdFromName(v.name || ''));
    }
    response.adminVotes = buildPredictionVoterAudit(matches, auditPredictions, userNames);
  }
  return response;
}

app.get('/api/tournaments/:id/pairings/tomorrow.png', async (req, res) => {
  try {
    const tournament = isMockId(req.params.id)
      ? getMockTournament(req.params.id)
      : await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });

    const schedule = getTomorrowPairings(tournament);
    if (schedule.matches.length === 0) {
      return res.status(404).json({ error: 'No scheduled pairings were found for tomorrow.' });
    }

    const png = renderPairingSchedulePng({
      tournamentTitle: tournament.title || 'Tournament',
      dateLabel: schedule.dateLabel,
        matches: schedule.matches.map(match => ({ ...match, white: stripStudentIdFromName(match.white), black: stripStudentIdFromName(match.black) })),
      isKnockout: schedule.isKnockout
    });
    const filenameTitle = String(tournament.title || 'Tournament')
      .replace(/[^\w-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Tournament';
    const filename = `${filenameTitle}_Pairings_${schedule.dateKey}.png`;

    return res
      .set('Content-Type', 'image/png')
      .set('Content-Disposition', `attachment; filename="${filename}"`)
      .set('Cache-Control', 'no-store')
      .send(png);
  } catch (error) {
    return res.status(500).json({ error: "Failed to generate tomorrow's pairing PNG." });
  }
});

// --- Chess Hub: sync engine, public and admin endpoints ---
// In-memory process cache keyed by url-ID. Every entry keeps the raw payload and
// its ETag so a revalidation request is sent (If-None-Match) and stale payloads
// are served with a "last updated" stamp instead of failing when chess.com is
// unreachable. The hard rule from the published-data API applies: nothing older
// than the documented 12-hour cap is ever served.
const CHESS_COM_SYNC_MIN_INTERVAL_MS = 15 * 60 * 1000;
const CHESS_COM_SYNC_HARD_CAP_MS = 12 * 60 * 60 * 1000;
const chessComSyncCache = new Map();

const syncChessHubTournament = async (doc, { force = false } = {}) => {
  const now = new Date();
  const cacheEntry = chessComSyncCache.get(doc.urlID);
  const age = cacheEntry ? now - cacheEntry.fetchedAt : Infinity;
  const usable = cacheEntry && age < CHESS_COM_SYNC_MIN_INTERVAL_MS ? cacheEntry : cacheEntry && age < CHESS_COM_SYNC_HARD_CAP_MS ? cacheEntry : null;

  let summary = cacheEntry?.summary || null;
  let syncError = '';
  if (!force || !cacheEntry) {
    if (force || !usable || !cacheEntry?.summary) {
      try {
        const { data, etag, revalidated } = await fetchChessComTournament(doc.urlID, cacheEntry ? { etag: cacheEntry.etag, data: cacheEntry.raw } : null);
        if (data) {
          const parsed = extractTournamentSummary(data, now);
          summary = parsed || summary;
          chessComSyncCache.set(doc.urlID, { etag, raw: data, summary, fetchedAt: now });
        } else if (revalidated && cacheEntry?.summary) {
          summary = cacheEntry.summary;
          chessComSyncCache.set(doc.urlID, { ...cacheEntry, fetchedAt: now });
        } else if (cacheEntry?.summary) {
          summary = cacheEntry.summary;
        } else {
          syncError = `Chess.com did not return tournament data for "${doc.urlID}". Make sure the tournament is public and the URL is a valid Chess.com tournament link.`;
        }
      } catch (err) {
        syncError = err.message || 'Chess.com sync failed.';
        if (cacheEntry?.summary) summary = cacheEntry.summary;
      }
    }
  }

  if (summary) {
    doc.syncedName = summary.name || doc.syncedName;
    doc.syncedDescription = summary.description || '';
    doc.syncedTimeClass = summary.timeClass || doc.syncedTimeClass;
    doc.syncedTimeControl = summary.timeControl || doc.syncedTimeControl || '';
    doc.syncedStartsAt = summary.startsAt || null;
    doc.syncedFinishesAt = summary.finishesAt || null;
    doc.syncedStatus = summary.status || 'unknown';
    // The sync's winner-only view must never erase standings produced by the
    // results sync (which carry points/places). It still refreshes when the stored
    // rows are the winner-flag view or empty.
    const syncedAutoResults = (summary.autoResults || []).map((row) => ({
      place: row.autoPlace,
      username: row.username,
      points: null,
      advanced: false
    })).filter((row) => row.place);
    const hasFetchedStandings = doc.autoResultsFetchStatus === 'synced';
    if (!hasFetchedStandings || syncedAutoResults.length > 0) {
      doc.autoResults = syncedAutoResults;
    }
    doc.sourceUrl = summary.sourceUrl || doc.sourceUrl;
  }
  doc.syncedAt = now;
  doc.syncError = syncError;
  return doc;
};

const serializeChessHubTournament = (doc, { includeAdminData = false } = {}) => {
  const base = resolvePublicTournamentData(doc);
  const status = computeHubStatus(doc);
  const standings = buildPublicStandings(doc);
  const payload = {
    slug: doc.slug,
    name: base.name,
    description: base.description,
    timeClass: base.timeClass,
    timeControl: base.timeControl,
    startsAt: base.startsAt,
    finishesAt: base.finishesAt,
    status,
    chessComUrl: doc.sourceUrl || '',
    // manual results (admin-verified) or auto winner flags; members carry profile links
    results: standings.map((row) => ({
      place: row.place || null,
      username: row.username,
      points: row.points ?? null,
      // Member emails stay admin-only; the public gets a profile link instead.
      memberEmail: includeAdminData ? (row.memberEmail || '') : undefined,
      memberName: row.memberName || '',
      memberProfileId: row.memberProfileId || null
    })),
    featuredGame: doc.featuredGame?.pgn ? {
      pgn: doc.featuredGame.pgn,
      white: doc.featuredGame.white || '',
      black: doc.featuredGame.black || '',
      result: doc.featuredGame.result || '',
      whiteElo: doc.featuredGame.whiteElo || null,
      blackElo: doc.featuredGame.blackElo || null,
      url: doc.featuredGame.url || '',
      description: doc.featuredGame.description || '',
      // 'auto' means the Hub picked it by rule; the interface names the signals.
      pickedBy: doc.featuredGame.pickedBy || '',
      pickRule: doc.featuredGame.pickRule || '',
      pickSignals: Array.isArray(doc.featuredGame.pickSignals) ? doc.featuredGame.pickSignals : [],
      moveCount: Number(doc.featuredGame.moveCount) || null
    } : null,
    published: Boolean(doc.published)
  };
  if (includeAdminData) {
    payload._id = doc._id;
    payload.createdAt = doc.createdAt;
    payload.updatedAt = doc.updatedAt;
    payload.syncedAt = doc.syncedAt || null;
    payload.syncError = doc.syncError || '';
    payload.createdBy = doc.createdBy || '';
    payload.manualResultsUpdatedAt = doc.manualResultsUpdatedAt || null;
    // Automatic results sync state, so the admin list can show it without a fetch.
    payload.resultsSync = {
      status: doc.autoResultsFetchStatus || 'pending',
      fetchedAt: doc.autoResultsFetchedAt || null,
      completedAt: doc.autoResultsCompletedAt || null,
      attemptedAt: doc.autoResultsAttemptedAt || null,
      error: doc.autoResultsFetchError || '',
      playerCount: Array.isArray(doc.autoResults) ? doc.autoResults.length : 0,
      manualRows: Array.isArray(doc.manualResults) ? doc.manualResults.length : 0,
      diagnostics: doc.autoResultsDiagnostics ? {
        formatLabel: doc.autoResultsDiagnostics.formatLabel || '',
        completeness: doc.autoResultsDiagnostics.completeness || '',
        placesComplete: Boolean(doc.autoResultsDiagnostics.placesComplete),
        roundsRead: doc.autoResultsDiagnostics.roundsRead || 0,
        roundsTotal: doc.autoResultsDiagnostics.roundsTotal || 0,
        roundLimitReached: Boolean(doc.autoResultsDiagnostics.roundLimitReached),
        winners: (doc.autoResultsDiagnostics.winners || []).map((w) => ({ place: w.place, username: w.username })),
        warnings: doc.autoResultsDiagnostics.warnings || [],
        unavailable: doc.autoResultsDiagnostics.unavailable || [],
        source: doc.autoResultsDiagnostics.source || ''
      } : null
    };
    payload.totalRounds = doc.totalRounds || null;
    payload.dateError = null;
  }
  return payload;
};

// Chess.com usernames are case-insensitive, and the stored case is whatever Chess.com
// returned, so every lookup by username matches without case.
const chessComUsernameQuery = (usernames) => {
  const clean = [...new Set((usernames || []).map((u) => String(u || '').trim().toLowerCase()).filter(Boolean))];
  if (clean.length === 0) return null;
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { chessComUsername: new RegExp(`^(${clean.map(escape).join('|')})$`, 'i') };
};

// The one place a Chess.com username is written on a member. The id and the flag that
// everything else reads are set together here, so a member can never again hold a
// username while the rest of the app believes they are not linked.
const applyChessComIdentity = (user, profile, { source, setByEmail } = {}) => {
  if (!user || !profile) return user;
  user.chessComUsername = profile.username || '';
  user.chessComProfileLinked = Boolean(profile.username);
  user.chessComUsernameSetBy = source || 'member';
  user.chessComUsernameSetByEmail = String(setByEmail || '').trim().toLowerCase();
  user.chessComUsernameSetAt = new Date();
  user.chessComPlayerId = profile.playerId || null;
  user.chessComDisplayName = profile.displayName || '';
  user.chessComAvatarUrl = profile.avatarUrl || '';
  user.chessComAvatarFetchedAt = profile.avatarUrl ? new Date() : null;
  // Every path that applies a freshly fetched profile has just refreshed the ratings, so it
  // stamps the sync date here rather than leaving it to the caller. Without this, a rating
  // attached by an admin or by the identity repair carried no date at all, and the Club Top
  // Players card had nothing honest to show.
  user.chessComLastSyncedAt = new Date();
  if (Number(profile.rapidRating) > 0) {
    user.chessComRapidRating = Number(profile.rapidRating);
    // Keep the older single-value field in step with the control it has always stood
    // for, so nothing that still reads it is left showing a stale zero.
    user.chessComRating = Number(profile.rapidRating);
  }
  if (Number(profile.blitzRating) > 0) user.chessComBlitzRating = Number(profile.blitzRating);
  if (Number(profile.bulletRating) > 0) user.chessComBulletRating = Number(profile.bulletRating);
  return user;
};

// One-time repair, run once per process: members whose Chess.com id exists but whose
// linked flag is false are skipped by every match in the Hub. The list is recorded
// before the write, so there is a record of exactly who changed.
let chessComIdentityRepair = null;
const repairChessComLinkedFlags = async () => {
  if (chessComIdentityRepair) return chessComIdentityRepair;
  try {
    const stranded = await User.find({
      chessComUsername: { $nin: ['', null] },
      chessComProfileLinked: { $ne: true }
    }).select('name email chessComUsername').lean();
    const members = stranded.map((member) => ({
      name: member.name || '',
      username: member.chessComUsername || ''
    }));
    if (members.length > 0) {
      console.log('[Chess Hub] Members with a Chess.com id but no linked flag:', JSON.stringify(members));
      await User.updateMany(
        { _id: { $in: stranded.map((member) => member._id) } },
        { $set: { chessComProfileLinked: true } }
      );
    }
    const remaining = await User.countDocuments({
      chessComUsername: { $nin: ['', null] },
      chessComProfileLinked: { $ne: true }
    });
    chessComIdentityRepair = {
      ranAt: new Date().toISOString(),
      before: members.length,
      repaired: members.length - remaining,
      remaining,
      members
    };
  } catch (error) {
    chessComIdentityRepair = { ranAt: new Date().toISOString(), error: error.message };
  }
  return chessComIdentityRepair;
};

// Member profile-linking for results rows: chess.com username -> our User record.
const loadChubMembersByUsername = async (usernames) => {
  const clean = [...new Set((usernames || []).map((u) => String(u || '').trim().toLowerCase()).filter(Boolean))];
  if (clean.length === 0) return [];
  return User.find(chessComUsernameQuery(clean))
    .select('email name chessComUsername _id')
    .lean();
};

// Syncs at most `budget` stale documents before answering, sequentially - healthy
// for Vercel serverless wall time; the rest simply serve their last known data.
const syncChessHubDocuments = async (docs, force = false, budget = 6) => {
  let refreshed = 0;
  for (const doc of docs) {
    if (refreshed >= budget && !force) break;
    if (force || !chessComSyncCache.has(doc.urlID) ||
        !doc.syncedAt || (Date.now() - new Date(doc.syncedAt).getTime()) > CHESS_COM_SYNC_MIN_INTERVAL_MS) {
      await syncChessHubTournament(doc, { force }).catch(() => {});
      await ChessHubTournament.updateOne({ _id: doc._id }, {
        $set: {
          syncedName: doc.syncedName,
          syncedDescription: doc.syncedDescription,
          syncedTimeClass: doc.syncedTimeClass,
          syncedTimeControl: doc.syncedTimeControl,
          syncedStartsAt: doc.syncedStartsAt,
          syncedFinishesAt: doc.syncedFinishesAt,
          syncedStatus: doc.syncedStatus,
          autoResults: doc.autoResults,
          sourceUrl: doc.sourceUrl,
          syncedAt: doc.syncedAt,
          syncError: doc.syncError
        }
      }).catch(() => {});
      refreshed += 1;
    }
  }
};


// --- Discovery wiring ---------------------------------------------------------
// One worker instance per process. It owns no timers: it is driven by the cron
// route (or by an admin pressing a button), which is what keeps Serverless safe.
const discoveryWorker = createDiscoveryWorker({
  ChessHubDiscoveryCandidate,
  ChessHubDiscoveryState,
  // Only members who actually linked a Chess.com account can be scanned.
  loadLinkedMembers: async (usernames) => {
    const clean = [...new Set((usernames || []).map((u) => String(u || '').trim().toLowerCase()).filter(Boolean))];
    if (clean.length === 0) return new Map();
    const members = await User.find(chessComUsernameQuery(clean))
      .select('email name chessComUsername _id')
      .lean();
    return new Map(members.map((member) => [
      String(member.chessComUsername || '').trim().toLowerCase(),
      { email: member.email || '', name: member.name || '', id: String(member._id) }
    ]));
  }
});

// Registers a candidate through the SAME code path as the manual register route,
// so slug derivation, duplicate protection and sync behaviour cannot diverge.
const registerTournamentFromUrlId = async (urlId, email) => {
  const existing = await ChessHubTournament.findOne({ urlID: urlId });
  if (existing) return { tournament: existing, created: false };
  const doc = new ChessHubTournament({ urlID: urlId, createdBy: email });
  try {
    await syncChessHubTournament(doc, { force: true });
  } catch (err) {
    doc.syncError = err.message || 'Chess.com did not respond. The tournament was saved and will retry.';
  }
  if (!doc.syncedName) return { tournament: null, created: false, error: doc.syncError };
  let slug = urlId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (await ChessHubTournament.findOne({ slug })) {
    slug = slug + '-' + Date.now().toString(36).slice(-4);
  }
  doc.slug = slug;
  await doc.save();
  return { tournament: doc, created: true };
};

// Resolves profile ids for standings rows so the frontend can link achievements to
// member profiles without ever exposing emails privately.
const attachMemberProfileIds = async (payload) => {
  const rows = Array.isArray(payload.results) ? payload.results : [];
  if (rows.length === 0) return payload;
  const emails = [...new Set(rows.map((r) => String(r.memberEmail || '').trim().toLowerCase()).filter(Boolean))];
  const usernames = [...new Set(rows.map((r) => String(r.username || '').trim().toLowerCase()).filter(Boolean))];
  const filters = [];
  if (emails.length > 0) filters.push({ email: { $in: emails } });
  if (usernames.length > 0) filters.push(chessComUsernameQuery(usernames));
  if (filters.length === 0) return payload;
  const members = await User.find({ $or: filters })
    .select('email name chessComUsername _id')
    .lean()
    .catch(() => []);
  const byEmail = new Map(members
    .filter((member) => member.email)
    .map((member) => [String(member.email).trim().toLowerCase(), String(member._id)]));
  payload.results = linkStandingsToMembers(rows, members).map((row) => {
    if (row.memberProfileId) return row;
    const email = String(row.memberEmail || '').trim().toLowerCase();
    return email && byEmail.has(email) ? { ...row, memberProfileId: byEmail.get(email) } : row;
  });
  return payload;
};

// Fills in the Chess.com face for everyone the Hub lists. Avatars are cached on the
// member record, so a page view normally costs no external request. A few stale
// records are refreshed per request at most, and a failed lookup simply leaves the
// initials fallback in place.
const AVATAR_REFRESH_MS = 14 * 24 * 3600 * 1000;
const AVATAR_REFRESH_PER_REQUEST = 3;
const AVATAR_RETRY_MS = 10 * 60 * 1000;

// A handle that is not linked to a member still has a face on Chess.com. Resolved on
// demand, kept for a day in memory, and served through our own route so no page
// hotlinks Chess.com.
const chessComHandleAvatarCache = new Map();
const CHESS_COM_HANDLE_TTL_MS = 24 * 3600 * 1000;

const resolveHandleAvatar = async (handle) => {
  const key = String(handle || '').trim().toLowerCase();
  if (!key) return '';
  const hit = chessComHandleAvatarCache.get(key);
  if (hit && Date.now() - hit.at < CHESS_COM_HANDLE_TTL_MS) return hit.url;
  try {
    const url = await fetchChessComAvatarOnly(key);
    chessComHandleAvatarCache.set(key, { url: url || '', at: Date.now() });
    return url || '';
  } catch (_) {
    chessComHandleAvatarCache.set(key, { url: '', at: Date.now() });
    return '';
  }
};

const attachMemberAvatars = async (payloads) => {
  const usernames = new Set();
  for (const payload of payloads || []) {
    for (const row of payload.results || []) {
      const username = String(row.username || '').trim().toLowerCase();
      if (username) usernames.add(username);
    }
    const featured = payload.featuredGame;
    if (featured) {
      for (const name of [featured.white, featured.black]) {
        const username = String(name || '').trim().toLowerCase();
        if (username) usernames.add(username);
      }
    }
  }
  if (usernames.size === 0) return payloads;

  const select = 'name email profileImage photoUpdatedAt chessComUsername chessComUsernameSetBy chessComProfileLinked chessComAvatarUrl chessComDisplayName chessComAvatarFetchedAt chessComRapidRating chessComBlitzRating chessComBulletRating';
  // A member can be linked to a standings row by email without a username ever being
  // written on their record, and those members were never looked at at all: the query
  // only matched stored usernames. The row carries the handle Chess.com published, so
  // the email path uses that handle for the picture only.
  const emails = new Set();
  const handleByEmail = new Map();
  for (const payload of payloads || []) {
    for (const row of payload.results || []) {
      const email = String(row.memberEmail || '').trim().toLowerCase();
      const username = String(row.username || '').trim().toLowerCase();
      if (!email) continue;
      emails.add(email);
      if (username) handleByEmail.set(email, username);
    }
  }
  const filters = [];
  const usernameQuery = chessComUsernameQuery([...usernames]);
  if (usernameQuery) filters.push(usernameQuery);
  if (emails.size > 0) filters.push({ email: { $in: [...emails] } });
  const members = filters.length === 0
    ? []
    : await User.find({ $or: filters })
      .select(select)
      .lean()
      .catch(() => []);

  // A bounded refresh keeps existing members' pictures current without a cron of
  // its own, and without hammering Chess.com from a public page.
  // Whoever waited longest goes first. Without the sort the same few members were
  // retried on every request, and a lookup that kept failing held the slots forever,
  // so the rest of the club never got a picture at all.
  const attemptedAt = (member) => (member.chessComAvatarFetchedAt ? new Date(member.chessComAvatarFetchedAt).getTime() : 0);
  const stale = members
    .filter((member) => {
      const fetchedAt = attemptedAt(member);
      // A member with no stored rating is refreshed too, so the ratings row fills in
      // without waiting out the picture's two-week window.
      // A render request retries only a member with no picture whose last look was a
      // while ago; everything else is the nightly pass's job, where there is time.
      const due = !member.chessComAvatarUrl && (Date.now() - fetchedAt) > AVATAR_RETRY_MS;
      // An attempt that failed a moment ago is left alone for an hour rather than
      // blocking the queue: the member keeps their initials until the next try.
      return due && (Date.now() - fetchedAt) > AVATAR_RETRY_MS;
    })
    .sort((a, b) => attemptedAt(a) - attemptedAt(b))
    .slice(0, AVATAR_REFRESH_PER_REQUEST);

  if (stale.length > 0) {
    await Promise.all(stale.map(async (member) => {
      try {
        const handle = String(member.chessComUsername || '').trim()
          || handleByEmail.get(String(member.email || '').trim().toLowerCase())
          || '';
        if (!handle) return;
        // Picture only: the nightly pass carries the ratings, and a slow ratings call
        // must not be able to lose the picture.
        const avatar = await fetchChessComAvatarOnly(handle);
        member.chessComAvatarUrl = avatar || '';
        member.chessComAvatarFetchedAt = new Date();
        await User.updateOne({ _id: member._id }, {
          $set: { chessComAvatarUrl: member.chessComAvatarUrl, chessComAvatarFetchedAt: member.chessComAvatarFetchedAt }
        });
      } catch (_) {
        // A missing or unreachable profile leaves the initials fallback, nothing else.
        // The attempt is still stamped so this member goes to the back of the queue
        // and everybody else gets their turn.
        await User.updateOne({ _id: member._id }, { $set: { chessComAvatarFetchedAt: new Date() } }).catch(() => {});
      }
    }));
  }

  const byUsername = new Map(members.map((member) => [
    String(member.chessComUsername || '').toLowerCase(),
    {
      // The member's own profile picture wins, then the Chess.com face of the account
      // they linked, and only then the initials. The Chess.com picture is used only
      // because the account is linked: a similar display name is not an identity.
      appAvatarUrl: member.profileImage ? memberPhotoUrl(member) : '',
      chessComAvatarUrl: safeAvatarUrl(member.chessComAvatarUrl),
      // One rule for every surface: the app photo, then the stored Chess.com face, then
      // a linked handle the photo route can resolve on demand. All of it is served by
      // our own endpoint, so no page hotlinks Chess.com.
      avatarUrl: memberPhotoUrl(member),
      displayName: member.chessComDisplayName || '',
      name: member.name || '',
      // 'admin' means the club added this username for the member. The member's own
      // page says so, because a mistyped username shows someone else's results.
      usernameSource: usernameSource(member),
      // Current profile ratings. Zero or missing means Chess.com has no rating for that
      // control, and the page then says nothing rather than showing a dash.
      rapidRating: Number(member.chessComRapidRating) || null,
      blitzRating: Number(member.chessComBlitzRating) || null,
      bulletRating: Number(member.chessComBulletRating) || null
    }
  ]));

  // Members linked by email rather than by a stored username are found the same way
  // their standings rows were matched in the first place.
  const byEmail = new Map(members
    .filter((member) => member.email)
    .map((member) => [String(member.email).trim().toLowerCase(), byUsername.get(String(member.chessComUsername || '').toLowerCase())])
    .filter(([, identity]) => Boolean(identity)));

  for (const payload of payloads || []) {
    payload.results = (payload.results || []).map((row) => {
      const identity = byUsername.get(String(row.username || '').trim().toLowerCase())
        || byEmail.get(String(row.memberEmail || '').trim().toLowerCase());
      if (!identity) return row;
      return {
        ...row,
        memberAvatarUrl: identity.avatarUrl,
        memberChessComAvatarUrl: identity.chessComAvatarUrl,
        memberDisplayName: row.memberName || identity.displayName || identity.name || '',
        memberUsernameSource: identity.usernameSource,
        memberRapidRating: identity.rapidRating,
        memberBlitzRating: identity.blitzRating,
        memberBulletRating: identity.bulletRating
      };
    });
    // Rows with no member behind them still get a face from the handle itself.
    let budget = 3;
    for (const payload of payloads || []) {
      const rows = payload.results || [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (row.memberAvatarUrl) continue;
        const handle = String(row.username || '').trim();
        if (!handle) continue;
        const cached = chessComHandleAvatarCache.get(handle.toLowerCase());
        if (!cached && budget <= 0) continue;
        if (!cached) budget -= 1;
        const url = await resolveHandleAvatar(handle);
        if (!url) continue;
        rows[i] = { ...row, memberAvatarUrl: `/api/chesshub/avatar/${encodeURIComponent(handle)}`, memberChessComAvatarUrl: url };
      }
    }
    if (payload.featuredGame) {
      const white = byUsername.get(String(payload.featuredGame.white || '').trim().toLowerCase());
      const black = byUsername.get(String(payload.featuredGame.black || '').trim().toLowerCase());
      payload.featuredGame = {
        ...payload.featuredGame,
        whiteAvatarUrl: white ? white.avatarUrl : '',
        blackAvatarUrl: black ? black.avatarUrl : ''
      };
    }
  }
  return payloads;
};

// Member ids first, then the Chess.com face, so any endpoint that lists players
// returns the same identity: the member's name, their picture and how the username
// got there.
const attachMemberIdentity = async (payload) => {
  const linked = await attachMemberProfileIds(payload);
  const withAvatars = await attachMemberAvatars([linked]);
  return (withAvatars && withAvatars[0]) || linked;
};

// The record of the one-time repair, so the list of members whose flag changed is
// readable without the database. It holds names and Chess.com usernames only, which
// the Hub already shows publicly.
// A repair that writes to members' records: it runs behind the same staff capability as the
// rest of the Chess Hub admin surface. It answered to anyone who knew the address, which meant
// an anonymous call could set the linked flags of every member.
app.get('/api/chesshub/identity-repair', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    return res.json(await repairChessComLinkedFlags());
  } catch (error) {
    return res.status(500).json({ error: 'The repair record could not be read.' });
  }
});

// A Chess.com username can sit on a member without a rating ever being fetched: an
// admin-added username and the flag repair both attach the identity without asking
// Chess.com for stats. Those records hold zero, which reads as "no rating" on the
// member's profile and would make the tournament page's biggest rating gap wrong.
// This fetches the public profile through the same path a member's own connect uses
// and writes it with the same helper. One member failing never stops the rest, and a
// zero never overwrites a rating the member already has (the helper only writes > 0).
const syncMemberChessComRatings = async ({ onlyMissing = false, budget = 25 } = {}) => {
  const query = { chessComUsername: { $nin: ['', null] } };
  if (onlyMissing) {
    query.$or = [
      { chessComRapidRating: { $in: [0, null] } },
      { chessComBlitzRating: { $in: [0, null] } },
      { chessComBulletRating: { $in: [0, null] } }
    ];
  } else {
    query.$or = [
      { chessComLastSyncedAt: null },
      { chessComLastSyncedAt: { $lt: new Date(Date.now() - 20 * 60 * 60 * 1000) } }
    ];
  }
  const limit = Math.max(1, Math.min(60, Number(budget) || 25));
  const candidates = await User.find(query)
    .select('name email chessComUsername chessComRapidRating chessComBlitzRating chessComBulletRating')
    .limit(limit)
    .lean();
  const filled = [];
  const failed = [];
  for (const member of candidates) {
    try {
      const profile = await fetchChessComProfile(member.chessComUsername);
      const user = await User.findById(member._id);
      if (!user) {
        failed.push({ username: member.chessComUsername, error: 'member not found' });
        continue;
      }
      const before = {
        rapid: user.chessComRapidRating || 0,
        blitz: user.chessComBlitzRating || 0,
        bullet: user.chessComBulletRating || 0
      };
      applyChessComIdentity(user, profile, { source: 'backfill', setByEmail: user.email });
      user.chessComLastSyncedAt = new Date();
      await user.save();
      filled.push({
        name: user.name || '',
        username: user.chessComUsername || '',
        before,
        after: {
          rapid: user.chessComRapidRating || 0,
          blitz: user.chessComBlitzRating || 0,
          bullet: user.chessComBulletRating || 0
        }
      });
    } catch (error) {
      failed.push({ username: member.chessComUsername, error: error.message });
    }
  }
  return { ranAt: new Date().toISOString(), candidates: candidates.length, filled, failed };
};

// The three controls are the source of truth and the single chessComRating field is a
// copy of rapid. Records written by a sync that only wrote the controls hold zero
// there, which is what made a rated member read as unrated. This copies rapid over
// without asking Chess.com anything, so it is safe to run on every backfill.
const repairLegacyChessComRating = async () => {
  const candidates = await User.find({
    chessComRapidRating: { $gt: 0 },
    $or: [
      { chessComRating: { $in: [0, null] } },
      { chessComRating: { $exists: false } }
    ]
  }).select('name email chessComUsername chessComRating chessComRapidRating').lean();
  const repaired = [];
  for (const member of candidates) {
    const rapid = Number(member.chessComRapidRating) || 0;
    if (rapid <= 0) continue;
    await User.updateOne({ _id: member._id }, { $set: { chessComRating: rapid } });
    repaired.push({
      name: member.name || '',
      username: member.chessComUsername || '',
      before: Number(member.chessComRating) || 0,
      after: rapid
    });
  }
  return { ranAt: new Date().toISOString(), candidates: candidates.length, repaired };
};

// The record of the ratings fill. Names, Chess.com usernames and ratings only, which
// the Hub already shows publicly.
// The same capability: this one reaches out to Chess.com and writes ratings back, so it is a
// staff action, not a page a stranger can trigger.
app.get('/api/chesshub/ratings-backfill', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const result = await syncMemberChessComRatings({ onlyMissing: true, budget: 40 });
    // The single-value field is a copy of rapid, so repair it in the same pass: the
    // members whose ratings were already filled are exactly the ones it missed.
    result.legacy = await repairLegacyChessComRating();
    clearCache('community_top_players_v1');
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: 'The ratings fill could not run.' });
  }
});

app.get('/api/chesshub', async (req, res) => {
  try {
    // Once per process: members whose id exists but whose linked flag is false would
    // otherwise be skipped by every match below.
    await repairChessComLinkedFlags();
    // Refresh a bounded number of documents on read; everything else serves cached data.
    const writable = await ChessHubTournament.find({ published: true });
    await syncChessHubDocuments(writable, false, 6);
    // Re-read after possible updates.
    const freshDocs = await ChessHubTournament.find({ published: true }).lean();
    const now = new Date();
    const payloads = [];
    for (const doc of freshDocs) {
      payloads.push(await attachMemberProfileIds(serializeChessHubTournament({ ...doc, featuredGame: doc.featuredGame || null })));
    }
    const byStatus = { upcoming: [], live: [], completed: [] };
    for (const payload of payloads) {
      const status = payload.status in byStatus ? payload.status : 'completed';
      (byStatus[status] || byStatus.completed).push(payload);
    }
    const sortByStartDesc = (a, b) => new Date(b.startsAt || 0) - new Date(a.startsAt || 0);
    const upcoming = byStatus.upcoming.sort((a, b) => new Date(a.startsAt || 0) - new Date(b.startsAt || 0));
    const live = byStatus.live.sort(sortByStartDesc);
    const completed = byStatus.completed.sort(sortByStartDesc);
    await attachMemberAvatars(payloads);
    const featuredGames = payloads
      .filter((p) => p.featuredGame)
      .map((p) => ({ ...p.featuredGame, tournamentName: p.name, tournamentSlug: p.slug, timeClass: p.timeClass }));
    // Set on the response itself, immediately before it is sent: the app-level
    // middleware's header was being replaced on this route.
    if (!req.headers.authorization && !req.headers.cookie) {
      res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    }
    return res.json({
      upcoming, live, completed, featuredGames,
      lastUpdated: now.toISOString(),
      // The club plays Thursday to Saturday, so an empty Upcoming tab can still
      // show the next real night instead of nothing.
      nextClubNight: nextClubTournamentNight(now, payloads),
    });
  } catch (err) {
    console.error('Chess Hub list error:', err.message);
    return res.status(500).json({ error: 'Failed to load the Chess Hub.' });
  }
});

// Registered before /:slug — 'admin' is itself a valid single segment and would otherwise
// be swallowed by the detail route.
app.get('/api/chesshub/admin', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const docs = await ChessHubTournament.find().sort({ createdAt: -1 });
    await syncChessHubDocuments(docs, false, 4);
    const payloads = [];
    for (const doc of docs) {
      if (doc.isModified && doc.isModified()) await doc.save().catch(() => {});
      payloads.push(await attachMemberIdentity(serializeChessHubTournament(doc, { includeAdminData: true })));
    }
    return res.json({ tournaments: payloads });
  } catch (err) {
    console.error('Chess Hub admin list error:', err.message);
    return res.status(500).json({ error: 'Failed to load the Chess Hub admin list.' });
  }
});

app.get('/api/chesshub/:slug', async (req, res) => {
  try {
    const query = { slug: String(req.params.slug || '').trim().toLowerCase().replace(/^\//, '') };
    const doc = await ChessHubTournament.findOne(query);
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    // Unpublished tournaments are visible to staff for review only.
    let authEmail = null;
    try {
      const authUser = await getVerifiedRequestUser(req);
      authEmail = String(authUser?.email || '').trim().toLowerCase();
    } catch (_) {}
    let isStaff = Boolean(doc.published) || isAdminEmail(authEmail);
    let staffUser = null;
    if (!isStaff && authEmail) {
      staffUser = await User.findOne({ email: authEmail }).select('role clubRoles').lean().catch(() => null);
      isStaff = userHasCapability(staffUser, 'chesshub.manage');
    }
    if (!isStaff) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    await syncChessHubTournament(doc).catch(() => {});
    if (doc.isModified && doc.isModified()) await doc.save().catch(() => {});
    return res.json(await attachMemberIdentity(serializeChessHubTournament(doc, { includeAdminData: true })));
  } catch (err) {
    console.error('Chess Hub detail error:', err.message);
    return res.status(500).json({ error: 'Failed to load the tournament.' });
  }
});

// Member achievements: derived on read from published tournaments' results so no
// new collection has to be kept in sync (and no XP is touched, per the plan).
// The public profile does not carry an email, so a visitor's page asks for the
// achievements by member id. Same derivation, keyed on the member's own address.
// One-off diagnostic: does this function reach Chess.com at all, and what does the
// player endpoint answer from here? Raw fetch, no wrapper, so the status is the truth.
app.get('/api/chesshub/diag/chesscom/:handle', async (req, res) => {
  const handle = String(req.params.handle || '').trim();
  if (!handle) return res.status(400).json({ error: 'A handle is required.' });
  const url = `https://api.chess.com/pub/player/${encodeURIComponent(handle)}`;
  try {
    const started = Date.now();
    const response = await fetch(url, { headers: { 'User-Agent': 'ZC Chess Club (https://zc-chess-club.vercel.app)' } });
    const body = await response.text();
    let avatar = null;
    try { avatar = JSON.parse(body).avatar || null; } catch (_) {}
    return res.json({ handle, url, status: response.status, ms: Date.now() - started, avatar, bodyStart: body.slice(0, 160) });
  } catch (err) {
    return res.json({ handle, url, error: err.message, name: err.name });
  }
});

// The face of a Chess.com handle that is not linked to a member.
// Chess.com will not let a browser load its member pictures: a request carrying a Referer
// gets a 403, which is why every redirect to images.chesscomfiles.com rendered as a broken
// image. The bytes are fetched here, once, and served from our own origin, so the browser
// only ever talks to us. Only Chess.com's image host is proxied; anything else keeps the
// plain redirect, which also keeps this from becoming a way to fetch arbitrary URLs.
const AVATAR_HOST_ALLOWLIST = ['images.chesscomfiles.com'];
const AVATAR_IMAGE_TTL_MS = 6 * 60 * 60 * 1000;
const AVATAR_IMAGE_CACHE_LIMIT = 120;
const avatarImageCache = new Map();

const isProxyableImageUrl = (value) => {
  try {
    const parsed = new URL(String(value || ''));
    return parsed.protocol === 'https:' &&
      AVATAR_HOST_ALLOWLIST.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
  } catch (_) {
    return false;
  }
};

const sendProxiedImage = async (res, url, cacheControl) => {
  const key = String(url || '');
  if (!isProxyableImageUrl(key)) return false;
  const cached = avatarImageCache.get(key);
  if (cached && Date.now() - cached.at < AVATAR_IMAGE_TTL_MS) {
    res.set({ 'Content-Type': cached.contentType, 'Cache-Control': cacheControl, 'X-Avatar-Source': 'cache' });
    res.send(cached.buffer);
    return true;
  }
  try {
    const upstream = await fetch(key, {
      headers: {
        // A plain, identifiable client: no Referer, which is exactly what Chess.com rejects.
        'User-Agent': 'ZCChessClub/1.0 (+https://zc-chess-club.vercel.app)',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8'
      },
      signal: AbortSignal.timeout(8000)
    });
    if (!upstream.ok) return false;
    const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) return false;
    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) return false;
    avatarImageCache.set(key, { buffer, contentType, at: Date.now() });
    if (avatarImageCache.size > AVATAR_IMAGE_CACHE_LIMIT) {
      const oldest = [...avatarImageCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) avatarImageCache.delete(oldest[0]);
    }
    res.set({ 'Content-Type': contentType, 'Cache-Control': cacheControl, 'X-Avatar-Source': 'origin' });
    res.send(buffer);
    return true;
  } catch (error) {
    return false;
  }
};

app.get('/api/chesshub/avatar/:handle', async (req, res) => {
  const url = await resolveHandleAvatar(req.params.handle);
  if (!url) return res.redirect(302, '/Icons/unknown.png');
  if (await sendProxiedImage(res, url, 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400')) return;
  res.set({ 'Cache-Control': 'public, max-age=3600' });
  return res.redirect(302, '/Icons/unknown.png');
});

app.get('/api/chesshub/member/:id/achievements', async (req, res) => {
  try {
    const id = String(req.params.id || '');
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: 'A member id is required.' });
    const member = await User.findById(id).select('email').lean();
    const email = String((member && member.email) || '').trim().toLowerCase();
    const tournaments = await ChessHubTournament.find({ published: true }).lean();
    return res.json({ achievements: email ? deriveMemberAchievements(tournaments, email) : [] });
  } catch (err) {
    console.error('Chess Hub achievements error:', err.message);
    return res.status(500).json({ error: 'Failed to load achievements.' });
  }
});

app.get('/api/chesshub/achievements/:email', async (req, res) => {
  try {
    const email = String(req.params.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'A member email is required.' });
    const tournaments = await ChessHubTournament.find({ published: true }).lean();
    return res.json({ achievements: deriveMemberAchievements(tournaments, email) });
  } catch (err) {
    console.error('Chess Hub achievements error:', err.message);
    return res.status(500).json({ error: 'Failed to load achievements.' });
  }
});

// --- Chess Hub admin endpoints (register, review, publish) ---
app.post('/api/chesshub/admin/register', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    let urlId = parseTournamentUrlId(req.body?.url);
    if (!urlId) return res.status(400).json({ error: 'Paste a chess.com tournament URL (e.g. https://www.chess.com/tournament/live/arena/...).' });
    // A /play/arena/<id> link, or a bare arena id, carries only the number the published-data
    // API cannot resolve. Rather than send the committee to Chess.com to copy a slug by hand,
    // ask the public API for the forms this club's arenas actually use.
    const playArenaId = parsePlayArenaId(req.body?.url);
    if (playArenaId) {
      const resolved = await resolveArenaSlug(playArenaId).catch(() => '');
      if (!resolved) {
        return res.status(422).json({
          error: playArenaResolutionHelp(playArenaId),
          code: 'PLAY_ARENA_ID_REQUIRES_SLUG',
          arenaId: playArenaId
        });
      }
      urlId = resolved;
    }
    const existing = await ChessHubTournament.findOne({ urlID: urlId });
    if (existing) return res.status(409).json({ error: 'This tournament is already registered in the Chess Hub.', slug: existing.slug });

    const doc = new ChessHubTournament({ urlID: urlId, createdBy: req.authEmail });
    try {
      await syncChessHubTournament(doc, { force: true });
    } catch (err) {
      doc.syncError = err.message || 'Chess.com did not respond. The tournament was saved and will retry.';
    }
    if (!doc.syncedName) {
      return res.status(502).json({ error: doc.syncError || 'Chess.com could not be reached. Please retry shortly.' });
    }
    // Derive a stable slug from the synced name when the tournament itself is not a slug.
    let slug = urlId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    if (await ChessHubTournament.findOne({ slug })) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    }
    doc.slug = slug;
    await doc.save();
    return res.status(201).json(serializeChessHubTournament(doc, { includeAdminData: true }));
  } catch (err) {
    console.error('Chess Hub register error:', err.message);
    return res.status(500).json({ error: 'Failed to register the tournament.' });
  }
});

app.put('/api/chesshub/admin/:slug', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOne({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    const body = req.body || {};
    if (typeof body.nameOverride === 'string') doc.nameOverride = body.nameOverride.trim();
    if (typeof body.description === 'string') doc.description = body.description.trim();
    if (typeof body.timeClassOverride === 'string') doc.timeClassOverride = normalizeTimeClass(body.timeClassOverride);
    if (typeof body.timeControlOverride === 'string') doc.timeControlOverride = body.timeControlOverride.trim();
    if (typeof body.statusOverride === 'string' && ['', 'upcoming', 'live', 'completed', 'unknown'].includes(body.statusOverride)) doc.statusOverride = body.statusOverride;
    if (body.startsAtOverride) {
      const date = new Date(body.startsAtOverride);
      if (Number.isNaN(date.getTime())) return res.status(400).json({ error: 'startsAtOverride is not a valid date.' });
      doc.startsAtOverride = date;
    } else if (body.clearStartsAtOverride) doc.startsAtOverride = undefined;
    if (body.finishesAtOverride) {
      const date = new Date(body.finishesAtOverride);
      if (Number.isNaN(date.getTime())) return res.status(400).json({ error: 'finishesAtOverride is not a valid date.' });
      doc.finishesAtOverride = date;
    } else if (body.clearFinishesAtOverride) doc.finishesAtOverride = undefined;
    await doc.save();
    return res.json(await attachMemberIdentity(serializeChessHubTournament(doc, { includeAdminData: true })));
  } catch (err) {
    console.error('Chess Hub edit error:', err.message);
    return res.status(500).json({ error: 'Failed to save the tournament edits.' });
  }
});

// Fetch Results from Chess.com: builds a standings DRAFT from the Published Data API
// for a completed tournament. It never saves or publishes on its own - it returns the
// draft for the admin to review, edit, and then save through the normal results route.
app.get('/api/chesshub/admin/:slug/fetch-results', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOne({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });

    const result = await fetchTournamentResults(doc.urlID);
    if (result.error) return res.status(502).json({ error: result.error });

    // Matching reuses the same member lookup as manual import, so a username links
    // to a club member exactly once that member's Chess.com account is verified.
    const members = await loadChubMembersByUsername(result.rows.map((row) => row.username));
    const linked = linkResultsToMembers(toDraftResults(result), members);
    const matchedMembers = linked.filter((row) => row.memberEmail).length;

    // The draft is only proposed. Saving is an explicit, separate admin action, and
    // a draft is never written to autoResults, so nothing can surface publicly.
    return res.json({
      slug: doc.slug,
      draft: {
        results: linked,
        standingsText: formatDraftText(result),
        playerCount: result.playerCount,
        matchedMembers,
        entrantCount: result.entrantCount,
        format: result.format,
        formatLabel: result.formatLabel,
        completeness: result.completeness,
        standingsAvailable: result.standingsAvailable,
        placesComplete: result.placesComplete,
        placeBasis: result.placeBasis,
        roundsRead: result.roundsRead,
        roundsTotal: result.roundsTotal,
        groupCount: result.groupCount,
        gamesSeen: result.gamesSeen,
        winners: result.winners,
        winnerBasis: result.winnerBasis,
        warnings: result.warnings,
        unavailable: result.unavailable,
        source: result.fetchedFrom,
        fetchedAt: result.fetchedAt
      },
      // The admin must confirm before any manually edited standings are replaced.
      hasExistingManualResults: Array.isArray(doc.manualResults) && doc.manualResults.length > 0,
      manualResultsUpdatedAt: doc.manualResultsUpdatedAt || null,
      published: Boolean(doc.published)
    });
  } catch (err) {
    console.error('Chess Hub fetch-results error:', err.message);
    return res.status(502).json({ error: 'Chess.com results could not be fetched.' });
  }
});

// Standings import: admin pastes lines like "1. username 12.5". Rows with a
// username matching a linked member's chess.com username get linked automatically.
app.put('/api/chesshub/admin/:slug/results', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOne({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    const body = req.body || {};
    if (typeof body.standingsText === 'string') {
      const rows = parseManualStandingsText(body.standingsText);
      if (rows.length === 0 && body.replaceManual) doc.manualResults = [];
      const members = await loadChubMembersByUsername(rows.map((r) => r.username));
      doc.manualResults = linkResultsToMembers(rows, members);
    } else if (Array.isArray(body.manualResults)) {
      const members = await loadChubMembersByUsername(body.manualResults.map((r) => r.username));
      doc.manualResults = linkResultsToMembers(body.manualResults, members);
    } else if (body.autoFetchDailyResults) {
      // Daily tournaments expose complete standings through the round endpoints;
      // fetch the tournament detail again to get its round list.
      try {
        const response = await fetchChessComTournament(doc.urlID, null);
        const summary = response?.data ? extractTournamentSummary(response.data, new Date()) : null;
        const rows = await fetchChessComDailyTournamentResults(doc.urlID, summary?.rounds || [], fetch);
        const members = await loadChubMembersByUsername(rows.map((r) => r.username));
        doc.manualResults = linkResultsToMembers(rows.map((row) => ({ place: row.place, username: row.username, points: row.points })), members);
        if (summary) {
          doc.syncedName = summary.name || doc.syncedName;
          doc.syncedFinishesAt = summary.finishesAt || doc.syncedFinishesAt;
        }
      } catch (fetchErr) {
        return res.status(502).json({ error: fetchErr.message || 'Chess.com standings could not be fetched.' });
      }
    }
    doc.manualResultsUpdatedAt = new Date();
    await doc.save();
    return res.json(await attachMemberIdentity(serializeChessHubTournament(doc, { includeAdminData: true })));
  } catch (err) {
    console.error('Chess Hub results error:', err.message);
    return res.status(500).json({ error: 'Failed to save the tournament results.' });
  }
});

// Featured-game candidates: scan the linked members who took part in the tournament
// (intersection of chess.com participants and our linked members) through their
// monthly public game archives for the tournament's month window.
app.get('/api/chesshub/admin/:slug/game-candidates', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOne({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    await syncChessHubTournament(doc).catch(() => {});
    const start = new Date(doc.startsAtOverride || doc.syncedStartsAt || Date.now() - 31 * 24 * 3600 * 1000);
    const end = new Date(doc.finishesAtOverride || doc.syncedFinishesAt || Date.now());
    const startsMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const endMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    const months = [];
    for (let cursor = new Date(startsMonth); cursor <= endMonth && months.length < 3; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
      months.push(`${cursor.getUTCFullYear()}/${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    const participantUsernames = new Set([
      ...doc.autoResults.map((r) => String(r.username || '').toLowerCase()),
      ...doc.manualResults.map((r) => String(r.username || '').toLowerCase())
    ].filter(Boolean));
    const members = await loadChubMembersByUsername([...participantUsernames]).catch(() => []);
    const usernames = members.map((m) => m.chessComUsername.toLowerCase());
    const candidates = [];

    // Every archive call is made once per member per month and reused, retried once on a
    // rate limit, and recorded. A failure is a fact the committee can read, not silence:
    // a rate limit and a tournament with no games used to look exactly the same here.
    const archiveCache = new Map();
    const fetchArchive = async (username, ym) => {
      const key = `${username}|${ym}`;
      if (archiveCache.has(key)) return archiveCache.get(key);
      const attempt = async () => fetchChessComEndpoint(`player/${encodeURIComponent(username)}/games/${ym}`);
      let outcome;
      try {
        outcome = await attempt();
      } catch (error) {
        const status = Number(error?.httpStatus) || 0;
        const retryable = status === 429 || status >= 500 || error?.code === 'CHESS_COM_NETWORK_ERROR';
        if (retryable) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          try {
            outcome = await attempt();
          } catch (retryError) {
            outcome = { status: Number(retryError?.httpStatus) || 0, error: retryError };
          }
        } else {
          outcome = { status, error };
        }
      }
      archiveCache.set(key, outcome);
      return outcome;
    };

    const memberReports = [];
    for (const member of members) {
      const username = String(member.chessComUsername || '').toLowerCase();
      if (!username) continue;
      const report = { username, memberName: member.name || '', months: [], matched: 0, archiveGames: 0, ok: false };
      for (const ym of months) {
        const outcome = await fetchArchive(username, ym);
        const archiveGames = Array.isArray(outcome?.data?.games) ? outcome.data.games : [];
        const matched = outcome?.status === 200
          ? extractTournamentGamesFromArchive(outcome.data, doc.urlID)
          : [];
        // One real [Tournament "..."] value from this member's archive for this month, so a
        // zero match can be read against what the matcher accepts instead of guessed at.
        const sampleTournamentHeader = archiveGames
          .map((game) => extractPgnHeader(String(game?.pgn || ''), 'Tournament'))
          .find(Boolean) || '';
        report.months.push({
          month: ym,
          status: Number(outcome?.status) || 0,
          archiveGames: archiveGames.length,
          matched: matched.length,
          sampleTournamentHeader,
          sampleHeaderMatches: matchesTournamentId(sampleTournamentHeader, doc.urlID),
          error: outcome?.error ? String(outcome.error.message || outcome.error).slice(0, 200) : ''
        });
        if (outcome?.status === 200) report.ok = true;
        report.archiveGames += archiveGames.length;
        report.matched += matched.length;
        for (const game of matched) {
          // The same game sits in both players' archives, so the list is deduplicated by
          // the game's own URL before it reaches the committee.
          if (candidates.length < 60 && !candidates.some((existing) => existing.url === game.url)) {
            candidates.push(game);
          }
        }
      }
      memberReports.push(report);
    }

    candidates.sort((a, b) => (b.endTime || 0) - (a.endTime || 0));
    // Suggest the most exciting game so the committee does not have to review
    // all of them. The suggestion is advisory: the admin still picks the featured
    // game explicitly. The scoring runs on the full PGN before the payload is
    // slimmed; only the suggested candidate keeps its PGN so "Feature" can save it.
    // The suggestion is the automatic pick's own rule, so what the committee sees
    // suggested is exactly what the Hub would have featured by itself.
    const autoPick = pickFeaturedGame(candidates);
    const suggestedUrl = autoPick.qualified && autoPick.game ? autoPick.game.url : '';
    const scored = candidates.map((game) => ({ ...game, ...scoreGameCandidate(game) }));
    const list = scored.map(({ pgn, ...rest }) => ({
      ...rest,
      pgnLength: pgn.length,
      ...(suggestedUrl && rest.url === suggestedUrl ? { pgn, suggested: true } : {})
    }));
    // Why the list is empty, in words the committee can act on, instead of a bare
    // "no candidate games found".
    let emptyReason = '';
    if (!list.length) {
      if (!participantUsernames.size) {
        emptyReason = 'This tournament has no stored results yet, so there are no participants to look up.';
      } else if (!usernames.length) {
        emptyReason = `None of the ${participantUsernames.size} participants is linked to a club member with a Chess.com username, so there is no archive to search.`;
      } else if (memberReports.every((report) => report.months.every((month) => month.status !== 200))) {
        const statuses = [...new Set(memberReports.flatMap((report) => report.months.map((month) => month.status)))].join(', ');
        emptyReason = `Every Chess.com archive request failed (HTTP ${statuses || 'unknown'}). That is an upstream problem, not a tournament without games.`;
      } else {
        emptyReason = `The archives were reachable but none of their games belongs to this tournament (id ${doc.urlID}) in ${months.join(', ')}.`;
      }
    }

    return res.json({
      candidates: list,
      usernamesScanned: usernames,
      months,
      autoPickRule: autoPick.rule,
      autoPickSignals: autoPick.signals,
      diagnostics: {
        storedUrlId: doc.urlID || '',
        acceptedIds: tournamentIdForms(doc.urlID),
        participants: participantUsernames.size,
        linkedMembers: usernames.length,
        members: memberReports,
        totalMatched: memberReports.reduce((sum, report) => sum + report.matched, 0),
        emptyReason
      }
    });
  } catch (err) {
    console.error('Chess Hub game candidates error:', err.message);
    return res.status(500).json({ error: 'Failed to search for tournament games.' });
  }
});

// --- Admin: attach a Chess.com username to a club member --------------------------
// Most members never connect their own account, so the club needs to be able to do
// it for them. A mistyped username would put someone else's results on a member's
// record, so every write records who did it, and a username the member connected
// themselves is never replaced without an explicit confirmation.

const memberUsernameSummary = (member) => ({
  id: String(member._id),
  name: member.name || '',
  email: member.email || '',
  chessComUsername: member.chessComUsername || '',
  usernameSource: usernameSource(member),
  setAt: member.chessComUsernameSetAt || null,
  setByEmail: member.chessComUsernameSetByEmail || '',
  displayName: member.chessComDisplayName || '',
  avatarUrl: safeAvatarUrl(member.chessComAvatarUrl),
  initials: initialsOf(member.name || member.email)
});

app.get('/api/admin/chesscom/lookup', requireCapability('members.chesscom'), async (req, res) => {
  try {
    const parsed = normalizeChessComUsername(req.query.username);
    if (!parsed.valid) return res.status(400).json({ error: parsed.reason });
    const profile = await fetchChessComProfile(parsed.username);
    const owner = await User.findOne(chessComUsernameQuery([parsed.username]))
      .select('name email _id')
      .lean()
      .catch(() => null);
    return res.json({
      exists: true,
      username: profile.username,
      displayName: profile.displayName || '',
      avatarUrl: profile.avatarUrl || '',
      profileUrl: profile.profileUrl,
      location: profile.location || '',
      rapidRating: profile.rapidRating || null,
      blitzRating: profile.blitzRating || null,
      bulletRating: profile.bulletRating || null,
      owner: owner ? { id: String(owner._id), name: owner.name || owner.email || '' } : null
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return res.status(404).json({ exists: false, error: 'Chess.com has no player with that username.' });
    }
    return res.status(error.statusCode || 502).json({
      error: error.message || 'Chess.com could not be asked about that username.'
    });
  }
});

app.get('/api/admin/members/search', requireCapability('members.chesscom'), async (req, res) => {
  try {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) return res.json({ members: [] });
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const members = await User.find({
      $or: [{ name: pattern }, { email: pattern }, { chessComUsername: pattern }]
    })
      .select('name email chessComUsername chessComProfileLinked chessComUsernameSetBy chessComUsernameSetByEmail chessComUsernameSetAt chessComAvatarUrl chessComDisplayName')
      .limit(10)
      .lean();
    return res.json({ members: members.map(memberUsernameSummary) });
  } catch (error) {
    return res.status(500).json({ error: 'Members could not be searched.' });
  }
});

app.put('/api/admin/members/:id/chesscom-username', requireCapability('members.chesscom'), async (req, res) => {
  try {
    const memberId = String(req.params.id || '');
    if (!mongoose.isValidObjectId(memberId)) return res.status(400).json({ error: 'A valid member is required.' });
    const member = await User.findById(memberId);
    if (!member) return res.status(404).json({ error: 'Member not found.' });

    const parsed = normalizeChessComUsername(req.body?.username);
    if (!parsed.valid) return res.status(400).json({ error: parsed.reason });

    // One Chess.com account, one member. Case-insensitive, because Chess.com treats
    // usernames that way.
    const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const owner = await User.findOne({
      ...chessComUsernameQuery([parsed.username]),
      _id: { $ne: member._id }
    }).select('name email _id').lean();

    const plan = planUsernameAttach({ target: member, owner });
    if (!plan.ok) {
      return res.status(409).json({
        error: plan.error,
        conflict: Boolean(plan.conflict),
        owner: owner ? { id: String(owner._id), name: owner.name || owner.email || '' } : null
      });
    }

    // Chess.com is asked for the profile so the avatar and display name come along.
    // This is a fetch, not a checkpoint: if Chess.com is down or has no such player,
    // the username still saves and the page falls back to initials. The admin never
    // has to stop and confirm anything.
    const replaced = usernameSource(member) === 'member' ? String(member.chessComUsername || '') : '';
    let profile = null;
    let lookupNote = '';
    try {
      profile = await fetchChessComProfile(parsed.username);
    } catch (error) {
      lookupNote = error.statusCode === 404
        ? 'Chess.com has no player with that username, so no picture was found.'
        : 'Chess.com could not be reached, so no picture was found.';
    }

    // One writer for the id and the flag. When Chess.com had no profile the typed
    // username is still saved, just without the cached picture and ratings.
    applyChessComIdentity(member, {
      username: (profile && profile.username) || parsed.username,
      playerId: profile && profile.playerId,
      displayName: profile && profile.displayName,
      avatarUrl: profile && profile.avatarUrl,
      rapidRating: profile && profile.rapidRating,
      blitzRating: profile && profile.blitzRating,
      bulletRating: profile && profile.bulletRating
    }, { source: 'admin', setByEmail: req.authEmail });
    await member.save();

    return res.json({
      success: true,
      member: memberUsernameSummary(member),
      // A plain record of what happened, shown as one quiet line: it replaces a
      // username the member had linked themselves.
      replacedMemberUsername: replaced,
      note: lookupNote
    });
  } catch (error) {
    console.error('Admin username attach failed:', error.message);
    return res.status(500).json({ error: 'The Chess.com username could not be saved.' });
  }
});

app.delete('/api/admin/members/:id/chesscom-username', requireCapability('members.chesscom'), async (req, res) => {
  try {
    const memberId = String(req.params.id || '');
    if (!mongoose.isValidObjectId(memberId)) return res.status(400).json({ error: 'A valid member is required.' });
    const member = await User.findById(memberId);
    if (!member) return res.status(404).json({ error: 'Member not found.' });

    member.chessComUsername = '';
    member.chessComProfileLinked = false;
    member.chessComUsernameSetBy = '';
    member.chessComUsernameSetByEmail = String(req.authEmail || '').trim().toLowerCase();
    member.chessComUsernameSetAt = new Date();
    member.chessComDisplayName = '';
    member.chessComAvatarUrl = '';
    member.chessComAvatarFetchedAt = null;
    await member.save();

    return res.json({ success: true, member: memberUsernameSummary(member) });
  } catch (error) {
    console.error('Admin username clear failed:', error.message);
    return res.status(500).json({ error: 'The Chess.com username could not be cleared.' });
  }
});

app.put('/api/chesshub/admin/:slug/featured-game', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOne({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    const body = req.body || {};
    if (body.clearFeaturedGame) {
      doc.featuredGame = null;
    } else {
      const pgn = String(body.pgn || '').trim();
      if (!pgn || !/\[(?:Event|White|Result)\s+"/.test(pgn)) {
        return res.status(400).json({ error: 'A valid PGN is required (paste the PGN or send a candidate game).' });
      }
      const candidate = toGameCandidate({ pgn, url: body.url || '' });
      doc.featuredGame = {
        pgn,
        white: body.white || candidate?.white || '',
        black: body.black || candidate?.black || '',
        result: body.result || candidate?.result || '',
        whiteElo: Number(body.whiteElo || candidate?.whiteElo) || undefined,
        blackElo: Number(body.blackElo || candidate?.blackElo) || undefined,
        url: String(body.url || candidate?.url || '').trim(),
        description: String(body.description || '').trim(),
        pickedBy: 'admin',
        pickRule: '',
        pickSignals: [],
        moveCount: null,
        selectedBy: req.authEmail,
        selectedAt: new Date()
      };
    }
    await doc.save();
    return res.json(await attachMemberIdentity(serializeChessHubTournament(doc, { includeAdminData: true })));
  } catch (err) {
    console.error('Chess Hub featured game error:', err.message);
    return res.status(500).json({ error: 'Failed to save the featured game.' });
  }
});

app.put('/api/chesshub/admin/:slug/publish', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOne({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    const wantPublished = req.body?.published !== false;
    // Guard: nothing goes public without a name, and a completed tournament needs
    // reviewed results before the world sees them.
    if (wantPublished) {
      const data = resolvePublicTournamentData(doc);
      if (!data.name) return res.status(400).json({ error: 'The tournament has no name yet; run a sync or set one before publishing.' });
      if (computeHubStatus(doc) === 'completed' && doc.manualResults.length === 0 && doc.autoResults.length === 0) {
        return res.status(400).json({ error: 'Add or import the final results before publishing a completed tournament.' });
      }
    }
    doc.published = wantPublished;
    await doc.save();
    return res.json(await attachMemberIdentity(serializeChessHubTournament(doc, { includeAdminData: true })));
  } catch (err) {
    console.error('Chess Hub publish error:', err.message);
    return res.status(500).json({ error: 'Failed to update the publish state.' });
  }
});

app.delete('/api/chesshub/admin/:slug', requireCapability('chesshub.delete'), async (req, res) => {
  try {
    const doc = await ChessHubTournament.findOneAndDelete({ slug: String(req.params.slug || '').trim().toLowerCase() });
    if (!doc) return res.status(404).json({ error: 'Tournament not found in the Chess Hub.' });
    return res.json({ success: true });
  } catch (err) {
    console.error('Chess Hub delete error:', err.message);
    return res.status(500).json({ error: 'Failed to remove the tournament.' });
  }
});


// --- Automatic discovery: admin review + scheduled scan -----------------------

// Approves a candidate: registers it through the shared path and records the
// decision. Rejecting never touches ChessHubTournament documents.
app.get('/api/chesshub/admin/candidates', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const status = String(req.query.status || 'pending').trim().toLowerCase();
    const filter = status === 'all' ? {} : { reviewStatus: status };
    const docs = await ChessHubDiscoveryCandidate.find(filter)
      .sort({ confidence: -1, lastDiscoveredAt: -1 })
      .limit(200)
      .lean();
    const state = await ChessHubDiscoveryState.findOne({ key: 'discovery' }).lean();
    return res.json({
      candidates: docs.map(serializeCandidate),
      scan: state ? {
        membersFetchedAt: state.membersFetchedAt || null,
        membersTotal: (state.members || []).length,
        membersLinked: (state.members || []).filter((m) => m.linked).length,
        scanCursor: state.scanCursor || '',
        lastScanAt: state.lastScanAt || null,
        lastArchiveScanAt: state.lastArchiveScanAt || null
      } : null
    });
  } catch (err) {
    console.error('Discovery candidates error:', err.message);
    return res.status(500).json({ error: 'Failed to load discovered candidates.' });
  }
});

app.put('/api/chesshub/admin/candidates/:slug/approve', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const candidate = await ChessHubDiscoveryCandidate.findOne({ tournamentSlug: slug });
    if (!candidate) return res.status(404).json({ error: 'Candidate not found.' });

    const result = await registerTournamentFromUrlId(slug, req.authEmail);
    if (!result.tournament) {
      Object.assign(candidate, failedApprovalFields({ error: result.error }));
      await candidate.save();
      return res.status(502).json({ error: candidate.syncError });
    }
    Object.assign(candidate, approvalFields({ registeredSlug: result.tournament.slug, email: req.authEmail, note: req.body?.note }));
    await candidate.save();
    return res.json({
      candidate: serializeCandidate(candidate),
      tournament: await attachMemberIdentity(serializeChessHubTournament(result.tournament, { includeAdminData: true })),
      created: result.created
    });
  } catch (err) {
    console.error('Discovery approve error:', err.message);
    return res.status(500).json({ error: 'Failed to approve the candidate.' });
  }
});

app.put('/api/chesshub/admin/candidates/:slug/reject', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const candidate = await ChessHubDiscoveryCandidate.findOne({ tournamentSlug: slug });
    if (!candidate) return res.status(404).json({ error: 'Candidate not found.' });
    Object.assign(candidate, rejectionFields({ email: req.authEmail, note: req.body?.note }));
    await candidate.save();
    // Rejection only marks the candidate. Any ChessHubTournament that was already
    // registered from it stays published exactly as it was.
    return res.json({ candidate: serializeCandidate(candidate) });
  } catch (err) {
    console.error('Discovery reject error:', err.message);
    return res.status(500).json({ error: 'Failed to reject the candidate.' });
  }
});

// Runs one bounded discovery pass on demand. Same guarantees as the cron route.
app.post('/api/chesshub/admin/discovery/run', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const summary = await discoveryWorker.runScheduledPass();
    await ChessHubDiscoveryState.updateOne({ key: 'discovery' }, { $set: { lastRunAt: new Date(), lastRunSummary: summary } });
    return res.json({ success: true, summary });
  } catch (err) {
    console.error('Discovery run error:', err.message);
    return res.status(500).json({ error: 'Failed to run the discovery pass.' });
  }
});

// --- Automatic results synchronisation --------------------------------------
// Reuses the same fetchTournamentResults the admin button uses. It only ever writes
// autoResults and its status fields: it cannot approve, register, or publish.
const resultsSyncWorker = createResultsSyncWorker({ ChessHubTournament, ChessHubDiscoveryCandidate });

// Admin-triggered historical backfill. Processes the registered backlog oldest-first
// in bounded batches; repeated calls drain it. It only fills autoResults - approval
// and publishing stay manual.
app.post('/api/chesshub/admin/results-backfill', requireCapability('chesshub.manage'), async (req, res) => {
  try {
    const summary = await resultsSyncWorker.runBackfill({
      limit: Number(req.body?.limit) || undefined
    });
    const featuredPicks = await resultsSyncWorker.runFeaturedPickPass({
      limit: Number(req.body?.featuredLimit) || undefined
    });
    return res.json({ success: true, summary, featuredPicks });
  } catch (err) {
    console.error('[ResultsSync] Backfill failed:', err.message);
    return res.status(500).json({ error: 'The results backfill could not run.' });
  }
});

// Vercel Hobby allows one run per day per cron, and Vercel cron is UTC-only. A club
// tournament ends by 23:59 Africa/Cairo, so the pass must land after Cairo midnight.
// Midnight Cairo is 22:00 UTC in winter (+02:00) and 21:00 UTC in summer (+03:00), so
// 22:00 UTC is at or after local midnight in BOTH offsets: one schedule is safe
// year-round and needs no DST special-casing.
// A member's profile picture, served as an image instead of inlined in the Hub payload.
// Inlining it put a base64 photo on every result row and grew /api/chesshub from 75KB to
// 830KB; as a URL the browser fetches each member's picture once and caches it.
app.get('/api/members/:id/photo', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) return res.status(400).end();
    const member = await User.findById(req.params.id).select('profileImage chessComAvatarUrl chessComUsername').lean();
    const raw = String((member && member.profileImage) || '').trim();
    const cacheHeaders = { 'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400' };
    if (!raw) {
      // No picture of their own: the face of the Chess.com account they linked, served
      // through this endpoint so the browser never loads it from Chess.com itself.
      const stored = safeAvatarUrl(member && member.chessComAvatarUrl);
      if (stored && await sendProxiedImage(res, stored, cacheHeaders['Cache-Control'])) return;
      // Nothing stored yet: resolve it now rather than making the member wait for the
      // nightly fill, and keep the answer on the record so the stored copy converges.
      const handle = String((member && member.chessComUsername) || '').trim();
      if (handle) {
        const avatar = await fetchChessComAvatarOnly(handle).catch(() => '');
        if (avatar) {
          // Awaited: a fire-and-forget write is lost when the function returns, which is
          // why the stored copy never converged.
          await User.updateOne({ _id: member._id }, { $set: { chessComAvatarUrl: avatar, chessComAvatarFetchedAt: new Date() } }).catch(() => {});
          if (await sendProxiedImage(res, avatar, cacheHeaders['Cache-Control'])) return;
        }
      }
      // Nothing to show: the site's own placeholder, so a linked account with no picture
      // on Chess.com keeps the circle it had before rather than an empty one.
      res.set({ 'Cache-Control': 'public, max-age=3600' });
      return res.redirect(302, '/Icons/unknown.png');
    }
    const inline = /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i.exec(raw);
    if (inline) {
      res.set('Content-Type', inline[1]);
      res.set('Cache-Control', 'public, max-age=86400');
      return res.send(Buffer.from(inline[2], 'base64'));
    }
    if (/^https:\/\//i.test(raw)) {
      // Their own picture lives wherever they put it; only a Chess.com host is fetched for
      // them, anything else keeps the redirect it always had.
      if (await sendProxiedImage(res, raw, cacheHeaders['Cache-Control'])) return;
      return res.redirect(raw);
    }
    return res.status(404).end();
  } catch (_) {
    return res.status(404).end();
  }
});

// Nightly: fill in the Chess.com face for every linked member who does not have one.
// This runs where there is time to finish, one picture at a time, and never on a page.
const fillChessComAvatars = async ({ limit = 80 } = {}) => {
  const members = await User.find({
    chessComProfileLinked: true,
    $or: [{ chessComAvatarUrl: '' }, { chessComAvatarUrl: null }]
  }).select('email chessComUsername chessComAvatarUrl').limit(limit).lean().catch(() => []);
  let filled = 0;
  for (const member of members) {
    const handle = String(member.chessComUsername || '').trim();
    if (!handle) continue;
    try {
      const avatar = await fetchChessComAvatarOnly(handle);
      await User.updateOne({ _id: member._id }, {
        $set: { chessComAvatarUrl: avatar || '', chessComAvatarFetchedAt: new Date() }
      });
      if (avatar) filled += 1;
    } catch (_) {
      // Try again next night; the member keeps their initials until then.
    }
  }
  return { looked: members.length, filled };
};

app.get('/api/cron/chesshub-results', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  if (!isValidCronSecret(req, cronSecret)) return res.status(401).json({ error: 'Unauthorized cron request' });

  try {
    const summary = await resultsSyncWorker.runScheduledPass();
    // Tournaments whose standings were already synced never re-enter the pass
    // above, so a small second pass gives them a featured game from the same data.
    const featuredPicks = await resultsSyncWorker.runFeaturedPickPass();
    // A username attached by an admin keeps its ratings current from here, instead of
    // freezing at the value it had (or zero) the day it was attached. Bounded, so the
    // pass stays inside the cron's wall time; the rest refresh on later nights.
    const ratings = await syncMemberChessComRatings({ budget: 6 }).catch((err) => ({ error: err.message }));
    // The picture for every linked member who still has none. Same nightly pass, after
    // the ratings, so a member never loses their face to a slow ratings call.
    const avatars = await fillChessComAvatars({ limit: 40 }).catch((err) => ({ error: err.message }));
    return res.json({ success: true, timezone: CLUB_TIME_ZONE, summary, featuredPicks, ratings, avatars });
  } catch (err) {
    console.error('[ResultsSync] Scheduled pass failed:', err.message);
    return res.status(500).json({ error: 'Results sync pass failed.' });
  }
});

// Scheduled invocation. Vercel Cron calls this with the CRON_SECRET bearer token.
// There is deliberately no timer here: the schedule lives in vercel.json.
app.get('/api/cron/chesshub-discovery', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  if (!isValidCronSecret(req, cronSecret)) return res.status(401).json({ error: 'Unauthorized cron request' });

  // The Vercel schedule already targets Thursday-Saturday, but Hobby plans allow
  // only one daily run and Vercel fires in UTC, so the guard decides the day in
  // club-local time (Africa/Cairo, DST-aware) rather than trusting UTC.
  if (!isClubTournamentDay()) {
    return res.json({
      success: true,
      skipped: 'outside_club_schedule',
      timezone: CLUB_TIME_ZONE,
      clubDate: getClubDateKey(),
      clubWeekday: getClubWeekdayName(),
      clubDays: CLUB_TOURNAMENT_DAY_NAMES
    });
  }

  try {
    // The worker owns the single-flight lock, so an overlapping admin pass is
    // reported as skipped rather than scanning the same members twice.
    const summary = await discoveryWorker.runScheduledPass();
    if (!summary.skipped) {
      await ChessHubDiscoveryState.updateOne({ key: 'discovery' }, { $set: { lastRunAt: new Date(), lastRunSummary: summary } });
    }
    return res.json({ success: true, summary });
  } catch (err) {
    console.error('[Discovery] Scheduled pass failed:', err.message);
    return res.status(500).json({ error: 'Discovery pass failed.' });
  }
});

app.get('/api/tournaments/:id/predictions', async (req, res) => {
  try {
    const tournament = isMockId(req.params.id)
      ? getMockTournament(req.params.id)
      : await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (!tournament.predictionsEnabled || tournament.isMock) {
      return res
        .set('Cache-Control', 'private, no-store')
        .json({ enabled: false, matches: [], leaderboard: [], status: tournament.status });
    }

    const auth = await getVerifiedRequestUser(req);
    const authEmail = String(auth?.email || '').trim().toLowerCase();
    // Tournament staff may audit every stored vote: whitelisted admin emails, the
    // prediction admin roles, or anyone on the Organizing Committee.
    const hasOcRole = (auth?.clubRoles || []).some(r => r?.department === 'Tournament Organizing Committee');
    const canAuditVotes = Boolean(auth) && (
      isAdminEmail(authEmail) ||
      ['oc', 'vice_head_oc', 'member_oc'].includes(String(auth.role || '').toLowerCase()) ||
      isPredictionAdminRole(auth?.role) ||
      hasOcRole
    );
    const predictionMatches = getTournamentPredictionMatches(tournament);
    const [matches, leaderboardData] = await Promise.all([
      getTournamentPredictionSummaries(tournament._id, predictionMatches, auth?.email),
      getTournamentPredictionLeaderboard(tournament._id, predictionMatches, authEmail, { includeAllVotes: canAuditVotes })
    ]);
    res
      .set('Cache-Control', 'private, no-store')
      .json({
        enabled: true,
        matches,
        leaderboard: leaderboardData.leaders,
        personal: leaderboardData.personal,
        adminVotes: leaderboardData.adminVotes,
        status: tournament.status
      });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load tournament predictions.' });
  }
});

app.post('/api/tournaments/:id/predictions', predictionRateLimit, async (req, res) => {
  try {
    const auth = await getVerifiedRequestUser(req);
    const voterEmail = auth?.email?.trim().toLowerCase();
    if (!voterEmail) return res.status(401).json({ error: 'Please sign in to cast a prediction.' });

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (!tournament.predictionsEnabled) return res.status(403).json({ error: 'Predictions are currently disabled.' });

    const matchId = String(req.body.matchId || '').trim();
    const match = (tournament.matches || []).find(candidate => String(candidate._id) === matchId);
    if (!match || getOpenPredictionMatches([match]).length === 0) {
      return res.status(409).json({ error: 'Predictions are only open for unresolved matchups with confirmed players.' });
    }
    if (!isTournamentMatchPredictionOpen(tournament, match)) {
      return res.status(409).json({ error: 'Predictions close 15 minutes before the scheduled match.' });
    }

    const requestedWinner = stripStudentIdFromName(req.body.winnerName).trim().toLowerCase();
    const winnerName = [match.white, match.black].find(player =>
      stripStudentIdFromName(player).trim().toLowerCase() === requestedWinner
    );
    if (!winnerName) return res.status(400).json({ error: 'Choose one of the two players in this matchup.' });

    await TournamentPrediction.findOneAndUpdate(
      { tournamentId: tournament._id, matchId, voterEmail },
      { $set: { round: Number(match.round) || 1, winnerName } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );

    const [prediction] = buildPredictionSummaries(
      getTournamentPredictionMatches(tournament, [match]),
      [{ matchId, voterEmail, winnerName, count: 0 }],
      voterEmail
    );
    res.json({ ok: true, prediction });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Your prediction is being saved. Please try again.' });
    }
    res.status(500).json({ error: 'Failed to save prediction.' });
  }
});

app.delete('/api/tournaments/:id/predictions', predictionRateLimit, async (req, res) => {
  try {
    const auth = await getVerifiedRequestUser(req);
    const voterEmail = auth?.email?.trim().toLowerCase();
    if (!voterEmail) return res.status(401).json({ error: 'Please sign in to remove a prediction.' });

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (!tournament.predictionsEnabled) return res.status(403).json({ error: 'Predictions are currently disabled.' });

    const matchId = String(req.body.matchId || '').trim();
    const match = (tournament.matches || []).find(candidate => String(candidate._id) === matchId);
    if (!match || getOpenPredictionMatches([match]).length === 0) {
      return res.status(409).json({ error: 'Predictions are only open for unresolved matchups with confirmed players.' });
    }
    if (!isTournamentMatchPredictionOpen(tournament, match)) {
      return res.status(409).json({ error: 'Predictions close 15 minutes before the scheduled match.' });
    }

    await TournamentPrediction.deleteOne({ tournamentId: tournament._id, matchId, voterEmail });
    const [prediction] = await getTournamentPredictionSummaries(
      tournament._id,
      getTournamentPredictionMatches(tournament, [match]),
      voterEmail
    );
    res.json({ ok: true, prediction });
  } catch (error) {
    res.status(500).json({ error: 'Failed to remove prediction.' });
  }
});

app.patch('/api/tournaments/:id/predictions/settings', async (req, res) => {
  try {
    const auth = await getVerifiedRequestUser(req);
    const email = auth?.email?.trim().toLowerCase();
    if (!email) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });

    // Tournament staff rights come from the shared capability table, not a second list here.
    const user = await User.findOne({ email }).select('role clubRoles');
    if (!userHasCapability(user, 'tournament.manage')) {
      return res.status(403).json({ error: 'You need tournament staff access for this action.', code: 'CAPABILITY_REQUIRED', capability: 'tournament.manage' });
    }
    if (typeof req.body.enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be a boolean.' });
    }

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    tournament.predictionsEnabled = req.body.enabled;
    await tournament.save();
    clearCache('tournaments_all');

    if (tournament.predictionsEnabled) {
      const rounds = Array.from(new Set((tournament.matches || []).map(match => Number(match.round)).filter(Number.isInteger)));
      Promise.resolve().then(async () => {
        for (const round of rounds) {
          await sendPredictionPairingEmails(tournament, round);
        }
      }).catch(error => console.warn('[Tournament Predictions] Could not dispatch pairing emails:', error.message));
    }

    res.json({ ok: true, predictionsEnabled: tournament.predictionsEnabled });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update prediction settings.' });
  }
});

app.get('/api/tournaments/:id/feedback/mine', async (req, res) => {
  try {
    const auth = await getVerifiedRequestUser(req);
    const email = auth?.email?.trim().toLowerCase();
    if (!email) return res.status(401).json({ error: 'Please sign in to access tournament feedback.' });
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (String(tournament.status).toLowerCase() !== 'completed') return res.status(409).json({ error: 'Feedback opens when the tournament is completed.' });
    const registration = (tournament.registrations || []).find(r => r.email?.trim().toLowerCase() === email && String(r.status || '').toLowerCase() !== 'rejected');
    if (!registration) return res.status(403).json({ error: 'Only registered tournament participants can submit feedback.' });
    const feedback = await TournamentFeedback.findOne({ tournamentId: tournament._id, email }).lean();
    res.json(feedback || null);
  } catch (error) {
    res.status(500).json({ error: 'Failed to load feedback.' });
  }
});

app.post('/api/tournaments/:id/feedback', async (req, res) => {
  try {
    const auth = await getVerifiedRequestUser(req);
    const email = auth?.email?.trim().toLowerCase();
    if (!email) return res.status(401).json({ error: 'Please sign in to submit feedback.' });
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (String(tournament.status).toLowerCase() !== 'completed') return res.status(409).json({ error: 'Feedback opens when the tournament is completed.' });
    const registration = (tournament.registrations || []).find(r => r.email?.trim().toLowerCase() === email && String(r.status || '').toLowerCase() !== 'rejected');
    if (!registration) return res.status(403).json({ error: 'Only registered tournament participants can submit feedback.' });

    const allowedContributions = new Set(['highboard', 'organizing', 'media', 'equipment', 'cannot_contribute', 'other']);
    const contributions = Array.isArray(req.body.contributions) ? [...new Set(req.body.contributions)].filter(c => allowedContributions.has(c)) : [];
    const highlightTags = Array.isArray(req.body.highlightTags) ? [...new Set(req.body.highlightTags)].filter(t => typeof t === 'string').slice(0, 10) : [];
    const rating = Number(req.body.rating);
    const otherText = String(req.body.otherText || '').trim();
    const improvements = String(req.body.improvements || '').trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Choose a rating from 1 to 5.' });
    if (contributions.includes('other') && !otherText) return res.status(400).json({ error: 'Please describe your other contribution.' });
    if (otherText.length > 500 || improvements.length > 3000) return res.status(400).json({ error: 'Feedback is too long.' });

    const feedback = await TournamentFeedback.findOneAndUpdate(
      { tournamentId: tournament._id, email },
      { $set: { tournamentTitle: tournament.title, playerName: registration.name, contributions, highlightTags, otherText, rating, improvements, submittedAt: new Date() } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.json({ ok: true, feedback });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save feedback.' });
  }
});

app.get('/api/admin/tournament-feedback', requireCapability('tournament.feedback.view'), async (req, res) => {
  try {
    const auth = await getVerifiedRequestUser(req);
    const email = auth?.email?.trim().toLowerCase();
    if (!email) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    const feedback = await TournamentFeedback.find().sort({ submittedAt: -1 }).lean();
    res.json(feedback);
  } catch (error) {
    res.status(500).json({ error: 'Failed to load tournament feedback.' });
  }
});

// GET: Dedicated endpoint for tournament player availability
app.get('/api/tournaments/:id/players-availability', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const playerNames = new Set();
    const playerEmails = new Set();
    (tournament.playersList || []).forEach(p => { if (p.name) playerNames.add(p.name.trim()); });
    (tournament.registrations || []).forEach(r => {
      if (r.name) playerNames.add(r.name.trim());
      if (r.email) playerEmails.add(r.email.trim().toLowerCase());
    });
    (tournament.matches || []).forEach(m => {
      if (m.white && m.white !== 'TBD' && m.white !== 'BYE') playerNames.add(m.white.trim());
      if (m.black && m.black !== 'TBD' && m.black !== 'BYE') playerNames.add(m.black.trim());
    });

    const userQueries = [];
    if (playerNames.size > 0) {
      userQueries.push({ name: { $in: Array.from(playerNames) } });
    }
    if (playerEmails.size > 0) {
      userQueries.push({ email: { $in: Array.from(playerEmails) } });
    }

    const users = userQueries.length > 0
      ? await User.find({ $or: userQueries }).select('name email availability profileImage')
      : [];

    const playersAvailability = {};
    users.forEach(u => {
      const avail = u.availability || [];
      if (u.name) {
        playersAvailability[u.name.trim()] = avail;
        playersAvailability[u.name.trim().toLowerCase()] = avail;
      }
      if (u.email) {
        playersAvailability[u.email.trim().toLowerCase()] = avail;
      }
    });
    const missingNames = Array.from(playerNames).filter((name) =>
      name && playersAvailability[name] === undefined && playersAvailability[name.toLowerCase()] === undefined);
    const coveredNames = Array.from(playerNames).filter((name) => name && playersAvailability[name] !== undefined);
    for (const [name, avail] of Object.entries(resolveMissingAvailability(users, missingNames, coveredNames))) {
      playersAvailability[name] = avail;
      playersAvailability[name.toLowerCase()] = avail;
    }

    res.json({ playersAvailability });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch tournament player availability' });
  }
});

// GET: fetch all player avatars from registered profiles
app.get('/api/players/avatars', async (req, res) => {
  try {
    const users = await User.find({ profileImage: { $exists: true, $ne: "" } })
      .select('name profileImage');
    const avatarMap = {};
    users.forEach(u => {
      if (u.name) {
        const rawName = String(u.name).trim();
        avatarMap[rawName] = u.profileImage;
        // Rows print the name with the student ID stripped, so the map answers to that
        // form too; the first member wins when two accounts share a name.
        const strippedName = stripStudentIdFromName(rawName);
        if (strippedName && strippedName !== rawName && !avatarMap[strippedName]) {
          avatarMap[strippedName] = u.profileImage;
        }
      }
    });
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600').json({ avatars: avatarMap });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch player avatars" });
  }
});

// PUT: add a player to a tournament
app.put('/api/tournaments/:id/players', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const { name, rating, major, email } = req.body;
    if (!name || rating === undefined || rating === null || rating === '' || !major) {
      return res.status(400).json({ error: "Name, rating, and major are required" });
    }
    
    const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
    if (!tournament) {
      return res.status(404).json({ error: "Tournament not found" });
    }

    const trimmedName = stripStudentIdFromName(name);
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      return res.status(400).json({ error: 'Player names must be between 2 and 120 characters.' });
    }
    const cleanName = trimmedName.toLowerCase();

    // Prevent duplicate player in tournament roster (case-insensitive)
    const isDuplicate = (tournament.playersList || []).some(
      p => (p.name || '').trim().toLowerCase() === cleanName
    );
    if (isDuplicate) {
      return res.status(400).json({ error: `Player "${trimmedName}" is already registered in this tournament.` });
    }

    let eligibleFromRound = getEntrantEligibilityRound(tournament);
    if (eligibleFromRound === null) {
      const byeMatch = (tournament.matches || []).find(
        (m) => String(m?.white || '').trim().toUpperCase() === 'BYE' || String(m?.black || '').trim().toUpperCase() === 'BYE'
      );
      if (byeMatch) {
        eligibleFromRound = Number(byeMatch.round) || 1;
      } else {
        return res.status(409).json({ error: 'This elimination bracket has started. New players can only be added before Round 1 is generated.' });
      }
    }
    const emailCheck = email ? validateEmailAddress(email) : null;
    if (emailCheck && !emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });
    
    if (!tournament.playersList) tournament.playersList = [];
    const numericRating = Number(rating);
    if (!Number.isFinite(numericRating) || numericRating < 0 || numericRating > 4000) {
      return res.status(400).json({ error: 'Rating must be a number between 0 and 4000.' });
    }
    tournament.playersList.push({ name: trimmedName, rating: numericRating, major: String(major).trim(), eligibleFromRound });
    // Keep 'players' count field in sync
    tournament.players = tournament.playersList.length;

    // Link user registration for avatars, availability, and match notifications
    let resolvedEmail = emailCheck?.email || null;
    if (!resolvedEmail && !isMockId(req.params.id)) {
      try {
        const foundUser = await User.findOne({ 
          name: new RegExp(`^${trimmedName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') 
        });
        if (foundUser?.email) resolvedEmail = foundUser.email.trim().toLowerCase();
      } catch (e) {}
    }

    if (resolvedEmail) {
      if (!Array.isArray(tournament.registrations)) tournament.registrations = [];
      const hasReg = tournament.registrations.some(
        r => (r.email || '').trim().toLowerCase() === resolvedEmail
      );
      if (!hasReg) {
        tournament.registrations.push({
          email: resolvedEmail,
          name: trimmedName,
          status: 'Approved'
        });
      }
    }
    
    await tournament.save();
    clearCache('tournaments_all');
    res.json({
      message: eligibleFromRound > 1
        ? `Player added. They become eligible from Round ${eligibleFromRound}; existing pairings are unchanged.`
        : 'Player added successfully!',
      eligibleFromRound,
      data: tournament
    });
  } catch (error) {
    res.status(500).json({ error: 'Server error adding player' });
  }
});

// PUT: add a match result to a tournament
app.put('/api/tournaments/:id/matches', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const { round, white, black, result, matchTime, location } = req.body;
    if (!round || !white || !black || !result) {
      return res.status(400).json({ error: "Round, white, black, and result are required" });
    }
    
    const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
    if (!tournament) {
      return res.status(404).json({ error: "Tournament not found" });
    }
    
    const newMatch = { 
      _id: isMockId(req.params.id) ? new mongoose.Types.ObjectId().toString() : undefined,
      round: Number(round), 
      white: stripStudentIdFromName(white),
      black: stripStudentIdFromName(black),
      result,
      matchTime: matchTime || "",
      location: location || ""
    };
    tournament.matches.push(newMatch);
    await tournament.save();

    // 🔔 Automated pairing alert
    if (!tournament.isMock) {
      notifyTournamentPairings(tournament, [newMatch]).catch(e => console.warn('Pairing alert error:', e.message));
    }

    res.json({ message: "Match result added successfully!", data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error adding match result' });
  }
});

// Helper to determine match winner across single-game, 2-game match, and Armageddon results
const getMatchWinner = (result, white, black) => {
  if (!result || result === "Pending" || result === "1/2-1/2" || result === "1/2 - 1/2" || result === "0.5-0.5" || result === "0-0" || result === "0 - 0") return null;
  const res = String(result).toLowerCase().trim();
  // White wins
  if (
    res === "1-0" || res === "1 - 0" ||
    res.startsWith("1.5 - 0.5") || res.startsWith("1.5-0.5") ||
    res.startsWith("2 - 0") || res.startsWith("2-0") ||
    res.includes("white wins") || res.includes("white won") ||
    res.includes("armageddon: white")
  ) {
    return white;
  }
  // Black wins
  if (
    res === "0-1" || res === "0 - 1" ||
    res.startsWith("0.5 - 1.5") || res.startsWith("0.5-1.5") ||
    res.startsWith("0 - 2") || res.startsWith("0-2") ||
    res.includes("black wins") || res.includes("black won") ||
    res.includes("armageddon: black")
  ) {
    return black;
  }
  return null;
};

const getMatchLoser = (result, white, black) => {
  const winner = getMatchWinner(result, white, black);
  if (!winner) return null;
  return winner === white ? black : white;
};

// PUT: update an existing match result or pairing details
app.put('/api/tournaments/:id/matches/:matchId', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const { result, white, black, matchTime, location } = req.body;
    if (result === undefined && white === undefined && black === undefined && matchTime === undefined && location === undefined) {
      return res.status(400).json({ error: "At least one update field (result, white, black, matchTime, or location) is required" });
    }

    const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const match = tournament.matches.id ? tournament.matches.id(req.params.matchId) : tournament.matches.find(m => String(m._id) === String(req.params.matchId));
    if (!match) return res.status(404).json({ error: "Match not found" });
    const originalPairing = { white: match.white, black: match.black };
    const originalAlertFields = { white: match.white, black: match.black, matchTime: match.matchTime, location: match.location };
    const newlyResolvedPairings = [];

    const isByePlayer = player => String(player || '').trim().toUpperCase() === 'BYE';
    const byeSide = isByePlayer(match.white) ? 'white' : isByePlayer(match.black) ? 'black' : null;
    const isSwissTournament = String(tournament.type || '').toLowerCase().includes('swiss');
    const isKnockoutBye = Boolean(byeSide && !isSwissTournament);
    if (byeSide) {
      const updateSide = white !== undefined ? 'white' : black !== undefined ? 'black' : null;
      const replacementValue = updateSide === 'white' ? white : black;
      const hasOnlyOneSideReplacement = updateSide !== null &&
        !(white !== undefined && black !== undefined) &&
        result === undefined &&
        matchTime === undefined &&
        location === undefined;
      if (!hasOnlyOneSideReplacement) {
        return res.status(400).json({ error: "A BYE match can only update one player at a time" });
      }

      const isCompleted = String(tournament.status || '').toLowerCase() === 'completed';
      if (isCompleted) {
        return res.status(400).json({ error: "A completed tournament's BYE matches cannot be replaced" });
      }
      if (isSwissTournament && updateSide !== byeSide) {
        return res.status(400).json({ error: "Only the BYE slot can be replaced in a Swiss pairing" });
      }

      const expectedByeResult = byeSide === 'black' ? '1-0' : '0-1';
      const normalizedResult = String(match.result || '').replace(/\s/g, '');
      const normalizedResultLower = normalizedResult.toLowerCase();
      if (normalizedResultLower && normalizedResultLower !== 'pending' && normalizedResult !== expectedByeResult) {
        return res.status(400).json({ error: "Only an automatic BYE advance can be replaced" });
      }

      const normalizeNameKey = (val) => String(val || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\s\u00A0]+/g, ' ').trim().toLowerCase();
      const requestedName = String(replacementValue || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\s\u00A0]+/g, ' ').trim();
      const requestedKey = normalizeNameKey(requestedName);
      if (!requestedName || isByePlayer(requestedName) || requestedKey === 'tbd') {
        return res.status(400).json({ error: `Choose a valid player name (received: "${requestedName || 'empty'}")` });
      }
      let replacement =
        (tournament.playersList || []).find(player =>
          normalizeNameKey(typeof player === 'string' ? player : player?.name) === requestedKey
        ) ||
        (tournament.registrations || []).find(reg =>
          normalizeNameKey(reg?.name) === requestedKey
        );
      if (!replacement) {
        if (!Array.isArray(tournament.playersList)) tournament.playersList = [];
        replacement = {
          name: requestedName,
          rating: 1200,
          major: 'General',
          eligibleFromRound: Number(match.round) || 1
        };
        tournament.playersList.push(replacement);
        tournament.players = tournament.playersList.length;
      }

      const replacementName = typeof replacement === 'string'
        ? replacement.trim()
        : String(replacement.name || requestedName).trim();
      const normalizedReplacement = replacementName.toLowerCase();
      const byeOpponent = updateSide === 'white' ? match.black : match.white;
      const normalizedByeOpponent = String(byeOpponent || '').trim().toLowerCase();
      if (normalizedReplacement === normalizedByeOpponent) {
        return res.status(400).json({ error: "A player cannot be paired against themselves" });
      }

      const otherMatches = (tournament.matches || []).filter(existingMatch =>
        String(existingMatch._id) !== String(match._id)
      );
      const isPlayerNameInMatch = (existingMatch, normalizedPlayerName) =>
        [existingMatch.white, existingMatch.black].some(player =>
          String(player || '').trim().toLowerCase() === normalizedPlayerName
        );
      const isPlayerInMatch = existingMatch => isPlayerNameInMatch(existingMatch, normalizedReplacement);
      if (otherMatches.some(existingMatch => Number(existingMatch.round) === Number(match.round) && isPlayerInMatch(existingMatch))) {
        return res.status(400).json({ error: "That player already has a pairing in this round" });
      }

      if (isSwissTournament) {
        const maxRound = (tournament.matches || []).reduce((max, existingMatch) => Math.max(max, Number(existingMatch.round) || 1), 0);
        if (Number(match.round) !== maxRound || byeSide !== 'black') {
          return res.status(400).json({ error: "Only a BYE in the current Swiss round can be replaced" });
        }

        const normalizedByePlayer = String(match.white || '').trim().toLowerCase();
        const hasPlayedBefore = otherMatches.some(existingMatch => {
          if (Number(existingMatch.round) >= Number(match.round)) return false;
          const existingWhite = String(existingMatch.white || '').trim().toLowerCase();
          const existingBlack = String(existingMatch.black || '').trim().toLowerCase();
          return (existingWhite === normalizedByePlayer && existingBlack === normalizedReplacement) ||
            (existingBlack === normalizedByePlayer && existingWhite === normalizedReplacement);
        });
        if (hasPlayedBefore) {
          return res.status(400).json({ error: "Those players have already played each other" });
        }
      } else {
        let feederSlot = null;
        if (tournament.type !== "Double Elimination" && match.round) {
          const currentRoundMatches = (tournament.matches || []).filter(existingMatch =>
            (!existingMatch.bracket || existingMatch.bracket === "upper") &&
            Number(existingMatch.round) === Number(match.round)
          );
          const matchNumber = Number(String(match.matchCode || '').match(/-M(\d+)$/)?.[1]);
          const matchIndex = Number.isInteger(matchNumber) && matchNumber > 0
            ? matchNumber - 1
            : currentRoundMatches.findIndex(existingMatch => String(existingMatch._id) === String(match._id));
          if (matchIndex !== -1) {
            const nextRoundMatches = (tournament.matches || []).filter(existingMatch =>
              (!existingMatch.bracket || existingMatch.bracket === "upper") &&
              Number(existingMatch.round) === Number(match.round) + 1
            );
            const expectedFeederCode = `R${Number(match.round) + 1}-M${Math.floor(matchIndex / 2) + 1}`;
            const targetMatch = nextRoundMatches.find(existingMatch => existingMatch.matchCode === expectedFeederCode) ||
              nextRoundMatches[Math.floor(matchIndex / 2)];
            if (targetMatch && String(targetMatch.result || 'Pending').toLowerCase() === 'pending') {
              feederSlot = {
                matchId: String(targetMatch._id),
                side: matchIndex % 2 === 0 ? 'white' : 'black'
              };
            }
          }
        }

        const replacementAlreadyInBracket = otherMatches.some(existingMatch =>
          ['white', 'black'].some(side =>
            String(existingMatch[side] || '').trim().toLowerCase() === normalizedReplacement &&
            !(feederSlot && String(existingMatch._id) === feederSlot.matchId && side === feederSlot.side)
          )
        );
        if (replacementAlreadyInBracket) {
          return res.status(400).json({ error: "That player already has a match in this knockout tournament" });
        }

        const normalizedByeAdvancePlayer = String((byeSide === 'white' ? match.black : match.white) || '').trim().toLowerCase();
        const byePlayerHasPlayedLater = otherMatches.some(existingMatch =>
          Number(existingMatch.round) > Number(match.round) &&
          isPlayerNameInMatch(existingMatch, normalizedByeAdvancePlayer) &&
          String(existingMatch.result || 'Pending').toLowerCase() !== 'pending'
        );
        if (byePlayerHasPlayedLater) {
          return res.status(400).json({ error: "This BYE has already advanced into a completed match" });
        }
      }

      match[updateSide] = replacementName;
      if (updateSide === byeSide) {
        match.result = "Pending";
      }
    } else {
      if (result !== undefined) match.result = result;
      if (white !== undefined) match.white = stripStudentIdFromName(white);
      if (black !== undefined) match.black = stripStudentIdFromName(black);
      if (matchTime !== undefined) match.matchTime = matchTime;
      if (location !== undefined) match.location = location;
    }

    // Automatically advance the winner to the next round in the knockout bracket tree
    const isDoubleElim = tournament.type === "Double Elimination";
    if (!isDoubleElim && match.round) {
      const currentRound = match.round;
      const nextRound = currentRound + 1;
      const roundMatches = tournament.matches.filter(m => (!m.bracket || m.bracket === "upper") && m.round === currentRound);
      const matchNumber = Number(String(match.matchCode || '').match(/-M(\d+)$/)?.[1]);
      const arrayMatchIndex = roundMatches.findIndex(m => m._id.toString() === match._id.toString());
      const mIdx = isKnockoutBye && Number.isInteger(matchNumber) && matchNumber > 0
        ? matchNumber - 1
        : arrayMatchIndex;

      if (mIdx !== -1) {
        const nextRoundMatches = tournament.matches.filter(m => (!m.bracket || m.bracket === "upper") && m.round === nextRound);
        const targetIdx = Math.floor(mIdx / 2);
        const expectedFeederCode = `R${nextRound}-M${targetIdx + 1}`;
        const targetMatch = isKnockoutBye
          ? nextRoundMatches.find(m => m.matchCode === expectedFeederCode) || nextRoundMatches[targetIdx]
          : nextRoundMatches[targetIdx];

        if (targetMatch) {
          const winner = getMatchWinner(match.result, match.white, match.black);
          const previousTargetPairing = { white: targetMatch.white, black: targetMatch.black };
          const isWhiteSlot = (mIdx % 2 === 0);
          if (winner && winner !== "BYE") {
            if (isWhiteSlot) targetMatch.white = winner;
            else targetMatch.black = winner;
          } else if (!match.result || match.result === "Pending") {
            const placeholder = `Winner of R${currentRound}-M${mIdx + 1}`;
            if (isWhiteSlot) targetMatch.white = placeholder;
            else targetMatch.black = placeholder;
            targetMatch.result = "Pending";
          }

          if (targetMatch.white !== previousTargetPairing.white || targetMatch.black !== previousTargetPairing.black) {
            if (!isMockId(req.params.id)) {
              await TournamentPrediction.deleteMany({
                tournamentId: tournament._id,
                matchId: String(targetMatch._id)
              });
            }
            if (isRealMatchPlayerName(targetMatch.white) && isRealMatchPlayerName(targetMatch.black)) {
              newlyResolvedPairings.push(targetMatch);
            }
          }
        }
      }
    }

    // Check if this match finishes the tournament
    const allMatches = tournament.matches || [];
    const uMax = allMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
    const uLast = allMatches.filter(m => (!m.bracket || m.bracket === "upper") && m.round === uMax);
    const gfMatch = allMatches.find(m => m.bracket === "grand_finals");
    const gfrMatch = allMatches.find(m => m.bracket === "grand_finals_reset");
    const allCompleted = allMatches.every(m => m.result && m.result !== "Pending");

    if (allCompleted) {
      if (!isDoubleElim && uLast.length === 1 && (uMax > 1 || (tournament.playersList && tournament.playersList.length <= 2))) {
        const finalM = uLast[0];
        const winner = getMatchWinner(finalM.result, finalM.white, finalM.black);
        if (winner && winner !== "BYE") {
          tournament.winner = winner;
          tournament.status = "Completed";
        }
      } else if (isDoubleElim) {
        if (gfrMatch && gfrMatch.result && gfrMatch.result !== "Pending") {
          const winner = getMatchWinner(gfrMatch.result, gfrMatch.white, gfrMatch.black);
          if (winner && winner !== "BYE") {
            tournament.winner = winner;
            tournament.status = "Completed";
          }
        } else if (gfMatch && gfMatch.result && getMatchWinner(gfMatch.result, gfMatch.white, gfMatch.black) === gfMatch.white) {
          tournament.winner = gfMatch.white;
          tournament.status = "Completed";
        }
      }

      // 🏆 Dispatch Champion Alert & Emails to all members if winner is crowned
      if (tournament.winner && tournament.winner !== "BYE" && tournament.winner !== "TBD") {
        let runnerUp = null;
        if (!isDoubleElim && uLast.length === 1) {
          runnerUp = getMatchLoser(uLast[0]?.result, uLast[0]?.white, uLast[0]?.black);
        } else if (isDoubleElim) {
          if (gfrMatch && gfrMatch.result) runnerUp = getMatchLoser(gfrMatch.result, gfrMatch.white, gfrMatch.black);
          else if (gfMatch && gfMatch.result) runnerUp = gfMatch.black;
        }

        broadcastWinnerNotification({
          tournamentTitle: tournament.title,
          tournamentType: isDoubleElim ? "Double Elimination Knockout" : "Knockout Championship",
          winnerName: tournament.winner,
          winnerScoreOrPoints: "Grand Finals Champion",
          runnerUpName: runnerUp && runnerUp !== "BYE" ? runnerUp : "Finalist",
          runnerUpScoreOrPoints: "Runner-Up Finalist",
          thirdPlaceName: tournament.podium && tournament.podium[2]?.name ? tournament.podium[2].name : "",
          thirdPlaceScoreOrPoints: tournament.podium && tournament.podium[2]?.points ? `${tournament.podium[2].points} pts` : "3rd Place",
          link: `/tournamentdetails?id=${tournament._id}`
        }).catch(e => console.warn('Knockout winner broadcast error:', e.message));
      }
    }

    if (match.white !== originalPairing.white || match.black !== originalPairing.black) {
      if (!isMockId(req.params.id)) {
        await TournamentPrediction.deleteMany({
          tournamentId: tournament._id,
          matchId: String(match._id)
        });
      }
    }

    // One notice per fixture. A save only announces a board that has never been
    // announced; if the time moves after the notice went out, the players get one
    // correction naming the new time. Either way the pending 15-minute reminder for the
    // old time is dropped, so it cannot fire for a time that no longer exists.
    const pairingIdentity = getPairingIdentity(match);
    const alreadyNotified = await matchAlertAlreadySent(pairingIdentity);
    const noticePlan = planFixtureNotice({
      alreadyNotified,
      previousTime: originalAlertFields.matchTime,
      nextTime: match.matchTime,
      white: match.white,
      black: match.black,
      result: match.result
    });
    if (noticePlan.resetReminder) match.reminderSent15Min = false;

    await tournament.save();

    const pairingNotifications = new Map();
    for (const resolvedMatch of newlyResolvedPairings) pairingNotifications.set(String(resolvedMatch._id), resolvedMatch);
    if (noticePlan.notice === 'alert' && pairingIdentity) {
      pairingNotifications.set(String(match._id), match);
    }
    if (pairingNotifications.size > 0) {
      notifyTournamentPairings(tournament, [...pairingNotifications.values()])
        .catch(e => console.warn('Pairing alert error:', e.message));
    }
    if (noticePlan.notice === 'correction') {
      sendMatchTimeCorrection(tournament, match, originalAlertFields.matchTime)
        .catch(e => console.warn('Match time correction error:', e.message));
    }

    res.json({ message: "Match updated successfully!", data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error updating match' });
  }
});

// POST: Propose or Arbiter-set match schedule and dispatch alerts
app.post('/api/tournaments/:id/matches/:matchId/schedule-notice', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const { 
      senderName, 
      senderEmail, 
      matchTime, 
      isArbiterOverride, 
      arbiterNote, 
      targetPlayerEmail 
    } = req.body;

    if (!matchTime) {
      return res.status(400).json({ error: "matchTime is required" });
    }

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const match = tournament.matches.id(req.params.matchId);
    if (!match) return res.status(404).json({ error: "Match not found" });

    const typeStr = String(tournament.type || '').toLowerCase();
    const isKnockout = typeStr.includes('knockout') || typeStr.includes('elimination');
    if (isKnockout && (!isRealMatchPlayerName(match.white) || !isRealMatchPlayerName(match.black))) {
      return res.status(400).json({ error: "Cannot schedule an unresolved knockout pairing" });
    }

    match.matchTime = matchTime;
    await tournament.save();

    const p1 = match.white;
    const p2 = match.black;
    const seriesDetails = isKnockout ? formatKnockoutSeriesDetails(p1, p2) : '';
    const appUrl = `/tournaments?id=${tournament._id}`;

    // Resolve both players through the shared contact lookup (registrations, exact
    // users, then the tolerant unique-name fallback) instead of recomputing it here.

    const titlePrefix = isArbiterOverride 
      ? `👑 Arbiter Match Order: Round ${match.round}` 
      : `⚔️ Match Schedule Proposed: Round ${match.round}`;

    const messageBody = isArbiterOverride
      ? `👑 Official Tournament Arbiter Notice:\n\nYour Round ${match.round} match (${p1} vs ${p2}) has been officially scheduled by the Tournament Arbiter for:\n📅 ${matchTime}\nLocation: Zewail Chess Club Lounge\n${arbiterNote ? `Arbiter Note: "${arbiterNote}"\n\n` : '\n'}Both competitors must be present at the board on time.`
      : `⚔️ Match Schedule Proposal:\n\n${senderName || 'Your opponent'} proposed playing your Round ${match.round} match on:\n📅 ${matchTime}\nLocation: Zewail Chess Club Lounge\n\nPlease check the tournament page to view or confirm.`;
    const scheduleMessage = `${messageBody}${seriesDetails}`;

    const whiteContact = await findPlayerContact(p1, tournament);
    const blackContact = await findPlayerContact(p2, tournament);
    const whiteEmail = (whiteContact && whiteContact.email) || (p1.includes('@') ? p1.toLowerCase() : null);
    const blackEmail = (blackContact && blackContact.email) || (p2.includes('@') ? p2.toLowerCase() : null);
    const unresolvedPlayers = [
      (isRealMatchPlayerName(p1) && !whiteEmail) ? p1 : null,
      (isRealMatchPlayerName(p2) && !blackEmail) ? p2 : null,
    ].filter(Boolean);

    const recipients = Array.from(new Set([whiteEmail, blackEmail, targetPlayerEmail].filter(Boolean)));

    for (const recipientEmail of recipients) {
      if (!isValidEmail(recipientEmail)) continue;
      await createNotification({
        recipientEmail,
        type: 'tournament_start',
        actorName: isArbiterOverride ? 'Tournament Arbiter' : (senderName || 'Opponent'),
        message: `${titlePrefix}: ${p1} vs ${p2} scheduled for ${matchTime}${seriesDetails}`,
        link: appUrl
      });

      const emailHtml = generateClubEmailHtml({
        title: titlePrefix,
        recipientName: recipientEmail.split('@')[0],
        message: scheduleMessage,
        actionLabel: 'View Match in Tournament Bracket →',
        actionUrl: appUrl,
        senderName: isArbiterOverride ? 'ZC Tournament Arbiter' : (senderName || 'ZC Chess Club'),
        preferenceEmail: recipientEmail
      });

      const recipientUser = await User.findOne({ email: new RegExp(`^${recipientEmail.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') }).select('_id').lean();
      sendUniqueMatchEmail({
        playerId: recipientUser?._id || `email:${recipientEmail.toLowerCase()}`,
        matchId: getPairingIdentity(match),
        emailType: 'schedule_notice',
        to: recipientEmail,
        subject: `[ZC Chess Club] ${titlePrefix}: ${p1} vs ${p2}`,
        html: emailHtml,
        text: scheduleMessage,
        preferenceEmail: recipientEmail
      }).catch(e => console.warn('Match schedule email error:', e.message));
    }

    res.json({
      message: (isArbiterOverride ? "Official schedule set & players notified" : "Schedule proposed & opponent notified")
        + (unresolvedPlayers.length ? ` — but no account could be matched for: ${unresolvedPlayers.map(n => stripStudentIdFromName(n)).join(', ')}. Check their profile name.` : ''),
      matchTime: match.matchTime
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to dispatch match schedule notice" });
  }
});

// POST: Manually dispatch 15-minute match reminder for a specific match
app.post('/api/tournaments/:id/matches/:matchId/send-15min-reminder', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const matchIndex = tournament.matches.findIndex(m => String(m._id) === String(req.params.matchId));
    if (matchIndex === -1) return res.status(404).json({ error: "Match not found" });

    const match = tournament.matches[matchIndex];
    const success = await send15MinuteMatchReminder(tournament, match, matchIndex + 1);
    if (!success) {
      return res.status(400).json({ error: "Cannot send reminder for an unresolved or BYE match" });
    }

    match.reminderSent15Min = true;
    await tournament.save();

    res.json({ message: "⏰ 15-minute game reminder dispatched successfully via Email and In-App notification!", data: match });
  } catch (error) {
    res.status(500).json({ error: "Failed to dispatch reminder" });
  }
});

// DELETE: clear/reset all matches for a tournament (allows restarting bracket)
app.delete('/api/tournaments/:id/matches', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    // The boards are gone, so their pending reminders go with them: nothing is left to
    // remind anybody about, and a re-drawn board is announced as a new board.
    tournament.matches = [];
    tournament.winner = null;
    tournament.status = "Upcoming";
    tournament.predictionEmailNoticeKeys = [];
    tournament.dailyPairingPngNoticeKeys = [];
    await tournament.save();
    await TournamentPrediction.deleteMany({ tournamentId: tournament._id });
    res.json({ message: "Tournament matches reset successfully!", data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error resetting tournament matches' });
  }
});

// POST: generate next round Swiss pairings automatically (FIDE-compliant)
app.post('/api/tournaments/:id/generate-swiss-round', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const allPlayers = tournament.playersList || [];
    const existingMatches = tournament.matches || [];

    // Block if any existing matches are still Pending
    const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
    if (pendingMatches.length > 0) {
      const maxR = Math.max(...existingMatches.map(m => m.round || 1));
      const pendingBoards = pendingMatches.map(m => `${m.white} vs ${m.black}`).slice(0, 3).join(", ");
      const moreCount = pendingMatches.length > 3 ? ` (+ ${pendingMatches.length - 3} more)` : "";
      return res.status(400).json({ 
        error: `Cannot generate next round. There are still ${pendingMatches.length} pending match(es) in Round ${maxR} [${pendingBoards}${moreCount}]. Please record all match results first!` 
      });
    }

    const maxRound = existingMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
    const nextRound = maxRound + 1;
    const players = allPlayers.filter(player => Number(player.eligibleFromRound || 1) <= nextRound);
    const minPlayersRequired = 2;
    if (players.length < minPlayersRequired) {
      return res.status(400).json({ error: `Not enough eligible players for Round ${nextRound}. Currently eligible: ${players.length}` });
    }

    // ---- Enforce planned rounds cap (Swiss only) ----
    if (tournament.rounds && tournament.rounds > 0 && nextRound > tournament.rounds) {
      return res.status(400).json({
        error: `Tournament is complete! All ${tournament.rounds} planned rounds have been played.`
      });
    }

    // ---- Build player stats map (FIDE-style) ----
    const statsMap = {};
    players.forEach(p => {
      statsMap[p.name] = {
        name: p.name,
        rating: p.rating || 1500,
        points: 0,
        colorsPlayed: [],   // 'w' or 'b' per round
        opponents: [],      // names of past opponents
        byeReceived: false  // FIDE: only one bye per player
      };
    });

    // Parse all historical match results (only update active players in statsMap)
    existingMatches.forEach(m => {
      const isWhiteBye = m.black === "BYE";
      const whiteName = (m.white || "").trim().toLowerCase();
      const blackName = (m.black || "").trim().toLowerCase();

      // Find active player keys in statsMap (case-insensitive)
      const whiteKey = Object.keys(statsMap).find(k => k.trim().toLowerCase() === whiteName);
      const blackKey = !isWhiteBye ? Object.keys(statsMap).find(k => k.trim().toLowerCase() === blackName) : null;

      if (isWhiteBye) {
        if (whiteKey) {
          statsMap[whiteKey].points += 1;
          statsMap[whiteKey].byeReceived = true;
        }
        return; // Don't record color or opponent for BYE
      }

      const result = String(m.result || '').trim().toLowerCase();
      const whiteForfeitWin = result === '1-0f' || result === '1 - 0f';
      const blackForfeitWin = result === '0-1f' || result === '0 - 1f';
      const doubleForfeit = result === '0-0' || result === '0 - 0';
      const playedOverTheBoard = !whiteForfeitWin && !blackForfeitWin && !doubleForfeit && result !== 'pending' && result !== '';

      // FIDE treats unplayed rounds as having no opponent or colour history.
      if (playedOverTheBoard) {
        if (whiteKey) {
          statsMap[whiteKey].opponents.push(m.black);
          statsMap[whiteKey].colorsPlayed.push('w');
        }
        if (blackKey) {
          statsMap[blackKey].opponents.push(m.white);
          statsMap[blackKey].colorsPlayed.push('b');
        }
      }

      if (m.result === "1-0" || m.result === "1 - 0" || whiteForfeitWin) {
        if (whiteKey) statsMap[whiteKey].points += 1;
        if (whiteKey && whiteForfeitWin) statsMap[whiteKey].byeReceived = true;
      } else if (m.result === "0-1" || m.result === "0 - 1" || blackForfeitWin) {
        if (blackKey) statsMap[blackKey].points += 1;
        if (blackKey && blackForfeitWin) statsMap[blackKey].byeReceived = true;
      } else if (m.result === "1/2-1/2" || m.result === "½ - ½" || m.result === "Draw") {
        if (whiteKey) statsMap[whiteKey].points += 0.5;
        if (blackKey) statsMap[blackKey].points += 0.5;
      }
    });

    // ---- Helper: determine preferred color for a player ----
    const preferredColor = (player) => {
      const w = player.colorsPlayed.filter(c => c === 'w').length;
      const b = player.colorsPlayed.filter(c => c === 'b').length;
      // If last two colors are the same, must switch
      const last2 = player.colorsPlayed.slice(-2);
      if (last2.length === 2 && last2[0] === last2[1]) {
        return last2[0] === 'w' ? 'b' : 'w'; // Must switch
      }
      if (w > b) return 'b';
      if (b > w) return 'w';
      // Equal: prefer alternating from last color
      const lastColor = player.colorsPlayed[player.colorsPlayed.length - 1];
      return lastColor === 'w' ? 'b' : 'w';
    };

    // ---- Helper: detect if assigning a color would violate three-color-streak rule ----
    const wouldViolateColorStreak = (player, assignedColor) => {
      const last2 = player.colorsPlayed.slice(-2);
      if (last2.length === 2 && last2[0] === last2[1] && last2[0] === assignedColor) {
        return true; // Would create three in a row
      }
      return false;
    };

    // ---- Helper: check if two players can be paired ----
    const canPair = (p1, p2) => {
      if (p1.name === p2.name) return false;
      if (p1.opponents.includes(p2.name)) return false; // Rematch not allowed
      return true;
    };

    // ---- Sort players by points desc, then rating desc ----
    let available = Object.values(statsMap).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return b.rating - a.rating;
    });

    // ---- FIDE BYE Rule: give BYE to lowest-ranked eligible player if odd count ----
    const newMatches = [];
    let byePlayer = null;

    if (available.length % 2 !== 0) {
      // Find the lowest-ranked player who has NOT yet received a BYE
      for (let i = available.length - 1; i >= 0; i--) {
        if (!available[i].byeReceived) {
          byePlayer = available[i];
          available.splice(i, 1);
          break;
        }
      }
      // If all have had a BYE, give to lowest-ranked regardless
      if (!byePlayer) {
        byePlayer = available[available.length - 1];
        available.pop();
      }
    }

    // ---- Dutch System-inspired pairing: pair within score groups ----
    // Group players by points
    const groups = {};
    available.forEach(p => {
      const key = p.points;
      if (!groups[key]) groups[key] = [];
      groups[key].push(p);
    });

    const scoreGroupsSorted = Object.keys(groups).map(Number).sort((a, b) => b - a);
    
    const paired = new Set();
    const unpaired = [];

    for (const score of scoreGroupsSorted) {
      const group = groups[score];
      const toProcess = [...unpaired, ...group];
      unpaired.length = 0;

      // Try to pair within group (floaters from higher group pair with top of this group)
      for (let i = 0; i < toProcess.length; i++) {
        if (paired.has(toProcess[i].name)) continue;
        let partnered = false;
        for (let j = i + 1; j < toProcess.length; j++) {
          if (paired.has(toProcess[j].name)) continue;
          if (canPair(toProcess[i], toProcess[j])) {
            // Helper: assign colors with strict FIDE streak constraint enforcement
            const assignColorsStrict = (playerA, playerB) => {
              const aCannotWhite = wouldViolateColorStreak(playerA, 'w');
              const aCannotBlack = wouldViolateColorStreak(playerA, 'b');
              const bCannotWhite = wouldViolateColorStreak(playerB, 'w');
              const bCannotBlack = wouldViolateColorStreak(playerB, 'b');

              // Hard constraint checks first:
              if (aCannotWhite && !bCannotWhite && !aCannotBlack) {
                return { white: playerB.name, black: playerA.name };
              }
              if (bCannotWhite && !aCannotWhite && !bCannotBlack) {
                return { white: playerA.name, black: playerB.name };
              }
              if (aCannotBlack && !bCannotBlack && !aCannotWhite) {
                return { white: playerA.name, black: playerB.name };
              }
              if (bCannotBlack && !aCannotBlack && !bCannotWhite) {
                return { white: playerB.name, black: playerA.name };
              }

              // Standard preference logic
              const prefA = preferredColor(playerA);
              const prefB = preferredColor(playerB);

              if (prefA === 'w' && prefB !== 'w') {
                return { white: playerA.name, black: playerB.name };
              }
              if (prefB === 'w' && prefA !== 'w') {
                return { white: playerB.name, black: playerA.name };
              }
              if (prefA === 'w' && prefB === 'w') {
                // Both want white: higher rated gets white if no violation
                const aHigher = playerA.rating >= playerB.rating;
                return aHigher
                  ? { white: playerA.name, black: playerB.name }
                  : { white: playerB.name, black: playerA.name };
              }
              // Both want black: lower rated gets black; higher rated gets white
              const aHigher = playerA.rating >= playerB.rating;
              return aHigher
                ? { white: playerA.name, black: playerB.name }
                : { white: playerB.name, black: playerA.name };
            };

            const assigned = assignColorsStrict(toProcess[i], toProcess[j]);
            let white = assigned.white;
            let black = assigned.black;

            newMatches.push({ round: nextRound, white, black, result: "Pending" });
            paired.add(toProcess[i].name);
            paired.add(toProcess[j].name);
            partnered = true;
            break;
          }
        }
        if (!partnered) {
          // Float down to next score group
          unpaired.push(toProcess[i]);
        }
      }
    }

    // Handle any remaining unpaired players (last resort: ignore rematch restriction)
    // FIDE: color streak constraint is still a hard rule even in last-resort pairings
    const remainingPlayers = unpaired.filter(p => !paired.has(p.name));
    for (let i = 0; i + 1 < remainingPlayers.length; i += 2) {
      const p1 = remainingPlayers[i];
      const p2 = remainingPlayers[i + 1];
      const p1Pref = preferredColor(p1);
      const p2Pref = preferredColor(p2);

      let white, black;
      // Initial assignment based on color preference
      if (p1Pref === 'w') {
        white = p1.name; black = p2.name;
      } else {
        white = p2.name; black = p1.name;
      }

      // Override if hard FIDE streak constraint is violated
      const whitePlayer = white === p1.name ? p1 : p2;
      const blackPlayer = black === p1.name ? p1 : p2;
      if (wouldViolateColorStreak(whitePlayer, 'w') || wouldViolateColorStreak(blackPlayer, 'b')) {
        // Reverse colors to fix the violation
        const temp = white;
        white = black;
        black = temp;
      }

      newMatches.push({ round: nextRound, white, black, result: "Pending" });
    }

    // ---- Add BYE match (BYE player gets 1 point automatically) ----
    if (byePlayer) {
      newMatches.push({
        round: nextRound,
        white: byePlayer.name,
        black: "BYE",
        result: "1-0" // FIDE: BYE counts as a full-point win
      });
    }

    tournament.matches.push(...newMatches);
    await tournament.save();

    // 🔔 Automated tournament match pairing alert dispatch
    if (!tournament.isMock) {
      notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Pairing alert error:', e.message));
    }

    const byeMsg = byePlayer ? ` Player "${byePlayer.name}" receives a BYE (+1 pt).` : '';
    res.json({ message: `Round ${nextRound} FIDE Swiss pairings generated successfully!${byeMsg}`, data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error generating Swiss pairings' });
  }
});


// Helper to determine match winner across single-game, 2-game match, and Armageddon results
const getKnockoutSeedOrder = (size) => {
  let roundsCount = Math.log2(size) - 1;
  let order = [1, 2];
  for (let r = 0; r < roundsCount; r++) {
    const nextOrder = [];
    const sum = (order.length * 2) + 1;
    for (let j = 0; j < order.length; j++) {
      nextOrder.push(order[j]);
      nextOrder.push(sum - order[j]);
    }
    order = nextOrder;
  }
  return order;
};

// POST: generate initial or subsequent Knockout round pairings automatically
app.post('/api/tournaments/:id/generate-knockout-round', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const { shuffle } = req.body;
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const existingMatches = tournament.matches || [];
    
    // CASE 1: Initialize Round 1 Bracket
    if (existingMatches.length === 0) {
      const players = tournament.playersList || [];
      if (players.length < 2) {
        return res.status(400).json({ error: "At least 2 players are required to generate a bracket." });
      }

      let list = [...players];
      if (shuffle) {
        // Fisher-Yates Shuffle
        for (let i = list.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [list[i], list[j]] = [list[j], list[i]];
        }
      } else {
        // Seeded by Rating
        list.sort((a, b) => (b.rating || 1500) - (a.rating || 1500));
      }

      // Bracket size is next power of 2 >= n (minimum 2)
      const n = list.length;
      let bracketSize = 2;
      while (bracketSize < n) {
        bracketSize *= 2;
      }

      const isDoubleElim = tournament.type === "Double Elimination";
      const totalRounds = Math.log2(bracketSize);
      const bracketOrder = getKnockoutSeedOrder(bracketSize);
      const newMatches = [];
      const matchCount = bracketSize / 2;

      // 1. Generate Round 1 matches
      const round1Matches = [];
      for (let i = 0; i < matchCount; i++) {
        const seedA = bracketOrder[i * 2];
        const seedB = bracketOrder[i * 2 + 1];
        const playerA = seedA <= n ? list[seedA - 1].name : "BYE";
        const playerB = seedB <= n ? list[seedB - 1].name : "BYE";

        let result = "Pending";
        if (playerA === "BYE" && playerB !== "BYE") {
          result = "0-1"; // Automatic bye win for Black
        } else if (playerB === "BYE" && playerA !== "BYE") {
          result = "1-0"; // Automatic bye win for White
        }

        const mObj = {
          round: 1,
          white: playerA,
          black: playerB,
          bracket: isDoubleElim ? "upper" : undefined,
          result: result
        };
        round1Matches.push(mObj);
      }
      newMatches.push(...round1Matches);

      // 2. Pre-generate all subsequent rounds (Round 2 through Finals) for Single Elimination
      // so the complete Challonge elimination tree is immediately visible from the start!
      if (!isDoubleElim && totalRounds > 1) {
        let prevMatches = round1Matches;
        for (let r = 2; r <= totalRounds; r++) {
          const currCount = prevMatches.length / 2;
          const currMatches = [];
          for (let i = 0; i < currCount; i++) {
            const feeder1 = prevMatches[i * 2];
            const feeder2 = prevMatches[i * 2 + 1];

            const feeder1Winner = getMatchWinner(feeder1.result, feeder1.white, feeder1.black);
            const feeder2Winner = getMatchWinner(feeder2.result, feeder2.white, feeder2.black);

            const whiteName = (feeder1Winner && feeder1Winner !== "BYE") 
              ? feeder1Winner 
              : `Winner of R${r - 1}-M${i * 2 + 1}`;
            
            const blackName = (feeder2Winner && feeder2Winner !== "BYE") 
              ? feeder2Winner 
              : `Winner of R${r - 1}-M${i * 2 + 2}`;

            currMatches.push({
              round: r,
              white: whiteName,
              black: blackName,
              bracket: "upper",
              result: "Pending"
            });
          }
          newMatches.push(...currMatches);
          prevMatches = currMatches;
        }
      }

      tournament.matches.push(...newMatches);
      await tournament.save();

      // 🔔 Automated knockout pairing alerts
      notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Knockout pairing alert error:', e.message));

      return res.json({ message: "Knockout tournament tree generated successfully!", data: tournament });
    }

    // CASE 2: Advance to Next Round (Round 2, 3, etc.)
    // For single elimination, if the tree was already pre-generated, verify feeder progression
    if (tournament.type !== "Double Elimination") {
      const allM = tournament.matches || [];
      const uMax = allM.reduce((max, m) => Math.max(max, m.round || 1), 0);
      const uLast = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === uMax);
      
      if (uLast.length === 1 && uLast[0].result && uLast[0].result !== "Pending") {
        const finalWinner = getMatchWinner(uLast[0].result, uLast[0].white, uLast[0].black);
        if (finalWinner && tournament.winner !== finalWinner) {
          tournament.winner = finalWinner;
          tournament.status = "Completed";
          await tournament.save();
        }
        return res.status(400).json({ error: "The tournament is already completed! The Grand Finals match is finished.", winner: finalWinner });
      }

      // If matches exist across multiple rounds, check if all pending feeder slots can be refreshed
      let updatedCount = 0;
      for (let r = 1; r < uMax; r++) {
        const currRMatches = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === r);
        const nextRMatches = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === r + 1);

        currRMatches.forEach((m, mIdx) => {
          if (m.result && m.result !== "Pending") {
            const winner = getMatchWinner(m.result, m.white, m.black);
            const targetIdx = Math.floor(mIdx / 2);
            const targetMatch = nextRMatches[targetIdx];
            if (targetMatch && winner && winner !== "BYE") {
              if (mIdx % 2 === 0 && targetMatch.white !== winner) {
                targetMatch.white = winner;
                updatedCount++;
              } else if (mIdx % 2 === 1 && targetMatch.black !== winner) {
                targetMatch.black = winner;
                updatedCount++;
              }
            }
          }
        });
      }

      if (updatedCount > 0) {
        await tournament.save();
        return res.json({ message: "Tournament bracket matchups updated successfully!", data: tournament });
      }

      const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
      if (pendingMatches.length > 0) {
        return res.status(400).json({ 
          error: `Cannot advance further. There are still ${pendingMatches.length} pending match(es) waiting to be scored.` 
        });
      }
      return res.json({ message: "Tournament bracket tree is fully generated and up to date!", data: tournament });
    }

    // Check if any existing matches are still Pending
    const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
    if (pendingMatches.length > 0) {
      return res.status(400).json({ 
        error: `Cannot generate next round. There are still ${pendingMatches.length} pending match(es) in the current round.` 
      });
    }

    const isDoubleElim = tournament.type === "Double Elimination";
    const newMatches = [];

    const upperMatches = existingMatches.filter(m => !m.bracket || m.bracket === "upper");
    const lowerMatches = existingMatches.filter(m => m.bracket === "lower");
    const gfMatches = existingMatches.filter(m => m.bracket === "grand_finals");
    const gfrMatches = existingMatches.filter(m => m.bracket === "grand_finals_reset");

    const uMax = upperMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
    const lMax = lowerMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);

    const uLast = upperMatches.filter(m => m.round === uMax);
    const lLast = lowerMatches.filter(m => m.round === lMax);

    const getWinners = (matches) => matches.map(m => getMatchWinner(m.result, m.white, m.black) || m.white);
    const getLosers = (matches) => matches.map(m => getMatchLoser(m.result, m.white, m.black) || m.black);

    // Handle Grand Finals completion
    if (isDoubleElim && gfMatches.length > 0) {
       if (gfrMatches.length > 0) {
         return res.status(400).json({ error: "The tournament is fully completed! Grand Finals Reset is finished." });
       }
       const gf = gfMatches[0];
       // Did the lower bracket winner (black) win?
       if (getMatchWinner(gf.result, gf.white, gf.black) === gf.black) {
         newMatches.push({ round: 1, white: gf.white, black: gf.black, bracket: "grand_finals_reset", result: "Pending" });
         tournament.matches.push(...newMatches);
         await tournament.save();
         return res.json({ message: "Grand Finals Reset generated!", data: tournament });
       } else {
         return res.status(400).json({ error: "The tournament is fully completed! Upper Bracket Champion won the Grand Finals." });
       }
    }

    if (!isDoubleElim && uLast.length === 1) {
       const finalWinner = getWinners(uLast)[0];
       if (finalWinner && tournament.winner !== finalWinner) {
         tournament.winner = finalWinner;
         tournament.status = "Completed";
         await tournament.save();
       }
       return res.status(400).json({ error: "The tournament is already completed! The Grand Finals match is finished.", winner: finalWinner });
    }

    // Double Elim: Are we ready for Grand Finals?
    // Upper must have 1 winner. Lower must have 1 winner AND have played the max possible rounds.
    const expectedMaxLowerRounds = Math.max(1, 2 * uMax - 2);
    if (isDoubleElim && uLast.length === 1 && lMax === expectedMaxLowerRounds && lLast.length === 1) {
       const upperWinner = getWinners(uLast)[0];
       const lowerWinner = getWinners(lLast)[0];
       newMatches.push({ round: 1, white: upperWinner, black: lowerWinner, bracket: "grand_finals", result: "Pending" });
       tournament.matches.push(...newMatches);
       await tournament.save();
       return res.json({ message: "Grand Finals generated!", data: tournament });
    }

    // Otherwise, advance brackets
    let generatedSomething = false;

    // Advance Upper Bracket
    if (uLast.length > 1) {
      const uWinners = getWinners(uLast);
      const nextU = uMax + 1;
      const wCount = uWinners.length;
      const halfW = Math.floor(wCount / 2);
      for (let i = 0; i < halfW; i++) {
        newMatches.push({ 
          round: nextU, 
          white: uWinners[i * 2], 
          black: uWinners[i * 2 + 1], 
          bracket: isDoubleElim ? "upper" : undefined, 
          result: "Pending" 
        });
      }
      if (wCount % 2 !== 0) {
        newMatches.push({ 
          round: nextU, 
          white: uWinners[wCount - 1], 
          black: "BYE", 
          bracket: isDoubleElim ? "upper" : undefined, 
          result: "1-0" 
        });
      }
      generatedSomething = true;
    }

    // Advance Lower Bracket (Double Elim only)
    if (isDoubleElim) {
      const nextL = lMax + 1;
      
      // Determine if nextL requires upper bracket losers
      let dropInUpperRound = null;
      if (nextL === 1) {
        dropInUpperRound = 1;
      } else if (nextL % 2 === 0) {
        dropInUpperRound = (nextL + 2) / 2;
      }

      if (dropInUpperRound) {
        // Drop-in round: Lower bracket survivors vs Upper bracket losers
        // Make sure Upper round `dropInUpperRound` is completed!
        if (uMax >= dropInUpperRound) {
           const dropMatches = upperMatches.filter(m => m.round === dropInUpperRound);
           const drops = getLosers(dropMatches).filter(p => p !== "BYE"); // ignore byes
           const survivors = lMax > 0 ? getWinners(lLast) : [];
           
           let pool = nextL === 1 ? drops : [...survivors, ...drops];
           
           if (pool.length > 0) {
             const half = Math.floor(pool.length / 2);
             for (let i = 0; i < half; i++) {
               newMatches.push({ round: nextL, white: pool[i], black: pool[pool.length - 1 - i], bracket: "lower", result: "Pending" });
             }
             if (pool.length % 2 !== 0) {
               newMatches.push({ round: nextL, white: pool[half], black: "BYE", bracket: "lower", result: "1-0" });
             }
             generatedSomething = true;
           }
        }
      } else {
        // Normal lower round: survivors play each other
        if (lMax > 0 && lLast.length > 1) { 
           const survivors = getWinners(lLast);
           const half = Math.floor(survivors.length / 2);
           for (let i = 0; i < half; i++) {
             newMatches.push({ round: nextL, white: survivors[i * 2], black: survivors[i * 2 + 1], bracket: "lower", result: "Pending" });
           }
           if (survivors.length % 2 !== 0) {
             newMatches.push({ round: nextL, white: survivors[survivors.length - 1], black: "BYE", bracket: "lower", result: "1-0" });
           }
           generatedSomething = true;
        }
      }
    }

    if (!generatedSomething) {
       return res.status(400).json({ error: "Cannot generate matches at this time. Wait for more matches to finish." });
    }

    tournament.matches.push(...newMatches);
    await tournament.save();

    // 🔔 Automated knockout pairing alerts
    notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Knockout pairing alert error:', e.message));

    return res.json({ message: "Next Knockout round(s) generated successfully!", data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error generating next Knockout round' });
  }
});

// DELETE: rollback the last generated round of matches (Swiss or Knockout)
app.delete('/api/tournaments/:id/rounds/last', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const matches = tournament.matches || [];
    if (matches.length === 0) {
      return res.status(400).json({ error: "No rounds to rollback." });
    }

    // Find highest round number
    const maxRound = matches.reduce((max, m) => Math.max(max, m.round || 1), 0);

    // Remove all matches belonging to the highest round
    const removedMatchIds = matches
      .filter(match => Number(match.round) === maxRound)
      .map(match => String(match._id));
    tournament.matches = matches.filter(m => m.round !== maxRound);
    tournament.predictionEmailNoticeKeys = (tournament.predictionEmailNoticeKeys || [])
      .filter(key => !String(key).startsWith(`${maxRound}:`));
    await tournament.save();
    if (removedMatchIds.length > 0) {
      await TournamentPrediction.deleteMany({
        tournamentId: tournament._id,
        matchId: { $in: removedMatchIds }
      });
    }

    res.json({ message: `Successfully rolled back Round ${maxRound}!`, data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error rolling back round' });
  }
});

// DELETE: remove a player from the tournament
app.delete('/api/tournaments/:id/players/:playerName', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const normalizePlayerKey = (val) => String(val || "").replace(/\s+/g, " ").trim().toLowerCase();
    // Express already decodes path params, but accept the raw form too so a still-encoded
    // name (or one containing a literal %) can never silently mismatch.
    const targetNames = new Set();
    [req.params.playerName || "", req.query.name || ""].forEach((raw) => {
      targetNames.add(normalizePlayerKey(raw));
      try {
        targetNames.add(normalizePlayerKey(decodeURIComponent(raw)));
      } catch (e) {
        // Malformed percent-encoding: the raw form is already registered above.
      }
    });
    const target = req.params.playerName || "";
    const isTargetName = (val) => targetNames.has(normalizePlayerKey(val)) || namesMatch(val, target);

    // 1. Remove from playersList (case-insensitive, whitespace-normalized)
    const initialPlayersList = tournament.playersList || [];
    const initialPlayersListLen = initialPlayersList.length;
    tournament.playersList = initialPlayersList.filter(
      p => !isTargetName(typeof p === 'string' ? p : p?.name)
    );
    const removedPlayerRows = initialPlayersListLen - tournament.playersList.length;

    // 2. Remove from registrations (case-insensitive by name or email)
    const initialRegistrationsLen = (tournament.registrations || []).length;
    tournament.registrations = (tournament.registrations || []).filter(
      r => !isTargetName(r?.name) && !isTargetName(r?.email)
    );
    const removedRegistrationRows = initialRegistrationsLen - tournament.registrations.length;

    // Never report a removal that did not happen: this used to answer "Successfully
    // removed player ..." even when the filters above matched nothing.
    if (removedPlayerRows === 0 && removedRegistrationRows === 0) {
      // Report the stored name instead of leaving the admin to guess why nothing matched.
      // Staff-only: this route already requires tournament staff.
      const roster = (initialPlayersList || []).map((p) => (typeof p === 'string' ? p : p?.name));
      const closest = findClosestName(roster, req.params.playerName);
      return res.status(404).json({
        error: 'No player matching "' + req.params.playerName + '" is registered in this tournament.'
          + (closest ? ' The saved name is "' + closest + '". Reload and try again.' : ' The list may be out of date — reload and try again.'),
        closestMatch: closest,
        requestedName: req.params.playerName,
        rosterNames: roster
      });
    }

    // Remember who was removed. The GET below rebuilds roster rows from registrations, so
    // this is what stops a removed player reappearing with a different name spelling.
    const removedDisplayNames = initialPlayersList
      .map(p => (typeof p === 'string' ? p : p?.name))
      .filter(name => name && isTargetName(name));
    const tombstones = [...new Set([...(tournament.removedPlayers || []), ...removedDisplayNames])];
    tournament.removedPlayers = tombstones;

    // 3. Keep player count in sync
    tournament.players = tournament.playersList.length;
    
    
    // 4. Clean up pending matches involving the removed player in the current round
    const matches = tournament.matches || [];
    const maxRound = matches.reduce((max, m) => Math.max(max, m.round || 1), 0);
    tournament.matches = matches.filter(m => {
      const isTargetWhite = isTargetName(m.white);
      const isTargetBlack = isTargetName(m.black);

      if (!isTargetWhite && !isTargetBlack) return true;

      // Keep past finished matches intact for tournament history and tiebreaks
      if (m.round < maxRound && m.result && m.result !== "Pending") {
        return true;
      }

      // If removed player had a BYE, discard that match
      if (isTargetWhite && m.black === "BYE") {
        return false;
      }

      // If it is a pending match in the current round, award forfeit win to attending opponent
      if (!m.result || m.result === "Pending") {
        if (isTargetWhite) {
          m.result = "0-1";
          return true;
        } else if (isTargetBlack) {
          m.result = "1-0";
          return true;
        }
      }

      return true;
    });

    // Clear server cache so frontend updates immediately. 'tournaments' was a dead key:
    // the tournaments list is cached as 'tournaments_all', so removals stayed on screen.
    clearCache('tournaments_all');
    clearCache('tournament_live');

    await tournament.save();
    res.json({ message: `Successfully removed player ${req.params.playerName}!`, data: tournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error removing player' });
  }
});

// PUT: update application status and corresponding user role
app.put('/api/applications/:id/status', requireCapability('applications.review'), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['Accepted', 'Rejected'].includes(status)) {
      return res.status(400).json({ error: "Invalid status value. Must be Accepted or Rejected." });
    }
    
    const updatedApp = await Application.findByIdAndUpdate(
      req.params.id,
      { status },
      { returnDocument: 'after' }
    );
    
    if (!updatedApp) {
      return res.status(404).json({ error: "Application not found" });
    }
    
    // Update user role & add to clubRoles if application accepted
    if (status === 'Accepted') {
      const userDoc = await User.findOne({ email: updatedApp.email });
      if (userDoc) {
        let appDept = updatedApp.department || 'General Committee';
        let appPos = updatedApp.roleTitle || 'Member';

        if (appDept.includes('OC') || appDept.includes('Organizing')) appDept = 'Tournament Organizing Committee';
        else if (appDept.includes('HR') || appDept.includes('Human Resources')) appDept = 'Human Resources';
        else if (appDept.includes('PR') || appDept.includes('Public Relations')) appDept = 'Public Relations';
        else if (appDept.includes('Media') || appDept.includes('Multimedia')) appDept = 'Multimedia & Design';
        else if (appDept.includes('Training') || appDept.includes('Trainer')) appDept = 'Training & Masterclasses';
        else if (appDept.includes('Trainee')) appDept = 'Trainee Development Pathway';

        const titleLower = (appPos || '').toLowerCase();
        if (titleLower.includes('vice head')) appPos = 'Vice Head';
        else if (titleLower.includes('head')) appPos = 'Head';
        else if (titleLower.includes('president') && !titleLower.includes('vice')) appPos = 'President';
        else if (titleLower.includes('vice')) appPos = 'Vice President';
        else appPos = 'Member';

        let existingRoles = Array.isArray(userDoc.clubRoles) ? [...userDoc.clubRoles] : [];
        existingRoles = existingRoles.filter(r => r.department !== appDept);
        existingRoles.push({
          department: appDept,
          position: appPos,
          assignedAt: new Date().toISOString()
        });

        let derivedRole = 'member';
        if (existingRoles.some(r => r.department === 'Executive High Board' && r.position === 'President')) derivedRole = 'president';
        else if (existingRoles.some(r => r.department === 'Executive High Board' && r.position === 'Vice President')) derivedRole = 'vice_president';
        else if (existingRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Head')) derivedRole = 'oc';
        else if (existingRoles.some(r => r.department === 'Human Resources' && r.position === 'Head')) derivedRole = 'hr';
        else if (existingRoles.some(r => r.department === 'Public Relations' && r.position === 'Head')) derivedRole = 'pr';
        else if (existingRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Head')) derivedRole = 'media';
        else if (existingRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Head')) derivedRole = 'trainer';
        else if (existingRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Vice Head')) derivedRole = 'vice_head_oc';
        else if (existingRoles.some(r => r.department === 'Human Resources' && r.position === 'Vice Head')) derivedRole = 'vice_head_hr';
        else if (existingRoles.some(r => r.department === 'Public Relations' && r.position === 'Vice Head')) derivedRole = 'vice_head_pr';
        else if (existingRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Vice Head')) derivedRole = 'vice_head_media';
        else if (existingRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Vice Head')) derivedRole = 'vice_head_trainer';
        else if (existingRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Member')) derivedRole = 'member_oc';
        else if (existingRoles.some(r => r.department === 'Human Resources' && r.position === 'Member')) derivedRole = 'member_hr';
        else if (existingRoles.some(r => r.department === 'Public Relations' && r.position === 'Member')) derivedRole = 'member_pr';
        else if (existingRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Member')) derivedRole = 'member_media';
        else if (existingRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Member')) derivedRole = 'member_trainer';
        else if (existingRoles.some(r => r.department === 'Trainee Development Pathway')) derivedRole = 'trainee';

        await User.updateOne(
          { email: updatedApp.email },
          { $set: { clubRoles: existingRoles, role: derivedRole } }
        );
      }

      // 1-Click Direct In-App Notification to accepted member
      await createNotification({
        recipientEmail: updatedApp.email,
        type: 'general',
        actorName: 'ZC Chess Club Executive Board',
        actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
        message: `🎉 Congratulations ${updatedApp.name}! Your application for "${updatedApp.roleTitle}" (${updatedApp.department || 'General Committee'}) has been officially ACCEPTED! Welcome to the ZC Chess Club family.`,
        link: '/profile'
      });

      // 1-Click Direct Branded Email to accepted member
      const welcomeHtml = generateClubEmailHtml({
        title: `🎉 Welcome to ZC Chess Club: Application Accepted!`,
        recipientName: updatedApp.name,
        message: `Congratulations! We are delighted to inform you that your application to join the Zewail City Chess Club has been officially approved.\n\n• Assigned Role: ${updatedApp.roleTitle}\n• Department / Committee: ${updatedApp.department || 'General Committee'}\n• Academic Batch: ${updatedApp.batch || 'ZC Student'}\n• Membership Status: Officially Accepted ✅\n\nYour account has been upgraded with official member privileges. You can now access all club resources, compete in official university championships, assist in organizing club events, and connect with your fellow tacticians!\n\nWelcome aboard, and may the sharpest mind prevail!`,
        actionLabel: 'Visit Your Member Profile →',
        actionUrl: '/profile',
        senderName: 'ZC Chess Club Executive Board'
      });

      sendEmail({
        to: updatedApp.email,
        subject: `[ZC Chess Club] 🎉 Congratulations! Your Application for ${updatedApp.roleTitle} Has Been Accepted`,
        html: welcomeHtml,
        text: `Congratulations ${updatedApp.name}! Your application for ${updatedApp.roleTitle} in ${updatedApp.department || 'ZC Chess Club'} has been officially accepted. Welcome to the club!`
      }).catch(err => console.warn('Acceptance email dispatch error:', err.message));

    } else if (status === 'Rejected') {
      // Revert user role back to member
      await User.findOneAndUpdate(
        { email: updatedApp.email },
        { role: 'member' }
      );

      await createNotification({
        recipientEmail: updatedApp.email,
        type: 'general',
        actorName: 'ZC Chess Club Administration',
        actorEmail: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
        message: `Application Update: Your application for "${updatedApp.roleTitle}" was reviewed. Thank you for your interest in ZC Chess Club.`,
        link: '/profile'
      });
    }
    
    res.json({ message: `Application status updated to ${status}`, data: updatedApp });
  } catch (error) {
    res.status(500).json({ error: 'Server error updating application status' });
  }
});

// POST: create a new tournament
app.post('/api/tournaments', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const { title, type, status, startDate, endDate, time, location, description, image, players, detailsUrl, rounds, tieBreakOrder, isMock, _id } = req.body;
    
    if (isMock || isMockId(_id)) {
      const mockDoc = new MockTournamentDoc({
        _id: _id || `mock-${Date.now()}`,
        title: title || 'Mock Test Tournament',
        type: type || 'Swiss',
        status: status || 'Upcoming',
        startDate: startDate || new Date().toISOString().split('T')[0],
        endDate: endDate || 'Unknown',
        time: time || 'TBD',
        location: location || 'Local Sandbox (Memory Only)',
        description: description || '',
        image: image || '',
        players: players || 0,
        detailsUrl: detailsUrl || '',
        rounds: rounds ? Number(rounds) : 0,
        tieBreakOrder
      });
      await mockDoc.save();
      return res.status(201).json({ message: 'In-Memory Mock Tournament created successfully! (Zero MongoDB touch)', data: mockDoc });
    }

    const newTournament = new Tournament({
      title: title || 'Untitled Tournament',
      type: type || 'Swiss',
      status: status || 'Upcoming',
      startDate: startDate || new Date().toISOString().split('T')[0],
      endDate: endDate || 'Unknown',
      time: time || 'TBD',
      location: location || 'Zewail Chess Club',
      description: description || '',
      image: image || '',
      players: players || 0,
      detailsUrl: detailsUrl || '',
      rounds: rounds ? Number(rounds) : 0,
      tieBreakOrder
    });

    const savedTournament = await newTournament.save();
    clearCache('tournaments_all');
    res.status(201).json({ message: 'Tournament created successfully!', data: savedTournament });
  } catch (error) {
    if (error.name === 'ValidationError') {
      return res.status(400).json({ error: 'Validation failed' });
    }
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE: delete a tournament by ID
app.delete('/api/tournaments/:id', requireCapability('tournament.manage'), async (req, res) => {
  try {
    if (isMockId(req.params.id)) {
      const existed = mockTournaments.delete(String(req.params.id));
      if (!existed) return res.status(404).json({ error: 'Mock Tournament not found' });
      return res.json({ message: 'Mock Tournament removed from memory!', data: { _id: req.params.id } });
    }
    const deletedTournament = await Tournament.findByIdAndDelete(req.params.id);
    if (!deletedTournament) {
      return res.status(404).json({ error: 'Tournament not found' });
    }
    clearCache('tournaments_all');
    res.json({ message: 'Tournament deleted successfully!', data: deletedTournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

// The knockout bracket stores a series score, not a single game: 2-0, 1.5-0.5,
// 0.5-1.5, 0-2 and the two Armageddon outcomes. Read the winner off that string.
const getBracketMatchWinner = (match) => {
  const result = String(match?.result || '').trim().toLowerCase();
  if (!result || result === 'pending') return '';
  if (['2-0', '1.5-0.5', '1-0'].includes(result)) return match.white || '';
  if (['0-2', '0.5-1.5', '0-1'].includes(result)) return match.black || '';
  if (result.includes('armageddon')) {
    if (result.includes('white wins')) return match.white || '';
    if (result.includes('black wins')) return match.black || '';
  }
  return '';
};

// The final is the bracket reset when one was played, otherwise the grand final,
// otherwise the last decided match of the highest round in a single knockout.
const getKnockoutFinalMatch = (tournament) => {
  const matches = Array.isArray(tournament?.matches) ? tournament.matches : [];
  const bracketReset = matches.find((match) => match.bracket === 'grand_finals_reset');
  if (bracketReset) return bracketReset;
  const grandFinal = matches.find((match) => match.bracket === 'grand_finals');
  if (grandFinal) return grandFinal;
  const decided = matches.filter(getBracketMatchWinner);
  if (decided.length === 0) return null;
  const maxRound = Math.max(...decided.map((match) => Number(match.round) || 1));
  return decided.filter((match) => (Number(match.round) || 1) === maxRound).pop();
};

// Completing a knockout used to leave the winner empty, because only 1-0 and 0-1
// were understood. Settle champion and podium from the bracket, whatever screen
// the admin completed the tournament from.
const settleKnockoutChampion = async (tournament) => {
  if (!tournament || String(tournament.status || '') !== 'Completed') return null;
  if (tournament.winner || (Array.isArray(tournament.podium) && tournament.podium[0]?.name)) return null;
  const typeStr = String(tournament.type || '').toLowerCase();
  const isKnockout = typeStr.includes('knockout') || typeStr.includes('elimination') ||
    typeStr.includes('single') || typeStr.includes('double');
  if (!isKnockout) return null;

  const finalMatch = getKnockoutFinalMatch(tournament);
  if (!finalMatch) return null;
  const winner = getBracketMatchWinner(finalMatch);
  if (!isRealMatchPlayerName(winner)) return null;
  const runnerUp = winner === finalMatch.white ? finalMatch.black : finalMatch.white;

  const podium = [{ place: 1, name: winner }];
  if (isRealMatchPlayerName(runnerUp)) podium.push({ place: 2, name: runnerUp });
  tournament.winner = winner;
  tournament.podium = podium;
  await tournament.save();
  return tournament;
};

// PUT: update tournament status or details by ID
app.put('/api/tournaments/:id', requireCapability('tournament.manage'), async (req, res) => {
  try {
    if (isMockId(req.params.id)) {
      const mockDoc = getMockTournament(req.params.id);
      if (!mockDoc) return res.status(404).json({ error: 'Mock Tournament not found' });
      Object.assign(mockDoc, req.body);
      if (req.body.playersList && Array.isArray(req.body.playersList)) {
        mockDoc.playersList = req.body.playersList;
        mockDoc.players = req.body.playersList.length;
      }
      await mockDoc.save();
      return res.json({ message: 'Mock Tournament updated in memory!', data: mockDoc });
    }

    let updatedTournament = await Tournament.findByIdAndUpdate(
      req.params.id,
      { $set: req.body },
      { returnDocument: 'after' }
    );
    if (!updatedTournament) {
      return res.status(404).json({ error: 'Tournament not found' });
    }
    clearCache('tournaments_all');

    // The bracket stores a series score, so the champion is read from it here
    // before anything downstream asks the tournament who won.
    const settledTournament = await settleKnockoutChampion(updatedTournament);
    if (settledTournament) updatedTournament = settledTournament;

    // 🏆 If tournament was marked Completed or winner was set, dispatch champion alert & emails
    if (
      (req.body.status === 'Completed' || req.body.winner) &&
      (updatedTournament.winner || (updatedTournament.podium && updatedTournament.podium[0]?.name))
    ) {
      const p1 = (updatedTournament.podium && updatedTournament.podium[0]?.name) || updatedTournament.winner;
      const p1Pts = updatedTournament.podium?.[0]?.points != null ? `${updatedTournament.podium[0].points} pts` : "1st Place (Champion)";
      const p2 = (updatedTournament.podium && updatedTournament.podium[1]?.name) || "";
      const p2Pts = updatedTournament.podium?.[1]?.points != null ? `${updatedTournament.podium[1].points} pts` : "Runner-Up";
      const p3 = (updatedTournament.podium && updatedTournament.podium[2]?.name) || "";
      const p3Pts = updatedTournament.podium?.[2]?.points != null ? `${updatedTournament.podium[2].points} pts` : "3rd Place";

      if (p1 && p1 !== 'BYE' && p1 !== 'TBD') {
        broadcastWinnerNotification({
          tournamentTitle: updatedTournament.title,
          tournamentType: updatedTournament.type || "Swiss Tournament",
          winnerName: p1,
          winnerScoreOrPoints: p1Pts,
          runnerUpName: p2,
          runnerUpScoreOrPoints: p2Pts,
          thirdPlaceName: p3,
          thirdPlaceScoreOrPoints: p3Pts,
          link: `/tournamentdetails?id=${updatedTournament._id}`
        }).catch(e => console.warn('Tournament status winner broadcast error:', e.message));
      }
    }

    // Hall of Fame & Winners fills itself: one card per completed champion.
    if (String(updatedTournament.status || '') === 'Completed' && updatedTournament.winner) {
      const podium = Array.isArray(updatedTournament.podium) ? updatedTournament.podium : [];
      const podiumName = (place) => stripStudentIdFromName((podium.find((entry) => Number(entry.place) === place) || {}).name || '');
      const runnerUp = podiumName(2);
      const thirdPlace = podiumName(3);
      const category = tournamentCategory(updatedTournament.type, updatedTournament.title);
      await syncChampionClubHistoryRecord({
        stableId: `winner-tournament-${updatedTournament._id}`,
        championName: updatedTournament.winner,
        role: `${updatedTournament.type || 'Tournament'} Champion`,
        desc: `🥇 ${updatedTournament.title}${runnerUp ? ` • 🥈 ${runnerUp}` : ''}${thirdPlace ? ` • 🥉 ${thirdPlace}` : ''}`,
        trophies: '1x 🥇',
        eventLabel: updatedTournament.title,
        category
      });
      for (const [place, name, suffix, medal] of [[2, runnerUp, 'silver', '🥈'], [3, thirdPlace, 'bronze', '🥉']]) {
        if (!name) continue;
        const label = `${updatedTournament.title} ${place === 2 ? 'Runner-up' : '3rd Place'}`;
        await syncChampionClubHistoryRecord({
          stableId: `winner-tournament-${updatedTournament._id}-${suffix}`,
          championName: name, role: place === 2 ? 'Runner-up' : '3rd Place',
          desc: `${medal} ${label}`, trophies: `1x ${medal}`,
          eventLabel: label, place, category
        });
      }
    }

    res.json({ message: 'Tournament updated successfully!', data: updatedTournament });
  } catch (error) {
    res.status(500).json({ error: 'Server error updating tournament' });
  }
});

// POST: Broadcast tournament champion alert to all tacticians
app.post('/api/tournaments/:id/broadcast-winner', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const { winnerName, tournamentType } = req.body;
    const finalWinner = winnerName || tournament.winner || (tournament.podium && tournament.podium[0]?.name) || (tournament.playersList && tournament.playersList[0]?.name);

    if (!finalWinner || finalWinner === 'BYE' || finalWinner === 'TBD') {
      return res.status(400).json({ error: "No winner found for this tournament yet." });
    }

    const p1 = finalWinner;
    const p1Pts = tournament.podium?.[0]?.points != null ? `${tournament.podium[0].points} pts` : "Champion";
    const p2 = (tournament.podium && tournament.podium[1]?.name) || "";
    const p2Pts = tournament.podium?.[1]?.points != null ? `${tournament.podium[1].points} pts` : "Runner-Up";
    const p3 = (tournament.podium && tournament.podium[2]?.name) || "";
    const p3Pts = tournament.podium?.[2]?.points != null ? `${tournament.podium[2].points} pts` : "3rd Place";

    await broadcastWinnerNotification({
      tournamentTitle: tournament.title,
      tournamentType: tournamentType || tournament.type || "Tournament",
      winnerName: p1,
      winnerScoreOrPoints: p1Pts,
      runnerUpName: p2,
      runnerUpScoreOrPoints: p2Pts,
      thirdPlaceName: p3,
      thirdPlaceScoreOrPoints: p3Pts,
      link: `/tournamentdetails?id=${tournament._id}`
    });

    res.json({ success: true, message: `Champion alert for ${finalWinner} broadcast to all members!` });
  } catch (err) {
    res.status(500).json({ error: "Failed to broadcast winner" });
  }
});

// --- Server-side Vector PDF Certificate Generator (Unified Ivory & Gold Design) ---
async function generateVectorCertificatePdfBuffer({
  playerName,
  rank = "Honored Participant",
  tournamentTitle = "ZC Tournament",
  tournamentType = "Chess Tournament",
  pointsOrScore = "",
  certCode = "",
  date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
  isPuzzle = false
}) {
  const sanitize = (str) => (str || "").toString().replace(/[()]/g, "").replace(/[^\x20-\x7E]/g, "-");
  const cleanPlayer = sanitize(playerName);
  const cleanTitle = sanitize(tournamentTitle);
  const cleanType = sanitize(tournamentType);
  const rankStr = (rank || "").toString().toLowerCase();
  const isChamp = rankStr.includes("champ") || rankStr.includes("1st") || rankStr.includes("first") || rankStr === "1" || rankStr === "#1";
  const isRunnerUp = rankStr.includes("runner") || rankStr.includes("2nd") || rankStr.includes("second") || rankStr === "2" || rankStr === "#2";
  const isThird = rankStr.includes("3rd") || rankStr.includes("third") || rankStr === "3" || rankStr === "#3";
  const isPodium = isChamp || isRunnerUp || isThird;

  const mainHeader = isPodium
    ? "CERTIFICATE OF EXCELLENCE & MERIT"
    : "CERTIFICATE OF PARTICIPATION & APPRECIATION";

  let honorDistinction = "";
  if (isChamp) {
    honorDistinction = "GRAND CHAMPION  -  FIRST PLACE";
  } else if (isRunnerUp) {
    honorDistinction = "RUNNER-UP FINALIST  -  SECOND PLACE";
  } else if (isThird) {
    honorDistinction = "THIRD PLACE PODIUM DISTINCTION";
  } else if (rankStr.includes("#") || /\b\d+(?:st|nd|rd|th)?\b/i.test(rankStr)) {
    const cleanRank = sanitize(rank).replace(/^[^\w#]+/, "").trim();
    honorDistinction = isPuzzle
      ? `DISTINGUISHED TACTICIAN  -  ${cleanRank.toUpperCase()}`
      : `DISTINGUISHED COMPETITOR  -  ${cleanRank.toUpperCase()}`;
  } else {
    honorDistinction = isPuzzle
      ? "HONORED TACTICAL COMPETITOR"
      : "HONORED TOURNAMENT COMPETITOR";
  }

  const scoreText = pointsOrScore ? " (" + sanitize(pointsOrScore) + ")" : "";

  const citation1 = isPodium
    ? "For exceptional strategic rigor, sportsmanship, and outstanding competitive mastery,"
    : "In grateful recognition of passionate sportsmanship, strategic rigor, and honorable participation as an";
  const citation2 = isPodium
    ? "having achieved the distinguished standing of"
    : "active competitor with distinction as an";

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([842, 595]);
  const W = 842, H = 595;

  const fontBold        = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular     = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontTimesBold   = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fontTimesItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
  const fontCourier     = await pdfDoc.embedFont(StandardFonts.Courier);

  const cx = W / 2;
  const drawCentered = (text, y, font, size, color) => {
    const safeText = text.replace(/[^\x20-\x7E]/g, " ");
    const tw = font.widthOfTextAtSize(safeText, size);
    page.drawText(safeText, { x: cx - tw / 2, y, font, size, color });
    return tw;
  };

  // Color palette: Warm Ivory & Gold (matching frontend)
  const inkBlack   = rgb(0.06, 0.045, 0.03);
  const inkBrown   = rgb(0.29, 0.22, 0.13);
  const goldDark   = rgb(0.48, 0.36, 0.10);
  const goldMid    = rgb(0.55, 0.41, 0.13);
  const goldBright = rgb(0.83, 0.66, 0.24);
  const greyBrown  = rgb(0.42, 0.35, 0.25);
  const lightBrown = rgb(0.55, 0.47, 0.38);
  const parchment  = rgb(0.99, 0.97, 0.93);
  const blushColor = rgb(0.76, 0.58, 0.25);
  const transparent = { color: rgb(0, 0, 0), opacity: 0 };

  // 1. Warm parchment background
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: parchment });

  // Corner vignette blushes
  for (let i = 0; i < 5; i++) {
    const s = 200 - i * 35;
    const op = Math.max(0, 0.035 - i * 0.006);
    if (s > 0) {
      page.drawRectangle({ x: 0, y: H - s, width: s, height: s, color: blushColor, opacity: op });
      page.drawRectangle({ x: W - s, y: H - s, width: s, height: s, color: blushColor, opacity: op });
      page.drawRectangle({ x: 0, y: 0, width: s, height: s, color: blushColor, opacity: op });
      page.drawRectangle({ x: W - s, y: 0, width: s, height: s, color: blushColor, opacity: op });
    }
  }

  // 2. Framing
  const pad = 24;
  page.drawRectangle({ x: pad, y: pad, width: W - pad * 2, height: H - pad * 2, borderColor: goldDark, borderWidth: 2.2, ...transparent });
  page.drawRectangle({ x: pad + 5, y: pad + 5, width: W - (pad + 5) * 2, height: H - (pad + 5) * 2, borderColor: goldBright, borderWidth: 0.9, ...transparent });
  page.drawRectangle({ x: pad + 10, y: pad + 10, width: W - (pad + 10) * 2, height: H - (pad + 10) * 2, borderColor: goldMid, borderWidth: 0.5, opacity: 0.4, color: rgb(0,0,0) });

  // 3. Header Section
  let logoImg = null;
  try {
    const logoPath = path.join(__dirname, '../public/Icons/chess-clublogo.png');
    if (fs.existsSync(logoPath)) {
      logoImg = await pdfDoc.embedPng(fs.readFileSync(logoPath));
      const logoSize = 42;
      page.drawImage(logoImg, { x: cx - logoSize / 2, y: H - 65, width: logoSize, height: logoSize, opacity: 0.95 });
    }
  } catch (e) {}

  // University name
  drawCentered("ZEWAIL CITY OF SCIENCE, TECHNOLOGY AND INNOVATION", H - 78, fontBold, 6.5, greyBrown);

  // Thin rule
  page.drawLine({ start: { x: cx - 180, y: H - 84 }, end: { x: cx + 180, y: H - 84 }, thickness: 0.6, color: goldMid, opacity: 0.35 });

  // Club name
  drawCentered("ZEWAIL CITY CHESS CLUB", H - 105, fontTimesBold, 15, inkBlack);

  // Certificate title
  drawCentered(mainHeader, H - 134, fontTimesBold, 19, goldDark);

  // Laurel / Diamond divider
  const divY = H - 148;
  page.drawLine({ start: { x: cx - 140, y: divY }, end: { x: cx - 14, y: divY }, thickness: 0.8, color: goldMid, opacity: 0.5 });
  page.drawLine({ start: { x: cx + 14, y: divY }, end: { x: cx + 140, y: divY }, thickness: 0.8, color: goldMid, opacity: 0.5 });
  page.drawRectangle({ x: cx - 4, y: divY - 4, width: 8, height: 8, color: goldMid, rotate: { type: 'degrees', angle: 45 } });

  // 4. Recipient Section
  drawCentered("THIS CERTIFICATE IS PROUDLY CONFERRED UPON", H - 170, fontRegular, 7.5, greyBrown);
  drawCentered(cleanPlayer, H - 208, fontTimesBold, 26, inkBlack);

  // Underline
  const nameUnderW = Math.min(fontTimesBold.widthOfTextAtSize(cleanPlayer, 26) + 50, 360);
  const nameUnderY = H - 216;
  page.drawLine({ start: { x: cx - nameUnderW / 2, y: nameUnderY }, end: { x: cx + nameUnderW / 2, y: nameUnderY }, thickness: 0.9, color: goldMid, opacity: 0.65 });
  page.drawCircle({ x: cx, y: nameUnderY, size: 2.2, color: goldMid });

  // 5. Citation text
  drawCentered(citation1, H - 238, fontTimesItalic, 9.5, inkBrown);
  drawCentered(citation2, H - 251, fontTimesItalic, 9.5, inkBrown);

  // Honor distinction badge
  const fullHonor = honorDistinction + scoreText;
  const honorW = fontBold.widthOfTextAtSize(fullHonor, 10.5) + 30;
  const honorBadgeY = H - 280;
  page.drawRectangle({ x: cx - honorW / 2, y: honorBadgeY, width: honorW, height: 19, borderColor: goldMid, borderWidth: 0.9, ...transparent });
  drawCentered(fullHonor, honorBadgeY + 5, fontBold, 10.5, goldDark);

  // 6. Tournament Context
  drawCentered("in the " + cleanTitle, H - 308, fontTimesBold, 11, inkBlack);
  drawCentered("Format: " + cleanType + "   -   Venue: Zewail City of Science and Technology", H - 324, fontRegular, 7.5, greyBrown);
  drawCentered("Date of Official Conferral: " + sanitize(date), H - 336, fontRegular, 7.5, greyBrown);

  // Separator rule
  page.drawLine({ start: { x: 70, y: H - 350 }, end: { x: W - 70, y: H - 350 }, thickness: 0.6, color: goldMid, opacity: 0.3 });

  // 7. Tri-Column Authority Section (Ahmed Left, Stamp Center, Omar Right)
  const sig1X = cx - 210; // Left column (Ahmed Elkhodiry)
  const sig2X = cx + 210; // Right column (Omar Hafez)
  const sigLineY = H - 410;

  // Signature Lines
  page.drawLine({ start: { x: sig1X - 55, y: sigLineY }, end: { x: sig1X + 55, y: sigLineY }, thickness: 0.9, color: goldMid, opacity: 0.7 });
  page.drawLine({ start: { x: sig2X - 55, y: sigLineY }, end: { x: sig2X + 55, y: sigLineY }, thickness: 0.9, color: goldMid, opacity: 0.7 });

  // Signature script names
  const n1w = fontTimesItalic.widthOfTextAtSize("Ahmed Elkhodiry", 12);
  const n2w = fontTimesItalic.widthOfTextAtSize("Omar Hafez", 12);
  page.drawText("Ahmed Elkhodiry", { x: sig1X - n1w / 2, y: sigLineY + 8, font: fontTimesItalic, size: 12, color: inkBlack });
  page.drawText("Omar Hafez", { x: sig2X - n2w / 2, y: sigLineY + 8, font: fontTimesItalic, size: 12, color: inkBlack });

  // Printed Names & Titles
  const p1w = fontTimesBold.widthOfTextAtSize("Ahmed Elkhodiry", 8.5);
  const p2w = fontTimesBold.widthOfTextAtSize("Omar Hafez", 8.5);
  page.drawText("Ahmed Elkhodiry", { x: sig1X - p1w / 2, y: sigLineY - 11, font: fontTimesBold, size: 8.5, color: inkBlack });
  page.drawText("Omar Hafez", { x: sig2X - p2w / 2, y: sigLineY - 11, font: fontTimesBold, size: 8.5, color: inkBlack });

  const t1w = fontBold.widthOfTextAtSize("CLUB PRESIDENT", 6.5);
  const t2w = fontBold.widthOfTextAtSize("VICE PRESIDENT", 6.5);
  page.drawText("CLUB PRESIDENT", { x: sig1X - t1w / 2, y: sigLineY - 20, font: fontBold, size: 6.5, color: goldMid });
  page.drawText("VICE PRESIDENT", { x: sig2X - t2w / 2, y: sigLineY - 20, font: fontBold, size: 6.5, color: goldMid });

  const s1w = fontRegular.widthOfTextAtSize("Zewail City Chess Club", 6);
  const s2w = fontRegular.widthOfTextAtSize("Zewail City Chess Club", 6);
  page.drawText("Zewail City Chess Club", { x: sig1X - s1w / 2, y: sigLineY - 28, font: fontRegular, size: 6, color: lightBrown });
  page.drawText("Zewail City Chess Club", { x: sig2X - s2w / 2, y: sigLineY - 28, font: fontRegular, size: 6, color: lightBrown });

  // Center Official Stamp
  try {
    const stampPath = path.join(__dirname, '../public/Icons/official-stamp.png');
    if (fs.existsSync(stampPath)) {
      const stampImg = await pdfDoc.embedPng(fs.readFileSync(stampPath));
      const sSize = 74;
      page.drawImage(stampImg, { x: cx - sSize / 2, y: H - 436, width: sSize, height: sSize, opacity: 0.88 });
    }
  } catch (e) {}

  // 8. Footer Credential ID
  drawCentered(
    "Official Credential ID: " + (certCode || "ZC-CERT-VERIFIED") + "   -   Verified by Office of Arbiters   -   zc-chess-club.vercel.app",
    26, fontCourier, 6.2, lightBrown
  );

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}

const generateOfficialCertificateEmailHtml = ({
  recipientName,
  certTitle,
  rank = "Participant",
  pointsOrScore = "",
  tournamentTitle = "ZC Chess Event",
  tournamentType = "Tournament",
  date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
  certCode = "",
  actionUrl = ""
}) => {
  const appBaseUrl = getAppBaseUrl();
  const targetUrl = actionUrl ? (actionUrl.startsWith("http") ? actionUrl : `${appBaseUrl}${actionUrl}`) : `${appBaseUrl}/history?tab=events`;
  const isPuzzle = (tournamentType || "").toLowerCase().includes("puzzle") || (tournamentType || "").toLowerCase().includes("tactic");
  const rankStr = (rank || "").toString().toLowerCase();
  const isPodium = rankStr.includes("champ") || rankStr.includes("runner") || rankStr.includes("3rd") || rankStr.includes("1st") || rankStr.includes("2nd");

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${certTitle}</title>
      <style>
        body { margin: 0; padding: 0; background-color: #0c0a08; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f2ece1; -webkit-font-smoothing: antialiased; }
        .email-container { max-width: 620px; margin: 24px auto; background-color: #14110b; border: 1.5px solid #d4a32a; border-radius: 14px; overflow: hidden; box-shadow: 0 16px 40px rgba(0,0,0,0.85); }
        .crest-header { background: radial-gradient(circle at 50% 0%, #292014 0%, #120f0a 100%); padding: 32px 24px 20px; text-align: center; border-bottom: 2px solid #f3c144; }
        .crest-logo { width: 56px; height: 56px; border-radius: 10px; display: block; margin: 0 auto 10px; box-shadow: 0 4px 14px rgba(243, 193, 68, 0.35); }
        .crest-org { color: #f3c144; font-size: 16px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; margin: 0; }
        .crest-sub { color: #a39b8c; font-size: 12px; margin: 4px 0 0; letter-spacing: 1px; text-transform: uppercase; }
        
        .main-body { padding: 36px 28px 28px; }
        .formal-salutation { font-size: 15px; color: #d4ccbd; margin: 0 0 16px; line-height: 1.6; }
        .cert-card { background: linear-gradient(145deg, #1b160e 0%, #100d08 100%); border: 1.5px solid rgba(243, 193, 68, 0.5); border-radius: 12px; padding: 26px 20px; text-align: center; margin: 20px 0; box-shadow: inset 0 0 20px rgba(0,0,0,0.5); }
        .cert-category-tag { display: inline-block; background: rgba(243, 193, 68, 0.12); border: 1px solid rgba(243, 193, 68, 0.35); color: #f3c144; font-size: 11px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase; padding: 4px 14px; border-radius: 999px; margin-bottom: 12px; }
        .cert-headline { color: #ffffff; font-size: 22px; font-weight: 800; margin: 0 0 8px; letter-spacing: 0.5px; }
        .conferred-line { color: #9e9585; font-size: 13px; text-transform: uppercase; letter-spacing: 1.2px; margin: 12px 0 6px; }
        .recipient-display { color: #f3c144; font-size: 26px; font-weight: 800; margin: 0 0 12px; font-family: 'Georgia', serif; }
        .citation-body { color: #d1c7b7; font-size: 14px; line-height: 1.6; margin: 0 auto 16px; max-width: 480px; }
        
        .honor-pill { display: inline-block; background: linear-gradient(135deg, rgba(243, 193, 68, 0.22) 0%, rgba(212, 163, 42, 0.12) 100%); border: 1.5px solid #f3c144; color: #ffffff; font-weight: 800; font-size: 14px; padding: 7px 22px; border-radius: 999px; margin-bottom: 18px; }
        
        .metadata-table { width: 100%; border-top: 1px solid rgba(243, 193, 68, 0.2); margin-top: 16px; padding-top: 14px; font-size: 12px; color: #a39b8c; text-align: left; }
        .metadata-table td { padding: 4px 0; }
        
        .attachment-banner { background: rgba(46, 204, 113, 0.1); border: 1px solid rgba(46, 204, 113, 0.4); border-radius: 10px; padding: 14px 18px; margin: 24px 0 20px; text-align: center; }
        .attachment-title { color: #2ecc71; font-weight: 800; font-size: 14px; margin: 0 0 3px; }
        .attachment-sub { color: #a8bba8; font-size: 12px; margin: 0; }
        
        .signatures-row { width: 100%; margin: 26px 0 10px; border-top: 1px solid rgba(255,255,255,0.08); padding-top: 20px; }
        .sig-name-script { font-family: 'Brush Script MT', 'Dancing Script', 'Georgia', cursive; font-size: 22px; color: #ffd768; font-style: italic; margin-bottom: 4px; }
        .sig-name-print { color: #ffffff; font-size: 13px; font-weight: 700; margin: 0; }
        .sig-role { color: #f3c144; font-size: 10px; font-weight: 700; text-transform: uppercase; margin: 2px 0 0; }
        
        .cta-box { text-align: center; margin: 28px 0 10px; }
        .portal-btn { display: inline-block; background: linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%); color: #12100d !important; font-weight: 900; font-size: 14px; text-decoration: none; padding: 13px 34px; border-radius: 999px; box-shadow: 0 4px 18px rgba(243, 193, 68, 0.4); letter-spacing: 0.5px; }
        
        .footer-sec { background: #0c0a08; border-top: 1px solid rgba(255,255,255,0.06); padding: 22px 20px; text-align: center; color: #787063; font-size: 11px; line-height: 1.5; }
      </style>
    </head>
    <body>
      <div class="email-container">
        <!-- Header -->
        <div class="crest-header">
          <img class="crest-logo" src="https://zc-chess-club.vercel.app/Icons/chess-clublogo.png" alt="ZC Chess Crest" />
          <h1 class="crest-org">Zewail City Chess Club</h1>
          <p class="crest-sub">Official Office of Arbiters & Club Presidency</p>
        </div>

        <!-- Content -->
        <div class="main-body">
          <p class="formal-salutation">
            Dear <strong>${recipientName}</strong>,
          </p>
          <p class="formal-salutation">
            On behalf of the Highboard and the Tournament Organizing Committee of <strong>Zewail City Chess Club</strong>, we are pleased to officially confer upon you this Certificate of Honors in recognition of your dedication, competitive excellence, and sportsmanship.
          </p>

          <!-- Certificate Visual Box -->
          <div class="cert-card">
            <span class="cert-category-tag">${isPuzzle ? "Tactics Arena Award" : "Tournament Honors"}</span>
            <h2 class="cert-headline">${certTitle}</h2>
            <div class="conferred-line">Conferred Upon</div>
            <div class="recipient-display">${recipientName}</div>
            
            <div class="honor-pill">
              ${rank}${pointsOrScore ? ` • ${pointsOrScore}` : ''}
            </div>

            <p class="citation-body">
              ${isPodium
                ? `Awarded for exceptional tactical calculation, strategic rigor, and outstanding competitive achievement in <strong>${tournamentTitle}</strong>.`
                : `Awarded with sincere appreciation for dedicated participation, sporting integrity, and strategic passion in <strong>${tournamentTitle}</strong>.`}
            </p>

            <!-- Official Stamp Badge -->
            <div style="text-align: center; margin: 22px auto 16px;">
              <img src="https://zc-chess-club.vercel.app/Icons/official-stamp.png" alt="Official Zewail City Chess Club Stamp" width="125" height="125" style="display: inline-block; transform: rotate(-5.2deg); filter: drop-shadow(0 6px 16px rgba(243, 193, 68, 0.4));" />
              <div style="color: #f3c144; font-size: 11px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase; margin-top: 6px;">★ Official Arbiter &amp; Presidential Seal ★</div>
            </div>

            <table class="metadata-table" cellpadding="0" cellspacing="0">
              <tr>
                <td width="35%"><strong>Event:</strong></td>
                <td>${tournamentTitle}</td>
              </tr>
              <tr>
                <td><strong>Format / Venue:</strong></td>
                <td>${tournamentType} • Zewail City of Science and Technology</td>
              </tr>
              <tr>
                <td><strong>Date of Conferral:</strong></td>
                <td>${date}</td>
              </tr>
              <tr>
                <td><strong>Verification Code:</strong></td>
                <td style="font-family: monospace; color: #f3c144;">${certCode}</td>
              </tr>
              <tr>
                <td><strong>Issued Timestamp:</strong></td>
                <td style="font-family: monospace; color: #a39b8c;">${new Date().toLocaleString("en-US", { timeZone: "Africa/Cairo" })}</td>
              </tr>
            </table>
          </div>

          <!-- Attachment Notice -->
          <div class="attachment-banner">
            <div class="attachment-title">📎 Official Certificate Attached (PDF Document)</div>
            <p class="attachment-sub">A high-resolution, vector-rendered official PDF certificate bearing the Arbiter Seal and President Signature has been attached to this email for your permanent records and portfolio.</p>
          </div>

          <!-- Handwritten Signatures -->
          <table class="signatures-row" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td width="50%" align="center" valign="top">
                <div class="sig-name-script">Omar Hafez</div>
                <p class="sig-name-print">Omar Hafez</p>
                <p class="sig-role">Vice President</p>
              </td>
              <td width="50%" align="center" valign="top">
                <div class="sig-name-script">Ahmed Elkhodiry</div>
                <p class="sig-name-print">Ahmed Elkhodiry</p>
                <p class="sig-role">Club President</p>
              </td>
            </tr>
          </table>

          <!-- CTA -->
          <div class="cta-box">
            <a href="${targetUrl}" class="portal-btn">View Event Archive & Standings →</a>
          </div>
        </div>

        <!-- Footer -->
        <div class="footer-sec">
          <p style="margin: 0 0 4px;">© ${new Date().getFullYear()} Zewail City Chess Club. All rights reserved.</p>
          <p style="margin: 0;">Zewail City of Science, Technology and Innovation • Giza, Egypt</p>
        </div>
      </div>
    </body>
    </html>
  `;
};

// POST: Universal single certificate email dispatcher with attached PDF
app.post('/api/certificates/send-email', requireCapability('tournament.manage'), async (req, res) => {
  try {
    let { recipientEmail } = req.body;
    const {
      recipientName,
      tournamentTitle,
      tournamentType = "Tournament",
      rank = "Participant",
      pointsOrScore = "",
      pdfBase64 = ""
    } = req.body;

    if (!recipientName) {
      return res.status(400).json({ error: "recipientName is required" });
    }

    if (!recipientEmail) {
      // Try to resolve email via findPlayerContact if missing
      const contact = await findPlayerContact(recipientName, null);
      if (contact && contact.email) {
        recipientEmail = contact.email;
      } else {
        return res.status(400).json({ error: `No email address found for ${recipientName}. Please ensure they are registered.` });
      }
    }

    const cleanName = recipientName.trim();
    const cleanId = Math.abs(cleanName.split("").reduce((acc, c) => acc * 31 + c.charCodeAt(0), 7)).toString(16).toUpperCase();
    const certCode = `ZC-CERT-${cleanId}-${new Date().getFullYear()}`;

    const isPuzzle = (tournamentType || "").toLowerCase().includes("puzzle") || (tournamentType || "").toLowerCase().includes("tactic");
    const rankStr = (rank || "").toString().toLowerCase();
    const isChamp = rankStr.includes("champ") || rankStr.includes("1st") || rankStr.includes("first") || rankStr === "1" || rankStr === "#1";
    const isRunnerUp = rankStr.includes("runner") || rankStr.includes("2nd") || rankStr.includes("second") || rankStr === "2" || rankStr === "#2";
    const isThird = rankStr.includes("3rd") || rankStr.includes("third") || rankStr === "3" || rankStr === "#3";
    const isPodium = isChamp || isRunnerUp || isThird;

    const certTitle = isPodium 
      ? "CERTIFICATE OF EXCELLENCE & ACHIEVEMENT"
      : "CERTIFICATE OF PARTICIPATION & APPRECIATION";

    let pdfBuffer;
    if (pdfBase64 && typeof pdfBase64 === "string" && pdfBase64.length > 50) {
      pdfBuffer = Buffer.from(pdfBase64, "base64");
    } else {
      pdfBuffer = await generateVectorCertificatePdfBuffer({
        playerName: cleanName,
        rank,
        tournamentTitle,
        tournamentType,
        pointsOrScore,
        certCode,
        isPuzzle
      });
    }

    const certHtml = generateOfficialCertificateEmailHtml({
      recipientName: cleanName,
      certTitle,
      rank,
      pointsOrScore,
      tournamentTitle,
      tournamentType,
      certCode
    });

    const fileSafeName = cleanName.replace(/[^\w\s-]/g, "").replace(/\s+/g, "_");
    const mailResult = await sendEmail({
      to: recipientEmail,
      subject: `📜 [ZC Chess Club] ${certTitle}: ${tournamentTitle}`,
      html: certHtml,
      text: `Dear ${cleanName},\n\nAttached is your official ${certTitle} for "${tournamentTitle}".\nVerification ID: ${certCode}\n\nZewail City Chess Club`,
      attachments: [
        {
          filename: `Certificate_${fileSafeName}.pdf`,
          content: pdfBuffer,
          contentType: "application/pdf"
        }
      ]
    });

    res.json({
      success: true,
      message: `Official certificate successfully emailed to ${recipientEmail} with PDF attached!`,
      mailResult
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to send certificate email" });
  }
});

// POST: Dispatch official certificates for tournament participants/winners with PDF attached
app.post('/api/tournaments/:id/send-certificates', requireCapability('tournament.manage'), async (req, res) => {
  try {
    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Tournament not found" });

    const targetMode = req.body?.target || "all"; // 'all' (all participants) or 'winners' (podium only)
    const candidates = [];
    const seenNames = new Set();

    // 1. Identify Podium Winners
    const podiumNames = new Map();
    if (tournament.podium && Array.isArray(tournament.podium)) {
      tournament.podium.forEach((p, idx) => {
        if (p && p.name && p.name !== 'BYE' && p.name !== 'TBD') {
          const rankName = idx === 0 ? "Champion (1st Place)" : idx === 1 ? "Runner-Up (2nd Place)" : "3rd Place";
          podiumNames.set(p.name.toLowerCase().trim(), {
            name: p.name,
            rank: rankName,
            points: p.points != null ? `${p.points} pts` : ""
          });
        }
      });
    } else if (tournament.winner && tournament.winner !== 'BYE' && tournament.winner !== 'TBD') {
      podiumNames.set(tournament.winner.toLowerCase().trim(), {
        name: tournament.winner,
        rank: "Champion (1st Place)",
        points: ""
      });
    }

    // 2. Gather recipients
    if (targetMode === "winners") {
      podiumNames.forEach(val => candidates.push(val));
    } else {
      // Gather all participants (podium + active roster/registrations)
      podiumNames.forEach(val => {
        candidates.push(val);
        seenNames.add(val.name.toLowerCase().trim());
      });

      const allRoster = [
        ...(tournament.playersList || []),
        ...(tournament.registrations || [])
      ];

      allRoster.forEach(p => {
        if (p && p.name && p.name !== 'BYE' && p.name !== 'TBD') {
          const key = p.name.toLowerCase().trim();
          if (!seenNames.has(key)) {
            seenNames.add(key);
            candidates.push({
              name: p.name,
              email: p.email || "",
              rank: "Honored Participant",
              points: p.points != null ? `${p.points} pts` : ""
            });
          }
        }
      });
    }

    if (candidates.length === 0) {
      return res.status(400).json({ error: "No participants found for certificate dispatch." });
    }

    let sentCount = 0;
    for (const c of candidates) {
      let email = c.email;
      if (!email) {
        const contact = await findPlayerContact(c.name, tournament);
        if (contact && contact.email) email = contact.email;
      }

      if (email) {
        const cleanName = c.name.trim();
        const cleanId = Math.abs(cleanName.split("").reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)).toString(16).toUpperCase();
        const certCode = `ZC-CERT-${cleanId}-${new Date().getFullYear()}`;

        const isPodium = c.rank.toLowerCase().includes("champ") || c.rank.toLowerCase().includes("runner") || c.rank.toLowerCase().includes("3rd");
        const certTitle = isPodium ? "CERTIFICATE OF EXCELLENCE & ACHIEVEMENT" : "CERTIFICATE OF PARTICIPATION & APPRECIATION";

        const pdfBuffer = await generateVectorCertificatePdfBuffer({
          playerName: cleanName,
          rank: c.rank,
          tournamentTitle: tournament.title,
          tournamentType: tournament.type || "Swiss Championship",
          pointsOrScore: c.points,
          certCode,
          isPuzzle: false
        });

        const fileSafeName = cleanName.replace(/[^\w\s-]/g, "").replace(/\s+/g, "_");
        const certHtml = generateOfficialCertificateEmailHtml({
          recipientName: cleanName,
          certTitle,
          rank: c.rank,
          pointsOrScore: c.points,
          tournamentTitle: tournament.title,
          tournamentType: tournament.type || "Swiss Championship",
          certCode
        });

        await sendEmail({
          to: email,
          subject: `📜 [ZC Chess Club] ${certTitle}: ${tournament.title}`,
          html: certHtml,
          text: `Dear ${cleanName},\n\nAttached is your official ${certTitle} for "${tournament.title}".\nVerification ID: ${certCode}\n\nZewail City Chess Club`,
          attachments: [
            {
              filename: `Certificate_${fileSafeName}.pdf`,
              content: pdfBuffer,
              contentType: "application/pdf"
            }
          ]
        });

        sentCount++;
      }
    }

    res.json({
      success: true,
      message: `Official certificates successfully dispatched to ${sentCount} participant(s) with PDF attached!`,
      sentCount
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to dispatch tournament certificates" });
  }
});

// POST: Dispatch Puzzle Challenge Certificates of Tactical Appreciation / Excellence to all solvers
app.post('/api/puzzle-tournaments/:id/send-certificates', requireCapability('puzzle.manage'), async (req, res) => {
  try {
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Puzzle tournament not found" });

    // Gather solvers — schema uses `leaderboard` (scored entries) and `participants` (all registrants)
    const solvers = [];
    const seenEmails = new Set();

    // 1. Leaderboard entries have scores — add first so winners get correct rank
    if (tournament.leaderboard && Array.isArray(tournament.leaderboard)) {
      // Sort leaderboard by score desc so rank index is correct
      const sorted = [...tournament.leaderboard].sort((a, b) => (b.score || 0) - (a.score || 0));
      sorted.forEach((s) => {
        if (s && s.email) {
          const email = s.email.toLowerCase().trim();
          if (!seenEmails.has(email)) {
            seenEmails.add(email);
            solvers.push({ name: s.name || email, email, score: s.score || 0, solvedCount: s.solvedCount || 0 });
          }
        }
      });
    }

    // 2. Add all registered participants who didn't score yet (participation cert)
    if (tournament.participants && Array.isArray(tournament.participants)) {
      tournament.participants.forEach(r => {
        const email = (r.email || "").toLowerCase().trim();
        if (email && !seenEmails.has(email)) {
          seenEmails.add(email);
          solvers.push({ name: r.name || email, email, score: 0, solvedCount: 0 });
        }
      });
    }

    // 3. Fallback: try to resolve emails via User collection for any leaderboard entry missing email
    if (solvers.length === 0) {
      return res.status(400).json({ error: "No participants or solvers found for this puzzle challenge arena." });
    }

    // Sort by score desc, time asc
    solvers.sort((a, b) => (b.score || 0) - (a.score || 0) || (a.timeUsed || 0) - (b.timeUsed || 0));

    let sentCount = 0;
    for (let idx = 0; idx < solvers.length; idx++) {
      const solver = solvers[idx];
      const email = solver.email;
      if (email) {
        const cleanName = solver.name || email.split("@")[0];
        const rankLabel = idx === 0 ? "Champion (1st Place)" : idx === 1 ? "Runner-Up (2nd Place)" : idx === 2 ? "3rd Place" : `#${idx + 1} Rank Solver`;
        const isPodium = idx < 3;
        const certTitle = isPodium ? "CERTIFICATE OF TACTICAL EXCELLENCE" : "CERTIFICATE OF TACTICAL APPRECIATION & PARTICIPATION";
        const cleanId = Math.abs(cleanName.split("").reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)).toString(16).toUpperCase();
        const certCode = `ZC-CERT-${cleanId}-${new Date().getFullYear()}`;

        const pdfBuffer = await generateVectorCertificatePdfBuffer({
          playerName: cleanName,
          rank: rankLabel,
          tournamentTitle: tournament.title,
          tournamentType: "Puzzle Tactics Arena",
          pointsOrScore: `${solver.score || 0} pts (${solver.solvedCount || 0} solved)`,
          certCode,
          isPuzzle: true
        });

        const fileSafeName = cleanName.replace(/[^\w\s-]/g, "").replace(/\s+/g, "_");
        const certHtml = generateOfficialCertificateEmailHtml({
          recipientName: cleanName,
          certTitle,
          rank: rankLabel,
          pointsOrScore: `${solver.score || 0} pts (${solver.solvedCount || 0} solved)`,
          tournamentTitle: tournament.title,
          tournamentType: "Puzzle Tactics Arena",
          certCode
        });

        await sendEmail({
          to: email,
          subject: `📜 [ZC Chess Club] ${certTitle}: ${tournament.title}`,
          html: certHtml,
          text: `Dear ${cleanName},\n\nAttached is your official ${certTitle} for "${tournament.title}".\nVerification ID: ${certCode}\n\nZewail City Chess Club`,
          attachments: [
            {
              filename: `Certificate_${fileSafeName}.pdf`,
              content: pdfBuffer,
              contentType: "application/pdf"
            }
          ]
        });

        sentCount++;
      }
    }

    res.json({
      success: true,
      message: `Official puzzle certificates successfully dispatched to ${sentCount} participant(s) with PDF attached!`,
      sentCount
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to dispatch puzzle certificates" });
  }
});



// POST: register for a tournament
app.post('/api/tournaments/:id/register', async (req, res) => {
  try {
    const { email } = req.body;
    const name = stripStudentIdFromName(req.body.name);
    if (!email || !name) return res.status(400).json({ error: 'Email and name required' });
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    if (tournament.status !== 'Upcoming') {
      return res.status(400).json({ error: 'Registration is closed for this tournament.' });
    }

    const normalizedEmail = emailCheck.email;
    // Re-registering is a deliberate action: lift any removal marker so the person can join
    // again and is not silently filtered out of the roster.
    if ((tournament.removedPlayers || []).length) {
      tournament.removedPlayers = tournament.removedPlayers.filter((entry) => !namesMatch(entry, name));
    }
    const existingRegistration = (tournament.registrations || []).find(
      reg => reg.email?.trim().toLowerCase() === normalizedEmail
    );

    const emailRegex = new RegExp(`^${email.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const joiningUser = await User.findOne({ email: emailRegex });
    const isKnockout = tournament.type && (
      tournament.type.toLowerCase().includes('knockout') ||
      tournament.type.toLowerCase().includes('elimination')
    );

    // Repair older records where registration succeeded but the player row
    // was not persisted, so standings and participant tables stay in sync.
    if (existingRegistration) {
      const registeredName = existingRegistration.name || name.trim();
      const hasPlayerRow = (tournament.playersList || []).some(
        player => player.name?.trim().toLowerCase() === registeredName.trim().toLowerCase()
      );

      if (!hasPlayerRow) {
        const userRating = (getLinkedChessComRating(joiningUser) > 0 && getLinkedChessComRating(joiningUser)) ||
                           (joiningUser?.fideRating > 0 && joiningUser.fideRating) ||
                           (getLinkedLichessRating(joiningUser) > 0 && getLinkedLichessRating(joiningUser)) ||
                           (joiningUser?.rating > 0 && joiningUser.rating) ||
                           0;
        tournament.playersList.push({
          name: registeredName,
          rating: userRating,
          major: joiningUser?.major || 'N/A'
        });
        tournament.players = tournament.playersList.length;
        const repaired = await tournament.save();
        return res.json({ message: 'Tournament registration restored!', data: repaired });
      }

      return res.status(400).json({ error: 'Already registered for this tournament' });
    }

    // Require profile availability for Knockout tournaments.
    if (isKnockout) {
      if (!joiningUser || !Array.isArray(joiningUser.availability) || joiningUser.availability.length === 0) {
        return res.status(400).json({
          error: "Campus Free Time & Match Schedule Required: Knockout tournaments require players to register their weekly free hours (Sunday–Thursday) in their Profile before joining.",
          requiresAvailability: true
        });
      }
    }

    // Auto-approve and add to players list immediately
    tournament.registrations.push({ email, name, status: 'Approved' });
    
    // Check if user is already in playersList (just in case)
    if (!tournament.playersList.some(p => stripStudentIdFromName(p.name).trim().toLowerCase() === name.toLowerCase())) {
      const userRating = isKnockout
        ? (getLinkedChessComRating(joiningUser) > 0 && getLinkedChessComRating(joiningUser)) ||
          (getLinkedLichessRating(joiningUser) > 0 && getLinkedLichessRating(joiningUser)) ||
          (joiningUser?.fideRating > 0 && joiningUser.fideRating) ||
          (joiningUser?.rating > 0 && joiningUser.rating) ||
          0
        : (getLinkedChessComRating(joiningUser) > 0 && getLinkedChessComRating(joiningUser)) ||
          (joiningUser?.fideRating > 0 && joiningUser.fideRating) ||
          (getLinkedLichessRating(joiningUser) > 0 && getLinkedLichessRating(joiningUser)) ||
          (joiningUser?.rating > 0 && joiningUser.rating) ||
          0;
      tournament.playersList.push({ 
        name, 
        rating: userRating, 
        major: joiningUser?.major || 'N/A' 
      });
      tournament.players = tournament.playersList.length;
    }

    const saved = await tournament.save();

    // 🔔 Notify all followers of the person who just joined
    if (joiningUser) {
      const followerEmails = (joiningUser.followers || []).map(e => e.toLowerCase());
      if (followerEmails.length > 0) {
        const notifPromises = followerEmails.map(followerEmail =>
          createNotification({
            recipientEmail: followerEmail,
            type: 'tournament_join',
            actorName: joiningUser.name || name,
            actorEmail: email.toLowerCase(),
            actorAvatar: joiningUser.profileImage || '',
            message: `${joiningUser.name || name} joined ${tournament.title}`,
            link: `/tournamentdetails?id=${tournament._id}`
          })
        );
        await Promise.all(notifPromises);
      }
    }

    res.json({ message: 'Successfully joined tournament!', data: sanitizeTournamentNames(saved.toObject()) });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST: leave a tournament
app.post('/api/tournaments/:id/leave', async (req, res) => {
  try {
    const { email, name } = req.body;
    if (!email || !name) return res.status(400).json({ error: 'Email and name required' });

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    if (tournament.status !== 'Upcoming') {
      return res.status(400).json({ error: 'Cannot leave an ongoing or completed tournament.' });
    }

    // Remove from registrations
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = name.trim().toLowerCase();
    tournament.registrations = tournament.registrations.filter(
      reg => reg.email?.trim().toLowerCase() !== normalizedEmail
    );
    
    // Remove from players list
    tournament.playersList = tournament.playersList.filter(
      p => p.name?.trim().toLowerCase() !== normalizedName
    );
    tournament.players = tournament.playersList.length;

    const saved = await tournament.save();
    res.json({ message: 'Successfully left tournament!', data: sanitizeTournamentNames(saved.toObject()) });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ============================================================
// NOTIFICATION ROUTES
// ============================================================

// GET: Fetch notifications for a user (last 30, newest first)
app.get('/api/notifications', async (req, res) => {
  try {
    const user = await getVerifiedRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to view notifications.' });
    const email = user.email;
    const notifications = await Notification.find({ recipientEmail: email.toLowerCase() })
      .select('type actorName actorAvatar message link read createdAt metadata')
      .sort({ createdAt: -1 })
      .limit(30);
    res.json(notifications);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

// POST: Mark all notifications as read for a user
app.post('/api/notifications/mark-read', express.json(), async (req, res) => {
  try {
    const user = await getVerifiedRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to update notifications.' });
    await Notification.updateMany({ recipientEmail: user.email.toLowerCase(), read: false }, { $set: { read: true } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to mark notifications read' });
  }
});

// POST: Mark a single notification as read
app.post('/api/notifications/mark-one-read', express.json(), async (req, res) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'id required' });
    const user = await getVerifiedRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to update notifications.' });
    await Notification.updateOne({ _id: id, recipientEmail: user.email.toLowerCase() }, { $set: { read: true } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to mark notification read' });
  }
});

// DELETE: Delete a single notification
app.delete('/api/notifications/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'id required' });
    const user = await getVerifiedRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to update notifications.' });
    await Notification.deleteOne({ _id: id, recipientEmail: user.email.toLowerCase() });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete notification' });
  }
});

// POST: Admin Broadcast / Direct Notification & Email Dispatch
app.post('/api/admin/broadcast-notification', requireCapability('broadcast.send'), async (req, res) => {
  try {
    const { 
      adminEmail, 
      recipientType, 
      targetEmail, 
      targetTournamentId,
      title, 
      message, 
      link, 
      sendEmailNotification, 
      sendInAppNotification 
    } = req.body;

    if (!title || !message) {
      return res.status(400).json({ error: 'Title and message body are required.' });
    }

    const shouldSendInApp = sendInAppNotification !== false;
    const shouldSendEmail = sendEmailNotification !== false;
    if (!shouldSendInApp && !shouldSendEmail) {
      return res.status(400).json({ error: 'Please select at least one delivery channel (In-App Notification or Real Email).' });
    }

    let recipients = [];
    if (recipientType === 'all') {
      const allUsers = await User.find({}, 'name email profileImage');
      recipients = allUsers;
    } else if (recipientType === 'specific') {
      if (!targetEmail) {
        return res.status(400).json({ error: 'Target email is required for direct player message.' });
      }
      const user = await User.findOne({ email: targetEmail.toLowerCase().trim() });
      if (user) {
        recipients = [user];
      } else {
        recipients = [{ email: targetEmail.toLowerCase().trim(), name: targetEmail.split('@')[0] }];
      }
    } else if (recipientType === 'tournament') {
      if (!targetTournamentId) return res.status(400).json({ error: 'Completed tournament is required for tournament-player broadcasts.' });
      const tournament = await Tournament.findById(targetTournamentId);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (String(tournament.status || '').toLowerCase() !== 'completed') {
        return res.status(400).json({ error: 'Feedback requests can only be sent for completed tournaments.' });
      }
      const registrationsByEmail = new Map();
      (tournament.registrations || []).forEach(registration => {
        const email = registration.email?.trim().toLowerCase();
        if (!email || String(registration.status || '').toLowerCase() === 'rejected') return;
        if (!registrationsByEmail.has(email)) registrationsByEmail.set(email, registration.name || email.split('@')[0]);
      });
      const emails = Array.from(registrationsByEmail.keys());
      const users = emails.length ? await User.find({ email: { $in: emails } }, 'name email profileImage').lean() : [];
      const usersByEmail = new Map(users.map(user => [user.email?.trim().toLowerCase(), user]));
      recipients = emails.map(email => {
        const user = usersByEmail.get(email);
        return user || { email, name: registrationsByEmail.get(email), profileImage: '' };
      });
    }

    if (recipients.length === 0) {
      return res.status(400).json({ error: 'No recipients found to dispatch notification.' });
    }

    let inAppCount = 0;
    let emailSuccessCount = 0;

    // 1. In-App Notifications
    if (shouldSendInApp) {
      const notifDocs = recipients.map(r => ({
        recipientEmail: r.email.toLowerCase(),
        type: 'broadcast',
        actorName: 'ZC Chess Administration',
        actorEmail: adminEmail,
        message: `📢 ${title}: ${message.length > 90 ? message.substring(0, 90) + '...' : message}`,
        link: link || '/community',
        read: false,
        createdAt: new Date()
      }));

      if (notifDocs.length > 0) {
        await Notification.insertMany(notifDocs);
        inAppCount = notifDocs.length;
      }
    }

    // 2. Email Notifications
    let lastEmailError = '';
    if (shouldSendEmail) {
      const appBaseUrl = getAppBaseUrl();
      for (const r of recipients) {
        const html = generateClubEmailHtml({
          title,
          recipientName: r.name,
          message,
          actionLabel: 'Open ZC Chess Club →',
          actionUrl: link || '/',
          senderName: 'ZC Chess Club Administration'
        });

        const mailResult = await deliverDirectOrQueueEmail({
          to: r.email,
          subject: `[ZC Chess Club] ${title}`,
          html,
          text: `${title}\n\n${message}\n\nVisit: ${appBaseUrl}${link || '/'}`
        });

        if (mailResult.sent || mailResult.simulated) {
          emailSuccessCount++;
        } else if (mailResult.error) {
          lastEmailError = mailResult.error;
        }
      }
    }

    // 3. Save to Broadcast / Sent Emails History Log
    try {
      await BroadcastLog.create({
        adminEmail,
        recipientType,
        targetEmail: recipientType === 'specific' ? targetEmail : '',
        tournamentId: recipientType === 'tournament' ? targetTournamentId : '',
        recipientCount: recipients.length,
        title,
        message,
        link: link || '/',
        channels: {
          inApp: shouldSendInApp,
          email: shouldSendEmail
        },
        inAppCount,
        emailCount: emailSuccessCount,
        createdAt: new Date()
      });
    } catch (logErr) {
      console.warn('Could not save BroadcastLog:', logErr.message);
    }

    if (inAppCount === 0 && emailSuccessCount === 0) {
      return res.status(502).json({
        error: lastEmailError
          ? `No notifications were delivered: ${lastEmailError}`
          : 'No notifications were delivered. Check email delivery configuration and retry.',
        inAppCount,
        emailSuccessCount,
        totalRecipients: recipients.length
      });
    }

    res.json({
      success: true,
      message: `Dispatched successfully to ${recipients.length} ${recipientType === 'tournament' ? 'tournament player(s)' : 'tactician(s)'}! (${inAppCount} in-app notification(s), ${emailSuccessCount} email(s) sent)`,
      inAppCount,
      emailSuccessCount,
      totalRecipients: recipients.length
    });
  } catch (err) {
    console.error('Broadcast notification dispatch failed.');
    res.status(500).json({ error: 'Failed to dispatch broadcast notification' });
  }
});

// GET: Fetch all sent broadcasts / dispatched emails log (staff only)
app.get('/api/admin/broadcast-logs', requireCapability('broadcast.send'), async (req, res) => {
  try {
    const logs = await BroadcastLog.find().sort({ createdAt: -1 }).limit(100);
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch broadcast logs' });
  }
});

// DELETE: Delete a broadcast log record
app.delete('/api/admin/broadcast-logs/:id', requireCapability('broadcast.delete'), async (req, res) => {
  try {
    const { id } = req.params;
    await BroadcastLog.findByIdAndDelete(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete broadcast log' });
  }
});


// ============================================================
// CONTACT MESSAGES / INQUIRIES
// ============================================================

// POST: submit a message from Contact Us form
app.post('/api/contact', express.json(), async (req, res) => {
  try {
    const { name, email, category, subject, message } = req.body;
    if (!name || !email || !message) {
      return res.status(400).json({ error: 'Name, email, and message are required' });
    }

    const newMsg = new ContactMessage({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      category: category || 'General Inquiry',
      subject: (subject || '').trim(),
      message: message.trim()
    });

    const savedMsg = await newMsg.save();

    // Notify admins / staff
    try {
      const admins = await User.find({ role: { $in: ['admin', 'president', 'vice_president', 'oc', 'vice_head_oc', 'hr', 'vice_head_hr', 'pr', 'vice_head_pr', 'media', 'vice_head_media'] } });
      for (const admin of admins) {
        await createNotification({
          recipientEmail: admin.email,
          type: 'system',
          actorName: name,
          actorEmail: email,
          message: `📬 New inquiry from ${name}: "${(subject || message).substring(0, 45)}..."`,
          link: '/admin?tab=inquiries'
        });
      }
    } catch (notifErr) {
      console.warn('Could not broadcast contact message notification:', notifErr.message);
    }

    res.status(201).json({ message: 'Message sent successfully!', data: savedMsg });
  } catch (error) {
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// GET: fetch all contact messages (staff only)
app.get('/api/contact', requireCapability('inquiries.manage'), async (req, res) => {
  try {
    const messages = await ContactMessage.find().sort({ createdAt: -1 });
    res.json(messages);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

// PUT: toggle or mark contact message read status
app.put('/api/contact/:id/read', requireCapability('inquiries.manage'), express.json(), async (req, res) => {
  try {
    const msg = await ContactMessage.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    msg.read = !msg.read;
    await msg.save();
    res.json({ success: true, data: msg });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update message status' });
  }
});

// DELETE: delete a contact message
app.delete('/api/contact/:id', requireCapability('inquiries.manage'), async (req, res) => {
  try {
    const deleted = await ContactMessage.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Message not found' });
    res.json({ success: true, message: 'Message deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

// --- Puzzle Tournament Routes ---

// GET: Return a player's puzzle, rating, and coach-assessment history
app.get('/api/profile/progress', async (req, res) => {
  try {
    const requestUser = await getVerifiedRequestUser(req);
    if (!requestUser) {
      return res.status(401).json({ error: 'Sign in to view progress history.' });
    }

    const targetUserId = String(req.query.userId || '').trim();
    const targetEmail = String(req.query.email || '').trim().toLowerCase();
    let user = null;

    if (req.query.me === '1' || (!targetUserId && !targetEmail)) {
      user = await User.findById(requestUser._id);
    } else if (targetUserId && mongoose.Types.ObjectId.isValid(targetUserId)) {
      user = await User.findById(targetUserId);
    } else if (targetEmail) {
      const emailRegex = new RegExp(`^${targetEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
      user = await User.findOne({ email: emailRegex });
    }

    if (!user) return res.status(404).json({ error: 'User account not found' });

    const isOwner = String(requestUser._id) === String(user._id);
    const canViewProgress = isOwner || userHasCapability(requestUser, 'training.view');
    if (!canViewProgress) {
      return res.status(403).json({ error: 'Progress history is available to the player and training staff' });
    }

    const cleanTargetEmail = String(user.email || '').trim().toLowerCase();
    const emailRegex = new RegExp(`^${cleanTargetEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');

    const currentRatings = {
      fideRating: Number(user.fideRating) || 0,
      chessComRating: Number(user.chessComRating) || 0,
      lichessRating: getLinkedLichessRating(user)
    };
    if (
      (!user.ratingHistory || user.ratingHistory.length === 0) &&
      Object.values(currentRatings).some((rating) => rating > 0)
    ) {
      user.ratingHistory = [{
        ...currentRatings,
        recordedAt: new Date(),
        weekStart: getUtcWeekStart(),
        source: 'baseline'
      }];
      await user.save();
    }

    const [tournaments, assessments] = await Promise.all([
      PuzzleTournament.find({
        leaderboard: { $elemMatch: { email: emailRegex } }
      }).select('title startDate puzzles leaderboard').lean(),
      TrainingAssessment.find({ traineeEmail: user.email.toLowerCase() }).sort({ weekStart: 1 }).lean()
    ]);

    const puzzleAccuracy = buildPuzzleAccuracyHistory(tournaments, user.email);

    res.json({
      currentRatings,
      ratingHistory: (user.ratingHistory || []).map((snapshot) => ({
        recordedAt: snapshot.recordedAt,
        weekStart: snapshot.weekStart,
        fideRating: snapshot.fideRating || 0,
        chessComRating: snapshot.chessComRating || 0,
        lichessRating: snapshot.lichessRating || 0,
        source: snapshot.source || 'rating_update'
      })),
      puzzleAccuracy,
      assessments: assessments.map((assessment) => ({
        weekStart: assessment.weekStart,
        skillTier: assessment.skillTier,
        trainerName: assessment.trainerName,
        notes: assessment.notes,
        updatedAt: assessment.updatedAt
      }))
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch player progress' });
  }
});

// POST: Save the training team's weekly skill assessment for a player
app.post('/api/training-assessments', async (req, res) => {
  try {
    const trainerEmail = String(req.body.trainerEmail || '').trim().toLowerCase();
    const traineeEmail = String(req.body.traineeEmail || '').trim().toLowerCase();
    const skillTier = String(req.body.skillTier || '').trim().toLowerCase();
    const allowedTiers = ['new', 'beginner', 'intermediate', 'advanced'];
    if (!trainerEmail || !traineeEmail || !allowedTiers.includes(skillTier)) {
      return res.status(400).json({ error: 'Trainer, trainee, and a valid skill tier are required' });
    }
    if (trainerEmail === traineeEmail) {
      return res.status(400).json({ error: 'Trainers cannot assess their own account' });
    }

    const trainerRegex = new RegExp(`^${trainerEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const traineeRegex = new RegExp(`^${traineeEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
    const trainer = await User.findOne({ email: trainerRegex });
    if (!trainer || !userHasCapability(trainer, 'training.manage')) {
      return res.status(403).json({ error: 'Training staff access is required to record assessments' });
    }

    const trainee = await User.findOne({ email: traineeRegex });
    if (!trainee) return res.status(404).json({ error: 'Trainee account not found' });

    const weekStart = getUtcWeekStart();
    if (!weekStart) throw new Error('Could not determine the current assessment week');
    const assessment = await TrainingAssessment.findOneAndUpdate(
      { traineeEmail: trainee.email.toLowerCase(), weekStart },
      {
        $set: {
          traineeEmail: trainee.email.toLowerCase(),
          traineeName: trainee.name || trainee.email,
          trainerEmail: trainer.email.toLowerCase(),
          trainerName: trainer.name || trainer.email,
          weekStart,
          skillTier,
          notes: String(req.body.notes || '').trim().slice(0, 500),
          updatedAt: new Date()
        }
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    res.json({ assessment });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save training assessment' });
  }
});

// POST: create a new puzzle tournament
app.post('/api/puzzle-tournaments', requireCapability('puzzle.create'), async (req, res) => {
  try {
    const { title, startDate, startTime, endDate, endTime, timeLimit, puzzles } = req.body;
    if (!title || !startDate || !puzzles || puzzles.length === 0) {
      return res.status(400).json({ error: 'Title, startDate, and at least one puzzle are required' });
    }

    const newTournament = new PuzzleTournament({
      title,
      startDate,
      startTime: startTime || "",
      endDate: endDate || "",
      endTime: endTime || "",
      timeLimit: timeLimit || 60,
      puzzles,
      leaderboard: []
    });

    const saved = await newTournament.save();
    checkAndAutoBroadcastPuzzleTournaments().catch(err => console.warn('[Auto-Broadcast on create error]:', err.message));
    res.status(201).json({ message: 'Puzzle tournament created successfully!', data: saved });
  } catch (error) {
    res.status(500).json({ error: 'Failed to create puzzle tournament' });
  }
});

// GET: fetch all puzzle tournaments
const annotatePuzzleTournamentForViewer = (tournament, viewerEmail, { staff = false } = {}) => {
  const safe = sanitizePublicPersonalData(tournament);
  const norm = String(viewerEmail || '').trim().toLowerCase();
  const viewerIsParticipant = Boolean(norm) && (Array.isArray(tournament?.participants) ? tournament.participants : [])
    .some((p) => p?.email && String(p.email).trim().toLowerCase() === norm);
  // The answers travel only to staff, and to a participant who is playing, because the board
  // needs the continuation to answer the opponent's reply. Everyone else gets the position.
  if (Array.isArray(safe.puzzles)) {
    const includeAnswers = staff || viewerIsParticipant;
    safe.puzzles = safe.puzzles.map((puzzle) => publicPuzzleView(puzzle, { includeAnswers }));
  }
  if (!norm) return safe;
  const rawParticipants = Array.isArray(tournament?.participants) ? tournament.participants : [];
  const rawLeaderboard = Array.isArray(tournament?.leaderboard) ? tournament.leaderboard : [];
  const inParticipants = rawParticipants.some((p) => p?.email && String(p.email).trim().toLowerCase() === norm);
  const myLeaderboardEntry = rawLeaderboard.find((e) => e?.email && String(e.email).trim().toLowerCase() === norm);
  safe.viewerHasJoined = Boolean(inParticipants || myLeaderboardEntry);
  safe.viewerInProgress = Boolean(myLeaderboardEntry && myLeaderboardEntry.completed === false);
  safe.viewerHasCompleted = Boolean(myLeaderboardEntry && myLeaderboardEntry.completed !== false);
  if (Array.isArray(safe.participants)) {
    safe.participants = safe.participants.map((p, idx) => ({
      ...p,
      isSelf: Boolean(rawParticipants[idx]?.email && String(rawParticipants[idx].email).trim().toLowerCase() === norm)
    }));
  }
  if (Array.isArray(safe.leaderboard)) {
    safe.leaderboard = safe.leaderboard.map((e, idx) => ({
      ...e,
      isSelf: Boolean(rawLeaderboard[idx]?.email && String(rawLeaderboard[idx].email).trim().toLowerCase() === norm)
    }));
  }
  return safe;
};

app.get('/api/puzzle-tournaments', async (req, res) => {
  try {
    const viewer = await getVerifiedRequestUser(req).catch(() => null);
    const viewerEmail = viewer?.email ? String(viewer.email).trim().toLowerCase() : '';
    const viewerIsStaff = Boolean(viewer) && userHasCapability(viewer, 'puzzle.view');
    const tournaments = await PuzzleTournament.find().sort({ createdAt: -1 }).lean();
    res.set('Cache-Control', viewerEmail ? 'private, no-store' : 'public, max-age=30, stale-while-revalidate=60')
      .json(tournaments.map((t) => annotatePuzzleTournamentForViewer(t, viewerEmail, { staff: viewerIsStaff })));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch puzzle tournaments' });
  }
});

// GET: fetch a single puzzle tournament
app.get('/api/puzzle-tournaments/:id', async (req, res) => {
  try {
    const viewer = await getVerifiedRequestUser(req).catch(() => null);
    const viewerEmail = viewer?.email ? String(viewer.email).trim().toLowerCase() : '';
    const viewerIsStaff = Boolean(viewer) && userHasCapability(viewer, 'puzzle.view');
    const tournament = await PuzzleTournament.findById(req.params.id).lean();
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    res.set('Cache-Control', viewerEmail ? 'private, no-store' : 'public, max-age=30, stale-while-revalidate=60')
      .json(annotatePuzzleTournamentForViewer(tournament, viewerEmail, { staff: viewerIsStaff }));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch tournament' });
  }
});

// POST: register a tactician before a puzzle tournament starts
app.post('/api/puzzle-tournaments/:id/register', async (req, res) => {
  try {
    const { name, email } = req.body;
    if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });

    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const now = new Date();
    const startAt = parseTournamentDateTime(tournament.startDate, tournament.startTime, false);
    const endAt = parseTournamentDateTime(tournament.endDate, tournament.endTime, true);
    if (startAt && now >= startAt) return res.status(403).json({ error: 'Registration is closed because this challenge has started.' });
    if (endAt && now > endAt) return res.status(403).json({ error: 'This challenge is closed.' });

    const normalizedEmail = emailCheck.email;
    const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail}$`, 'i') }, { name: 1 });
    const displayName = (name && name.trim() && name.trim() !== 'ZC Chess Club')
      ? name.trim()
      : (registeredUser?.name?.trim() || (name && name.trim()) || normalizedEmail.split('@')[0] || 'Tactician');
    tournament.participants = tournament.participants || [];
    if (!tournament.participants.some((participant) => participant.email.toLowerCase() === normalizedEmail)) {
      tournament.participants.push({ name: displayName, email: normalizedEmail });
      await tournament.save();
    }

    res.json({ message: 'Registered successfully!', data: sanitizePublicPersonalData(tournament.toObject()) });
  } catch (error) {
    res.status(500).json({ error: 'Failed to register for tournament' });
  }
});

// POST: record that a player has initiated their 1 single challenge attempt
app.post('/api/puzzle-tournaments/:id/start-attempt', async (req, res) => {
  try {
    const { name, email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const normalizedEmail = email.trim().toLowerCase();
    tournament.participants = tournament.participants || [];

    const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail}$`, 'i') }, { name: 1 });
    const displayName = (name && name.trim() && name.trim() !== 'ZC Chess Club')
      ? name.trim()
      : (registeredUser?.name?.trim() || (name && name.trim()) || normalizedEmail.split('@')[0] || 'Tactician');

    if (!tournament.participants.some(p => p.email && p.email.trim().toLowerCase() === normalizedEmail)) {
      tournament.participants.push({ name: displayName, email: normalizedEmail, registeredAt: new Date() });
    }

    tournament.leaderboard = tournament.leaderboard || [];
    if (!tournament.leaderboard.some(entry => entry.email && entry.email.trim().toLowerCase() === normalizedEmail)) {
      tournament.leaderboard.push({
        name: displayName,
        email: normalizedEmail,
        score: 0,
        solvedCount: 0,
        progress: 0,
        completed: false
      });
    }

    const saved = await tournament.save();
    res.json({ message: 'Attempt logged.', data: sanitizePublicPersonalData(saved.toObject()) });
  } catch (error) {
    res.status(500).json({ error: 'Failed to record attempt start' });
  }
});

// DELETE: admin removes a registered tactician from a puzzle tournament
app.delete('/api/puzzle-tournaments/:id/participants/:email', requireCapability('puzzle.manage'), async (req, res) => {
  try {
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const identifier = decodeURIComponent(req.params.email || '').trim().toLowerCase();
    const matchesIdentifier = (doc) => {
      if (!doc) return false;
      if (doc._id && String(doc._id).toLowerCase() === identifier) return true;
      if (doc.email && String(doc.email).trim().toLowerCase() === identifier) return true;
      if (doc.name && String(doc.name).trim().toLowerCase() === identifier) return true;
      return false;
    };
    const originalParticipantCount = (tournament.participants || []).length;
    const originalLeaderboardCount = (tournament.leaderboard || []).length;
    tournament.participants = (tournament.participants || []).filter(
      (participant) => !matchesIdentifier(participant)
    );
    tournament.leaderboard = (tournament.leaderboard || []).filter(
      (entry) => !matchesIdentifier(entry)
    );
    if (tournament.participants.length === originalParticipantCount && tournament.leaderboard.length === originalLeaderboardCount) {
      return res.status(404).json({ error: 'Player is not registered or scored in this tournament' });
    }

    const saved = await tournament.save();
    res.json({ message: 'Player removed successfully!', data: saved });
  } catch (error) {
    res.status(500).json({ error: 'Failed to remove participant' });
  }
});

// PUT: update an entire puzzle tournament (dates, times, puzzles, etc.)
app.put('/api/puzzle-tournaments/:id', requireCapability('puzzle.edit'), async (req, res) => {
  try {
    const { title, startDate, startTime, endDate, endTime, timeLimit, image, puzzles } = req.body;
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    if (title !== undefined) tournament.title = title;
    if (startDate !== undefined) tournament.startDate = startDate;
    if (startTime !== undefined) tournament.startTime = startTime;
    if (endDate !== undefined) tournament.endDate = endDate;
    if (endTime !== undefined) tournament.endTime = endTime;
    if (timeLimit !== undefined) tournament.timeLimit = timeLimit;
    if (image !== undefined) tournament.image = image;
    if (puzzles !== undefined) tournament.puzzles = puzzles;

    const saved = await tournament.save();
    checkAndAutoBroadcastPuzzleTournaments().catch(err => console.warn('[Auto-Broadcast on update error]:', err.message));
    res.json({ message: 'Puzzle tournament updated successfully!', data: saved });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update puzzle tournament' });
  }
});

// DELETE: delete a puzzle tournament
app.delete('/api/puzzle-tournaments/:id', requireCapability('puzzle.manage'), async (req, res) => {
  try {
    const deleted = await PuzzleTournament.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Tournament not found' });
    res.json({ message: 'Puzzle tournament deleted successfully!' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete tournament' });
  }
});

// POST: add a puzzle to an existing tournament
app.post('/api/puzzle-tournaments/:id/puzzles', requireCapability('puzzle.edit'), async (req, res) => {
  try {
    const { initialFen, mateIn, correctMoves, description, timeLimit } = req.body;
    if (!initialFen || !correctMoves || correctMoves.length === 0) {
      return res.status(400).json({ error: 'initialFen and correctMoves are required' });
    }

    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    tournament.puzzles.push({
      initialFen,
      mateIn: mateIn !== undefined ? mateIn : 1,
      correctMoves,
      description: description || "",
      timeLimit: timeLimit !== undefined && timeLimit !== null && timeLimit !== "" ? Number(timeLimit) : null
    });

    const saved = await tournament.save();
    res.status(201).json({ message: 'Puzzle added successfully!', data: saved });
  } catch (error) {
    res.status(500).json({ error: 'Failed to add puzzle' });
  }
});

// Records one solved puzzle for a player and returns the numbers that follow from it.
// Both answer routes go through here, so a solve is counted once and the same way.
const recordPuzzleSolve = async (tournament, puzzle, email, { timeRemaining, hintUsed } = {}) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  tournament.leaderboard = tournament.leaderboard || [];
  let entry = tournament.leaderboard.find((row) => row.email && row.email.trim().toLowerCase() === normalizedEmail);
  if (!entry) {
    const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }, { name: 1 });
    entry = {
      name: registeredUser?.name?.trim() || normalizedEmail.split('@')[0] || 'Tactician',
      email: normalizedEmail,
      score: 0,
      solvedCount: 0,
      progress: 0,
      completed: false,
      solvedPuzzles: []
    };
    tournament.leaderboard.push(entry);
  }
  entry.solvedPuzzles = entry.solvedPuzzles || [];
  if (entry.solvedPuzzles.some((row) => String(row.puzzleId) === String(puzzle._id))) {
    return { alreadySolved: true, score: entry.score, solvedCount: entry.solvedCount };
  }
  const points = pointsForSolve({ timeRemaining, hintUsed: Boolean(hintUsed) });
  entry.solvedPuzzles.push({ puzzleId: String(puzzle._id), points, solvedAt: new Date() });
  entry.score = entry.solvedPuzzles.reduce((sum, row) => sum + (Number(row.points) || 0), 0);
  entry.solvedCount = entry.solvedPuzzles.length;
  entry.progress = Math.max(Number(entry.progress) || 0, entry.solvedCount);
  await tournament.save();
  return { points, score: entry.score, solvedCount: entry.solvedCount };
};

// POST: the square to look at for the next player move. It names a piece, not the move.
app.post('/api/puzzle-tournaments/:id/puzzles/:puzzleId/hint', async (req, res) => {
  try {
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    const puzzle = (tournament.puzzles || []).find((p) => String(p._id) === String(req.params.puzzleId));
    if (!puzzle) return res.status(404).json({ error: 'Puzzle not found' });
    const ply = Number(req.body?.ply);
    const line = Array.isArray(puzzle.correctMoves) ? puzzle.correctMoves : [];
    const next = Number.isInteger(ply) && ply >= 0 && ply < line.length ? String(line[ply]) : '';
    if (!next || next.length < 4) return res.json({ fromSquare: null });
    return res.json({ fromSquare: next.slice(0, 2) });
  } catch (error) {
    console.error('Puzzle hint error:', error.message);
    return res.status(500).json({ error: 'Failed to get a hint.' });
  }
});

// POST: one player move, so the board never has to hold the rest of the line.
// Returns the opponent's reply only, and the score when the move finishes the puzzle.
app.post('/api/puzzle-tournaments/:id/puzzles/:puzzleId/move', async (req, res) => {
  try {
    const { email, from, to, promotion, ply, timeRemaining, hintUsed } = req.body || {};
    if (!email) return res.status(400).json({ error: 'An email is required to play.' });
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    const puzzle = (tournament.puzzles || []).find((p) => String(p._id) === String(req.params.puzzleId));
    if (!puzzle) return res.status(404).json({ error: 'Puzzle not found' });

    const step = resolvePuzzleMove(puzzle.correctMoves, { from, to, promotion, ply });
    if (!step.correct) return res.json({ correct: false, reason: step.reason });

    if (!step.done) return res.json({ correct: true, opponentMove: step.opponentMove, done: false });

    const scored = await recordPuzzleSolve(tournament, puzzle, email, { timeRemaining, hintUsed });
    return res.json({ correct: true, opponentMove: null, done: true, ...scored });
  } catch (error) {
    console.error('Puzzle move error:', error.message);
    return res.status(500).json({ error: 'Failed to check the move.' });
  }
});

// POST: a player's line for one puzzle, checked and scored on the server.
// The client used to compare against correctMoves it held itself and then post its own
// score; this is the same rule with the answers and the arithmetic out of reach.
app.post('/api/puzzle-tournaments/:id/puzzles/:puzzleId/answer', async (req, res) => {
  try {
    const { email, moves, timeRemaining, hintUsed } = req.body || {};
    if (!email) return res.status(400).json({ error: 'An email is required to submit an answer.' });

    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const puzzle = (tournament.puzzles || []).find((p) => String(p._id) === String(req.params.puzzleId));
    if (!puzzle) return res.status(404).json({ error: 'Puzzle not found' });

    const normalizedEmail = String(email).trim().toLowerCase();
    tournament.leaderboard = tournament.leaderboard || [];
    let entry = tournament.leaderboard.find((row) => row.email && row.email.trim().toLowerCase() === normalizedEmail);
    if (!entry) {
      const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }, { name: 1 });
      entry = {
        name: registeredUser?.name?.trim() || normalizedEmail.split('@')[0] || 'Tactician',
        email: normalizedEmail,
        score: 0,
        solvedCount: 0,
        progress: 0,
        completed: false,
        solvedPuzzles: []
      };
      tournament.leaderboard.push(entry);
    }
    entry.solvedPuzzles = entry.solvedPuzzles || [];

    const verdict = evaluateAnswer(puzzle.correctMoves, moves);
    if (!verdict.correct) {
      return res.json({ correct: false, reason: verdict.reason, at: verdict.at });
    }

    const already = entry.solvedPuzzles.some((row) => String(row.puzzleId) === String(puzzle._id));
    if (already) {
      return res.json({ correct: true, alreadySolved: true, score: entry.score, solvedCount: entry.solvedCount });
    }

    const points = pointsForSolve({ timeRemaining, hintUsed: Boolean(hintUsed) });
    entry.solvedPuzzles.push({ puzzleId: String(puzzle._id), points, solvedAt: new Date() });
    entry.score = entry.solvedPuzzles.reduce((sum, row) => sum + (Number(row.points) || 0), 0);
    entry.solvedCount = entry.solvedPuzzles.length;
    entry.progress = Math.max(Number(entry.progress) || 0, entry.solvedCount);
    await tournament.save();

    return res.json({ correct: true, points, score: entry.score, solvedCount: entry.solvedCount });
  } catch (error) {
    console.error('Puzzle answer error:', error.message);
    return res.status(500).json({ error: 'Failed to record the answer.' });
  }
});

// DELETE: remove a puzzle from a tournament by puzzle index or id
app.delete('/api/puzzle-tournaments/:id/puzzles/:puzzleIdOrIndex', requireCapability('puzzle.edit'), async (req, res) => {
  try {
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const param = req.params.puzzleIdOrIndex;
    if (!isNaN(param)) {
      const idx = parseInt(param, 10);
      if (idx >= 0 && idx < tournament.puzzles.length) {
        tournament.puzzles.splice(idx, 1);
      } else {
        return res.status(400).json({ error: 'Invalid puzzle index' });
      }
    } else {
      tournament.puzzles = tournament.puzzles.filter(p => p._id && p._id.toString() !== param);
    }

    const saved = await tournament.save();
    res.json({ message: 'Puzzle removed successfully!', data: saved });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete puzzle' });
  }
});

// POST: submit a score and update the leaderboard
app.post('/api/puzzle-tournaments/:id/submit-score', async (req, res) => {
  try {
    let { name, email, score, solvedCount, progress, completed } = req.body;
    if (!email && req.headers['x-user-email']) email = req.headers['x-user-email'];
    if (!email && req.headers['x-admin-email']) email = req.headers['x-admin-email'];

    if (!email || score === undefined || solvedCount === undefined) {
      return res.status(400).json({ error: 'Valid email, score, and solvedCount are required to submit scores.' });
    }

    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const now = new Date();
    const startAt = parseTournamentDateTime(tournament.startDate, tournament.startTime, false);
    const endAt = parseTournamentDateTime(tournament.endDate, tournament.endTime, true);

    // NOTE: We do NOT block score submission based on start time — the client enforces
    // timing. A hard 403 here causes silent score loss when clocks are slightly off.
    if (endAt && now > endAt) {
      // If challenge has concluded, still allow recording score within grace period
      const gracePeriodMs = 1000 * 60 * 60 * 24; // 24h grace
      if (now.getTime() - endAt.getTime() > gracePeriodMs) {
        return res.json({ message: 'This challenge is closed.', data: tournament });
      }
    }

    const normalizedEmail = email.trim().toLowerCase();
    const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail}$`, 'i') }, { name: 1 });
    const displayName = (name && name.trim() && name.trim() !== 'ZC Chess Club')
      ? name.trim()
      : (registeredUser?.name?.trim() || (name && name.trim()) || normalizedEmail.split('@')[0] || 'Tactician');

    tournament.leaderboard = tournament.leaderboard || [];
    tournament.participants = tournament.participants || [];
    const isCompleted = completed !== false;
    const requestedProgress = Number(progress);
    const progressValue = Number.isFinite(requestedProgress)
      ? Math.max(0, Math.min(tournament.puzzles.length, Math.floor(requestedProgress)))
      : (isCompleted ? tournament.puzzles.length : Math.min(Number(solvedCount) || 0, tournament.puzzles.length));

    // Ensure player is also listed in participants roster
    if (!tournament.participants.some(p => p.email && p.email.trim().toLowerCase() === normalizedEmail)) {
      tournament.participants.push({ name: displayName, email: normalizedEmail, registeredAt: new Date() });
    }

    const existingIndex = tournament.leaderboard.findIndex(entry => entry.email && entry.email.trim().toLowerCase() === normalizedEmail);
    if (existingIndex !== -1) {
      const existingEntry = tournament.leaderboard[existingIndex];
      if (!(existingEntry.completed !== false && !isCompleted)) {
        existingEntry.name = displayName;
        // Solved puzzles validated by the server are the only source of a score once any
        // exist; a number posted in the body cannot raise it.
        const serverScored = Array.isArray(existingEntry.solvedPuzzles) && existingEntry.solvedPuzzles.length > 0;
        existingEntry.score = serverScored
          ? existingEntry.solvedPuzzles.reduce((sum, row) => sum + (Number(row.points) || 0), 0)
          : Math.max(0, Number(score) || 0);
        existingEntry.solvedCount = serverScored
          ? existingEntry.solvedPuzzles.length
          : Math.max(0, Number(solvedCount) || 0);
        existingEntry.progress = Math.max(Number(existingEntry.progress) || 0, progressValue);
        existingEntry.completed = existingEntry.completed !== false || isCompleted;
      }
    } else {
      tournament.leaderboard.push({
        name: displayName,
        email: normalizedEmail,
        score: Math.max(0, Number(score) || 0),
        solvedCount: Math.max(0, Number(solvedCount) || 0),
        progress: progressValue,
        completed: isCompleted
      });
    }

    // Sort leaderboard descending
    tournament.leaderboard.sort((a, b) => (b.score || 0) - (a.score || 0));

    const saved = await tournament.save();

    res.json({ message: 'Score submitted successfully!', data: sanitizePublicPersonalData(saved.toObject()) });
  } catch (error) {
    res.status(500).json({ error: 'Failed to submit score' });
  }
});

// POST: Broadcast puzzle arena champion alert to all tacticians (only after challenge deadline passed or forced by admin)
app.post('/api/puzzle-tournaments/:id/broadcast-winner', requireCapability('puzzle.manage'), async (req, res) => {
  try {
    const tournament = await PuzzleTournament.findById(req.params.id);
    if (!tournament) return res.status(404).json({ error: "Puzzle arena not found" });

    const { force } = req.body || {};
    const now = new Date();
    const endAt = parseTournamentDateTime(tournament.endDate, tournament.endTime, true);

    if (!endAt && !force) {
      return res.status(400).json({ error: "This challenge does not have an end deadline configured and cannot be officially closed yet." });
    }

    if (!force && endAt && now < endAt) {
      return res.status(400).json({
        error: `Cannot broadcast official results until the puzzle challenge is finished (deadline: ${tournament.endDate} ${tournament.endTime || '23:59'}).`
      });
    }

    if (!tournament.leaderboard || tournament.leaderboard.length === 0) {
      return res.status(400).json({ error: "No scores recorded on this arena leaderboard yet." });
    }

    const sorted = [...tournament.leaderboard].sort((a, b) => (b.score || 0) - (a.score || 0));
    const p1 = sorted[0];
    const p2 = sorted[1];
    const p3 = sorted[2];

    await broadcastWinnerNotification({
      tournamentTitle: tournament.title,
      tournamentType: "Puzzle Tactics Arena",
      winnerName: p1.name,
      winnerEmail: p1.email,
      winnerScoreOrPoints: `${p1.score} pts (${p1.solvedCount || 0} solved)`,
      runnerUpName: p2 ? p2.name : '',
      runnerUpScoreOrPoints: p2 ? `${p2.score} pts (${p2.solvedCount || 0} solved)` : '',
      thirdPlaceName: p3 ? p3.name : '',
      thirdPlaceScoreOrPoints: p3 ? `${p3.score} pts (${p3.solvedCount || 0} solved)` : '',
      link: `/puzzlechallenge`
    });

    tournament.winnersBroadcasted = true;
    await tournament.save();

    res.json({ success: true, message: `Champion alert for ${p1.name} broadcast to all members!` });
  } catch (err) {
    res.status(500).json({ error: "Failed to broadcast puzzle winner" });
  }
});

// ============================================================
// MEMBER FEEDBACK & WARNINGS SYSTEM
// ============================================================
const MemberFeedbackSchema = new mongoose.Schema({
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorName: { type: String, required: true },
  authorRoleSnapshot: { type: String, default: '' },
  period: { type: String, required: true, trim: true },
  ratings: {
    attendance: { type: Number, min: 1, max: 5, required: true },
    taskCommitment: { type: Number, min: 1, max: 5, required: true },
    teamwork: { type: Number, min: 1, max: 5, required: true },
    initiative: { type: Number, min: 1, max: 5, required: true },
    communication: { type: Number, min: 1, max: 5, required: true }
  },
  averageRating: { type: Number, required: true },
  strength: { type: String, required: true },
  improvement: { type: String, required: true },
  extraNotes: { type: String, default: '' },
  internalNote: { type: String, default: '' }
}, { timestamps: true, collection: 'member_feedbacks' });
MemberFeedbackSchema.index({ memberId: 1, authorId: 1, period: 1 }, { unique: true });
const MemberFeedback = mongoose.model('MemberFeedback', MemberFeedbackSchema);

const MemberWarningSchema = new mongoose.Schema({
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  issuedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  issuedByName: { type: String, required: true },
  reason: { type: String, required: true },
  eventDate: { type: String, default: '' },
  warningNumber: { type: Number, default: 1 },
  status: { type: String, enum: ['active', 'revoked'], default: 'active' },
  revokedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  revokedByName: { type: String, default: '' },
  revokeReason: { type: String, default: '' },
  revokedAt: { type: Date, default: null },
  removedRolesSnapshot: {
    role: { type: String, default: null },
    clubRoles: [{
      department: { type: String },
      position: { type: String },
      assignedAt: { type: Date }
    }]
  }
}, { timestamps: true, collection: 'member_warnings' });
MemberWarningSchema.index({ memberId: 1, status: 1, createdAt: -1 });
const MemberWarning = mongoose.model('MemberWarning', MemberWarningSchema);

const MemberModerationAuditLogSchema = new mongoose.Schema({
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  actorName: { type: String, required: true },
  action: {
    type: String,
    enum: ['feedback_created', 'feedback_updated', 'warning_issued', 'third_warning_roles_removed', 'warning_revoked', 'roles_restored'],
    required: true
  },
  summary: { type: String, required: true },
  details: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true, collection: 'member_moderation_audit_logs' });
const MemberModerationAuditLog = mongoose.model('MemberModerationAuditLog', MemberModerationAuditLogSchema);

const moderationRateLimit = createRateLimiter({ windowMs: 60_000, max: 30 });

const notifyAdminsAndPresident = async ({ actorName, actorEmail, member, title, message, link }) => {
  const configuredAdmins = String(process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  const recipients = await User.find({
    $or: [
      { role: { $in: ['admin', 'president'] } },
      { clubRoles: { $elemMatch: { department: 'Executive High Board', position: 'President' } } },
      ...(configuredAdmins.length ? [{ email: { $in: configuredAdmins } }] : [])
    ]
  }).select('name email').lean();

  const seenEmails = new Set();
  const tasks = [];
  for (const recipient of recipients) {
    const email = String(recipient.email || '').trim().toLowerCase();
    if (!email || seenEmails.has(email)) continue;
    seenEmails.add(email);

    tasks.push(
      Notification.create({
        recipientEmail: email,
        type: 'club_announcement',
        actorName: actorName || 'ZC Chess Club Moderation',
        actorEmail: actorEmail || '',
        message: `${title}: ${message}`,
        link: link || '/admin?tab=manage-users'
      }).catch(() => {})
    );

    tasks.push(
      sendEmail({
        to: email,
        subject: title,
        text: `${message}\n\nMember: ${member.name}\nOpen Manage Users: ${(process.env.PUBLIC_URL || 'https://zc-chess-club.vercel.app')}/admin?tab=manage-users`,
        html: generateClubEmailHtml({
          title,
          recipientName: recipient.name || 'Executive',
          message,
          actionLabel: 'Open Manage Users →',
          actionUrl: '/admin?tab=manage-users',
          senderName: 'ZC Chess Club Governance'
        }),
        emailType: 'club_moderation_alert'
      }).catch(() => {})
    );
  }
  await Promise.allSettled(tasks);
};

// GET: active warning counts for staff badges on Community member cards
app.get('/api/staff/warnings-summary', moderationRateLimit, async (req, res) => {
  try {
    const actor = await getVerifiedRequestUser(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });

    const allUsers = await User.find().select('_id role email clubRoles').lean();
    const visibleIds = [];
    const canModerateIds = [];
    for (const target of allUsers) {
      const view = canViewMemberHistory(actor, target, isAdminEmail);
      if (view.allowed && view.scope !== 'self') {
        visibleIds.push(target._id);
        if (canReviewMember(actor, target, isAdminEmail).allowed) {
          canModerateIds.push(String(target._id));
        }
      }
    }

    if (visibleIds.length === 0) {
      return res.json({ isStaff: false, warningCounts: {}, canModerateIds: [], canRestore: false });
    }

    const counts = await MemberWarning.aggregate([
      { $match: { memberId: { $in: visibleIds }, status: 'active' } },
      { $group: { _id: '$memberId', count: { $sum: 1 } } }
    ]);
    const warningCounts = {};
    for (const row of counts) {
      warningCounts[String(row._id)] = row.count;
    }

    return res.json({
      isStaff: true,
      warningCounts,
      canModerateIds,
      canRestore: canRestoreRoles(actor, isAdminEmail).allowed
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load warning summary.' });
  }
});

// GET: feedback & warning history for a member (staff or self)
app.get('/api/members/:id/feedback-warnings', moderationRateLimit, async (req, res) => {
  try {
    const actor = await getVerifiedRequestUser(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Member not found.' });
    }

    const target = await User.findById(req.params.id).select('name role email profileImage major batch clubRoles').lean();
    if (!target) return res.status(404).json({ error: 'Member not found.' });

    const viewCheck = canViewMemberHistory(actor, target, isAdminEmail);
    if (!viewCheck.allowed) {
      return res.status(403).json({ error: 'You do not have permission to view this member history.' });
    }

    const [feedbacksRaw, warnings, auditLogsRaw] = await Promise.all([
      MemberFeedback.find({ memberId: target._id }).sort({ createdAt: -1 }).lean(),
      MemberWarning.find({ memberId: target._id }).sort({ createdAt: -1 }).lean(),
      viewCheck.scope === 'self'
        ? Promise.resolve([])
        : MemberModerationAuditLog.find({ memberId: target._id }).sort({ createdAt: -1 }).limit(100).lean()
    ]);

    const feedbacks = viewCheck.scope === 'self'
      ? feedbacksRaw.map(sanitizeFeedbackForMember)
      : feedbacksRaw;

    const activeWarningCount = warnings.filter((w) => w.status === 'active').length;
    const restorableWarning = warnings.find(
      (w) => w.status === 'active' && w.removedRolesSnapshot && Array.isArray(w.removedRolesSnapshot.clubRoles) && w.removedRolesSnapshot.clubRoles.length > 0
    ) || warnings.find(
      (w) => w.removedRolesSnapshot && Array.isArray(w.removedRolesSnapshot.clubRoles) && w.removedRolesSnapshot.clubRoles.length > 0
    );
    const hasRemovedRolesToRestore = Boolean(
      restorableWarning &&
      (!Array.isArray(target.clubRoles) || target.clubRoles.length === 0) &&
      canRestoreRoles(actor, isAdminEmail).allowed
    );

    const warnPerms = {};
    for (const w of warnings) {
      warnPerms[String(w._id)] = canRevokeWarning(actor, target, w, isAdminEmail).allowed;
    }

    return res.json({
      member: {
        _id: target._id,
        name: target.name,
        role: target.role,
        major: target.major || '',
        batch: target.batch || '',
        profileImage: target.profileImage || '',
        clubRoles: target.clubRoles || []
      },
      scope: viewCheck.scope,
      feedbacks,
      warnings,
      activeWarningCount,
      auditLogs: auditLogsRaw,
      permissions: {
        canReview: canReviewMember(actor, target, isAdminEmail).allowed,
        canWarn: canWarnMember(actor, target, isAdminEmail).allowed,
        canRestore: hasRemovedRolesToRestore,
        canRevokeById: warnPerms
      }
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load member feedback and warnings.' });
  }
});

// POST: create or update feedback for a member (one per author per member per period)
app.post('/api/members/:id/feedback', moderationRateLimit, async (req, res) => {
  try {
    const actor = await getVerifiedRequestUser(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Member not found.' });
    }

    const target = await User.findById(req.params.id).select('name email role clubRoles').lean();
    if (!target) return res.status(404).json({ error: 'Member not found.' });

    const perm = canReviewMember(actor, target, isAdminEmail);
    if (!perm.allowed) return res.status(403).json({ error: perm.reason });

    const parsed = validateFeedbackPayload(req.body);
    if (!parsed.valid) return res.status(400).json({ error: parsed.error });

    const { period, ratings, averageRating, strength, improvement, extraNotes, internalNote } = parsed.value;
    const existing = await MemberFeedback.findOne({ memberId: target._id, authorId: actor._id, period });

    let saved;
    let actionType = 'feedback_created';
    if (existing) {
      actionType = 'feedback_updated';
      existing.ratings = ratings;
      existing.averageRating = averageRating;
      existing.strength = strength;
      existing.improvement = improvement;
      existing.extraNotes = extraNotes;
      existing.internalNote = internalNote;
      existing.authorName = actor.name || actor.email;
      saved = await existing.save();
    } else {
      saved = await MemberFeedback.create({
        memberId: target._id,
        authorId: actor._id,
        authorName: actor.name || actor.email,
        authorRoleSnapshot: actor.role || 'staff',
        period,
        ratings,
        averageRating,
        strength,
        improvement,
        extraNotes,
        internalNote
      });
    }

    await MemberModerationAuditLog.create({
      memberId: target._id,
      actorId: actor._id,
      actorName: actor.name || actor.email,
      action: actionType,
      summary: `${actionType === 'feedback_updated' ? 'Updated' : 'Submitted'} feedback for ${period} (Avg: ${averageRating}/5).`,
      details: { period, averageRating, feedbackId: String(saved._id) }
    });

    let emailStatus = { attempted: false, sent: false };
    if (target.email) {
      await Notification.create({
        recipientEmail: String(target.email).trim().toLowerCase(),
        type: 'club_announcement',
        actorName: actor.name || 'ZC Chess Club Staff',
        actorEmail: actor.email || '',
        message: `${actionType === 'feedback_updated' ? 'Updated' : 'New'} performance feedback for ${period} (Avg: ${averageRating}/5).`,
        link: '/profile?tab=reviews'
      }).catch(() => {});

      const emailMessage = [
        `Review Period: ${period}`,
        `Average Rating: ${averageRating} / 5`,
        ``,
        `Ratings:`,
        `- Attendance: ${ratings.attendance}/5`,
        `- Task commitment: ${ratings.taskCommitment}/5`,
        `- Teamwork: ${ratings.teamwork}/5`,
        `- Initiative: ${ratings.initiative}/5`,
        `- Communication: ${ratings.communication}/5`,
        ``,
        `Key Strength: ${strength}`,
        `Area to Improve: ${improvement}`,
        ...(extraNotes ? ['', `Additional Notes: ${extraNotes}`] : [])
      ].join('\n');

      emailStatus = await deliverDirectOrQueueEmail({
        to: target.email,
        subject: `ZC Chess Club Performance Feedback (${period})`,
        text: emailMessage,
        html: generateClubEmailHtml({
          title: `Performance Feedback — ${period}`,
          recipientName: target.name || 'Member',
          message: emailMessage,
          actionLabel: 'View Your Feedback →',
          actionUrl: '/profile?tab=reviews',
          senderName: actor.name || 'ZC Chess Club Staff'
        }),
        emailType: 'member_feedback'
      });
    }

    return res.status(actionType === 'feedback_created' ? 201 : 200).json({
      feedback: saved.toObject(),
      updated: actionType === 'feedback_updated',
      emailStatus
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to save member feedback.' });
  }
});

// POST: issue an official warning (auto-removes all department roles on 3rd active warning)
app.post('/api/members/:id/warnings', moderationRateLimit, async (req, res) => {
  try {
    const actor = await getVerifiedRequestUser(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Member not found.' });
    }

    const target = await User.findById(req.params.id).select('name email role clubRoles');
    if (!target) return res.status(404).json({ error: 'Member not found.' });

    const perm = canWarnMember(actor, target, isAdminEmail);
    if (!perm.allowed) return res.status(403).json({ error: perm.reason });

    const parsed = validateWarningPayload(req.body);
    if (!parsed.valid) return res.status(400).json({ error: parsed.error });

    const activeCountBefore = await MemberWarning.countDocuments({ memberId: target._id, status: 'active' });
    const warningNumber = activeCountBefore + 1;
    const transition = computeThirdWarningTransition({ activeCountAfterIssue: warningNumber, targetUser: target });

    const warning = await MemberWarning.create({
      memberId: target._id,
      issuedById: actor._id,
      issuedByName: actor.name || actor.email,
      reason: parsed.value.reason,
      eventDate: parsed.value.eventDate,
      warningNumber,
      status: 'active',
      ...(transition.rolesRemoved ? { removedRolesSnapshot: transition.removedRolesSnapshot } : {})
    });

    await MemberModerationAuditLog.create({
      memberId: target._id,
      actorId: actor._id,
      actorName: actor.name || actor.email,
      action: 'warning_issued',
      summary: `Issued Warning #${warningNumber}${parsed.value.eventDate ? ` (Event date: ${parsed.value.eventDate})` : ''}.`,
      details: { warningId: String(warning._id), warningNumber }
    });

    if (transition.rolesRemoved) {
      target.clubRoles = [];
      target.role = 'member';
      await target.save();

      await MemberModerationAuditLog.create({
        memberId: target._id,
        actorId: actor._id,
        actorName: actor.name || actor.email,
        action: 'third_warning_roles_removed',
        summary: '3rd active warning reached: automatically removed all department roles (converted to ZC Student).',
        details: {
          warningId: String(warning._id),
          removedRoles: transition.removedRolesSnapshot.clubRoles
        }
      });

      await notifyAdminsAndPresident({
        actorName: actor.name || actor.email,
        actorEmail: actor.email,
        member: target,
        title: `3rd Warning Reached: ${target.name} Roles Removed`,
        message: `${target.name} received their 3rd active warning (issued by ${actor.name || actor.email}). All department roles were automatically removed. Reason: ${parsed.value.reason}`,
        link: '/profile?tab=reviews'
      });
    }

    if (target.email) {
      await Notification.create({
        recipientEmail: String(target.email).trim().toLowerCase(),
        type: 'club_announcement',
        actorName: actor.name || 'ZC Chess Club Staff',
        actorEmail: actor.email || '',
        message: transition.rolesRemoved
          ? `Official Warning #${warningNumber}: All department roles were automatically removed.`
          : `Official Warning #${warningNumber} issued: ${parsed.value.reason}`,
        link: '/profile?tab=reviews'
      }).catch(() => {});

      const emailMessage = transition.rolesRemoved
        ? `This is an official notice that you have received Warning #${warningNumber}.\n\nReason: ${parsed.value.reason}${parsed.value.eventDate ? `\nEvent Date: ${parsed.value.eventDate}` : ''}\n\nBecause this is your 3rd active warning, all of your club department roles have been automatically removed and your account is now a general ZC Student account.`
        : `This is an official notice that you have received Warning #${warningNumber}.\n\nReason: ${parsed.value.reason}${parsed.value.eventDate ? `\nEvent Date: ${parsed.value.eventDate}` : ''}\n\nPlease note that reaching 3 active warnings results in automatic removal of department roles.`;

      await deliverDirectOrQueueEmail({
        to: target.email,
        subject: transition.rolesRemoved
          ? 'ZC Chess Club Notice: 3rd Active Warning & Department Role Removal'
          : `ZC Chess Club Official Notice: Warning #${warningNumber}`,
        text: emailMessage,
        html: generateClubEmailHtml({
          title: transition.rolesRemoved ? '3rd Warning & Role Removal Notice' : `Official Warning #${warningNumber}`,
          recipientName: target.name || 'Member',
          message: emailMessage,
          actionLabel: 'View Your Warnings →',
          actionUrl: '/profile?tab=reviews',
          senderName: actor.name || 'ZC Chess Club Staff'
        }),
        emailType: 'member_warning'
      });
    }

    return res.status(201).json({
      warning: warning.toObject(),
      activeWarningCount: warningNumber,
      rolesRemoved: transition.rolesRemoved
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to issue warning.' });
  }
});

// POST: revoke an active warning with a logged reason
app.post('/api/warnings/:warningId/revoke', moderationRateLimit, async (req, res) => {
  try {
    const actor = await getVerifiedRequestUser(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    if (!mongoose.Types.ObjectId.isValid(req.params.warningId)) {
      return res.status(404).json({ error: 'Warning not found.' });
    }

    const warning = await MemberWarning.findById(req.params.warningId);
    if (!warning) return res.status(404).json({ error: 'Warning not found.' });
    if (warning.status === 'revoked') {
      return res.status(400).json({ error: 'This warning is already revoked.' });
    }

    const target = await User.findById(warning.memberId).select('name email role clubRoles').lean();
    if (!target) return res.status(404).json({ error: 'Member not found.' });

    const perm = canRevokeWarning(actor, target, warning, isAdminEmail);
    if (!perm.allowed) return res.status(403).json({ error: perm.reason });

    const parsed = validateReasonPayload(req.body, 'Revoke reason');
    if (!parsed.valid) return res.status(400).json({ error: parsed.error });

    warning.status = 'revoked';
    warning.revokedById = actor._id;
    warning.revokedByName = actor.name || actor.email;
    warning.revokeReason = parsed.value;
    warning.revokedAt = new Date();
    await warning.save();

    await MemberModerationAuditLog.create({
      memberId: target._id,
      actorId: actor._id,
      actorName: actor.name || actor.email,
      action: 'warning_revoked',
      summary: `Revoked Warning #${warning.warningNumber}: ${parsed.value}`,
      details: { warningId: String(warning._id) }
    });

    if (target.email) {
      await Notification.create({
        recipientEmail: String(target.email).trim().toLowerCase(),
        type: 'club_announcement',
        actorName: actor.name || 'ZC Chess Club Staff',
        actorEmail: actor.email || '',
        message: `Warning #${warning.warningNumber} was revoked. Reason: ${parsed.value}`,
        link: '/profile?tab=reviews'
      }).catch(() => {});

      await deliverDirectOrQueueEmail({
        to: target.email,
        subject: `ZC Chess Club Notice: Warning #${warning.warningNumber} Revoked`,
        text: `Your Warning #${warning.warningNumber} has been revoked.\nReason: ${parsed.value}`,
        html: generateClubEmailHtml({
          title: `Warning #${warning.warningNumber} Revoked`,
          recipientName: target.name || 'Member',
          message: `Your Warning #${warning.warningNumber} has been revoked.\nReason: ${parsed.value}`,
          actionLabel: 'View Your Warnings →',
          actionUrl: '/profile?tab=reviews',
          senderName: actor.name || 'ZC Chess Club Staff'
        }),
        emailType: 'member_warning_revoked'
      });
    }

    return res.json({ warning: warning.toObject() });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to revoke warning.' });
  }
});

// POST: restore department roles removed on 3rd warning (Admin or President only; revokes the 3rd warning)
app.post('/api/members/:id/restore-roles', moderationRateLimit, async (req, res) => {
  try {
    const actor = await getVerifiedRequestUser(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required: this request carried no sign-in token. Sign in again, and report a bug if it persists.', code: 'NO_AUTH_HEADER' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Member not found.' });
    }

    const perm = canRestoreRoles(actor, isAdminEmail);
    if (!perm.allowed) return res.status(403).json({ error: perm.reason });

    const parsed = validateReasonPayload(req.body, 'Restore reason');
    if (!parsed.valid) return res.status(400).json({ error: parsed.error });

    const target = await User.findById(req.params.id).select('name email role clubRoles');
    if (!target) return res.status(404).json({ error: 'Member not found.' });

    const warningWithSnapshot = await MemberWarning.findOne({
      memberId: target._id,
      'removedRolesSnapshot.clubRoles.0': { $exists: true }
    }).sort({ createdAt: -1 });

    if (!warningWithSnapshot || !warningWithSnapshot.removedRolesSnapshot) {
      return res.status(400).json({ error: 'No removed department roles snapshot found for this member.' });
    }

    target.clubRoles = warningWithSnapshot.removedRolesSnapshot.clubRoles.map((r) => ({
      department: r.department,
      position: r.position,
      assignedAt: r.assignedAt || new Date()
    }));
    target.role = warningWithSnapshot.removedRolesSnapshot.role || 'member';
    await target.save();

    if (warningWithSnapshot.status === 'active') {
      warningWithSnapshot.status = 'revoked';
      warningWithSnapshot.revokedById = actor._id;
      warningWithSnapshot.revokedByName = actor.name || actor.email;
      warningWithSnapshot.revokeReason = `Restored roles: ${parsed.value}`;
      warningWithSnapshot.revokedAt = new Date();
      await warningWithSnapshot.save();
    }

    await MemberModerationAuditLog.create({
      memberId: target._id,
      actorId: actor._id,
      actorName: actor.name || actor.email,
      action: 'roles_restored',
      summary: `Restored all department roles (${target.clubRoles.length} role(s)) and revoked 3rd warning. Reason: ${parsed.value}`,
      details: { warningId: String(warningWithSnapshot._id), restoredCount: target.clubRoles.length }
    });

    if (target.email) {
      await Notification.create({
        recipientEmail: String(target.email).trim().toLowerCase(),
        type: 'club_announcement',
        actorName: actor.name || 'ZC Chess Club Leadership',
        actorEmail: actor.email || '',
        message: `Your club department roles have been restored. Reason: ${parsed.value}`,
        link: '/profile?tab=reviews'
      }).catch(() => {});

      await deliverDirectOrQueueEmail({
        to: target.email,
        subject: 'ZC Chess Club Notice: Department Roles Restored',
        text: `Your club department roles have been restored by ${actor.name || actor.email}.\nReason: ${parsed.value}`,
        html: generateClubEmailHtml({
          title: 'Department Roles Restored',
          recipientName: target.name || 'Member',
          message: `Your club department roles have been restored.\nReason: ${parsed.value}`,
          actionLabel: 'View Your Profile →',
          actionUrl: '/profile?tab=reviews',
          senderName: actor.name || 'ZC Chess Club Leadership'
        }),
        emailType: 'member_roles_restored'
      });
    }

    return res.json({
      success: true,
      clubRoles: target.clubRoles,
      role: target.role
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to restore member roles.' });
  }
});

// --- Start server ---
if (process.env.NODE_ENV !== 'production') {
  app.listen(PORT, HOST, () => console.log(`Server running on http://${HOST}:${PORT}`));
}

module.exports = app;
