import React from 'react';
import './ClubAccolades.css';

// The badge shelf on a member's profile: one row of round medals, gold and glowing when the
// record proves the badge, dim with a dashed ring when it does not. The badges themselves are
// built in utils/clubBadges so the rules stay in one place and can be tested on their own.
export default function ClubAccolades({ badges = [] }) {
  const unlocked = badges.filter((badge) => badge.unlocked).length;
  if (badges.length === 0) return null;

  return (
    <div className="club-accolades">
      <div className="club-accolades-head">
        <span className="club-accolades-counter">
          {unlocked} of {badges.length} unlocked
        </span>
      </div>
      <div className="club-accolades-shelf">
        {badges.map((badge) => (
          <div
            key={badge.key}
            className={`club-medal ${badge.unlocked ? 'is-unlocked' : 'is-locked'}`}
            title={badge.detail}
          >
            <span className="club-medal-disc" aria-hidden="true">{badge.emoji}</span>
            <span className="club-medal-name">{badge.name}</span>
            <span className="club-medal-detail">{badge.detail}</span>
            <span className="sr-only">{badge.unlocked ? 'Unlocked' : 'Locked'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
