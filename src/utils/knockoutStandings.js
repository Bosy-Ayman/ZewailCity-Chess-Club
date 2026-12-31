// Where each player finished in a knockout.
//
// A knockout is not a Swiss: there are no points to add up, only how far someone got. The rule
// here is the one a real bracket implies:
//
//   the champion first and the runner-up second, but only once the final itself has been played;
//   everyone else by the round they reached, the later round higher. Players who reached the same
//   round share a rank, and inside one round the player still in it is ahead of the one who is out.
//
// Two things this has to survive, because both happen in the club's own brackets:
//   - a round exists before anyone has played it ("Winner of R3-M1 vs Winner of R3-M2"), which
//     must never be mistaken for the final;
//   - a bracket whose final row has not been created yet. The number of rounds comes from the size
//     of the bracket, not from the highest round number present, so a semi-final is never read as
//     the final and its winner is never crowned.

const PLACEHOLDER = /^(?:winner|loser)\s+of\b|^bye\b|^tbd$|^—\s*bye\s*—$/i;

export const isPlaceholderPlayer = (name) => {
  const value = String(name || "").trim();
  if (!value) return true;
  return PLACEHOLDER.test(value);
};

// How many rounds the bracket has, taken from its size. 32 players is five rounds - 32 to 16,
// 16 to 8, 8 to 4, 4 to 2, 2 to 1 - so the semi-final is round four and the final is round five,
// whatever rows the bracket happens to hold today.
export const bracketRoundCount = (playerCount, matches) => {
  const firstRound = (Array.isArray(matches) ? matches : [])
    .filter((match) => match && (Number(match.round) || 1) === 1).length;
  const size = Math.max(2, Number(playerCount) || 0, firstRound * 2);
  return Math.max(1, Math.ceil(Math.log2(size)));
};

/**
 * @param {Array<{name: string}>} players every registered player, in any order
 * @param {Array<{white: string, black: string, round: number, result: string}>} matches
 * @param {(result: string) => ("white"|"black"|null)} decideResult who won, or null for a draw
 * @param {string} [recordedWinner] the tournament's stored winner, used only when the bracket never
 *   reached a final
 * @param {string|{result?: string}} [thirdPlace] the recorded third-place match, which decides third
 *   and fourth between the two beaten semi-finalists
 * @returns {{rows: Array<{name: string, rank: number, isChampion: boolean, isRunnerUp: boolean, isFinalist: boolean, alive: boolean, reachedRound: number|null, eliminatedRound: number|null, rankLabel: string, rankString: string}>, championName: string|null, runnerUpName: string|null, totalRounds: number, finalRound: number}}
 */
