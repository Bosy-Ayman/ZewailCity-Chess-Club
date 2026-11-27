export const createKnockoutAvailabilityWalkthroughUrl = (returnTo) => {
  const params = new URLSearchParams({
    tab: "availability",
    walkthrough: "knockout-availability",
    returnTo
  });

  return `/profile?${params.toString()}`;
};
