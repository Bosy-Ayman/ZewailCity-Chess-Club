// What an organiser can record for a knockout match, and how long the final is.
//
// A knockout match is a series of games with the colours swapped each game, so a colour
// decides nothing there: the score counts the games each player won. The stored value is
// the same two numbers it has always been - games won by the player in the match's first
// slot, then games won by the player in its second slot - and every label a person reads
// names the player, never a colour.
//
// The club's standard match is two games, and STANDARD_KNOCKOUT_RESULTS is the list the
// picker has always offered for it. A tournament can now say its final is longer
// (tournament.finalBestOf), and then the only scores that final can end on are the series
// scores: first to floor(N/2)+1, which is what "3-1" is for a best-of-5 final. Offering
// "2-0" for a five-game final is how the wrong score got recorded in the first place, so a
// longer final does not offer the two-game scores at all.

// The final is the last round of the upper bracket.
const lastUpperRound = (tournament) => (Array.isArray(tournament?.matches) ? tournament.matches : [])
  .filter((match) => match && (!match.bracket || match.bracket === "upper"))
  .reduce((max, match) => Math.max(max, Number(match.round) || 0), 0);

const decided = (result) => {
  const value = String(result || "").trim().toLowerCase();
  return Boolean(value) && value !== "pending";
};

// Has this tournament's final already been played? A final that holds a result was played to
// whatever length was recorded, which for every final recorded before this setting existed is
// the club's two-game match.
export const finalHasBeenPlayed = (tournament) => {
  const last = lastUpperRound(tournament);
  if (last < 1) return false;
  const finalMatch = (tournament.matches || [])
    .filter((match) => match && (!match.bracket || match.bracket === "upper") && Number(match.round) === last)
    .pop();
  return Boolean(finalMatch && decided(finalMatch.result));
};

// How long this tournament's final is, whether or not anyone chose.
//
// A knockout final is best of five - first to three - unless someone set a length. The one
// exception is a final that has already been played: a two-game final recorded before this
// setting existed stays a two-game final, so its stored result keeps reading exactly as it did.
export const effectiveFinalBestOf = (tournament) => {
  const stored = Number(tournament?.finalBestOf);
  // A length an organiser actually chose is the answer, whatever state the bracket is in.
  if (tournament?.finalBestOfChosen && Number.isFinite(stored) && stored >= 2) return finalGames(stored);
  return finalHasBeenPlayed(tournament) ? 2 : 5;
};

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

// The scores a match can end on, as values, with the wording that names the player. Kept
// short on purpose: the picker sits in a table cell, and the longest label is the one that
// decides how wide that cell gets.
const standardResults = (first, second) => [
  { value: "1.5-0.5", label: `1.5 - 0.5 · ${first} wins` },
  { value: "2-0", label: `2 - 0 · ${first} wins` },
  { value: "0.5-1.5", label: `0.5 - 1.5 · ${second} wins` },
  { value: "0-2", label: `0 - 2 · ${second} wins` },
  // The stored wording of an Armageddon result is the one already recorded rows hold; the
  // label says whose win it is.
  { value: "1-1 (Armageddon: White Wins)", label: `1 - 1 · ${first} wins (Armageddon)` },
  { value: "1-1 (Armageddon: Black Wins)", label: `1 - 1 · ${second} wins (Armageddon)` },
  { value: "1-0", label: `1 - 0 · ${first} wins` },
  { value: "0-1", label: `0 - 1 · ${second} wins` },
  // No draw: a knockout match that ends level goes to Armageddon, so a half point is not a
  // result this picker can offer. The Swiss picker keeps its own draw.
  { value: "Pending", label: "Pending" },
];

// The scores a first-to-N series can actually end on: the winner on N, the loser on
// anything below it, from either side.
export const seriesResultOptions = (bestOf, first = "The first player", second = "The second player") => {
  const target = finalWinTarget(bestOf);
  const options = [];
  for (let loss = 0; loss < target; loss += 1) {
    options.push({ value: `${target}-${loss}`, label: `${target} - ${loss} · ${first} wins the final` });
  }
  for (let loss = 0; loss < target; loss += 1) {
    options.push({ value: `${loss}-${target}`, label: `${loss} - ${target} · ${second} wins the final` });
  }
  return options;
};

// The picker for one match: the standard scores everywhere, and on the final of a tournament
// whose final was set longer than two games, the series scores it can end on.
export const knockoutResultOptions = ({ finalBestOf = 2, isFinal = false, first, second } = {}) => {
  const firstName = String(first || "").trim() || "The first player";
  const secondName = String(second || "").trim() || "The second player";
  const games = finalGames(finalBestOf);
  if (!isFinal || games <= 2) return standardResults(firstName, secondName);
  return [...seriesResultOptions(games, firstName, secondName), { value: "Pending", label: "Pending" }];
};