export const computeKnockoutStandings = (players, matches, decideResult, recordedWinner = null, thirdPlace = null) => {
  const list = (Array.isArray(players) ? players : [])
    .map((player) => String((player && player.name) || "").trim())
    .filter((name) => name && !isPlaceholderPlayer(name));
  const unique = Array.from(new Set(list));

  const allMatches = (Array.isArray(matches) ? matches : []).filter(Boolean);
  const played = allMatches.filter((match) => (
    match && !isPlaceholderPlayer(match.white) && !isPlaceholderPlayer(match.black)
  ));
  const decidedSide = (match) => {
    const side = decideResult ? decideResult(match && match.result) : null;
    return side === "white" || side === "black" ? side : null;
  };

  // Who beat whom, and in which round.
  const eliminationRound = new Map();
  const wins = new Map();
  const appears = new Set();
  played.forEach((match) => {
    const white = String(match.white || "").trim();
    const black = String(match.black || "").trim();
    if (!white || !black) return;
    appears.add(white);
    appears.add(black);
    const side = decidedSide(match);
    if (!side) return;
    const round = Number(match.round) || 1;
    const winner = side === "white" ? white : black;
    const loser = side === "white" ? black : white;
    wins.set(winner, Math.max(wins.get(winner) || 0, round));
    // A player can lose more than once in a bracket that has a lower half; the later loss is the
    // one that ended their run.
    eliminationRound.set(loser, Math.max(eliminationRound.get(loser) || 0, round));
  });

  const totalRounds = bracketRoundCount(unique.length, allMatches);
  const finalRound = totalRounds;
  const finalRows = allMatches.filter((match) => (Number(match.round) || 1) === finalRound);

  // The final is the last round the bracket size implies, and it decides the top two only once it
  // has actually been played. Until then nobody is champion and nobody is runner-up: the player who
  // won a semi-final is a finalist, and the player who lost one went out in the semi-final.
  let championName = null;
  let runnerUpName = null;
  const decidedFinal = played.find((match) => (Number(match.round) || 1) === finalRound && decidedSide(match));
  if (decidedFinal) {
    const side = decidedSide(decidedFinal);
    championName = String(side === "white" ? decidedFinal.white : decidedFinal.black).trim();
    runnerUpName = String(side === "white" ? decidedFinal.black : decidedFinal.white).trim();
  } else if (finalRows.length === 0 && recordedWinner && !isPlaceholderPlayer(recordedWinner)) {
    // A bracket that never reached a final, with the committee's own winner recorded.
    championName = String(recordedWinner).trim();
  }

  // Third place. It is not a bracket row: the club records that match on the tournament, and it is
  // played between the two beaten semi-finalists. With a recorded result the winner is third and
  // the loser fourth; with no result they genuinely tied, so both stay third.
  const semiRound = finalRound - 1;
  const thirdPlaceResult = String(
    thirdPlace && typeof thirdPlace === "object" ? thirdPlace.result : thirdPlace || ""
  ).trim();
  let thirdPlaceWinner = null;
  let thirdPlaceLoser = null;
  if (thirdPlaceResult && thirdPlaceResult.toLowerCase() !== "pending" && semiRound >= 1) {
    const semis = played.filter((match) => (Number(match.round) || 1) === semiRound);
    if (semis.length === 2) {
      // White is the first semi-final's loser and black the second's, the way the bracket builds
      // its third-place card, so the recorded score lands on the same two players it did there.
      const sides = semis.map((match) => {
        const side = decidedSide(match);
        if (!side) return null;
        const loser = String(side === "white" ? match.black : match.white).trim();
        return loser && !isPlaceholderPlayer(loser) ? loser : null;
      });
      const side = sides[0] && sides[1] && sides[0] !== sides[1] && decideResult
        ? decideResult(thirdPlaceResult)
        : null;
      if (side === "white" || side === "black") {
        thirdPlaceWinner = side === "white" ? sides[0] : sides[1];
        thirdPlaceLoser = side === "white" ? sides[1] : sides[0];
      }
    }
  }

  const alive = new Set(unique.filter((name) => (
    name !== championName && name !== runnerUpName && !eliminationRound.has(name)
  )));
  const nextRoundFor = (name) => (wins.get(name) || 0) + 1;
  // How deep each player got: the round they are due to play if they are still in, the round they
  // went out in if they are not, and the champion one round past the final.
  const reached = (name) => {
    if (name === championName) return totalRounds + 1;
    if (name === runnerUpName) return totalRounds;
    if (eliminationRound.has(name)) return eliminationRound.get(name);
    return nextRoundFor(name);
  };

  const kinds = ["champion", "runnerUp", "alive", "out", "unplaced"];
  const kindOf = (name) => {
    if (name === championName) return "champion";
    if (name === runnerUpName) return "runnerUp";
    if (alive.has(name)) return "alive";
    if (!appears.has(name)) return "unplaced";
    return "out";
  };

  // Groups in finishing order: deeper round first, and inside one round the players still in it
  // ahead of the players who went out in it.
  const groups = [];
  const depths = Array.from(new Set(unique.map((name) => (kindOf(name) === "unplaced" ? -1 : reached(name)))))
    .sort((a, b) => b - a);
  depths.forEach((depth) => {
    kinds.forEach((kind) => {
      const members = unique.filter((name) => (
        kindOf(name) === kind && (kind === "unplaced" ? -1 : reached(name)) === depth
      ));
      if (members.length) groups.push({ kind, round: depth, members });
    });
  });

  // How many places a group fills. The final's two sides fill first and second even when only one
  // finalist is known yet, so the semi-final losers start at third rather than second.
  const placesFor = (group) => {
    if (group.kind === "champion" || group.kind === "runnerUp") return 1;
    if (group.kind === "alive" && group.round === finalRound) {
      return Math.max(group.members.length, Math.max(1, finalRows.length) * 2);
    }
    return group.members.length;
  };

  const rows = [];
  let rank = 1;
  groups.forEach((group) => {
    // A played third-place match orders the two beaten semi-finalists instead of tying them. The
    // group still fills two places, so every rank below it is unchanged.
    const splitsThirdPlace = Boolean(
      thirdPlaceWinner &&
      group.kind === "out" &&
      group.round === semiRound &&
      group.members.includes(thirdPlaceWinner) &&
      group.members.includes(thirdPlaceLoser)
    );
    const members = splitsThirdPlace
      ? [
        thirdPlaceWinner,
        thirdPlaceLoser,
        ...group.members.filter((name) => name !== thirdPlaceWinner && name !== thirdPlaceLoser)
      ]
      : group.members;
    members.forEach((name, index) => {
      const place = splitsThirdPlace ? rank + index : rank;
      const isChampion = group.kind === "champion";
      const isRunnerUp = group.kind === "runnerUp";
      const isFinalist = group.kind === "alive" && group.round === finalRound;
      rows.push({
        name,
        rank: place,
        isChampion,
        isRunnerUp,
        isFinalist,
        alive: group.kind === "alive",
        reachedRound: group.kind === "unplaced" ? null : group.round,
        eliminatedRound: group.kind === "out" ? group.round : null,
        // The trophy renders everywhere the club looks at this; the medal emoji does not.
        rankLabel: isChampion
          ? "🏆 Champion"
          : isRunnerUp
            ? "Finalist"
            : isFinalist
              ? "Finalist · In the final"
              : `#${place}`,
        rankString: isChampion
          ? "Grand Champion • First Place"
          : isRunnerUp
            ? "Runner-Up Finalist • Second Place"
            : isFinalist
              ? "Finalist • In the Final"
              : `#${place} Rank Competitor`
      });
    });
    rank += placesFor(group);
  });

  return { rows, championName, runnerUpName, totalRounds, finalRound };
};

export default computeKnockoutStandings;
