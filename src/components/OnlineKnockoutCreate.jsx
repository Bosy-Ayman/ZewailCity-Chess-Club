import React, { useEffect, useMemo, useState } from "react";
import { withAuthHeader } from "../utils/authHeaders";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

// How many rounds a bracket of n players needs, so the deadline fields match the event.
const roundsFor = (count) => (count < 2 ? 0 : Math.ceil(Math.log2(count)));

// Create an online knockout: pick the members, set a deadline per round, and the bracket
// is built and seeded on the server. Every entrant must have a linked Chess.com account,
// which is what makes the results arrive on their own.
const OnlineKnockoutCreate = ({ onCreated }) => {
  const [members, setMembers] = useState([]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState([]);
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("5+3 Blitz");
  const [deadlines, setDeadlines] = useState({});
  const [ratingMin, setRatingMin] = useState("");
  const [ratingMax, setRatingMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/users?limit=250`);
        const payload = await res.json().catch(() => []);
        if (!cancelled && Array.isArray(payload)) setMembers(payload);
      } catch (err) {
        if (!cancelled) setMembers([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const eligible = useMemo(() => members.filter((member) => member.chessComProfileLinked
    && String(member.chessComUsername || "").trim()), [members]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return eligible;
    return eligible.filter((member) => `${member.name || ""} ${member.chessComUsername || ""}`.toLowerCase().includes(term));
  }, [eligible, search]);

  const rounds = roundsFor(selected.length);

  const toggle = (email) => {
    setSelected((current) => (current.includes(email) ? current.filter((entry) => entry !== email) : [...current, email]));
  };

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setDone("");
    if (selected.length < 2) { setError("Pick at least two members."); return; }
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
          entrantEmails: selected,
          roundDeadlines,
          ratingBand: { min: ratingMin, max: ratingMax }
        })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "The knockout could not be created.");
      setDone(`Created: ${payload.entrants} entrants, ${payload.rounds} rounds, ${payload.byes} byes.`);
      setSelected([]);
      setTitle("");
      setDeadlines({});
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
        A single-elimination bracket played on Chess.com. Only members with a linked Chess.com account can enter,
        because that is how each result comes back on its own.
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
          <label htmlFor="ok-search">Entrants ({selected.length} selected, {eligible.length} eligible)</label>
          <input id="ok-search" type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a member or a Chess.com handle" />
          <div className="ok-picker">
            {visible.length === 0 ? (
              <p className="ok-picker-empty">No member with a linked Chess.com account matches that.</p>
            ) : visible.map((member) => {
              const on = selected.includes(member.email);
              return (
                // A button, not a checkbox: the admin form styles every input as a full
                // width field, which turned a checkbox into a bar.
                <button
                  type="button"
                  key={member.email || member.name}
                  className={`ok-picker-row${on ? " ok-picker-row--on" : ""}`}
                  aria-pressed={on}
                  onClick={() => toggle(member.email)}
                >
                  <span className="ok-picker-check" aria-hidden="true">{on ? "✓" : ""}</span>
                  <span className="ok-picker-name">{member.name}</span>
                  <span className="ok-picker-handle">{member.chessComUsername}</span>
                </button>
              );
            })}
          </div>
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
