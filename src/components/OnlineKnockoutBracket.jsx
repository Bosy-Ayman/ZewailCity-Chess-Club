import React, { useCallback, useEffect, useState } from "react";
import { withAuthHeader } from "../utils/authHeaders";
import "./OnlineKnockout.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const formatDeadline = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

// The online half of a tournament page, and nothing more: the bracket itself is the same
// tree a campus knockout uses, rendered by the same component a few lines below it. What
// lives here is only what the online mode needs - when registration closes, drawing the
// bracket from whoever joined, and the page-open check that pulls results from Chess.com.
const OnlineKnockoutBracket = ({ tournamentId, isStaff = false }) => {
  const [bracket, setBracket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const signedIn = Boolean((localStorage.getItem("userEmail") || "").trim());

  const load = useCallback(async () => {
    if (!tournamentId) return null;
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
  // first triggers the draw, and the server refuses until the close time has passed.
  const drawBracket = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${encodeURIComponent(tournamentId)}/online/start`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" })
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload.started) {
        setNotice(`Bracket drawn: ${payload.entrants} members, ${payload.rounds} rounds.`);
        await load();
        window.location.reload();
      }
    } catch (err) {
      // Not being able to draw it is not a broken page; the note below explains why.
    }
  }, [tournamentId, load]);

  useEffect(() => {
    load().then(async (payload) => {
      if (!signedIn || !payload) return;
      if (payload.phase === "closed") { await drawBracket(); return; }
      if (payload.phase !== "running") return;
      try {
        const res = await fetch(`${API_BASE}/api/tournaments/${encodeURIComponent(tournamentId)}/online/check`, {
          method: "POST",
          headers: withAuthHeader({ "Content-Type": "application/json" })
        });
        if (!res.ok) return;
        const result = await res.json().catch(() => null);
        if (result && Array.isArray(result.resolved) && result.resolved.length) {
          setNotice(`${result.resolved.length} game${result.resolved.length === 1 ? "" : "s"} came back from Chess.com.`);
          window.location.reload();
        }
      } catch (err) {
        // A failed check is not a broken page: the bracket still shows.
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  if (error) return <p className="ok-error">{error}</p>;
  if (loading || !bracket) return null;

  return (
    <div className="ok-embed">
      {notice && <p className="ok-notice">{notice}</p>}

      {bracket.phase === "registering" && (
        <p className="ok-note">
          <strong>{bracket.entrants?.length || 0} joined so far.</strong>
          {bracket.registrationClosesAt
            ? ` Joining closes ${formatDeadline(bracket.registrationClosesAt)}, and the bracket is drawn from whoever joined.`
            : " The bracket is drawn from whoever joined when registration closes."}
        </p>
      )}

      {bracket.phase === "closed" && (
        <p className="ok-note">
          {(bracket.entrants?.length || 0) < 2
            ? `Only ${bracket.entrants?.length || 0} member${(bracket.entrants?.length || 0) === 1 ? "" : "s"} joined. A bracket needs at least two, so the organizer can extend registration or cancel this one.`
            : "Registration closed. Drawing the bracket from the members who joined…"}
          {isStaff && (bracket.entrants?.length || 0) >= 2 && (
            <button type="button" className="ok-join" onClick={drawBracket}>Draw the bracket now</button>
          )}
        </p>
      )}

      {bracket.phase === "running" && (
        <p className="ok-note">
          Played on Chess.com: each pairing opens a real game, and the result comes back on its own when a player opens this page.
        </p>
      )}
    </div>
  );
};

export default OnlineKnockoutBracket;
