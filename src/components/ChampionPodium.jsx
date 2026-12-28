import { Link } from "react-router-dom";
import ChessHubAvatar from "./ChessHubAvatar";

// The top three of a night, as three rows: a rank number, a face, the name, and the
// points on the right. No medals and no pedestals - first place is only a gold tint,
// so the row reads the same way as the season table above and below it.
const ChampionPodium = ({ entries = [] }) => {
  const shown = entries.filter((entry) => entry && entry.name).slice(0, 3);
  if (!shown.length) return null;
  return (
    <div className="chub-top3" aria-label="Top finishers">
      {shown.map((entry) => {
        const place = Number(entry.place);
        return (
          <div key={`${place}-${entry.name}`} className={`chub-top3-row${place === 1 ? " is-first" : ""}`}>
            <span className="chub-top3-rank">{place}</span>
            <ChessHubAvatar
              src={entry.avatarUrl}
              fallbackSrc={entry.fallbackAvatarUrl}
              name={entry.name}
              size={place === 1 ? 64 : 52}
            />
            <span className="chub-top3-id">
              {entry.href ? (
                <Link className="chub-top3-name" to={entry.href} title={entry.name}>{entry.name}</Link>
              ) : (
                <span className="chub-top3-name" title={entry.name}>{entry.name}</span>
              )}
            </span>
            {entry.score !== null && entry.score !== undefined && (
              <span className="chub-top3-score">{entry.score}<span>pts</span></span>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ChampionPodium;
