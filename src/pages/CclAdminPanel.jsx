import React, { useCallback, useEffect, useMemo, useState } from "react";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import { Link } from "react-router-dom";
import { Avatar } from "../components/CclPastSeasonCard";
import CclSeasonTeamsEditor from "../components/CclSeasonTeamsEditor";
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

const MemberName = ({ name, handle }) => (
  <Link className="ccl-member-name" to={profileHref(name || handle)} title={`Open ${name || handle}'s profile`}>
    {name || handle}
  </Link>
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
  const [members, setMembers] = useState(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberError, setMemberError] = useState("");

  const load = useCallback(async () => {
    try {
      const nextBoard = await safeFetchJson(`${API_BASE}/api/ccl/board`);
      setBoard(nextBoard);
      if (nextBoard?.rosterSize) setRosterSize((current) => (current === 4 ? nextBoard.rosterSize : current));
    } catch (err) {
      setError(err.message || "Could not load the league.");
    }
    try {
      const nextQueue = await safeFetchJson(`${API_BASE}/api/ccl/requests`, { headers: withAuthHeader() });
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
      const list = await safeFetchJson(`${API_BASE}/api/ccl/seasons`);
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
  const approvedIneligible = useMemo(() => (queue || []).filter((request) => request.status === "Approved" && (request.problems || []).length > 0), [queue]);
  const teams = board?.teams || [];

  const act = async (key, work, successMessage) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await work();
      if (successMessage) setNotice(successMessage);
      await load();
    } catch (err) {
      setError(err.message || "That did not go through.");
    } finally {
      setBusy("");
    }
  };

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
  const addMemberToSeason = (member) => act(`add-${member._id}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/requests/by-member`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ userId: member._id })
    }, { retries: 0 });
  }, `${member.name || "That member"} is on the season, with no team yet.`);

  const review = (id, status) => act(`review-${id}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/requests/${id}/review`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ status })
    }, { retries: 0, timeoutMs: 30000 });
  }, status === "Approved" ? "Approved, with a fresh rating reading." : "Request rejected.");

  const assign = (id, team) => act(`assign-${id}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/requests/${id}/team`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ team })
    }, { retries: 0 });
  }, team ? `Moved to Team ${team}.` : "Moved back to the pool.");

  const autoAssign = () => act("auto", async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/teams/auto-assign`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ rosterSize: Number(rosterSize) })
    }, { retries: 0 });
  }, `Split the pool by strength at ${rosterSize} per team.`);

  // Off a team: back to the approved pool, unplaced. Out of the season: the request goes.
  const removeFromTeam = (member) => act(`remove-${member.requestId}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/requests/${member.requestId}/team`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ team: "" })
    }, { retries: 0 });
  }, `${member.name || member.chessComUsername} is back in the approved pool.`);

  const removeFromSeason = (member) => {
    const label = member.name || member.chessComUsername;
    const confirmed = typeof window !== "undefined" && window.confirm(
      `Remove ${label} from the CCL season?\n\nThis deletes their request and the rating stored with it, and takes them off any team. They can send a new request afterwards.`
    );
    if (!confirmed) return;
    act(`delete-${member.requestId}`, async () => {
      await safeFetchJson(`${API_BASE}/api/ccl/requests/${member.requestId}`, {
        method: "DELETE",
        headers: withAuthHeader()
      }, { retries: 0 });
    }, `${label} is out of the season.`);
  };

  const lockTeam = (label) => act(`lock-${label}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/teams/${label}/lock`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
    }, { retries: 0 });
  }, `Team ${label} locked.`);

  const unlockTeam = (label) => act(`unlock-${label}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/teams/${label}/unlock`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
    }, { retries: 0 });
  }, `Team ${label} unlocked.`);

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
      await load();
    } catch (err) {
      setError(err.message || "Could not finish the season.");
    } finally {
      setBusy("");
    }
  };


  return (
    <div className="ccl-admin-page">
      {error && <p className="ccl-banner ccl-banner-error" role="alert">{error}</p>}
      {notice && <p className="ccl-banner ccl-banner-ok" role="status">{notice}</p>}
      <section className="ccl-card ccl-admin">
            <div className="ccl-card-head">
              <h2>Admin</h2>
              <span className="ccl-muted">{pending.length} pending · {approved.length} approved</span>
            </div>

            <h3 className="ccl-subhead">Split by strength</h3>
            <p className="ccl-hint">
              Ranks every approved player by their 30-day peak blitz, highest first, and fills Team A,
              then B, then C, then D at the size below. Nobody on a lower team can outrank a higher
              team's top four, so the split satisfies that rule on its own. Move anyone by hand afterwards.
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
                onClick={autoAssign}
              >
                {busy === "auto" ? "Distributing…" : "Distribute by strength"}
              </button>
            </div>

            <h3 className="ccl-subhead">Requests to review</h3>
            {pending.length === 0 ? (
              <p className="ccl-muted">No pending requests.</p>
            ) : (
              <ul className="ccl-admin-list">
                {pending.map((request) => (
                  <li key={request.requestId}>
                    <div className="ccl-admin-who">
                      <Avatar member={request} />
                      <Link className="ccl-admin-name" to={profileHref(request.name || request.chessComUsername)}>{request.name || request.chessComUsername}</Link>
                      <span className="ccl-member-handle">@{request.chessComUsername}</span>
                      <span className="ccl-admin-value">{request.blitz.value || "—"} <em>{request.blitz.source}</em></span>
                      <span className="ccl-elig-row">
                        <EligibilityMark ok={request.eligibility.blitzGames} label={`${request.blitz.totalBlitzGames} blitz games`} />
                        <EligibilityMark ok={request.eligibility.accountAge} label={`${request.blitz.accountAgeDays} days old`} />
                      </span>
                    </div>
                    <div className="ccl-admin-actions">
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
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3 className="ccl-subhead">Add a player</h3>
            <p className="ccl-hint">
              Search the club's members and add one to this season. They join the approved list with
              no team, ready to be placed - by the split, or by hand on the team below. The
              eligibility lines are what the league asks for, shown as information: you choose who
              plays.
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
                        <button
                          type="button"
                          className="ccl-btn"
                          disabled={onSeason || busy === `add-${member._id}`}
                          onClick={() => addMemberToSeason(member)}
                        >
                          {onSeason ? "On the season" : "Add"}
                        </button>
                      </li>
                    );
                  })}
                  {memberResults.length === 0 && <li className="ccl-muted">No member matches that.</li>}
                </ul>
              )}
            </div>

            <h3 className="ccl-subhead">Approved players</h3>
            {approved.length === 0 ? (
              <p className="ccl-muted">Nobody approved yet.</p>
            ) : (
              <ul className="ccl-admin-list">
                {approved.map((request) => (
                  <li key={request.requestId}>
                    <div className="ccl-admin-who">
                      <Avatar member={request} />
                      <Link className="ccl-admin-name" to={profileHref(request.name || request.chessComUsername)}>{request.name || request.chessComUsername}</Link>
                      <span className="ccl-member-handle">@{request.chessComUsername}</span>
                      <span className="ccl-admin-value">{request.blitz.value || "—"} <em>{request.blitz.source}</em></span>
                    </div>
                    <div className="ccl-admin-actions ccl-team-picker">
                      {TEAM_LABELS.map((label) => (
                        <button
                          key={label}
                          type="button"
                          className={`ccl-chip ${request.team === label ? "is-on" : ""}`}
                          disabled={busy === `assign-${request.requestId}`}
                          onClick={() => assign(request.requestId, request.team === label ? "" : label)}
                          aria-pressed={request.team === label}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {approvedIneligible.length > 0 && (
              <>
                <h3 className="ccl-subhead">Approved but not eligible</h3>
                <p className="ccl-hint">Out of the split and off every team until they qualify.</p>
                <ul className="ccl-admin-list">
                  {approvedIneligible.map((request) => (
                    <li key={request.requestId}>
                      <div className="ccl-admin-who">
                        <Avatar member={request} />
                      <Link className="ccl-admin-name" to={profileHref(request.name || request.chessComUsername)}>{request.name || request.chessComUsername}</Link>
                        <span className="ccl-member-handle">@{request.chessComUsername}</span>
                        <span className="ccl-admin-value">{request.blitz.value || "—"}</span>
                      </div>
                      <span className="ccl-ineligible-why">{(request.problems || []).join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <h3 className="ccl-subhead">Lock</h3>
            <p className="ccl-hint">
              Locking freezes the four players and the mean the division is set from. Unlock it if you need to change the roster.
            </p>
            <div className="ccl-lock-row">
              {teams.map((team) => (
                <div key={team.label} className="ccl-lock-item">
                  <span>Team {team.label}</span>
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
              ))}
            </div>

            <CclSeasonTeamsEditor seasons={seasons} onChanged={load} requests={queue || []} />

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
    </div>
  );
}
