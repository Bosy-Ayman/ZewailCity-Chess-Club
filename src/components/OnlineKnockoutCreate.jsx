import React, { useState } from "react";
import { withAuthHeader } from "../utils/authHeaders";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

// Create an online knockout: name it, set when registration closes and a deadline per
// round. Nobody is picked here: members join themselves through the Join button, and the
// bracket is drawn from whoever joined when registration closes.
const OnlineKnockoutCreate = ({ onCreated }) => {
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("5+3 Blitz");
  const [closesAt, setClosesAt] = useState("");
  const [deadlines, setDeadlines] = useState({});
  const [ratingMin, setRatingMin] = useState("");
  const [ratingMax, setRatingMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  // The bracket is drawn from whoever joined, so the round count is not known here: the
  // deadline fields cover up to a sixteen-player bracket.
  const rounds = 4;

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setDone("");
    if (!closesAt) { setError("Set when registration closes: that is when the bracket is drawn."); return; }
    setBusy(true);
    try {
      const roundDeadlines = Object.entries(deadlines)
        .filter(([, value]) => value)
        .map(([round, value]) => ({ round: Number(round), deadline: new Date(value).toISOString() }));
      const res = await fetch(`${API_BASE}/api/tournaments/online-knockout`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: title.trim() || "Online Knockout",
          time,
          registrationClosesAt: new Date(closesAt).toISOString(),
          roundDeadlines,
          ratingBand: { min: ratingMin, max: ratingMax }
        })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "The knockout could not be created.");
      setDone("Created. Members can join until registration closes; the bracket is drawn from whoever joined.");
      setTitle("");
      setDeadlines({});
      setClosesAt("");
      if (onCreated) onCreated(payload.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-card" style={{ marginBottom: "24px" }}>
      <h2>Create an Online Knockout</h2>
      <p style={{ color: "#a4aec0", fontSize: "0.9rem", maxWidth: "70ch" }}>
        A single-elimination bracket played on Chess.com. Members join themselves; the Join button decides who is
        eligible (a linked Chess.com account, and the rating band if you set one). The bracket is drawn when
        registration closes, from whoever joined.
      </p>
      <form onSubmit={submit} className="admin-form">
        <div className="form-row">
          <div className="form-group">
            <label htmlFor="ok-title">Name *</label>
            <input id="ok-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Winter Online Knockout" required />
          </div>
          <div className="form-group">
            <label htmlFor="ok-time">Time control</label>
            <input id="ok-time" type="text" value={time} onChange={(e) => setTime(e.target.value)} placeholder="5+3 Blitz" />
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label htmlFor="ok-min">Minimum Chess.com rating (optional)</label>
            <input id="ok-min" type="number" min="0" value={ratingMin} onChange={(e) => setRatingMin(e.target.value)} placeholder="No minimum" />
          </div>
          <div className="form-group">
            <label htmlFor="ok-max">Maximum Chess.com rating (optional)</label>
            <input id="ok-max" type="number" min="0" value={ratingMax} onChange={(e) => setRatingMax(e.target.value)} placeholder="No maximum" />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="ok-closes">Registration closes *</label>
          <input
            id="ok-closes"
            type="datetime-local"
            value={closesAt}
            onChange={(e) => setClosesAt(e.target.value)}
            required
          />
          <small style={{ color: "#a4aec0", fontSize: "0.82rem", marginTop: "6px", display: "block" }}>
            Members join themselves through the normal Join button until this moment. The bracket is drawn
            from whoever joined, so there is nobody to pick here.
          </small>
        </div>

        {rounds > 0 && (
          <div className="form-row">
            {Array.from({ length: rounds }, (_, index) => index + 1).map((round) => (
              <div className="form-group" key={round}>
                <label htmlFor={`ok-round-${round}`}>Round {round} deadline</label>
                <input
                  id={`ok-round-${round}`}
                  type="datetime-local"
                  value={deadlines[round] || ""}
                  onChange={(e) => setDeadlines((current) => ({ ...current, [round]: e.target.value }))}
                />
              </div>
            ))}
          </div>
        )}

        {error && <p style={{ color: "#ff8b8b" }}>{error}</p>}
        {done && <p style={{ color: "#7ee2a8" }}>{done}</p>}

        <button type="submit" disabled={busy} className="submit-btn">
          {busy ? "Creating…" : "Create the knockout"}
        </button>
      </form>
    </div>
  );
};

export default OnlineKnockoutCreate;
