import React from "react";
import { Swords, Link2 } from "lucide-react";
import "./ChallengeMember.css";

// A challenge is a game on Chess.com, not a record on our side. The control opens
// Chess.com's own new-game screen with the member's username already filled in; the
// finished game comes back to the Hub through the club-games sync, which stores one row
// per Chess.com game id and credits both members. Nothing is stored or sent from here,
// so nothing here can promise something the sync cannot match.
export const chessComChallengeUrl = (username) => {
  const handle = String(username || "").trim();
  return handle ? `https://www.chess.com/play/online/new?opponent=${encodeURIComponent(handle)}` : "";
};

const ChallengeMember = ({ name, username, compact = false }) => {
  const handle = String(username || "").trim();
  const label = String(name || "This member").trim();

  if (!handle) {
    return (
      <div className="challenge-member challenge-member-missing">
        <p className="challenge-member-title">
          <Link2 size={15} />
          <span>{label} has not linked a Chess.com account yet</span>
        </p>
        <p className="challenge-member-note">
          A game can only be recorded for both players once both usernames are on the Hub.
          Ask {label} to link it, or an admin can add it from Admin &rarr; Manage Users.
        </p>
        <a className="challenge-member-link" href="/admin">Open Admin</a>
      </div>
    );
  }

  return (
    <div className={`challenge-member${compact ? " challenge-member-compact" : ""}`}>
      <a
        className="challenge-member-btn"
        href={chessComChallengeUrl(handle)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Swords size={15} />
        <span>Challenge @{handle} on Chess.com</span>
      </a>
      <p className="challenge-member-note">
        Opens Chess.com with {label}'s username filled in. Play the game there; it is
        recorded on the Hub automatically and both players are notified.
      </p>
    </div>
  );
};

export default ChallengeMember;
