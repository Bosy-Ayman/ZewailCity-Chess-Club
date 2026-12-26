// FIDE tie-breaks for Swiss tournaments.
//
// Everything here follows the FIDE Play-Off and Tie-Break Regulations (Handbook C.07,
// the edition in force from 1 March 2026): Article 6 for Direct Encounter, Article 7
// for the Type B tie-breaks, Articles 8 and 9 for Buchholz and Sonneborn-Berger,
// Article 10 for the ratings-based ones, Article 14 for the Cut and Median modifiers
// and Article 16 for unplayed rounds. Section references in the comments point at the
// article each rule comes from.
//
// The module is pure: it takes a tournament description and returns the standings. It
// never reads a database and never writes one, so the rules can be tested on their own.
//
// Input
//   players: [{ name, rating, eligibleFromRound }]
//   matches: [{ round, white, black, result }]      black may be 'BYE'
//   rounds:  the number of rounds the tournament is scheduled for (default: highest round seen)
//   order:   the organiser's tie-break order, highest priority first, e.g.
//            ['DE', 'BH-C1', 'SB'].
//
// Output
//   { rows, order, warnings, rounds }
//   rows: one entry per player in standings order, carrying the score, the place, the
//   value of every tie-break that was asked for, and the per-round grid the page draws.

'use strict';

const { dpFromScore, expectedScore } = require('./ratingTable');

const BYE = 'BYE';
const TBD = 'TBD';

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

// The app stores results as the board text ('1-0', '0-1F', '½ - ½' ...). FIDE draws a
// hard line between a game played over the board and an unplayed round, so the kind of
// result matters as much as its value: a forfeit is an unplayed round (Article 15.1),
// not a game with a winner.
const RESULT_ALIASES = {
  '1-0': 'white',
  '1 - 0': 'white',
  '0-1': 'black',
  '0 - 1': 'black',
  '1-0f': 'white-forfeit',
  '1 - 0f': 'white-forfeit',
  '1-0 (forfeit)': 'white-forfeit',
  '0-1f': 'black-forfeit',
  '0 - 1f': 'black-forfeit',
  '0-1 (forfeit)': 'black-forfeit',
  '1/2-1/2': 'draw',
  '1/2 - 1/2': 'draw',
  '½-½': 'draw',
  '½ - ½': 'draw',
  '0.5-0.5': 'draw',
  draw: 'draw',
  '0-0': 'double-forfeit',
  '0 - 0': 'double-forfeit',
  pending: 'pending',
  '': 'pending',
};

const normalizeResult = (raw) => {
  const key = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!key) return 'pending';
  return RESULT_ALIASES[key] || 'pending';
};

const isByeName = (name) => {
  const value = String(name == null ? '' : name).trim().toUpperCase();
  return !value || value === BYE || value === TBD || /^WINNER OF\b/.test(value);
};

// The points a result awards to White and to Black.
const pointsOf = (kind) => {
  switch (kind) {
    case 'white': return { white: 1, black: 0 };
    case 'black': return { white: 0, black: 1 };
    case 'draw': return { white: 0.5, black: 0.5 };
    case 'white-forfeit': return { white: 1, black: 0 };
    case 'black-forfeit': return { white: 0, black: 1 };
    case 'double-forfeit': return { white: 0, black: 0 };
    default: return { white: 0, black: 0 };
  }
};

// ---------------------------------------------------------------------------
// Tournament record
// ---------------------------------------------------------------------------

// A round row for one player. `type` says what happened; the categories of Article 16.2
// are worked out later, once every round of every player is known.
//   game           played over the board
//   pending        paired, no result yet
//   pab            pairing-allocated bye (a full point without an opponent)
//   forfeit-win    won without playing
//   forfeit-loss   lost without playing
//   double-forfeit neither player turned up
//   bye-half       requested half-point bye
//   bye-zero       requested zero-point bye, or a round missed before the entry
const ROUND_TYPES = {
  GAME: 'game',
  PENDING: 'pending',
  PAB: 'pab',
  FORFEIT_WIN: 'forfeit-win',
  FORFEIT_LOSS: 'forfeit-loss',
  DOUBLE_FORFEIT: 'double-forfeit',
  BYE_HALF: 'bye-half',
  BYE_ZERO: 'bye-zero',
};

const normalizeName = (value) => String(value == null ? '' : value).trim();
const nameKey = (value) => normalizeName(value).toLowerCase();

