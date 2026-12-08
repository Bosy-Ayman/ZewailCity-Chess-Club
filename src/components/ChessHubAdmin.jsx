import { useCallback, useEffect, useState } from "react";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import ChessHubPgnReplay from "./ChessHubPgnReplay";
import "./ChessHub.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

// Admin management for the Chess Hub: register a chess.com tournament by URL,
// review/verify the synced data, import or paste results, select a featured game
// and publish. Everything stays draft until an admin explicitly publishes.
const ChessHubAdmin = () => {
  const [tournaments, setTournaments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(null);   // { kind: 'ok'|'error', text }
  const [registerUrl, setRegisterUrl] = useState("");
  const [busy, setBusy] = useState(null);
  const [editSlug, setEditSlug] = useState(null); // which card is open for editing
  const [standingsText, setStandingsText] = useState("");
  const [featuredPgn, setFeaturedPgn] = useState("");
  const [featuredDescription, setFeaturedDescription] = useState("");
  const [candidates, setCandidates] = useState(null);

  const notify = (kind, text) => setMessage({ kind, text });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await safeFetchJson(`${API_BASE}/api/chesshub/admin`, { headers: withAuthHeader() });
      setTournaments(Array.isArray(data?.tournaments) ? data.tournaments : []);
    } catch (err) {
      notify("error", err.message || "The Chess Hub admin list could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const api = async (path, options = {}) => {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: { ...withAuthHeader(), "Content-Type": "application/json", ...(options.headers || {}) }
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || `Request failed (HTTP ${res.status})`);
    return payload;
  };

  const handleRegister = async () => {
    setBusy("register");
    setMessage(null);
    try {
      const created = await api("/api/chesshub/admin/register", {
        method: "POST",
        body: JSON.stringify({ url: registerUrl })
      });
      setRegisterUrl("");
      notify("ok", `Registered "${created.name}". Review the data, set results if needed, then publish.`);
      await load();
      setEditSlug(created.slug);
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  const handleAction = async (path, label, body = undefined) => {
    setBusy(label);
    setMessage(null);
    try {
      await api(path, body ? { method: "PUT", body: JSON.stringify(body) } : {});
      await load();
      notify("ok", "Done.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  const handleEditSave = async (tournament) => {
    setBusy(`save-${tournament.slug}`);
    try {
      await api(`/api/chesshub/admin/${tournament.slug}`, {
        method: "PUT",
        body: JSON.stringify({
          nameOverride: tournament.nameOverride ?? "",
          description: tournament.description ?? "",
          timeClassOverride: tournament.timeClassOverride ?? "",
          timeControlOverride: tournament.timeControlOverride ?? "",
          statusOverride: tournament.statusOverride ?? "",
          startsAtOverride: tournament.startsAtOverride || undefined,
          finishesAtOverride: tournament.finishesAtOverride || undefined
        })
      });
      await load();
      notify("ok", "Saved. Overrides win over future syncs.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  const handleStandings = async (tournament) => {
    setBusy(`standings-${tournament.slug}`);
    try {
      await api(`/api/chesshub/admin/${tournament.slug}/results`, {
        method: "PUT",
        body: JSON.stringify({ standingsText, replaceManual: true })
      });
      setStandingsText("");
      await load();
      notify("ok", "Results saved and linked to members where usernames matched.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  const handleCandidates = async (tournament) => {
    setBusy(`candidates-${tournament.slug}`);
    setMessage(null);
    try {
      const data = await api(`/api/chesshub/admin/${tournament.slug}/game-candidates`);
      setCandidates({ slug: tournament.slug, list: data.candidates || [] });
      if ((data.candidates || []).length === 0) {
        notify("ok", "No games found in linked members' public archives for this tournament — you can still paste a PGN below.");
      }
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  const handleFeatured = async (tournament, game = null) => {
    setBusy(game ? `feature-${game.url}` : `feature-${tournament.slug}`);
    try {
      await api(`/api/chesshub/admin/${tournament.slug}/featured-game`, {
        method: "PUT",
        body: JSON.stringify({
          pgn: game?.pgn || featuredPgn,
          description: game?.description || featuredDescription,
          url: game?.url || ""
        })
      });
      setFeaturedPgn("");
      setFeaturedDescription("");
      setCandidates(null);
      await load();
      notify("ok", "Featured game saved.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="chub-admin-wrap">
      <div className="chub-admin-card">
        <h4>♟️ Register a Chess.com tournament</h4>
        <div className="chub-admin-row">
          <input
            className="chub-admin-input"
            placeholder="https://www.chess.com/tournament/live/arena/..."
            value={registerUrl}
            onChange={(e) => setRegisterUrl(e.target.value)}
          />
          <button type="button" className="chub-admin-btn" onClick={handleRegister} disabled={busy === "register" || !registerUrl.trim()}>
            {busy === "register" ? "Fetching…" : "Fetch & Register"}
          </button>
        </div>
        <p style={{ margin: 0, opacity: 0.7, fontSize: "0.82rem" }}>
          The system pulls name, dates, time control and status from the official public API. Nothing is visible to members until you publish.
        </p>
      </div>

      {message && (
        <div className={message.kind === "ok" ? "chub-empty" : "chub-error"} style={{ padding: 12 }}>
          {message.text}
        </div>
      )}

      <div className="chub-admin-card">
        <h4>🏆 Registered tournaments ({tournaments.length})</h4>
        {loading && <p>Loading…</p>}
        {!loading && message?.kind !== "error" && tournaments.length === 0 && <p style={{ opacity: 0.7 }}>Nothing registered yet.</p>}
        {tournaments.map((tournament) => (
          <div className="chub-admin-list-item" key={tournament.slug}>
            <div className="chub-admin-list-head">
              <strong>{tournament.name}</strong>
              <span className={`chub-status-pill chub-status-${tournament.status}`}>{tournament.status}</span>
              {!tournament.published && <span className="chub-unpublished-tag">Draft</span>}
              {tournament.syncError && <span style={{ color: "#fca5a5", fontSize: "0.78rem" }}>sync issue</span>}
            </div>
            <div style={{ opacity: 0.75, fontSize: "0.82rem", marginTop: 4 }}>
              {tournament.timeClass || "?"} · results rows: {tournament.results?.length || 0} · featured: {tournament.featuredGame ? "yes" : "no"}
            </div>
            <div className="chub-admin-row" style={{ marginTop: 10 }}>
              <button type="button" className="chub-admin-btn secondary" onClick={() => { setEditSlug(editSlug === tournament.slug ? null : tournament.slug); setCandidates(null); }}>
                {editSlug === tournament.slug ? "Close" : "Review & Edit"}
              </button>
              <button
                type="button"
                className="chub-admin-btn"
                onClick={() => handleAction(`/api/chesshub/admin/${tournament.slug}/publish`, `publish-${tournament.slug}`, { published: !tournament.published })}
                disabled={busy === `publish-${tournament.slug}`}
              >
                {busy === `publish-${tournament.slug}` ? "…" : (tournament.published ? "Unpublish" : "Publish")}
              </button>
              <a className="chub-link-btn" href={tournament.chessComUrl} target="_blank" rel="noopener noreferrer" style={{ padding: "8px 12px" }}>
                Chess.com ↗
              </a>
            </div>

            {editSlug === tournament.slug && (
              <div>
                <div className="chub-admin-row">
                  <input className="chub-admin-input" placeholder="Display name override"
                    value={tournament.nameOverride ?? ""}
                    onChange={(e) => setTournaments((list) => list.map((t) => t.slug === tournament.slug ? { ...t, nameOverride: e.target.value } : t))} />
                  <input className="chub-admin-input" style={{ flexBasis: 130 }} placeholder="Time class (blitz/rapid/bullet…)"
                    value={tournament.timeClassOverride ?? ""}
                    onChange={(e) => setTournaments((list) => list.map((t) => t.slug === tournament.slug ? { ...t, timeClassOverride: e.target.value } : t))} />
                  <button type="button" className="chub-admin-btn" onClick={() => handleEditSave(tournament)} disabled={busy === `save-${tournament.slug}`}>
                    {busy === `save-${tournament.slug}` ? "Saving…" : "Save"}
                  </button>
                </div>
                <textarea
                  className="chub-admin-textarea"
                  style={{ minHeight: 64, fontFamily: "inherit" }}
                  placeholder="Announcement/description (optional)"
                  value={tournament.description ?? ""}
                  onChange={(e) => setTournaments((list) => list.map((t) => t.slug === tournament.slug ? { ...t, description: e.target.value } : t))}
                />
                <textarea
                  className="chub-admin-textarea"
                  placeholder={"Standings, one per line:\n1. username 12.5\n2 - another_user 11"}
                  value={standingsText}
                  onChange={(e) => setStandingsText(e.target.value)}
                />
                <div className="chub-admin-row">
                  <button type="button" className="chub-admin-btn" onClick={() => handleStandings(tournament)} disabled={busy === `standings-${tournament.slug}` || !standingsText.trim()}>
                    {busy === `standings-${tournament.slug}` ? "Saving…" : "Save results"}
                  </button>
                  <button type="button" className="chub-admin-btn secondary" onClick={() => handleCandidates(tournament)} disabled={busy === `candidates-${tournament.slug}`}>
                    {busy === `candidates-${tournament.slug}` ? "Searching member games…" : "Find tournament games"}
                  </button>
                </div>

                {candidates?.slug === tournament.slug && (
                  <div>
                    <h4 style={{ margin: "14px 0 4px" }}>Candidate games</h4>
                    {candidates.list.length === 0 && <p style={{ opacity: 0.7 }}>No candidate games found.</p>}
                    {candidates.list.slice(0, 20).map((game) => (
                      <div className="chub-candidate-item" key={game.url || `${game.white}-${game.black}-${game.endTime}`}>
                        <strong>{game.white} vs {game.black}</strong>
                        <span style={{ opacity: 0.7 }}>{game.result}</span>
                        <button
                          type="button"
                          className="chub-admin-btn secondary"
                          style={{ marginLeft: "auto" }}
                          onClick={() => handleFeatured(tournament, { ...game, description: featuredDescription })}
                          disabled={busy === `feature-${game.url}`}
                        >
                          Feature ⭐
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ marginTop: 12 }}>
                  <h4 style={{ margin: "10px 0 4px" }}>Featured game (manual)</h4>
                  <textarea className="chub-admin-textarea" placeholder="Paste the full game PGN here" value={featuredPgn} onChange={(e) => setFeaturedPgn(e.target.value)} />
                  <textarea className="chub-admin-textarea" style={{ fontFamily: "inherit" }} placeholder="Why was this game featured? (shown under the replay)" value={featuredDescription} onChange={(e) => setFeaturedDescription(e.target.value)} />
                  <div className="chub-admin-row">
                    <button type="button" className="chub-admin-btn" onClick={() => handleFeatured(tournament)} disabled={busy === `feature-${tournament.slug}` || !featuredPgn.trim()}>
                      {busy === `feature-${tournament.slug}` ? "Saving…" : "Save featured game"}
                    </button>
                    {tournament.featuredGame && (
                      <button type="button" className="chub-admin-btn secondary" onClick={() => handleAction(`/api/chesshub/admin/${tournament.slug}/featured-game`, `clear-${tournament.slug}`, { clearFeaturedGame: true })}>
                        Remove current
                      </button>
                    )}
                  </div>
                  {tournament.featuredGame?.pgn && (
                    <ChessHubPgnReplay
                      compact
                      pgn={tournament.featuredGame.pgn}
                      white={tournament.featuredGame.white}
                      black={tournament.featuredGame.black}
                      result={tournament.featuredGame.result}
                      description={`${tournament.featuredGame.description || ""}${tournament.published ? "" : " — DRAFT: not yet public"}`}
                      sourceUrl={tournament.featuredGame.url}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default ChessHubAdmin;
