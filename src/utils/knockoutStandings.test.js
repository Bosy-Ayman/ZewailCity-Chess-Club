import { computeKnockoutStandings, isPlaceholderPlayer } from "./knockoutStandings";

// The real Crown Elimination II bracket, as the tournament page receives it: 32 players, five
// rounds, and a round 5 that exists before anybody has played it.
const PLAYERS = [
  "Nour-Eldin Mohamed Abdelrazek", "Mahmoud Mohmed Mostafa", "Mohamed Ghrabawy", "Abdelrahman Mohamed",
  "Farah Ahmed", "Omar Ezz", "Youssef Nassar", "Youssef Mohamed", "Ahmed Khaled", "abdelwhab hamdi",
  "Mahmoud Mohamed", "Fatma Ahmed", "Khaled Elsayed", "Mostafa Mahmoud", "Amr Khaled", "Kamel Ahmed Mohamed",
  "Ziad abd al nasser", "Mahmoud wael mohmed doghmish", "Ahmed Gamal", "Hassan khairy", "Mohamed Emam",
  "Momen Mohamed Darwish", "Raphael Robeir", "Makarios Mofid", "Mohamed Dawood", "Mohamed Sherkawy",
  "Mostafa ahmed Dosoky", "Moataz Maged", "Amr Mohamed Elhamsa", "Ahmed Ayman", "Dr Ahmed El Deeb", "John"
].map((name) => ({ name }));

const MATCHES = [
  { round: 1, white: "Ahmed Gamal", black: "Dr Ahmed El Deeb", result: "2-0" },
  { round: 1, white: "Kamel Ahmed Mohamed", black: "Ziad abd al nasser", result: "2-0" },
  { round: 1, white: "Youssef Mohamed", black: "Mohamed Dawood", result: "2-0" },
  { round: 1, white: "Ahmed Khaled", black: "Amr Khaled", result: "0-2" },
  { round: 1, white: "Mahmoud Mohmed Mostafa", black: "Amr Mohamed Elhamsa", result: "0-2" },
  { round: 1, white: "Khaled Elsayed", black: "John", result: "0-2" },
  { round: 1, white: "Mahmoud Mohamed", black: "Mohamed Ghrabawy", result: "0-2" },
  { round: 1, white: "Fatma Ahmed", black: "Mohamed Emam", result: "0-2" },
  { round: 1, white: "Abdelrahman Mohamed", black: "Moataz Maged", result: "2-0" },
  { round: 1, white: "Youssef Nassar", black: "Makarios Mofid", result: "0.5-1.5" },
  { round: 1, white: "Nour-Eldin Mohamed Abdelrazek", black: "Mahmoud wael mohmed doghmish", result: "2-0" },
  { round: 1, white: "abdelwhab hamdi", black: "Mostafa Mahmoud", result: "2-0" },
  { round: 1, white: "Farah Ahmed", black: "Ahmed Ayman", result: "2-0" },
  { round: 1, white: "Raphael Robeir", black: "Hassan khairy", result: "2-0" },
  { round: 1, white: "Omar Ezz", black: "Mostafa ahmed Dosoky", result: "2-0" },
  { round: 1, white: "Mohamed Sherkawy", black: "Momen Mohamed Darwish", result: "2-0" },
  { round: 2, white: "Ahmed Gamal", black: "Kamel Ahmed Mohamed", result: "2-0" },
  { round: 2, white: "Youssef Mohamed", black: "Amr Khaled", result: "2-0" },
  { round: 2, white: "Amr Mohamed Elhamsa", black: "John", result: "2-0" },
  { round: 2, white: "Mohamed Ghrabawy", black: "Mohamed Emam", result: "0-2" },
  { round: 2, white: "Abdelrahman Mohamed", black: "Makarios Mofid", result: "2-0" },
  { round: 2, white: "Nour-Eldin Mohamed Abdelrazek", black: "abdelwhab hamdi", result: "1-1 (Armageddon: White Wins)" },
  { round: 2, white: "Farah Ahmed", black: "Raphael Robeir", result: "1-1 (Armageddon: White Wins)" },
  { round: 2, white: "Omar Ezz", black: "Mohamed Sherkawy", result: "0-2" },
  { round: 3, white: "Ahmed Gamal", black: "Youssef Mohamed", result: "Pending" },
  { round: 3, white: "Amr Mohamed Elhamsa", black: "Mohamed Emam", result: "Pending" },
  { round: 3, white: "Abdelrahman Mohamed", black: "Nour-Eldin Mohamed Abdelrazek", result: "1-1 (Armageddon: White Wins)" },
  { round: 3, white: "Farah Ahmed", black: "Mohamed Sherkawy", result: "1-1 (Armageddon: White Wins)" },
  { round: 4, white: "Winner of R3-M1", black: "Winner of R3-M2", result: "Pending" },
  { round: 4, white: "Abdelrahman Mohamed", black: "Farah Ahmed", result: "1-1 (Armageddon: Black Wins)" },
  { round: 5, white: "Winner of R4-M1", black: "Farah Ahmed", result: "Pending" },
];