const buildRecord = ({ players = [], matches = [], rounds, unratedTieBreakRating = 0, ratings = null } = {}) => {
  const maxRoundSeen = matches.reduce((max, match) => Math.max(max, Number(match.round) || 1), 0);
  const roundCount = Math.max(Number(rounds) || 0, maxRoundSeen, 1);

  const byKey = new Map();
  const ensure = (name, listed, extra = {}) => {
    const key = nameKey(name);
    if (!key || key === 'bye' || key === 'tbd') return null;
    let player = byKey.get(key);
    if (!player) {
      player = {
        name: normalizeName(name),
        key,
        rating: 0,
        listed: false,
        eligibleFromRound: 1,
        rounds: new Array(roundCount).fill(null),
      };
      byKey.set(key, player);
    }
    if (listed) {
      player.listed = true;
      if (extra.rating != null) player.rating = Number(extra.rating) || 0;
      if (extra.eligibleFromRound != null) player.eligibleFromRound = Math.max(1, Number(extra.eligibleFromRound) || 1);
    }
    return player;
  };

  (players || []).forEach((player) => {
    ensure(player && player.name, true, {
      rating: player && player.rating,
      eligibleFromRound: player && player.eligibleFromRound,
    });
  });

  // Matches can name a player who is no longer on the list (removed, merged, renamed).
  // Their games still count for their opponents, so they join the record as unlisted
  // participants with no standing row of their own.
  const matchesByRound = new Map();
  (matches || []).forEach((match) => {
    const round = Number(match.round) || 1;
    const white = normalizeName(match.white);
    const black = normalizeName(match.black);
    if (!white) return;
    ensure(white, false);
    if (!isByeName(black)) ensure(black, false);
    if (!matchesByRound.has(round)) matchesByRound.set(round, []);
    matchesByRound.get(round).push(match);
  });

  const setRound = (player, round, row) => {
    if (!player || round < 1 || round > roundCount) return;
    player.rounds[round - 1] = row;
  };

  matchesByRound.forEach((roundMatches, round) => {
    roundMatches.forEach((match) => {
      const whiteName = normalizeName(match.white);
      const blackName = normalizeName(match.black);
      const white = byKey.get(nameKey(whiteName));
      const kind = normalizeResult(match.result);
      const bye = isByeName(blackName);
      const black = bye ? null : byKey.get(nameKey(blackName));

      if (bye) {
        // A row with BYE on the black side is an unplayed round with no opponent. Its
        // value is whatever the row records: a full point for the pairing-allocated bye
        // (C.04.1 Article 3), half a point for a requested half-point bye, nothing for a
        // requested zero-point bye. Only the full point is a pairing-allocated bye.
        const awarded = kind === 'pending' ? 1 : pointsOf(kind).white;
        const type = awarded >= 1
          ? ROUND_TYPES.PAB
          : awarded === 0.5
            ? ROUND_TYPES.BYE_HALF
            : ROUND_TYPES.BYE_ZERO;
        setRound(white, round, {
          round,
          type,
          opponent: null,
          colour: null,
          points: awarded,
          result: match.result || 'BYE',
        });
        return;
      }

      if (!white || !black) return;
      const points = pointsOf(kind);

      if (kind === 'pending') {
        setRound(white, round, { round, type: ROUND_TYPES.PENDING, opponent: black.name, colour: 'w', points: 0, result: 'Pending' });
        setRound(black, round, { round, type: ROUND_TYPES.PENDING, opponent: white.name, colour: 'b', points: 0, result: 'Pending' });
        return;
      }

      if (kind === 'white-forfeit' || kind === 'black-forfeit' || kind === 'double-forfeit') {
        // Article 15.1: a forfeit is an unplayed round, but the points awarded are the
        // ones the result carries, and the scheduled opponent is still the opponent
        // (Article 16.4.1 needs them).
        const whiteType = kind === 'white-forfeit'
          ? ROUND_TYPES.FORFEIT_WIN
          : kind === 'black-forfeit'
            ? ROUND_TYPES.FORFEIT_LOSS
            : ROUND_TYPES.DOUBLE_FORFEIT;
        const blackType = kind === 'black-forfeit'
          ? ROUND_TYPES.FORFEIT_WIN
          : kind === 'white-forfeit'
            ? ROUND_TYPES.FORFEIT_LOSS
            : ROUND_TYPES.DOUBLE_FORFEIT;
        setRound(white, round, { round, type: whiteType, opponent: black.name, colour: 'w', points: points.white, result: match.result });
        setRound(black, round, { round, type: blackType, opponent: white.name, colour: 'b', points: points.black, result: match.result });
        return;
      }

      setRound(white, round, { round, type: ROUND_TYPES.GAME, opponent: black.name, colour: 'w', points: points.white, result: match.result });
      setRound(black, round, { round, type: ROUND_TYPES.GAME, opponent: white.name, colour: 'b', points: points.black, result: match.result });
    });
  });

  const participants = Array.from(byKey.values());

  // Article 10 of C.07: the rating tie-breaks may only run while the tournament has
  // published, before the start, where a rating comes from and what happens when a player
  // has none. `ratings` carries the value the organiser's chosen source gives each player;
  // anyone without one falls back to the fixed number. The same figure is what the pairing
  // estimate uses, so the two never disagree.
  const substitute = Number(unratedTieBreakRating) > 0 ? Number(unratedTieBreakRating) : 0;
  const lookup = (player) => {
    if (ratings) {
      const fromSource = typeof ratings.get === 'function'
        ? ratings.get(nameKey(player.name))
        : ratings[nameKey(player.name)];
      if (Number(fromSource) > 0) return Number(fromSource);
    }
    return Number(player.rating) > 0 ? Number(player.rating) : substitute;
  };
  participants.forEach((player) => {
    player.tieBreakRating = lookup(player);
  });

  // Every round a player has no row for is an unplayed round: a requested bye, or a
  // round before their entry. It is a zero-point bye unless the app recorded otherwise.
  participants.forEach((player) => {
    for (let round = 1; round <= roundCount; round += 1) {
      if (player.rounds[round - 1]) continue;
      const beforeEntry = round < player.eligibleFromRound;
      player.rounds[round - 1] = {
        round,
        type: ROUND_TYPES.BYE_ZERO,
        opponent: null,
        colour: null,
        points: 0,
        result: beforeEntry ? 'Not yet entered' : 'Absent',
      };
    }
  });

  // Article 16.2: which unplayed round is which. A requested bye is 16.2.3 when a round
  // that is not a VUR follows it, and 16.2.5 when only VURs follow it or it is the last
  // round. A withdrawal leaves 16.2.5 rounds behind it.
  const isVoluntaryUnplayed = (row) => row
    && [ROUND_TYPES.BYE_ZERO, ROUND_TYPES.BYE_HALF, ROUND_TYPES.FORFEIT_LOSS, ROUND_TYPES.DOUBLE_FORFEIT].includes(row.type);

  participants.forEach((player) => {
    const rows = player.rounds;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (row.type === ROUND_TYPES.PAB) { row.category = '16.2.1'; continue; }
      if (row.type === ROUND_TYPES.FORFEIT_WIN) { row.category = '16.2.2'; continue; }
      if (row.type === ROUND_TYPES.FORFEIT_LOSS || row.type === ROUND_TYPES.DOUBLE_FORFEIT) { row.category = '16.2.4'; continue; }
      if (row.type === ROUND_TYPES.BYE_ZERO || row.type === ROUND_TYPES.BYE_HALF) {
        const laterRounds = rows.slice(index + 1);
        const followedByRealRound = laterRounds.some((later) => !isVoluntaryUnplayed(later));
        row.category = followedByRealRound ? '16.2.3' : '16.2.5';
        continue;
      }
      row.category = null;
    }
    player.score = rows.reduce((total, row) => total + (Number(row.points) || 0), 0);
  });

  // Article 16.3: the score a player shows to their opponents' tie-breaks. Unplayed
  // rounds of 16.2.5 are evaluated as draws, everything else keeps its awarded points.
  participants.forEach((player) => {
    player.opponentScore = player.rounds.reduce((total, row) => {
      if (row.category === '16.2.5') return total + 0.5;
      return total + (Number(row.points) || 0);
    }, 0);
  });

  return { rounds: roundCount, participants, byKey, unratedTieBreakRating: substitute };
};

