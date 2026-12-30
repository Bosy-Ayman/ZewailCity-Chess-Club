'use strict';

// Online knockout: a single-elimination bracket whose games are played on Chess.com and
// whose results come back on their own.
//
// The bracket itself is the tournament model the club already has: matches with a round,
// a match code, two names and a result string, plus the placeholders that pre-generated
// later rounds carry. What this module adds is everything specific to playing it online:
// a seeded first round from members with linked accounts, the Chess.com deep link for
// each side of a pairing, a deadline per round, and the one line that says whether a
// pairing is still open or waiting on the organizer.
const { ratingForBand } = require('./ratingBand');

const ONLINE_TYPE = 'Online Knockout';

const isOnlineKnockout = (tournament) =>
  String((tournament && tournament.type) || '').trim().toLowerCase() === ONLINE_TYPE.toLowerCase();

// The link that opens a real game against one member. Same format the profile button
// ships, kept in one place so the two can never drift apart.
const playLink = (username) => {
  const handle = String(username || '').trim();
  if (!handle) return '';
  return `https://www.chess.com/play/online/new?opponent=${encodeURIComponent(handle)}`;
};

const bracketSize = (count) => {
  const n = Math.max(2, Number(count) || 0);
  return 2 ** Math.ceil(Math.log2(n));
};

// Standard bracket seeding: 1 meets the lowest seed, and the top seeds cannot meet
// until the latest possible round.
const seedOrder = (size) => {
  let order = [1];
  while (order.length < size) {
    const next = [];
    const total = order.length * 2 + 1;
    for (const seed of order) {
      next.push(seed);
      next.push(total - seed);
    }
    order = next;
  }
  return order;
};

const placeholderFor = (round, matchIndex) => `Winner of R${round}-M${matchIndex + 1}`;

// The whole tree, built up front: round one from the entrants (with byes for the top
// seeds when the count is not a power of two) and every later round as the same
// "Winner of R1-M1" placeholders the existing bracket uses.
const buildBracket = (entrants) => {
  const list = (Array.isArray(entrants) ? entrants : [])
    .filter((entry) => entry && String(entry.name || '').trim())
    .sort((a, b) => (Number(b.ratingAtEntry) || 0) - (Number(a.ratingAtEntry) || 0));
  if (list.length < 2) return { matches: [], rounds: 0, size: 0 };

  const size = bracketSize(list.length);
  const order = seedOrder(size);
  const bySeed = new Map();
  list.forEach((entry, index) => bySeed.set(index + 1, entry));

  const matches = [];
  let round1Count = size / 2;
  for (let i = 0; i < round1Count; i += 1) {
    const seedA = order[i * 2];
    const seedB = order[i * 2 + 1];
    const a = bySeed.get(seedA) || null;
    const b = bySeed.get(seedB) || null;
    const white = a ? String(a.name).trim() : 'BYE';
    const black = b ? String(b.name).trim() : 'BYE';
    // A bye is decided the way the existing bracket decides it: the present player wins.
    let result = 'Pending';
    if (!a && b) result = '0-1';
    else if (a && !b) result = '1-0';
    matches.push({
      round: 1,
      matchCode: `R1-M${i + 1}`,
      white,
      black,
      whiteMemberId: a ? String(a.memberId || '') : '',
      blackMemberId: b ? String(b.memberId || '') : '',
      result,
      bracket: 'upper'
    });
  }

  const rounds = Math.log2(size);
  let previous = matches.filter((m) => m.round === 1);
  for (let round = 2; round <= rounds; round += 1) {
    const count = previous.length / 2;
    const current = [];
    for (let i = 0; i < count; i += 1) {
      const feederA = previous[i * 2];
      const feederB = previous[i * 2 + 1];
      // A bye already decided the slot, so the name is known before the round is played - and
      // so is the member behind it, which is what the Chess.com lookup needs to find that
      // pairing's game later.
      const decidedBy = (feeder) => {
        if (!feeder || feeder.result === 'Pending' || feeder.result === 'pending') return { name: '', memberId: '' };
        if (feeder.result === '1-0') return { name: feeder.white, memberId: feeder.whiteMemberId || '' };
        if (feeder.result === '0-1') return { name: feeder.black, memberId: feeder.blackMemberId || '' };
        return { name: '', memberId: '' };
      };
      const winnerA = decidedBy(feederA);
      const winnerB = decidedBy(feederB);
      const filledA = winnerA.name && winnerA.name !== 'BYE';
      const filledB = winnerB.name && winnerB.name !== 'BYE';
      current.push({
        round,
        matchCode: `R${round}-M${i + 1}`,
        white: filledA ? winnerA.name : placeholderFor(round - 1, i * 2),
        black: filledB ? winnerB.name : placeholderFor(round - 1, i * 2 + 1),
        whiteMemberId: filledA ? String(winnerA.memberId || '') : '',
        blackMemberId: filledB ? String(winnerB.memberId || '') : '',
        result: 'Pending',
        bracket: 'upper'
      });
    }
    matches.push(...current);
    previous = current;
  }

  return { matches, rounds, size };
};

