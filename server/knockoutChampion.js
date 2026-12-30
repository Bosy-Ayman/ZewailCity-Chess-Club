'use strict';

// Crowning the champion of a knockout bracket.
//
// Two paths can finish a knockout: the organizer typing the last result, and a Chess.com game
// arriving on its own when somebody opens the page. Both have to crown the winner the same way
// - the winner on the tournament, the status Completed, the champion alert, and the Hall of Fame
// cards - or one path quietly leaves a finished bracket with nobody crowned. The decision and the
// two payloads live here once, and both callers use them.
//
// Nothing here writes to a database: it decides, it marks the document in memory, and it hands
// the caller the announcement and the cards to record.

const { getMatchWinner, getMatchLoser } = require('./knockoutAdvance');
const { tournamentCategory } = require('./hallOfFame');

const isDoubleElimination = (tournament) => String((tournament && tournament.type) || '') === 'Double Elimination';

// A slot that holds a person. "BYE", "TBD" and "Winner of R1-M1" are placeholders, not players.
const realName = (name) => {
  const value = String(name || '').trim();
  if (!value) return false;
  if (/^(bye|tbd)$/i.test(value)) return false;
  if (/^(winner|loser) of /i.test(value)) return false;
  return true;
};

const isPending = (match) => !match || !match.result || String(match.result).toLowerCase() === 'pending';

// Who won the bracket, if the bracket is finished. Returns `decided: false` for a bracket with
// a pairing still to be played, and for the one double-elimination case that is not over yet:
// the losers' side winning the grand final only forces the reset.
const decideKnockoutChampion = (tournament) => {
  const undecided = { decided: false };
  const matches = Array.isArray(tournament && tournament.matches) ? tournament.matches : [];
  if (matches.length === 0) return undecided;
  if (matches.some(isPending)) return undecided;

  const doubleElim = isDoubleElimination(tournament);
  const upper = matches.filter((match) => !match.bracket || match.bracket === 'upper');
  const lastRound = upper.reduce((max, match) => Math.max(max, Number(match.round) || 1), 0);
  const finalRound = upper.filter((match) => (Number(match.round) || 1) === lastRound);

  if (!doubleElim) {
    // One final. A two-player draw is still a bracket whose final is round one.
    if (finalRound.length !== 1) return undecided;
    const players = Array.isArray(tournament.playersList) ? tournament.playersList.length : 0;
    if (lastRound <= 1 && players > 2) return undecided;
    const finalMatch = finalRound[0];
    const winner = getMatchWinner(finalMatch.result, finalMatch.white, finalMatch.black);
    if (!realName(winner)) return undecided;
    return {
      decided: true,
      doubleElim: false,
      winner,
      runnerUp: getMatchLoser(finalMatch.result, finalMatch.white, finalMatch.black),
      finalMatch
    };
  }

  // Double elimination: the reset decides it when it was played, otherwise the grand final
  // only ends the tournament if the upper-bracket player (white) won it.
  const reset = matches.find((match) => match.bracket === 'grand_finals_reset');
  const grandFinal = matches.find((match) => match.bracket === 'grand_finals');
  if (reset && !isPending(reset)) {
    const winner = getMatchWinner(reset.result, reset.white, reset.black);
    if (!realName(winner)) return undecided;
    return {
      decided: true,
      doubleElim: true,
      winner,
      runnerUp: getMatchLoser(reset.result, reset.white, reset.black),
      finalMatch: reset
    };
  }
  if (!grandFinal || isPending(grandFinal)) return undecided;
  const grandFinalWinner = getMatchWinner(grandFinal.result, grandFinal.white, grandFinal.black);
  if (grandFinalWinner !== grandFinal.white || !realName(grandFinalWinner)) return undecided;
  return {
    decided: true,
    doubleElim: true,
    winner: grandFinalWinner,
    runnerUp: grandFinal.black,
    finalMatch: grandFinal
  };
};

// Marks the champion on the tournament document, exactly the way the organizer's own path does:
// the winner, and the status Completed. Returns whether this call is the one that crowned it, so
// the alert is sent once rather than every time the document is saved.
const crownKnockoutChampion = (tournament) => {
  const decision = decideKnockoutChampion(tournament);
  if (!decision.decided) return { crowned: false };
  const alreadyCrowned = String(tournament.status || '').toLowerCase() === 'completed'
    && String(tournament.winner || '') === decision.winner;
  tournament.winner = decision.winner;
  tournament.status = 'Completed';
  return { crowned: true, announce: !alreadyCrowned, ...decision };
};

const thirdPlaceName = (tournament) => {
  const podium = Array.isArray(tournament && tournament.podium) ? tournament.podium : [];
  const third = podium.find((entry) => entry && Number(entry.place) === 3) || podium[2];
  return third && realName(third.name) ? String(third.name).trim() : '';
};

// The champion alert both paths send: the same words the organizer's path has always sent.
const championAnnouncement = (tournament, crowning) => {
  const third = thirdPlaceName(tournament);
  const thirdEntry = (tournament.podium || []).find((entry) => entry && String(entry.name || '').trim() === third);
  return {
    tournamentTitle: tournament.title,
    tournamentType: crowning.doubleElim ? 'Double Elimination Knockout' : 'Knockout Championship',
    winnerName: crowning.winner,
    winnerScoreOrPoints: 'Grand Finals Champion',
    runnerUpName: realName(crowning.runnerUp) ? crowning.runnerUp : 'Finalist',
    runnerUpScoreOrPoints: 'Runner-Up Finalist',
    thirdPlaceName: third,
    thirdPlaceScoreOrPoints: thirdEntry && thirdEntry.points ? `${thirdEntry.points} pts` : '3rd Place',
    link: `/tournamentdetails?id=${tournament._id}`
  };
};

// The Hall of Fame cards a finished knockout earns: the champion, and the runner-up and third
// place when the bracket knows them. Stable ids, so a re-crown updates the same card instead of
// adding a second one.
const championHistoryRecords = (tournament, crowning) => {
  const category = tournamentCategory(tournament.type, tournament.title);
  const runnerUp = realName(crowning.runnerUp) ? String(crowning.runnerUp).trim() : '';
  const third = thirdPlaceName(tournament);
  const title = String(tournament.title || '').trim();
  const records = [{
    stableId: `winner-tournament-${tournament._id}`,
    championName: crowning.winner,
    role: `${tournament.type || 'Tournament'} Champion`,
    desc: `🥇 ${title}${runnerUp ? ` • 🥈 ${runnerUp}` : ''}${third ? ` • 🥉 ${third}` : ''}`,
    trophies: '1x 🥇',
    eventLabel: title,
    category
  }];
  if (runnerUp) {
    records.push({
      stableId: `winner-tournament-${tournament._id}-silver`,
      championName: runnerUp,
      role: 'Runner-up',
      desc: `🥈 ${title} Runner-up`,
      trophies: '1x 🥈',
      eventLabel: `${title} Runner-up`,
      place: 2,
      category
    });
  }
  if (third) {
    records.push({
      stableId: `winner-tournament-${tournament._id}-bronze`,
      championName: third,
      role: '3rd Place',
      desc: `🥉 ${title} 3rd Place`,
      trophies: '1x 🥉',
      eventLabel: `${title} 3rd Place`,
      place: 3,
      category
    });
  }
  return records;
};

module.exports = {
  decideKnockoutChampion,
  crownKnockoutChampion,
  championAnnouncement,
  championHistoryRecords,
  isDoubleElimination,
  realName
};
