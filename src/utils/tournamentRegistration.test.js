import { isKnockoutTournament } from "./tournamentRegistration";

describe("knockout registration helpers", () => {
  test("recognizes knockout and elimination tournament formats", () => {
    expect(isKnockoutTournament("Knockout")).toBe(true);
    expect(isKnockoutTournament("Single Elimination")).toBe(true);
    expect(isKnockoutTournament("Swiss")).toBe(false);
  });
});
