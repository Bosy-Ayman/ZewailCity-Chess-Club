// Club nights, grouped by the season they were played in.
//
// The History page used to show one flat list of champions. This puts the seasons
// above that list: each one carries its name and dates, its top three, and the winner
// of every night it held. The older records stay where they are, below, because most
// of the club's history lives in them.
//
// It reads one endpoint and shows nothing at all when no season exists, so the page is
// exactly what it was until the first season is created.

import React, { useEffect, useState } from "react";
import { playerDisplayName, playerHandle } from "../utils/chessHubStandings";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const dayLabel = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", { day: "numeric", month: "short", year: "numeric" });
};

const rangeLabel = (season) => {
  const from = dayLabel(season?.startsOn);
  if (!from) return "";
  return season?.endsOn ? `${from} – ${dayLabel(season.endsOn)}` : `Since ${from}`;
};

const pointsLabel = (value) => (value === null || value === undefined || value === "" ? "–" : String(value));

const initialsOf = (name) => {
  const words = String(name || '').replace(/[_-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const lettered = words.filter((word) => /^[a-z]/i.test(word));
  if (lettered.length > 1) return (lettered[0][0] + lettered[1][0]).toUpperCase();
  return (lettered[0] || words[0]).slice(0, 2).toUpperCase();
};

const SeasonFace = ({ row }) => {
  const [broken, setBroken] = useState(false);
  const name = playerDisplayName(row) || '';
  const url = row.avatarUrl || '';
  if (!url || broken) {
    return <span className="season-block-face season-block-face-initials" aria-hidden="true">{initialsOf(name)}</span>;
  }
  return (
    <img
      className="season-block-face"
      src={url}
      alt=""
      loading="lazy"
      onError={() => setBroken(true)}
    />
  );
};

const SeasonHistory = () => {
  const [seasons, setSeasons] = useState([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/api/chesshub/seasons/history`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("seasons"))))
      .then((payload) => { if (alive) setSeasons(Array.isArray(payload.seasons) ? payload.seasons : []); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  // Nothing to group yet, or the read failed: the page keeps its older history and says
  // nothing about seasons rather than showing an empty frame.
  if (!seasons.length) return null;

  return (
    <section className="season-history" aria-label="Club nights by season">
      <div className="season-history-head">
        <h2 className="season-history-title">Club Nights by Season</h2>
        <p className="season-history-sub">
          Every night the club played, in the season it belongs to. A season's points start again when the next one opens.
        </p>
        {failed && <p className="season-history-note">Some seasons could not be read just now.</p>}
      </div>

      {seasons.map((season) => (
        <article className="season-block glass-panel" key={season.id || season.name}>
          <header className="season-block-head">
            <div className="season-block-id">
              <h3 className="season-block-name">{season.name}</h3>
              <span className="season-block-dates">{rangeLabel(season)}</span>
            </div>
            <div className="season-block-meta">
              {season.status === "current" && <span className="season-block-badge">In progress</span>}
              <span>{season.playerCount} {season.playerCount === 1 ? "player" : "players"}</span>
              <span>{season.tournamentCount} {season.tournamentCount === 1 ? "night" : "nights"}</span>
            </div>
          </header>

          {season.topThree?.length > 0 && (
            <div className="season-block-podium">
              {season.topThree.map((row) => (
                <div className="season-block-place" key={`${season.name}-${row.place}-${row.username || row.memberName}`}>
                  <span className="season-block-rank">{row.place}</span>
                  <SeasonFace row={row} />
                  <span className="season-block-player">
                    <span className="season-block-player-name">{playerDisplayName(row)}</span>
                    {playerHandle(row) && <span className="season-block-handle">{playerHandle(row)}</span>}
                  </span>
                  <span className="season-block-points">{pointsLabel(row.points)}<span>pts</span></span>
                </div>
              ))}
            </div>
          )}

          {season.nights?.length > 0 ? (
            <ul className="season-nights">
              {season.nights.map((night) => (
                <li className="season-night" key={night.slug}>
                  <span className="season-night-date">{dayLabel(night.startsAt)}</span>
                  <span className="season-night-name">{night.name}</span>
                  <span className="season-night-winner">
                    <span className="season-night-crown" aria-hidden="true">🏆</span>
                    <span className="season-night-winner-name">
                      {night.winner ? night.winner.name : "No standings published"}
                    </span>
                    {night.winner && (
                      <span className="season-night-points">{pointsLabel(night.winner.points)}<span className="season-night-pts">pts</span></span>
                    )}
                  </span>
                  <span className="season-night-runners">
                    {night.runnersUp?.length
                      ? night.runnersUp.map((row) => `${row.place === 2 ? "2nd" : "3rd"} ${row.name}`).join(" · ")
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="season-block-empty">No night has been played in this season yet.</p>
          )}
        </article>
      ))}
    </section>
  );
};

export default SeasonHistory;