// ---------------------------------------------------------------------------
// Values used by more than one tie-break
// ---------------------------------------------------------------------------

const isPlayedGame = (row) => row && row.type === ROUND_TYPES.GAME;
const isUnplayedRound = (row) => row && row.category != null;

// Article 16.4: an unplayed round is scored against a dummy whose score is the
// participant's own score, capped by the scheduled opponent's adjusted score for a
// forfeit (16.4.1) and by half a point a round for everything else (16.4.2).
const dummyScore = (player, row, record) => {
  const cap = row.category === '16.2.2' || row.category === '16.2.4'
    ? (record.byKey.get(nameKey(row.opponent))?.opponentScore ?? 0)
    : 0.5 * record.rounds;
  return Math.min(player.score, cap);
};

// The list of contributions that make up Buchholz and Sonneborn-Berger, one per round
// that counts. Each carries whether it came from a voluntary unplayed round, which is
// what the Cut-1 exception (Article 16.5) needs.
const contributions = (player, record, { withScore = false } = {}) => {
  const list = [];
  player.rounds.forEach((row) => {
    if (!row) return;
    if (row.type === ROUND_TYPES.PENDING) return; // not played yet: nothing to count
    if (row.type === ROUND_TYPES.GAME) {
      const opponent = record.byKey.get(nameKey(row.opponent));
      if (!opponent) return;
      list.push({
        round: row.round,
        value: opponent.opponentScore,
        vur: false,
        points: withScore ? row.points : undefined,
      });
      return;
    }
    // Unplayed round: the dummy stands in for the opponent. Article 16.1.2 counts a
    // round as voluntary (a VUR) only when the player asked not to play or lost by
    // forfeit: a pairing-allocated bye and a forfeit win are not VURs, and Article 16.5
    // must not prefer them when it picks the contribution to cut.
    const dummy = dummyScore(player, row, record);
    list.push({
      round: row.round,
      value: dummy,
      vur: row.category === '16.2.3' || row.category === '16.2.4' || row.category === '16.2.5',
      points: withScore ? row.points : undefined,
    });
  });
  return list;
};

