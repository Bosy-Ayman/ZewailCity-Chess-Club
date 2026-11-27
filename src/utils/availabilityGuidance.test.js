import { createKnockoutAvailabilityWalkthroughUrl } from "./availabilityGuidance";

describe("createKnockoutAvailabilityWalkthroughUrl", () => {
  it("opens the availability walkthrough and preserves the tournament return path", () => {
    const returnTo = "/tournamentdetails?id=knockout-123#tournament-participants";
    const url = new URL(createKnockoutAvailabilityWalkthroughUrl(returnTo), window.location.origin);

    expect(url.pathname).toBe("/profile");
    expect(url.searchParams.get("tab")).toBe("availability");
    expect(url.searchParams.get("walkthrough")).toBe("knockout-availability");
    expect(url.searchParams.get("returnTo")).toBe(returnTo);
  });
});
