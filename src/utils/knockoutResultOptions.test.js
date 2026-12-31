import { knockoutScore, isWhiteWinner, isBlackWinner, scoreParts } from "./knockoutScore";
import { finalWinTarget, finalGames, knockoutResultOptions, seriesResultOptions, effectiveFinalBestOf } from "./knockoutResultOptions";

// The bracket stores a score, and a tournament can now set its final longer than the club's
// standard two-game match. These are the two rules that keep a longer final reading right on
// the page: what a score means, and which scores the final can actually end on.

describe("knockoutScore", () => {
  test("reads every score the bracket has ever stored", () => {
    expect(isWhiteWinner("2-0")).toBe(true);
    expect(isBlackWinner("0-2")).toBe(true);
    expect(isWhiteWinner("1.5-0.5")).toBe(true);
    expect(isBlackWinner("0.5-1.5")).toBe(true);
    expect(isWhiteWinner("1-0")).toBe(true);
    expect(isBlackWinner("0-1")).toBe(true);
  });

  test("reads a longer final series", () => {
    expect(isWhiteWinner("3-1")).toBe(true);
    expect(isBlackWinner("1-3")).toBe(true);
    expect(isWhiteWinner("3-2")).toBe(true);
    expect(isBlackWinner("2-3")).toBe(true);
  });

  test("a level score decides nothing without Armageddon", () => {
    expect(knockoutScore("2-2")).toBeNull();
    expect(knockoutScore("1/2-1/2")).toBeNull();
    expect(knockoutScore("0-0")).toBeNull();
    expect(knockoutScore("Pending")).toBeNull();
    expect(knockoutScore("")).toBeNull();
  });

  test("armageddon settles a level series", () => {
    expect(isWhiteWinner("1-1 (Armageddon: White Wins)")).toBe(true);
    expect(isBlackWinner("1-1 (Armageddon: Black Wins)")).toBe(true);
  });

  test("the displayed numbers are the stored numbers", () => {
    expect(scoreParts("3-1")).toEqual({ white: "3", black: "1" });
    expect(scoreParts("1.5-0.5")).toEqual({ white: "1.5", black: "0.5" });
    expect(scoreParts("1-1 (Armageddon: White Wins)")).toBeNull();
  });
});

