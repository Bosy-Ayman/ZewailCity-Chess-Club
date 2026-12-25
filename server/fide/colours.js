// Colour allocation for the FIDE (Dutch) System.
//
// Article 1.6-1.8 define the colour difference, the colour preference and the
// topscorers; Article 5.2 of C.04.3 is the ladder that decides who gets White in a pair.
// This module is pure: it reads the round rows the tie-break engine already builds and
// answers the one question the pairing needs, so the rules can be tested on their own.

'use strict';

const WHITE = 'w';
const BLACK = 'b';

// Strength of a preference, in the order Article 5.2 compares them.
const NONE = 0;
const MILD = 1;
const STRONG = 2;
const ABSOLUTE = 3;

const other = (colour) => (colour === WHITE ? BLACK : WHITE);

// The colours a player has had, and what that means for the next round.
// Article 1.7.1: an absolute preference when the difference is beyond +1/-1, or when the
// same colour was played in the two latest rounds. 1.7.2: a strong preference at +1/-1.
// 1.7.3: a mild preference at zero, to alternate. 1.7.4: no preference before any game.
const colourHistory = (player) => {
  const games = (player?.rounds || [])
    .filter((row) => row && (row.type === 'game' || row.type === 'pending'))
    .slice()
    .sort((a, b) => a.round - b.round);
  const colours = games.map((row) => row.colour).filter((colour) => colour === WHITE || colour === BLACK);
  const whites = colours.filter((colour) => colour === WHITE).length;
  const blacks = colours.filter((colour) => colour === BLACK).length;
  const difference = whites - blacks;
  const lastTwo = colours.slice(-2);

  if (!colours.length) {
    return { colours, whites, blacks, difference, preference: null, strength: NONE, lastColour: null };
  }
  if (lastTwo.length === 2 && lastTwo[0] === lastTwo[1]) {
    return { colours, whites, blacks, difference, preference: other(lastTwo[1]), strength: ABSOLUTE, lastColour: lastTwo[1] };
  }
  if (difference > 1) return { colours, whites, blacks, difference, preference: BLACK, strength: ABSOLUTE, lastColour: colours[colours.length - 1] };
  if (difference < -1) return { colours, whites, blacks, difference, preference: WHITE, strength: ABSOLUTE, lastColour: colours[colours.length - 1] };
  if (difference === 1) return { colours, whites, blacks, difference, preference: BLACK, strength: STRONG, lastColour: colours[colours.length - 1] };
  if (difference === -1) return { colours, whites, blacks, difference, preference: WHITE, strength: STRONG, lastColour: colours[colours.length - 1] };
  return { colours, whites, blacks, difference, preference: other(colours[colours.length - 1]), strength: MILD, lastColour: colours[colours.length - 1] };
};

// Article 5.2.3: the colour the first player should get now, which is the opposite of the
// colour they had in the most recent round where the two had opposite colours. Null when
// they never met with different colours.
const alternationColour = (first, second) => {
  const key = (value) => String(value == null ? '' : value).trim().toLowerCase();
  const secondName = key(second.name);
  const firstName = key(first.name);
  // Only the rounds the two actually played each other say anything about alternation.
  const meetings = (first.rounds || [])
    .filter((row) => row && row.colour && key(row.opponent) === secondName)
    .sort((a, b) => b.round - a.round);
  for (const meeting of meetings) {
    const theirs = (second.rounds || []).find((row) => row && row.round === meeting.round && key(row.opponent) === firstName);
    if (theirs && theirs.colour && theirs.colour !== meeting.colour) return other(meeting.colour);
  }
  return null;
};

// Article 5.2, applied in order, to a pair. `higher` is the higher ranked player (Article
// 1.2: score first, then TPN). `initialColour` is the colour drawn for TPN 1 before the
// first round.
const allocateColours = (first, second, { initialColour = WHITE } = {}) => {
  const a = { player: first, history: colourHistory(first) };
  const b = { player: second, history: colourHistory(second) };

  // 5.2.1 Grant both colour preferences.
  if (a.history.preference && b.history.preference && a.history.preference !== b.history.preference) {
    return a.history.preference === WHITE
      ? { white: a.player, black: b.player, rule: '5.2.1' }
      : { white: b.player, black: a.player, rule: '5.2.1' };
  }

  // 5.2.2 Grant the stronger preference. If both are absolute and both are topscorers,
  // the wider colour difference decides.
  if (a.history.strength !== b.history.strength) {
    const winner = a.history.strength > b.history.strength ? a : b;
    const loser = winner === a ? b : a;
    return winner.history.preference === WHITE
      ? { white: winner.player, black: loser.player, rule: '5.2.2' }
      : { white: loser.player, black: winner.player, rule: '5.2.2' };
  }
  if (a.history.strength === ABSOLUTE && b.history.strength === ABSOLUTE
    && Math.abs(a.history.difference) !== Math.abs(b.history.difference)) {
    const winner = Math.abs(a.history.difference) > Math.abs(b.history.difference) ? a : b;
    const loser = winner === a ? b : a;
    return winner.history.preference === WHITE
      ? { white: winner.player, black: loser.player, rule: '5.2.2' }
      : { white: loser.player, black: winner.player, rule: '5.2.2' };
  }

  // 5.2.3 Alternate the colours to the most recent time one had White and the other Black.
  const alternated = alternationColour(a.player, b.player);
  if (alternated) {
    return alternated === WHITE
      ? { white: a.player, black: b.player, rule: '5.2.3' }
      : { white: b.player, black: a.player, rule: '5.2.3' };
  }

  // 5.2.4 Grant the colour preference of the higher ranked player.
  const higherIsFirst = a.player === higherOf(first, second);
  const higher = higherIsFirst ? a : b;
  const lower = higherIsFirst ? b : a;
  if (higher.history.preference) {
    return higher.history.preference === WHITE
      ? { white: higher.player, black: lower.player, rule: '5.2.4' }
      : { white: lower.player, black: higher.player, rule: '5.2.4' };
  }

  // 5.2.5 Odd TPN gets the initial colour, even TPN the opposite.
  const tpn = Number(higher.player.tpn) || 0;
  const higherGets = tpn % 2 === 1 ? initialColour : other(initialColour);
  return higherGets === WHITE
    ? { white: higher.player, black: lower.player, rule: '5.2.5' }
    : { white: lower.player, black: higher.player, rule: '5.2.5' };
};

// Article 1.2: score first, then TPN ascending.
const higherOf = (first, second) => {
  const firstScore = Number(first.score) || 0;
  const secondScore = Number(second.score) || 0;
  if (firstScore !== secondScore) return firstScore > secondScore ? first : second;
  return (Number(first.tpn) || 0) <= (Number(second.tpn) || 0) ? first : second;
};

// Article 1.8: a topscorer has more than half the maximum possible score when the final
// round is paired.
const isTopscorer = (player, rounds) => (Number(player.score) || 0) > 0.5 * (Number(rounds) || 0);

module.exports = {
  WHITE,
  BLACK,
  NONE,
  MILD,
  STRONG,
  ABSOLUTE,
  colourHistory,
  alternationColour,
  allocateColours,
  higherOf,
  isTopscorer,
};
