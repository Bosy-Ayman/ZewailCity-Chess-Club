import { computePuzzleUserStats } from "./puzzleUserStats";

// The payload the server really sends: no emails, and isSelf on the viewer's own rows.
const publicWeeklyPuzzle = {
  _id: "t1",
  participants: [{ name: "Bosy Ayman", isSelf: true }, { name: "Someone Else" }],
  leaderboard: [
    { name: "Salma Ashraf", score: 1565, solvedCount: 3, completed: true },
    { name: "Bosy Ayman", score: 1065, solvedCount: 2, progress: 3, completed: true, isSelf: true }
  ]
};

describe("the puzzle stats panel", () => {
  test("a member with a score in the current challenge does not render zero", () => {
    const stats = computePuzzleUserStats([publicWeeklyPuzzle], "bosy@example.com");
    expect(stats).toEqual({ totalScore: 1065, arenasPlayed: 1, highestScore: 1065, solvedTotal: 2 });
  });

  test("it still works when a payload carries emails instead of the marker", () => {
    const stats = computePuzzleUserStats([{
      _id: "t2",
      participants: [],
      leaderboard: [{ name: "Bosy Ayman", email: "Bosy@Example.com", score: 400, solvedCount: 1 }]
    }], "bosy@example.com");
    expect(stats.totalScore).toBe(400);
    expect(stats.solvedTotal).toBe(1);
  });

  test("several arenas add up, and an arena with no scored entry counts as played only", () => {
    const stats = computePuzzleUserStats([
      publicWeeklyPuzzle,
      { _id: "t3", participants: [{ name: "Bosy Ayman", isSelf: true }], leaderboard: [] }
    ], "bosy@example.com");
    expect(stats).toEqual({ totalScore: 1065, arenasPlayed: 2, highestScore: 1065, solvedTotal: 2 });
  });

  test("someone who never played sees zeros, not another member's numbers", () => {
    // What a member who is not in the arena receives: the same rows, with no isSelf anywhere.
    const notMyArena = {
      _id: "t1",
      participants: publicWeeklyPuzzle.participants.map(({ isSelf, ...rest }) => rest),
      leaderboard: publicWeeklyPuzzle.leaderboard.map(({ isSelf, ...rest }) => rest)
    };
    const stats = computePuzzleUserStats([notMyArena], "stranger@example.com");
    expect(stats).toEqual({ totalScore: 0, arenasPlayed: 0, highestScore: 0, solvedTotal: 0 });
  });

  test("a local attempt flag counts the arena as played", () => {
    const stats = computePuzzleUserStats([{ _id: "t4", participants: [], leaderboard: [] }], "x@y.z", {
      isLocallyMarked: () => true
    });
    expect(stats.arenasPlayed).toBe(1);
    expect(stats.totalScore).toBe(0);
  });
});
