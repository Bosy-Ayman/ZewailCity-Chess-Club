import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import { can } from "../utils/adminAccess";
import { driver } from "driver.js";
import "driver.js/dist/driver.css";
import "./CclTeams.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const TEAM_LABELS = ["A", "B", "C", "D"];

// The app's own member profile route, the one the community page links to.
const profileHref = (name) => `/profile?name=${encodeURIComponent(name || "")}`;

const Avatar = ({ member }) => (
  <img
    className="ccl-avatar"
    src={member?.avatarUrl || "/Icons/unknown.png"}
    alt=""
    aria-hidden="true"
    loading="lazy"
    onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = "/Icons/unknown.png"; }}
  />
);

// Where a member actually links Chess.com: the Chess.com card in the profile's settings, the
// same control the profile uses. Not the knockout walkthrough, which is a tournament-only page.
const CCL_CONNECT_URL = "/profile?tab=settings&returnTo=%2Fccl#chesscom-account";

const MemberName = ({ name, handle }) => (
  <Link className="ccl-member-name" to={profileHref(name || handle)} title={`Open ${name || handle}'s profile`}>
    {name || handle}
  </Link>
);

const formatDate = (value) => {
  if (!value) return "";
  // A bare YYYY-MM-DD is a calendar date, not an instant: reading it as UTC midnight would show
  // the day before for anyone west of Greenwich, which is how 5 Feb became 4 Feb.
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T12:00:00`) : new Date(text);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

const sourceLabel = (source) => {
  if (source === "archive-30d") return "30-day peak from the game archive";
  if (source === "current-rating") return "current rating, no blitz game in the last 30 days";
  return "no blitz rating found";
};

const StatusPill = ({ status }) => (
  <span className={`ccl-status ccl-status-${String(status || "").toLowerCase()}`}>{status || "No request"}</span>
);

const EligibilityMark = ({ ok, label }) => (
  <span className={`ccl-elig ${ok ? "is-ok" : "is-off"}`} title={label}>
    <span aria-hidden="true">{ok ? "✓" : "✕"}</span> {label}
  </span>
);

export default function CclTeams() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [board, setBoard] = useState(null);
  const [mine, setMine] = useState(undefined);
  // The league has its own walkthrough: four steps, on this page only, for a player who has not
  // sent a request yet. Dismissing it is remembered for that member.
  const cclTourRef = useRef(null);
  const [me, setMe] = useState(null);
  const [queue, setQueue] = useState(null);
  const [rosterSize, setRosterSize] = useState(4);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const isAdmin = can("ccl.manage");
  const signedIn = Boolean(typeof localStorage !== "undefined" && localStorage.getItem("adminToken"));

  const load = useCallback(async () => {
    try {
      const nextBoard = await safeFetchJson(`${API_BASE}/api/ccl/board`);
      setBoard(nextBoard);
      if (nextBoard?.rosterSize) setRosterSize((current) => (current === 4 ? nextBoard.rosterSize : current));
    } catch (err) {
      setError(err.message || "Could not load the CCL page.");
    }

    try {
      const me = await safeFetchJson(`${API_BASE}/api/ccl/me`, { headers: withAuthHeader() });
      setMe(me || null);
      setMine(me?.request || null);
    } catch (err) {
      setMine(null);
      setMe(null);
    }

    if (can("ccl.manage")) {
      try {
        const nextQueue = await safeFetchJson(`${API_BASE}/api/ccl/requests`, { headers: withAuthHeader() });
        setQueue(nextQueue?.requests || []);
      } catch (err) {
        setQueue([]);
      }
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Four steps, in the order a player goes through them. Same component and look as the knockout
  // walkthrough, and only ever on this page: a player with no request in, who has not dismissed it.
  useEffect(() => {
    if (!signedIn || !me || mine || isAdmin) return undefined;
    const key = `ccl-walkthrough-dismissed:${me.email || localStorage.getItem("userEmail") || "member"}`;
    if (localStorage.getItem(key) === "1") return undefined;

    const stop = () => {
      localStorage.setItem(key, "1");
      cclTourRef.current?.destroy();
      cclTourRef.current = null;
    };

    const timer = setTimeout(() => {
      const tour = driver({
        animate: true,
        smoothScroll: true,
        allowScroll: true,
        overlayOpacity: 0.72,
        overlayClickBehavior: "none",
        stagePadding: 8,
        stageRadius: 12,
        showProgress: true,
        progressText: "Step {{current}} of {{total}}",
        nextBtnText: "Next",
        prevBtnText: "Back",
        doneBtnText: "Got it",
        closeBtnLabel: "Close the walkthrough",
        popoverClass: "ccl-tour",
        onCloseClick: stop,
        onDestroyed: stop,
        steps: [
          {
            element: "#ccl-tour-chesscom",
            popover: {
              title: "Your Chess.com account",
              description: "Your team number comes from this account, so it has to be the Chess.com account on your profile. If it is not connected, this is where you connect it.",
              side: "bottom",
              showButtons: ["next", "close"]
            }
          },
          {
            element: "#ccl-tour-send",
            popover: {
              title: "Send your request",
              description: "One request, from that account. We read your blitz games and account age straight from Chess.com.",
              side: "bottom",
              showButtons: ["next", "previous", "close"]
            }
          },
          {
            element: "#ccl-tour-next",
            popover: {
              title: "What happens next",
              description: "The admin reviews the request. Once it is approved you join the approved pool, and the admin places you on a team.",
              side: "bottom",
              showButtons: ["next", "previous", "close"]
            }
          },
          {
            element: "#ccl-tour-number",
            popover: {
              title: "The number",
              description: "Your team's division comes from the mean of its top four players' 30-day peak blitz ratings, fixed when the team is locked.",
              side: "top",
              showButtons: ["previous", "close"]
            }
          }
        ]
      });
      cclTourRef.current = tour;
      tour.drive(0);
    }, 900);

    return () => clearTimeout(timer);
  }, [signedIn, me, mine, isAdmin]);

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

  const submitRequest = () => {
    // Nothing to send without a linked account: go straight to the same profile walkthrough the
    // tournament registration uses, instead of asking the server and bouncing off its refusal.
    if (me && me.chessComLinked === false) {
      window.location.href = CCL_CONNECT_URL;
      return;
    }
    act("submit", async () => {
    const result = await safeFetchJson(`${API_BASE}/api/ccl/requests`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
    }, { retries: 0, timeoutMs: 30000 }).catch((err) => {
      // Exactly the tournament-registration flow: an unlinked account is sent to the profile
      // walkthrough that connects Chess.com, and comes back here afterwards.
      if (/Chess\.com account/i.test(err.message || "")) {
        window.location.href = CCL_CONNECT_URL;
        return null;
      }
      throw err;
    });
    if (result) setMine(result?.request || null);
    }, "Request submitted. It stays pending until the admin reviews it.");
  };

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

  const teams = board?.teams || [];
  const pending = useMemo(() => (queue || []).filter((request) => request.status === "Pending"), [queue]);
  const approved = useMemo(() => (queue || []).filter((request) => request.status === "Approved" && !(request.problems || []).length), [queue]);
  const approvedIneligible = useMemo(() => (queue || []).filter((request) => request.status === "Approved" && (request.problems || []).length > 0), [queue]);

  return (
    <div className="ccl-page">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={setSidebarOpen} />

      <main className="ccl-main">
        <header className="ccl-hero">
          <p className="ccl-eyebrow">Team registration · {board?.season || "Spring 2027"}</p>
          <h1>Collegiate League</h1>
          <p className="ccl-lede">
            A team's division is set by the mean of its top four players' 30-day peak Chess.com blitz
            ratings, fixed when the team is locked. Send a request from the Chess.com account on your
            profile; the admin approves it and places you on a team.
          </p>
          <div className="ccl-hero-facts">
            <span><strong>{board?.minRoster ?? 4}–{board?.maxRoster ?? 8}</strong> players per team</span>
            <span><strong>{board?.minBlitzGames ?? 25}</strong> rated blitz games needed</span>
            <span><strong>{board?.minAccountDays ?? 90}</strong> day old Chess.com account</span>
            <span>One team per player, per season</span>
            <span>Registration closes <strong>{formatDate(board?.deadline)}</strong></span>
          </div>
        </header>

        {error && <p className="ccl-banner ccl-banner-error" role="alert">{error}</p>}
        {notice && <p className="ccl-banner ccl-banner-ok" role="status">{notice}</p>}

        {/* ── MY REQUEST ── */}
        <section className="ccl-card ccl-mine" id="ccl-tour-next">
          <div className="ccl-card-head">
            <h2>Your request</h2>
            {mine && <StatusPill status={mine.status} />}
          </div>

          {!signedIn && mine === null && (
            <p className="ccl-muted">
              <Link to="/login">Sign in</Link> to send a request from the Chess.com account on your profile.
            </p>
          )}

          {signedIn && me?.chessComLinked === false && (
            <div className="ccl-connect" id="ccl-tour-chesscom">
              <p className="ccl-muted">Connect your Chess.com account on your profile.</p>
              <a className="ccl-btn ccl-btn-primary" href={CCL_CONNECT_URL}>
                Connect Chess.com
              </a>
            </div>
          )}

          {signedIn && me?.chessComLinked !== false && (
            <div className="ccl-form" id="ccl-tour-chesscom">
              <label>Chess.com account on your profile</label>
              <div className="ccl-form-row">
                <span className="ccl-linked-handle">@{me?.chessComUsername || "…"}</span>
                <button type="button" id="ccl-tour-send" className="ccl-btn ccl-btn-primary" disabled={busy === "submit"} onClick={submitRequest}>
                  {busy === "submit" ? "Reading Chess.com…" : mine ? "Send again" : "Send request"}
                </button>
              </div>
              <p className="ccl-hint">
                We read your blitz games from the last 30 days and your account age straight from Chess.com.
                Nothing is posted to your account.
              </p>
            </div>
          )}

          {mine && (
            <div className="ccl-mine-body">
              <div className="ccl-mine-values">
                <div>
                  <span className="ccl-label">You</span>
                  <div className="ccl-mine-identity">
                    <Avatar member={mine} />
                    <Link className="ccl-mine-name" to={profileHref(mine.name || mine.chessComUsername)}>
                      {mine.name || mine.chessComUsername}
                    </Link>
                  </div>
                  <span className="ccl-source">@{mine.chessComUsername}</span>
                </div>
                <div>
                  <span className="ccl-label">Blitz value</span>
                  <strong className="ccl-big">{mine.blitz?.value || "—"}</strong>
                  <span className="ccl-source">{sourceLabel(mine.blitz?.source)}</span>
                  {mine.blitz?.peakDate && <span className="ccl-source">reached {formatDate(mine.blitz.peakDate)}</span>}
                </div>
                <div>
                  <span className="ccl-label">Team</span>
                  <strong className="ccl-big">{mine.team ? `Team ${mine.team}` : "Not placed yet"}</strong>
                  <span className="ccl-source">{mine.chessComUsername}</span>
                </div>
              </div>
              <div className="ccl-elig-row">
                <EligibilityMark ok={mine.eligibility?.blitzGames} label={`${mine.blitz?.totalBlitzGames ?? 0} rated blitz games`} />
                <EligibilityMark ok={mine.eligibility?.accountAge} label={`account ${mine.blitz?.accountAgeDays ?? "?"} days old`} />
              </div>
              {mine.status === "Rejected" && (
                <p className="ccl-muted">The admin rejected this request. You can send it again if something was wrong with it.</p>
              )}
            </div>
          )}
        </section>

        {/* ── THE FOUR TEAMS ── */}
        <section className="ccl-teams" id="ccl-tour-number">
          {teams.map((team) => (
            <article key={team.label} className={`ccl-team ${team.locked ? "is-locked" : ""}`}>
              <div className="ccl-team-head">
                <div>
                  <span className="ccl-team-label">Team {team.label}</span>
                  <span className="ccl-team-count">
                    {team.members.length} player{team.members.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="ccl-team-average">
                  <strong>{team.average ?? "—"}</strong>
                  <span>top-four mean</span>
                </div>
              </div>

              {team.locked && (
                <p className="ccl-locked-line">
                  Locked {formatDate(team.lockedAt)} at <strong>{team.lockedAverage ?? "—"}</strong>
                  {team.average !== null && team.lockedAverage !== null && team.average !== team.lockedAverage && (
                    <span className="ccl-drift"> (now reads {team.average})</span>
                  )}
                </p>
              )}

              {team.warnings?.length > 0 && (
                <ul className="ccl-warnings">
                  {team.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              )}

              {team.members.length === 0 ? (
                <p className="ccl-muted">Nobody assigned yet.</p>
              ) : (
                <ul className="ccl-members">
                  {team.members.map((member) => (
                    <li key={member.requestId}>
                      <Avatar member={member} />
                      <MemberName name={member.name} handle={member.chessComUsername} />
                      <span className="ccl-member-handle">@{member.chessComUsername}</span>
                      <span className="ccl-member-value">{member.blitz.value || "—"}</span>
                      {isAdmin && (
                        <button
                          type="button"
                          className="ccl-remove"
                          disabled={busy === `remove-${member.requestId}`}
                          onClick={() => removeFromTeam(member)}
                          title={`Take ${member.name || member.chessComUsername} off Team ${team.label}`}
                        >
                          Remove
                        </button>
                      )}
                      {member.problems?.length > 0 && <span className="ccl-member-flag">not eligible</span>}
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </section>

        {board?.pool?.length > 0 && (
          <section className="ccl-card">
            <div className="ccl-card-head"><h2>Approved, not yet placed</h2></div>
            <ul className="ccl-members ccl-pool">
              {board.pool.map((member) => (
                <li key={member.requestId}>
                  <Avatar member={member} />
                  <MemberName name={member.name} handle={member.chessComUsername} />
                  <span className="ccl-member-handle">@{member.chessComUsername}</span>
                  <span className="ccl-member-value">{member.blitz.value || "—"}</span>
                  {isAdmin && (
                    <button
                      type="button"
                      className="ccl-remove ccl-remove-danger"
                      disabled={busy === `delete-${member.requestId}`}
                      onClick={() => removeFromSeason(member)}
                      title={`Remove ${member.name || member.chessComUsername} from the season`}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {board?.ineligible?.length > 0 && (
          <section className="ccl-card">
            <div className="ccl-card-head"><h2>Approved, not eligible yet</h2></div>
            <p className="ccl-hint">
              These players are kept out of the split and out of every team until they meet the rulebook's
              two conditions: 25 rated blitz games and a Chess.com account at least 90 days old.
            </p>
            <ul className="ccl-admin-list">
              {board.ineligible.map((member) => (
                <li key={member.requestId}>
                  <div className="ccl-admin-who">
                    <Avatar member={member} />
                    <Link className="ccl-admin-name" to={profileHref(member.name || member.chessComUsername)}>{member.name || member.chessComUsername}</Link>
                    <span className="ccl-member-handle">@{member.chessComUsername}</span>
                    <span className="ccl-admin-value">{member.blitz.value || "—"}</span>
                  </div>
                  <span className="ccl-ineligible-why">{member.problems.join(" · ")}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* ── ADMIN ── */}
        {isAdmin && (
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
          </section>
        )}
      </main>

      <Footer />
    </div>
  );
}
