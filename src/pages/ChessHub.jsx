import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import ChessHubPgnReplay from "../components/ChessHubPgnReplay";
import { withAuthHeader } from "../utils/authHeaders";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const TABS = [
  { id: "upcoming", label: "Upcoming" },
  { id: "live", label: "Live now" },
  { id: "results", label: "Recent results" },
  { id: "games", label: "Featured games" },
  { id: "archive", label: "Archive" }
];

const MEDALS = { 1: "🥇", 2: "🥈", 3: "🥉" };

const formatDate = (value) => {
  if (!value) return "Date to be confirmed";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date to be confirmed";
  return date.toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
  });
};

const chessComCardLink = (url) => url || null;

const TournamentCard = ({ tournament, showResults = false, detailPath = true }) => {
  const results = (tournament.results || []).filter((row) => row.place >= 1 && row.place <= 5).slice(0, 5);
  return (
    <div className="chub-card">
      <div className="chub-card-top">
        <h3>{tournament.name}</h3>
        <span className={`chub-status-pill chub-status-${tournament.status}`}>{tournament.status}</span>
      </div>
      <div className="chub-meta-row">
        <span className="chub-meta-chip">🕒 {formatDate(tournament.startsAt)}</span>
        {tournament.timeClass && <span className="chub-meta-chip">⚡ {tournament.timeClass}</span>}
        {tournament.timeControl && <span className="chub-meta-chip">{tournament.timeControl}</span>}
      </div>
      {showResults && results.length > 0 && (
        <ul className="chub-results">
          {results.map((row) => (
            <li key={`${row.place}-${row.username}`}>
              <span className="chub-place-medal">{MEDALS[row.place] || row.place}</span>
              {row.memberProfileId ? (
                <Link className="chub-result-player" to={`/profile?id=${row.memberProfileId}`}>
                  {row.memberName || row.username}
                </Link>
              ) : (
                <span className="chub-result-player">{row.username}</span>
              )}
              {row.points !== null && row.points !== undefined && (
                <span className="chub-result-points">{row.points} pts</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="chub-card-actions">
        {detailPath && tournament.slug && (
          <Link className="chub-link-btn primary" to={`/chesshub/${tournament.slug}`}>Details</Link>
        )}
        {chessComCardLink(tournament.chessComUrl) && (
          <a className="chub-link-btn" href={tournament.chessComUrl} target="_blank" rel="noopener noreferrer">
            View on Chess.com ↗
          </a>
        )}
      </div>
    </div>
  );
};

const ChessHubPage = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("upcoming");
  const [openFeatured, setOpenFeatured] = useState(null);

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
    games: data?.featuredGames?.length || 0,
    archive: data?.completed?.length || 0
  };

  return (
    <>
      <Header />
      <div className="chub-page">
        <div className="chub-hero">
          <h1>⚔️ Chess Hub</h1>
          <p>Our club tournaments on Chess.com — schedules, live arenas, results, featured games and history.</p>
        </div>

        <div className="chub-tabs" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`chub-tab ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
              <span className="chub-tab-count">{tabCounts[tab.id] || ""}</span>
            </button>
          ))}
        </div>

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
            {data.live?.length > 0 && activeTab !== "live" && (
              <>
                <h2 className="chub-section-title">🔴 Running right now</h2>
                <div className="chub-grid">
                  {data.live.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              </>
            )}

            {activeTab === "upcoming" && (
              data.upcoming?.length ? (
                <div className="chub-grid">
                  {data.upcoming.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              ) : (
                <div className="chub-empty">No tournaments are scheduled right now. Check back soon — new club arenas are announced here.</div>
              )
            )}

            {activeTab === "live" && (
              data.live?.length ? (
                <div className="chub-grid">
                  {data.live.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} />)}
                </div>
              ) : (
                <div className="chub-empty">Nothing running this moment. Upcoming arenas appear one tab over.</div>
              )
            )}

            {activeTab === "results" && (
              data.completed?.length ? (
                <div className="chub-grid">
                  {[...data.completed].slice(0, 6).map((tournament) => (
                    <TournamentCard key={tournament.slug} tournament={tournament} showResults />
                  ))}
                </div>
              ) : (
                <div className="chub-empty">No completed tournaments have been published yet.</div>
              )
            )}

            {activeTab === "games" && (
              data.featuredGames?.length ? (
                data.featuredGames.map((game) => (
                  <div className="chub-featured-card" key={`${game.tournamentSlug}-${game.url || game.white}`}>
                    <div className="chub-featured-head">
                      <span className="chub-featured-tag">★ Featured</span>
                      <h3>{game.white} vs {game.black}</h3>
                      <span className="chub-meta-chip">🏆 {game.tournamentName}</span>
                    </div>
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
                <div className="chub-empty">No featured games yet. Our OC picks the most exciting game after every tournament — stay tuned.</div>
              )
            )}

            {activeTab === "archive" && (
              data.completed?.length ? (
                <div className="chub-grid">
                  {data.completed.map((tournament) => <TournamentCard key={tournament.slug} tournament={tournament} showResults />)}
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

  return (
    <>
      <Header />
      <div className="chub-page">
        <div className="chub-hero">
          <h1>{tournament.name}</h1>
          <div className="chub-meta-row" style={{ justifyContent: "center", marginTop: 10 }}>
            <span className={`chub-status-pill chub-status-${tournament.status}`}>{tournament.status}</span>
            {tournament.timeClass && <span className="chub-meta-chip">⚡ {tournament.timeClass}</span>}
            {tournament.timeControl && <span className="chub-meta-chip">{tournament.timeControl}</span>}
            <span className="chub-meta-chip">🕒 {formatDate(tournament.startsAt)}</span>
          </div>
          {tournament.description && (
            <p style={{ maxWidth: 680, margin: "14px auto 0", color: "var(--text-muted, #a4aec0)" }}>{tournament.description}</p>
          )}
          {tournament.chessComUrl && (
            <p>
              <a className="chub-link-btn" href={tournament.chessComUrl} target="_blank" rel="noopener noreferrer">
                Open on Chess.com ↗
              </a>
            </p>
          )}
        </div>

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
        {tournament.results?.length ? (
          <ul className="chub-results" style={{ fontSize: "1rem", maxWidth: 520, margin: "0 auto" }}>
            {tournament.results.map((row) => (
              <li key={`${row.place}-${row.username}`} style={{ fontSize: "1rem", padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
                <span className="chub-place-medal">{MEDALS[row.place] || `#${row.place}`}</span>
                {row.memberProfileId ? (
                  <Link className="chub-result-player" to={`/profile?id=${row.memberProfileId}`}>{row.memberName || row.username}</Link>
                ) : (
                  <span className="chub-result-player">{row.username}</span>
                )}
                {row.points !== null && row.points !== undefined && <span className="chub-result-points">{row.points} pts</span>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="chub-empty">{tournament.status === "completed" ? "Results are being verified by the committee." : "Standings appear when the tournament finishes."}</div>
        )}
      </div>
      <Footer />
    </>
  );
};

export default ChessHubPage;
