import React from "react";

// The captain control. One component, used wherever a squad is listed: the team editor in the
// season settings, and each team's roster on the Teams tab. Click to make this player the
// captain, click again to clear it. One captain per team, because the record holds one flag.
export default function CaptainButton({ isCaptain, disabled, onToggle }) {
  return (
    <button
      type="button"
      className={`ccl-btn ccl-captain-btn ${isCaptain ? "is-on" : ""}`}
      aria-pressed={Boolean(isCaptain)}
      title={isCaptain ? "This player captains the team" : "Make this player the captain"}
      disabled={Boolean(disabled)}
      onClick={onToggle}
    >
      {isCaptain ? "Captain ✓" : "Captain"}
    </button>
  );
}
