import { useEffect, useState, useCallback, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import ChessHubPgnReplay from "../components/ChessHubPgnReplay";
import ChessHubAvatar from "../components/ChessHubAvatar";
import { withAuthHeader } from "../utils/authHeaders";
import { buildSeasonStandings, hasPoints, playerKeyOf, playerPath, rankRows } from "../utils/chessHubStandings";
import { buildWeeklyPuzzle, isoWeekKey } from "../utils/chessHubPuzzle";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const TABS = [
  { id: "upcoming", label: "Upcoming" },
  { id: "live", label: "Live" },
  { id: "results", label: "Recent Results" },
  { id: "season", label: "Season" },
  { id: "puzzle", label: "Weekly Puzzle" },
  { id: "games", label: "Featured Games" },
  { id: "archive", label: "Archive" }
];

const MEDALS = { 1: "🥇", 2: "🥈", 3: "🥉" };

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
const PlayerName = ({ row }) => (
  <Link className="chub-player" to={playerPath(playerKeyOf(row))}>
    <ChessHubAvatar src={row.memberAvatarUrl} name={row.memberName || row.username} size={22} />
    <span>{row.memberName || row.username}</span>
  </Link>
);

// Compact top-three presentation. Shared places are shown as-is, never re-ranked.
const Podium = ({ rows }) => {
  const top = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3);
  if (!top.length) return null;
  return (
    <div className="chub-podium" aria-label="Top finishers">
      {top.map((row) => (
        <div key={`${row.place}-${row.username}`} className={`chub-podium-slot chub-podium-${row.place}`}>
          <span className="chub-podium-rank">{MEDALS[row.place] || `#${row.place}`}</span>
          <span className="chub-podium-name"><PlayerName row={row} /></span>
          {hasPoints(row) && <span className="chub-podium-points">{row.points}</span>}
        </div>
      ))}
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

const NightRow = ({ tournament }) => {
  const rows = useMemo(() => rankRows(tournament.results), [tournament.results]);
  const top = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3).slice(0, 3);
  const winner = top[0] || null;
  const meta = statusMeta(tournament.status);
  const when = nightParts(tournament.startsAt);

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
            <span className="chub-night-medal" aria-hidden="true">{MEDALS[winner.place] || `#${winner.place}`}</span>
            <ChessHubAvatar src={winner.memberAvatarUrl} name={winner.memberName || winner.username} size={24} />
            <span className="chub-night-winner-name">{winner.memberName || winner.username}</span>
            {hasPoints(winner) && <span className="chub-night-winner-points">{winner.points} pts</span>}
            {top.length > 1 && (
              <span className="chub-night-runners">
                {top.slice(1).map((row) => `${MEDALS[row.place] || `#${row.place}`} ${row.memberName || row.username}`).join("  \u00B7  ")}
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
  return (
    <div className="chub-next-night">
      <span className="chub-next-night-label">{next.isToday ? "Club night tonight" : "Next club night"}</span>
      <h3 className="chub-next-night-title">
        {formatClubDay(next.dateKey) || next.dayName}
        {next.startAt ? ` · ${formatClubTime(next.startAt)}` : ""}
      </h3>
      <p className="chub-next-night-body">
        Club arenas run Thursday, Friday and Saturday evenings on Chess.com, all times Cairo time.
        {next.startAt && next.startIsTypical ? " This is the club's usual start time." : ""}
        {" "}Results are published here once the arena finishes.
      </p>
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
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("upcoming");
  const [puzzleRevealed, setPuzzleRevealed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/chesshub`);
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "The Chess Hub could not be reached.");
      setData(payload);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const tabCounts = {
    upcoming: data?.upcoming?.length || 0,
    live: data?.live?.length || 0,
    results: data?.completed?.length || 0,
    season: data?.completed?.length || 0,
    puzzle: data?.featuredGames?.length ? 1 : 0,
    games: data?.featuredGames?.length || 0,
    archive: data?.completed?.length || 0
  };

  // A tab with nothing in it is an empty promise, so only tabs that can show
  // something are rendered. Upcoming always stays: it carries the next club night.
  const visibleTabs = TABS.filter((tab) => tab.id === "upcoming" || (tabCounts[tab.id] || 0) > 0);
  const shownTab = visibleTabs.some((tab) => tab.id === activeTab) ? activeTab : "upcoming";

  const totalTournaments =
    (data?.upcoming?.length || 0) + (data?.live?.length || 0) + (data?.completed?.length || 0);

  // Archive is grouped by the calendar month the tournament started in. Month/date
  // formatting is view-only; nothing here changes what the API returned.
  const archiveGroups = useMemo(() => {
    const groups = new Map();
    for (const tournament of data?.completed || []) {
      const key = formatMonth(tournament.startsAt);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tournament);
    }
    return [...groups.entries()];
  }, [data]);

  // The season table and a single player's page share one aggregation, so the two can
  // never disagree about a player's points.
  const seasonStandings = useMemo(() => buildSeasonStandings(data?.completed), [data]);

  // One puzzle a week, chosen from the stored games by the week number, so it changes
  // by itself. No engine: the answer is the move the game actually ended on.
  const weeklyPuzzle = useMemo(() => buildWeeklyPuzzle(data?.featuredGames, isoWeekKey()), [data]);

  useEffect(() => { setPuzzleRevealed(false); }, [weeklyPuzzle && weeklyPuzzle.weekKey]);


  return (
    <>
      <Header />
      <div className="chub-page">
        <section className="chub-hero">
          <div className="chub-hero-copy">
            <span className="chub-eyebrow">⚔️ ZC Chess Club</span>
            <h1>Chess Hub</h1>
            <p className="chub-hero-subtitle">
              Club tournaments on Chess.com — schedules, live arenas, verified results and featured games, all in one dashboard.
            </p>
            <Link className="chub-link-btn" to="/tournaments">Club tournaments on this site</Link>
            <p className="chub-season-note">
              Members: link your Chess.com account on your profile and your name and results appear here automatically.
            </p>
          </div>
          <div className="chub-hero-stats" aria-label="Chess Hub summary statistics">
            <StatTile value={loading ? "–" : totalTournaments} label="Tournaments" />
            <StatTile value={loading ? "–" : tabCounts.results} label="Completed" />
            {!loading && tabCounts.upcoming === 0 && data?.nextClubNight ? (
              <StatTile
                value={[data.nextClubNight.isToday ? "Tonight" : (formatClubDay(data.nextClubNight.dateKey) || data.nextClubNight.dayName).split(",")[0],
                  formatClubTime(data.nextClubNight.startAt)].filter(Boolean).join(" ")}
                label="Next club night"
              />
            ) : (
              <StatTile value={loading ? "–" : tabCounts.upcoming} label="Upcoming" />
            )}
          </div>
        </section>

        <nav className="chub-tabs" role="tablist" aria-label="Chess Hub sections">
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
          <div className="chub-loading" aria-label="Loading tournaments">
            {[0, 1, 2].map((i) => <div key={i} className="chub-card skeleton-pulse" />)}
          </div>
        )}

        {!loading && error && (
          <div className="chub-error">
            <p style={{ margin: "0 0 10px" }}>{error}</p>
            <button type="button" className="chub-link-btn" onClick={load}>Try again</button>
          </div>
        )}

        {!loading && !error && data && (
          <>
            {/* Live tournaments — always surfaced on top, whatever tab is open */}
            {data.live?.length > 0 && shownTab !== "live" && (
              <>
                <h2 className="chub-section-title"><span className="chub-live-dot" aria-hidden="true" />Running now</h2>
                <div className="chub-grid">
                  {data.live.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              </>
            )}

            {shownTab === "upcoming" && (
              data.upcoming?.length ? (
                <div className="chub-grid">
                  {data.upcoming.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              ) : (
                data.nextClubNight ? (
                  <NextClubNight next={data.nextClubNight} />
                ) : (
                  <div className="chub-empty">No tournaments are scheduled right now. Check back soon — new club arenas are announced here.</div>
                )
              )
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
              data.completed?.length ? (
                <div className="chub-night-list">
                  {[...data.completed].slice(0, 9).map((tournament) => (
                    <NightRow key={tournament.slug} tournament={tournament} />
                  ))}
                </div>
              ) : (
                <div className="chub-empty">No completed tournaments have been published yet.</div>
              )
            )}

            {shownTab === "season" && (
              seasonStandings.length ? (
                <div className="chub-season">
                  <p className="chub-season-note">
                    Every completed tournament on this page counts once. Points are the scores Chess.com published for each arena, added up; only players with a published standing are listed.
                  </p>
                  <div className="chub-season-table" role="table" aria-label="Season standings">
                    <div className="chub-season-head" role="row">
                      <span role="columnheader">#</span>
                      <span role="columnheader">Player</span>
                      <span role="columnheader">Played</span>
                      <span role="columnheader">Wins</span>
                      <span role="columnheader">Best</span>
                      <span role="columnheader">Points</span>
                    </div>
                    {seasonStandings.slice(0, 20).map((player, index) => (
                      <div className="chub-season-row" role="row" key={player.key}>
                        <span className="chub-season-place">{index + 1}</span>
                        <span className="chub-season-player"><PlayerName row={player} /></span>
                        <span className="chub-season-num">{player.tournaments}</span>
                        <span className="chub-season-num">{player.wins || "–"}</span>
                        <span className="chub-season-num">{player.bestPlace ? MEDALS[player.bestPlace] || `#${player.bestPlace}` : "–"}</span>
                        <span className="chub-season-points">{player.hasPoints ? player.points : "–"}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="chub-empty">The season table fills up as soon as a tournament has results.</div>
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
                    A real club game, stopped one move before it ended. This is not a computer-graded best move: it is the position the player was facing and the move that actually decided the game.
                    {weeklyPuzzle.isMate ? " The game finished with checkmate, so the move you are looking for is mate." : ""}
                  </p>
                  <ChessHubPgnReplay
                    pgn={weeklyPuzzle.pgn}
                    white={weeklyPuzzle.white}
                    black={weeklyPuzzle.black}
                    result={weeklyPuzzle.result}
                    description={`${weeklyPuzzle.white} vs ${weeklyPuzzle.black} · ${weeklyPuzzle.tournamentName}`}
                    startAtEnd
                  />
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
                <div className="chub-empty">No stored game is ready to make a puzzle from yet.</div>
              )
            )}

            {shownTab === "games" && (
              data.featuredGames?.length ? (
                data.featuredGames.map((game) => (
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
                <div className="chub-empty">No featured games yet. Once a tournament's results are in, the Hub picks one game from it by rule — a decisive result and at least 20 moves — and shows it here.</div>
              )
            )}

            {shownTab === "archive" && (
              data.completed?.length ? (
                <div className="chub-archive">
                  {archiveGroups.map(([month, tournaments]) => (
                    <section className="chub-archive-group" key={month}>
                      <h2 className="chub-archive-heading">
                        <span className="chub-archive-month">{month}</span>
                        <span className="chub-archive-count">
                          {tournaments.length} {tournaments.length === 1 ? "tournament" : "tournaments"}
                        </span>
                      </h2>
                      <div className="chub-grid">
                        {tournaments.map((tournament) => (
                          <TournamentCard key={tournament.slug} tournament={tournament} showResults />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                <div className="chub-empty">The archive fills up once tournaments finish and results are verified.</div>
              )
            )}
          </>
        )}
      </div>
      <Footer />
    </>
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
        if (!res.ok) throw new Error(payload.error || "Tournament not found in the Chess Hub.");
        setTournament(payload);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [slug]);

  if (loading) {
    return (
      <>
        <Header />
        <div className="chub-page"><div className="chub-loading"><div className="chub-card skeleton-pulse" /></div></div>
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
  const podiumRows = rows.filter((row) => Number(row.place) >= 1 && Number(row.place) <= 3).slice(0, 3);
  const restRows = rows.filter((row) => !podiumRows.includes(row));

  return (
    <>
      <Header />
      <div className="chub-page">
        <section className="chub-hero">
          <div className="chub-hero-copy chub-hero-copy--wide">
            <Link className="chub-back-link" to="/chesshub">← Back to Chess Hub</Link>
            <span className="chub-eyebrow">⚔️ ZC Chess Club</span>
            <h1>{tournament.name}</h1>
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

        <h2 className="chub-section-title">🏁 Final standings</h2>
        {rows.length ? (
          <div className="chub-detail-standings">
            <Podium rows={podiumRows} />
            {restRows.length > 0 && <RankedList rows={restRows} />}
          </div>
        ) : (
          <div className="chub-empty">{tournament.status === "completed" ? "Results are being verified by the committee." : "Standings appear when the tournament finishes."}</div>
        )}
      </div>
      <Footer />
    </>
  );
};

export default ChessHubPage;
