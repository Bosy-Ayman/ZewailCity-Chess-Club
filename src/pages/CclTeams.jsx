import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import "./CclTeams.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const TEAM_LABELS = ["A", "B", "C", "D"];

// The four pictures a season can carry, in the order the admin panel offers them.
const SEASON_IMAGE_LABELS = {
  banner: "Banner",
  prizes: "Prize table",
  schedule: "Calendar",
  result: "Winning squad"
};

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

// The initials of a name, for the roster rows that have no member photo. Type, not a picture:
// a generic silhouette reads as a broken image on this dark card.
const initialsOf = (name) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
};

// True on a screen wide enough to hold two columns. A phone is the only place the page folds
// anything: on a wide screen everything is open.
const useWideViewport = () => {
  const [wide, setWide] = useState(() => (typeof window === "undefined" ? true : window.matchMedia("(min-width: 641px)").matches));
  useEffect(() => {
    const query = window.matchMedia("(min-width: 641px)");
    const onChange = (event) => setWide(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return wide;
};

// A Chess.com graphic on the CCL page: the prize table and the season calendar. They are the
// club's own copies in the repo, shown whole. A wide screen shows both open; a phone starts them
// folded, so three pictures do not push the request form a long way down.
const CclFigure = ({ id, heading, src, alt, width, height }) => {
  const wide = useWideViewport();
  const [open, setOpen] = useState(wide);
  useEffect(() => { setOpen(wide); }, [wide]);
  return (
    <details
      className="ccl-figure"
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== open) setOpen(next);
      }}
    >
      <summary>
        <h2 id={id}>{heading}</h2>
      </summary>
      <img src={src} alt={alt} width={width} height={height} decoding="async" />
    </details>
  );
};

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
const CCL_CONNECT_URL = "/profile?tab=settings&returnTo=%2Fccl&cclTour=1#chesscom-account";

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

