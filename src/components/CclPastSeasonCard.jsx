import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
// The card a past season is shown with. It lives here because two pages show it - the CCL page
// and the history page - and they must stay identical, so there is one component and one
// stylesheet behind both: a fix in one place is a fix in both.
import "../pages/CclTeams.css";

// The initials of a name, for the roster rows that have no member photo. Type, not a picture:
// a generic silhouette reads as a broken image on this dark card.
export const initialsOf = (name) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
};

// True on a screen wide enough to hold two columns. A phone is the only place the card folds
// anything: on a wide screen the squad is open.
export const useWideViewport = () => {
  const [wide, setWide] = useState(() => (typeof window === "undefined" ? true : window.matchMedia("(min-width: 641px)").matches));
  useEffect(() => {
    const query = window.matchMedia("(min-width: 641px)");
    const onChange = (event) => setWide(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return wide;
};

export const Avatar = ({ member }) => (
  <img
    className="ccl-avatar"
    src={member?.avatarUrl || "/Icons/unknown.png"}
    alt=""
    aria-hidden="true"
    loading="lazy"
    onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = "/Icons/unknown.png"; }}
  />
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
          // The league's published name on every row, linked or not: this is the league record,
          // and one name in the club's spelling beside seven in the league's reads as a mistake.
          // The link and the photo carry the person; the letters stay the league's.
          const shown = player.name;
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
                {/* The member's profile when the app knows them; plain text when it does not.
                    Never a guess at who is who. */}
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

// The one line that says what a season did: the team it is about, where it finished, the division
// it played in. The card prints it, and the history modal uses it to tell whether the event's own
// description is already saying the same thing.
export const placementLineOf = (entry) => {
  const teams = entry?.teams || [];
  const onlyTeam = teams.length === 1 ? teams[0] : null;
  const placement = onlyTeam?.placement || entry?.result?.placement || "";
  const division = onlyTeam?.division ?? entry?.result?.division ?? null;
  if (!onlyTeam && !placement && !division) return "";
  return `${onlyTeam?.name ? `${onlyTeam.name} · ` : ""}${placement || "Played"}${division ? ` · Division ${division}` : ""}`;
};

// One past season: the squad's picture, where the club finished, the division, the squad names and
// the archive link. Every season's card has this same shape.
const PastSeasonCard = ({ entry }) => {
  // A season with one team reads as that team, so its archive link can be the team's. A season with
  // no link anywhere shows no link: a card never offers a dead one.
  const onlyTeam = (entry.teams || []).length === 1 ? entry.teams[0] : null;
  const archiveUrl = entry.archiveUrl || onlyTeam?.archiveUrl || "";
  return (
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
            {/* A season with one team reads as that team: its name, where it placed and the division
                it played in - the whole of what she records at the end of a tournament. */}
            {placementLineOf(entry) && (
              <p className="ccl-past-placement">{placementLineOf(entry)}</p>
            )}
            <PastSquad entry={entry} />
            {archiveUrl && (
              <p className="ccl-past-archive-line">
                <a className="ccl-past-archive" href={archiveUrl} target="_blank" rel="noreferrer">
                  Season archive
                </a>
              </p>
            )}
          </div>
        </li>
  );
};

export default PastSeasonCard;