// Rounds advance as games finish, so there is no per-round clock. The one date that
// matters is the tournament's own end date: after it, a pairing that still has no game is
// the organizer's to settle, and before it the pairing is simply waiting to be played.
// Accepts a plain YYYY-MM-DD (end of that day) or a full timestamp.
const organizerAttentionFrom = (tournament) => {
  const raw = String((tournament && tournament.endDate) || '').trim();
  if (!raw || /^unknown$/i.test(raw)) return null;
  // A date-only end date means the end of that day, read in UTC so the answer does not
  // depend on the timezone the server happens to run in.
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59Z` : raw;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : null;
};

// Where a pairing stands: decided, open (waiting for the game), or past its deadline and
// therefore waiting on the organizer rather than quietly becoming a loss for someone.
const pairingState = ({ match, deadline, now = new Date() }) => {
  const result = String((match && match.result) || '');
  if (result && result !== 'Pending' && result !== 'pending') return 'decided';
  if (deadline && now > deadline) return 'waiting-organizer';
  return 'open';
};

// The member behind each side of a pairing, for the play links and for the lookup.
const sidesOf = (match, entrantsById, entrantsByEmail) => {
  const resolve = (memberId, name) => {
    const byId = memberId ? entrantsById.get(String(memberId)) : null;
    if (byId) return byId;
    const key = String(name || '').trim().toLowerCase();
    return key ? entrantsByEmail.get(key) || null : null;
  };
  const white = resolve(match && match.whiteMemberId, match && match.white);
  const black = resolve(match && match.blackMemberId, match && match.black);
  return { white, black };
};

// What the bracket page needs for one match: both people, both play links, the date the
// organizer takes over (the tournament's end), and the state. Nothing here writes anything.
const describeMatch = ({ match, tournament, entrantsById, entrantsByEmail, now = new Date() }) => {
  const deadline = organizerAttentionFrom(tournament);
  const sides = sidesOf(match, entrantsById, entrantsByEmail);
  const sideView = (entry, name) => ({
    name: String(name || '').trim(),
    memberId: entry ? String(entry.memberId || '') : '',
    username: entry ? String(entry.chessComUsername || '') : '',
    playLink: entry ? playLink(entry.chessComUsername) : '',
    canPlay: Boolean(entry && entry.chessComUsername)
  });
  return {
    id: String((match && match._id) || ''),
    round: Number(match && match.round) || 1,
    matchCode: String((match && match.matchCode) || ''),
    result: String((match && match.result) || 'Pending'),
    resultSource: String((match && match.resultSource) || ''),
    gameUrl: String((match && match.resolvedGameUrl) || ''),
    deadline: deadline ? deadline.toISOString() : null,
    state: pairingState({ match, deadline, now }),
    white: sideView(sides.white, match && match.white),
    black: sideView(sides.black, match && match.black)
  };
};

// The result string a found game produces, from white's side of the pairing.
const resultForGame = (found, whiteUsername) => {
  if (!found) return '';
  if (found.winner === 'draw') return '1/2-1/2';
  const whiteIsPairingWhite = String(found.white && found.white.username || '').toLowerCase()
    === String(whiteUsername || '').toLowerCase();
  const whiteWon = found.winner === 'white';
  return whiteWon === whiteIsPairingWhite ? '1-0' : '0-1';
};

// One check per tournament at a time, inside one server instance. Two people opening the
// bracket together must not both read Chess.com and both notify the same players: the
// second caller is told a check is already running and gets the bracket it has.
const createSingleFlight = () => {
  const inFlight = new Set();
  return async function run(key, work) {
    const id = String(key || '');
    if (!id) return { skipped: false, value: await work() };
    if (inFlight.has(id)) return { skipped: true, value: null };
    inFlight.add(id);
    try {
      return { skipped: false, value: await work() };
    } finally {
      inFlight.delete(id);
    }
  };
};

// The words a player reads when their game comes back. One template, so the script that
// rehearses this and the route that runs it can never say different things.
// `side` is the recipient's side of the pairing, so the sentence is written from their
// point of view: a 0-1 is a win for black and a loss for white, and saying it the other
// way round is the one mistake a player would notice immediately.
const resultNotificationText = ({ side, result, opponent }) => {
  if (result === '1/2-1/2') return `You drew with ${opponent} in your online knockout game. The bracket has moved on.`;
  const winner = result === '1-0' ? 'white' : result === '0-1' ? 'black' : '';
  if (!winner) return `Your online knockout game against ${opponent} is in: ${result}. The bracket has moved on.`;
  return winner === side
    ? `You beat ${opponent} in your online knockout game. The bracket has moved on.`
    : `${opponent} beat you in your online knockout game. The bracket has moved on.`;
};

const organizerNotificationText = ({ white, black, result }) =>
  `${white} vs ${black} came back from Chess.com as ${result}.`;

// A member's entry for this event, with the rating the band will be judged on recorded
// at the moment they entered.
const entrantFromUser = (user, tournament) => {
  const { rating } = ratingForBand(user, tournament);
  return {
    email: String(user.email || '').toLowerCase(),
    name: String(user.name || '').trim(),
    memberId: String(user._id || ''),
    chessComUsername: String(user.chessComUsername || '').trim(),
    ratingAtEntry: rating || 0
  };
};

module.exports = {
  ONLINE_TYPE,
  createSingleFlight,
  resultNotificationText,
  organizerNotificationText,
  isOnlineKnockout,
  playLink,
  bracketSize,
  seedOrder,
  buildBracket,
  organizerAttentionFrom,
  pairingState,
  describeMatch,
  resultForGame,
  entrantFromUser
};
