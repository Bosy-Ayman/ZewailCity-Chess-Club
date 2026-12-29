import { useEffect, useState, useCallback, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import ChessHubPgnReplay from "../components/ChessHubPgnReplay";
import ChessHubAvatar from "../components/ChessHubAvatar";
import { withAuthHeader } from "../utils/authHeaders";
import { breakableText, buildSeasonStandings, hasPoints, memberChessPath, playerHref, playerKeyOf, rankRows } from "../utils/chessHubStandings";
import { downloadSeasonCard } from "../utils/seasonCard";
import { buildWeeklyPuzzle, isoWeekKey } from "../utils/chessHubPuzzle";
import AddPuzzleToChallenge from "../components/AddPuzzleToChallenge";
import { TIERS, tierForPoints, tierProgress } from "../utils/chessHubTiers";
import ChampionPodium from "../components/ChampionPodium";
import { CardGridSkeleton, SkeletonBox, TournamentCardGridSkeleton } from "../components/Skeleton";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

// Results is one list, newest first: the old "Recent Results" list and the old
// "Archive" tab held the same tournaments, so they are one tab now. The next club night
// that "Upcoming" used to carry sits at the top of the page, above the tabs.
const TABS = [
  { id: "live", label: "Live" },
  { id: "results", label: "Results" },
  { id: "season", label: "Season" },
  { id: "puzzle", label: "Weekly Puzzle" },
  { id: "games", label: "Featured Games" },
  { id: "club", label: "Club Games" }
];

// No medals: a place is a number. The top three are read as rank, face, name, points.

// Statuses come from computeHubStatus, which may also return an admin override or a
// raw Chess.com status. Anything unexpected is shown verbatim rather than hidden.
const STATUS_LABELS = {
  upcoming: "Upcoming",
  live: "Live",
  completed: "Completed",
  finished: "Completed",
  ongoing: "Live",
  registration: "Upcoming"
};

const statusMeta = (status) => {
  const raw = String(status || "").trim().toLowerCase();
  const key = ["live", "ongoing", "registration"].includes(raw) ? "live"
    : ["completed", "finished"].includes(raw) ? "completed"
    : raw === "upcoming" ? "upcoming"
    : "unknown";
  return { key, label: STATUS_LABELS[raw] || (raw ? raw : "Unknown") };
};

const formatDate = (value) => {
  if (!value) return "Date to be confirmed";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date to be confirmed";
  return date.toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
  });
};

// A season runs over months, so its dates are printed without a time or a weekday.
const formatSeasonDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", { day: "numeric", month: "short", year: "numeric" });
};

const inSeasonWindow = (tournament, season) => {
  if (!season) return true;
  const time = new Date(tournament?.startsAt || tournament?.finishesAt || 0).getTime();
  if (!Number.isFinite(time) || time <= 0) return false;
  const from = season.startsOn ? new Date(season.startsOn).getTime() : null;
  // endsOn is the last day the season counts. The window ends where the next season begins,
  // so its boundary is the day after: a night on the closing day still belongs to this season.
  const to = season.endsOn ? new Date(new Date(season.endsOn).getTime() + 24 * 60 * 60 * 1000).getTime() : null;
  if (from && time < from) return false;
  if (to && time >= to) return false;
  return true;
};

const seasonRangeLabel = (season) => {
  if (!season) return "";
  const from = formatSeasonDate(season.startsOn);
  if (!from) return "";
  const to = season.endsOn ? formatSeasonDate(season.endsOn) : "now";
  return `${from} – ${to}`;
};

const formatMonth = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unknown";
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
};

// Chess.com publishes a time control as raw seconds ("600") or base+increment
// ("180+2"). Nobody reads "600" as ten minutes, so say what it means.
const formatTimeControl = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const [base, increment] = raw.split("+");
  const seconds = Number(base);
  if (!Number.isFinite(seconds) || seconds <= 0) return raw;
  const minutes = seconds % 60 === 0 ? `${seconds / 60} min` : `${Math.round(seconds / 60)} min`;
  const extra = Number(increment);
  return Number.isFinite(extra) && extra > 0 ? `${minutes} + ${extra}s` : minutes;
};

const chessComCardLink = (url) => url || null;

// Every player name leads to that player's own page, whether they are a linked member
// or a raw Chess.com handle. The player page says which of the two it is showing.
// A club game's date, short enough for a row: the day it finished.
const formatClubGameDate = (value) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

const PlayerName = ({ row }) => (
  <Link className="chub-player" to={playerHref(row)}>
    {/* A raw result row carries memberAvatarUrl; a season standings entry carries the
        same picture as avatarUrl. Reading both keeps one rule for every list on the
        page instead of initials wherever the field name happens to differ. */}
    <ChessHubAvatar
      src={row.memberAvatarUrl || row.avatarUrl}
      fallbackSrc={row.memberChessComAvatarUrl || row.chessComAvatarUrl}
      name={row.memberName || row.username}
      size={22}
    />
    <span>{row.memberName || row.username}</span>
  </Link>
);

// A season tier turns a points total into a rank with a next step. The bands live in
// chessHubTiers.js, so the leader card, the podium and the table cannot disagree about
// which tier a player is in.
const TierChip = ({ points, compact = false }) => {
  const tier = tierForPoints(points);
  return (
    <span
      className={`chub-tier chub-tier-${tier.id}${compact ? " chub-tier--compact" : ""}`}
      title={`${tier.name} tier — from ${tier.min} season points`}
    >
      <span className="chub-tier-glyph" aria-hidden="true">{tier.glyph}</span>
      <span className="chub-tier-name">{tier.name}</span>
    </span>
  );
};

// Progress through the current tier band. It is drawn from the score alone, so nothing
// here recomputes on scroll and nothing needs a second data source.
const XpBar = ({ points, label }) => {
  const progress = tierProgress(points);
  return (
    <span
      className="chub-xp"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress.percent}
      aria-label={label || `${progress.tier.name} tier progress`}
    >
      <span className="chub-xp-fill" style={{ width: `${progress.percent}%` }} />
    </span>
  );
};

