// Collegiate Chess League team registration.
//
// The CCL places every registered team into a division by one number: the average of its top
// four players' 30-day peak Chess.com blitz ratings at the moment of registration (rulebook,
// "Collegiate Chess League: Spring 2027", Format). Nothing here invents a second way to measure
// a player. The 30-day peak comes from the monthly game archive the app already reads for
// tournament results, every game in it carries both players' post-game rating, and the figure is
// stored next to the date and the source it came from so a later rating change cannot quietly
// move a team.
//
// Everything runs on demand: a player submitting a request, or the admin approving one, or the
// admin locking a team. There is no timer and no scheduled pass.

const mongoose = require('mongoose');

const CCL_SEASON = 'Spring 2027';
const CCL_DEADLINE = '2027-02-05';
const CCL_TEAM_LABELS = ['A', 'B', 'C', 'D'];
const MIN_ROSTER = 4;
const MAX_ROSTER = 8;
const MIN_BLITZ_GAMES = 25;
const MIN_ACCOUNT_DAYS = 90;

const CHESS_COM_BASE = 'https://api.chess.com/pub';
const CHESS_COM_USER_AGENT = 'ZC Chess Club website (CCL team registration)';

const CclRequestSchema = new mongoose.Schema({
  season: { type: String, default: CCL_SEASON, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, default: '' },
  email: { type: String, default: '', lowercase: true, trim: true },
  chessComUsername: { type: String, required: true, trim: true },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
  team: { type: String, enum: ['', ...CCL_TEAM_LABELS], default: '' },
  submittedAt: { type: Date, default: Date.now },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: String, default: '' },
  // The number the division is decided by, frozen with the moment it was taken and where it
  // came from. Never recomputed in place: a second capture is a new snapshot.
  blitz: {
    value: { type: Number, default: 0 },
    peakDate: { type: Date, default: null },
    source: { type: String, default: '' },
    capturedAt: { type: Date, default: null },
    gamesInWindow: { type: Number, default: 0 },
    totalBlitzGames: { type: Number, default: 0 },
    accountAgeDays: { type: Number, default: null }
  },
  eligibility: {
    blitzGames: { type: Boolean, default: false },
    accountAge: { type: Boolean, default: false }
  },
  note: { type: String, default: '' }
}, { timestamps: true });

CclRequestSchema.index({ season: 1, userId: 1 }, { unique: true });
CclRequestSchema.index({ season: 1, chessComUsername: 1 }, { unique: true });

const CclTeamSchema = new mongoose.Schema({
  season: { type: String, default: CCL_SEASON, index: true },
  label: { type: String, enum: CCL_TEAM_LABELS, required: true },
  locked: { type: Boolean, default: false },
  lockedAt: { type: Date, default: null },
  lockedBy: { type: String, default: '' },
  // What the division was set from, kept as it was when the team was locked.
  topFour: [{
    requestId: { type: String, default: '' },
    name: { type: String, default: '' },
    chessComUsername: { type: String, default: '' },
    value: { type: Number, default: 0 }
  }],
  average: { type: Number, default: null }
}, { timestamps: true });

CclTeamSchema.index({ season: 1, label: 1 }, { unique: true });

const CclSettingSchema = new mongoose.Schema({
  season: { type: String, default: CCL_SEASON, index: true, unique: true },
  // How many players go on each team when the admin asks for a strength split.
  rosterSize: { type: Number, default: 4, min: MIN_ROSTER, max: MAX_ROSTER }
}, { timestamps: true });

const CclSetting = mongoose.models.CclSetting || mongoose.model('CclSetting', CclSettingSchema, 'cclsettings');

const CclRequest = mongoose.models.CclRequest || mongoose.model('CclRequest', CclRequestSchema, 'cclrequests');
const CclTeam = mongoose.models.CclTeam || mongoose.model('CclTeam', CclTeamSchema, 'cclteams');

const httpError = (message, statusCode) => Object.assign(new Error(message), { statusCode });

