'use strict';

// Fetches final results for a completed Chess.com tournament and returns them as
// an admin-reviewable draft. Nothing here persists or publishes anything.
//
// What the Published Data API actually provides (verified against live payloads):
//
//   pub/tournament/<id>            -> name, settings.type, status, rounds[], players[]
//       players[] carry ONLY { username, status } for every format. The status is
//       'registered' / 'removed' / 'winner' - it is an ENTRY LIST, never standings.
//   pub/tournament/<id>/<round>    -> players[], games[]  (the round resource)
//       Live Arena round players[]: { username, points, place_finish }
//       Daily/Swiss round players[]: { username, points, tie_break, is_advancing }
//
// So standings live on the ROUND resource, and the top-level players[] list is
// never a scoreboard. Treating it as one would invent results, which this module
// deliberately refuses to do.
const { fetchChessComEndpoint } = require('./chessComApi');

// A pass walks one round resource per entry; bounded to keep a serverless request
// inside its wall clock. Rounds beyond the budget are reported, never guessed.
const MAX_ROUND_FETCHES = 12;

// Round resources already carry every game's PGN. They are kept so the automatic
// featured-game pick can work from data this pass already downloaded instead of
// crawling each member's archive. Bounded so a huge arena cannot bloat memory.
const MAX_GAMES_COLLECTED = 400;

const FORMAT_LABELS = Object.freeze({
  live_arena: 'Live Arena',
  live_swiss: 'Live Swiss',
  swiss: 'Swiss',
  round_robin: 'Round Robin',
  knockout: 'Knockout',
  daily: 'Daily',
  unknown: 'Unknown'
});

// Formats whose round resources publish per-player points and tie-breaks.
const SCORED_FORMATS = new Set(['live_arena', 'live_swiss', 'swiss', 'round_robin', 'knockout', 'daily']);

const usernameKey = (value) => String(value || '').trim().toLowerCase();

const roundUrlOf = (entry) => {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    if (typeof entry.url === 'string') return entry.url;
    if (typeof entry['@id'] === 'string') return entry['@id'];
  }
  return '';
};

const roundLabelOf = (url, index) => {
  const match = String(url || '').match(/\/(\d+)\/?$/);
  return 'Round ' + (match ? match[1] : index + 1);
};

// Classifies the tournament from settings.type plus the shape of its round list.
const detectFormat = (payload) => {
  const settings = (payload && payload.settings) || {};
  const type = String(settings.type || '').trim().toLowerCase();
  const url = String((payload && payload.url) || '');
  const roundCount = Array.isArray(payload && payload.rounds) ? payload.rounds.length : 0;

  if (type === 'standard' || type === 'multichessgroup') return 'live_arena';
  if (type === 'swiss') return /\/tournament\/live\//i.test(url) ? 'live_swiss' : 'swiss';
  if (type === 'round_robin') return 'round_robin';
  if (type === 'knockout') return 'knockout';
  if (!type && roundCount > 0) return 'daily';
  return 'unknown';
};

const toNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

// Merges one round resource into the per-player accumulator.
const collectRound = (accumulator, round, { roundIndex, roundLabel }) => {
  const players = Array.isArray(round && round.players) ? round.players : [];
  let added = 0;
  for (const player of players) {
    const username = String((player && player.username) || '').trim();
    if (!username) continue;
    const key = usernameKey(username);
    const existing = accumulator.get(key) || {
      username,
      points: 0,
      tieBreak: 0,
      advanced: false,
      reportedPlace: null,
      reportedPlaceRound: null,
      // A real team tie-break field; Live Arenas publish none at all.
      tieBreakReported: false,
      rounds: []
    };
    // Points and tie-breaks accumulate across rounds (Daily Swiss); Live Arenas
    // publish a single round, where accumulation is simply the round's value.
    const points = toNumber(player.points);
    if (points !== null) existing.points += points;
    const tieBreak = toNumber(player.tie_break);
    if (tieBreak !== null) {
      existing.tieBreak += tieBreak;
      existing.tieBreakReported = true;
    }
    if (player.is_advancing === true) existing.advanced = true;
    // place_finish is a FINAL place reported by the last round resource; the round
    // order is authoritative, so the highest-numbered round wins.
    const place = toNumber(player.place_finish);
    if (place !== null) {
      existing.reportedPlace = place;
      existing.reportedPlaceRound = roundIndex;
    }
    if (!existing.rounds.includes(roundLabel)) existing.rounds.push(roundLabel);
    accumulator.set(key, existing);
    added += 1;
  }
  return added;
};