// Who is leading the season, next to the title, so the Hub opens on a standing instead
// of on whatever the schedule happens to hold. It repeats only what the stored results
// already say; a visitor who is not a member sees the same card as everyone else.
const SeasonLeader = ({ leader, playerCount }) => {
  if (!leader) return null;
  const progress = tierProgress(leader.points);
  const name = leader.memberName || leader.username;
  return (
    <aside className="chub-leader" aria-label="Season leader">
      <span className="chub-leader-kicker">Season leader</span>
      <div className="chub-leader-body">
        <span className="chub-leader-crest">
          <ChessHubAvatar src={leader.avatarUrl} fallbackSrc={leader.chessComAvatarUrl} name={name} size={52} />
          <span className="chub-leader-glyph" aria-hidden="true">{progress.tier.glyph}</span>
        </span>
        <span className="chub-leader-id">
          <Link className="chub-leader-name" to={playerHref(leader)}>{name}</Link>
          <TierChip points={leader.points} compact />
        </span>
      </div>
      <div className="chub-leader-score">
        <span className="chub-leader-points">{leader.hasPoints ? leader.points : "–"}</span>
        <span className="chub-leader-points-label">season points</span>
      </div>
      <XpBar points={leader.points} label={`${name} tier progress`} />
      <span className="chub-leader-next">
        {progress.atTop
          ? "Top tier — King ♚"
          : `${progress.toNext} more ${progress.toNext === 1 ? "point" : "points"} to ${progress.next.name} ${progress.next.glyph}`}
      </span>
      <span className="chub-leader-meta">
        <span>{leader.tournaments} {leader.tournaments === 1 ? "night" : "nights"}</span>
        <span>{leader.wins} {leader.wins === 1 ? "win" : "wins"}</span>
        {leader.bestPlace ? <span>best #{leader.bestPlace}</span> : null}
        {playerCount ? <span>{playerCount} ranked players</span> : null}
      </span>
    </aside>
  );
};

// The top three of the season as a podium, carrying the same tier and progress
// treatment the leader card uses, so a standing reads the same everywhere on the page.
const LeaderboardPodium = ({ rows }) => {
  const top = (rows || []).slice(0, 3);
  if (!top.length) return null;
  return (
    <div className="chub-lb-podium" aria-label="Top three of the season">
      {top.map((row, index) => {
        const place = index + 1;
        const name = row.memberName || row.username;
        return (
          <article key={row.key} className={`chub-lb-slot chub-lb-slot-${place}`}>
            <span className="chub-lb-place">{place}</span>
            <ChessHubAvatar src={row.avatarUrl} fallbackSrc={row.chessComAvatarUrl} name={name} size={place === 1 ? 60 : 50} />
            <span className="chub-lb-id">
              <Link className="chub-lb-name" to={playerHref(row)}>{name}</Link>
              <span className="chub-lb-meta">
                {row.tournaments} {row.tournaments === 1 ? "night" : "nights"} · {row.wins} {row.wins === 1 ? "win" : "wins"} · <TierChip points={row.points} compact />
              </span>
            </span>
            <span className="chub-lb-points">{row.hasPoints ? row.points : "–"}<span>pts</span></span>
          </article>
        );
      })}
    </div>
  );
};

// Compact top-three presentation. Shared places are shown as-is, never re-ranked.
const Podium = ({ rows, avatarSize = 0 }) => {
  const top = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3);
  if (!top.length) return null;
  // Two places sit side by side instead of leaving a third track empty, and a single
  // place stays a card rather than stretching across the whole row.
  const shape = top.length === 2 ? " chub-podium--pair" : top.length === 1 ? " chub-podium--solo" : "";
  return (
    <div className={`chub-podium${avatarSize ? " chub-podium--faces" : ""}${shape}`} aria-label="Top finishers">
      {top.map((row) => {
        const name = row.memberName || row.username;
        // First place is the biggest face on the page, second and third are still big
        // enough to recognise a person. A card keeps the small size it already had.
        const face = avatarSize ? Math.round(avatarSize * (Number(row.place) === 1 ? 1.45 : 1.2)) : 0;
        return (
          <div key={`${row.place}-${row.username}`} className={`chub-podium-slot chub-podium-${row.place}`}>
            <span className="chub-podium-rank">{row.place}</span>
            {face > 0 && (
              <ChessHubAvatar src={row.memberAvatarUrl} fallbackSrc={row.memberChessComAvatarUrl} name={name} size={face} />
            )}
            <span className="chub-podium-name">
              {face > 0 ? <Link className="chub-podium-link" to={playerHref(row)}>{name}</Link> : <PlayerName row={row} />}
            </span>
            {hasPoints(row) && <span className="chub-podium-points">{row.points}</span>}
          </div>
        );
      })}
    </div>
  );
};

// Ranked list. A row without a published place renders as unranked, not as guess.
const RankedList = ({ rows, limit, compact = false }) => {
  const shown = typeof limit === "number" ? rows.slice(0, limit) : rows;
  if (!shown.length) return null;
  return (
    <ol className={`chub-standings ${compact ? "compact" : ""}`}>
      {shown.map((row) => (
        <li key={`${row.place}-${row.username}`} className="chub-standing-row">
          <span className="chub-standing-place">{Number.isFinite(Number(row.place)) ? row.place : "–"}</span>
          <PlayerName row={row} />
          {hasPoints(row) && <span className="chub-standing-points">{row.points}</span>}
        </li>
      ))}
    </ol>
  );
};

// One club night, as a row. The point of this tab is the glance: which night it was
// and who won it, with the whole row leading to the full standings. It is a row rather
// than a card because three cards across the page could not hold a podium without
// clipping names.
const nightParts = (value) => {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return { day: "\u2014", date: "TBC" };
  const format = (options) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: CLUB_TIME_ZONE }).format(date);
  return { day: format({ weekday: "short" }), date: format({ month: "short", day: "numeric" }) };
};

