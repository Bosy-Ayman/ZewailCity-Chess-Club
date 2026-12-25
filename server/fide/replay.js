// Replay a tournament that was actually played, round by round, and compare the pairings a
// pairing engine produces with the ones that were published.
//
// This is the proof the club asked for: the official FIDE examples prove a rule is read
// correctly, and a replay of a real event shows what it does to the players. The harness
// itself is engine-agnostic — it takes any function that returns one round of pairings — so
// the same report can be produced for the old pairing code and for the new one.

'use strict';

const { buildRecord } = require('./tiebreaks');

const BYE = 'BYE';
const nameKey = (value) => String(value == null ? '' : value).trim().toLowerCase();

const isBye = (name) => {
  const value = String(name == null ? '' : name).trim().toUpperCase();
  return !value || value === BYE || value === 'TBD';
};

// The score each player carried into a round, which is what a pairing is built on.
const scoresBefore = (matches, round) => {
  const scores = new Map();
  const add = (name, points) => {
    if (isBye(name)) return;
    const key = nameKey(name);
    scores.set(key, (scores.get(key) || 0) + points);
  };
  (matches || []).filter((match) => Number(match.round) < round).forEach((match) => {
    const result = String(match.result || '').trim().toLowerCase();
    if (isBye(match.black)) { add(match.white, 1); return; }
    if (result === '1-0' || result === '1-0f' || result === '1 - 0') { add(match.white, 1); return; }
    if (result === '0-1' || result === '0-1f' || result === '0 - 1') { add(match.black, 1); return; }
    if (result === '1/2-1/2' || result === '½ - ½' || result === 'draw') { add(match.white, 0.5); add(match.black, 0.5); }
  });
  return scores;
};

const pairKey = (first, second) => [nameKey(first), nameKey(second)].sort().join('|');

// Compare one round. `published` and `proposed` are arrays of {white, black}.
const compareRound = (published, proposed, scores, roster) => {
  const onRoster = (name) => !roster || roster.has(nameKey(name));
  const allPublishedPairs = published.filter((match) => !isBye(match.black) && !isBye(match.white));
  // A stored round can still name players who are no longer on the roster (removed,
  // merged, or replaced after a bye). The pairing engine only ever sees the roster, so
  // those games are reported apart instead of counting against it.
  const publishedPairs = allPublishedPairs.filter((match) => onRoster(match.white) && onRoster(match.black));
  const outsideRoster = allPublishedPairs
    .filter((match) => !onRoster(match.white) || !onRoster(match.black))
    .map((match) => `${match.white} v ${match.black}`);
  const publishedBye = published.find((match) => isBye(match.black) || isBye(match.white));
  const proposedPairs = proposed.filter((match) => !isBye(match.black) && !isBye(match.white));
  const proposedBye = proposed.find((match) => isBye(match.black) || isBye(match.white));

  const proposedByPlayer = new Map();
  const proposedCount = new Map();
  proposedPairs.forEach((match) => {
    proposedByPlayer.set(nameKey(match.white), match);
    proposedByPlayer.set(nameKey(match.black), match);
    [match.white, match.black].forEach((name) => {
      proposedCount.set(nameKey(name), (proposedCount.get(nameKey(name)) || 0) + 1);
    });
  });
  const proposedPairsByKey = new Map(proposedPairs.map((match) => [pairKey(match.white, match.black), match]));

  const scoreOf = (name) => scores.get(nameKey(name)) || 0;
  const disagreements = [];
  let matched = 0;
  let coloursMatched = 0;

  publishedPairs.forEach((match) => {
    // A stored round can carry two rows for one player (a bye that was replaced, then the
    // real game). The pair itself still counts as produced if the engine made it.
    const exact = proposedPairsByKey.get(pairKey(match.white, match.black));
    if (exact) {
      matched += 1;
      if (nameKey(exact.white) === nameKey(match.white)) {
        coloursMatched += 1;
      } else {
        disagreements.push({
          kind: 'colours reversed',
          published: `${match.white} (White) v ${match.black} (Black)`,
          proposed: `${exact.white} (White) v ${exact.black} (Black)`,
          reason: 'same pair, opposite colours',
        });
      }
      return;
    }
    const mine = proposedCount.get(nameKey(match.white)) === 1 ? proposedByPlayer.get(nameKey(match.white)) : null;
    if (!mine) {
      disagreements.push({
        kind: 'not paired together',
        published: `${match.white} (White) v ${match.black} (Black)`,
        proposed: 'those two were not paired',
        reason: `${match.white} was paired with someone else or left without a game`,
      });
      return;
    }
    const samePair = pairKey(mine.white, mine.black) === pairKey(match.white, match.black);
    if (!samePair) {
      const theirs = nameKey(mine.white) === nameKey(match.white) ? mine.black : mine.white;
      const publishedGap = scoreOf(match.black) - scoreOf(match.white);
      const proposedGap = scoreOf(theirs) - scoreOf(match.white);
      disagreements.push({
        kind: 'different opponent',
        published: `${match.white} v ${match.black}`,
        proposed: `${mine.white} v ${mine.black}`,
        reason: `published opponent was ${Math.abs(publishedGap)} point(s) away, the engine's choice is ${Math.abs(proposedGap)} away`,
      });
      return;
    }
    matched += 1;
    if (nameKey(mine.white) === nameKey(match.white)) {
      coloursMatched += 1;
    } else {
      disagreements.push({
        kind: 'colours reversed',
        published: `${match.white} (White) v ${match.black} (Black)`,
        proposed: `${mine.white} (White) v ${mine.black} (Black)`,
        reason: 'same pair, opposite colours',
      });
    }
  });

  // The bye is a pairing decision of its own: C.05 minimises the score of the player who
  // receives it, and C2 forbids giving it twice.
  const publishedByePlayer = publishedBye ? (isBye(publishedBye.black) ? publishedBye.white : publishedBye.black) : null;
  const proposedByePlayer = proposedBye ? (isBye(proposedBye.black) ? proposedBye.white : proposedBye.black) : null;
  if (nameKey(publishedByePlayer || '') !== nameKey(proposedByePlayer || '')) {
    disagreements.push({
      kind: 'bye',
      published: publishedByePlayer ? `${publishedByePlayer} received the bye` : 'no bye',
      proposed: proposedByePlayer ? `${proposedByePlayer} received the bye` : 'no bye',
      reason: publishedByePlayer && proposedByePlayer
        ? `the published bye went to a player on ${scoreOf(publishedByePlayer)} point(s), the engine chose one on ${scoreOf(proposedByePlayer)}`
        : 'one of the two rounds had a bye and the other did not',
    });
  } else if (publishedByePlayer) {
    matched += 1;
    coloursMatched += 0;
  }

  return {
    pairs: publishedPairs.length + (publishedByePlayer ? 1 : 0),
    matched,
    coloursMatched,
    disagreements,
    outsideRoster,
  };
};

