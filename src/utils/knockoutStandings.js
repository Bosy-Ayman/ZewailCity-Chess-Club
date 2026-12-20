// Where each player finished in a knockout.
//
// A knockout is not a Swiss: there are no points to add up, only how far someone got. The rule
// here is the one a real bracket implies:
//
//   champion first, runner-up second, then everyone else by the round they went out in, the
//   later round higher. Players who went out in the same round share a rank, and players still
//   alive share one too, above everyone who is already out.
//
// Two things this has to survive, because both happen in the club's own brackets:
//   - a round exists before anyone has played it ("Winner of R3-M1 vs Winner of R3-M2"), which
//     must never be mistaken for the final or allowed to suppress the crown;
//   - a bracket where the deepest played round is not the highest round number.

const PLACEHOLDER = /^(?:winner|loser)\s+of\b|^bye\b|^tbd$|^—\s*bye\s*—$/i;

export const isPlaceholderPlayer = (name) => {
  const value = String(name || "").trim();
  if (!value) return true;
  return PLACEHOLDER.test(value);
};

// The deepest round anybody has actually played, ignoring placeholder matches.
const deepestPlayedRound = (matches) => matches.reduce((deepest, match) => {
  const round = Number(match && match.round) || 1;
  if (isPlaceholderPlayer(match && match.white) || isPlaceholderPlayer(match && match.black)) return deepest;
  return Math.max(deepest, round);
}, 0);

/**
 * @param {Array<{name: string}>} players every registered player, in any order
 * @param {Array<{white: string, black: string, round: number, result: string}>} matches
 * @param {(result: string) => ("white"|"black"|null)} decideResult who won, or null for a draw
 * @param {string} [recordedWinner] the tournament's stored winner, used only when no final was played
 * @returns {{rows: Array<{name: string, rank: number, isChampion: boolean, isRunnerUp: boolean, alive: boolean, eliminatedRound: number|null, rankLabel: string, rankString: string}>, championName: string|null, runnerUpName: string|null}}
 */
export const computeKnockoutStandings = (players, matches, decideResult, recordedWinner = null) => {
  const list = (Array.isArray(players) ? players : [])
    .map((player) => String((player && player.name) || "").trim())
    .filter((name) => name && !isPlaceholderPlayer(name));
  const unique = Array.from(new Set(list));
  const played = (Array.isArray(matches) ? matches : []).filter((match) => (
    match && !isPlaceholderPlayer(match.white) && !isPlaceholderPlayer(match.black)
  ));

  // Who beat whom, and in which round.
  const eliminationRound = new Map();
  const wins = new Map();
  played.forEach((match) => {
    const winnerSide = decideResult ? decideResult(match.result) : null;
    if (winnerSide !== "white" && winnerSide !== "black") return;
    const round = Number(match.round) || 1;
    const winner = String(winnerSide === "white" ? match.white : match.black).trim();
    const loser = String(winnerSide === "white" ? match.black : match.white).trim();
    if (!winner || !loser) return;
    wins.set(winner, Math.max(wins.get(winner) || 0, round));
    // A player can lose more than once in a bracket that has a lower half; the later loss is the
    // one that ended their run.
    eliminationRound.set(loser, Math.max(eliminationRound.get(loser) || 0, round));
  });

  // The final: the deepest round that was actually played, and within it the decided match whose
  // winner went no further. A placeholder round above it changes nothing.
  const deepest = deepestPlayedRound(played);
  let championName = null;
  let runnerUpName = null;
  if (deepest > 0) {
    const decided = played
      .filter((match) => (Number(match.round) || 1) === deepest)
      .map((match) => ({ match, winnerSide: decideResult ? decideResult(match.result) : null }))
      .filter((entry) => entry.winnerSide === "white" || entry.winnerSide === "black");
    const final = decided
      .map((entry) => ({
        ...entry,
        winner: String(entry.winnerSide === "white" ? entry.match.white : entry.match.black).trim(),
        loser: String(entry.winnerSide === "white" ? entry.match.black : entry.match.white).trim()
      }))
      // The winner of the final has no later win to collect.
      .sort((a, b) => (wins.get(b.winner) || 0) - (wins.get(a.winner) || 0))[0];
    if (final) {
      championName = final.winner;
      runnerUpName = final.loser;
    }
  }
  if (!championName && recordedWinner && !isPlaceholderPlayer(recordedWinner)) {
    championName = String(recordedWinner).trim();
  }

  const alive = unique.filter((name) => (
    name !== championName && name !== runnerUpName && !eliminationRound.has(name)
  ));

  // Groups in finishing order. Everyone in a group shares the group's rank number, and the next
  // group's number skips past them, the way a real tournament ties people.
  const groups = [];
  if (championName) groups.push({ kind: "champion", members: [championName] });
  if (runnerUpName && runnerUpName !== championName) groups.push({ kind: "runnerUp", members: [runnerUpName] });
  if (alive.length) groups.push({ kind: "alive", members: alive });
  // The final's loser is in this list too, and they are already placed second.
  const alreadyPlaced = new Set([championName, runnerUpName].filter(Boolean));
  const knockedOut = unique.filter((name) => !alreadyPlaced.has(name));
  const outRounds = Array.from(new Set(knockedOut
    .map((name) => eliminationRound.get(name))
    .filter((round) => typeof round === "number" && round > 0)))
    .sort((a, b) => b - a);
  outRounds.forEach((round) => {
    const members = knockedOut.filter((name) => eliminationRound.get(name) === round);
    if (members.length) groups.push({ kind: "out", round, members });
  });
  // Anyone the matches never mention, so the table never silently drops a registered player.
  const placed = new Set(groups.flatMap((group) => group.members));
  const unplaced = unique.filter((name) => !placed.has(name));
  if (unplaced.length) groups.push({ kind: "unplaced", members: unplaced });

  const rows = [];
  let rank = 1;
  groups.forEach((group) => {
    group.members.forEach((name) => {
      const isChampion = group.kind === "champion";
      const isRunnerUp = group.kind === "runnerUp";
      rows.push({
        name,
        rank,
        isChampion,
        isRunnerUp,
        alive: group.kind === "alive",
        eliminatedRound: group.kind === "out" ? group.round : null,
        // The trophy renders everywhere the club looks at this; the medal emoji does not.
        rankLabel: isChampion ? "🏆 Champion" : isRunnerUp ? "Finalist" : `#${rank}`,
        rankString: isChampion
          ? "Grand Champion • First Place"
          : isRunnerUp
            ? "Runner-Up Finalist • Second Place"
            : `#${rank} Rank Competitor`
      });
    });
    rank += group.members.length;
  });

  return { rows, championName, runnerUpName };
};

export default computeKnockoutStandings;
