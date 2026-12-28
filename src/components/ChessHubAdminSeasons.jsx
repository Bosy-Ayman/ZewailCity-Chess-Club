// Seasons, in the Chess Nights admin panel.
//
// Reading is harmless: the panel shows the current season and, if you press nothing, it
// only computes what closing it would produce. Closing is two presses - the first opens
// the confirmation, which names the season, its three winners and the season that opens
// next; only the second writes.

import { useCallback, useEffect, useState } from "react";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import { playerDisplayName } from "../utils/chessHubStandings";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const dayLabel = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", { day: "numeric", month: "short", year: "numeric" });
};

const ChessHubAdminSeasons = () => {
  const [state, setState] = useState({ loading: true, seasons: [], current: null, preview: null });
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [startName, setStartName] = useState("Fall 2026");
  const [startDate, setStartDate] = useState("2026-10-08");
  const [nextName, setNextName] = useState("");

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true }));
    try {
      const data = await safeFetchJson(`${API_BASE}/api/chesshub/admin/seasons`, { headers: withAuthHeader() });
      setState({
        loading: false,
        seasons: Array.isArray(data?.seasons) ? data.seasons : [],
        current: data?.current || null,
        preview: data?.preview || null
      });
      setNextName((prev) => prev || data?.preview?.nextName || "");
    } catch (err) {
      setState({ loading: false, seasons: [], current: null, preview: null });
      setMessage({ kind: "error", text: err.message || "The seasons could not be loaded." });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const post = async (path, body) => {
    const response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify(body || {})
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "That did not go through.");
    return payload;
  };

  const handleStart = async () => {
    setBusy("start");
    setMessage(null);
    try {
      await post("/api/chesshub/admin/seasons/start", { name: startName.trim(), startsOn: startDate });
      setMessage({ kind: "ok", text: `${startName.trim()} is now the current season.` });
      await load();
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const handleClose = async () => {
    setBusy("close");
    setMessage(null);
    try {
      const result = await post("/api/chesshub/admin/seasons/close", { nextName: nextName.trim() });
      setMessage({ kind: "ok", text: `${result?.closed?.name || "The season"} is closed and ${result?.next?.name || nextName} is open.` });
      setConfirming(false);
      setNextName("");
      await load();
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const { loading, current, preview } = state;
  const top = preview?.topThree || [];

  return (
    <div className="chub-admin-card">
      <h4>🗓️ Seasons</h4>

      {loading && <p className="chub-admin-hint">Loading the season…</p>}

      {!loading && !current && (
        <>
          <p className="chub-admin-hint">
            No season yet. Starting one gives the table a name and a start date. It writes one record and touches
            nothing else: no tournament, no club game, no member.
          </p>
          <div className="chub-admin-row">
            <input className="chub-admin-input" value={startName} onChange={(e) => setStartName(e.target.value)} placeholder="Fall 2026" />
            <input className="chub-admin-input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <button type="button" className="chub-admin-btn" onClick={handleStart} disabled={busy === "start" || !startName.trim() || !startDate}>
              {busy === "start" ? "Starting…" : `Start ${startName.trim() || "the season"}`}
            </button>
          </div>
        </>
      )}

      {!loading && current && (
        <>
          <p className="chub-admin-hint">
            <strong>{current.name}</strong> has been the current season since {dayLabel(current.startsOn)}.
            {" "}
            {preview ? `${preview.tournamentCount} ${preview.tournamentCount === 1 ? "night" : "nights"}, ${preview.playerCount} ${preview.playerCount === 1 ? "player" : "players"}.` : ""}
          </p>

          {top.length > 0 && (
            <ol className="chub-admin-season-top">
              {top.map((row) => (
                <li key={`${row.place}-${row.username || row.memberName}`}>
                  <span className="chub-admin-season-place">{row.place}</span>
                  <span className="chub-admin-season-name">{playerDisplayName(row)}</span>
                  <span className="chub-admin-season-points">{row.points} pts</span>
                </li>
              ))}
            </ol>
          )}

          {!confirming && (
            <div className="chub-admin-row">
              <button type="button" className="chub-admin-btn" onClick={() => setConfirming(true)} disabled={busy === "close"}>
                Close {current.name} and start {preview?.nextName || "the next season"}
              </button>
            </div>
          )}

          {confirming && (
            <div className="chub-admin-confirm">
              <p className="chub-admin-confirm-title">Close {current.name}?</p>
              <p className="chub-admin-hint">
                This freezes the three above as {current.name}'s winners, ends the season today, and opens the next
                one with its own table starting from zero. It cannot be undone from here.
              </p>
              <div className="chub-admin-row">
                <label className="chub-admin-confirm-label" htmlFor="chub-next-season">Next season</label>
                <input
                  id="chub-next-season"
                  className="chub-admin-input"
                  value={nextName}
                  onChange={(e) => setNextName(e.target.value)}
                  placeholder={preview?.nextName || "Spring 2027"}
                />
              </div>
              <div className="chub-admin-row">
                <button type="button" className="chub-admin-btn chub-admin-btn-danger" onClick={handleClose} disabled={busy === "close" || !nextName.trim()}>
                  {busy === "close" ? "Closing…" : `Yes, close ${current.name}`}
                </button>
                <button type="button" className="chub-admin-btn chub-admin-btn-quiet" onClick={() => setConfirming(false)} disabled={busy === "close"}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {message && (
        <p className={message.kind === "ok" ? "chub-admin-ok" : "chub-admin-error"}>{message.text}</p>
      )}
    </div>
  );
};

export default ChessHubAdminSeasons;