const sum = (values) => values.reduce((total, value) => total + value, 0);

// Article 14 modifiers. Cut-1 removes the least significant value, Cut-2 the two least,
// Median-1 the least and the most, Median-2 the two least and the two most. Article 16.5
// makes the first cut from a voluntary unplayed round instead when there is one, taking
// the higher of the two candidates.
const applyModifier = (entries, modifier) => {
  let remaining = entries.slice();
  const cutLowest = () => {
    if (!remaining.length) return;
    const lowestOverall = remaining.reduce((lowest, entry) => (entry.value < lowest.value ? entry : lowest), remaining[0]);
    const lowestVur = remaining
      .filter((entry) => entry.vur)
      .reduce((lowest, entry) => (lowest == null || entry.value < lowest.value ? entry : lowest), null);
    const target = lowestVur && lowestVur.value >= lowestOverall.value ? lowestVur : lowestOverall;
    remaining = remaining.filter((entry) => entry !== target);
  };
  const cutHighest = () => {
    if (!remaining.length) return;
    const highest = remaining.reduce((best, entry) => (entry.value > best.value ? entry : best), remaining[0]);
    remaining = remaining.filter((entry) => entry !== highest);
  };
  if (modifier === 'C1') cutLowest();
  if (modifier === 'C2') { cutLowest(); cutLowest(); }
  if (modifier === 'M1') { cutLowest(); cutHighest(); }
  if (modifier === 'M2') { cutLowest(); cutLowest(); cutHighest(); cutHighest(); }
  return remaining;
};

// ---------------------------------------------------------------------------
// The tie-breaks themselves
// ---------------------------------------------------------------------------

