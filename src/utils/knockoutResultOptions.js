// What an organiser can record for a knockout match, and how long the final is.
//
// The club's standard match is two games, and STANDARD_KNOCKOUT_RESULTS is the list the
// picker has always offered for it. A tournament can now say its final is longer
// (tournament.finalBestOf), and then the only scores that final can end on are the series
// scores: first to floor(N/2)+1, which is what "3-1" is for a best-of-5 final. Offering
// "2-0" for a five-game final is how the wrong score got recorded in the first place, so a
// longer final does not offer the two-game scores at all.

// The games in the final, kept to what the schema accepts.
export const finalGames = (bestOf) => {
  const games = Math.round(Number(bestOf));
  if (!Number.isFinite(games)) return 2;
  return Math.max(2, Math.min(9, games));
};

// A final is won by the first player to this many games. Two games is first to two, which is
// the standard match; five games is first to three.
export const finalWinTarget = (bestOf) => Math.floor(finalGames(bestOf) / 2) + 1;

// The score line the podium reads: "3-1" for a five-game final won three games to one.
export const finalLengthLabel = (bestOf) => {
  const games = finalGames(bestOf);
  return `best of ${games} · first to ${finalWinTarget(games)}`;
};

export const STANDARD_KNOCKOUT_RESULTS = [
  { value: "1.5-0.5", label: "1.5 - 0.5 (White Wins Match)" },
  { value: "2-0", label: "2 - 0 (White Wins Match)" },
  { value: "0.5-1.5", label: "0.5 - 1.5 (Black Wins Match)" },
  { value: "0-2", label: "0 - 2 (Black Wins Match)" },
  { value: "1-1 (Armageddon: White Wins)", label: "1 - 1 (Armageddon: White Wins)" },
  { value: "1-1 (Armageddon: Black Wins)", label: "1 - 1 (Armageddon: Black Wins - Draw Odds)" },
  { value: "1-0", label: "1 - 0 (White Wins Game)" },
  { value: "0-1", label: "0 - 1 (Black Wins Game)" },
  { value: "1/2-1/2", label: "½ - ½ (Draw)" },
  { value: "Pending", label: "Pending" },
];

// The scores a first-to-N series can actually end on: the winner on N, the loser on
// anything below it, from either side.
export const seriesResultOptions = (bestOf) => {
  const target = finalWinTarget(bestOf);
  const options = [];
  for (let loss = 0; loss < target; loss += 1) {
    options.push({ value: `${target}-${loss}`, label: `${target} - ${loss} (White Wins the Final)` });
  }
  for (let loss = 0; loss < target; loss += 1) {
    options.push({ value: `${loss}-${target}`, label: `${loss} - ${target} (Black Wins the Final)` });
  }
  return options;
};

// The picker for one match: the standard list everywhere, the series scores on the final of
// a tournament that set its final longer than two games.
export const knockoutResultOptions = ({ finalBestOf = 2, isFinal = false } = {}) => {
  const games = finalGames(finalBestOf);
  if (!isFinal || games <= 2) return STANDARD_KNOCKOUT_RESULTS;
  return [...seriesResultOptions(games), { value: "Pending", label: "Pending" }];
};
