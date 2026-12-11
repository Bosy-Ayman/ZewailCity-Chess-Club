import { TIERS, tierBandsLabel, tierForPoints, tierProgress } from "./chessHubTiers";

describe("chess hub tiers", () => {
  test("the ladder is five bands, Pawn to King, with no Queen", () => {
    expect(TIERS.map((tier) => tier.id)).toEqual(["pawn", "knight", "bishop", "rook", "king"]);
    expect(TIERS.some((tier) => tier.id === "queen")).toBe(false);
  });

  test("bands are ordered and start at zero", () => {
    expect(TIERS[0].min).toBe(0);
    for (let i = 1; i < TIERS.length; i += 1) {
      expect(TIERS[i].min).toBe(TIERS[i - 1].next);
    }
    expect(TIERS[TIERS.length - 1].next).toBeNull();
  });

  test("a score lands in the band it belongs to, including both edges", () => {
    expect(tierForPoints(0).id).toBe("pawn");
    expect(tierForPoints(24).id).toBe("pawn");
    expect(tierForPoints(25).id).toBe("knight");
    expect(tierForPoints(117).id).toBe("rook");
    expect(tierForPoints(140).id).toBe("king");
  });

  test("an unpublished or junk score is the bottom tier, not an error", () => {
    expect(tierForPoints(null).id).toBe("pawn");
    expect(tierForPoints(undefined).id).toBe("pawn");
    expect(tierForPoints("nonsense").id).toBe("pawn");
    expect(tierForPoints(-5).id).toBe("pawn");
  });

  test("progress measures the current band and the points left to the next tier", () => {
    const mid = tierProgress(40);
    expect(mid.tier.id).toBe("knight");
    expect(mid.next.id).toBe("bishop");
    expect(mid.toNext).toBe(15);
    expect(mid.percent).toBe(50);
    expect(mid.atTop).toBe(false);
  });

  test("the top tier reports atTop rather than a next goal", () => {
    const top = tierProgress(260);
    expect(top.tier.id).toBe("king");
    expect(top.next).toBeNull();
    expect(top.atTop).toBe(true);
    expect(top.percent).toBe(100);
  });

  test("the legend names every band with its floor and never mentions Queen", () => {
    expect(tierBandsLabel()).toContain("Pawn 0+");
    expect(tierBandsLabel()).toContain("Rook 90+");
    expect(tierBandsLabel()).toContain("King 140+");
    expect(tierBandsLabel()).not.toContain("Queen");
  });
});