// The page's own result rules, kept in one place here so the test reads like the page does.
const decide = (result) => {
  const r = String(result || "").toLowerCase().trim();
  if (!r || r === "pending") return null;
  if (r.includes("armageddon: white") || r.includes("white wins")) return "white";
  if (r.includes("armageddon: black") || r.includes("black wins")) return "black";
  if (r === "1-0" || r.startsWith("2-0") || r.startsWith("1.5-0.5")) return "white";
  if (r === "0-1" || r.startsWith("0-2") || r.startsWith("0.5-1.5")) return "black";
  return null;
};

const byName = (rows) => Object.fromEntries(rows.map((row) => [row.name, row]));

describe("knockout standings", () => {
  const { rows, championName, runnerUpName, totalRounds, finalRound } = computeKnockoutStandings(PLAYERS, MATCHES, decide);
  const at = byName(rows);

  test("the bracket size says how many rounds there are, so round four is a semi-final", () => {
    // 32 players: 32-16, 16-8, 8-4, 4-2, 2-1. The final is round 5 even though only a pending
    // placeholder sits in it today.
    expect(totalRounds).toBe(5);
    expect(finalRound).toBe(5);
  });

  test("a semi-final is not a final: nobody is crowned until the final has been played", () => {
    // Round 4 held Abdelrahman Mohamed vs Farah Ahmed, which Farah won. That was a semi-final.
    expect(championName).toBe(null);
    expect(runnerUpName).toBe(null);
  });

  test("the semi-final winner reads as a finalist, not as champion", () => {
    expect(at["Farah Ahmed"].isChampion).toBe(false);
    expect(at["Farah Ahmed"].isFinalist).toBe(true);
    expect(at["Farah Ahmed"].rankLabel).toBe("Finalist · In the final");
    expect(at["Farah Ahmed"].rankString).toBe("Finalist • In the Final");
    expect(at["Farah Ahmed"].rank).toBe(1);
  });

  test("the semi-final loser is third, not runner-up", () => {
    expect(at["Abdelrahman Mohamed"].isRunnerUp).toBe(false);
    expect(at["Abdelrahman Mohamed"].rank).toBe(3);
    expect(at["Abdelrahman Mohamed"].rankString).toBe("#3 Rank Competitor");
  });

  test("every registered player appears exactly once", () => {
    expect(rows).toHaveLength(32);
    expect(new Set(rows.map((row) => row.name)).size).toBe(32);
  });

  test("players still in a round rank above the players who went out in it", () => {
    // Round 3 is half played: four players are still to play it, two have already lost in it.
    const aliveR3 = ["Ahmed Gamal", "Youssef Mohamed", "Amr Mohamed Elhamsa", "Mohamed Emam"];
    aliveR3.forEach((name) => expect(at[name].rank).toBe(4));
    expect(at["Mohamed Sherkawy"].rank).toBe(8);
    expect(at["Nour-Eldin Mohamed Abdelrazek"].rank).toBe(8);
  });

  test("everyone who reached the same round shares a rank, and the next group skips past them", () => {
    expect(at["Omar Ezz"].rank).toBe(10);
    expect(at["John"].rank).toBe(10);
    expect(at["Dr Ahmed El Deeb"].rank).toBe(18);
    expect(at["Ziad abd al nasser"].rank).toBe(18);
  });

  test("the registration order no longer decides anything", () => {
    // These are the first four names in the registration list, and none of them is the champion.
    expect(at["Nour-Eldin Mohamed Abdelrazek"].rank).toBe(8);
    expect(at["Mahmoud Mohmed Mostafa"].rank).toBe(18);
    expect(at["Mohamed Ghrabawy"].rank).toBe(10);
    expect(at["Abdelrahman Mohamed"].rank).toBe(3);
  });

  test("the rank string a certificate prints carries the same place", () => {
    expect(at["Farah Ahmed"].rankString).toBe("Finalist • In the Final");
    expect(at["Abdelrahman Mohamed"].rankString).toBe("#3 Rank Competitor");
    expect(at["Ahmed Gamal"].rankString).toBe("#4 Rank Competitor");
    expect(at["Dr Ahmed El Deeb"].rankString).toBe("#18 Rank Competitor");
  });

  test("once the final is played the champion and runner-up appear", () => {
    const finished = [
      ...MATCHES.filter((match) => (match.round || 1) !== 5),
      { round: 5, white: "Farah Ahmed", black: "Ahmed Gamal", result: "2-0" }
    ];
    const done = computeKnockoutStandings(PLAYERS, finished, decide);
    const doneAt = byName(done.rows);
    expect(done.championName).toBe("Farah Ahmed");
    expect(done.runnerUpName).toBe("Ahmed Gamal");
    expect(doneAt["Farah Ahmed"].rankLabel).toBe("🏆 Champion");
    expect(doneAt["Farah Ahmed"].rankString).toBe("Grand Champion • First Place");
    expect(doneAt["Ahmed Gamal"].rankLabel).toBe("Finalist");
    expect(doneAt["Ahmed Gamal"].rank).toBe(2);
    // The semi-final losers are still third.
    expect(doneAt["Abdelrahman Mohamed"].rank).toBe(3);
  });

  test("a bracket whose final row has not been created still has a final", () => {
    // Same bracket with the round 5 row removed: round 4 must still read as a semi-final.
    const withoutFinal = MATCHES.filter((match) => (match.round || 1) !== 5);
    const short = computeKnockoutStandings(PLAYERS, withoutFinal, decide);
    expect(short.totalRounds).toBe(5);
    expect(short.championName).toBe(null);
    expect(byName(short.rows)["Farah Ahmed"].isFinalist).toBe(true);
  });

  test("an unplayed bracket ties everybody at one rather than inventing a podium", () => {
    const pending = MATCHES.map((match) => ({ ...match, result: "Pending" }));
    const fresh = computeKnockoutStandings(PLAYERS, pending, decide);
    expect(fresh.championName).toBe(null);
    expect(fresh.rows.every((row) => row.rank === 1)).toBe(true);
  });

  test("placeholder names are recognised", () => {
    expect(isPlaceholderPlayer("Winner of R3-M1")).toBe(true);
    expect(isPlaceholderPlayer("BYE")).toBe(true);
    expect(isPlaceholderPlayer("")).toBe(true);
    expect(isPlaceholderPlayer("Farah Ahmed")).toBe(false);
  });
});

