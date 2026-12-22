import React, { useEffect, useState } from "react";
import { safeFetchJson, compressImage } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import CaptainButton from "./CclCaptainButton";

// The seasons, and the teams inside them, as the admin panel edits them. A season is created here
// without finishing the one in progress; a team is added here and carries its own placement,
// division, captain, squad and matches. Everything on this panel is a real request to the server:
// nothing is kept in the page and lost on reload.
const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const STATUS_LABEL = { current: "in progress", upcoming: "not started", past: "finished" };

// The four pictures a season carries. The same labels the Season block uses.
const IMAGE_LABELS = {
  banner: "Banner",
  result: "Winning squad"
};

// The payload names the two pictures differently from the upload kinds.
const IMAGE_FIELDS = { banner: "banner", result: "resultPicture" };

// A picture that ships with the site is served from /Images; one the club uploaded comes back
// through the season's own picture route. Saying which is which stops "No file chosen" from
// reading as "there is no picture".
const pictureNote = (picture) => {
  if (!picture?.url) return "No picture on this season yet.";
  return /\/api\/ccl\/seasons\//.test(picture.url)
    ? "Uploaded for this season."
    : "Built-in picture that ships with the site.";
};

const emptyTeam = { name: "", boardLabel: "", placement: "", division: "", captain: "", archiveUrl: "", won: false, summary: "", squad: [], matches: [] };

const teamToDraft = (team) => ({
  name: team.name || "",
  boardLabel: team.boardLabel || "",
  placement: team.placement || "",
  division: team.division ?? "",
  captain: team.captain || "",
  archiveUrl: team.archiveUrl || "",
  won: Boolean(team.result?.won),
  summary: team.result?.summary || "",
  squad: (team.squad || []).map((entry) => ({
    name: entry.name || "",
    rating: entry.rating ?? "",
    captain: Boolean(entry.captain)
      || (Boolean(team.captain)
        && String(entry.name || "").trim().toLowerCase() === String(team.captain).trim().toLowerCase())
  })),
  matches: (team.matches || []).map((match) => ({
    stage: match.stage || "", round: match.round || "", date: match.date || "",
    opponent: match.opponent || "", score: match.score || "", result: match.result || ""
  }))
});