// Every tie-break the regulations list for individual tournaments, with the facts the
// organiser's picker needs: what it is called, whether it needs every player rated
// (Article 10), and whether it sorts rather than adds up.
const TIEBREAKS = {
  BH: { name: 'Buchholz', short: 'BH', type: 'C', needsRatings: false, modifiers: ['C1', 'C2', 'M1', 'M2'], higherIsBetter: true },
  FB: { name: 'Fore Buchholz', short: 'FB', type: 'D', needsRatings: false, modifiers: ['C1'], higherIsBetter: true },
  AOB: { name: "Average of Opponents' Buchholz", short: 'AOB', type: 'CC', needsRatings: false, higherIsBetter: true },
  SB: { name: 'Sonneborn-Berger', short: 'SB', type: 'BC', needsRatings: false, modifiers: ['C1'], higherIsBetter: true },
  PS: { name: 'Progressive Score', short: 'PS', type: 'B', needsRatings: false, modifiers: ['C1'], higherIsBetter: true },
  KS: { name: 'Koya System', short: 'KS', type: 'BC', needsRatings: false, higherIsBetter: true },
  DE: { name: 'Direct Encounter', short: 'DE', type: 'A', needsRatings: false, sorts: true },
  WIN: { name: 'Number of Wins', short: 'WIN', type: 'B', needsRatings: false, higherIsBetter: true },
  WON: { name: 'Number of Games Won', short: 'WON', type: 'B', needsRatings: false, higherIsBetter: true },
  BPG: { name: 'Number of Games Played with Black', short: 'BPG', type: 'B', needsRatings: false, higherIsBetter: true },
  BWG: { name: 'Number of Games Won with Black', short: 'BWG', type: 'B', needsRatings: false, higherIsBetter: true },
  STD: { name: 'Standard Points', short: 'STD', type: 'B', needsRatings: false, higherIsBetter: true },
  REP: { name: 'Rounds one Elected to Play', short: 'REP', type: 'B', needsRatings: false, higherIsBetter: true },
  TPN: { name: 'Tournament Pairing Number', short: 'TPN', type: 'B', needsRatings: false, higherIsBetter: false },
  RTNG: { name: 'Rating', short: 'RTNG', type: 'B', needsRatings: true, higherIsBetter: true },
  ARO: { name: "Average Rating of Opponents", short: 'ARO', type: 'D', needsRatings: true, modifiers: ['C1'], higherIsBetter: true },
  TPR: { name: 'Tournament Performance Rating', short: 'TPR', type: 'DB', needsRatings: true, higherIsBetter: true },
  PTP: { name: 'Perfect Tournament Performance', short: 'PTP', type: 'DB', needsRatings: true, higherIsBetter: true },
  APRO: { name: "Average Tournament Performance Rating of Opponents", short: 'APRO', type: 'DC', needsRatings: true, higherIsBetter: true },
  APPO: { name: 'Average Perfect Tournament Performance of Opponents', short: 'APPO', type: 'DC', needsRatings: true, higherIsBetter: true },
};

// 'BH-C1' -> { base: 'BH', modifier: 'C1' }
const parseCode = (code) => {
  const raw = String(code || '').trim().toUpperCase();
  const [base, modifier] = raw.split('-');
  return { base, modifier: modifier || null };
};

const isKnownCode = (code) => {
  const { base, modifier } = parseCode(code);
  const info = TIEBREAKS[base];
  if (!info) return false;
  if (!modifier) return true;
  return Array.isArray(info.modifiers) && info.modifiers.includes(modifier);
};

