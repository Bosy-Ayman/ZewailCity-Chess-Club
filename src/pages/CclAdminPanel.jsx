import React, { useCallback, useEffect, useMemo, useState } from "react";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import { Link } from "react-router-dom";
import { Avatar } from "../components/CclPastSeasonCard";
import CclSeasonTeamsEditor from "../components/CclSeasonTeamsEditor";
import CaptainButton from "../components/CclCaptainButton";
import "./CclTeams.css";

// Everything the club's admin does with the Collegiate League, on its own page. It was inside the
// public page until now, which is why that page read as cluttered: this is the same markup, moved,
// with its own data load.
const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const TEAM_LABELS = ["A", "B", "C", "D"];

// The app's own member profile route, the one the community page links to.
const profileHref = (name) => `/profile?name=${encodeURIComponent(name || "")}`;

// The app's own member profile route, the one the community page links to.

// Where a member actually links Chess.com: the Chess.com card in the profile's settings, the
// same control the profile uses. Not the knockout walkthrough, which is a tournament-only page.
const CCL_CONNECT_URL = "/profile?tab=settings&returnTo=%2Fccl&cclTour=1#chesscom-account";

// A date as the page prints it elsewhere: day, short month, year, read in UTC so the day does not
// shift for anyone west of Greenwich.
const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

// The same status pill the league page uses for a player's own request.
const StatusPill = ({ status }) => (
  <span className={`ccl-status ccl-status-${String(status || "").toLowerCase()}`}>{status || "No request"}</span>
);

const EligibilityMark = ({ ok, label }) => (
  <span className={`ccl-elig ${ok ? "is-ok" : "is-off"}`} title={label}>
    <span aria-hidden="true">{ok ? "✓" : "✕"}</span> {label}
  </span>
);