// The finished Crown Elimination II bracket, exactly as the tournament document holds it: every
// round played, including the final, with the third-place match recorded separately on the
// tournament as "0-2".
const FINISHED = [
  { round: 1, white: "Ahmed Gamal", black: "Dr Ahmed El Deeb", result: "2-0" },
  { round: 1, white: "Kamel Ahmed Mohamed", black: "Ziad abd al nasser", result: "2-0" },
  { round: 1, white: "Youssef Mohamed", black: "Mohamed Dawood", result: "2-0" },
  { round: 1, white: "Ahmed Khaled", black: "Amr Khaled", result: "0-2" },
  { round: 1, white: "Mahmoud Mohmed Mostafa", black: "Amr Mohamed Elhamsa", result: "0-2" },
  { round: 1, white: "Khaled Elsayed", black: "John", result: "0-2" },
  { round: 1, white: "Mahmoud Mohamed", black: "Mohamed Ghrabawy", result: "0-2" },
  { round: 1, white: "Fatma Ahmed", black: "Mohamed Emam", result: "0-2" },
  { round: 1, white: "Abdelrahman Mohamed", black: "Moataz Maged", result: "2-0" },
  { round: 1, white: "Youssef Nassar", black: "Makarios Mofid", result: "0.5-1.5" },
  { round: 1, white: "Nour-Eldin Mohamed Abdelrazek", black: "Mahmoud wael mohmed doghmish", result: "2-0" },
  { round: 1, white: "abdelwhab hamdi", black: "Mostafa Mahmoud", result: "2-0" },
  { round: 1, white: "Farah Ahmed", black: "Ahmed Ayman", result: "2-0" },
  { round: 1, white: "Raphael Robeir", black: "Hassan khairy", result: "2-0" },
  { round: 1, white: "Omar Ezz", black: "Mostafa ahmed Dosoky", result: "2-0" },
  { round: 1, white: "Mohamed Sherkawy", black: "Momen Mohamed Darwish", result: "2-0" },
  { round: 2, white: "Ahmed Gamal", black: "Kamel Ahmed Mohamed", result: "2-0" },
  { round: 2, white: "Youssef Mohamed", black: "Amr Khaled", result: "2-0" },
  { round: 2, white: "Amr Mohamed Elhamsa", black: "John", result: "2-0" },
  { round: 2, white: "Mohamed Ghrabawy", black: "Mohamed Emam", result: "0-2" },
  { round: 2, white: "Abdelrahman Mohamed", black: "Makarios Mofid", result: "2-0" },
  { round: 2, white: "Nour-Eldin Mohamed Abdelrazek", black: "abdelwhab hamdi", result: "1-1 (Armageddon: White Wins)" },
  { round: 2, white: "Farah Ahmed", black: "Raphael Robeir", result: "1-1 (Armageddon: White Wins)" },
  { round: 2, white: "Omar Ezz", black: "Mohamed Sherkawy", result: "0-2" },
  { round: 3, white: "Ahmed Gamal", black: "Youssef Mohamed", result: "2-0" },
  { round: 3, white: "Amr Mohamed Elhamsa", black: "Mohamed Emam", result: "0-2" },
  { round: 3, white: "Abdelrahman Mohamed", black: "Nour-Eldin Mohamed Abdelrazek", result: "1-1 (Armageddon: White Wins)" },
  { round: 3, white: "Farah Ahmed", black: "Mohamed Sherkawy", result: "1-1 (Armageddon: White Wins)" },
  { round: 4, white: "Ahmed Gamal", black: "Mohamed Emam", result: "2-0" },
  { round: 4, white: "Abdelrahman Mohamed", black: "Farah Ahmed", result: "1-1 (Armageddon: Black Wins)" },
  { round: 5, white: "Ahmed Gamal", black: "Farah Ahmed", result: "0-2" },
];