const fetchJson = async (url) => {
  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': CHESS_COM_USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(12000)
    });
  } catch (error) {
    throw httpError('Chess.com could not be reached. Try again in a moment.', 502);
  }
  if (response.status === 404) throw httpError('That Chess.com username was not found.', 404);
  if (response.status === 429) throw httpError('Chess.com is rate limiting requests. Try again in a minute.', 429);
  if (!response.ok) throw httpError(`Chess.com answered HTTP ${response.status}.`, 502);
  try {
    return await response.json();
  } catch (error) {
    throw httpError('Chess.com sent a response that could not be read.', 502);
  }
};

const monthKey = (date) => `${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// The peak the rulebook names: the highest blitz rating this player held at any point in the
// last 30 days. Read from the archived games, because Chess.com's stats endpoint only carries
// the all-time best (chess_blitz.best) and the current rating (chess_blitz.last).
const peakInWindow = (games, username, fromMs, toMs) => {
  const handle = String(username || '').toLowerCase();
  let best = null;
  let counted = 0;
  for (const game of Array.isArray(games) ? games : []) {
    if (!game || game.time_class !== 'blitz') continue;
    const endMs = Number(game.end_time) * 1000;
    if (!Number.isFinite(endMs) || endMs < fromMs || endMs > toMs) continue;
    const side = String(game.white?.username || '').toLowerCase() === handle
      ? game.white
      : String(game.black?.username || '').toLowerCase() === handle
        ? game.black
        : null;
    const rating = Number(side?.rating);
    if (!Number.isFinite(rating) || rating <= 0) continue;
    counted += 1;
    if (!best || rating > best.value) best = { value: rating, date: new Date(endMs) };
  }
  return { peak: best, counted };
};

// One player's division number, with the evidence behind it. Two archive months cover any
// 30-day window that does not start exactly on a month boundary.
const captureBlitzSnapshot = async (rawUsername, now = new Date()) => {
  const username = String(rawUsername || '').trim();
  if (!/^[A-Za-z0-9_-]{3,25}$/.test(username)) {
    throw httpError('Enter your Chess.com username exactly as it appears on Chess.com.', 400);
  }

  const player = await fetchJson(`${CHESS_COM_BASE}/player/${encodeURIComponent(username.toLowerCase())}`);
  const handle = String(player?.username || username);
  const stats = await fetchJson(`${CHESS_COM_BASE}/player/${encodeURIComponent(handle.toLowerCase())}/stats`);

  const record = stats?.chess_blitz?.record || {};
  const totalBlitzGames = (Number(record.win) || 0) + (Number(record.loss) || 0) + (Number(record.draw) || 0);
  const currentRating = Number(stats?.chess_blitz?.last?.rating) || 0;
  const allTimeBest = Number(stats?.chess_blitz?.best?.rating) || 0;

  const joinedMs = Number(player?.joined) * 1000;
  const accountAgeDays = Number.isFinite(joinedMs) && joinedMs > 0
    ? Math.floor((now.getTime() - joinedMs) / DAY_MS)
    : null;

  const fromMs = now.getTime() - 30 * DAY_MS;
  const months = [...new Set([monthKey(now), monthKey(new Date(fromMs))])];
  const games = [];
  for (const month of months) {
    const archive = await fetchJson(`${CHESS_COM_BASE}/player/${encodeURIComponent(handle.toLowerCase())}/games/${month}`);
    if (Array.isArray(archive?.games)) games.push(...archive.games);
  }

  const { peak, counted } = peakInWindow(games, handle, fromMs, now.getTime());
  const source = peak ? 'archive-30d' : (currentRating > 0 ? 'current-rating' : 'none');
  const value = peak ? peak.value : currentRating;

  return {
    chessComUsername: handle,
    value,
    peakDate: peak ? peak.date : (Number(stats?.chess_blitz?.last?.date) ? new Date(Number(stats.chess_blitz.last.date) * 1000) : null),
    source,
    capturedAt: now,
    gamesInWindow: counted,
    totalBlitzGames,
    accountAgeDays,
    currentRating,
    allTimeBest,
    eligibility: {
      blitzGames: totalBlitzGames >= MIN_BLITZ_GAMES,
      accountAge: accountAgeDays !== null && accountAgeDays >= MIN_ACCOUNT_DAYS
    }
  };
};

// Ranking and warnings are pure so the page, the API and the tests all read the same rule.
const memberValue = (member) => Number(member?.blitz?.value) || 0;

const rankMembers = (members = []) => members
  .slice()
  .sort((a, b) => (memberValue(b) - memberValue(a)) || String(a.name || '').localeCompare(String(b.name || '')));

const topFourOf = (members = []) => rankMembers(members).slice(0, Math.min(4, members.length));

const teamAverage = (members = []) => {
  const top = topFourOf(members);
  if (!top.length) return null;
  return Math.round(top.reduce((sum, member) => sum + memberValue(member), 0) / top.length);
};

const eligibilityProblems = (member) => {
  const problems = [];
  if (!member?.eligibility?.blitzGames) problems.push(`fewer than ${MIN_BLITZ_GAMES} rated blitz games`);
  if (!member?.eligibility?.accountAge) problems.push(`Chess.com account under ${MIN_ACCOUNT_DAYS} days old`);
  return problems;
};

// The strength split: rank every approved player by the same number the division is set from,
// then cut the list top-down into Team A, B, C, D at the roster size the admin picks. Done this
// way the cross-team rule holds by construction: nobody on a lower team can outrank a player on
// a higher one, let alone that team's top four.
const sliceIntoTeams = (members = [], rosterSize = MIN_ROSTER, labels = CCL_TEAM_LABELS) => {
  const size = Math.max(MIN_ROSTER, Math.min(MAX_ROSTER, Number(rosterSize) || MIN_ROSTER));
  const ranked = rankMembers(members);
  const assignment = new Map();
  ranked.forEach((member, index) => {
    const teamIndex = Math.floor(index / size);
    assignment.set(member.requestId, labels[teamIndex] || '');
  });
  return assignment;
};

// teams: [{ label, members: [{ name, blitz: { value } , eligibility }] }] in A..D order.
const buildTeamWarnings = (teams = []) => {
  const byLabel = new Map(teams.map((team) => [team.label, team]));
  const warnings = {};
  teams.forEach((team, index) => {
    const list = [];
    const members = team.members || [];
    if (members.length > 0 && members.length < MIN_ROSTER) {
      list.push(`Only ${members.length} player${members.length === 1 ? '' : 's'}: a team needs at least ${MIN_ROSTER}.`);
    }
    if (members.length > MAX_ROSTER) {
      list.push(`${members.length} players: a team may carry at most ${MAX_ROSTER}.`);
    }
    const ineligible = members.filter((member) => eligibilityProblems(member).length > 0);
    if (ineligible.length) {
      list.push(`${ineligible.length} player${ineligible.length === 1 ? '' : 's'} not yet eligible (${ineligible.map((m) => m.name || 'unnamed').join(', ')}).`);
    }
    // A lower team may not field anyone rated above any of a higher team's top four.
    for (let higher = 0; higher < index; higher += 1) {
      const higherTeam = byLabel.get(teams[higher].label);
      if (!higherTeam) continue;
      const top = topFourOf(higherTeam.members || []);
      if (!top.length) continue;
      const floor = Math.min(...top.map(memberValue));
      const above = members.filter((member) => memberValue(member) > floor);
      above.forEach((member) => {
        list.push(`${member.name || 'A player'} (${memberValue(member)}) is rated above Team ${higherTeam.label}'s top four (lowest ${floor}).`);
      });
    }
    warnings[team.label] = list;
  });
  return warnings;
};

module.exports = {
  CCL_SEASON,
  CCL_DEADLINE,
  CCL_TEAM_LABELS,
  MIN_ROSTER,
  MAX_ROSTER,
  MIN_BLITZ_GAMES,
  MIN_ACCOUNT_DAYS,
  CclRequest,
  CclTeam,
  CclSetting,
  captureBlitzSnapshot,
  sliceIntoTeams,
  peakInWindow,
  rankMembers,
  topFourOf,
  teamAverage,
  eligibilityProblems,
  buildTeamWarnings,
  memberValue
};
