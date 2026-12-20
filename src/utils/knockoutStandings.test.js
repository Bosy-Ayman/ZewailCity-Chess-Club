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
  const { rows, championName, runnerUpName } = computeKnockoutStandings(PLAYERS, MATCHES, decide);
  const at = byName(rows);

  test("the final is the deepest round played, not the highest round that exists", () => {
    // Round 5 exists as "Winner of R4-M1 vs Farah Ahmed", pending, and must not suppress the crown.
    expect(championName).toBe("Farah Ahmed");
    expect(runnerUpName).toBe("Abdelrahman Mohamed");
  });

  test("every registered player appears exactly once", () => {
    expect(rows).toHaveLength(32);
    expect(new Set(rows.map((row) => row.name)).size).toBe(32);
  });

  test("players still alive rank above everyone knocked out", () => {
    const alive = rows.filter((row) => row.alive).map((row) => row.name).sort();
    expect(alive).toEqual(["Ahmed Gamal", "Amr Mohamed Elhamsa", "Mohamed Emam", "Youssef Mohamed"]);
    expect(at["Ahmed Gamal"].rank).toBe(3);
    expect(at["Mohamed Emam"].rank).toBe(3);
  });

  test("everyone knocked out in the same round shares a rank, and the next group skips past them", () => {
    expect(at["Mohamed Sherkawy"].rank).toBe(7);
    expect(at["Nour-Eldin Mohamed Abdelrazek"].rank).toBe(7);
    expect(at["Omar Ezz"].rank).toBe(9);
    expect(at["John"].rank).toBe(9);
    expect(at["Dr Ahmed El Deeb"].rank).toBe(17);
    expect(at["Ziad abd al nasser"].rank).toBe(17);
  });

  test("the registration order no longer decides anything", () => {
    // These are the first four names in the registration list, and none of them is the champion.
    expect(at["Nour-Eldin Mohamed Abdelrazek"].rank).toBe(7);
    expect(at["Mahmoud Mohmed Mostafa"].rank).toBe(17);
    expect(at["Mohamed Ghrabawy"].rank).toBe(9);
    expect(at["Abdelrahman Mohamed"].rank).toBe(2);
  });

  test("the rank string a certificate prints carries the same place", () => {
    expect(at["Farah Ahmed"].rankString).toBe("Grand Champion • First Place");
    expect(at["Abdelrahman Mohamed"].rankString).toBe("Runner-Up Finalist • Second Place");
    expect(at["Ahmed Gamal"].rankString).toBe("#3 Rank Competitor");
    expect(at["Dr Ahmed El Deeb"].rankString).toBe("#17 Rank Competitor");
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
