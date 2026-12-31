import { knockoutScore, isWhiteWinner, isBlackWinner, scoreParts } from "./knockoutScore";
import { finalWinTarget, finalGames, knockoutResultOptions, seriesResultOptions, STANDARD_KNOCKOUT_RESULTS } from "./knockoutResultOptions";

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
    const options = knockoutResultOptions({ finalBestOf: 5, isFinal: true }).map((option) => option.value);
    expect(options).toEqual(["3-0", "3-1", "3-2", "0-3", "1-3", "2-3", "Pending"]);
    expect(options).not.toContain("2-0");
  });

  test("every other match, and every tournament that never set a final length, keeps the old list", () => {
    expect(knockoutResultOptions({ finalBestOf: 5, isFinal: false })).toBe(STANDARD_KNOCKOUT_RESULTS);
    expect(knockoutResultOptions({ finalBestOf: 2, isFinal: true })).toBe(STANDARD_KNOCKOUT_RESULTS);
    expect(knockoutResultOptions()).toBe(STANDARD_KNOCKOUT_RESULTS);
  });

  test("the series list names both sides", () => {
    const options = seriesResultOptions(3).map((option) => option.value);
    expect(options).toEqual(["2-0", "2-1", "0-2", "1-2"]);
  });
});
