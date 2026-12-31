'use strict';

// The podium a finished knockout earned, read from the bracket.
//
// A knockout keeps no points table and, until now, no podium either: the crowning path read
// third place off `tournament.podium`, which a knockout never fills, so a bracket with a real
// third-place game produced a champion and a runner-up and nothing else. This reads the same
// rule the site's celebration card uses - champion and runner-up from the final, third from the
// beaten semi-finalists, split by the recorded third-place result - and turns it into the exact
// Hall of Fame cards the crowning path writes, so an admin can see what is missing and add it.
//
// Nothing here touches a database: it decides, and the caller writes.

const { getMatchWinner, getMatchLoser } = require('./knockoutAdvance');
const { decideKnockoutChampion } = require('./knockoutChampion');
const { tournamentCategory } = require('./hallOfFame');

const clean = (name) => String(name || '').trim();

// "BYE", "TBD" and "Winner of R1-M1" are slots, not people.
const isPlaceholder = (name) => {
  const value = clean(name);
  if (!value) return true;
  if (/^(bye|tbd)$/i.test(value)) return true;
  return /^(winner|loser) of /i.test(value);
};

const upperBracket = (tournament) => (
  (Array.isArray(tournament && tournament.matches) ? tournament.matches : [])
    .filter((match) => match && (!match.bracket || match.bracket === 'upper'))
);

// The two beaten semi-finalists, in the order the bracket builds its third-place card: the first
// semi-final's loser is white and the second's is black.
const semiFinalLosers = (tournament) => {
  const upper = upperBracket(tournament);
  const rounds = [...new Set(upper.map((match) => Number(match.round) || 1))].sort((a, b) => a - b);
  if (rounds.length < 2) return [];
  const semiRound = rounds[rounds.length - 2];
  const semis = upper.filter((match) => (Number(match.round) || 1) === semiRound);
  if (semis.length !== 2) return [];
  return semis.map((match) => getMatchLoser(match.result, clean(match.white), clean(match.black)));
};

/**
 * @param {object} tournament the tournament document
 * @returns {{winner: string|null, runnerUp: string|null, third: string|null}} names, or null for
 *   a place the bracket cannot settle.
 */
const knockoutPodium = (tournament) => {
  const decision = decideKnockoutChampion(tournament);
  const winner = decision.decided ? clean(decision.winner) : (isPlaceholder(tournament && tournament.winner) ? null : clean(tournament.winner));
  const runnerUp = decision.decided && !isPlaceholder(decision.runnerUp) ? clean(decision.runnerUp) : null;

  let third = null;
  const losers = semiFinalLosers(tournament);
  const thirdPlaceResult = clean(tournament && tournament.thirdPlaceResult);
  // A bracket whose final has not been played has no podium yet, even if the third-place game
  // was played early: cards are written together, not one place at a time.
  if (decision.decided && losers.length === 2 && losers.every((name) => !isPlaceholder(name)) && thirdPlaceResult && thirdPlaceResult.toLowerCase() !== 'pending') {
    // Both beaten semi-finalists are third until the game between them is recorded; only then
    // does one of them own it.
    const thirdWinner = getMatchWinner(thirdPlaceResult, losers[0], losers[1]);
    if (!isPlaceholder(thirdWinner)) third = clean(thirdWinner);
  }

  return {
    winner: winner && !isPlaceholder(winner) ? winner : null,
    runnerUp,
    third
  };
};

// The cards the crowning path would have written for this podium, in the same shape and with the
// same stableIds, so a card added here is indistinguishable from one crowning wrote.
const podiumCards = (tournament, podium) => {
  const title = clean(tournament && tournament.title) || 'Tournament';
  const category = tournamentCategory(tournament && tournament.type, title);
  const eventKey = `winner-tournament-${tournament && tournament._id}`;
  const cards = [];
  if (podium.winner) {
    cards.push({
      place: 1,
      stableId: eventKey,
      name: podium.winner,
      role: `${clean(tournament && tournament.type) || 'Tournament'} Champion`,
      desc: `🥇 ${title}${podium.runnerUp ? ` • 🥈 ${podium.runnerUp}` : ''}${podium.third ? ` • 🥉 ${podium.third}` : ''}`,
      trophies: '1x 🥇',
      eventLabel: title,
      category
    });
  }
  if (podium.runnerUp) {
    cards.push({
      place: 2,
      stableId: `${eventKey}-silver`,
      name: podium.runnerUp,
      role: 'Runner-up',
      desc: `🥈 ${title} Runner-up`,
      trophies: '1x 🥈',
      eventLabel: `${title} Runner-up`,
      category
    });
  }
  if (podium.third) {
    cards.push({
      place: 3,
      stableId: `${eventKey}-bronze`,
      name: podium.third,
      role: '3rd Place',
      desc: `🥉 ${title} 3rd Place`,
      trophies: '1x 🥉',
      eventLabel: `${title} 3rd Place`,
      category
    });
  }
  return cards;
};

module.exports = { knockoutPodium, podiumCards, semiFinalLosers, isPlaceholder };