// The value each player shows for a tie-break. Article 4.2 applies them one at a time
// to the players still tied, so a value only matters inside a group.
const valueFor = (code, player, record, context) => {
  const { base, modifier } = parseCode(code);
  switch (base) {
    case 'BH':
      return sum(applyModifier(contributions(player, record), modifier).map((entry) => entry.value));

    case 'FB': {
      // Article 8.3: the Buchholz the table would show if every game of the final round
      // were drawn. Only players with a game still to play move, and only that game.
      const fore = (player) => {
        const finalRow = player.rounds[record.rounds - 1];
        return player.opponentScore + (finalRow && finalRow.type === ROUND_TYPES.PENDING ? 0.5 : 0);
      };
      const entries = [];
      player.rounds.forEach((row) => {
        if (!row) return;
        if (row.type === ROUND_TYPES.PENDING || row.type === ROUND_TYPES.GAME) {
          const opponent = record.byKey.get(nameKey(row.opponent));
          if (opponent) entries.push({ round: row.round, value: fore(opponent), vur: false });
          return;
        }
        entries.push({
          round: row.round,
          value: dummyScore(player, row, record),
          vur: row.category === '16.2.3' || row.category === '16.2.4' || row.category === '16.2.5',
        });
      });
      return sum(applyModifier(entries, modifier).map((entry) => entry.value));
    }

    case 'AOB': {
      const played = player.rounds.filter(isPlayedGame);
      const values = played
        .map((row) => record.byKey.get(nameKey(row.opponent)))
        .filter(Boolean)
        .map((opponent) => sum(contributions(opponent, record).map((entry) => entry.value)));
      return values.length ? sum(values) / values.length : 0;
    }

    case 'SB': {
      const entries = contributions(player, record, { withScore: true })
        .map((entry) => ({ ...entry, value: entry.value * (Number(entry.points) || 0) }));
      return sum(applyModifier(entries, modifier).map((entry) => entry.value));
    }

    case 'PS': {
      const cumulative = [];
      let running = 0;
      player.rounds.forEach((row) => {
        running += Number(row.points) || 0;
        cumulative.push({ round: row.round, value: running, vur: false });
      });
      const scored = modifier === 'C1' ? cumulative.slice(1) : cumulative;
      return sum(scored.map((entry) => entry.value));
    }

    case 'KS': {
      // Points scored against everyone who reached half the maximum score.
      const limit = 0.5 * record.rounds;
      const qualified = new Set(
        record.participants.filter((other) => other.score >= limit).map((other) => other.key)
      );
      return player.rounds.reduce((total, row) => {
        if (!isPlayedGame(row)) return total;
        return qualified.has(nameKey(row.opponent)) ? total + row.points : total;
      }, 0);
    }

    case 'WIN':
      return player.rounds.filter((row) => (Number(row.points) || 0) === 1).length;

    case 'WON':
      return player.rounds.filter((row) => isPlayedGame(row) && row.points === 1).length;

    case 'BPG':
      return player.rounds.filter((row) => isPlayedGame(row) && row.colour === 'b').length;

    case 'BWG':
      return player.rounds.filter((row) => isPlayedGame(row) && row.colour === 'b' && row.points === 1).length;

    case 'STD':
      return player.rounds.reduce((total, row) => {
        if (!row) return total;
        if (isPlayedGame(row)) {
          const opponent = record.byKey.get(nameKey(row.opponent));
          const opponentPoints = opponent
            ? (opponent.rounds[row.round - 1]?.points ?? 0)
            : 0;
          if (row.points > opponentPoints) return total + 1;
          if (row.points === opponentPoints) return total + 0.5;
          return total;
        }
        // unplayed: compare the awarded points with what a draw would have paid
        if (row.points > 0.5) return total + 1;
        if (row.points === 0.5) return total + 0.5;
        return total;
      }, 0);

    case 'REP':
      return player.rounds.filter((row) => !(row.category === '16.2.3' || row.category === '16.2.5' || row.category === '16.2.4')).length;

    case 'TPN':
      return player.tpn || 0;

    case 'RTNG':
      return Number(player.tieBreakRating) || 0;

    case 'ARO': {
      const ratings = player.rounds
        .filter(isPlayedGame)
        .map((row) => record.byKey.get(nameKey(row.opponent)))
        .filter((opponent) => opponent && Number(opponent.tieBreakRating) > 0)
        .map((opponent) => Number(opponent.tieBreakRating));
      if (!ratings.length) return 0;
      const entries = ratings.map((rating) => ({ value: rating, vur: false }));
      const kept = applyModifier(entries, modifier);
      return Math.floor(sum(kept.map((entry) => entry.value)) / kept.length + 0.5);
    }

    case 'TPR': {
      const games = player.rounds.filter(isPlayedGame);
      const rated = games
        .map((row) => record.byKey.get(nameKey(row.opponent)))
        .filter((opponent) => opponent && Number(opponent.tieBreakRating) > 0);
      if (!rated.length || rated.length !== games.length) return 0;
      const average = sum(rated.map((opponent) => Number(opponent.tieBreakRating))) / rated.length;
      const points = sum(games.map((row) => row.points));
      return Math.round(average + dpFromScore(points / games.length));
    }

    case 'PTP': {
      const games = player.rounds.filter(isPlayedGame);
      const rated = games
        .map((row) => record.byKey.get(nameKey(row.opponent)))
        .filter((opponent) => opponent && Number(opponent.tieBreakRating) > 0);
      if (!rated.length || rated.length !== games.length) return 0;
      const score = sum(games.map((row) => row.points));
      if (score === 0) return Math.min(...rated.map((opponent) => Number(opponent.tieBreakRating))) - 800;
      // The lowest rating whose expected score over these opponents still reaches the
      // score actually made. The expected score rises with the rating, so bisect.
      const ratings = rated.map((opponent) => Number(opponent.tieBreakRating));
      const expectedAt = (rating) => sum(ratings.map((opponentRating) => expectedScore(rating - opponentRating)));
      let low = Math.min(...ratings) - 800;
      let high = Math.max(...ratings) + 800;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (expectedAt(middle) >= score) high = middle;
        else low = middle + 1;
      }
      return low;
    }

    case 'APRO':
    case 'APPO': {
      const opponents = player.rounds
        .filter(isPlayedGame)
        .map((row) => record.byKey.get(nameKey(row.opponent)))
        .filter(Boolean);
      if (!opponents.length) return 0;
      const values = opponents.map((opponent) => context.valueFor(base === 'APRO' ? 'TPR' : 'PTP', opponent));
      return Math.floor(sum(values) / values.length + 0.5);
    }

    default:
      return 0;
  }
};

// ---------------------------------------------------------------------------
// Direct Encounter (Article 6)
// ---------------------------------------------------------------------------

