import React, { useState } from "react";
import { getPlayerAvatarUrl } from "../utils/api";
import { downloadFinalStandingsCard } from "../utils/finalStandingsCard";

// One card for all three places.
//
// The bracket used to reveal the winners one card at a time: the final filled in here,
// the third-place match over there, each saying "pending" on its own. This puts the three
// places in one unit, in the order people read them, and says how much of it is decided
// once, in the header, instead of three times in three slots.

const Crown = ({ dim = false }) => (
  <svg className={`kfs-crown${dim ? " kfs-crown--dim" : ""}`} viewBox="0 0 26 18" aria-hidden="true">
    <path d="M1 16h24l-2-11-5 4-5-7-5 7-5-4z" />
  </svg>
);

const Face = ({ name, avatars, size, open }) => {
  if (open) {
    return (
      <span className="kfs-face kfs-face--open" style={{ width: size, height: size }} aria-hidden="true">
        ?
      </span>
    );
  }
  return (
    <img
      className="kfs-face"
      style={{ width: size, height: size }}
      src={getPlayerAvatarUrl(name, avatars)}
      alt=""
      loading="lazy"
      decoding="async"
      onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
    />
  );
};

// A place is decided when there is a person to put in it. A name without a result is
// not a place: the bracket can know the finalists before the final is played.
const placeOf = (side) => (side && side.name && side.name !== "BYE" && side.name !== "TBD" && !side.isOpen ? side : null);

const scoreLabel = (side) => {
  const score = side && side.score;
  if (!score || score === "-") return "";
  return String(score);
};

const KnockoutFinalStandings = ({ finalMatch, thirdPlace, playerAvatars, tournamentName = "" }) => {
  // Declared before any early return: a component that skips hooks on one render and not
  // the next is the one bug React will not forgive.
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  if (!finalMatch && !thirdPlace) return null;

  const finalDecided = Boolean(finalMatch && (finalMatch.p1?.isWinner || finalMatch.p2?.isWinner));
  const champion = finalDecided ? (finalMatch.p1.isWinner ? finalMatch.p1 : finalMatch.p2) : null;
  const runnerUp = finalDecided ? (finalMatch.p1.isWinner ? finalMatch.p2 : finalMatch.p1) : null;

  const thirdPairingKnown = Boolean(thirdPlace && placeOf(thirdPlace.p1) && placeOf(thirdPlace.p2));
  const thirdDecided = Boolean(thirdPlace && (thirdPlace.p1?.isWinner || thirdPlace.p2?.isWinner));
  const third = thirdDecided ? (thirdPlace.p1.isWinner ? thirdPlace.p1 : thirdPlace.p2) : null;

  const decidedCount = (champion ? 1 : 0) + (runnerUp ? 1 : 0) + (third ? 1 : 0);
  const chip = decidedCount === 3
    ? "All three places decided"
    : champion
      ? "2 of 3 places decided"
      : "Waiting on the final · no places decided";

  const handleDownload = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const photo = (side) => (side ? getPlayerAvatarUrl(side.name, playerAvatars) : "");
      const saved = await downloadFinalStandingsCard({
        tournamentName,
        chip,
        champion: champion
          ? { name: champion.name, photoUrl: photo(champion), sub: `Champion · won ${scoreLabel(champion)}–${scoreLabel(runnerUp)}` }
          : { name: "", photoUrl: "", sub: "Final still to be played" },
        second: runnerUp ? { name: runnerUp.name, photoUrl: photo(runnerUp), sub: "Runner-up" } : { name: "", photoUrl: "", sub: "Runner-up" },
        third: third
          ? { name: third.name, photoUrl: photo(third), sub: `Third place · won ${scoreLabel(third)}–${scoreLabel(third === thirdPlace.p1 ? thirdPlace.p2 : thirdPlace.p1)}` }
          : { name: "", photoUrl: "", sub: "Third place" }
      });
      setSaved(saved);
      setTimeout(() => setSaved(false), 3000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="kfs-card" aria-label="Final standings">
      <header className="kfs-head">
        <span className="kfs-kicker">Final standings</span>
        <span className="kfs-head-right">
          <span className={`kfs-chip${decidedCount === 3 ? "" : " kfs-chip--open"}`}>{chip}</span>
          <button type="button" className="kfs-download" onClick={handleDownload} disabled={busy} aria-label="Download the final standings as an image">
            {busy ? "Saving…" : saved ? "Saved" : "⤓ Image"}
          </button>
        </span>
      </header>

      <div className="kfs-hero">
        <Crown dim={!champion} />
        <Face name={champion ? champion.name : ""} avatars={playerAvatars} size={96} open={!champion} />
        <div className="kfs-hero-name">{champion ? champion.name : "To be decided"}</div>
        <div className={`kfs-hero-sub${champion ? " kfs-hero-sub--gold" : ""}`}>
          {champion
            ? `Champion · won ${scoreLabel(champion)}–${scoreLabel(runnerUp)}`
            : "Final still to be played"}
        </div>
      </div>

      <div className="kfs-row">
        <div className="kfs-slot">
          <span className="kfs-medal">2nd</span>
          <Face name={runnerUp ? runnerUp.name : ""} avatars={playerAvatars} size={54} open={!runnerUp} />
          <div className="kfs-slot-name">{runnerUp ? runnerUp.name : "To be decided"}</div>
          <div className="kfs-slot-sub">{runnerUp ? "Runner-up" : "Runner-up"}</div>
        </div>
        <div className="kfs-slot">
          <span className="kfs-medal">3rd</span>
          <Face name={third ? third.name : ""} avatars={playerAvatars} size={54} open={!third} />
          <div className="kfs-slot-name">{third ? third.name : "To be decided"}</div>
          <div className="kfs-slot-sub">
            {third ? `Third place · won ${scoreLabel(third)}–${scoreLabel(third === thirdPlace.p1 ? thirdPlace.p2 : thirdPlace.p1)}` : "Third place"}
          </div>
        </div>
      </div>

      {/* One line for the case where the two contenders are known but the game is not
          played yet: the card says who is still to play, without calling the place open
          three times over. */}
      {!thirdDecided && thirdPairingKnown && (
        <p className="kfs-note">
          Third place: {thirdPlace.p1.name} vs {thirdPlace.p2.name}
          {thirdPlace.matchTime ? ` · ${thirdPlace.matchTime}` : ""}
        </p>
      )}
    </section>
  );
};

export default KnockoutFinalStandings;