const NightRow = ({ tournament, seasonPointsByKey }) => {
  const rows = useMemo(() => rankRows(tournament.results), [tournament.results]);
  const top = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3).slice(0, 3);
  const winner = top[0] || null;
  const meta = statusMeta(tournament.status);
  const when = nightParts(tournament.startsAt);
  // A night's own points are that night's score, not a season standing, so the tier on
  // a winner comes from the season table rather than from the row underneath it.
  const winnerSeasonPoints = winner ? seasonPointsByKey?.get(playerKeyOf(winner)) : undefined;

  return (
    <Link className="chub-night" to={`/chesshub/${tournament.slug}`}>
      <span className="chub-night-when">
        <span className="chub-night-day">{when.day}</span>
        <span className="chub-night-date">{when.date}</span>
      </span>

      <span className="chub-night-body">
        <span className="chub-night-top">
          <span className="chub-night-title">{tournament.name}</span>
          <span className={`chub-status-pill chub-status-${meta.key}`}>{meta.label}</span>
        </span>

        <span className="chub-meta-row">
          <span className="chub-meta-chip">🕒 {formatClubTime(tournament.startsAt)}</span>
          {tournament.timeClass && <span className="chub-meta-chip">⚡ {tournament.timeClass}</span>}
          {tournament.timeControl && <span className="chub-meta-chip">⏱ {formatTimeControl(tournament.timeControl)}</span>}
          {rows.length > 0 && <span className="chub-meta-chip">👥 {rows.length} players</span>}
        </span>

        {winner ? (
          <span className="chub-night-winner">
            <span className="chub-night-rank" aria-hidden="true">{winner.place}</span>
            <ChessHubAvatar src={winner.memberAvatarUrl} fallbackSrc={winner.memberChessComAvatarUrl} name={winner.memberName || winner.username} size={24} />
            <span className="chub-night-winner-name">{winner.memberName || winner.username}</span>
            {winnerSeasonPoints !== undefined && <TierChip points={winnerSeasonPoints} compact />}
            {hasPoints(winner) && <span className="chub-night-winner-points">{winner.points} pts</span>}
            {top.length > 1 && (
              <span className="chub-night-runners">
                {top.slice(1).map((row) => `#${row.place} ${row.memberName || row.username}`).join("  \u00B7  ")}
              </span>
            )}
          </span>
        ) : (
          <span className="chub-night-winner"><span className="chub-night-runners">No standings published for this night yet.</span></span>
        )}
      </span>

      <span className="chub-night-open">Standings →</span>
    </Link>
  );
};

const TournamentCard = ({ tournament, showResults = false, detailPath = true }) => {
  const rows = useMemo(() => rankRows(tournament.results), [tournament.results]);
  const podiumRows = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3).slice(0, 3);
  const restRows = rows.filter((row) => !podiumRows.includes(row));
  const meta = statusMeta(tournament.status);
  const chessComUrl = chessComCardLink(tournament.chessComUrl);

  return (
    <article className={`chub-card chub-card-${meta.key}`}>
      <header className="chub-card-head">
        <h3 className="chub-card-title">{tournament.name}</h3>
        <span className={`chub-status-pill chub-status-${meta.key}`}>{meta.label}</span>
      </header>

      <div className="chub-meta-row">
        <span className="chub-meta-chip">🕒 {formatDate(tournament.startsAt)}</span>
        {tournament.timeClass && <span className="chub-meta-chip">⚡ {tournament.timeClass}</span>}
        {tournament.timeControl && <span className="chub-meta-chip">⏱ {formatTimeControl(tournament.timeControl)}</span>}
      </div>

      {showResults && rows.length > 0 && (
        <div className="chub-card-standings">
          <Podium rows={podiumRows} />
          {restRows.length > 0 && <RankedList rows={restRows} limit={5} compact />}
          {restRows.length > 5 && (
            <span className="chub-more-players">+{restRows.length - 5} more in the full standings</span>
          )}
        </div>
      )}

      <div className="chub-card-actions">
        {detailPath && tournament.slug && (
          <Link className="chub-link-btn primary" to={`/chesshub/${tournament.slug}`}>Details</Link>
        )}
        {chessComUrl && (
          <a className="chub-link-btn" href={chessComUrl} target="_blank" rel="noopener noreferrer">
            Chess.com ↗
          </a>
        )}
      </div>
    </article>
  );
};

const CLUB_TIME_ZONE = "Africa/Cairo";

// Club times are always shown in Cairo time, which is the club's own clock, never the
// visitor's. The API hands over a real instant, so this only formats it.
const formatClubTime = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric", minute: "2-digit", timeZone: CLUB_TIME_ZONE
  }).format(date);
};

const formatClubDay = (key) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
  if (!match) return "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
};

// The Upcoming tab stays useful between arenas: the club plays Thursday to Saturday
// evenings, so the next one is a real date from the club's own schedule, not a
// placeholder tournament invented to fill the space.
const NextClubNight = ({ next }) => {
  if (!next) return null;
  const nights = Array.isArray(next.nights) ? next.nights.slice(0, 3) : [];
  return (
    <div className="chub-arena-card">
      <div className="chub-arena-head">
        <span className="chub-arena-badge">
          <span className="chub-live-dot" aria-hidden="true" />
          {next.isToday ? "Arena opens tonight" : "Next arena"}
        </span>
        <span className="chub-arena-kicker">Thursday · Friday · Saturday</span>
      </div>

      <h3 className="chub-arena-title">
        <span className="chub-arena-date">{formatClubDay(next.dateKey) || next.dayName}</span>
        {next.startAt && <span className="chub-arena-time">{formatClubTime(next.startAt)}</span>}
      </h3>

      <p className="chub-next-night-body">
        Club arenas run Thursday, Friday and Saturday evenings on Chess.com, all times Cairo time.
        {next.startAt && next.startIsTypical ? " This is the club's usual start time." : ""}
        {" "}Results are published here once the arena finishes.
      </p>

      {nights.length > 1 && (
        <ul className="chub-arena-nights" aria-label="The next club nights">
          {nights.map((night) => (
            <li key={night.dateKey}>
              {night.isToday ? "Tonight" : formatClubDay(night.dateKey)}
              {night.startAt ? ` · ${formatClubTime(night.startAt)}` : ""}
            </li>
          ))}
        </ul>
      )}

      <a className="chub-link-btn primary" href="https://www.chess.com/club/zewail-city-ust" target="_blank" rel="noopener noreferrer">
        Join the club on Chess.com ↗
      </a>
    </div>
  );
};

