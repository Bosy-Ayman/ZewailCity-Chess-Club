import React, { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Trophy, Zap, Flame, Clock } from "lucide-react";
import { formatSyncDate } from "../utils/syncDate";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import DataErrorBanner from "../components/DataErrorBanner";
import Header from "../components/Header";
import Footer from "../components/Footer";
import "./TopPlayers.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const PLATFORMS = [
  { id: "chesscom", label: "Chess.com" },
  { id: "lichess", label: "Lichess" }
];
const TIME_CONTROLS = [
  { id: "rapid", label: "Rapid", icon: <Clock size={13} aria-hidden="true" /> },
  { id: "blitz", label: "Blitz", icon: <Zap size={13} aria-hidden="true" /> },
  { id: "bullet", label: "Bullet", icon: <Flame size={13} aria-hidden="true" /> }
];
const SORTS = [
  { id: "rating", label: "Rating (high to low)" },
  { id: "name", label: "Name A–Z" },
  { id: "updated", label: "Last updated" }
];

const boardKey = (platform, timeControl) =>
  `${platform === "lichess" ? "lichess" : "chessCom"}${timeControl.charAt(0).toUpperCase()}${timeControl.slice(1)}`;

// The full ranked list behind each card on the Club Top Players section. Only members with a
// linked account for that platform appear: without a linked username there is no rating to
// rank, and inventing one would be worse than leaving them out.
export default function TopPlayers() {
  const [params, setParams] = useSearchParams();
  const platform = PLATFORMS.some((p) => p.id === params.get("platform")) ? params.get("platform") : "chesscom";
  const timeControl = TIME_CONTROLS.some((t) => t.id === params.get("time")) ? params.get("time") : "rapid";
  const sort = SORTS.some((s) => s.id === params.get("sort")) ? params.get("sort") : "rating";

  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const res = await fetch(`${API_BASE}/api/community/top-players?limit=500`);
        if (!res.ok) throw new Error(`The server answered ${res.status}.`);
        const data = await res.json();
        if (!cancelled) {
          setPayload(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  const key = boardKey(platform, timeControl);
  const rows = useMemo(() => {
    const list = Array.isArray(payload?.boards?.[key]) ? [...payload.boards[key]] : [];
    if (sort === "name") return list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    if (sort === "updated") {
      return list.sort((a, b) => {
        const aTime = a.lastSyncedAt ? new Date(a.lastSyncedAt).getTime() : 0;
        const bTime = b.lastSyncedAt ? new Date(b.lastSyncedAt).getTime() : 0;
        return bTime - aTime;
      });
    }
    return list.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
  }, [payload, key, sort]);

  const platformLabel = PLATFORMS.find((p) => p.id === platform)?.label || "Chess.com";
  const timeLabel = TIME_CONTROLS.find((t) => t.id === timeControl)?.label || "Rapid";
  const count = rows.length;

  return (
    <div className="tp-page">
      <Header />
      <main className="tp-main">
        <div className="tp-container">
          <Link to="/community" className="tp-back">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Club Top Players</span>
          </Link>

          <div className="tp-heading">
            <span className="tp-heading-icon" aria-hidden="true"><Trophy size={18} /></span>
            <div>
              <h1 className="tp-title">Top Players</h1>
              <p className="tp-subtitle">
                {loading
                  ? `Loading the ${platformLabel} ${timeLabel} ranking…`
                  : count === 0
                    ? `No linked member has a ${platformLabel} ${timeLabel} rating yet`
                    : `${count} linked member${count === 1 ? "" : "s"} ranked by ${platformLabel} ${timeLabel} rating`}
              </p>
            </div>
          </div>

          <div className="tp-filters">
            <div className="tp-filter-group" role="tablist" aria-label="Platform">
              {PLATFORMS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={platform === p.id}
                  className={`tp-tab ${platform === p.id ? "active" : ""}`}
                  onClick={() => setFilter("platform", p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="tp-filter-group" role="tablist" aria-label="Time control">
              {TIME_CONTROLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={timeControl === t.id}
                  className={`tp-tab tp-tab--tc ${timeControl === t.id ? "active" : ""}`}
                  onClick={() => setFilter("time", t.id)}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            <label className="tp-sort">
              <span>Sort</span>
              <select value={sort} onChange={(e) => setFilter("sort", e.target.value)}>
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
          </div>

          {error && <DataErrorBanner message={error.message || "Could not load the ranking."} hasCachedData={Boolean(payload)} onRetry={() => window.location.reload()} />}

          {loading && !payload ? (
            <div className="tp-empty">Loading…</div>
          ) : count === 0 ? (
            <div className="tp-empty">
              Members appear here once they link their {platformLabel} account on their profile.
            </div>
          ) : (
            <div className="tp-table-wrap">
              <table className="tp-table">
                <thead>
                  <tr>
                    <th scope="col" className="tp-col-rank">Rank</th>
                    <th scope="col">Member</th>
                    <th scope="col" className="tp-col-rating">Rating</th>
                    <th scope="col" className="tp-col-sync">Last synced</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((entry, index) => {
                    const profilePath = entry._id
                      ? `/profile?id=${encodeURIComponent(entry._id)}`
                      : (entry.name ? `/profile?name=${encodeURIComponent(entry.name)}` : null);
                    return (
                      <tr key={entry._id || `${key}-${entry.name}-${index}`}>
                        <td className="tp-col-rank">
                          <span className={`tp-rank ${index === 0 ? "tp-rank--first" : ""}`}>{index + 1}</span>
                        </td>
                        <td>
                          <div className="tp-member">
                            <img
                              src={resolveMemberAvatar(entry)}
                              alt=""
                              className="tp-avatar"
                              loading="lazy"
                              onError={(e) => {
                                if (!e.currentTarget.src.endsWith("/Icons/unknown.png")) e.currentTarget.src = "/Icons/unknown.png";
                              }}
                            />
                            <div className="tp-member-text">
                              {profilePath ? (
                                <Link to={profilePath} className="tp-member-name">{entry.name || "Club Member"}</Link>
                              ) : (
                                <span className="tp-member-name">{entry.name || "Club Member"}</span>
                              )}
                              {/* On a phone the sync column would push the rating off screen, so
                                  the date moves under the name instead of disappearing. */}
                              <span className="tp-member-sync">{formatSyncDate(entry.lastSyncedAt) || "Not synced yet"}</span>
                            </div>
                          </div>
                        </td>
                        <td className="tp-col-rating"><span className="tp-rating">{entry.rating}</span></td>
                        <td className="tp-col-sync">{formatSyncDate(entry.lastSyncedAt) || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
