import { useCallback, useEffect, useState } from "react";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import ChessHubPgnReplay from "./ChessHubPgnReplay";
import ChessHubAvatar from "./ChessHubAvatar";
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

  // --- Member Chess.com usernames -------------------------------------------
  // Attach an account to a member so their picture and results show up on the Hub.
  // It saves in one step: the only thing that can stop it is a username another
  // member already holds, and that refusal names who has it.
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState(null);
  const [pickedMember, setPickedMember] = useState(null);
  const [usernameDraft, setUsernameDraft] = useState("");
  const [usernameMessage, setUsernameMessage] = useState(null);
  const [usernameBusy, setUsernameBusy] = useState(false);

  const memberUsernameLine = (member) => {
    if (!member || !member.chessComUsername) return "No Chess.com username yet.";
    if (member.usernameSource === "admin") {
      const who = member.setByEmail ? ` by ${member.setByEmail}` : "";
      const when = member.setAt ? ` on ${new Date(member.setAt).toLocaleDateString()}` : "";
      return `Added by the club${who}${when}`;
    }
    return "Linked by the member themselves";
  };

  const handleMemberSearch = async () => {
    const q = memberQuery.trim();
    if (q.length < 2) return;
    setUsernameBusy(true);
    setUsernameMessage(null);
    try {
      const data = await api(`/api/admin/members/search?q=${encodeURIComponent(q)}`);
      setMemberResults(Array.isArray(data.members) ? data.members : []);
    } catch (err) {
      setUsernameMessage({ kind: "error", text: err.message });
    } finally {
      setUsernameBusy(false);
    }
  };

  const pickMember = (member) => {
    setPickedMember(member);
    setUsernameDraft(member.chessComUsername || "");
    setUsernameMessage(null);
  };

  const handleSaveUsername = async () => {
    if (!pickedMember) return;
    setUsernameBusy(true);
    setUsernameMessage(null);
    try {
      const data = await api(`/api/admin/members/${pickedMember.id}/chesscom-username`, {
        method: "PUT",
        body: JSON.stringify({ username: usernameDraft })
      });
      const saved = data.member;
      setPickedMember(saved);
      setUsernameDraft(saved.chessComUsername || "");
      setMemberResults((prev) => (prev ? prev.map((m) => (m.id === saved.id ? saved : m)) : prev));
      const bits = [`Saved ${saved.chessComUsername} for ${saved.name || saved.email}.`];
      if (data.replacedMemberUsername) {
        bits.push(`It replaces ${data.replacedMemberUsername}, which the member had linked themselves.`);
      }
      if (data.note) bits.push(data.note);
      setUsernameMessage({ kind: "ok", text: bits.join(" ") });
    } catch (err) {
      setUsernameMessage({ kind: "error", text: err.message });
    } finally {
      setUsernameBusy(false);
    }
  };

  const handleClearUsername = async () => {
    if (!pickedMember) return;
    setUsernameBusy(true);
    setUsernameMessage(null);
    try {
      const data = await api(`/api/admin/members/${pickedMember.id}/chesscom-username`, { method: "DELETE" });
      const cleared = data.member;
      setPickedMember(cleared);
      setUsernameDraft("");
      setMemberResults((prev) => (prev ? prev.map((m) => (m.id === cleared.id ? cleared : m)) : prev));
      setUsernameMessage({ kind: "ok", text: `Cleared the username for ${cleared.name || cleared.email}.` });
    } catch (err) {
      setUsernameMessage({ kind: "error", text: err.message });
    } finally {
      setUsernameBusy(false);
    }
  };

  const discoveryScan = discovery.scan;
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

      <div className="chub-admin-card">
        <h4>🆔 Member Chess.com usernames</h4>
        <p style={{ margin: "0 0 10px", opacity: 0.7, fontSize: "0.82rem" }}>
          Attach a Chess.com account to a member so their picture and results appear on the Hub.
          Saving is one step: the username is stored as soon as you press Save.
        </p>
        <div className="chub-admin-row">
          <input
            className="chub-admin-input"
            placeholder="Search a member by name, email or username"
            value={memberQuery}
            onChange={(e) => setMemberQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleMemberSearch(); } }}
          />
          <button
            type="button"
            className="chub-admin-btn"
            onClick={handleMemberSearch}
            disabled={usernameBusy || memberQuery.trim().length < 2}
          >
            {usernameBusy && !pickedMember ? "Searching…" : "Search"}
          </button>
        </div>

        {memberResults && memberResults.length === 0 && (
          <p style={{ margin: "10px 0 0", opacity: 0.7, fontSize: "0.82rem" }}>No member matches that.</p>
        )}
        {memberResults && memberResults.length > 0 && (
          <div style={{ display: "grid", gap: 6, margin: "10px 0 0" }}>
            {memberResults.map((member) => (
              <button
                key={member.id}
                type="button"
                className={pickedMember && pickedMember.id === member.id ? "chub-admin-btn" : "chub-admin-btn secondary"}
                style={{ textAlign: "left", display: "flex", alignItems: "center", gap: 10 }}
                onClick={() => pickMember(member)}
              >
                <ChessHubAvatar src={member.avatarUrl} name={member.name || member.email} size={26} />
                <span>
                  {member.name || member.email}
                  <span style={{ opacity: 0.7, marginLeft: 8 }}>
                    {member.chessComUsername || "no username"}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        {pickedMember && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <ChessHubAvatar src={pickedMember.avatarUrl} name={pickedMember.name || pickedMember.email} size={34} />
              <div>
                <strong>{pickedMember.name || pickedMember.email}</strong>
                <div style={{ fontSize: "0.78rem", opacity: 0.7 }}>{memberUsernameLine(pickedMember)}</div>
              </div>
            </div>
            <div className="chub-admin-row">
              <input
                className="chub-admin-input"
                placeholder="Chess.com username"
                value={usernameDraft}
                onChange={(e) => setUsernameDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSaveUsername(); } }}
              />
              <button
                type="button"
                className="chub-admin-btn"
                onClick={handleSaveUsername}
                disabled={usernameBusy || !usernameDraft.trim()}
              >
                {usernameBusy ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                className="chub-admin-btn secondary"
                onClick={handleClearUsername}
                disabled={usernameBusy || !pickedMember.chessComUsername}
              >
                Clear
              </button>
            </div>
            {usernameMessage && (
              <p
                className={usernameMessage.kind === "ok" ? undefined : "chub-error"}
                style={{ margin: "10px 0 0", fontSize: "0.82rem", opacity: usernameMessage.kind === "ok" ? 0.8 : 1 }}
              >
                {usernameMessage.text}
              </p>
            )}
          </div>
        )}
      </div>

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
                    {candidates.list.length === 0 && <p style={{ opacity: 0.7 }}>No candidate games found.</p>}
                    {candidates.list.slice(0, 20).map((game) => (
                      <div className={`chub-candidate-item ${game.suggested ? "suggested" : ""}`} key={game.url || `${game.white}-${game.black}-${game.endTime}`}>
                        <strong>{game.white} vs {game.black}</strong>
                        {game.suggested && <span className="chub-candidate-best">★ Picked by the rule</span>}
                        <span className="chub-candidate-reasons">
                          {Array.isArray(game.reasons) && game.reasons.length > 0 ? game.reasons.join(" · ") : ""}
                        </span>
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