describe("third place", () => {
  test("a recorded third-place match separates third from fourth", () => {
    // Abdelrahman Mohamed beat Mohamed Emam 2-0 in the third-place match, so he is third.
    const at = byName(computeKnockoutStandings(PLAYERS, FINISHED, decide, null, { result: "0-2" }).rows);
    expect(at["Abdelrahman Mohamed"].rank).toBe(3);
    expect(at["Abdelrahman Mohamed"].rankString).toBe("#3 Rank Competitor");
    expect(at["Mohamed Emam"].rank).toBe(4);
    expect(at["Mohamed Emam"].rankString).toBe("#4 Rank Competitor");
  });

  test("with no third-place result both beaten semi-finalists stay third", () => {
    const at = byName(computeKnockoutStandings(PLAYERS, FINISHED, decide).rows);
    expect(at["Abdelrahman Mohamed"].rank).toBe(3);
    expect(at["Mohamed Emam"].rank).toBe(3);
    expect(at["Abdelrahman Mohamed"].rankString).toBe("#3 Rank Competitor");
    expect(at["Mohamed Emam"].rankString).toBe("#3 Rank Competitor");
  });

  test("a pending third-place match is not a result", () => {
    const at = byName(computeKnockoutStandings(PLAYERS, FINISHED, decide, null, { result: "Pending" }).rows);
    expect(at["Abdelrahman Mohamed"].rank).toBe(3);
    expect(at["Mohamed Emam"].rank).toBe(3);
  });

  test("the Armageddon third-place result decides it the same way", () => {
    // White is the first semi-final's loser, Mohamed Emam, so this result gives him third.
    const at = byName(computeKnockoutStandings(PLAYERS, FINISHED, decide, null, "1-1 (Armageddon: White Wins)").rows);
    expect(at["Mohamed Emam"].rank).toBe(3);
    expect(at["Abdelrahman Mohamed"].rank).toBe(4);
  });

  test("only the two semi-final losers move, so every rank below them is unchanged", () => {
    const withThird = byName(computeKnockoutStandings(PLAYERS, FINISHED, decide, null, { result: "0-2" }).rows);
    const withoutThird = byName(computeKnockoutStandings(PLAYERS, FINISHED, decide).rows);
    const moved = ["Abdelrahman Mohamed", "Mohamed Emam"];
    Object.keys(withoutThird).forEach((name) => {
      if (moved.includes(name)) return;
      expect(withThird[name].rank).toBe(withoutThird[name].rank);
    });
    // and the places right below the semi-finals still start at five
    expect(withThird["Nour-Eldin Mohamed Abdelrazek"].rank).toBe(5);
    expect(withThird["Mohamed Sherkawy"].rank).toBe(5);
  });

  test("the champion and runner-up are untouched by the third-place match", () => {
    const done = computeKnockoutStandings(PLAYERS, FINISHED, decide, null, { result: "0-2" });
    expect(done.championName).toBe("Farah Ahmed");
    expect(done.runnerUpName).toBe("Ahmed Gamal");
    const at = byName(done.rows);
    expect(at["Farah Ahmed"].rank).toBe(1);
    expect(at["Ahmed Gamal"].rank).toBe(2);
  });
});
