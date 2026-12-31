'use strict';

// Advancing a knockout bracket: who moves up, and into which slot.
//
// This logic lived inline inside the tournament update handler, tangled with
// predictions, reminders and emails. It is the same behaviour here, in one place, so
// the existing tournament route and the online knockout's automatic result advance a
// bracket the same way instead of keeping two copies that can disagree about who plays
// whom. The caller still owns everything around it: deleting predictions, queueing
// notices, saving the document.

// A stored score, whatever its length: the club's two-game match (2-0, 1.5-0.5) and a
// final played as a longer series (3-1, 3-2) are the same shape, so one rule reads both.
const SCORE = /^(\d+(?:[.,]\d+)?)\s*[-\u2013]\s*(\d+(?:[.,]\d+)?)$/;

// What a stored result string means for the two sides. Covers the single games the
// knockout records (1-0, 0-1), the series scores (2-0, 1.5-0.5) and a longer final
// series (3-1), and Armageddon.
//
// The two numbers count games won by the player in the match's first slot and by the player
// in its second slot. The slots are stored as white/black on every tournament, Swiss included,
// but a knockout swaps colours every game, so a colour decides nothing there: the score is a
// game count for each player, and the names below are the slots, not the colours.
const getMatchWinner = (result, white, black) => {
  if (!result) return null;
  const res = String(result).toLowerCase().trim();
  if (!res || res === 'pending') return null;
  // Armageddon settles a level series, so it is read before the numbers: a result that
  // says it is decided however level the games were. "1-1 (Armageddon: White Wins)" is a
  // win for White, not a draw.
  if (res.includes('armageddon')) {
    if (res.includes('white wins') || res.includes('white won')) return white;
    if (res.includes('black wins') || res.includes('black won')) return black;
    return null;
  }
  if (res.includes('white wins') || res.includes('white won')) return white;
  if (res.includes('black wins') || res.includes('black won')) return black;
  const score = res.match(SCORE);
  if (score) {
    const whitePoints = Number(score[1].replace(',', '.'));
    const blackPoints = Number(score[2].replace(',', '.'));
    if (!Number.isFinite(whitePoints) || !Number.isFinite(blackPoints)) return null;
    // A level score decides nothing: 1-1 without Armageddon is a drawn match, and 0-0 is
    // the schema's own default.
    if (whitePoints === blackPoints) return null;
    return whitePoints > blackPoints ? white : black;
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
  const previous = {
    white: targetMatch.white,
    black: targetMatch.black,
    whiteMemberId: targetMatch.whiteMemberId || '',
    blackMemberId: targetMatch.blackMemberId || ''
  };
  const isWhiteSlot = mIdx % 2 === 0;
  // The member behind the winner travels with the name. Without it the next round knows who
  // plays but not which member they are, and the Chess.com lookup - which asks by member id -
  // can never find that pairing's game, so only the first round could ever resolve itself.
  const winnerMemberId = winner ? String((winner === match.white ? match.whiteMemberId : match.blackMemberId) || '') : '';
  if (winner && winner !== 'BYE') {
    if (isWhiteSlot) {
      targetMatch.white = winner;
      targetMatch.whiteMemberId = winnerMemberId;
    } else {
      targetMatch.black = winner;
      targetMatch.blackMemberId = winnerMemberId;
    }
  } else if (!match.result || match.result === 'Pending') {
    const placeholder = `Winner of R${currentRound}-M${mIdx + 1}`;
    if (isWhiteSlot) {
      targetMatch.white = placeholder;
      targetMatch.whiteMemberId = '';
    } else {
      targetMatch.black = placeholder;
      targetMatch.blackMemberId = '';
    }
    targetMatch.result = 'Pending';
  }

  const changed = targetMatch.white !== previous.white
    || targetMatch.black !== previous.black
    || String(targetMatch.whiteMemberId || '') !== previous.whiteMemberId
    || String(targetMatch.blackMemberId || '') !== previous.blackMemberId;

  return { targetMatch, pairingChanged: changed };
};

module.exports = { getMatchWinner, getMatchLoser, advanceWinnerToNextRound, upperRoundMatches };
