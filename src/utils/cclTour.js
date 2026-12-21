// The Collegiate League walkthrough: staged, and driven by what the member has actually done.
//
// One card at a time, in the order a player really goes through the league:
//   1. no Chess.com account  -> point at Connect on the league page, then at the Connect button
//                               on the profile's chess card, then hand them back to the league;
//   2. connected, no request -> point at Send request;
//   3. request sent          -> the admin reviews it, approval puts them in the pool, the admin
//                               places them on a team.
// A later stage never appears before the action that earns it. The progress marker is kept per
// member, so nobody is shown the same stage twice, and dismissing any stage ends it for good.

import { driver } from "driver.js";
import "driver.js/dist/driver.css";

// Stages, in order. "connect" means the first card on the league page has been shown, "settings"
// that the card on the chess settings has been shown, and so on.
export const CCL_TOUR_STAGES = ["connect", "settings", "send", "sent", "done"];

const storageKey = (email) => `ccl-tour:${email || "member"}`;

export const getCclTourStage = (email) => {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(storageKey(email)) || "";
};

export const setCclTourStage = (email, stage) => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(storageKey(email), stage);
};

const tourOptions = (onClose) => ({
  animate: true,
  smoothScroll: true,
  allowScroll: true,
  overlayOpacity: 0.72,
  overlayClickBehavior: "none",
  stagePadding: 8,
  stageRadius: 12,
  showProgress: true,
  progressText: "Step {{current}} of {{total}}",
  nextBtnText: "Next",
  prevBtnText: "Back",
  doneBtnText: "Got it",
  closeBtnLabel: "Close the walkthrough",
  popoverClass: "ccl-tour",
  // Only the close button ends the walkthrough. Finishing a card with its button just moves the
  // member on to the action it asked for, so the next stage still comes when it is earned.
  onCloseClick: onClose
});

const drive = (steps, onClose) => {
  const tour = driver({ ...tourOptions(onClose), steps });
  tour.drive(0);
  return tour;
};

// 1a. On the league page, for a member with no Chess.com account: the button that starts it all.
export const startCclConnectStep = (onClose) => drive([
  {
    element: "#ccl-tour-chesscom",
    popover: {
      title: "Your Chess.com account",
      description: "Your team number comes from the Chess.com account on your profile, so connect it first. Press Connect Chess.com and we will take you straight to the box to do it.",
      side: "bottom",
      showButtons: ["next", "close"]
    }
  }
], onClose);

// 1b. On the profile's chess card, with the Connect button highlighted.
export const startCclSettingsStep = (onClose) => drive([
  {
    element: ".chesscom-connect-button",
    popover: {
      title: "Press Connect Chess.com",
      description: "Type your Chess.com username in the box above, then press this button. It saves the account and brings you back to the league.",
      side: "top",
      showButtons: ["close", "next"]
    }
  }
], onClose);

// 2. Connected, no request yet: the one thing left to do.
export const startCclSendStep = (onClose) => drive([
  {
    element: "#ccl-tour-send",
    popover: {
      title: "Send your request",
      description: "One request, from the account on your profile. We read your blitz games and account age straight from Chess.com.",
      side: "bottom",
      showButtons: ["next", "close"]
    }
  }
], onClose);

// 3. Request sent: what happens to it now.
export const startCclSentSteps = (onClose) => drive([
  {
    element: "#ccl-tour-next",
    popover: {
      title: "The admin reviews it",
      description: "Your request sits here with its status while an admin looks at it. Nothing else is needed from you.",
      side: "bottom",
      showButtons: ["next", "close"]
    }
  },
  {
    element: "#ccl-tour-number",
    popover: {
      title: "Approved, then placed",
      description: "Once it is approved you join the approved pool, and the admin places you on a team. Your team's division comes from the mean of its top four players' 30-day peak blitz ratings, fixed when the team is locked.",
      side: "top",
      showButtons: ["previous", "close"]
    }
  }
], onClose);

// Dismissing any stage ends the walkthrough for that member.
export const cclTourCloseHandler = (email, ref, stage = "done") => () => {
  setCclTourStage(email, stage);
  ref.current?.destroy();
  ref.current = null;
};
