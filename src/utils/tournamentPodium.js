// The podium a celebration card shows, for either format.
//
// A Swiss has a points table, so its places are the top of that table. A knockout has no points at
// all: its places come from the bracket, the champion and runner-up from the final and third from
// the beaten semi-finalists, split by the third-place match when the club recorded one. Sorting a
// knockout by "points" leaves every player on zero and hands the places out in registration order,
// which is how a second-round loser once appeared on the celebration card as third.
import { computeKnockoutStandings } from "./knockoutStandings";
import { isWhiteWinner, isBlackWinner } from "./knockoutScore";
import { isKnockoutTournament } from "./tournamentRegistration";

// A podium saved on the tournament document, in whichever shape it was written: entries carrying
// an explicit place, or the plain ordered array.
const storedPodium = (tournament) => {
  const podium = Array.isArray(tournament && tournament.podium) ? tournament.podium : [];
  const byPlace = (place) => podium.find((entry) => entry && Number(entry.place) === place) || null;
  return {
    winner: byPlace(1) || podium[0] || null,
    runnerUp: byPlace(2) || podium[1] || null,
    thirdPlace: byPlace(3) || podium[2] || null
  };
};

/**
 * @param {object} tournament the tournament record as the API returns it
 * @returns {{winner: object|null, runnerUp: object|null, thirdPlace: object|null}} the places the
 *   card can name, each as `{ name, points }`. A place the record cannot settle stays null.
 */
export const podiumFromTournament = (tournament) => {
  const podium = storedPodium(tournament);
  if (!tournament) return podium;

  if (isKnockoutTournament(tournament.type)) {
    const { rows } = computeKnockoutStandings(
      tournament.playersList || [],
      tournament.matches || [],
      (result) => (isWhiteWinner(result) ? "white" : isBlackWinner(result) ? "black" : null),
      tournament.winner,
      // The third-place match lives on the tournament, not in the bracket.
      { result: tournament.thirdPlaceResult || "" }
    );
    const champion = rows.find((row) => row.isChampion) || null;
    const runnerUp = rows.find((row) => row.isRunnerUp) || null;
    const thirds = rows.filter((row) => row.rank === 3);
    if (!podium.winner && champion) podium.winner = { name: champion.name, points: "Champion" };
    if (!podium.runnerUp && runnerUp) podium.runnerUp = { name: runnerUp.name, points: "Finalist" };
    // Two beaten semi-finalists who never played each other for third are both third, and naming
    // one of them would be a guess.
    if (!podium.thirdPlace && thirds.length === 1) {
      podium.thirdPlace = { name: thirds[0].name, points: "3rd Place" };
    }
    return podium;
  }

  const ranked = (Array.isArray(tournament.playersList) ? [...tournament.playersList] : [])
    .sort((a, b) => ((b && b.points) || 0) - ((a && a.points) || 0));
  if (!podium.winner && ranked[0]) podium.winner = ranked[0];
  if (!podium.runnerUp && ranked[1]) podium.runnerUp = ranked[1];
  if (!podium.thirdPlace && ranked[2]) podium.thirdPlace = ranked[2];
  if (!podium.winner && tournament.winner) podium.winner = { name: tournament.winner, points: "Champion" };
  return podium;
};

export default podiumFromTournament;