// Places are only asserted where the source supports them:
//   * a reported place_finish, or
//   * a complete, unambiguous points ordering with no shared scores.
// Ties leave place null rather than inventing a finishing order.
const assignPlaces = (rows) => {
  const reported = rows.filter((r) => r.reportedPlace !== null).length;
  if (reported === rows.length) {
    // A shared place is a genuine tie, not corruption: Chess.com gives trailing
    // zero-point players the same place (e.g. four players at place 16). What must
    // hold is that place never contradicts the published points order.
    const ordered = [...rows].sort((a, b) => a.reportedPlace - b.reportedPlace || b.points - a.points);
    for (let i = 1; i < ordered.length; i += 1) {
      const previous = ordered[i - 1];
      const current = ordered[i];
      if (current.reportedPlace > previous.reportedPlace && current.points > previous.points) {
        return { complete: false, basis: 'place_contradicts_points' };
      }
    }
    return { complete: true, basis: 'chess_com_place_finish', tied: new Set(rows.map((r) => r.reportedPlace)).size < rows.length };
  }
  const scores = rows.map((r) => r.points);
  if (new Set(scores).size === scores.length) return { complete: true, basis: 'points_order', tied: false };
  // Shared scores only settle the order when EVERY tied player has a published
  // team tie-break. Live Arenas publish none (tie_break is absent, so it reads 0 for
  // everyone), and awarding a place from that would invent a finishing order.
  const tieBreakCoversAll = rows.every((r) => r.tieBreakReported);
  return { complete: false, basis: tieBreakCoversAll ? 'tie_break_order' : 'shared_scores', tied: true };
};

const buildRows = (accumulator, placeInfo) => {
  const rows = [...accumulator.values()].sort((a, b) => {
    if (placeInfo.basis === 'chess_com_place_finish') return a.reportedPlace - b.reportedPlace;
    return b.points - a.points || b.tieBreak - a.tieBreak || a.username.localeCompare(b.username, 'en');
  });
  // Duplicate players cannot occur: the accumulator is keyed by lowercased username.
  return rows.map((row, index) => ({
    place: placeInfo.complete
      ? (placeInfo.basis === 'chess_com_place_finish' ? row.reportedPlace : index + 1)
      : null,
    // Only a published team tie-break is meaningful; otherwise there is none.
    tieBreak: row.tieBreakReported ? row.tieBreak : null,
    username: row.username,
    points: row.points,
    tieBreak: row.tieBreak,
    advanced: row.advanced,
    rounds: row.rounds
  }));
};

// Winners are named only when the source supports the conclusion.
const determineWinners = (payload, rows, placeInfo) => {
  const flagged = ((payload && payload.players) || [])
    .filter((p) => String((p && p.status) || '').trim().toLowerCase() === 'winner')
    .map((p) => String(p.username || '').trim())
    .filter(Boolean);

  if (flagged.length > 0) {
    // winners[] is ordered by the API, so i+1 is the published place.
    return {
      winners: [...new Set(flagged)].map((username, index) => ({ place: index + 1, username })),
      basis: 'chess_com_winner_flags'
    };
  }
  if (rows.length === 0) return { winners: [], basis: 'none' };
  if (!placeInfo.complete) return { winners: [], basis: 'ambiguous_standings' };
  const first = rows.find((row) => row.place === 1);
  if (!first) return { winners: [], basis: 'none' };
  return { winners: [{ place: 1, username: first.username }], basis: placeInfo.basis === 'chess_com_place_finish' ? 'chess_com_place_finish' : 'points_order' };
};

// --- Main entry point -------------------------------------------------------

