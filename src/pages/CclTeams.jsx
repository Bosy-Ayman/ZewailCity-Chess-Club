import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import { can } from "../utils/adminAccess";
import {
  cclTourCloseHandler,
  getCclTourStage,
  setCclTourStage,
  startCclConnectStep,
  startCclSendStep,
  startCclSentSteps
} from "../utils/cclTour";
import PastSeasonCard, { Avatar, useWideViewport } from "../components/CclPastSeasonCard";
import CclAdminPanel from "./CclAdminPanel";
import "./CclTeams.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const TEAM_LABELS = ["A", "B", "C", "D"];

// "13 Feb - 24 Apr 2027" from the season's two dates, so the chip stays one short line.
const seasonSpan = (start, end) => {
  const read = (value) => {
    const text = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const date = new Date(`${text}T12:00:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const from = read(start);
  const to = read(end);
  if (!from || !to) return "";
  const day = (date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day(from)} \u2013 ${day(to)} ${to.getFullYear()}`;
};

// The app's own member profile route, the one the community page links to.
const profileHref = (name) => `/profile?name=${encodeURIComponent(name || "")}`;

// Where a member actually links Chess.com: the Chess.com card in the profile's settings, the
// same control the profile uses. Not the knockout walkthrough, which is a tournament-only page.
const CCL_CONNECT_URL = "/profile?tab=settings&returnTo=%2Fccl&cclTour=1#chesscom-account";

// A team's roster: open on a wide screen, folded on a phone so four teams' names do not bury the
// page. The captain is named on the card itself, above this.
const TeamRoster = ({ team }) => {
  const wide = useWideViewport();
  const [open, setOpen] = useState(wide);
  useEffect(() => { setOpen(wide); }, [wide]);
  if (!team.members.length) return <p className="ccl-muted">Nobody assigned yet.</p>;
  return (
    <details
      className="ccl-team-roster"
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== open) setOpen(next);
      }}
    >
      <summary>Squad ({team.members.length})</summary>
      <ul className="ccl-members">
        {team.members.map((member) => (
          <li key={member.requestId}>
            <Avatar member={member} />
            <MemberName name={member.name} handle={member.chessComUsername} />
            <span className="ccl-member-handle">@{member.chessComUsername}</span>
            <span className="ccl-member-value">{member.blitz.value || "—"}</span>
            {member.problems?.length > 0 && <span className="ccl-member-flag">not eligible</span>}
          </li>
        ))}
      </ul>
    </details>
  );
};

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
  // The admin panel is a page of its own now; this page only shows what a player needs.
  const isAdmin = can("ccl.manage");
  const signedIn = Boolean(typeof localStorage !== "undefined" && localStorage.getItem("adminToken"));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try {
      const nextBoard = await safeFetchJson(`${API_BASE}/api/ccl/board`);
      setBoard(nextBoard);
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
  }, []);

  useEffect(() => { load(); }, [load]);


  // The admin block is the heaviest thing on the page and it sits at the bottom, so it is not
  // built until it is nearly on screen. A visitor never gets it; an admin gets it as they scroll.
  const [adminNear, setAdminNear] = useState(false);
  const adminZoneRef = useRef(null);

  useEffect(() => {
    if (!isAdmin || adminNear) return undefined;
    const node = adminZoneRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setAdminNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setAdminNear(true);
        observer.disconnect();
      }
    }, { rootMargin: "600px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [isAdmin, adminNear]);

  // The link she already has, /ccl/admin, lands on the admin block at the bottom of this page.
  useEffect(() => {
    if (!isAdmin || typeof window === "undefined" || window.location.hash !== "#ccl-admin") return undefined;
    const node = document.getElementById("ccl-admin");
    if (node) node.scrollIntoView({ block: "start" });
    return undefined;
  }, [isAdmin]);

  // The walkthrough is staged: one card at a time, each earned by what the member has done.
  // Nothing later than their current step is ever shown, and dismissing it ends it for good.
  useEffect(() => {
    if (!signedIn || !me || isAdmin) return undefined;
    const email = String(me.email || localStorage.getItem("userEmail") || "member").toLowerCase();
    const stage = getCclTourStage(email);
    if (stage === "done") return undefined;
    const close = cclTourCloseHandler(email, cclTourRef);

    const timer = setTimeout(() => {
      if (me.chessComLinked === false) {
        if (stage !== "connect" && stage !== "settings") {
          setCclTourStage(email, "connect");
          cclTourRef.current = startCclConnectStep(close);
        }
        return;
      }
      if (!mine) {
        if (stage !== "send" && stage !== "sent") {
          setCclTourStage(email, "send");
          cclTourRef.current = startCclSendStep(close);
        }
        return;
      }
      if (stage !== "sent") {
        setCclTourStage(email, "sent");
        cclTourRef.current = startCclSentSteps(close);
      }
    }, 900);

    return () => clearTimeout(timer);
  }, [signedIn, me, mine, isAdmin]);

  // "How it works" starts the walkthrough again from the stage the member is actually at, even if
  // they closed it earlier. It never re-enables the automatic cards for a member who dismissed them.
  const replayWalkthrough = () => {
    if (!signedIn) return;
    cclTourRef.current?.destroy();
    cclTourRef.current = null;
    const email = String(me?.email || localStorage.getItem("userEmail") || "member").toLowerCase();
    const close = cclTourCloseHandler(email, cclTourRef);
    if (me && me.chessComLinked === false) {
      cclTourRef.current = startCclConnectStep(close);
    } else if (!mine) {
      cclTourRef.current = startCclSendStep(close);
    } else {
      cclTourRef.current = startCclSentSteps(close);
    }
  };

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
    // Read the answer here rather than through safeFetchJson, so the one refusal that means
    // "connect your account first" can be told apart from every other refusal. Anything else is
    // shown to the member as it is; bouncing them to settings on any message mentioning Chess.com
    // is what sent people in a circle.
    const response = await fetch(`${API_BASE}/api/ccl/requests`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      if (result?.requiresChessIdentity) {
        window.location.href = CCL_CONNECT_URL;
        return;
      }
      throw new Error(result?.error || "Could not send the request.");
    }
    if (result) setMine(result?.request || null);
    }, "Request submitted. It stays pending until the admin reviews it.");
  };

  const teams = board?.teams || [];
  const season = board?.seasonInfo || null;

  // The banner is the season's own picture and nothing else. A season without one shows none; no
  // file that ships with the site stands in for it.
  const banner = season?.banner || null;
  const pastSeasons = board?.pastSeasons || [];
  const span = seasonSpan(season?.startsOn, season?.endsOn);
  // Registration is open until the season's own deadline passes; no deadline means the page says
  // nothing about a closing date it does not have.
  const deadlineDate = season?.deadline ? new Date(season.deadline) : null;
  const registrationOpen = !deadlineDate || Number.isNaN(deadlineDate.getTime())
    ? true
    : new Date() <= new Date(deadlineDate.getTime() + 24 * 60 * 60 * 1000);

  return (
    <div className="ccl-page">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={setSidebarOpen} />

      <main className="ccl-main">
        {/* The top of the page, in the order a player reads it: what this is, the season's own
            artwork, the two dates they came for, then what it takes to join. Every block has its
            own room, and the text keeps a comfortable measure instead of running the full width. */}
        <header className="ccl-hero">
          <p className="ccl-eyebrow">Team registration · {board?.season || "Spring 2027"}</p>
          <div className="ccl-hero-title">
            <h1>Collegiate League</h1>
            <span className={`ccl-hero-status ${registrationOpen ? "is-open" : "is-closed"}`}>
              {registrationOpen ? "Registration open" : "Registration closed"}
            </span>
          </div>
          {/* The season's own artwork: shown whole, never cropped or recoloured. A season with no
              banner shows none - the old season's picture never carries over. */}
          {banner?.url && (
            <img loading="eager" decoding="async"
              className="ccl-season-banner"
              src={banner.url}
              alt={banner.alt || "Chess.com Collegiate Chess League artwork"}
              width="1280"
              height="718"
              decoding="async"
            />
          )}
          {/* The two dates a player came for, on their own row, before anything else. */}
          <div className="ccl-key-dates">
            {season?.deadline && (
              <div className="ccl-key-date">
                <span className="ccl-key-date-label">Registration closes</span>
                <strong className="ccl-key-date-value">{formatDate(season.deadline)}</strong>
              </div>
            )}
            {span && (
              <div className="ccl-key-date">
                <span className="ccl-key-date-label">Season</span>
                <strong className="ccl-key-date-value">{span}</strong>
              </div>
            )}
          </div>
          <div className="ccl-hero-actions">
            {signedIn ? (
              <a className="ccl-btn ccl-btn-primary" href="#ccl-tour-next">Send your request</a>
            ) : (
              <Link className="ccl-btn ccl-btn-primary" to="/login">Sign in to request a place</Link>
            )}
            <span className="ccl-hero-note">From the Chess.com account on your profile</span>
          </div>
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
          </div>
        </header>

        {/* ── OVERVIEW ── What the league is, before the form that joins it. */}
        <section className="ccl-card ccl-overview" aria-labelledby="ccl-overview-heading">
          <div className="ccl-card-head">
            <h2 id="ccl-overview-heading">About the league</h2>
          </div>
          <p className="ccl-overview-text">
            The Collegiate Chess League is Chess.com's university league: teams of four to eight
            students play 5+2 blitz online, most matches on a Saturday, free, with no travel. Each
            team's division follows the strength of its top four players, so a club can enter more
            than one team and each finds its own level.
          </p>
          <p className="ccl-overview-text">
            Joining takes two steps, in this order. The request on this page is the club's own local
            signup, and it is what the button above does. Once the squads are formed, each team's
            captain does the official league registration on the Chess.com side, and the players give
            the captain their enrollment proof. Nobody registers with the league before the squads
            are set.
          </p>
          {season?.announcementUrl && (
            <p className="ccl-overview-link">
              <a href={season.announcementUrl} target="_blank" rel="noreferrer">
                Official {board?.season || season.name} page on Chess.com: registration, prizes and schedule
              </a>
            </p>
          )}
          <p className="ccl-overview-link">
            <a href="https://www.chess.com/join/collegiate-chess-league" target="_blank" rel="noreferrer">
              Chess.com's Collegiate League page
            </a>
          </p>
          <p className="ccl-overview-link">
            <a href="https://www.chess.com/article/view/chesscom-event-rulebook" target="_blank" rel="noreferrer">
              The official Chess.com event rulebook
            </a>
          </p>
        </section>

        {error && <p className="ccl-banner ccl-banner-error" role="alert">{error}</p>}
        {notice && <p className="ccl-banner ccl-banner-ok" role="status">{notice}</p>}

        {/* ── MY REQUEST ── */}
        <section className="ccl-card ccl-mine" id="ccl-tour-next">
          <div className="ccl-card-head">
            <h2>Your request</h2>
            <div className="ccl-card-head-actions">
              {mine && <StatusPill status={mine.status} />}
              {signedIn && (
                <button type="button" className="ccl-tour-link" onClick={replayWalkthrough}>
                  How it works
                </button>
              )}
            </div>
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
                  {team.estimatedDivision && (
                    <span
                      className="ccl-team-division"
                      title={board?.divisionEstimate?.note || "Estimate only: the real division depends on who registers this season."}
                    >
                      est. division {team.estimatedDivision.division}
                    </span>
                  )}
                </div>
              </div>

              {team.captain && (
                <p className="ccl-team-captain">Captain {team.captain}</p>
              )}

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

              <TeamRoster team={team} />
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

        {/* ── PAST SEASONS ── */}
        {pastSeasons.length > 0 && (
          <section className="ccl-card ccl-past" aria-labelledby="ccl-past-heading">
            <div className="ccl-card-head">
              <h2 id="ccl-past-heading">Past seasons</h2>
            </div>
            <ul className="ccl-past-list">
              {pastSeasons.map((entry) => (
                <PastSeasonCard key={entry.name} entry={entry} />
              ))}
            </ul>
          </section>
        )}

        {/* ── ADMIN ── The league's own controls, at the bottom of the page and only for an
            account with the capability. A visitor sees nothing here; the server refuses the same
            requests behind it, so hiding it is not what protects it. */}
        {isAdmin && (
          <section className="ccl-admin-zone" id="ccl-admin" ref={adminZoneRef} aria-labelledby="ccl-admin-heading">
            <div className="ccl-admin-zone-head">
              <h2 id="ccl-admin-heading">League admin</h2>
              <span className="ccl-admin-zone-tag">Admin only</span>
            </div>
            <p className="ccl-hint">
              Everything below this line is the league's admin: the requests, the players, the teams and
              the season itself. Nothing above it is part of the admin, and none of this is public.
            </p>
            {adminNear ? <CclAdminPanel /> : <p className="ccl-hint">The admin loads as you reach it.</p>}
          </section>
        )}

      </main>

      <Footer />
    </div>
  );
}
