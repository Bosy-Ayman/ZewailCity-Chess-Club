'use strict';

// "Did these two members play each other after this moment?"
//
// One question, asked by anything that needs a result to arrive on its own: an online
// knockout pairing whose round opened, later a team match. It is deliberately not
// bracket code. It takes two member ids and a timestamp and answers with the game, so
// every caller shares one implementation and one cache.
//
// Cost: Chess.com is asked only when a page is opened (never on a schedule, never for
// every visitor), the answers are cached in the process for a few minutes, and only the
// months between the timestamp and today are read.
const { fetchPlayerMonth, monthKeyOf, monthKeyBefore } = require('./clubGames');

// A round that opened long ago still only needs a few months of archives.
const MAX_LOOKBACK_MONTHS = 4;

// How long one player's month is reused inside the process. A bracket page open is the
// only trigger, so this is about two tabs opened together, not about polling.
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

const LOSS_RESULTS = new Set(['checkmated', 'resigned', 'timeout', 'lose']);
const DRAW_RESULTS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient', 'draw']);

const outcomeOf = (result) => {
  const value = String(result || '').trim().toLowerCase();
  if (value === 'win') return 'win';
  if (DRAW_RESULTS.has(value)) return 'draw';
  if (LOSS_RESULTS.has(value)) return 'loss';
  return '';
};

const usernameOf = (side) => String((side && side.username) || '').trim().toLowerCase();

// The months to read between a timestamp and now, newest first.
const monthsSince = (since, now = new Date()) => {
  const start = since instanceof Date ? since : new Date(since);
  if (!Number.isFinite(start.getTime())) return [monthKeyOf(now)];
  const months = [];
  for (let offset = 0; offset <= MAX_LOOKBACK_MONTHS; offset += 1) {
    const key = offset === 0 ? monthKeyOf(now) : monthKeyBefore(now, offset);
    if (!key) continue;
    months.push(key);
    if (key <= monthKeyOf(start)) break;
  }
  return months;
};

// A finished, non-abandoned standard-chess game between exactly these two handles,
// played at or after `since`. Returns the earliest one, so a bracket takes the first
// game of the round rather than the last one someone happened to play.
const pickGameBetween = (games, { aUsername, bUsername, since }) => {
  const a = String(aUsername || '').trim().toLowerCase();
  const b = String(bUsername || '').trim().toLowerCase();
  if (!a || !b || a === b) return null;
  const sinceMs = (since instanceof Date ? since : new Date(since)).getTime();
  if (!Number.isFinite(sinceMs)) return null;

  let best = null;
  for (const game of Array.isArray(games) ? games : []) {
    if (!game || String(game.rules || '').trim().toLowerCase() !== 'chess') continue;
    const white = usernameOf(game.white);
    const black = usernameOf(game.black);
    const pairMatches = (white === a && black === b) || (white === b && black === a);
    if (!pairMatches) continue;

    const whiteResult = String((game.white && game.white.result) || '').trim().toLowerCase();
    const blackResult = String((game.black && game.black.result) || '').trim().toLowerCase();
    // Aborted and abandoned games decided nothing; a game still in play has no result.
    if (whiteResult === 'abandoned' || blackResult === 'abandoned') continue;
    if (whiteResult === 'aborted' || blackResult === 'aborted') continue;
    if (!outcomeOf(whiteResult) || !outcomeOf(blackResult)) continue;

    const endTime = Number(game.end_time);
    if (!Number.isFinite(endTime) || endTime <= 0) continue;
    const playedMs = endTime * 1000;
    if (playedMs < sinceMs) continue;

    if (!best || playedMs < best.playedMs) best = { game, playedMs };
  }

  if (!best) return null;
  const game = best.game;
  const whiteUsername = usernameOf(game.white);
  const whiteOutcome = outcomeOf(game.white && game.white.result);
  return {
    uuid: String(game.uuid || ''),
    url: String(game.url || ''),
    playedAt: new Date(best.playedMs),
    timeClass: String(game.time_class || '').trim().toLowerCase(),
    rated: Boolean(game.rated),
    winner: whiteOutcome === 'win' ? 'white' : (outcomeOf(game.black && game.black.result) === 'win' ? 'black' : 'draw'),
    white: {
      username: whiteUsername,
      outcome: whiteOutcome,
      rating: Number(game.white && game.white.rating) || 0
    },
    black: {
      username: usernameOf(game.black),
      outcome: outcomeOf(game.black && game.black.result),
      rating: Number(game.black && game.black.rating) || 0
    }
  };
};

const createGameLookup = (deps) => {
  const {
    User,
    fetchMonth = fetchPlayerMonth,
    now = () => new Date(),
    cacheTtlMs = CACHE_TTL_MS,
    logger = console
  } = deps || {};
  if (!User) throw new Error('createGameLookup requires the User model.');

  const cache = new Map();

  const readMonth = async (username, month) => {
    const key = `${username}|${month}`;
    const hit = cache.get(key);
    const at = now().getTime();
    if (hit && at - hit.at < cacheTtlMs) return hit.games;
    let games = [];
    try {
      games = await fetchMonth(username, month);
    } catch (error) {
      logger.warn(`[Game lookup] ${username} ${month} could not be read: ${error.message}`);
      // A failure is not cached: the next page open should try again rather than show
      // an empty bracket for five minutes because Chess.com hiccuped once.
      return [];
    }
    if (cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, { at, games });
    return games;
  };

  // The one function every caller shares: two member ids and a timestamp.
  const findGameBetween = async (memberIdA, memberIdB, since) => {
    if (!memberIdA || !memberIdB || String(memberIdA) === String(memberIdB)) return null;
    const users = await User.find({
      _id: { $in: [memberIdA, memberIdB] }
    }).select('email name chessComUsername chessComProfileLinked').lean();
    const byId = new Map(users.map((user) => [String(user._id), user]));
    const a = byId.get(String(memberIdA));
    const b = byId.get(String(memberIdB));
    if (!a || !b) return null;
    const aUsername = String(a.chessComUsername || '').trim().toLowerCase();
    const bUsername = String(b.chessComUsername || '').trim().toLowerCase();
    if (!a.chessComProfileLinked || !b.chessComProfileLinked || !aUsername || !bUsername) return null;

    const months = monthsSince(since, now());
    const games = [];
    // One player's month already holds both sides of a game they played, so the usual
    // answer costs one call. The second player is only read when the first player's
    // months came back with nothing.
    for (const month of months) {
      games.push(...await readMonth(aUsername, month));
      if (pickGameBetween(games, { aUsername, bUsername, since })) break;
    }
    if (!pickGameBetween(games, { aUsername, bUsername, since })) {
      for (const month of months) {
        games.push(...await readMonth(bUsername, month));
        if (pickGameBetween(games, { aUsername, bUsername, since })) break;
      }
    }

    const found = pickGameBetween(games, { aUsername, bUsername, since });
    if (!found) return null;
    return {
      ...found,
      whiteMemberId: found.white.username === aUsername ? String(a._id) : String(b._id),
      blackMemberId: found.black.username === aUsername ? String(a._id) : String(b._id)
    };
  };

  return { findGameBetween, monthsSince, cache };
};

module.exports = {
  MAX_LOOKBACK_MONTHS,
  CACHE_TTL_MS,
  outcomeOf,
  monthsSince,
  pickGameBetween,
  createGameLookup
};