export default function CclSeasonTeamsEditor({ seasons, onChanged, requests = [] }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newSeason, setNewSeason] = useState("");
  // The picked season's dates and its official link, edited here rather than in a second block.
  const [seasonForm, setSeasonForm] = useState(null);
  // The season's division table while it is being edited. It follows the picked season, and it
  // starts as the copy the server made from the season before, so she edits rather than retypes.
  const [capsRows, setCapsRows] = useState(null);
  const [openSeason, setOpenSeason] = useState("");
  const [draft, setDraft] = useState(null); // { season, key, fields }
  // The member picker: a player is added by choosing a real account, never by typing a name that
  // belongs to nobody. The list is the app's own member directory.
  const [members, setMembers] = useState(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberError, setMemberError] = useState("");

  const loadMembers = async () => {
    if (members) return;
    try {
      const list = await safeFetchJson(`${API_BASE}/api/users?limit=250&page=1`);
      const rows = Array.isArray(list) ? list : (list?.users || []);
      setMembers(rows);
    } catch (err) {
      setMemberError("Could not load the member list.");
      setMembers([]);
    }
  };

  useEffect(() => {
    if (!openSeason && seasons.length) setOpenSeason(seasons[0].name);
  }, [seasons, openSeason]);

  // The form follows the season picked, including after a save.
  useEffect(() => {
    const picked = seasons.find((entry) => entry.name === openSeason);
    if (!picked) return;
    setSeasonForm({
      announcementUrl: picked.announcementUrl || "",
      archiveUrl: picked.archiveUrl || "",
      deadline: picked.dates?.deadline || "",
      startsOn: picked.dates?.startsOn || "",
      playoffsOn: picked.dates?.playoffsOn || "",
      endsOn: picked.dates?.endsOn || ""
    });
  }, [seasons, openSeason]);

  // The table follows the season picked, including after a save.
  useEffect(() => {
    const picked = seasons.find((entry) => entry.name === openSeason);
    if (!picked) return;
    setCapsRows((picked.divisionCaps || []).map((row) => ({ label: row.label || "", cap: row.cap ?? "" })));
  }, [seasons, openSeason]);

  const saveDivisionTable = () => send("division-caps", async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(openSeason)}/division-caps`, {
      method: "PUT",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ rows: (capsRows || []).map((row) => ({ label: row.label || "", cap: row.cap === "" ? null : row.cap })) })
    }, { retries: 0 });
  }, `${openSeason}'s division table saved.`);

  const saveSeasonDetails = () => send("season-details", async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(openSeason)}`, {
      method: "PUT",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify(seasonForm || {})
    }, { retries: 0 });
  }, `${openSeason} saved.`);

  const send = async (key, work, message) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await work();
      if (message) setNotice(message);
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err.message || "That did not go through.");
    } finally {
      setBusy("");
    }
  };

  // A season's own pictures, uploaded for the season picked here - including one that has not
  // started, so next term can be set up before it takes over the page.
  const uploadImage = (seasonName, kind, file) => {
    if (!file) return Promise.resolve();
    return send(`image-${seasonName}-${kind}`, async () => {
      // Shrunk in the browser first: long edge at most 1600px, re-encoded as JPEG.
      const dataUrl = await compressImage(file, 1600, 1600, 0.82);
      const bytes = Math.ceil((dataUrl.length * 3) / 4);
      if (bytes > 400 * 1024) {
        throw new Error("That picture is still over 400 KB after resizing. Choose a smaller or simpler one.");
      }
      await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(seasonName)}/image`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ kind, image: dataUrl })
      }, { retries: 0, timeoutMs: 30000 });
    }, `${IMAGE_LABELS[kind]} saved for ${seasonName}.`);
  };

  const createSeason = () => send("create-season", async () => {
    const name = newSeason.trim();
    if (name.length < 3) throw new Error("Name the season, for example Fall 2027.");
    await safeFetchJson(`${API_BASE}/api/ccl/seasons`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name })
    });
    setNewSeason("");
    setOpenSeason(name);
  }, "Season created. Add its teams below, then its dates and pictures.");

  const addTeam = (seasonName) => {
    setDraft({ season: seasonName, key: "", fields: { ...emptyTeam } });
  };

  const editTeam = (seasonName, team) => {
    setDraft({ season: seasonName, key: team.key, fields: teamToDraft(team) });
  };

  const saveTeam = () => {
    if (!draft) return;
    const { season, key, fields } = draft;
    const body = {
      name: fields.name,
      boardLabel: fields.boardLabel,
      placement: fields.placement,
      division: fields.division === "" ? null : fields.division,
      // The captain is the flagged squad entry, so the name can never point at nobody.
      captain: (fields.squad.find((entry) => entry.captain) || {}).name || "",
      archiveUrl: fields.archiveUrl,
      won: fields.won,
      summary: fields.summary,
      squad: fields.squad,
      matches: fields.matches
    };
    return send(`team-${key || "new"}`, async () => {
      const url = key
        ? `${API_BASE}/api/ccl/seasons/${encodeURIComponent(season)}/teams/${encodeURIComponent(key)}`
        : `${API_BASE}/api/ccl/seasons/${encodeURIComponent(season)}/teams`;
      await safeFetchJson(url, {
        method: key ? "PUT" : "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(body)
      });
      setDraft(null);
    }, key ? "Team saved." : "Team added.");
  };

  const removeTeam = (seasonName, key) => send(`remove-${key}`, async () => {
    await safeFetchJson(`${API_BASE}/api/ccl/seasons/${encodeURIComponent(seasonName)}/teams/${encodeURIComponent(key)}`, {
      method: "DELETE",
      headers: withAuthHeader()
    });
    if (draft && draft.key === key) setDraft(null);
  }, "Team removed.");

  // What the page already knows about a member's eligibility, or nothing when they never sent a
  // request. It is shown, never enforced: the admin decides.
  const eligibilityOf = (member) => {
    const email = String(member.email || "").toLowerCase();
    const name = String(member.name || "").trim().toLowerCase();
    const request = (requests || []).find((entry) => (
      (email && String(entry.email || "").toLowerCase() === email)
      || (name && String(entry.name || "").trim().toLowerCase() === name)
    ));
    if (!request) return null;
    const blitzGames = Number(request.blitz?.totalBlitzGames ?? request.eligibility?.blitzGames ?? 0);
    const accountAge = Number(request.eligibility?.accountAgeDays ?? request.blitz?.accountAgeDays ?? 0);
    return { blitzGames, accountAge, gamesOk: blitzGames >= 25, ageOk: accountAge >= 90 };
  };

  const memberResults = (members || [])
    .filter((member) => {
      const query = memberQuery.trim().toLowerCase();
      if (!query) return true;
      return [member.name, member.chessComUsername, member.lichessUsername]
        .some((value) => String(value || "").toLowerCase().includes(query));
    })
    .slice(0, 8);

  const addMemberToSquad = (member) => {
    setDraft({
      ...draft,
      fields: {
        ...draft.fields,
        squad: [...draft.fields.squad, { name: member.name || "", rating: "", memberId: String(member._id || ""), captain: false }]
      }
    });
  };

  const field = (name, label, props = {}) => (
    <label className="ccl-team-field">
      <span>{label}</span>
      <input
        {...props}
        value={draft.fields[name]}
        onChange={(event) => setDraft({ ...draft, fields: { ...draft.fields, [name]: event.target.value } })}
      />
    </label>
  );

  const setRow = (list, index, key, value) => {
    const next = draft.fields[list].map((row, i) => (i === index ? { ...row, [key]: value } : row));
    setDraft({ ...draft, fields: { ...draft.fields, [list]: next } });
  };

  const season = seasons.find((entry) => entry.name === openSeason) || null;

  return (
    <div className="ccl-season-admin">
      <h3 className="ccl-subhead">Seasons and their teams</h3>
      <p className="ccl-hint">
        A season set up here is not the one the page shows until it is finished into place. Each season
        keeps its own teams, its own matches and its own pictures; nothing carries over to the next one.
      </p>

      <div className="ccl-split-row">
        <label className="ccl-team-field">
          <span>New season</span>
          <input
            type="text"
            placeholder="Fall 2027"
            value={newSeason}
            onChange={(event) => setNewSeason(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="ccl-btn ccl-btn-primary"
          disabled={busy === "create-season" || newSeason.trim().length < 3}
          onClick={createSeason}
        >
          Create season
        </button>
      </div>

      <div className="ccl-season-picker">
        {seasons.map((entry) => (
          <button
            key={entry.name}
            type="button"
            className={`ccl-btn ${openSeason === entry.name ? "ccl-btn-primary" : ""}`}
            onClick={() => { setOpenSeason(entry.name); setDraft(null); }}
          >
            {entry.name} · {STATUS_LABEL[entry.status] || entry.status}
          </button>
        ))}
      </div>

      {season && seasonForm && (
        <div className="ccl-season-details">
          <label className="ccl-team-field">
            <span>Official Chess.com page for this season (registration, prizes, schedule)</span>
            <input
              type="url"
              placeholder="https://www.chess.com/news/view/..."
              value={seasonForm.announcementUrl}
              onChange={(event) => setSeasonForm({ ...seasonForm, announcementUrl: event.target.value })}
            />
          </label>
          <label className="ccl-team-field">
            <span>Season archive link (what the season card's "Season archive" opens)</span>
            <input
              type="url"
              placeholder="https://chess.college/archive/..."
              value={seasonForm.archiveUrl || ""}
              onChange={(event) => setSeasonForm({ ...seasonForm, archiveUrl: event.target.value })}
            />
          </label>
          <div className="ccl-season-dates">
            {[["deadline", "Registration closes"], ["startsOn", "Regular season starts"], ["playoffsOn", "Playoffs start"], ["endsOn", "Season ends"]].map(([key, label]) => (
              <label key={key}>
                <span>{label}</span>
                <input
                  type="date"
                  value={seasonForm[key] || ""}
                  onChange={(event) => setSeasonForm({ ...seasonForm, [key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          {capsRows && (
            <div className="ccl-division-table">
              <h4 className="ccl-division-head">Division table</h4>
              <p className="ccl-hint">
                {season.divisionCapsEdited
                  ? `Your own table for ${openSeason}, started as a copy of ${season.divisionCapsFrom || "the season before"}.`
                  : season.divisionCapsFrom
                    ? `An estimate copied from ${season.divisionCapsFrom}: the caps Chess.com published there. Edit any row and it becomes ${openSeason}'s own table.`
                    : "No table on this season yet. Add the rows Chess.com publishes for it, strongest first."}
                {" "}The number of divisions changes between seasons - the Open division has no cap - so
                add or remove rows to match the season.
              </p>
              <ul className="ccl-division-rows">
                {capsRows.map((row, index) => (
                  <li key={index}>
                    <span className="ccl-division-number">{index === 0 ? "Open" : `Division ${index + 1}`}</span>
                    {index === 0 && (
                      <input
                        type="text"
                        placeholder="Open"
                        aria-label="Name of the first row"
                        value={row.label}
                        onChange={(event) => setCapsRows(capsRows.map((entry, i) => (i === index ? { ...entry, label: event.target.value } : entry)))}
                      />
                    )}
                    <input
                      type="number"
                      placeholder={index === 0 ? "no cap" : "2100"}
                      aria-label={index === 0 ? "Cap for the open division" : `Cap for division ${index + 1}`}
                      value={row.cap}
                      disabled={index === 0}
                      onChange={(event) => setCapsRows(capsRows.map((entry, i) => (i === index ? { ...entry, cap: event.target.value } : entry)))}
                    />
                    <button
                      type="button"
                      className="ccl-btn"
                      onClick={() => setCapsRows(capsRows.filter((_, i) => i !== index))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
              <div className="ccl-split-row">
                <button
                  type="button"
                  className="ccl-btn"
                  onClick={() => setCapsRows([...capsRows, { label: "", cap: "" }])}
                >
                  Add a row
                </button>
                <button type="button" className="ccl-btn ccl-btn-primary" onClick={saveDivisionTable}>
                  Save the table
                </button>
              </div>
            </div>
          )}
          <div className="ccl-split-row">
            <button
              type="button"
              className="ccl-btn ccl-btn-primary"
              disabled={busy === "season-details"}
              onClick={saveSeasonDetails}
            >
              Save season details
            </button>
          </div>
        </div>
      )}

      {season && (
        <div className="ccl-season-images">
          {Object.entries(IMAGE_LABELS).map(([kind, label]) => (
            <label key={kind} className="ccl-season-image">
              <span>{label}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy === `image-${season.name}-${kind}`}
                onChange={(event) => uploadImage(season.name, kind, event.target.files?.[0])}
              />
              <em>PNG, JPEG or WebP. Resized to 1600px and compressed; anything still over 400 KB is refused.</em>
              {season[IMAGE_FIELDS[kind]]?.url && (
                <img
                  className="ccl-season-preview"
                  src={season[IMAGE_FIELDS[kind]].url}
                  alt={`${label} on ${season.name}`}
                  loading="lazy"
                />
              )}
              <em className="ccl-season-preview-note">{pictureNote(season[IMAGE_FIELDS[kind]])}</em>
            </label>
          ))}
        </div>
      )}

      {season && (
        <div className="ccl-season-teams">
          {(season.teams || []).length === 0 && <p className="ccl-muted">No teams in {season.name} yet.</p>}
          <ul className="ccl-team-list">
            {(season.teams || []).map((team) => (
              <li key={team.key} className="ccl-team-row">
                <div>
                  <strong>{team.name || team.key}</strong>
                  <span className="ccl-muted">
                    {" · "}{team.placement || "no placement"}
                    {team.division ? ` · division ${team.division}` : ""}
                    {team.captain ? ` · captain ${team.captain}` : ""}
                    {" · "}{(team.squad || []).length} players · {(team.matches || []).length} matches
                  </span>
                </div>
                <div className="ccl-team-actions">
                  <button type="button" className="ccl-btn" onClick={() => editTeam(season.name, team)}>Edit</button>
                  <button
                    type="button"
                    className="ccl-btn"
                    disabled={busy === `remove-${team.key}`}
                    onClick={() => removeTeam(season.name, team.key)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button type="button" className="ccl-btn" onClick={() => addTeam(season.name)}>Add team</button>
        </div>
      )}

      {draft && (
        <div className="ccl-team-editor">
          <h4>{draft.key ? `Edit ${draft.key}` : "New team"}</h4>
          {/* What she records at the end of a tournament: who played, where the team placed, and the
              division it played in. Everything else on this team is secondary. */}
          <div className="ccl-season-dates">
            {field("name", "Team name", { type: "text", placeholder: "Team A" })}
            {field("placement", "Placement", { type: "text", placeholder: "Champions" })}
            {field("division", "Division", { type: "number", min: "1", placeholder: "16" })}
          </div>
          <details className="ccl-team-more">
            <summary>More about this team (optional)</summary>
            <div className="ccl-season-dates">
              {field("archiveUrl", "Archive link", { type: "text", placeholder: "https://chess.college/..." })}
              {field("summary", "Result line", { type: "text", placeholder: "Beat TAMUG 9-7 in the final." })}
            </div>
            <label className="ccl-check">
              <input
                type="checkbox"
                checked={draft.fields.won}
                onChange={(event) => setDraft({ ...draft, fields: { ...draft.fields, won: event.target.checked } })}
              />
              <span>We won it</span>
            </label>
          </details>

          <h4>Players</h4>
          <div className="ccl-member-picker">
            <label className="ccl-team-field">
              <span>Add a member</span>
              <input
                type="text"
                placeholder="Search the app's members by name or handle"
                value={memberQuery}
                onChange={(event) => setMemberQuery(event.target.value)}
                onFocus={loadMembers}
              />
            </label>
            {memberError && <p className="ccl-error">{memberError}</p>}
            {members && (
              <ul className="ccl-member-results">
                {memberResults.map((member) => {
                  const elig = eligibilityOf(member);
                  return (
                    <li key={member._id}>
                      <div>
                        <strong>{member.name}</strong>
                        <span className="ccl-muted">
                          {member.chessComUsername ? ` · Chess.com ${member.chessComUsername}` : ""}
                          {member.lichessUsername ? ` · Lichess ${member.lichessUsername}` : ""}
                        </span>
                        <span className="ccl-elig-lines">
                          {elig
                            ? `${elig.gamesOk ? "✓" : "✕"} ${elig.blitzGames} rated blitz games · ${elig.ageOk ? "✓" : "✕"} ${elig.accountAge} days old`
                            : "eligibility not checked yet"}
                        </span>
                      </div>
                      <button type="button" className="ccl-btn" onClick={() => addMemberToSquad(member)}>Add</button>
                    </li>
                  );
                })}
                {memberResults.length === 0 && <li className="ccl-muted">No member matches that.</li>}
              </ul>
            )}
          </div>
          {/* The captain is one of these players, picked by clicking them. There is no captain
              field beside the squad, because a captain who is not in the squad is nobody. */}
          <p className="ccl-captain-line">
            Captain:{" "}
            {(draft.fields.squad.find((row) => row.captain) || {}).name
              ? <strong>{(draft.fields.squad.find((row) => row.captain) || {}).name}</strong>
              : <span className="ccl-muted">none picked - click a player below</span>}
          </p>
          <ul className="ccl-editor-rows">
            {draft.fields.squad.map((row, index) => (
              <li key={index}>
                <input
                  type="text"
                  placeholder="Name as the league published it"
                  value={row.name}
                  onChange={(event) => setRow("squad", index, "name", event.target.value)}
                />
                <input
                  type="number"
                  placeholder="Rating"
                  value={row.rating}
                  onChange={(event) => setRow("squad", index, "rating", event.target.value)}
                />
                <CaptainButton
                  isCaptain={row.captain}
                  onToggle={() => setDraft({
                    ...draft,
                    fields: {
                      ...draft.fields,
                      squad: draft.fields.squad.map((entry, i) => ({ ...entry, captain: i === index ? !entry.captain : false }))
                    }
                  })}
                />
                <button
                  type="button"
                  className="ccl-btn"
                  onClick={() => setDraft({ ...draft, fields: { ...draft.fields, squad: draft.fields.squad.filter((_, i) => i !== index) } })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="ccl-btn"
            onClick={() => setDraft({ ...draft, fields: { ...draft.fields, squad: [...draft.fields.squad, { name: "", rating: "", captain: false }] } })}
          >
            Add player
          </button>

          {/* Matches are not entered here. A season that already has them keeps them - they are
              carried through untouched when a team is saved - and the page still shows them. */}

          <div className="ccl-split-row">
            <button
              type="button"
              className="ccl-btn ccl-btn-primary"
              disabled={busy === `team-${draft.key || "new"}`}
              onClick={saveTeam}
            >
              {draft.key ? "Save team" : "Add this team"}
            </button>
            <button type="button" className="ccl-btn" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}

      {error && <p className="ccl-error">{error}</p>}
      {notice && <p className="ccl-notice">{notice}</p>}
    </div>
  );
}