// The squad a past season played with, and the captain. Open on a wide screen; on a phone it
// starts folded, so eight names do not bury the next season's card.
const PastSquad = ({ entry }) => {
  const wide = useWideViewport();
  const [open, setOpen] = useState(wide);
  useEffect(() => { setOpen(wide); }, [wide]);
  const roster = entry.roster || [];
  if (!roster.length) return null;
  return (
    <details
      className="ccl-squad"
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== open) setOpen(next);
      }}
    >
      <summary>Squad ({roster.length})</summary>
      {entry.captain && <p className="ccl-squad-captain">Captain {entry.captain}</p>}
      <ul className="ccl-squad-list">
        {roster.map((player) => {
          const shown = player.memberName || player.name;
          return (
            <li key={`${player.name}-${player.rating ?? "nr"}`}>
              <span className="ccl-squad-who">
                {/* The member's own photo, the same round avatar the rest of the site uses. A
                    player the app does not know gets their initials instead of a grey face.
                    Both sit in the same box, so every row is the same height. */}
                <span className="ccl-squad-marker">
                  {player.avatarUrl ? (
                    <Avatar member={{ avatarUrl: player.avatarUrl }} />
                  ) : (
                    <span className="ccl-squad-initials" aria-hidden="true">{initialsOf(shown)}</span>
                  )}
                </span>
                {/* The member's own name and profile when the app knows them; the league's name
                    when it does not. Never a guess at who is who. */}
                {player.memberHref ? (
                  <Link className="ccl-squad-name" to={player.memberHref}>{shown}</Link>
                ) : (
                  <span className="ccl-squad-name">{shown}</span>
                )}
              </span>
              {player.rating ? <span className="ccl-squad-rating">{player.rating}</span> : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
};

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
  // The season's own form: its dates, its pictures, and the one-way step that ends it.
  const [seasonDates, setSeasonDates] = useState(null);
  const [nextSeasonName, setNextSeasonName] = useState("");
  const [finishResult, setFinishResult] = useState({ division: "", placement: "", summary: "", won: false });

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

  // The dates form follows the season the server reports, including after a season is finished.
  useEffect(() => {
    const info = board?.seasonInfo;
    if (!info) return;
    setSeasonDates({
      deadline: info.deadline || "",
      startsOn: info.startsOn || "",
      playoffsOn: info.playoffsOn || "",
      endsOn: info.endsOn || ""
    });
  }, [board?.seasonInfo]);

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

  // The season's dates: the four the page prints. Empty means the page leaves that line out.
  const saveSeasonDates = () => act("season-dates", async () => {
    const saved = await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(board?.season || "")}`, {
      method: "PUT",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify(seasonDates || {})
    }, { retries: 0 });
    if (saved?.error) throw new Error(saved.error);
  }, "Season dates saved.");

  // One picture at a time, uploaded from the admin panel. The file never leaves this machine
  // except as the picture itself, and the server refuses anything that is not a real image.
  const uploadSeasonImage = (kind, file) => {
    if (!file) return;
    act(`image-${kind}`, async () => {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("That file could not be read."));
        reader.readAsDataURL(file);
      });
      const bytes = Math.ceil((dataUrl.length * 3) / 4);
      if (bytes > 2 * 1024 * 1024) throw new Error("That picture is larger than 2 MB. Choose a smaller one.");
      const saved = await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(board?.season || "")}/image`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ kind, image: dataUrl })
      }, { retries: 0, timeoutMs: 30000 });
      if (saved?.error) throw new Error(saved.error);
    }, `${SEASON_IMAGE_LABELS[kind] || "Picture"} saved.`);
  };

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
        body: JSON.stringify({
          nextName: nextSeasonName.trim(),
          result: {
            division: finishResult.division === "" ? null : Number(finishResult.division),
            placement: finishResult.placement,
            summary: finishResult.summary,
            won: Boolean(finishResult.won)
          }
        })
      }, { retries: 0, timeoutMs: 30000 });
      if (result?.error) throw new Error(result.error);
      setNotice(result?.note || "Season finished.");
      setNextSeasonName("");
      setFinishResult({ division: "", placement: "", summary: "", won: false });
      await load();
    } catch (err) {
      setError(err.message || "Could not finish the season.");
    } finally {
      setBusy("");
    }
  };

  const teams = board?.teams || [];
  // The season the page is showing comes from the server now: its dates and its pictures. The
  // fallbacks keep an old cached board from breaking the page.
  const season = board?.seasonInfo || null;
  // Only a board from before the season records existed has no seasonInfo; that one still gets
  // the artwork that shipped with the page.
  const banner = season
    ? season.banner
    : { url: "/Images/ccl-spring-2027.jpg", alt: "Chess.com Collegiate Chess League artwork" };
  const pastSeasons = board?.pastSeasons || [];
  const span = seasonSpan(season?.startsOn, season?.endsOn);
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
          {/* The season's own artwork: shown whole, never cropped or recoloured. A season with no
              banner shows none - the old season's picture never carries over. */}
          {banner?.url && (
            <img
              className="ccl-banner"
              src={banner.url}
              alt={banner.alt || "Chess.com Collegiate Chess League artwork"}
              width="1280"
              height="718"
              decoding="async"
            />
          )}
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
            {season?.deadline && (
              <span>Registration closes <strong>{formatDate(season.deadline)}</strong></span>
            )}
            {span && <span>Season <strong>{span}</strong></span>}
          </div>
        </header>

        {/* ── WHAT IT IS ── */}
        <section className="ccl-card ccl-about" aria-labelledby="ccl-about-heading">
          <div className="ccl-card-head">
            <h2 id="ccl-about-heading">About the league</h2>
          </div>
          <ul className="ccl-about-list">
            <li>Games are 5+2 blitz, played online on Chess.com.</li>
            <li>Most matches are on Saturdays, and the two teams can agree to move a match.</li>
            <li>It is free for students, and there is no travel.</li>
          </ul>
          <p className="ccl-about-more">
            The rest of the rules are on{" "}
            <a href="https://www.chess.com/join/collegiate-chess-league" target="_blank" rel="noreferrer">
              Chess.com's Collegiate League page
            </a>.
          </p>
        </section>

        {/* The season's prize table and calendar, kept whole like the banner. A season without
            them shows nothing rather than an empty box. */}
        {(season?.prizes?.url || season?.schedule?.url) && (
          <section className="ccl-figures" aria-label="Prizes and schedule">
            {season?.prizes?.url && (
              <CclFigure
                id="ccl-prizes-heading"
                heading="Prizes"
                src={season.prizes.url}
                alt={season.prizes.alt || "The prize table for this season"}
                width="1280"
                height="720"
              />
            )}
            {season?.schedule?.url && (
              <CclFigure
                id="ccl-schedule-heading"
                heading="Schedule"
                src={season.schedule.url}
                alt={season.schedule.alt || "The schedule for this season"}
                width="1280"
                height="720"
              />
            )}
          </section>
        )}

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

        {/* ── PAST SEASONS ── */}
        {pastSeasons.length > 0 && (
          <section className="ccl-card ccl-past" aria-labelledby="ccl-past-heading">
            <div className="ccl-card-head">
              <h2 id="ccl-past-heading">Past seasons</h2>
            </div>
            <ul className="ccl-past-list">
              {pastSeasons.map((entry) => (
                <li key={entry.name} className="ccl-past-item">
                  {entry.resultPicture?.url && (
                    <img
                      className="ccl-past-photo"
                      src={entry.resultPicture.url}
                      alt={entry.resultPicture.alt || `${entry.name} squad`}
                      width="526"
                      height="701"
                      loading="lazy"
                      decoding="async"
                    />
                  )}
                  <div className="ccl-past-body">
                    <h3>{entry.name}</h3>
                    {(entry.result?.placement || entry.result?.division) && (
                      <p className="ccl-past-placement">
                        {entry.result.placement || "Played"}
                        {entry.result.division ? ` · Division ${entry.result.division}` : ""}
                      </p>
                    )}
                    {entry.result?.summary && <p className="ccl-past-summary">{entry.result.summary}</p>}
                    <PastSquad entry={entry} />
                    {entry.archiveUrl && (
                      <p className="ccl-past-archive-line">
                        <a className="ccl-past-archive" href={entry.archiveUrl} target="_blank" rel="noreferrer">
                          Season archive
                        </a>
                      </p>
                    )}
                  </div>
                  {/* The season's matches, as a plain record. Wide screens only: the phone keeps the
                      card short. Group stage first, then the playoffs, in the order they were played. */}
                  {(entry.matches || []).length > 0 && (
                    <div className="ccl-past-matches">
                      <h4>Matches</h4>
                      <ul>
                        {entry.matches.map((match, index) => {
                          const previous = entry.matches[index - 1];
                          const newStage = !previous || previous.stage !== match.stage;
                          return (
                            <React.Fragment key={`${match.stage}-${match.round}-${index}`}>
                              {newStage && <li className="ccl-match-stage">{match.stage}</li>}
                              <li className={match.result === "Won" ? "ccl-match is-win" : "ccl-match is-loss"}>
                                <span className="ccl-match-round">{match.round}</span>
                                <span className="ccl-match-opponent">{match.opponent}</span>
                                <span className="ccl-match-score">{match.score}</span>
                                <span className="ccl-match-result">{match.result === "Won" ? "W" : "L"}</span>
                              </li>
                            </React.Fragment>
                          );
                        })}
                      </ul>
                    </div>
                  )}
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

            <h3 className="ccl-subhead">Season</h3>
            <p className="ccl-hint">
              {season?.name || board?.season} is the season the page shows. Its dates and pictures live here,
              so the next season needs no code change: upload its artwork, set its dates, and it is what
              visitors see.
            </p>
            <div className="ccl-season-dates">
              {[["deadline", "Registration closes"], ["startsOn", "Regular season starts"], ["playoffsOn", "Playoffs start"], ["endsOn", "Season ends"]].map(([key, label]) => (
                <label key={key}>
                  <span>{label}</span>
                  <input
                    type="date"
                    value={seasonDates?.[key] || ""}
                    onChange={(event) => setSeasonDates({ ...(seasonDates || {}), [key]: event.target.value })}
                  />
                </label>
              ))}
            </div>
            <div className="ccl-split-row">
              <button
                type="button"
                className="ccl-btn ccl-btn-primary"
                disabled={busy === "season-dates"}
                onClick={saveSeasonDates}
              >
                Save dates
              </button>
            </div>

            <div className="ccl-season-images">
              {Object.entries(SEASON_IMAGE_LABELS).map(([kind, label]) => (
                <label key={kind} className="ccl-season-image">
                  <span>{label}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={busy === `image-${kind}`}
                    onChange={(event) => uploadSeasonImage(kind, event.target.files?.[0])}
                  />
                  <em>PNG, JPEG or WebP, up to 2 MB</em>
                </label>
              ))}
            </div>

            <h3 className="ccl-subhead">Finish season</h3>
            <p className="ccl-hint">
              Records the result, moves this season into Past seasons, and starts the next one. The new
              season begins empty: upload its banner, prize table and calendar, and set its dates, or the
              page shows it with no artwork.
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
              <label>
                <span>Division</span>
                <input
                  type="number"
                  min="1"
                  value={finishResult.division}
                  onChange={(event) => setFinishResult({ ...finishResult, division: event.target.value })}
                />
              </label>
              <label>
                <span>Placement</span>
                <input
                  type="text"
                  placeholder="Champions"
                  value={finishResult.placement}
                  onChange={(event) => setFinishResult({ ...finishResult, placement: event.target.value })}
                />
              </label>
              <label>
                <span>Result line</span>
                <input
                  type="text"
                  placeholder="Won the Division 16 championship."
                  value={finishResult.summary}
                  onChange={(event) => setFinishResult({ ...finishResult, summary: event.target.value })}
                />
              </label>
            </div>
            <div className="ccl-split-row">
              <label className="ccl-check">
                <input
                  type="checkbox"
                  checked={finishResult.won}
                  onChange={(event) => setFinishResult({ ...finishResult, won: event.target.checked })}
                />
                <span>We won it</span>
              </label>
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
      </main>

      <Footer />
    </div>
  );
}
