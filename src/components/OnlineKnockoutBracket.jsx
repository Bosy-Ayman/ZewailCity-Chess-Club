import React, { useCallback, useEffect, useMemo, useState } from "react";
import { withAuthHeader } from "../utils/authHeaders";
import "./OnlineKnockout.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const formatDeadline = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

const STATE_LABELS = {
  open: "Waiting for the game",
  "waiting-organizer": "Waiting on the organizer",
  decided: "Decided"
};

const Side = ({ side }) => {
  // A bye or an undecided slot is not a person: there is nobody to open a game against.
  const isPlaceholder = !side.name || ["BYE", "TBD"].includes(String(side.name).toUpperCase());
  return (
    <span className="ok-side">
      <span className="ok-side-name">{side.name || "TBD"}</span>
      {isPlaceholder ? null : side.playLink ? (
        <a className="ok-play" href={side.playLink} target="_blank" rel="noopener noreferrer">
          Play
        </a>
      ) : (
        <span className="ok-play ok-play--unavailable" title="No linked Chess.com account">No account</span>
      )}
    </span>
  );
};

const Pairing = ({ match, canEnterResults, onManualResult }) => (
  <div className={`ok-pairing ok-pairing--${match.state}`}>
    <div className="ok-pairing-head">
      <span className="ok-pairing-code">{match.matchCode || `Round ${match.round}`}</span>
      <span className={`ok-state ok-state--${match.state}`}>{STATE_LABELS[match.state] || match.state}</span>
      {match.deadline && <span className="ok-deadline">by {formatDeadline(match.deadline)}</span>}
    </div>
    <div className="ok-sides">
      <Side side={match.white} />
      <span className="ok-vs">vs</span>
      <Side side={match.black} />
    </div>
    {match.state === "decided" ? (
      <p className="ok-result">
        {match.result}
        {match.resultSource === "auto" && <span className="ok-result-tag">from Chess.com</span>}
        {match.gameUrl && (
          <a className="ok-result-link" href={match.gameUrl} target="_blank" rel="noopener noreferrer">game</a>
        )}
      </p>
    ) : canEnterResults ? (
      <div className="ok-manual">
        <button type="button" onClick={() => onManualResult(match, "1-0")}>{match.white.name || "White"} won</button>
        <button type="button" onClick={() => onManualResult(match, "0-1")}>{match.black.name || "Black"} won</button>
        <button type="button" onClick={() => onManualResult(match, "1/2-1/2")}>Draw</button>
      </div>
    ) : null}
  </div>
);

const OnlineKnockoutBracket = ({ tournamentId, isStaff = false, onUpdated }) => {
  const [bracket, setBracket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const signedIn = Boolean((localStorage.getItem("userEmail") || "").trim());

  const load = useCallback(async () => {
    if (!tournamentId) { setError("No tournament was named."); setLoading(false); return; }
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${encodeURIComponent(tournamentId)}/online`);
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "This bracket could not be loaded.");
      setBracket(payload);
      setError("");
      return payload;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [tournamentId]);

  // Drawing the bracket is the page's job once registration has closed: whoever opens it
  // first triggers the draw, the server refuses until the close time has actually passed.
  const drawBracket = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${encodeURIComponent(tournamentId)}/online/start`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" })
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload.started) {
        setNotice(`The bracket is drawn: ${payload.entrants} members, ${payload.rounds} rounds.`);
        await load();
      }
      // Fewer than two joined is not an error state: the closed view says so plainly and
      // leaves the organizer the choice to extend or cancel.
    } catch (err) {
      // Not being able to draw it is not a broken page; the note below explains why.
    }
  }, [tournamentId, load]);

  // One check per page open, for a signed-in member: the bracket asks Chess.com whether
  // any pairing has been played, and reloads if something came back.
  useEffect(() => {
    load().then(async (payload) => {
      if (!signedIn || !tournamentId) return;
      try {
        const res = await fetch(`${API_BASE}/api/tournaments/${encodeURIComponent(tournamentId)}/online/check`, {
          method: "POST",
          headers: withAuthHeader({ "Content-Type": "application/json" })
        });
        if (!res.ok) return;
        const payload = await res.json().catch(() => null);
        if (payload && Array.isArray(payload.resolved) && payload.resolved.length) {
          setNotice(`${payload.resolved.length} game${payload.resolved.length === 1 ? "" : "s"} came back from Chess.com.`);
          await load();
        }
      } catch (err) {
        // A failed check is not a broken page: the bracket still shows.
      }
      if (signedIn && payload && payload.phase === "closed") await drawBracket();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const byRound = useMemo(() => {
    const groups = new Map();
    for (const match of bracket?.matches || []) {
      if (!groups.has(match.round)) groups.set(match.round, []);
      groups.get(match.round).push(match);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [bracket]);

  // A result typed by the organizer, for the game Chess.com never sees. Its own route,
  // so a manual entry cannot overwrite the bracket the way a whole-array save would.
  const onManualResult = async (match, result) => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${encodeURIComponent(tournamentId)}/online/result`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ matchCode: match.matchCode, result })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "The result could not be saved.");
      setNotice("Result saved by hand.");
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="ok-embed">
      {loading ? (
        <p className="ok-note">Loading the bracket…</p>
      ) : error ? (
        <p className="ok-error">{error}</p>
      ) : !bracket ? null : (
        <>
          <p className="ok-note">
            Every pairing is a real game on Chess.com. The result comes back on its own when one of you opens this page.
          </p>
          {notice && <p className="ok-notice">{notice}</p>}

          {bracket.phase === "registering" && (
            <section className="ok-round">
              <h3 className="ok-round-title">Registration open</h3>
              <p className="ok-note">
                {bracket.entrants?.length || 0} joined so far.
                {bracket.registrationClosesAt
                  ? ` Joining closes ${formatDeadline(bracket.registrationClosesAt)}, and the bracket is drawn from whoever joined.`
                  : " The bracket is drawn from whoever joined when registration closes."}
              </p>
            </section>
          )}

          {bracket.phase === "closed" && (
            <section className="ok-round">
              <h3 className="ok-round-title">Registration closed</h3>
              <p className="ok-note">
                {(bracket.entrants?.length || 0) < 2
                  ? `Only ${bracket.entrants?.length || 0} member${(bracket.entrants?.length || 0) === 1 ? "" : "s"} joined. A bracket needs at least two, so the organizer can extend registration or cancel this one.`
                  : "Drawing the bracket from the members who joined…"}
              </p>
              {isStaff && (
                <button type="button" className="ok-join" onClick={drawBracket}>Draw the bracket now</button>
              )}
            </section>
          )}

          {bracket.phase === "running" && byRound.map(([round, matches]) => (
            <section className="ok-round" key={round}>
              <h3 className="ok-round-title">
                Round {round}
                {matches[0]?.deadline && <span className="ok-round-deadline">deadline {formatDeadline(matches[0].deadline)}</span>}
              </h3>
              <div className="ok-round-list">
                {matches.map((match) => (
                  <Pairing
                    key={match.id || match.matchCode}
                    match={match}
                    canEnterResults={isStaff}
                    onManualResult={onManualResult}
                  />
                ))}
              </div>
            </section>
          ))}

          <p className="ok-note ok-footnote">
            A pairing with no game by its deadline is not a loss: it waits for the organizer to enter the result.
          </p>
        </>
      )}
    </div>
  );
};

export default OnlineKnockoutBracket;
