import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import ChessHubAvatar from "../components/ChessHubAvatar";
import ChessHubInfoTip from "../components/ChessHubInfoTip";
import { breakableText, buildSeasonStandings, playerDisplayName, playerPath } from "../utils/chessHubStandings";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const MEDALS = { 1: "🥇", 2: "🥈", 3: "🥉" };

const formatDay = (value) => {
  if (!value) return "Date unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unknown";
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
};

const Stat = ({ value, label }) => (
  <div className="chub-stat">
    <span className="chub-stat-value">{value}</span>
    <span className="chub-stat-label">{label}</span>
  </div>
);

// One player, read from the same stored standings the Season tab aggregates. Nothing
// here is fetched from Chess.com: it is the club's own record of what happened.
const ChessHubPlayerBody = () => {
  const { key } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${API_BASE}/api/chesshub`);
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload.error || "Chess Nights could not be reached.");
        if (!cancelled) setData(payload);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, []);

  const player = useMemo(() => {
    if (!data) return null;
    const standings = buildSeasonStandings(data.completed);
    const wanted = String(key || "").toLowerCase();
    return standings.find((entry) => String(entry.key).toLowerCase() === wanted) || null;
  }, [data, key]);

  const isMember = Boolean(player && player.memberProfileId);
  const playerName = player ? playerDisplayName(player) : "";
  // A name with no separator anywhere has nothing to wrap on, so on a phone it is
  // shrunk a step rather than broken in the middle. Names that do have a separator
  // keep full size and wrap there.
  const unbreakableName = !/[\s_.\-\/]/.test(playerName) && playerName.length > 18;

  return (
    <>
      <Header />
      <div className="chub-page">
        <section className="chub-hero">
          <div className="chub-hero-copy">
            <div className={player ? "chub-player-head" : ""}>
              {player && <ChessHubAvatar src={player.avatarUrl} name={playerDisplayName(player)} size={64} />}
              <h1 className={unbreakableName ? "chub-name-tight" : undefined}>
                {loading ? "Player" : player ? breakableText(playerName) : "Player not found"}
              </h1>
            </div>
            {player && (
              <div className="chub-player-ratings">
                {[["Rapid", player.rapidRating], ["Blitz", player.blitzRating], ["Bullet", player.bulletRating]]
                  .filter(([, value]) => Number(value) > 0)
                  .map(([label, value]) => (
                    <span key={label} className="chub-meta-chip">{label} {value}</span>
                  ))}
                {[player.rapidRating, player.blitzRating, player.bulletRating].some((value) => Number(value) > 0) && (
                  <span className="chub-player-ratings-note">Current Chess.com ratings, not the rating on any night below</span>
                )}
              </div>
            )}
            <p className="chub-hero-subtitle chub-player-status">
              {loading ? (
                "Loading this player's record."
              ) : player ? (
                <>
                  <span className="chub-player-status-label">{isMember ? "Linked club member" : "Chess.com handle"}</span>
                  {/* The explanation is one tap or one key away instead of a paragraph
                      under every name. Same component wherever the Hub explains a name. */}
                  <ChessHubInfoTip
                    label={isMember ? "How this record is matched" : "Why this is a handle, not a member"}
                    text={isMember
                      ? (player.usernameSource === "admin"
                        ? `The club attached the Chess.com account ${player.username} to this member, so the record is matched to it by the club rather than connected by the member.`
                        : `This record is matched to the Chess.com account ${player.username}, which the member connected themselves.`)
                      : `${player.username} is a Chess.com username, not a linked club member. Nobody has linked this account to a profile on the site, so this is the handle as Chess.com published it.`}
                  />
                </>
              ) : (
                "No stored standings carry this player. Check the season table for the names that do."
              )}
            </p>
            <p>
              <Link className="chub-link-btn" to="/chesshub">Back to Chess Nights</Link>
              {isMember && (
                <>
                  {" "}
                  <Link className="chub-link-btn" to={`/profile?id=${player.memberProfileId}`}>Open the member profile</Link>
                </>
              )}
            </p>
          </div>
          {player && (
            <div className="chub-hero-stats" aria-label="Player summary">
              <Stat value={`#${player.seasonPlace}`} label="Season place" />
              <Stat value={player.tournaments} label="Tournaments" />
              <Stat value={player.wins} label="Wins" />
              <Stat value={player.hasPoints ? player.points : "–"} label="Points" />
            </div>
          )}
        </section>

        {error && (
          <div className="chub-error">
            <p>{error}</p>
            <Link className="chub-link-btn" to="/chesshub">Try Chess Nights</Link>
          </div>
        )}

        {!error && !loading && player && (
          <div className="chub-season">
            <p className="chub-season-note">
              Every tournament below is one the club has stored results for. Points are the scores Chess.com published for that arena, best finish is their highest place in any single night.
            </p>
            <div className="chub-season-table" role="table" aria-label="Tournaments played">
              <div className="chub-season-head" role="row">
                <span role="columnheader">#</span>
                <span role="columnheader">Tournament</span>
                <span role="columnheader">Date</span>
                <span role="columnheader">Place</span>
                <span role="columnheader">Points</span>
              </div>
              {player.played.map((entry, index) => (
                <div className="chub-season-row" role="row" key={entry.slug}>
                  <span className="chub-season-place">{index + 1}</span>
                  <span className="chub-season-player">
                    <Link className="chub-player" to={`/chesshub/${entry.slug}`}>{entry.name}</Link>
                  </span>
                  <span className="chub-season-num">{formatDay(entry.startsAt)}</span>
                  <span className="chub-season-num">{entry.place ? MEDALS[entry.place] || `#${entry.place}` : "–"}</span>
                  <span className="chub-season-points">{entry.points === null ? "–" : entry.points}</span>
                </div>
              ))}
            </div>
            <p className="chub-season-note">
              See everyone in the <Link className="chub-player" to="/chesshub">season table</Link>.
            </p>
          </div>
        )}
      </div>
      <Footer />
    </>
  );
};

export { playerPath };
// A linked member has one home: their profile. Any player URL already shared for
// them, including ones in old emails and the club group, lands on that profile's
// chess section instead of a page that no longer exists. The redirect sits outside
// the page body so the body's hooks always run in the same order.
const ChessHubPlayerPage = () => {
  const { key } = useParams();
  const memberKey = /^m:(.+)$/i.exec(String(key || ""));
  if (memberKey) {
    return <Navigate to={`/profile?id=${encodeURIComponent(memberKey[1])}#chess`} replace />;
  }
  return <ChessHubPlayerBody />;
};

export default ChessHubPlayerPage;
