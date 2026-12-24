import React, { useState } from "react";
import { Link } from "react-router-dom";
import { formatSyncDate } from "../utils/syncDate";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import { Crown, Trophy, Zap, Flame, Clock } from "lucide-react";
import { ClubTopPlayersSkeleton } from "./Skeleton";
import DataErrorBanner from "./DataErrorBanner";
import "./ClubTopPlayers.css";

export const TOP_PLAYER_BOARD_DEFS = [
  { key: "chessComRapid", platform: "Chess.com", timeControl: "Rapid", accent: "chesscom", icon: "rapid" },
  { key: "chessComBlitz", platform: "Chess.com", timeControl: "Blitz", accent: "chesscom", icon: "blitz" },
  { key: "chessComBullet", platform: "Chess.com", timeControl: "Bullet", accent: "chesscom", icon: "bullet" },
  { key: "lichessRapid", platform: "Lichess", timeControl: "Rapid", accent: "lichess", icon: "rapid" },
  { key: "lichessBlitz", platform: "Lichess", timeControl: "Blitz", accent: "lichess", icon: "blitz" },
  { key: "lichessBullet", platform: "Lichess", timeControl: "Bullet", accent: "lichess", icon: "bullet" },
];

const TimeControlIcon = ({ type }) => {
  if (type === "blitz") return <Zap size={13} aria-hidden="true" />;
  if (type === "bullet") return <Flame size={13} aria-hidden="true" />;
  return <Clock size={13} aria-hidden="true" />;
};

// Empty when there is no date to show, so the card prints nothing rather than a
// placeholder. "Sync date unavailable" read as a fault in the club's data; all it meant was
// that this rating arrived through a path that did not stamp the date.
export { formatSyncDate } from "../utils/syncDate";

export default function ClubTopPlayers({
  boards = null,
  counts = null,
  isLoading = false,
  error = null,
  isRetrying = false,
  onRetry,
}) {
  const [platformTab, setPlatformTab] = useState("chesscom");

  const visibleBoardDefs =
    platformTab === "all"
      ? TOP_PLAYER_BOARD_DEFS
      : TOP_PLAYER_BOARD_DEFS.filter((b) => b.accent === platformTab);

  return (
    <section className="ctp-section" aria-labelledby="club-top-players-heading">
      <div className="ctp-container">
        <div className="ctp-section-header">
          <div className="ctp-heading-group">
            <span className="ctp-heading-icon" aria-hidden="true">
              <Trophy size={18} />
            </span>
            <div>
              <h2 id="club-top-players-heading" className="ctp-title">
                Club Top Players
              </h2>
              <p className="ctp-subtitle">
                Top 3 connected public members per platform and time control
              </p>
            </div>
          </div>

          <div className="ctp-platform-tabs" role="tablist" aria-label="Filter leaderboards by platform">
            {[
              { id: "chesscom", label: "Chess.com" },
              { id: "lichess", label: "Lichess" },
              { id: "all", label: "All (6)" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={platformTab === tab.id}
                className={`ctp-platform-tab ${platformTab === tab.id ? "active" : ""}`}
                onClick={() => setPlatformTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <DataErrorBanner
            message={error.message || "Could not load Club Top Players."}
            hasCachedData={Boolean(boards)}
            onRetry={onRetry}
            isRetrying={isRetrying}
          />
        )}

        {isLoading && !boards ? (
          <ClubTopPlayersSkeleton boards={platformTab === "all" ? 6 : 3} rowsPerBoard={3} />
        ) : (
          <div className="ctp-grid">
            {visibleBoardDefs.map((boardDef) => {
              const entries = Array.isArray(boards?.[boardDef.key]) ? boards[boardDef.key] : [];
              return (
                <article
                  key={boardDef.key}
                  className={`ctp-card ctp-card--${boardDef.accent}`}
                  aria-label={`${boardDef.platform} ${boardDef.timeControl} leaderboard`}
                >
                  <header className="ctp-card-header">
                    <div className="ctp-card-title-wrap">
                      <span className={`ctp-platform-dot ctp-platform-dot--${boardDef.accent}`} aria-hidden="true" />
                      <h3 className="ctp-card-title">
                        {boardDef.platform} <span className="ctp-card-tc">{boardDef.timeControl}</span>
                      </h3>
                    </div>
                    <div className="ctp-card-header-right">
                      <span className={`ctp-tc-pill ctp-tc-pill--${boardDef.icon}`}>
                        <TimeControlIcon type={boardDef.icon} />
                        <span>{boardDef.timeControl}</span>
                      </span>
                      {Number(counts?.[boardDef.key]) > 0 && (
                        <Link
                          to={`/top-players?platform=${boardDef.accent}&time=${boardDef.timeControl.toLowerCase()}`}
                          className="ctp-see-all"
                        >
                          See all {counts[boardDef.key]}
                        </Link>
                      )}
                    </div>
                  </header>

                  {entries.length === 0 ? (
                    <div className="ctp-empty-state">
                      <span>No connected players yet</span>
                    </div>
                  ) : (
                    <ol className="ctp-list">
                      {entries.map((entry, idx) => {
                        const rank = entry.rank || idx + 1;
                        const isRankOne = rank === 1;
                        const avatarSrc = resolveMemberAvatar(entry);
                        // The profile page reads ?id= / ?name=, not a path segment. The old
                        // /profile/<id> link matched no route at all and landed on the
                        // "Square Not Found" page.
                        const profilePath = entry._id
                          ? `/profile?id=${encodeURIComponent(entry._id)}`
                          : (entry.name ? `/profile?name=${encodeURIComponent(entry.name)}` : null);

                        return (
                          <li
                            key={`${boardDef.key}-${entry._id || idx}`}
                            className={`ctp-row ${isRankOne ? "ctp-row--top" : ""}`}
                          >
                            <span className={`ctp-rank ${isRankOne ? "ctp-rank--first" : ""}`}>
                              #{rank}
                            </span>

                            <img
                              src={avatarSrc}
                              alt={entry.name || "Club member"}
                              className="ctp-avatar"
                              loading="lazy"
                              onError={(e) => {
                                if (!e.currentTarget.src.endsWith("/Icons/unknown.png")) {
                                  e.currentTarget.src = "/Icons/unknown.png";
                                }
                              }}
                            />

                            <div className="ctp-player-info">
                              <div className="ctp-name-line">
                                {profilePath ? (
                                  <Link to={profilePath} className="ctp-player-name">
                                    {entry.name || "Club Member"}
                                  </Link>
                                ) : (
                                  <span className="ctp-player-name">{entry.name || "Club Member"}</span>
                                )}
                                {isRankOne && (
                                  <span className="ctp-top-badge">
                                    <Crown size={11} aria-hidden="true" />
                                    <span>Top Player</span>
                                  </span>
                                )}
                              </div>
                              {formatSyncDate(entry.lastSyncedAt) && (
                                <span className="ctp-sync-date">
                                  {formatSyncDate(entry.lastSyncedAt)}
                                </span>
                              )}
                            </div>

                            <span className="ctp-rating" title={`${boardDef.platform} ${boardDef.timeControl} rating`}>
                              {entry.rating}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
