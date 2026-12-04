import { getCurrentTournamentRound, getLiveTournamentMatches } from "./liveTournamentMatches";

describe("getLiveTournamentMatches", () => {
  const now = new Date(2026, 11, 1, 14, 11);

  it("returns all pending real matches scheduled within the live window", () => {
    const result = getLiveTournamentMatches({
      startDate: "2026-12-01",
      matches: [
        { matchCode: "R3-M1", white: "Player One", black: "Player Two", result: "Pending", matchTime: "Dec 1, 1:00 PM" },
        { matchCode: "R3-M2", white: "Player Three", black: "Player Four", result: "Pending", matchTime: "2026-12-01 14:00" },
        { matchCode: "R3-M3", white: "Winner of R2-M3", black: "Player Five", result: "Pending", matchTime: "Dec 1, 2:00 PM" },
        { matchCode: "R3-M4", white: "Player Six", black: "Player Seven", result: "1-0", matchTime: "Dec 1, 2:00 PM" }
      ]
    }, now);

    expect(result.phase).toBe("live");
    expect(result.matches.map(({ match }) => match.matchCode)).toEqual(["R3-M1", "R3-M2"]);
  });

  it("returns every match scheduled at the earliest upcoming time", () => {
    const result = getLiveTournamentMatches({
      startDate: "2026-12-01",
      matches: [
        { matchCode: "R3-M1", white: "Player One", black: "Player Two", result: "Pending", matchTime: "Dec 1, 3:00 PM" },
        { matchCode: "R3-M2", white: "Player Three", black: "Player Four", result: "Pending", matchTime: "Dec 1, 3:00 PM" },
        { matchCode: "R3-M3", white: "Player Five", black: "Player Six", result: "Pending", matchTime: "Dec 1, 4:00 PM" }
      ]
    }, now);

    expect(result.phase).toBe("upcoming");
    expect(result.matches.map(({ match }) => match.matchCode)).toEqual(["R3-M1", "R3-M2"]);
  });

  it("returns no match when schedules are invalid or already outside the live window", () => {
    const result = getLiveTournamentMatches({
      startDate: "2026-12-01",
      matches: [
        { white: "Player One", black: "Player Two", result: "Pending", matchTime: "Dec 1, 10:00 AM" },
        { white: "Player Three", black: "Player Four", result: "Pending", matchTime: "Tomorrow evening" }
      ]
    }, now);

    expect(result).toEqual({ matches: [], phase: "none" });
  });
});

describe("getCurrentTournamentRound", () => {
  it("uses the active pending match round instead of a stale configured round", () => {
    const tournament = {
      currentRound: 3,
      matches: [
        { round: 1, white: "Player One", black: "Player Two", result: "Pending" },
        { round: 2, white: "Winner of R1-M1", black: "Winner of R1-M2", result: "Pending" }
      ]
    };
    expect(getCurrentTournamentRound(tournament, new Date(2026, 11, 1, 14, 11))).toBe(1);
  });
});