describe("final length", () => {
  test("two games is the standard match and is the default", () => {
    expect(finalGames(undefined)).toBe(2);
    expect(finalWinTarget(2)).toBe(2);
  });

  test("a best-of-5 final is first to three", () => {
    expect(finalWinTarget(5)).toBe(3);
    expect(finalWinTarget(3)).toBe(2);
    expect(finalWinTarget(7)).toBe(4);
  });

  test("a longer final offers only the scores it can end on", () => {
    const options = knockoutResultOptions({ finalBestOf: 5, isFinal: true, first: "Ahmed", second: "Farah" }).map((option) => option.value);
    expect(options).toEqual(["3-0", "3-1", "3-2", "0-3", "1-3", "2-3", "Pending"]);
    expect(options).not.toContain("2-0");
  });

  test("every other match, and every tournament that never set a final length, keeps the old scores", () => {
    const standard = ["1.5-0.5", "2-0", "0.5-1.5", "0-2", "1-1 (Armageddon: White Wins)", "1-1 (Armageddon: Black Wins)", "1-0", "0-1", "Pending"];
    expect(knockoutResultOptions({ finalBestOf: 5, isFinal: false, first: "A", second: "B" }).map((o) => o.value)).toEqual(standard);
    expect(knockoutResultOptions({ finalBestOf: 2, isFinal: true, first: "A", second: "B" }).map((o) => o.value)).toEqual(standard);
    expect(knockoutResultOptions().map((o) => o.value)).toEqual(standard);
  });

  // A knockout swaps colours every game, so a colour decides nothing there: every label a
  // person reads names the player whose win it is.
  test("the labels name the player, never a colour", () => {
    const labels = knockoutResultOptions({ finalBestOf: 2, isFinal: false, first: "Ahmed Gamal", second: "Farah Ahmed" })
      .map((option) => option.label);
    expect(labels[1]).toBe("2 - 0 · Ahmed Gamal wins");
    expect(labels[3]).toBe("0 - 2 · Farah Ahmed wins");
    expect(labels[4]).toBe("1 - 1 · Ahmed Gamal wins (Armageddon)");
    expect(labels[5]).toBe("1 - 1 · Farah Ahmed wins (Armageddon)");
    expect(labels.join(" ")).not.toMatch(/\bwhite\b|\bblack\b/i);
  });

  // A knockout match that ends level goes to Armageddon, so a half point is not a result
  // this picker can offer.
  test("no knockout picker offers a draw", () => {
    const standard = knockoutResultOptions({ finalBestOf: 2, first: "A", second: "B" }).map((o) => o.value);
    const final = knockoutResultOptions({ finalBestOf: 5, isFinal: true, first: "A", second: "B" }).map((o) => o.value);
    expect(standard).not.toContain("1/2-1/2");
    expect(final).not.toContain("1/2-1/2");
    expect(standard.concat(final).join(" ")).not.toContain("½");
  });

  test("a series label names the player who took the final", () => {
    const labels = knockoutResultOptions({ finalBestOf: 5, isFinal: true, first: "Ahmed Gamal", second: "Farah Ahmed" })
      .map((option) => option.label);
    expect(labels[1]).toBe("3 - 1 · Ahmed Gamal wins the final");
    expect(labels[4]).toBe("1 - 3 · Farah Ahmed wins the final");
    expect(labels.join(" ")).not.toMatch(/\bwhite\b|\bblack\b/i);
  });

  test("the series list names both sides", () => {
    const options = seriesResultOptions(3).map((option) => option.value);
    expect(options).toEqual(["2-0", "2-1", "0-2", "1-2"]);
  });
});

// A knockout final is best of five by default, but a final already played as a two-game match
// must keep reading as one.
describe("effective final length", () => {
  const tournament = (finalResult, finalBestOf) => ({
    finalBestOf,
    matches: [
      { round: 4, bracket: "upper", white: "A", black: "B", result: "2-0" },
      { round: 5, bracket: "upper", white: "Ahmed", black: "Farah", result: finalResult }
    ]
  });

  test("a knockout with nothing chosen and no final played is best of five", () => {
    expect(effectiveFinalBestOf(tournament("Pending", 0))).toBe(5);
    expect(effectiveFinalBestOf(tournament("Pending", undefined))).toBe(5);
  });

  test("a final already played as a two-game match stays two games", () => {
    expect(effectiveFinalBestOf(tournament("0-2", 0))).toBe(2);
  });

  test("a length someone chose wins over the default", () => {
    expect(effectiveFinalBestOf({ ...tournament("Pending", 3), finalBestOfChosen: true })).toBe(3);
    expect(effectiveFinalBestOf({ ...tournament("0-2", 5), finalBestOfChosen: true })).toBe(5);
  });

  test("a stored two that nobody chose is not a two-game final on an unplayed bracket", () => {
    // The old schema default was 2, so a tournament that never chose has to read as the
    // default rather than as a deliberate two-game final.
    expect(effectiveFinalBestOf({ ...tournament("Pending", 2), finalBestOfChosen: false })).toBe(5);
  });

  test("a two-player bracket whose only match is played is a two-game final", () => {
    expect(effectiveFinalBestOf({ matches: [{ round: 1, bracket: "upper", result: "2-0" }] })).toBe(2);
  });

  test("a bracket that has played nothing yet is best of five", () => {
    expect(effectiveFinalBestOf({ matches: [{ round: 1, bracket: "upper", result: "Pending" }] })).toBe(5);
    expect(effectiveFinalBestOf({ matches: [] })).toBe(5);
  });
});
