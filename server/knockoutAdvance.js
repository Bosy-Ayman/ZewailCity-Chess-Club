'use strict';

// Advancing a knockout bracket: who moves up, and into which slot.
//
// This logic lived inline inside the tournament update handler, tangled with
// predictions, reminders and emails. It is the same behaviour here, in one place, so
// the existing tournament route and the online knockout's automatic result advance a
// bracket the same way instead of keeping two copies that can disagree about who plays
// whom. The caller still owns everything around it: deleting predictions, queueing
// notices, saving the document.

// What a stored result string means for the two sides. Covers the single games the
// knockout records (1-0, 0-1), the series scores (2-0, 1.5-0.5) and Armageddon.
const getMatchWinner = (result, white, black) => {
  if (!result || result === 'Pending' || result === '1/2-1/2' || result === '1/2 - 1/2' || result === '0.5-0.5' || result === '0-0' || result === '0 - 0') return null;
  const res = String(result).toLowerCase().trim();
  if (
    res === '1-0' || res === '1 - 0' ||
    res.startsWith('1.5 - 0.5') || res.startsWith('1.5-0.5') ||
    res.startsWith('2 - 0') || res.startsWith('2-0') ||
    res.includes('white wins') || res.includes('white won') ||
    res.includes('armageddon: white')
  ) {
    return white;
  }
  if (
    res === '0-1' || res === '0 - 1' ||
    res.startsWith('0.5 - 1.5') || res.startsWith('0.5-1.5') ||
    res.startsWith('0 - 2') || res.startsWith('0-2') ||
    res.includes('black wins') || res.includes('black won') ||
    res.includes('armageddon: black')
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

const upperRoundMatches = (tournament, round) =>
  (Array.isArray(tournament && tournament.matches) ? tournament.matches : [])
    .filter((m) => (!m.bracket || m.bracket === 'upper') && Number(m.round) === Number(round));

// Where a decided match sends its winner. Returns the target match (possibly mutated)
// and whether its pairing actually changed, which is what tells the caller to drop the
// predictions made for the old pairing.
//
// `isBye` keeps the existing quirk: a bye match is located by its match code rather
// than by its position in the round, because byes are appended out of order.
const advanceWinnerToNextRound = ({ tournament, match, isBye = false }) => {
  const unchanged = { targetMatch: null, pairingChanged: false };
  if (!tournament || !match) return unchanged;
  if (String(tournament.type || '') === 'Double Elimination') return unchanged;
  if (!match.round) return unchanged;

  const currentRound = Number(match.round);
  const nextRound = currentRound + 1;
  const roundMatches = upperRoundMatches(tournament, currentRound);
  const matchNumber = Number(String(match.matchCode || '').match(/-M(\d+)$/)?.[1]);
  const arrayMatchIndex = roundMatches.findIndex((m) => String(m._id) === String(match._id));
  const mIdx = isBye && Number.isInteger(matchNumber) && matchNumber > 0 ? matchNumber - 1 : arrayMatchIndex;
  if (mIdx === -1) return unchanged;

  const nextRoundMatches = upperRoundMatches(tournament, nextRound);
  const targetIdx = Math.floor(mIdx / 2);
  const expectedFeederCode = `R${nextRound}-M${targetIdx + 1}`;
  const targetMatch = isBye
    ? nextRoundMatches.find((m) => m.matchCode === expectedFeederCode) || nextRoundMatches[targetIdx]
    : nextRoundMatches[targetIdx];
  if (!targetMatch) return unchanged;

  const winner = getMatchWinner(match.result, match.white, match.black);
  const previous = { white: targetMatch.white, black: targetMatch.black };
  const isWhiteSlot = mIdx % 2 === 0;
  if (winner && winner !== 'BYE') {
    if (isWhiteSlot) targetMatch.white = winner;
    else targetMatch.black = winner;
  } else if (!match.result || match.result === 'Pending') {
    const placeholder = `Winner of R${currentRound}-M${mIdx + 1}`;
    if (isWhiteSlot) targetMatch.white = placeholder;
    else targetMatch.black = placeholder;
    targetMatch.result = 'Pending';
  }

  return {
    targetMatch,
    pairingChanged: targetMatch.white !== previous.white || targetMatch.black !== previous.black
  };
};

module.exports = { getMatchWinner, getMatchLoser, advanceWinnerToNextRound, upperRoundMatches };