export default function CclAdminPanel() {
  const [board, setBoard] = useState(null);
  const [queue, setQueue] = useState(null);
  const [rosterSize, setRosterSize] = useState(4);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [seasons, setSeasons] = useState([]);
  const [nextSeasonName, setNextSeasonName] = useState("");
  const [me, setMe] = useState(null);
  // Adding a player by hand, before anyone has requested a place and before the season has teams.
  // The picker searches the app's own members: a player is added as a real account, never as a
  // name typed into a box that belongs to nobody.
  // Four tabs, not one long page: this is what she asked for instead of a separate admin page.
  const [tab, setTab] = useState("overview");
  // The players table: its own search and status filter, over the queue the page already holds.
  const [playerQuery, setPlayerQuery] = useState("");
  const [playerStatus, setPlayerStatus] = useState("all");
  const [members, setMembers] = useState(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberError, setMemberError] = useState("");

  const load = useCallback(async () => {
    try {
      const nextBoard = await safeFetchJson(`${API_BASE}/api/ccl/board`, { cache: "no-store" });
      setBoard(nextBoard);
      if (nextBoard?.rosterSize) setRosterSize((current) => (current === 4 ? nextBoard.rosterSize : current));
    } catch (err) {
      setError(err.message || "Could not load the league.");
    }
    try {
      const nextQueue = await safeFetchJson(`${API_BASE}/api/ccl/requests`, { headers: withAuthHeader(), cache: "no-store" });
      setQueue(nextQueue?.requests || []);
    } catch (err) {
      setQueue([]);
    }
    try {
      const who = await safeFetchJson(`${API_BASE}/api/ccl/me`, { headers: withAuthHeader() });
      setMe(who || null);
    } catch (err) {
      setMe(null);
    }
    try {
      const list = await safeFetchJson(`${API_BASE}/api/ccl/seasons`, { cache: "no-store" });
      setSeasons([list?.current, ...(list?.upcoming || []), ...(list?.past || [])].filter(Boolean));
    } catch (err) {
      setSeasons([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Spring 2027 is followed by Fall 2027, Fall 2027 by Spring 2028.
  const nextSeasonAfter = (name) => {
    const text = String(name || "").trim();
    const year = Number((/(\d{4})/.exec(text) || [])[1]);
    if (!year) return "";
    if (/spring/i.test(text)) return `Fall ${year}`;
    if (/fall/i.test(text)) return `Spring ${year + 1}`;
    return "";
  };

  useEffect(() => {
    const name = board?.seasonInfo?.name || board?.season;
    const computed = nextSeasonAfter(name);
    if (computed) setNextSeasonName(computed);
  }, [board?.seasonInfo?.name, board?.season]);

  const pending = useMemo(() => (queue || []).filter((request) => request.status === "Pending"), [queue]);
  const approved = useMemo(() => (queue || []).filter((request) => request.status === "Approved" && !(request.problems || []).length), [queue]);
  const teams = board?.teams || [];

  // Every action reports where it happened, not on the page as a whole: the row, the team or the
  // season block that was clicked. A failure is shown there and nowhere else.
  const [actionError, setActionError] = useState({});

  // After an action: take the board the server just returned, then re-read the queue quietly. The
  // panel is never unmounted and no loading state replaces it, so the tab, the scroll position and
  // the control she was using all stay where they were.
  const refreshAfter = useCallback(async (result) => {
    if (result?.board) setBoard(result.board);
    try {
      const nextQueue = await safeFetchJson(`${API_BASE}/api/ccl/requests`, {
        headers: withAuthHeader(),
        cache: "no-store"
      });
      setQueue(nextQueue?.requests || []);
    } catch (err) {
      // The action itself went through; the queue catches up on the next one.
    }
  }, []);

  // The season editor saves through its own forms, so when it says something changed the page
  // re-reads board, queue and seasons in place - no unmount, no cleared table, no scroll jump.
  const refreshAll = useCallback(async () => {
    try {
      const nextBoard = await safeFetchJson(`${API_BASE}/api/ccl/board`, { cache: "no-store" });
      setBoard(nextBoard);
    } catch (err) { /* the page keeps what it has */ }
    try {
      const nextQueue = await safeFetchJson(`${API_BASE}/api/ccl/requests`, { headers: withAuthHeader(), cache: "no-store" });
      setQueue(nextQueue?.requests || []);
    } catch (err) { /* the page keeps what it has */ }
    try {
      const list = await safeFetchJson(`${API_BASE}/api/ccl/seasons`, { cache: "no-store" });
      setSeasons([list?.current, ...(list?.upcoming || []), ...(list?.past || [])].filter(Boolean));
    } catch (err) { /* the page keeps what it has */ }
  }, []);

  const act = async (key, work, successMessage) => {
    setBusy(key);
    setActionError((prev) => ({ ...prev, [key]: "" }));
    setNotice("");
    try {
      const result = await work();
      if (successMessage) setNotice(successMessage);
      await refreshAfter(result);
    } catch (err) {
      setActionError((prev) => ({ ...prev, [key]: err.message || "That did not go through." }));
    } finally {
      setBusy("");
    }
  };

  // The reason an action failed, for one key, as a line to print beside the control.
  const why = (key) => (actionError[key] ? <span className="ccl-action-error">{actionError[key]}</span> : null);

  // The app's own member directory, read once when the picker is first used.
  const loadMembers = async () => {
    if (members) return;
    try {
      const list = await safeFetchJson(`${API_BASE}/api/users?limit=250&page=1`, { headers: withAuthHeader() });
      const rows = Array.isArray(list) ? list : (list?.users || []);
      setMembers(rows);
    } catch (err) {
      setMemberError("Could not load the member list.");
      setMembers([]);
    }
  };

  const memberResults = (members || [])
    .filter((member) => {
      const query = memberQuery.trim().toLowerCase();
      if (!query) return true;
      return [member.name, member.chessComUsername, member.lichessUsername]
        .some((value) => String(value || "").toLowerCase().includes(query));
    })
    .slice(0, 8);

  // On the season, with no team: the person is approved and waits in the pool for a team.
  const addMemberToSeason = (member) => act(`add-${member._id}`, async () => safeFetchJson(`${API_BASE}/api/ccl/requests/by-member`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ userId: member._id })
    }, { retries: 0 }), `${member.name || "That member"} is on the season, with no team yet.`);

  const review = (id, status) => act(`review-${id}`, async () => safeFetchJson(`${API_BASE}/api/ccl/requests/${id}/review`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ status })
    }, { retries: 0, timeoutMs: 30000 }), status === "Approved" ? "Approved, with a fresh rating reading." : "Request rejected.");

  const assign = (id, team) => act(`assign-${id}`, async () => safeFetchJson(`${API_BASE}/api/ccl/requests/${id}/team`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ team })
    }, { retries: 0 }), team ? `Moved to Team ${team}.` : "Moved back to the pool.");

  const autoAssign = () => act("auto", async () => safeFetchJson(`${API_BASE}/api/ccl/teams/auto-assign`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ rosterSize: Number(rosterSize) })
    }, { retries: 0 }), `Split the pool by strength at ${rosterSize} per team.`);

  const removeFromSeason = (member) => {
    const label = member.name || member.chessComUsername;
    const confirmed = typeof window !== "undefined" && window.confirm(
      `Remove ${label} from the CCL season?\n\nThis deletes their request and the rating stored with it, and takes them off any team. They can send a new request afterwards.`
    );
    if (!confirmed) return;
    act(`delete-${member.requestId}`, async () => safeFetchJson(`${API_BASE}/api/ccl/requests/${member.requestId}`, {
        method: "DELETE",
        headers: withAuthHeader()
      }, { retries: 0 }), `${label} is out of the season.`);
  };

  // The captain, set from a team's own roster. Clicking the player who already captains clears it;
  // the server keeps the flag on their squad entry, the same place the season editor writes it.
  const setCaptain = (label, member) => act(`captain-${label}-${member.requestId}`, async () => safeFetchJson(`${API_BASE}/api/ccl/teams/${label}/captain`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify(member.isCaptain ? {} : { userId: member.userId })
    }, { retries: 0 }), member.isCaptain ? `Team ${label} has no captain.` : `${member.name || member.chessComUsername} captains Team ${label}.`);

  const lockTeam = (label) => act(`lock-${label}`, async () => safeFetchJson(`${API_BASE}/api/ccl/teams/${label}/lock`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
    }, { retries: 0 }), `Team ${label} locked.`);

  const unlockTeam = (label) => act(`unlock-${label}`, async () => safeFetchJson(`${API_BASE}/api/ccl/teams/${label}/unlock`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
    }, { retries: 0 }), `Team ${label} unlocked.`);

  // Finishing a season records its result and starts the next one. The server's own note is the
  // notice, because it is the sentence that says the new season has no pictures yet.
  const finishSeason = async () => {
    setBusy("finish-season");
    setError("");
    setNotice("");
    try {
      const result = await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(board?.season || "")}/finish`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        // The next season's name, and nothing else: the result being recorded is the one already on
        // this season, carried by its teams.
        body: JSON.stringify({ nextName: nextSeasonName.trim() })
      }, { retries: 0, timeoutMs: 30000 });
      if (result?.error) throw new Error(result.error);
      setNotice(result?.note || "Season finished.");
      setNextSeasonName("");
      await refreshAfter(result);
    } catch (err) {
      setActionError((prev) => ({ ...prev, "finish-season": err.message || "Could not finish the season." }));
    } finally {
      setBusy("");
    }
  };
  // The distribution preview: what the split would do, worked out here and changing nothing until
  // she confirms it. The server does the same thing when she applies it.
  const preview = useMemo(() => {
    const labels = ["A", "B", "C", "D"];
    const byLabel = { A: [], B: [], C: [], D: [] };
    (approved || []).forEach((request, index) => {
      const slot = Math.floor(index / Math.max(1, Number(rosterSize) || 4));
      if (slot < labels.length) byLabel[labels[slot]].push(request);
    });
    return labels.map((label) => {
      const members = byLabel[label];
      const top = members.slice(0, 4).map((member) => Number(member.blitz?.value) || 0);
      const mean = top.length ? Math.round(top.reduce((sum, value) => sum + value, 0) / top.length) : null;
      return { label, members, mean };
    });
  }, [approved, rosterSize]);

  const assignedCount = useMemo(() => (approved || []).filter((request) => request.team).length, [approved]);
  const teamsWithPlayers = teams.filter((team) => team.members.length > 0).length;
  const lockedTeams = teams.filter((team) => team.locked).length;

  // Where the season is, in the words she uses: requests, teams, locks, finished.
  const seasonStage = useMemo(() => {
    if (lockedTeams === teams.length && teamsWithPlayers > 0) return "Every team is locked";
    if (assignedCount > 0) return "Teams forming";
    if (pending.length > 0) return "Requests coming in";
    return "No requests yet";
  }, [lockedTeams, teams.length, teamsWithPlayers, assignedCount, pending.length]);

  // Applying the split when players are already placed moves them. She is told before it happens.
  const applySplit = () => {
    const message = assignedCount > 0
      ? `Apply this split?\n\n${assignedCount} player${assignedCount === 1 ? " is" : "s are"} already on a team by hand, and the split will move them.`
      : "Apply this split? Every approved player is placed by strength, filling Team A, then B, then C, then D.";
    const confirmed = typeof window !== "undefined" && window.confirm(message);
    if (!confirmed) return;
    autoAssign();
  };

  // The players table: every request, pending or approved, filtered by the two controls above it.
  const playerRows = useMemo(() => {
    const query = playerQuery.trim().toLowerCase();
    return (queue || []).filter((request) => {
      if (playerStatus === "pending" && request.status !== "Pending") return false;
      if (playerStatus === "approved" && request.status !== "Approved") return false;
      if (playerStatus === "rejected" && request.status !== "Rejected") return false;
      if (playerStatus === "unassigned" && !(request.status === "Approved" && !request.team)) return false;
      if (!query) return true;
      return [request.name, request.chessComUsername]
        .some((value) => String(value || "").toLowerCase().includes(query));
    });
  }, [queue, playerQuery, playerStatus]);

  return (
    <div className="ccl-admin-page">
      {error && <p className="ccl-banner ccl-banner-error" role="alert">{error}</p>}
      {notice && <p className="ccl-banner ccl-banner-ok" role="status">{notice}</p>}

      <div className="ccl-admin-tabs" role="tablist" aria-label="League admin sections">
        {[["overview", "Overview"], ["players", "Players"], ["teams", "Teams"], ["season", "Season settings"]].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`ccl-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`ccl-pane-${id}`}
            className={`ccl-admin-tab ${tab === id ? "is-on" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ── OVERVIEW ── The state of the season in one screen, with no controls on it. */}
      {tab === "overview" && (
        <section className="ccl-card ccl-admin" id="ccl-pane-overview" role="tabpanel" aria-labelledby="ccl-tab-overview">
          <div className="ccl-card-head">
            <h2>{board?.seasonInfo?.name || board?.season || "This season"}</h2>
            <span className="ccl-muted">{seasonStage}</span>
          </div>
          <ul className="ccl-admin-stats">
            <li><strong>{pending.length}</strong><span>pending requests</span></li>
            <li><strong>{approved.length}</strong><span>approved players</span></li>
            <li><strong>{assignedCount}</strong><span>on a team</span></li>
            <li><strong>{teamsWithPlayers}</strong><span>teams with players</span></li>
            <li><strong>{lockedTeams} of {teams.length}</strong><span>teams locked</span></li>
            <li>
              <strong>{board?.seasonInfo?.deadline ? formatDate(board.seasonInfo.deadline) : "—"}</strong>
              <span>registration closes</span>
            </li>
          </ul>
          <p className="ccl-hint">
            {pending.length > 0
              ? `${pending.length} request${pending.length === 1 ? "" : "s"} waiting on a decision, on the Players tab.`
              : "No requests waiting. Players can be added by hand on the Players tab."}
            {" "}
            {approved.length - assignedCount > 0
              ? `${approved.length - assignedCount} approved player${approved.length - assignedCount === 1 ? " is" : "s are"} still without a team, on the Teams tab.`
              : "Every approved player is on a team."}
          </p>
          <div className="ccl-split-row">
            <button type="button" className="ccl-btn" onClick={() => setTab("players")}>Go to players</button>
            <button type="button" className="ccl-btn" onClick={() => setTab("teams")}>Go to teams</button>
            <button type="button" className="ccl-btn" onClick={() => setTab("season")}>Go to season settings</button>
          </div>
        </section>
      )}

      {/* ── PLAYERS ── Requests and approved players in one table, with the picker for adding one. */}
      {tab === "players" && (
        <section className="ccl-card ccl-admin" id="ccl-pane-players" role="tabpanel" aria-labelledby="ccl-tab-players">
          <div className="ccl-card-head">
            <h2>Players</h2>
            <span className="ccl-muted">{pending.length} pending · {approved.length} approved</span>
          </div>

          <h3 className="ccl-subhead">Add a player</h3>
          <p className="ccl-hint">
            Search the club's members and add one to this season. They join the approved list with no
            team, ready to be placed. The eligibility lines are what the league asks for, shown as
            information: you choose who plays.
          </p>
          <div className="ccl-member-picker">
            <input
              type="search"
              placeholder="Search the club's members by name or handle"
              value={memberQuery}
              onFocus={loadMembers}
              onChange={(event) => setMemberQuery(event.target.value)}
              aria-label="Search the club's members"
            />
            {memberError && <p className="ccl-error">{memberError}</p>}
            {members && (
              <ul className="ccl-member-results">
                {memberResults.map((member) => {
                  const onSeason = (queue || []).some((request) => request.userId === String(member._id) && request.status === "Approved");
                  return (
                    <li key={member._id}>
                      <div>
                        <strong>{member.name}</strong>
                        <span className="ccl-muted">
                          {member.chessComUsername ? ` · Chess.com ${member.chessComUsername}` : ""}
                          {member.lichessUsername ? ` · Lichess ${member.lichessUsername}` : ""}
                        </span>
                      </div>
                      <span className="ccl-member-add">
                        {why(`add-${member._id}`)}
                        <button
                          type="button"
                          className="ccl-btn"
                          disabled={onSeason || busy === `add-${member._id}`}
                          onClick={() => addMemberToSeason(member)}
                        >
                          {onSeason ? "On the season" : "Add"}
                        </button>
                      </span>
                    </li>
                  );
                })}
                {memberResults.length === 0 && <li className="ccl-muted">No member matches that.</li>}
              </ul>
            )}
          </div>

          <h3 className="ccl-subhead">Requests and approved players</h3>
          <div className="ccl-player-filters">
            <input
              type="search"
              placeholder="Search a name or Chess.com handle"
              value={playerQuery}
              onChange={(event) => setPlayerQuery(event.target.value)}
              aria-label="Search players"
            />
            <select value={playerStatus} onChange={(event) => setPlayerStatus(event.target.value)} aria-label="Filter by status">
              <option value="all">Everyone</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="unassigned">Approved, no team</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          {playerRows.length === 0 ? (
            <p className="ccl-muted">Nobody matches that.</p>
          ) : (
            <div className="ccl-table-wrap">
              <table className="ccl-table">
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col">Chess.com</th>
                    <th scope="col">Peak blitz</th>
                    <th scope="col">Eligibility</th>
                    <th scope="col">Status</th>
                    <th scope="col">Team</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {playerRows.map((request) => (
                    <tr key={request.requestId}>
                      <td data-label="Player">
                        <span className="ccl-table-person">
                          <Avatar member={request} />
                          <Link className="ccl-admin-name" to={profileHref(request.name || request.chessComUsername)}>
                            {request.name || request.chessComUsername}
                          </Link>
                        </span>
                      </td>
                      <td data-label="Chess.com">{request.chessComUsername ? `@${request.chessComUsername}` : "—"}</td>
                      <td data-label="Peak blitz">{request.blitz?.value || "—"}</td>
                      <td data-label="Eligibility">
                        <span className="ccl-elig-row">
                          <EligibilityMark ok={request.eligibility?.blitzGames} label={`${request.blitz?.totalBlitzGames ?? 0} games`} />
                          <EligibilityMark ok={request.eligibility?.accountAge} label={`${request.blitz?.accountAgeDays ?? 0} days old`} />
                        </span>
                        {(request.problems || []).length > 0 && (
                          <span className="ccl-ineligible-why">{(request.problems || []).join(" · ")}</span>
                        )}
                      </td>
                      <td data-label="Status"><StatusPill status={request.status} /></td>
                      <td data-label="Team">
                        {request.status === "Approved" ? (
                          <select
                            value={request.team || ""}
                            disabled={busy === `assign-${request.requestId}`}
                            onChange={(event) => assign(request.requestId, event.target.value)}
                            aria-label={`Team for ${request.name || request.chessComUsername}`}
                          >
                            <option value="">No team</option>
                            {TEAM_LABELS.map((label) => <option key={label} value={label}>Team {label}</option>)}
                          </select>
                        ) : "—"}
                      </td>
                      <td data-label="Actions">
                        <span className="ccl-table-actions">
                          {why(`review-${request.requestId}`)}
                          {why(`assign-${request.requestId}`)}
                          {why(`delete-${request.requestId}`)}
                          {request.status === "Pending" && (
                            <>
                              <button
                                type="button"
                                className="ccl-btn ccl-btn-primary"
                                disabled={busy === `review-${request.requestId}`}
                                onClick={() => review(request.requestId, "Approved")}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="ccl-btn"
                                disabled={busy === `review-${request.requestId}`}
                                onClick={() => review(request.requestId, "Rejected")}
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="ccl-btn"
                            disabled={busy === `delete-${request.requestId}`}
                            onClick={() => removeFromSeason(request)}
                          >
                            Remove
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ── TEAMS ── The split, previewed before it is applied, and each team's own state. */}
      {tab === "teams" && (
        <section className="ccl-card ccl-admin" id="ccl-pane-teams" role="tabpanel" aria-labelledby="ccl-tab-teams">
          <div className="ccl-card-head">
            <h2>Teams</h2>
            <span className="ccl-muted">{assignedCount} of {approved.length} placed</span>
          </div>

          <h3 className="ccl-subhead">Split by strength</h3>
          <p className="ccl-hint">
            Ranks every approved player by their 30-day peak blitz, highest first, and fills Team A,
            then B, then C, then D at the size below. Nobody on a lower team can outrank a higher
            team's top four, so the split satisfies that rule on its own. The preview below changes
            nothing until you apply it.
          </p>
          <div className="ccl-split-row">
            <label htmlFor="ccl-roster-size">Players per team</label>
            <select
              id="ccl-roster-size"
              value={rosterSize}
              onChange={(event) => setRosterSize(Number(event.target.value))}
            >
              {[4, 5, 6, 7, 8].map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
            <button
              type="button"
              className="ccl-btn ccl-btn-primary"
              disabled={busy === "auto" || approved.length === 0}
              onClick={applySplit}
            >
              {busy === "auto" ? "Applying…" : "Apply this split"}
            </button>
          </div>
          {why("auto")}
          {assignedCount > 0 && (
            <p className="ccl-hint ccl-warn-note">
              {assignedCount} player{assignedCount === 1 ? " is" : "s are"} already on a team by hand.
              Applying the split moves them.
            </p>
          )}

          <ul className="ccl-preview-list">
            {preview.map((team) => (
              <li key={team.label}>
                <div className="ccl-preview-head">
                  <strong>Team {team.label}</strong>
                  <span>{team.mean === null ? "no players" : `top-four mean ${team.mean}`}</span>
                </div>
                {team.members.length === 0 ? (
                  <p className="ccl-muted">Nobody would go here.</p>
                ) : (
                  <ol className="ccl-preview-names">
                    {team.members.map((member) => (
                      <li key={member.requestId}>
                        {member.name || member.chessComUsername}
                        <span>{member.blitz?.value || "—"}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>

          <h3 className="ccl-subhead">The teams as they stand</h3>
          <div className="ccl-admin-teams">
            {teams.map((team) => (
              <div key={team.label} className={`ccl-admin-team ${team.locked ? "is-locked" : ""}`}>
                <div className="ccl-admin-team-head">
                  <strong>Team {team.label}</strong>
                  <span>{team.average === null ? "no mean yet" : `top-four mean ${team.average}`}</span>
                  <span className={`ccl-lock-state ${team.locked ? "is-locked" : ""}`}>
                    {team.locked ? `Locked ${formatDate(team.lockedAt)}` : "Unlocked"}
                  </span>
                  {team.locked ? (
                    <button
                      type="button"
                      className="ccl-btn"
                      disabled={busy === `unlock-${team.label}`}
                      onClick={() => unlockTeam(team.label)}
                    >
                      Unlock
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ccl-btn ccl-btn-primary"
                      disabled={busy === `lock-${team.label}` || team.members.length < (board?.minRoster || 4)}
                      onClick={() => lockTeam(team.label)}
                    >
                      Lock
                    </button>
                  )}
                </div>
                <p className="ccl-team-captain">
                  {team.captain ? `Captain ${team.captain}` : "No captain picked yet"}
                </p>
                {team.members.length === 0 ? (
                  <p className="ccl-team-empty">
                    Team {team.label} has no players yet. Add them on the Players tab, or apply a split
                    above - the captain is picked from the players once they are here.
                  </p>
                ) : (
                  <ul className="ccl-admin-team-names">
                    {team.members.map((member) => (
                      <li key={member.requestId}>
                        <Avatar member={member} />
                        <Link className="ccl-admin-name" to={profileHref(member.name || member.chessComUsername)}>
                          {member.name || member.chessComUsername}
                        </Link>
                        <span className="ccl-admin-value">{member.blitz.value || "—"}</span>
                        {why(`captain-${team.label}-${member.requestId}`)}
                        <CaptainButton
                          isCaptain={member.isCaptain}
                          disabled={busy === `captain-${team.label}-${member.requestId}`}
                          onToggle={() => setCaptain(team.label, member)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {team.warnings?.length > 0 && (
                  <ul className="ccl-warnings">
                    {team.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── SEASON SETTINGS ── Basic info, dates, media, results, and the lifecycle. */}
      {tab === "season" && (
        <section className="ccl-card ccl-admin" id="ccl-pane-season" role="tabpanel" aria-labelledby="ccl-tab-season">
          <div className="ccl-card-head">
            <h2>Season settings</h2>
            <span className="ccl-muted">{board?.seasonInfo?.name || board?.season || ""}</span>
          </div>
          <CclSeasonTeamsEditor seasons={seasons} onChanged={refreshAll} requests={queue || []} />

          <h3 className="ccl-subhead">Finish season</h3>
          <p className="ccl-hint">
            Moves this season into Past seasons and starts the next one. The result it records is the
            one already on this season - its team's placement, division and result line, set in the
            season editor above - so nothing is asked twice. The new season begins empty: give it its
            banner, its official link and its dates, or the page shows it with no artwork.
          </p>
          <div className="ccl-season-dates">
            <label>
              <span>Next season</span>
              <input
                type="text"
                placeholder="Fall 2027"
                value={nextSeasonName}
                onChange={(event) => setNextSeasonName(event.target.value)}
              />
            </label>
          </div>
          {why("finish-season")}
          <div className="ccl-split-row">
            <button
              type="button"
              className="ccl-btn ccl-btn-primary"
              disabled={busy === "finish-season" || nextSeasonName.trim().length < 3}
              onClick={finishSeason}
            >
              Finish season
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
