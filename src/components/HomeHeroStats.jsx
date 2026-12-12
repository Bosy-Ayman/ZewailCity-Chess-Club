import React, { useEffect, useState } from "react";

const number = new Intl.NumberFormat("en-US");
const duration = 450;

export default function HomeHeroStats({ settled, members, tournaments, strength }) {
  const [revealed, setRevealed] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (settled) setRevealed(true);
  }, [settled]);

  useEffect(() => {
    if (!revealed) return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reducedMotion.matches) {
      setProgress(1);
      return undefined;
    }

    // One clock drives every value, including the very first painted frame.
    let start;
    let frame;
    const advance = (now) => {
      if (start === undefined) start = now;
      const fraction = Math.min((now - start) / duration, 1);
      setProgress(1 - (1 - fraction) ** 3);
      if (fraction < 1) frame = window.requestAnimationFrame(advance);
    };
    frame = window.requestAnimationFrame(advance);
    return () => window.cancelAnimationFrame(frame);
  }, [revealed]);

  const tiles = [
    members !== null && { key: "members", value: members, label: "Active Members" },
    tournaments !== null && { key: "tournaments", value: tournaments, label: `Completed ${tournaments === 1 ? "Tournament" : "Tournaments"}` },
    strength && {
      key: "rating",
      value: strength.average,
      label: <><span>AVG CHESS.COM</span><span>RATING</span></>,
      sample: `from ${number.format(strength.memberCount)} rated ${strength.memberCount === 1 ? "member" : "members"}`,
    },
  ].filter(Boolean);

  return (
    <div className="hero-stats-slot" aria-busy={!revealed}>
      {!revealed && (
        <div className="hero-quick-stats hero-quick-stats-with-rating hero-stat-placeholder" role="status" aria-label="Loading club stats">
          {["members", "tournaments", "rating"].map((key) => (
            <div key={key} className="hero-stat-item" aria-hidden="true"><i /><i /></div>
          ))}
        </div>
      )}
      {revealed && tiles.length > 0 && (
        <div className={`hero-quick-stats hero-quick-stats-with-rating hero-quick-stats-count-${tiles.length}`}>
          {tiles.map(({ key, value, label, sample }) => (
            <div key={key} className={`hero-stat-item${sample ? " hero-stat-club-rating" : ""}`}>
              <span className="hero-stat-number-slot">
                <span className="hero-stat-num hero-stat-number-size" aria-hidden="true">{number.format(value)}</span>
                <span className="hero-stat-number-accessible">{number.format(value)}</span>
                <span className="hero-stat-num" aria-hidden="true">{number.format(progress === 1 ? value : Math.round(value * progress))}</span>
              </span>
              <span className={`hero-stat-lbl${sample ? " hero-stat-rating-label" : ""}`}>{label}</span>
              {sample && <span className="hero-stat-sample">{sample}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