// The scores of the games between the members of one tied group. Article 6.1.1 leaves
// forfeits out by default, and 6.1.2 uses the average when two players met more than
// once.
const encounterScores = (group, record) => {
  const keys = new Set(group.map((player) => player.key));
  const scores = new Map(); // `${a}|${b}` -> {total, games}
  group.forEach((player) => {
    player.rounds.forEach((row) => {
      if (!isPlayedGame(row)) return;
      const opponentKey = nameKey(row.opponent);
      if (!keys.has(opponentKey)) return;
      const forward = `${player.key}|${opponentKey}`;
      const back = `${opponentKey}|${player.key}`;
      const entry = scores.get(forward) || { total: 0, games: 0 };
      entry.total += row.points;
      entry.games += 1;
      scores.set(forward, entry);
      const mirror = scores.get(back) || { total: 0, games: 0 };
      mirror.total += 1 - row.points;
      mirror.games += 1;
      scores.set(back, mirror);
    });
  });
  const value = (a, b) => {
    const entry = scores.get(`${a}|${b}`);
    return entry && entry.games ? entry.total / entry.games : null;
  };
  return value;
};

// Article 6.2 and 6.3: split a tied group by what happened when they met. When every
// pair has met, the mini-table decides. In a Swiss where some pairs have not met, a
// player is placed only when they are guaranteed that place whatever the missing games
// do, which is what 6.3 allows.
const directEncounterGroups = (group, record) => {
  // Always returns a list of groups, in the order the encounter puts them.
  if (group.length < 2) return group.map((player) => [player]);
  const value = encounterScores(group, record);
  const met = (a, b) => value(a.key, b.key) != null;
  const complete = group.every((a, i) => group.slice(i + 1).every((b) => met(a, b)));

  if (complete) {
    const totals = group.map((player) => ({
      player,
      total: sum(group.map((other) => (other === player ? 0 : value(player.key, other.key) || 0))),
    }));
    const byScore = new Map();
    totals.forEach(({ player, total }) => {
      const list = byScore.get(total) || [];
      list.push(player);
      byScore.set(total, list);
    });
    const pieces = [...byScore.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, players]) => players);
    // Everyone scored the same in the mini-table: the encounter decides nothing.
    if (pieces.length === 1) return [group];
    return pieces.flatMap((players) => directEncounterGroups(players, record));
  }

  // Article 6.3: a player is placed only when they are alone at the top whatever the
  // games that have not been played would do.
  let remaining = group.slice();
  const placed = [];
  for (;;) {
    if (remaining.length < 2) {
      if (remaining.length === 1) placed.push(remaining[0]);
      break;
    }
    const leaders = remaining.filter((candidate) => {
      const mine = sum(remaining.map((other) => (other === candidate ? 0 : value(candidate.key, other.key) || 0)));
      return remaining.every((other) => {
        if (other === candidate) return true;
        const theirs = sum(remaining.map((third) => (third === other ? 0 : value(other.key, third.key) || 0)));
        const missing = remaining.filter((third) => third !== other && !met(other, third)).length;
        return mine > theirs + missing;
      });
    });
    if (leaders.length !== 1) break;
    placed.push(leaders[0]);
    remaining = remaining.filter((player) => player !== leaders[0]);
  }
  const pieces = placed.map((player) => [player]);
  if (remaining.length) pieces.push(remaining);
  return pieces;
};

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

const DEFAULT_ORDER = ['DE', 'BH-C1', 'SB'];