// Replay every round that has a previous round to build on. `engine` receives
// { round, players, matches, record } and returns [{ white, black }].
const replayTournament = (tournament, engine) => {
  const players = Array.isArray(tournament.playersList)
    ? tournament.playersList
    : (Array.isArray(tournament.players) ? tournament.players : []);
  const matches = Array.isArray(tournament.matches) ? tournament.matches : [];
  const lastRound = matches.reduce((max, match) => Math.max(max, Number(match.round) || 1), 0);
  const rounds = [];

  for (let round = 2; round <= lastRound; round += 1) {
    const before = matches.filter((match) => Number(match.round) < round);
    const published = matches.filter((match) => Number(match.round) === round);
    if (!published.length) continue;
    const record = buildRecord({ players, matches: before, rounds: round - 1 });
    // Tournament pairing numbers: the highest rated player is TPN 1 (C.04.2 Article 2).
    record.participants
      .slice()
      .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0))
      .forEach((player, index) => { player.tpn = index + 1; });
    // Article 1.2 order, which every pairing engine needs: score first, then TPN.
    const ordered = record.participants
      .filter((player) => player.listed)
      .slice()
      .sort((a, b) => (b.score - a.score) || ((a.tpn || 0) - (b.tpn || 0)));
    const proposed = engine({ round, players: ordered, matches: before, record, rounds: round });
    const roster = new Set(players.map((player) => nameKey(player && player.name)));
    const comparison = compareRound(published, proposed || [], scoresBefore(matches, round), roster);
    rounds.push({ round, ...comparison, proposed, published });
  }

  const totalPairs = rounds.reduce((sum, entry) => sum + entry.pairs, 0);
  const totalMatched = rounds.reduce((sum, entry) => sum + entry.matched, 0);
  return {
    rounds,
    summary: {
      rounds: rounds.length,
      pairs: totalPairs,
      matched: totalMatched,
      rate: totalPairs ? totalMatched / totalPairs : 0,
      disagreements: rounds.reduce((sum, entry) => sum + entry.disagreements.length, 0),
    },
  };
};

module.exports = { replayTournament, compareRound, scoresBefore };