const fetchTournamentResults = async (urlId, options = {}) => {
  const fetchImpl = options.fetchImpl || fetch;
  const fetchEndpoint = options.fetchEndpoint || fetchChessComEndpoint;
  const maxRounds = Number.isFinite(options.maxRounds) ? options.maxRounds : MAX_ROUND_FETCHES;
  const now = options.now || (() => new Date());

  const id = String(urlId || '').trim();
  if (!id) {
    return { error: 'This tournament has no Chess.com url-ID, so its results cannot be fetched.' };
  }

  const detail = await fetchEndpoint('tournament/' + encodeURIComponent(id), {}, fetchImpl);
  if (detail.status === 404 || detail.status === 410) {
    return { error: 'Chess.com does not publish this tournament, so its results cannot be fetched.' };
  }
  if (detail.status !== 200 || !detail.data) {
    return { error: 'Chess.com did not return the tournament, so its results could not be fetched.' };
  }

  const payload = detail.data;
  const format = detectFormat(payload);
  const roundUrls = (Array.isArray(payload.rounds) ? payload.rounds : []).map(roundUrlOf).filter(Boolean);
  const unavailable = [];
  const warnings = [];
  const accumulator = new Map();
  let roundsRead = 0;
  let roundErrors = 0;
  let groupCount = 0;
  let gamesSeen = 0;
  const collectedGames = [];

  const budget = Math.min(maxRounds, roundUrls.length);
  if (roundUrls.length > budget) {
    unavailable.push('Only ' + budget + ' of ' + roundUrls.length + ' round resources were read in this pass.');
  }

  for (let index = 0; index < budget; index += 1) {
    const url = roundUrls[index];
    const label = roundLabelOf(url, index);
    let round;
    try {
      round = await fetchEndpoint(url, {}, fetchImpl);
    } catch (err) {
      roundErrors += 1;
      warnings.push(label + ' could not be downloaded; its players are missing from this draft.');
      continue;
    }
    if (round.status !== 200 || !round.data) {
      roundErrors += 1;
      warnings.push(label + ' returned no data (HTTP ' + round.status + '); its players are missing from this draft.');
      continue;
    }
    roundsRead += 1;
    const roundGames = Array.isArray(round.data.games) ? round.data.games : [];
    gamesSeen += roundGames.length;
    for (const game of roundGames) {
      if (collectedGames.length >= MAX_GAMES_COLLECTED) break;
      const pgn = String((game && game.pgn) || '');
      if (pgn) collectedGames.push({ pgn, url: String((game && game.url) || '').trim() });
    }
    if (Array.isArray(round.data.groups)) groupCount += round.data.groups.length;
    const added = collectRound(accumulator, round.data, { roundIndex: index, roundLabel: label });
    if (added === 0) {
      warnings.push(label + ' published no player scores.');
    }
  }

  const collected = [...accumulator.values()];
  const standingsAvailable = collected.length > 0;
  if (!standingsAvailable) {
    const entryCount = Array.isArray(payload.players) ? payload.players.length : 0;
    if (roundUrls.length === 0) {
      unavailable.push(
        'Chess.com publishes no round resources for this tournament, so there are no per-player scores or places.'
      );
    } else {
      unavailable.push(
        'Chess.com publishes no per-player scores for this tournament, so no standings can be derived.'
      );
    }
    if (entryCount > 0) {
      unavailable.push(
        'The tournament lists ' + entryCount + ' entrants, but an entry list is not a final standings table, so it is not used as one.'
      );
    }
  }

  const placeInfo = assignPlaces(collected);
  const rows = buildRows(accumulator, placeInfo);
  const winnerInfo = determineWinners(payload, rows, placeInfo);

  if (standingsAvailable && !placeInfo.complete) {
    unavailable.push(
      placeInfo.basis === 'shared_scores'
        ? 'Several players share the same score and Chess.com publishes no final places, so ranks are left blank rather than guessed.'
        : placeInfo.basis === 'tie_break_order'
          ? 'Several players share the same score, so ranks are left blank rather than guessed.'
          : 'Chess.com\'s final places contradict its published points, so ranks are left blank rather than guessed.'
    );
  }
  if (standingsAvailable && winnerInfo.basis === 'ambiguous_standings') {
    unavailable.push('No winner is named because the finishing order is not published.');
  }
  if (roundErrors > 0) warnings.push(roundErrors + ' round(s) could not be read; this draft is partial.');

  const totals = rows.reduce((sum, row) => sum + Number(row.points || 0), 0);
  const completeness = !standingsAvailable
    ? 'unavailable'
    : (placeInfo.complete && roundErrors === 0 && roundUrls.length <= budget ? 'complete' : 'partial');

  return {
    urlID: id,
    name: String(payload.name || '').trim(),
    sourceUrl: String(payload.url || ''),
    format,
    formatLabel: FORMAT_LABELS[format] || format,
    sourceStatus: String(payload.status || ''),
    finished: String(payload.status || '').trim().toLowerCase() === 'finished',
    completeness,
    standingsAvailable,
    placesComplete: placeInfo.complete,
    placeBasis: placeInfo.basis,
    rows,
    playerCount: rows.length,
    entrantCount: Array.isArray(payload.players) ? payload.players.length : 0,
    roundsRead,
    roundsTotal: roundUrls.length,
    groupCount,
    gamesSeen,
    // Every PGN the round resources published, for the automatic featured-game pick.
    // Nothing outside the server reads this; the admin draft response is explicit.
    games: collectedGames,
    gamesTruncated: gamesSeen > collectedGames.length,
    totalPoints: Math.round(totals * 100) / 100,
    winners: winnerInfo.winners,
    winnerBasis: winnerInfo.basis,
    warnings,
    unavailable: [...new Set(unavailable)],
    fetchedFrom: 'Chess.com Published Data API (pub/tournament)',
    fetchedAt: now().toISOString()
  };
};

// Converts a fetch result into the manualResults row shape the admin UI edits.
const toDraftResults = (result) =>
  ((result && result.rows) || []).map((row) => ({
    place: row.place,
    username: row.username,
    points: row.points,
    note: [
      row.tieBreak ? 'Tie-break ' + row.tieBreak : '',
      row.advanced ? 'advanced' : ''
    ].filter(Boolean).join(' · ')
  }));

// Rebuilds the editable text block without losing places. parseManualStandingsText
// ignores leading numbers, so a blank place is marked with a comment, which the
// parser then reports back as the row note.
const formatDraftText = (result) => ((result && result.rows) || []).map((row) => {
  const tie = row.tieBreak ? ' · tie-break ' + row.tieBreak : '';
  const place = row.place === null || row.place === undefined ? '' : String(row.place) + '.';
  return (place + ' ' + row.username + ' ' + row.points + tie).replace(/^\s+/, '');
}).join('\n');

module.exports = {
  MAX_ROUND_FETCHES,
  FORMAT_LABELS,
  SCORED_FORMATS,
  detectFormat,
  fetchTournamentResults,
  assignPlaces,
  determineWinners,
  toDraftResults,
  formatDraftText
};