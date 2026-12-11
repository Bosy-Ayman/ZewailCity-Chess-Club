import { Link } from "react-router-dom";
import ChessHubAvatar from "./ChessHubAvatar";
// The club already has a podium: the one the Swiss tournament pages show for their
// champion. This renders that same podium, with the same markup and the same stylesheet,
// so a club night on the Chess Hub looks like a club night everywhere else.
import "./WinnerCelebrationModal.css";

const MEDAL = { 1: "\u{1F947}", 2: "\u{1F948}", 3: "\u{1F949}" };
const TONE = { 1: "gold", 2: "silver", 3: "bronze" };
const TAG = { 1: "CHAMPION", 2: "RUNNER-UP", 3: "3RD PLACE" };

const Crown = () => (
  <div className="winner-champion-crown" aria-hidden="true">
    <svg
      className="winner-crown-svg"
      viewBox="0 0 64 48"
      width="46"
      height="36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="chubCrownGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fff2a8" />
          <stop offset="35%" stopColor="#f3c144" />
          <stop offset="75%" stopColor="#c99522" />
          <stop offset="100%" stopColor="#ffd875" />
        </linearGradient>
      </defs>
      <path
        d="M6 36L10 16L24 27L32 8L40 27L54 16L58 36H6Z"
        fill="url(#chubCrownGrad)"
        stroke="#7c5305"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <rect x="7" y="36" width="50" height="6" rx="2" fill="url(#chubCrownGrad)" stroke="#7c5305" strokeWidth="1.2" />
    </svg>
  </div>
);

// entries: [{ place, name, score, avatarUrl, fallbackAvatarUrl, href }]. The order the
// pedestals are laid out in is the stylesheet's job (silver, gold, bronze), so first
// place always stands in the middle however many entries arrive.
const ChampionPodium = ({ entries = [] }) => {
  const shown = entries.filter((entry) => entry && entry.name).slice(0, 3);
  if (!shown.length) return null;
  return (
    <div className="winner-podium-wrapper">
      {shown.map((entry) => {
        const place = Number(entry.place);
        const tone = TONE[place] || "bronze";
        const isFirst = place === 1;
        return (
          <div key={`${place}-${entry.name}`} className={`podium-col podium-${tone}`}>
            <div className={`podium-avatar-box${isFirst ? " gold-box" : ""}`}>
              {isFirst && <Crown />}
              <ChessHubAvatar
                src={entry.avatarUrl}
                fallbackSrc={entry.fallbackAvatarUrl}
                name={entry.name}
                size={isFirst ? 96 : 74}
              />
              <span className={`podium-medal medal-${tone}`}>{MEDAL[place]}</span>
            </div>
            <div className={`podium-pedestal pedestal-${tone}`}>
              {isFirst ? (
                <span className="champion-banner-pill">{TAG[1]}</span>
              ) : (
                <span className="podium-rank-tag">{TAG[place]}</span>
              )}
              {entry.href ? (
                <Link className={`podium-name podium-name-link${isFirst ? " gold-name" : ""}`} to={entry.href} title={entry.name}>
                  {entry.name}
                </Link>
              ) : (
                <h4 className={`podium-name${isFirst ? " gold-name" : ""}`} title={entry.name}>
                  {entry.name}
                </h4>
              )}
              {entry.score !== null && entry.score !== undefined && (
                <p className={`podium-score${isFirst ? " gold-score" : ""}`}>{entry.score} pts</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default ChampionPodium;