const StatTile = ({ value, label }) => (
  <div className="chub-stat">
    <span className="chub-stat-value">{value}</span>
    <span className="chub-stat-label">{label}</span>
  </div>
);
const ChessHubPage = () => {
  const [data, setData] = useState(null);
  // Member-vs-member games, kept apart from the tournament payload: they come from
  // their own cached route, so the Hub page never waits on Chess.com to render.
  const [clubGames, setClubGames] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("results");
  const [puzzleRevealed, setPuzzleRevealed] = useState(false);
  // Which season's table is on screen: 'current' follows the live season, anything
  // else is the name of a closed season opened from the switcher.
  const [seasonView, setSeasonView] = useState("current");
  const [seasonArchive, setSeasonArchive] = useState(null);
  const [seasonArchiveError, setSeasonArchiveError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/chesshub`);
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "Chess Nights could not be reached.");
      setData(payload);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
    // A missing club-games response is not a page error: the tournament Hub still works.
    try {
      const clubRes = await fetch(`${API_BASE}/api/chesshub/club-games`);
      if (clubRes.ok) setClubGames(await clubRes.json());
    } catch (err) {
      setClubGames(null);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // A closed season is read from the server, which counts its club games by the date
  // each was played. Nothing is recalculated here that the server did not send.
  useEffect(() => {
    if (seasonView === "current") {
      setSeasonArchive(null);
      setSeasonArchiveError("");
      return undefined;
    }
    let alive = true;
    setSeasonArchive(null);
    setSeasonArchiveError("");
    fetch(`${API_BASE}/api/chesshub/season/${encodeURIComponent(seasonView)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("That season's table could not be loaded."))))
      .then((payload) => { if (alive) setSeasonArchive(payload); })
      .catch((err) => { if (alive) setSeasonArchiveError(err.message); })
    return () => { alive = false; };
  }, [seasonView]);

  const upcomingCount = data?.upcoming?.length || 0;
  const totalTournaments =
    (data?.upcoming?.length || 0) + (data?.live?.length || 0) + (data?.completed?.length || 0);

  // The season table and a single player's page share one aggregation, so the two can
  // never disagree about a player's points.
  const currentSeasonTournaments = useMemo(() => {
    const completed = data?.completed || [];
    const season = data?.currentSeason;
    if (!season) return completed;
    return completed.filter((tournament) => inSeasonWindow(tournament, season));
  }, [data]);

  const seasonStandings = useMemo(() => {
    if (seasonView === "current") return buildSeasonStandings(currentSeasonTournaments, clubGames?.tallies);
    if (!seasonArchive) return [];
    return buildSeasonStandings(seasonArchive.completed, seasonArchive.clubTallies);
  }, [currentSeasonTournaments, clubGames, seasonView, seasonArchive]);

  // Everything the four season sections show comes from one scope, so a season can never
  // be half-applied: the tables, the results, the featured games and the club games all
  // read the season picked at the top of the page, and nothing else.
  const currentSeasonRecord = data?.currentSeason || null;
  const scopeSeason = seasonView === "current"
    ? currentSeasonRecord
    : (seasonArchive?.season || (data?.seasons || []).find((season) => season.name === seasonView) || null);
  const scopeIsPast = Boolean(scopeSeason && scopeSeason.status === "past");
  const scopedCompleted = seasonView === "current" ? currentSeasonTournaments : (seasonArchive?.completed || []);
  const scopedSlugs = new Set(scopedCompleted.map((tournament) => tournament.slug));
  const scopedFeatured = (data?.featuredGames || []).filter((game) => scopedSlugs.has(game.tournamentSlug));
  const scopedClub = seasonView === "current"
    ? clubGames
    : (seasonArchive
      ? { tallies: seasonArchive.clubTallies || [], games: [], count: seasonArchive.clubGames?.count || 0 }
      : null);
  const scopeName = scopeSeason ? scopeSeason.name : (seasonView === "current" ? "This season" : seasonView);
  // A list to choose from only exists once there is something to choose between. With one
  // season a dropdown is a control with nothing to control, so the bar names the season
  // instead and the select appears when a second one exists.
  const seasonChoiceCount =
    (currentSeasonRecord ? 1 : 0) + (data?.seasons || []).filter((season) => season.status === "past").length;
  const scopeHasAnything = scopedCompleted.length > 0 || (scopedClub?.count || 0) > 0 || scopedFeatured.length > 0;

  // Archive is grouped by the calendar month the tournament started in. Month/date
  // formatting is view-only; nothing here changes what the API returned.
  const archiveGroups = useMemo(() => {
    const groups = new Map();
    for (const tournament of scopedCompleted) {
      const key = formatMonth(tournament.startsAt);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tournament);
    }
    return [...groups.entries()];
  }, [scopedCompleted]);


  // The season whose name and dates head the table: the live one, or the closed one
  // opened from the switcher.
  const shownSeason = seasonView === "current" ? data?.currentSeason : seasonArchive?.season;
  const pastSeasons = (data?.seasons || []).filter((season) => season.status === "past");
  const showingPastSeason = seasonView !== "current";
  const seasonTournamentCount = seasonView === "current"
    ? currentSeasonTournaments.length
    : (seasonArchive?.completed?.length || 0);


  const tabCounts = {
    live: seasonView === "current" ? (data?.live?.length || 0) : 0,
    results: scopedCompleted.length,
    season: seasonStandings.length,
    puzzle: scopedFeatured.length ? 1 : 0,
    games: scopedFeatured.length,
    club: scopedClub?.count || 0
  };

  // A tab with nothing in it is an empty promise, so only tabs that can show
  // something are rendered.
  const SEASON_TABS = new Set(["results", "season", "games", "club"]);
  const visibleTabs = TABS.filter((tab) => SEASON_TABS.has(tab.id) || (tabCounts[tab.id] || 0) > 0);
  const shownTab = visibleTabs.some((tab) => tab.id === activeTab) ? activeTab : (visibleTabs[0]?.id || "results");


  // With no season record yet, the card says when the table starts rather than inventing
  // a season name. The name arrives by itself once the season exists.
  const seasonStartOn = useMemo(() => {
    const rows = seasonView === "current" ? currentSeasonTournaments : (seasonArchive?.completed || []);
    const times = rows
      .map((tournament) => new Date(tournament?.startsAt || tournament?.finishesAt || 0).getTime())
      .filter((time) => Number.isFinite(time) && time > 0);
    return times.length ? new Date(Math.min(...times)).toISOString() : null;
  }, [currentSeasonTournaments, seasonArchive, seasonView]);

  // The card is drawn at the moment it is asked for, from the table on screen, so it can
  // never be a picture of a season that is no longer the one being looked at.
  const [cardBusy, setCardBusy] = useState(false);
  const handleDownloadCard = useCallback(async () => {
    if (!seasonStandings.length || cardBusy) return;
    setCardBusy(true);
    try {
      await downloadSeasonCard({
        season: shownSeason || { name: "This season", startsOn: seasonStartOn, endsOn: null },
        topThree: seasonStandings.slice(0, 3).map((entry, index) => ({
          place: index + 1,
          username: entry.username,
          memberName: entry.memberName,
          points: entry.hasPoints ? entry.points : 0,
          wins: entry.wins || 0,
          tournaments: entry.tournaments || 0
        })),
        playerCount: seasonStandings.length,
        tournamentCount: seasonTournamentCount
      });
    } finally {
      setCardBusy(false);
    }
  }, [seasonStandings, shownSeason, seasonTournamentCount, seasonStartOn, cardBusy]);

  // Bars in the season table are drawn against the leader's score: the only scale on
  // the page every player can be compared to.
  const seasonLeaderPoints = seasonStandings.length ? Number(seasonStandings[0].points) || 0 : 0;

  // The same lookup, keyed, so a night's winner can show the tier they hold in the
  // season rather than the points of the single night they won.
  const seasonPointsByKey = useMemo(() => {
    const map = new Map();
    for (const player of seasonStandings) map.set(player.key, player.hasPoints ? player.points : 0);
    return map;
  }, [seasonStandings]);

  // One puzzle a week, chosen from the stored games by the week number, so it changes
  // by itself. No engine: the answer is the move the game actually ended on.
  const weeklyPuzzle = useMemo(() => buildWeeklyPuzzle(scopedFeatured, isoWeekKey()), [scopedFeatured]);

  useEffect(() => { setPuzzleRevealed(false); }, [weeklyPuzzle && weeklyPuzzle.weekKey]);


  return (
    <>
      <Header />
      <div className="chub-page chub-hub">
        <section className="chub-hero chub-hero--arena">
          <div className="chub-hero-copy">
            <span className="chub-eyebrow">⚔️ ZC Chess Club</span>
            <h1>Chess Nights</h1>
            <p className="chub-hero-subtitle">
              Club tournaments on Chess.com — schedules, live arenas, verified results and featured games, all in one dashboard.
            </p>
            <div className="chub-hero-actions">
              <Link className="chub-link-btn" to="/tournaments">Club tournaments on this site</Link>
            </div>
            <p className="chub-season-note">
              Members: link your Chess.com account and your name and results appear here automatically.{" "}
              <Link className="chub-inline-link" to="/profile?tab=settings#chesscom-account">Link your Chess.com account →</Link>
            </p>
          </div>
          <SeasonLeader leader={seasonStandings[0]} playerCount={seasonStandings.length} />
        </section>

        <div className="chub-hero-stats chub-stat-rail" aria-label="Chess Nights summary statistics">
          <StatTile value={loading ? <SkeletonBox width="42px" height="26px" /> : totalTournaments} label="Tournaments" />
          <StatTile value={loading ? <SkeletonBox width="42px" height="26px" /> : tabCounts.results} label="Completed" />
          <StatTile value={loading ? <SkeletonBox width="42px" height="26px" /> : seasonStandings.length} label="Players" />
          {!loading && data?.nextClubNight ? (
            <StatTile
              value={data.nextClubNight.isToday ? "Tonight" : (formatClubDay(data.nextClubNight.dateKey) || data.nextClubNight.dayName)}
              label={[formatClubTime(data.nextClubNight.startAt), "next club night"].filter(Boolean).join(" \u00B7 ")}
            />
          ) : (
            <StatTile value={loading ? <SkeletonBox width="42px" height="26px" /> : upcomingCount} label="Upcoming" />
          )}
        </div>

        {!loading && !error && data && (data.nextClubNight || upcomingCount > 0) && (
          <div className="chub-above-tabs">
            {upcomingCount > 0 && (
              <>
                <h2 className="chub-section-title">Coming up</h2>
                <div className="chub-grid">
                  {data.upcoming.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              </>
            )}
            {data.nextClubNight && <NextClubNight next={data.nextClubNight} />}
          </div>
        )}

        {!loading && !error && data && (
          <div className="chub-scope">
            <div className="chub-scope-id">
              {seasonChoiceCount > 1 ? (
                <>
                  <label className="chub-scope-label" htmlFor="chub-season-select">Season</label>
                  <select
                    id="chub-season-select"
                    className="chub-scope-select"
                    value={seasonView}
                    onChange={(event) => { setSeasonView(event.target.value); setActiveTab((tab) => tab); }}
                  >
                    <option value="current">
                      {currentSeasonRecord ? `${currentSeasonRecord.name} · current` : "Current season"}
                    </option>
                    {(data?.seasons || [])
                      .filter((season) => season.status === "past")
                      .map((season) => (
                        <option key={season.id || season.name} value={season.name}>{season.name} · closed</option>
                      ))}
                  </select>
                </>
              ) : (
                <>
                  <span className="chub-scope-label">Season</span>
                  <span className="chub-scope-name">{scopeName}</span>
                </>
              )}
              {scopeSeason
                ? <span className="chub-scope-dates">{seasonRangeLabel(scopeSeason)}</span>
                : (seasonStartOn && <span className="chub-scope-dates">From {formatSeasonDate(seasonStartOn)}</span>)}
            </div>
            <div className="chub-scope-side">
              {scopeIsPast && <span className="chub-scope-flag">Closed season · read-only</span>}
              <span className="chub-scope-count">
                {scopedCompleted.length} {scopedCompleted.length === 1 ? "tournament" : "tournaments"}
                {" · "}
                {seasonStandings.length} {seasonStandings.length === 1 ? "player" : "players"}
              </span>
            </div>
          </div>
        )}

        <nav className="chub-tabs" role="tablist" aria-label="Chess Nights sections">
          {visibleTabs.map((tab) => {
            const count = tabCounts[tab.id] || 0;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={shownTab === tab.id}
                className={`chub-tab ${shownTab === tab.id ? "active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <span className="chub-tab-label">{tab.label}</span>
                {count > 0 && <span className="chub-tab-count">{count}</span>}
              </button>
            );
          })}
        </nav>

        {loading && (
          <div className="chub-loading-skeleton" aria-busy="true">
            <TournamentCardGridSkeleton count={3} />
          </div>
        )}

        {!loading && error && (
          <div className="chub-error">
            <p style={{ margin: "0 0 10px" }}>{error}</p>
            <button type="button" className="chub-link-btn" onClick={load}>Try again</button>
          </div>
        )}

        {!loading && !error && data && (
          <div className="chub-tabpanel" key={shownTab}>
            {/* Live tournaments — always surfaced on top, whatever tab is open */}
            {data.live?.length > 0 && shownTab !== "live" && (
              <>
                <h2 className="chub-section-title"><span className="chub-live-dot" aria-hidden="true" />Running now</h2>
                <div className="chub-grid">
                  {data.live.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              </>
            )}

            {shownTab === "live" && (
              data.live?.length ? (
                <div className="chub-grid">
                  {data.live.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              ) : (
                <div className="chub-empty">Nothing running this moment. Upcoming arenas appear one tab over.</div>
              )
            )}

            {shownTab === "results" && (
              scopedCompleted.length ? (
                <div className="chub-archive">
                  {archiveGroups.map(([month, tournaments]) => (
                    <section className="chub-archive-group" key={month}>
                      <h2 className="chub-archive-heading">
                        <span className="chub-archive-month">{month}</span>
                        <span className="chub-archive-count">
                          {tournaments.length} {tournaments.length === 1 ? "tournament" : "tournaments"}
                        </span>
                      </h2>
                      <div className="chub-night-list">
                        {tournaments.map((tournament) => (
                          <NightRow key={tournament.slug} tournament={tournament} seasonPointsByKey={seasonPointsByKey} />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                <div className="chub-empty">
                  {scopeIsPast
                    ? `${scopeName} has no published tournaments.`
                    : `${scopeName} has no tournaments yet. The first club night of the season will appear here.`}
                </div>
              )
            )}

            {shownTab === "season" && (
              seasonStandings.length ? (
                <div className="chub-season">
                  {(shownSeason || pastSeasons.length > 0) && (
                    <div className="chub-season-bar">
                      <div className="chub-season-id">
                        <h2 className="chub-season-name">{shownSeason ? shownSeason.name : "Season"}</h2>
                        {shownSeason && <span className="chub-season-dates">{seasonRangeLabel(shownSeason)}</span>}
                      </div>
                    </div>
                  )}
                  {seasonArchiveError && <p className="chub-season-error">{seasonArchiveError}</p>}
                  <p className="chub-season-note">
                    {showingPastSeason
                      ? "This season is closed. Its table is kept as it finished: the tournaments played inside its dates, and the club games played in the same window."
                      : "Every completed tournament on this page counts once. Points are the scores Chess.com published for each arena, added up; only players with a published standing are listed."}
                  </p>
                  {seasonStandings.length > 0 && (
                    <div className="chub-season-actions">
                      <button
                        type="button"
                        className="chub-season-download"
                        onClick={handleDownloadCard}
                        disabled={cardBusy}
                      >
                        <span aria-hidden="true">⬇</span> {cardBusy ? "Preparing the card…" : "Download winners card"}
                      </button>
                    </div>
                  )}
                  <LeaderboardPodium rows={seasonStandings} />
                  <div className="chub-season-table chub-leaderboard" role="table" aria-label="Season standings">
                    <div className="chub-season-head" role="row">
                      <span role="columnheader" className="chub-col-place">#</span>
                      <span role="columnheader" className="chub-col-player">Player</span>
                      <span role="columnheader" className="chub-col-tier">Tier</span>
                      <span role="columnheader" className="chub-col-num">Played</span>
                      <span role="columnheader" className="chub-col-num">Wins</span>
                      <span role="columnheader" className="chub-col-num">Best</span>
                      <span role="columnheader" className="chub-col-points">Points</span>
                    </div>
                    {seasonStandings.slice(0, 20).map((player, index) => (
                      <div
                        className={`chub-season-row chub-lb-row${index < 3 ? " chub-lb-row-top" : ""}`}
                        role="row"
                        key={player.key}
                        style={{ "--pct": `${seasonLeaderPoints ? Math.round(((player.hasPoints ? player.points : 0) / seasonLeaderPoints) * 100) : 0}%` }}
                      >
                        <span className="chub-col-place" role="cell">{index + 1}</span>
                        <span className="chub-col-player" role="cell"><PlayerName row={player} /></span>
                        <span className="chub-col-tier" role="cell"><TierChip points={player.points} compact /></span>
                        <span className="chub-col-num" role="cell">{player.tournaments}</span>
                        <span className="chub-col-num" role="cell">{player.wins || "–"}</span>
                        <span className="chub-col-num" role="cell">{player.bestPlace ? `#${player.bestPlace}` : "–"}</span>
                        <span className="chub-col-points" role="cell">{player.hasPoints ? player.points : "–"}</span>
                      </div>
                    ))}
                  </div>
                  <p className="chub-tier-legend">
                    <span className="chub-tier-legend-label">Tiers by season points</span>
                    {TIERS.map((tier) => (
                      <span key={tier.id} className={`chub-tier chub-tier-${tier.id} chub-tier--legend`}>
                        <span className="chub-tier-glyph" aria-hidden="true">{tier.glyph}</span>
                        <span className="chub-tier-name">{tier.name}</span>
                        <span className="chub-tier-min">{tier.min}+</span>
                      </span>
                    ))}
                  </p>
                </div>
              ) : (
                <div className="chub-empty">The season table fills up as soon as a tournament has results.</div>
              )
            )}

            {shownTab === "club" && (
              (scopedClub?.tallies?.length || scopedClub?.games?.length) ? (
                <div className="chub-club">
                  <p className="chub-season-note">
                    Every game two members played against each other on Chess.com, read from the accounts linked on their profiles.
                    A rated win is one point and a rated draw half, the same scale as a tournament game; an unrated friendly is worth half of that.
                  </p>
                  {scopedClub?.tallies?.length ? (
                    <div className="chub-club-table" role="table" aria-label="Club game standings">
                      <div className="chub-club-row chub-club-row--head" role="row">
                        <span role="columnheader" className="chub-club-place">#</span>
                        <span role="columnheader" className="chub-club-player">Player</span>
                        <span role="columnheader" className="chub-club-num">Games</span>
                        <span role="columnheader" className="chub-club-num">W</span>
                        <span role="columnheader" className="chub-club-num">D</span>
                        <span role="columnheader" className="chub-club-num">L</span>
                        <span role="columnheader" className="chub-club-points">Pts</span>
                      </div>
                      {scopedClub.tallies.slice(0, 20).map((tally, index) => (
                        <div className="chub-club-row" role="row" key={tally.memberProfileId || tally.memberEmail || index}>
                          <span role="cell" className="chub-club-place">{index + 1}</span>
                          <span role="cell" className="chub-club-player">
                            {tally.memberProfileId ? (
                              <Link className="chub-club-name" to={memberChessPath(tally.memberProfileId)}>
                                {tally.memberName || tally.username}
                              </Link>
                            ) : (
                              <span className="chub-club-name">{tally.memberName || tally.username}</span>
                            )}
                          </span>
                          <span role="cell" className="chub-club-num">{tally.games}</span>
                          <span role="cell" className="chub-club-num">{tally.wins}</span>
                          <span role="cell" className="chub-club-num">{tally.draws}</span>
                          <span role="cell" className="chub-club-num">{tally.losses}</span>
                          <span role="cell" className="chub-club-points">{tally.points}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {scopedClub?.games?.length ? (
                    <>
                      <h3 className="chub-club-subhead">Recent club games</h3>
                      <div className="chub-club-games">
                        {scopedClub.games.map((game) => (
                          <div className="chub-club-game" key={game.url || `${game.playedAt}-${game.white?.username}`}>
                            <span className="chub-club-game-players">
                              <span className={game.winner === "white" ? "chub-club-game-winner" : ""}>{game.white?.memberName || game.white?.username}</span>
                              <span className="chub-club-game-vs">vs</span>
                              <span className={game.winner === "black" ? "chub-club-game-winner" : ""}>{game.black?.memberName || game.black?.username}</span>
                            </span>
                            <span className="chub-club-game-meta">
                              {[game.timeClass, game.rated ? "rated" : "unrated"].filter(Boolean).join(" \u00b7 ")}
                            </span>
                            <span className="chub-club-game-date">{formatClubGameDate(game.playedAt)}</span>
                            {game.url ? (
                              <a className="chub-club-game-link" href={game.url} target="_blank" rel="noopener noreferrer">Game</a>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </>
                  ) : null}
                  <p className="chub-list-note">
                    Recorded automatically from Chess.com once a day. A game appears here the day after it is played.
                  </p>
                </div>
              ) : (
                <div className="chub-empty">
                  {scopeIsPast
                    ? `No member-vs-member club games were recorded in ${scopeName}.`
                    : `${scopeName} has no member-vs-member games yet. They appear here once two linked members play each other on Chess.com.`}
                </div>
              )
            )}

            {shownTab === "puzzle" && (
              weeklyPuzzle ? (
                <div className="chub-featured-card">
                  <div className="chub-featured-head">
                    <span className="chub-featured-tag">★ Weekly puzzle</span>
                    <h3>{weeklyPuzzle.sideToMove} to play</h3>
                    <span className="chub-meta-chip">{weeklyPuzzle.tournamentName}</span>
                  </div>
                  <p className="chub-season-note">
                    {weeklyPuzzle.white} vs {weeklyPuzzle.black}
                    {weeklyPuzzle.tournamentName ? `, ${weeklyPuzzle.tournamentName}` : ""}. You are looking at move {weeklyPuzzle.moveNumber}, with {weeklyPuzzle.sideToMove} to play.
                  </p>
                  <p className="chub-season-note">
                    {weeklyPuzzle.isMate
                      ? "The game ended right here: mate in one. Find it before you scroll."
                      : "The next move ended the game. Find the move that finished it."}
                  </p>
                  <p className="chub-season-note chub-puzzle-fineprint">
                    The answer is the move that was actually played, not an engine's suggestion.
                  </p>
                  <ChessHubPgnReplay
                    pgn={weeklyPuzzle.pgn}
                    white={weeklyPuzzle.white}
                    black={weeklyPuzzle.black}
                    result={weeklyPuzzle.result}
                    description={`${weeklyPuzzle.white} vs ${weeklyPuzzle.black} · ${weeklyPuzzle.tournamentName}`}
                    startAtEnd
                  />
                  <AddPuzzleToChallenge puzzle={weeklyPuzzle} />
                  {puzzleRevealed ? (
                    <p className="chub-season-note">
                      The move played was <strong>{weeklyPuzzle.answer}</strong>
                      {weeklyPuzzle.isMate ? ", and it was checkmate." : "."} Move {weeklyPuzzle.moveNumber} of that game, week {weeklyPuzzle.weekKey}.
                    </p>
                  ) : (
                    <p>
                      <button type="button" className="chub-link-btn primary" onClick={() => setPuzzleRevealed(true)}>
                        Reveal the move
                      </button>
                    </p>
                  )}
                </div>
              ) : (
                <div className="chub-empty">
                  {scopeIsPast
                    ? `${scopeName} has no featured games saved.`
                    : `No featured game for ${scopeName} yet. One is picked automatically from each tournament's games.`}
                </div>
              )
            )}

            {shownTab === "games" && (
              scopedFeatured.length ? (
                scopedFeatured.map((game) => (
                  <div className="chub-featured-card" key={`${game.tournamentSlug}-${game.url || game.white}`}>
                    <div className="chub-featured-head">
                      <span className="chub-featured-tag">★ Featured</span>
                      <h3 className="chub-featured-players">
                        <span className="chub-player-pair">
                          <ChessHubAvatar src={game.whiteAvatarUrl} name={game.white} size={20} />
                          {game.white}
                        </span>
                        <span>vs</span>
                        <span className="chub-player-pair">
                          <ChessHubAvatar src={game.blackAvatarUrl} name={game.black} size={20} />
                          {game.black}
                        </span>
                      </h3>
                      <span className="chub-meta-chip">🏆 {game.tournamentName}</span>
                    </div>
                    {game.pickedBy === "auto" && (
                      <p className="chub-season-note">
                        Picked by rule from this tournament's games, not by hand
                        {Array.isArray(game.pickSignals) && game.pickSignals.length
                          ? `: ${game.pickSignals.join(", ")}`
                          : ""}.
                      </p>
                    )}
                    <ChessHubPgnReplay
                      pgn={game.pgn}
                      white={game.white}
                      black={game.black}
                      result={game.result}
                      description={game.description}
                      sourceUrl={game.url}
                    />
                  </div>
                ))
              ) : (
                <div className="chub-empty">No featured games yet. Once a tournament's results are in, Chess Nights picks one game from it by rule — a decisive result and at least 20 moves — and shows it here.</div>
              )
            )}


          </div>
        )}
      </div>
      <Footer />
    </>
  );
};

// The right column of the tournament page: the night's own numbers. Who won belongs to
// the podium in the standings column, so nothing here repeats a name or a face.
const TournamentFacts = ({ tournament, rows, verifiedAt }) => {
  const first = rows.find((row) => Number(row.place) === 1) || null;
  const second = rows.find((row) => Number(row.place) === 2) || null;
  const margin = first && second && hasPoints(first) && hasPoints(second)
    ? Number(first.points) - Number(second.points)
    : null;
  return (
    <aside className="chub-spotlight" aria-label="Tournament facts">
      <span className="chub-spotlight-kicker">Tournament facts</span>
      <dl className="chub-spotlight-facts">
        <div><dt>Players</dt><dd>{rows.length}</dd></div>
        {margin !== null && <div><dt>Margin over 2nd</dt><dd>{margin} pts</dd></div>}
        <div><dt>Played</dt><dd>{formatDate(tournament.startsAt)}</dd></div>
        {tournament.timeClass && <div><dt>Time class</dt><dd>{tournament.timeClass}</dd></div>}
        {tournament.timeControl && <div><dt>Time control</dt><dd>{formatTimeControl(tournament.timeControl)}</dd></div>}
        {verifiedAt && <div><dt>Verified</dt><dd>{verifiedAt}</dd></div>}
      </dl>
    </aside>
  );
};

// Tournament detail / archive page for one tournament.
// Route: /chesshub/:slug (also the "Details" link from every card).
export const ChessHubTournamentDetails = () => {
  const params = useParams();
  const slug = params.slug || "";
  const [tournament, setTournament] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API_BASE}/api/chesshub/${encodeURIComponent(slug)}`, { headers: withAuthHeader() })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload.error || "Tournament not found in Chess Nights.");
        setTournament(payload);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [slug]);

  if (loading) {
    return (
      <>
        <Header />
        <div className="chub-page">
          <div className="chub-loading-skeleton" aria-busy="true">
            <SkeletonBox width="100%" height="196px" borderRadius="18px" />
            <div style={{ marginTop: "18px" }}>
              <CardGridSkeleton count={2} minHeight={168} />
            </div>
          </div>
        </div>
        <Footer />
      </>
    );
  }

  if (error || !tournament) {
    return (
      <>
        <Header />
        <div className="chub-page">
          <div className="chub-error"><p style={{ margin: 0 }}>{error || "Tournament not found."}</p></div>
        </div>
        <Footer />
      </>
    );
  }

  const featured = tournament.featuredGame;
  const meta = statusMeta(tournament.status);
  const rows = rankRows(tournament.results);
  // When the stored results were last read from Chess.com. A verification date is
  // only shown when there is one; an unverified page says nothing rather than guessing.
  const verifiedSource = tournament.resultsSync?.fetchedAt || tournament.syncedAt || null;
  const verifiedAt = verifiedSource
    ? new Date(verifiedSource).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "";
  // The podium reads 1, 2, 3 with the big faces, and the numbered table carries on
  // from the next published place, so nobody is listed twice and nothing is skipped.
  const podiumRows = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3).slice(0, 3);
  const restRows = rows.filter((row) => !podiumRows.includes(row));

  return (
    <>
      <Header />
      <div className="chub-page">
        <section className="chub-hero">
          <div className="chub-hero-copy chub-hero-copy--wide">
            <Link className="chub-back-link" to="/chesshub">← Back to Chess Nights</Link>
            <h1>{breakableText(tournament.name)}</h1>
            <div className="chub-meta-row">
              <span className={`chub-status-pill chub-status-${meta.key}`}>{meta.label}</span>
              <span className="chub-meta-chip">🕒 {formatDate(tournament.startsAt)}</span>
              {tournament.timeClass && <span className="chub-meta-chip">⚡ {tournament.timeClass}</span>}
              {tournament.timeControl && <span className="chub-meta-chip">⏱ {formatTimeControl(tournament.timeControl)}</span>}
            </div>
            {tournament.description && <p className="chub-detail-description">{tournament.description}</p>}
            {verifiedAt && (
              <p className="chub-detail-verified">
                Results last verified from Chess.com on {verifiedAt}.
              </p>
            )}
            {tournament.chessComUrl && (
              <p style={{ margin: "14px 0 0" }}>
                <a className="chub-link-btn primary" href={tournament.chessComUrl} target="_blank" rel="noopener noreferrer">
                  Open on Chess.com ↗
                </a>
              </p>
            )}
          </div>
        </section>

        {featured && (
          <div className="chub-featured-card">
            <div className="chub-featured-head">
              <span className="chub-featured-tag">★ Featured game</span>
              <h3>{featured.white} vs {featured.black}</h3>
              {featured.result && featured.result.trim() !== "*" && <span className="chub-replay-result">{featured.result}</span>}
            </div>
            <ChessHubPgnReplay
              pgn={featured.pgn}
              white={featured.white}
              black={featured.black}
              result={featured.result}
              description={featured.description}
              sourceUrl={featured.url}
            />
          </div>
        )}

        <div className="chub-detail-layout">
          <div className="chub-detail-main">
            {rows.length ? (
              <>
                <h2 className="chub-section-title">🏁 Final standings</h2>
                <div className="chub-detail-standings">
                  <ChampionPodium
                    entries={podiumRows.map((row) => ({
                      place: Number(row.place),
                      name: row.memberName || row.username,
                      score: hasPoints(row) ? row.points : null,
                      avatarUrl: row.memberAvatarUrl,
                      fallbackAvatarUrl: row.memberChessComAvatarUrl,
                      href: playerHref(row)
                    }))}
                  />
                  {restRows.length > 0 && <RankedList rows={restRows} />}
                </div>
              </>
            ) : (
              <div className="chub-empty">{tournament.status === "completed" ? "Results are being verified by the committee." : "Standings appear when the tournament finishes."}</div>
            )}
          </div>
          <TournamentFacts tournament={tournament} rows={rows} verifiedAt={verifiedAt} />
        </div>
      </div>
      <Footer />
    </>
  );
};

export default ChessHubPage;