const computeStandings = (tournament = {}, options = {}) => {
  // `players` on a stored tournament is the count; the list is `playersList`.
  const playerList = Array.isArray(tournament.playersList)
    ? tournament.playersList
    : (Array.isArray(tournament.players) ? tournament.players : []);
  const record = buildRecord({
    players: playerList,
    matches: tournament.matches || [],
    rounds: tournament.rounds,
    unratedTieBreakRating: tournament.unratedTieBreakRating,
    ratings: options.ratings || tournament.ratings || null,
  });

  // Tournament pairing numbers: the highest rated player is TPN 1, ties keep the order
  // they were entered in. Article 1.1 / C.04.2 Article 2.
  const ordered = record.participants
    .map((player, index) => ({ player, index }))
    .sort((a, b) => (Number(b.player.rating) || 0) - (Number(a.player.rating) || 0) || a.index - b.index);
  ordered.forEach(({ player }, position) => { player.tpn = position + 1; });

  const requested = Array.isArray(options.order) && options.order.length
    ? options.order
    : (Array.isArray(tournament.tieBreakOrder) && tournament.tieBreakOrder.length
      ? tournament.tieBreakOrder
      : DEFAULT_ORDER);
  const order = requested
    .map((code) => String(code || '').trim().toUpperCase())
    .filter((code, index, all) => code && all.indexOf(code) === index && isKnownCode(code));

  const warnings = [];
  const anyUnrated = record.participants.some((player) => player.listed && !(Number(player.rating) > 0));
  const substitute = record.unratedTieBreakRating;
  const usableOrder = order.filter((code) => {
    const { base } = parseCode(code);
    // C.07 Article 10: a rating tie-break stays out of the list while unrated players are
    // in the tournament, unless the regulations published before the start say how an
    // unrated player counts. Without that rule the column is refused, not computed from
    // zeros.
    if (TIEBREAKS[base].needsRatings && anyUnrated && !(substitute > 0)) {
      warnings.push(`${code} needs every player rated: this tournament has unrated players and no published rule for them, so the tie-break is left out (Article 10).`);
      return false;
    }
    return true;
  });
  if (anyUnrated && substitute > 0) {
    warnings.push(`Unrated players count as ${substitute} in the rating tie-breaks, as this tournament's published regulations state (Article 10).`);
  }

  const context = {
    valueFor: (code, player) => valueFor(code, player, record, context),
  };

  const cache = new Map();
  const valueOf = (code, player) => {
    const key = `${code}|${player.key}`;
    if (!cache.has(key)) cache.set(key, context.valueFor(code, player));
    return cache.get(key);
  };

  // Article 4.2: walk the list, splitting the players still tied by one tie-break at a
  // time. Direct Encounter is a ranking of its own rather than a number, so it splits
  // the group itself and re-applies inside each piece (Article 6.2).
  const rankGroup = (group, index) => {
    if (group.length < 2 || index >= usableOrder.length) return [group];
    const code = usableOrder[index];
    const { base } = parseCode(code);
    if (base === 'DE') {
      const pieces = directEncounterGroups(group, record);
      // No progress: Direct Encounter cannot separate anyone here, so hand the group to
      // the next tie-break in the list (Article 6.2 ends when nothing more is decided).
      if (pieces.length === 1 && pieces[0].length === group.length) return rankGroup(group, index + 1);
      return pieces.flatMap((piece) => (piece.length === 1 ? [piece] : rankGroup(piece, index)));
    }
    const info = TIEBREAKS[base];
    const sorted = group.slice().sort((a, b) => {
      const difference = valueOf(code, a) - valueOf(code, b);
      return info.higherIsBetter === false ? difference : -difference;
    });
    const pieces = [];
    sorted.forEach((player) => {
      const last = pieces[pieces.length - 1];
      if (last && valueOf(code, last[0]) === valueOf(code, player)) last.push(player);
      else pieces.push([player]);
    });
    return pieces.flatMap((piece) => (piece.length === 1 ? [piece] : rankGroup(piece, index + 1)));
  };

  const rows = record.participants.filter((player) => player.listed);
  // Sort the whole field by score first: every tie-break applies inside a score group.
  const byScore = new Map();
  rows.forEach((player) => {
    const list = byScore.get(player.score) || [];
    list.push(player);
    byScore.set(player.score, list);
  });
  const rankedGroups = [...byScore.entries()]
    .sort((a, b) => b[0] - a[0])
    .flatMap(([, group]) => rankGroup(group, 0));

  const output = [];
  let position = 0;
  rankedGroups.forEach((group) => {
    const place = position + 1;
    group.forEach((player) => {
      position += 1;
      const tiebreaks = {};
      usableOrder.forEach((code) => { tiebreaks[code] = round(valueOf(code, player)); });
      output.push({
        name: player.name,
        tpn: player.tpn,
        rating: Number(player.rating) || 0,
        points: player.score,
        place,
        // A group of more than one at the same place is a genuine tie: the regulations
        // leave it to be broken by lot (Article 4.2), not by an arbitrary order.
        tied: group.length > 1,
        rank: position,
        tiebreaks,
        rounds: player.rounds.map((row) => ({
          round: row.round,
          opponent: row.opponent,
          colour: row.colour,
          points: row.points,
          type: row.type,
          result: row.result,
        })),
      });
    });
  });

  return { rows: output, order: usableOrder, warnings, rounds: record.rounds };
};

const round = (value) => Math.round((Number(value) || 0) * 1000) / 1000;

module.exports = {
  TIEBREAKS,
  DEFAULT_ORDER,
  computeStandings,
  buildRecord,
  normalizeResult,
  isKnownCode,
  parseCode,
  applyModifier,
};
