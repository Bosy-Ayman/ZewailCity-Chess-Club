import { useCallback, useEffect, useState } from "react";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import ChessHubPgnReplay from "./ChessHubPgnReplay";
import ChessHubMemberUsernameCard from "./ChessHubMemberUsernameCard";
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
  // Fetched-from-Chess.com draft. It is a proposal only: nothing is saved until
  // the admin presses "Save results", and nothing is published from here.
  const [fetchedDraft, setFetchedDraft] = useState(null); // { slug, draft, ... }
  const [featuredPgn, setFeaturedPgn] = useState("");
  const [featuredDescription, setFeaturedDescription] = useState("");
  const [candidates, setCandidates] = useState(null);
  // --- Automatic discovery ---------------------------------------------------
  // Discovered candidates are proposals, never published tournaments. Nothing
  // here can make a tournament public: approving registers it as a draft exactly
  // like the manual form above, and publishing is still a separate decision.
  const [discovery, setDiscovery] = useState({ candidates: [], scan: null });
  const [discoveryStatus, setDiscoveryStatus] = useState("pending");
  const [discoveryLoading, setDiscoveryLoading] = useState(true);
  const [discoveryMessage, setDiscoveryMessage] = useState(null);

  const notify = (kind, text) => setMessage({ kind, text });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await safeFetchJson(`${API_BASE}/api/chesshub/admin`, { headers: withAuthHeader() });
      setTournaments(Array.isArray(data?.tournaments) ? data.tournaments : []);
    } catch (err) {
      notify("error", err.message || "The Chess Nights admin list could not be loaded.");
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

  const handleFetchResults = async (tournament) => {
    setBusy(`fetch-results-${tournament.slug}`);
    try {
      const data = await api(`/api/chesshub/admin/${tournament.slug}/fetch-results`);
      const draft = data.draft || {};
      // Never overwrite standings the admin already edited without confirmation.
      const hasManual = Boolean(data.hasExistingManualResults) || Boolean(standingsText.trim());
      if (hasManual) {
        const confirmed = window.confirm(
          "This tournament already has standings written by an admin.\n\n" +
          "Replace them with the results fetched from Chess.com? Your current rows stay editable until you press Save results."
        );
        if (!confirmed) {
          setBusy(null);
          return;
        }
      }
      setFetchedDraft({ slug: tournament.slug, ...data });
      setStandingsText(draft.standingsText || "");
      if (!draft.standingsAvailable) {
        notify("error", "Chess.com does not publish standings for this tournament. Nothing was replaced.");
      } else if (draft.completeness === "partial") {
        notify("ok", "Fetched a partial draft. Review it, then save.");
      } else {
        notify("ok", "Fetched standings. Review and edit them, then press Save results.");
      }
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  // Drains the historical results backlog in bounded batches. Only fills autoResults;
  // approval and publishing remain manual actions.
  const handleBackfillResults = async () => {
    setBusy("results-backfill");
    try {
      const data = await api("/api/chesshub/admin/results-backfill", { method: "POST", body: JSON.stringify({}) });
      const s = data.summary || {};
      await load();
      if (s.processed === 0) {
        notify("ok", "Results are already synchronized for every registered tournament.");
      } else {
        notify(
          "ok",
          `Results backfill: ${s.synced} synced, ${s.partial} partial, ${s.failed} failed` +
          ` (${s.processed} processed, ${s.deferred} deferred to the next run).`
        );
      }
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
      setCandidates({ slug: tournament.slug, list: data.candidates || [], diagnostics: data.diagnostics || null });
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
      await load();
      // Reload the list rather than clearing it: replacing the featured game should be one
      // more press on the next row, not a trip back to "Find tournament games". The saved
      // game stays visible in the featured card below, and the toast confirms the save.
      if (game?.url) {
        try {
          const data = await api(`/api/chesshub/admin/${tournament.slug}/game-candidates`);
          setCandidates({ slug: tournament.slug, list: data.candidates || [], diagnostics: data.diagnostics || null });
        } catch (_) {
          setCandidates(null);
        }
      } else {
        setCandidates(null);
      }
      notify("ok", "Featured game saved.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  const loadDiscovery = useCallback(async (status = discoveryStatus) => {
    setDiscoveryLoading(true);
    try {
      const data = await safeFetchJson(`${API_BASE}/api/chesshub/admin/candidates?status=${encodeURIComponent(status)}`, { headers: withAuthHeader() });
      setDiscovery({
        candidates: Array.isArray(data?.candidates) ? data.candidates : [],
        scan: data?.scan || null
      });
    } catch (err) {
      setDiscoveryMessage({ kind: "error", text: err.message || "Discovered candidates could not be loaded." });
    } finally {
      setDiscoveryLoading(false);
    }
  }, [discoveryStatus]);

  useEffect(() => { loadDiscovery(discoveryStatus); }, [discoveryStatus, loadDiscovery]);

  const reviewCandidate = async (candidate, decision) => {
    const label = `${decision}-${candidate.slug}`;
    setBusy(label);
    setDiscoveryMessage(null);
    try {
      const payload = decision === "approve"
        ? await api(`/api/chesshub/admin/candidates/${encodeURIComponent(candidate.slug)}/approve`, { method: "PUT", body: JSON.stringify({}) }).then(() => true)
        : await api(`/api/chesshub/admin/candidates/${encodeURIComponent(candidate.slug)}/reject`, { method: "PUT", body: JSON.stringify({}) }).then(() => false);
      if (payload) {
        setDiscoveryMessage({ kind: "ok", text: `Approved. "${candidate.name || candidate.slug}" was registered as a draft — review it below, then publish when ready.` });
        await load();
      } else {
        setDiscoveryMessage({ kind: "ok", text: `Rejected "${candidate.name || candidate.slug}". No tournament was created.` });
      }
      await loadDiscovery(discoveryStatus);
    } catch (err) {
      setDiscoveryMessage({ kind: "error", text: err.message });
      await loadDiscovery(discoveryStatus);
    } finally {
      setBusy(null);
    }
  };

  const runDiscovery = async () => {
    setBusy("discovery-run");
    setDiscoveryMessage(null);
    try {
      const payload = await api("/api/chesshub/admin/discovery/run", { method: "POST", body: JSON.stringify({}) });
      const summary = payload?.summary || {};
      setDiscoveryMessage({
        kind: "ok",
        text: `Scan finished: ${summary.members?.total ?? 0} club members, ${summary.scan?.scanned ?? 0} accounts scanned, ${summary.archives?.discovered ?? 0} from archives, ${summary.evaluate?.enriched ?? 0} checked.`
      });
      await loadDiscovery(discoveryStatus);
    } catch (err) {
      setDiscoveryMessage({ kind: "error", text: err.message });
    } finally {
      setBusy(null);
    }
  };

  const discoveryScan = discovery.scan;
// Seasons: the one place a season begins and ends.
//
// A season is a stored record with a name, a start date and an end date, and every
// tournament belongs to the season whose dates contain the night it was played. So
// closing a season is one write: the old record gets its end date and its top three
// frozen, and the next season starts with its own start date, at zero.
const ChessHubSeasonsCard = () => {
  const [seasons, setSeasons] = useState({ current: null, past: [], loading: true, error: "" });
  // Closing a season: the next one starts the day she closes it, unless she picks another day.
  const [nextName, setNextName] = useState("");
  const [nextStart, setNextStart] = useState(() => new Date().toISOString().slice(0, 10));
  // Recording the first season: the name the club is in and the day it started.
  const [openName, setOpenName] = useState("");
  const [openStart, setOpenStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [openStartTouched, setOpenStartTouched] = useState(false);
  const [openConfirming, setOpenConfirming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);   // { kind: "ok" | "error", text }
  const [closed, setClosed] = useState(null);     // the close response, kept so she can check the freeze

  const loadSeasons = useCallback(async () => {
    try {
      // A staff read, so it is never answered from the public page cache: after a close the
      // card has to show the season that is running now, not the one from a minute ago.
      const payload = await safeFetchJson(`${API_BASE}/api/chesshub`, { cache: "no-store" });
      setSeasons({
        current: payload?.currentSeason || null,
        past: (payload?.seasons || []).filter((season) => season.status === "past"),
        loading: false,
        error: ""
      });
      // With no season recorded, the season starts where the table starts: the first night the
      // Hub counts. That is the one default that keeps the table exactly as it looks now.
      if (!openStartTouched) {
        const first = (payload?.completed || [])
          .map((tournament) => new Date(tournament?.startsAt || tournament?.finishesAt || 0).getTime())
          .filter((time) => Number.isFinite(time) && time > 0)
          .sort((a, b) => a - b)[0];
        if (first) setOpenStart(new Date(first).toISOString().slice(0, 10));
      }
    } catch (err) {
      setSeasons({ current: null, past: [], loading: false, error: err.message || "The seasons could not be loaded." });
    }
  }, [openStartTouched]);

  useEffect(() => { loadSeasons(); }, [loadSeasons]);

  const dateLabel = (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  };

  const post = async (path, body) => {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { ...withAuthHeader(), "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || `Request failed (HTTP ${res.status})`);
    return payload;
  };

  const openSeason = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const payload = await post("/api/chesshub/admin/seasons/open", { name: openName.trim(), startsOn: openStart });
      setOpenConfirming(false);
      setMessage({ kind: "ok", text: payload.note || "Done." });
      if (payload?.season) {
        setSeasons((prev) => ({ current: payload.season, past: prev.past || [], loading: false, error: "" }));
      }
      await loadSeasons();
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const closeSeason = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const payload = await post("/api/chesshub/admin/seasons/close", { nextName: nextName.trim(), startsOn: nextStart });
      setClosed(payload);
      setConfirming(false);
      setNextName("");
      setMessage({ kind: "ok", text: payload.note || "Done." });
      // The answer carries both records, so the card flips at once instead of waiting for a
      // read that may still be cached.
      if (payload?.next) {
        setSeasons((prev) => ({
          current: payload.next,
          past: [payload.closed, ...(prev.past || []).filter((season) => season.id !== payload.closed?.id)],
          loading: false,
          error: ""
        }));
      }
      await loadSeasons();
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const canClose = Boolean(seasons.current) && nextName.trim().length >= 3 && !busy;
  const canOpen = !seasons.current && openName.trim().length >= 3 && !busy;

  return (
    <div className="chub-admin-card chub-seasons-card">
      <h4>🗓️ Seasons</h4>
      {seasons.loading ? (
        <p style={{ margin: 0, opacity: 0.7, fontSize: "0.82rem" }}>Reading the seasons…</p>
      ) : seasons.error ? (
        <p style={{ margin: 0, opacity: 0.8, fontSize: "0.82rem" }}>{seasons.error}</p>
      ) : (
        <>
          <div className="chub-season-current">
            <div>
              <span className="chub-season-current-label">Season in progress</span>
              <strong className="chub-season-current-name">
                {seasons.current ? seasons.current.name : "No season recorded yet"}
              </strong>
              <span className="chub-season-current-dates">
                {seasons.current
                  ? `From ${dateLabel(seasons.current.startsOn)} · points counted from this season only`
                  : "Every tournament since the first one is counted together until a season is recorded."}
              </span>
            </div>
            <span className="chub-season-current-count">
              {seasons.past.length} closed {seasons.past.length === 1 ? "season" : "seasons"}
            </span>
          </div>

          {!seasons.current ? (
            <>
              <h5 className="chub-seasons-subhead">Record the season the club is in</h5>
              <p style={{ margin: "0 0 10px", opacity: 0.75, fontSize: "0.82rem" }}>
                No season is recorded yet, so the Hub counts every tournament since the first one. Name the season and
                the day it started: that becomes the window every later season works from. The table does not move,
                because every night so far is on or after that day.
              </p>
              <div className="chub-admin-row chub-seasons-row">
                <label className="chub-seasons-field">
                  <span>Season</span>
                  <input
                    className="chub-admin-input"
                    placeholder="Fall 2026"
                    value={openName}
                    onChange={(event) => { setOpenName(event.target.value); setOpenConfirming(false); }}
                  />
                </label>
                <label className="chub-seasons-field">
                  <span>Started on (the first night on the Hub)</span>
                  <input
                    className="chub-admin-input"
                    type="date"
                    value={openStart}
                    onChange={(event) => { setOpenStart(event.target.value); setOpenStartTouched(true); setOpenConfirming(false); }}
                  />
                </label>
                {!openConfirming && (
                  <button
                    type="button"
                    className="chub-admin-btn"
                    onClick={() => setOpenConfirming(true)}
                    disabled={!canOpen}
                    title={openName.trim().length >= 3 ? undefined : "Name the season first."}
                  >
                    Record this season
                  </button>
                )}
              </div>

              {openConfirming && (
                <div className="chub-seasons-confirm">
                  <p>
                    Record <strong>{openName.trim()}</strong> as the season in progress, from{" "}
                    <strong>{dateLabel(openStart)}</strong>? The Hub keeps showing the table it shows now, and this is
                    the season the close control will close.
                  </p>
                  <div className="chub-admin-row">
                    <button type="button" className="chub-admin-btn" onClick={openSeason} disabled={busy}>
                      {busy ? "Recording…" : `Yes, record ${openName.trim()}`}
                    </button>
                    <button
                      type="button"
                      className="chub-admin-btn secondary"
                      onClick={() => setOpenConfirming(false)}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <h5 className="chub-seasons-subhead">Close this season and start the next one</h5>
              <p style={{ margin: "0 0 10px", opacity: 0.75, fontSize: "0.82rem" }}>
                The season that closes keeps its dates, so its table stays exactly as it finished, and its top three are
                frozen into the record. The new season starts the day you close it, empty and at zero, and only counts
                nights played from that date. Change the date if you want the new season to begin later; nothing has to
                be decided in advance.
              </p>
              <div className="chub-admin-row chub-seasons-row">
                <label className="chub-seasons-field">
                  <span>Next season</span>
                  <input
                    className="chub-admin-input"
                    placeholder="Spring 2027"
                    value={nextName}
                    onChange={(event) => { setNextName(event.target.value); setConfirming(false); }}
                  />
                </label>
                <label className="chub-seasons-field">
                  <span>Starts on (today by default)</span>
                  <input
                    className="chub-admin-input"
                    type="date"
                    value={nextStart}
                    onChange={(event) => { setNextStart(event.target.value); setConfirming(false); }}
                  />
                </label>
                {!confirming && (
                  <button
                    type="button"
                    className="chub-admin-btn"
                    onClick={() => setConfirming(true)}
                    disabled={!canClose}
                    title={nextName.trim().length >= 3 ? undefined : "Name the next season first."}
                  >
                    Close season and start the next one
                  </button>
                )}
              </div>

              {confirming && (
                <div className="chub-seasons-confirm">
                  <p>
                    Close <strong>{seasons.current.name}</strong> and start <strong>{nextName.trim()}</strong> on{" "}
                    <strong>{dateLabel(nextStart)}</strong>? {nextName.trim()} begins empty and at zero, and{" "}
                    {seasons.current.name} keeps its table as it stands today.
                  </p>
                  <div className="chub-admin-row">
                    <button type="button" className="chub-admin-btn" onClick={closeSeason} disabled={busy}>
                      {busy ? "Closing…" : `Yes, close ${seasons.current.name}`}
                    </button>
                    <button
                      type="button"
                      className="chub-admin-btn secondary"
                      onClick={() => setConfirming(false)}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {message && (
            <div className={message.kind === "ok" ? "chub-empty" : "chub-error"} style={{ padding: 12, marginTop: 10 }}>
              {message.text}
            </div>
          )}

          {closed?.closed?.topThree?.length > 0 && (
            <div className="chub-seasons-frozen">
              <span className="chub-seasons-frozen-label">
                Frozen into {closed.closed.name}: its top three as they stood
                {closed.counted?.tournaments ? ` after ${closed.counted.tournaments} nights` : ""}
              </span>
              <ol>
                {closed.closed.topThree.map((row) => (
                  <li key={`${row.place}-${row.key}`}>
                    <span className="chub-seasons-frozen-name">{row.memberName || row.username}</span>
                    <span className="chub-seasons-frozen-points">{row.points} pts</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}
    </div>
  );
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

      <ChessHubSeasonsCard />

      <ChessHubMemberUsernameCard />

      <div className="chub-admin-card">
        <h4>📊 Automatic results synchronization</h4>
        <p style={{ margin: "0 0 10px", opacity: 0.75, fontSize: "0.82rem" }}>
          Completed tournaments have their final standings fetched from Chess.com automatically, a few at a time
          each night after the club's tournaments finish. Historical tournaments that are still empty can be
          backfilled now — this fills automatic results only and never approves or publishes anything.
        </p>
        <div className="chub-admin-row">
          <button type="button" className="chub-admin-btn" onClick={handleBackfillResults} disabled={busy === "results-backfill"}>
            {busy === "results-backfill" ? "Backfilling results…" : "Backfill historical results"}
          </button>
        </div>
      </div>

      {message && (
        <div className={message.kind === "ok" ? "chub-empty" : "chub-error"} style={{ padding: 12 }}>
          {message.text}
        </div>
      )}

      <div className="chub-admin-card" id="discovered-candidates">
        <h4>🔎 Discovered Tournament Candidates</h4>
        <p style={{ margin: "0 0 10px", opacity: 0.7, fontSize: "0.82rem" }}>
          Tournaments are suggested automatically from our club members&apos; public Chess.com activity.
          A candidate is <strong>not</strong> a tournament: nothing appears on the public hub until you approve it here and publish it.
          Approving registers it as a normal draft, exactly like the manual form above.
        </p>

        <div className="chub-admin-row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
          {["pending", "registered", "rejected", "all"].map((value) => (
            <button
              key={value}
              type="button"
              className={value === discoveryStatus ? "chub-admin-btn" : "chub-admin-btn secondary"}
              onClick={() => setDiscoveryStatus(value)}
            >
              {value === "pending" ? "Awaiting review" : value === "registered" ? "Approved" : value === "rejected" ? "Rejected" : "All"}
            </button>
          ))}
          <button type="button" className="chub-admin-btn secondary" onClick={runDiscovery} disabled={busy === "discovery-run"}>
            {busy === "discovery-run" ? "Scanning…" : "Scan now"}
          </button>
        </div>

        {discoveryScan && (
          <p style={{ margin: "0 0 10px", opacity: 0.65, fontSize: "0.75rem" }}>
            Club members: {discoveryScan.membersTotal || 0} ({(discoveryScan.membersLinked || 0)} with a linked Chess.com account)
            {discoveryScan.lastScanAt ? ` · last tournament scan ${new Date(discoveryScan.lastScanAt).toLocaleString()}` : " · no tournament scan yet"}
            {discoveryScan.lastArchiveScanAt ? ` · last game-archive scan ${new Date(discoveryScan.lastArchiveScanAt).toLocaleString()}` : ""}
          </p>
        )}

        {discoveryMessage && (
          <div className={discoveryMessage.kind === "ok" ? "chub-empty" : "chub-error"} style={{ padding: 12, marginBottom: 10 }}>
            {discoveryMessage.text}
          </div>
        )}

        {discoveryLoading && <p>Loading…</p>}
        {!discoveryLoading && discovery.candidates.length === 0 && (
          <p style={{ opacity: 0.7 }}>
            {discoveryStatus === "pending"
              ? "No candidates are waiting for review. New ones appear after the scheduled scan, or press Scan now."
              : "Nothing here yet."}
          </p>
        )}

        {discovery.candidates.map((candidate) => (
          <div className="chub-admin-list-item" key={candidate.slug}>
            <div className="chub-admin-list-head">
              <strong>{candidate.name || candidate.slug}</strong>
              <span className={`chub-confidence chub-confidence-${candidate.confidenceLevel}`}>
                {candidate.confidenceLevel} · {candidate.confidence}/100
              </span>
              <span className="chub-candidate-kind">{String(candidate.tournamentKind || "unknown").replace(/_/g, " ")}</span>
              {candidate.reviewStatus !== "pending" && (
                <span className="chub-unpublished-tag">{candidate.reviewStatus}</span>
              )}
            </div>

            <p style={{ margin: "6px 0", opacity: 0.75, fontSize: "0.8rem" }}>
              {candidate.startsAt ? `${new Date(candidate.startsAt).toLocaleString()} · ` : ""}
              {candidate.startsAt ? "" : "start time not published · "}
              {candidate.creator ? `created by ${candidate.creator} · ` : ""}
              {candidate.participantCount} club member{candidate.participantCount === 1 ? "" : "s"} seen
              {candidate.registeredUserCount ? ` · ${candidate.registeredUserCount} registered on Chess.com` : ""}
            </p>

            {candidate.evidence?.length > 0 && (
              <ul className="chub-candidate-evidence">
                {candidate.evidence.map((line, index) => <li key={index}>{line}</li>)}
              </ul>
            )}

            {candidate.syncError && (
              <p style={{ color: "#fca5a5", fontSize: "0.78rem", margin: "4px 0" }}>{candidate.syncError}</p>
            )}

            <div className="chub-admin-row" style={{ marginTop: 8 }}>
              {candidate.reviewStatus === "pending" && (
                <>
                  <button type="button" className="chub-admin-btn" onClick={() => reviewCandidate(candidate, "approve")} disabled={busy === `approve-${candidate.slug}`}>
                    {busy === `approve-${candidate.slug}` ? "Registering…" : "Approve & register as draft"}
                  </button>
                  <button type="button" className="chub-admin-btn secondary" onClick={() => reviewCandidate(candidate, "reject")} disabled={busy === `reject-${candidate.slug}`}>
                    Reject
                  </button>
                </>
              )}
              {candidate.url && (
                <a className="chub-admin-btn secondary" href={candidate.url} target="_blank" rel="noreferrer noopener" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}>
                  Open on Chess.com
                </a>
              )}
            </div>
          </div>
        ))}
      </div>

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
            {(() => {
              // Automatic results sync state. Fetching never publishes or approves;
              // it only fills autoResults, which manual standings still outrank.
              const sync = tournament.resultsSync || {};
              const status = sync.status || "pending";
              const label = { pending: "Pending", synced: "Synced", partial: "Partial", failed: "Failed" }[status] || "Pending";
              const color = { synced: "#86efac", partial: "#fcd34d", failed: "#fca5a5" }[status];
              return (
                <div style={{ fontSize: "0.78rem", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ color, fontWeight: 600 }}>Results: {label}</span>
                  {sync.playerCount > 0 && <span style={{ opacity: 0.8 }}>{sync.playerCount} players</span>}
                  {sync.manualRows > 0 && <span style={{ opacity: 0.8 }}>· {sync.manualRows} manually edited (takes precedence)</span>}
                  {status === "pending" && sync.manualRows === 0 && <span style={{ opacity: 0.8 }}>· waiting for the automatic fetch</span>}
                  {sync.fetchedAt && <span style={{ opacity: 0.8 }}>· last synced {new Date(sync.fetchedAt).toLocaleString()}</span>}
                  {sync.diagnostics?.roundLimitReached && <span style={{ color: "#fcd34d" }}>· 12-round limit reached</span>}
                  {status === "failed" && sync.error && <span style={{ opacity: 0.8 }}>· {sync.error}</span>}
                  {status === "partial" && sync.diagnostics?.winners?.length > 0 && (
                    <span style={{ opacity: 0.8 }}>· winner: {sync.diagnostics.winners.map((w) => w.username).join(", ")}</span>
                  )}
                </div>
              );
            })()}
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
                  <button type="button" className="chub-admin-btn secondary" onClick={() => handleFetchResults(tournament)} disabled={busy === `fetch-results-${tournament.slug}`}>
                    {busy === `fetch-results-${tournament.slug}` ? "Fetching from Chess.com…" : "Fetch Results from Chess.com"}
                  </button>
                  <button type="button" className="chub-admin-btn" onClick={() => handleStandings(tournament)} disabled={busy === `standings-${tournament.slug}` || !standingsText.trim()}>
                    {busy === `standings-${tournament.slug}` ? "Saving…" : "Save results"}
                  </button>
                  <button type="button" className="chub-admin-btn secondary" onClick={() => handleCandidates(tournament)} disabled={busy === `candidates-${tournament.slug}`}>
                    {busy === `candidates-${tournament.slug}` ? "Searching member games…" : "Find tournament games"}
                  </button>
                </div>

                {fetchedDraft?.slug === tournament.slug && (
                  <div className="chub-admin-fetched">
                    <div className="chub-admin-row">
                      <strong>{fetchedDraft.draft.formatLabel} · fetched from Chess.com</strong>
                      <span className={`chub-admin-badge ${fetchedDraft.draft.completeness}`}>
                        {fetchedDraft.draft.completeness === "unavailable"
                          ? "standings unavailable"
                          : `${fetchedDraft.draft.completeness} standings`}
                      </span>
                    </div>
                    <div className="chub-admin-hint">
                      {fetchedDraft.draft.playerCount} player{fetchedDraft.draft.playerCount === 1 ? "" : "s"} fetched · 
                      {fetchedDraft.draft.matchedMembers} matched club member{fetchedDraft.draft.matchedMembers === 1 ? "" : "s"} · 
                      {fetchedDraft.draft.roundsRead}/{fetchedDraft.draft.roundsTotal} round(s) read
                      {fetchedDraft.draft.groupCount > 0 ? ` · ${fetchedDraft.draft.groupCount} group(s)` : ""}
                      {fetchedDraft.draft.placesComplete
                        ? " · places confirmed by Chess.com"
                        : " · places left blank where Chess.com does not publish them"}
                    </div>
                    <div className="chub-admin-hint">
                      Source: {fetchedDraft.draft.source} · last fetched {new Date(fetchedDraft.draft.fetchedAt).toLocaleString()}
                    </div>
                    {fetchedDraft.draft.winners.length > 0 && (
                      <div className="chub-admin-hint">
                        Winner{fetchedDraft.draft.winners.length === 1 ? "" : "s"}: 
                        {fetchedDraft.draft.winners.map((w) => `${w.place}. ${w.username}`).join(", ")}
                      </div>
                    )}
                    {(fetchedDraft.draft.unavailable || []).length > 0 && (
                      <ul className="chub-admin-unavailable">
                        {fetchedDraft.draft.unavailable.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    )}
                    {(fetchedDraft.draft.warnings || []).length > 0 && (
                      <ul className="chub-admin-warnings">
                        {fetchedDraft.draft.warnings.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    )}
                    <div className="chub-admin-hint">Draft only — nothing is published until you review it, save, and publish separately.</div>
                  </div>
                )}
                {candidates?.slug === tournament.slug && (
                  <div>
                    <h4 style={{ margin: "14px 0 4px" }}>Candidate games</h4>
                    {candidates.list.length === 0 && (
                      <div style={{ opacity: 0.85 }}>
                        <p style={{ margin: "0 0 6px" }}>
                          {candidates.diagnostics?.emptyReason || "No candidate games found."}
                        </p>
                        {candidates.diagnostics && (
                          <ul className="chub-admin-warnings">
                            <li>
                              Tournament id stored: <code>{candidates.diagnostics.storedUrlId || "(empty)"}</code>
                              {" · "}the matcher accepts: <code>{(candidates.diagnostics.acceptedIds || []).join(" or ") || "(nothing)"}</code>
                            </li>
                            <li>
                              Participants with a stored result: {candidates.diagnostics.participants};
                              linked to a club member: {candidates.diagnostics.linkedMembers};
                              games matched in the archives: {candidates.diagnostics.totalMatched}.
                            </li>
                            {(candidates.diagnostics.members || []).map((member) => (
                              <li key={member.username}>
                                {member.username || "(no handle)"}
                                {member.memberName ? ` (${member.memberName})` : ""}: {(member.months || []).map((month) => (
                                  `${month.month} → HTTP ${month.status || "n/a"}, ${month.archiveGames} games in the archive, ${month.matched} in this tournament, sample header: ${month.sampleTournamentHeader || "(none)"}`
                                )).join("; ")}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    {candidates.list.slice(0, 20).map((game) => (
                      <div className={`chub-candidate-item ${game.suggested ? "suggested" : ""}`} key={game.url || `${game.white}-${game.black}-${game.endTime}`}>
                        <strong>{game.white} vs {game.black}</strong>
                        {game.suggested && <span className="chub-candidate-best">★ Picked by the rule</span>}
                        <span className="chub-candidate-reasons">
                          {Array.isArray(game.reasons) && game.reasons.length > 0 ? game.reasons.join(" · ") : ""}
                        </span>
                        <span style={{ opacity: 0.7 }}>{game.result}</span>
                        {typeof game.score === "number" && (
                          <span className="chub-candidate-score" title="How strongly the rule rates this game: longer games, a decisive result, a checkmate finish and a big rating gap all add to it">
                            {game.score} pts
                          </span>
                        )}
                        <button
                          type="button"
                          className="chub-admin-btn"
                          style={{ marginLeft: "auto" }}
                          title={game.pgn ? "Make this the featured game" : "This row arrived without its game record, so it cannot be featured. Press Find tournament games again."}
                          onClick={() => handleFeatured(tournament, { ...game, description: featuredDescription })}
                          disabled={busy === `feature-${game.url}` || !game.pgn}
                        >
                          {busy === `feature-${game.url}` ? "Saving…" : "Feature this game"}
                        </button>
                        {!game.pgn && (
                          <span className="chub-candidate-blocked">No game record on this row — search again to feature it.</span>
                        )}
                      </div>
                    ))}
                    {candidates.list.some((g) => g.suggested) && (
                      <p style={{ opacity: 0.6, fontSize: "0.78rem", margin: "6px 0 0" }}>
                        ★ marks the game the automatic rule would pick: a decisive result and at least 20 moves, with checkmate finishes, longer games and larger rating gaps scoring higher. Those ratings are profile ratings — the club's arena games are unrated. Review it, then press Feature.
                      </p>
                    )}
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
                    {!featuredPgn.trim() && (
                      <span className="chub-candidate-blocked">Paste a PGN above to enable this button.</span>
                    )}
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
