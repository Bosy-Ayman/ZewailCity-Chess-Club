import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { buildSeasonStandings } from "../utils/chessHubStandings";
import { ListRowsSkeleton, SkeletonBox } from "./Skeleton";
import "./ChessHub.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const MEDALS = { 1: "🥇", 2: "🥈", 3: "🥉" };

const formatDay = (value) => {
  if (!value) return "Date unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unknown";
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
};

// The chess half of a member's profile: what the club's stored results say about this
// person, read from the same season table the Chess Hub uses. It is a section of the
// profile rather than a second page, so one person has one home.
const ProfileChessSection = ({ memberId, memberRatings }) => {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!memberId) return undefined;
    fetch(`${API_BASE}/api/chesshub`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("The Chess Hub could not be reached."))))
      .then((payload) => { if (!cancelled) setData(payload); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [memberId]);

  const entry = useMemo(() => {
    if (!data || !memberId) return null;
    const standings = buildSeasonStandings(data.completed);
    return standings.find((row) => String(row.key).toLowerCase() === `m:${String(memberId).toLowerCase()}`) || null;
  }, [data, memberId]);

  // The member record is the authority on ratings: the stored result rows carry none,
  // and a control the member has no rating in is left out rather than shown as a dash.
  const rapidRating = Number(memberRatings?.rapid) > 0 ? Number(memberRatings.rapid) : Number(entry?.rapidRating) > 0 ? entry.rapidRating : null;
  const blitzRating = Number(memberRatings?.blitz) > 0 ? Number(memberRatings.blitz) : Number(entry?.blitzRating) > 0 ? entry.blitzRating : null;
  const bulletRating = Number(memberRatings?.bullet) > 0 ? Number(memberRatings.bullet) : Number(entry?.bulletRating) > 0 ? entry.bulletRating : null;

  if (!memberId) return null;

  return (
    <section className="dashboard-section" id="chess" style={{ marginBottom: "50px" }}>
      <h3 className="section-title" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <span aria-hidden="true">⚔️</span> Chess Hub
      </h3>
      <div className="glass-panel" style={{ padding: "20px", borderRadius: "14px" }}>
        {failed && (
          <p className="chub-season-note" style={{ margin: 0 }}>
            The Chess Hub could not be reached just now, so this section is empty. Nothing here is missing from the club record.
          </p>
        )}

        {!failed && !data && (
          <div aria-busy="true">
            <div className="chub-meta-row" style={{ marginBottom: "14px" }}>
              <SkeletonBox width="104px" height="26px" borderRadius="999px" />
              <SkeletonBox width="92px" height="26px" borderRadius="999px" />
              <SkeletonBox width="88px" height="26px" borderRadius="999px" />
            </div>
            <div className="chub-hero-stats" style={{ marginBottom: "16px" }}>
              {[0, 1, 2, 3].map((tile) => (
                <div className="chub-stat" key={`chess-tile-skeleton-${tile}`}>
                  <SkeletonBox width="46px" height="27px" />
                  <SkeletonBox width="74px" height="11px" style={{ marginTop: "8px" }} />
                </div>
              ))}
            </div>
            <ListRowsSkeleton rows={4} showAvatar={false} />
          </div>
        )}

        {!failed && data && !entry && (
          <p className="chub-season-note" style={{ margin: 0 }}>
            No stored club results for this account yet. They appear here after the first club night played under a
            Chess.com handle that is attached to this profile.{" "}
            <Link className="chub-inline-link" to="/profile?tab=settings#chesscom-account">Link your Chess.com account →</Link>
          </p>
        )}

        {entry && (
          <>
            <div className="chub-meta-row" style={{ marginBottom: "14px" }}>
              {entry.username && <span className="chub-meta-chip">♟ {entry.username}</span>}
              {[["Rapid", rapidRating], ["Blitz", blitzRating], ["Bullet", bulletRating]]
                .filter(([, value]) => Number(value) > 0)
                .map(([label, value]) => (
                  <span className="chub-meta-chip" key={label}>{label} {value}</span>
                ))}
            </div>

            <div className="chub-hero-stats" style={{ marginBottom: "16px" }}>
              <div className="chub-stat">
                <span className="chub-stat-value">{entry.seasonPlace ? `#${entry.seasonPlace}` : "–"}</span>
                <span className="chub-stat-label">Season place</span>
              </div>
              <div className="chub-stat">
                <span className="chub-stat-value">{entry.played.length}</span>
                <span className="chub-stat-label">Tournaments</span>
              </div>
              <div className="chub-stat">
                <span className="chub-stat-value">{entry.wins || 0}</span>
                <span className="chub-stat-label">Wins</span>
              </div>
              <div className="chub-stat">
                <span className="chub-stat-value">{entry.points || 0}</span>
                <span className="chub-stat-label">Points</span>
              </div>
            </div>

            <div className="chub-season-table chub-chess-table" role="table" aria-label="Club nights played">
              <div className="chub-season-head" role="row">
                <span role="columnheader">#</span>
                <span role="columnheader">Tournament</span>
                <span role="columnheader">Date</span>
                <span role="columnheader">Place</span>
                <span role="columnheader">Points</span>
              </div>
              {entry.played.map((night, index) => (
                <div className="chub-season-row" role="row" key={night.slug}>
                  <span className="chub-season-place">{index + 1}</span>
                  <span className="chub-season-player">
                    <Link className="chub-player" to={`/chesshub/${night.slug}`}>{night.name}</Link>
                  </span>
                  <span className="chub-season-num">{formatDay(night.startsAt)}</span>
                  <span className="chub-season-num">{night.place ? MEDALS[night.place] || `#${night.place}` : "–"}</span>
                  <span className="chub-season-points">{night.points === null || night.points === undefined ? "–" : night.points}</span>
                </div>
              ))}
            </div>

            <p className="chub-season-note" style={{ marginTop: "12px" }}>
              Ratings are the player&apos;s current Chess.com profile ratings, not the rating played at on any night.
              Club games are unrated. <Link className="chub-player" to="/chesshub">See the whole Chess Hub</Link>.
            </p>
          </>
        )}
      </div>
    </section>
  );
};

export default ProfileChessSection;
