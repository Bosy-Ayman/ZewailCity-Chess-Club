import React, { useMemo, useState } from "react";
import { teamStandingsRows, groupTeamMatches, boardsFilled, teamMatchScore, boardsPerTeamOf, byeScore } from "../utils/teamEvent";
import demoData from "./teamPreviewData.json";

// A preview of a team tournament that exists only in this page.
//
// Nothing here talks to the server: the teams and the three rounds are a JSON file that
// ships inside the bundle, and every click - opening a team, changing a board result,
// resetting - changes React state only. Reloading the page puts it back exactly as it was,
// and no record in the database is read or written. The banner at the top says so, so this
// page can never be mistaken for a real tournament.

const GOLD = "#f3c144";
const DIM = "#8e8677";
const LINE = "rgba(57,52,40,0.9)";

const SECTIONS = [
  ["teams", "🛡️", "Teams"],
  ["pairings", "🗓️", "Pairings"],
  ["standings", "🏆", "Standings"]
];

const RESULT_OPTIONS = [
  { value: "Pending", label: "Not played yet" },
  { value: "1-0", label: "1 - 0 (White wins)" },
  { value: "0-1", label: "0 - 1 (Black wins)" },
  { value: "1/2-1/2", label: "½ - ½ (Draw)" }
];

const initials = (name) => String(name || "?").split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase();

const TeamPreview = () => {
  const [section, setSection] = useState("teams");
  const [round, setRound] = useState(1);
  const [openTeam, setOpenTeam] = useState(null);
  const [matches, setMatches] = useState(() => demoData.matches.map((match) => ({ ...match })));
  const [touched, setTouched] = useState(false);

  const tournament = useMemo(() => ({ ...demoData, matches }), [matches]);
  const standings = useMemo(() => teamStandingsRows(tournament), [tournament]);
  const boards = boardsPerTeamOf(tournament);
  const bye = byeScore(tournament);

  const rounds = Array.from(new Set(matches.map((match) => Number(match.round)))).sort((a, b) => a - b);
  const roundMatches = matches.filter((match) => Number(match.round) === round);
  const roundGroups = groupTeamMatches(roundMatches);

  const setResult = (matchId, result) => {
    setMatches((current) => current.map((match) => (match.id === matchId ? { ...match, result } : match)));
    setTouched(true);
  };

  const reset = () => {
    setMatches(demoData.matches.map((match) => ({ ...match })));
    setTouched(false);
  };

  const standingFor = (name) => standings.find((row) => row.name === name);

  return (
    <div style={{ minHeight: "100vh", background: "#070605", color: "#efe9dd", fontFamily: "Inter, sans-serif", padding: "18px 16px 60px" }}>
      <div style={{ maxWidth: "1180px", margin: "0 auto" }}>

        {/* The banner that keeps this page from ever being mistaken for a real tournament */}
        <div style={{ border: "1px solid rgba(243,193,68,0.55)", background: "rgba(243,193,68,0.10)", borderRadius: "10px", padding: "12px 14px", marginBottom: "16px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "0.7rem", letterSpacing: "0.16em", textTransform: "uppercase", background: GOLD, color: "#12100d", fontWeight: 900, borderRadius: "4px", padding: "2px 8px" }}>Preview</span>
            <strong style={{ fontSize: "0.95rem" }}>Sample team tournament — not a real event</strong>
          </div>
          <p style={{ margin: "6px 0 0", fontSize: "0.82rem", color: "#d8cfbe" }}>
            Everything on this page is sample data that ships inside the page. It reads nothing from the club's database and saves nothing:
            change a board result, open a team, reset it — then reload and it is back exactly as it was.
          </p>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "12px", flexWrap: "wrap", marginBottom: "12px" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: "1.4rem", fontFamily: "'Space Grotesk',sans-serif" }}>{demoData.title}</h1>
            <p style={{ margin: "4px 0 0", color: DIM, fontSize: "0.82rem" }}>
              {demoData.teams.length} teams, {boards} players each — {demoData.rounds} rounds. Swiss, team against team on {boards} boards, match points 2 / 1 / 0.
            </p>
          </div>
          <button
            type="button"
            onClick={reset}
            style={{ background: touched ? "rgba(243,193,68,0.15)" : "transparent", border: `1px solid ${touched ? "rgba(243,193,68,0.6)" : "rgba(255,255,255,0.15)"}`, color: touched ? GOLD : DIM, borderRadius: "8px", padding: "7px 14px", fontSize: "0.78rem", fontWeight: 800, cursor: "pointer" }}
          >
            Reset the sample data
          </button>
        </div>

        {/* Section bar, the same shape the tournament page uses */}
        <div style={{ display: "flex", gap: "6px", border: "1px solid rgba(243,193,68,0.18)", borderRadius: "10px", padding: "6px", marginBottom: "18px", flexWrap: "wrap" }}>
          {SECTIONS.map(([id, icon, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              style={{
                flex: "1 1 120px",
                background: section === id ? "linear-gradient(135deg,#f7ce68,#f3c144)" : "transparent",
                color: section === id ? "#12100d" : "#cfc6b6",
                border: "none",
                borderRadius: "8px",
                padding: "9px 12px",
                fontWeight: 800,
                fontSize: "0.82rem",
                cursor: "pointer"
              }}
            >
              {icon} {label}
            </button>
          ))}
        </div>

        {section === "teams" && (
          <>
            <h2 style={{ margin: "0 0 4px", fontSize: "1.1rem" }}>🛡️ Teams</h2>
            <p style={{ margin: "0 0 14px", color: DIM, fontSize: "0.8rem" }}>
              {demoData.teams.length} teams, {boards} players each. Click a card to open the team. You are on Giza Gambiteers.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: "14px" }}>
              {demoData.teams.map((team) => {
                const isMine = team.name === "Giza Gambiteers";
                const filled = boardsFilled(team, boards);
                const record = standingFor(team.name);
                const playing = (team.members || []).filter((member) => Number(member.board) > 0).sort((a, b) => Number(a.board) - Number(b.board));
                return (
                  <button
                    key={team.name}
                    type="button"
                    onClick={() => setOpenTeam(team.name)}
                    style={{ textAlign: "left", border: isMine ? "1px solid rgba(243,193,68,0.65)" : `1px solid ${LINE}`, background: isMine ? "rgba(243,193,68,0.06)" : "rgba(20,18,13,0.6)", borderRadius: "12px", padding: "14px", display: "flex", flexDirection: "column", gap: "10px", cursor: "pointer", color: "inherit", font: "inherit" }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <div style={{ width: "40px", height: "40px", borderRadius: "10px", background: "linear-gradient(140deg,#f3c144,#b98b1f)", color: "#141008", fontWeight: 800, fontSize: "0.8rem", display: "flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>
                        {initials(team.name)}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 800, color: "#fff", fontSize: "0.95rem" }}>{team.name}</span>
                          {isMine && (
                            <span style={{ fontSize: "0.62rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", fontWeight: 900 }}>YOUR TEAM</span>
                          )}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: DIM }}>Captain {team.captainName}</div>
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {playing.map((member) => (
                        <div key={member.name} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.8rem" }}>
                          <span style={{ width: "22px", height: "22px", borderRadius: "50%", background: "rgba(255,255,255,0.08)", color: "#cfc6b6", fontSize: "0.6rem", display: "flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>{initials(member.name)}</span>
                          <span style={{ color: "#e8e2d6", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{member.name}</span>
                          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "0.68rem", color: DIM }}>B{member.board}</span>
                        </div>
                      ))}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: `1px solid ${LINE}`, paddingTop: "8px", fontSize: "0.72rem", color: DIM }}>
                      <span>{filled} of {boards} boards</span>
                      <span style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                        {record && <span>{record.points} pts · {record.wins}-{record.draws}-{record.losses}</span>}
                        {filled >= boards && (
                          <span style={{ border: "1px solid rgba(243,193,68,0.45)", color: GOLD, borderRadius: "999px", padding: "1px 8px", fontSize: "0.62rem", fontWeight: 800 }}>FULL</span>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {openTeam && (
              <div style={{ marginTop: "16px", border: "1px solid rgba(243,193,68,0.35)", borderRadius: "12px", padding: "14px", background: "rgba(20,18,13,0.75)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0, fontSize: "1rem" }}>{openTeam}</h3>
                  <button type="button" onClick={() => setOpenTeam(null)} style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.18)", color: "#cfc6b6", borderRadius: "8px", padding: "5px 12px", fontSize: "0.75rem", cursor: "pointer" }}>Close</button>
                </div>
                {(() => {
                  const team = demoData.teams.find((entry) => entry.name === openTeam);
                  const record = standingFor(openTeam);
                  if (!team) return null;
                  return (
                    <>
                      <p style={{ margin: "6px 0 12px", color: DIM, fontSize: "0.8rem" }}>
                        Captain {team.captainName} · pairing number {team.pairingNumber} · {record ? `${record.points} match points, ${record.boardPoints} game points, Buchholz ${record.buchholz}` : "no results yet"}
                      </p>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: "10px" }}>
                        {(team.members || []).filter((member) => Number(member.board) > 0).sort((a, b) => Number(a.board) - Number(b.board)).map((member) => (
                          <div key={member.name} style={{ border: `1px solid ${LINE}`, borderRadius: "10px", padding: "10px", display: "flex", alignItems: "center", gap: "10px" }}>
                            <span style={{ width: "30px", height: "30px", borderRadius: "50%", background: "rgba(255,255,255,0.08)", color: "#cfc6b6", fontSize: "0.7rem", display: "flex", alignItems: "center", justifyContent: "center" }}>{initials(member.name)}</span>
                            <div>
                              <div style={{ fontSize: "0.86rem", fontWeight: 700 }}>{member.name}</div>
                              <div style={{ fontSize: "0.72rem", color: DIM }}>Board {member.board} · rating {member.rating}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
          </>
        )}

        {section === "pairings" && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "12px" }}>
              <h2 style={{ margin: 0, fontSize: "1.1rem" }}>🗓️ Pairings &amp; results — round {round}</h2>
              <div style={{ display: "flex", gap: "6px" }}>
                {rounds.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setRound(value)}
                    style={{ background: round === value ? GOLD : "transparent", color: round === value ? "#12100d" : "#cfc6b6", border: `1px solid ${round === value ? GOLD : "rgba(255,255,255,0.15)"}`, borderRadius: "8px", padding: "5px 12px", fontSize: "0.78rem", fontWeight: 800, cursor: "pointer" }}
                  >
                    Round {value}
                  </button>
                ))}
              </div>
            </div>
            <p style={{ margin: "0 0 12px", color: DIM, fontSize: "0.8rem" }}>
              A team match is a header row over its boards, each team in its own column. The W and B badges are the colour each player actually has this round — the boards alternate inside the match — and the standings follow any result you change.
            </p>

            <div style={{ border: `1px solid ${LINE}`, borderRadius: "10px", overflow: "hidden" }}>
              {roundGroups.map((group) => {
                const score = teamMatchScore(group.rows);
                const isBye = group.teamBlack === "BYE";
                return (
                  <div key={group.teamMatchId} style={{ borderBottom: `1px solid ${LINE}` }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "10px 12px", background: "rgba(243,193,68,0.07)" }}>
                      <span style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 800, fontSize: "0.9rem", flexWrap: "wrap" }}>
                        <span>{group.teamWhite}</span>
                        {!isBye && <span style={{ color: GOLD, fontFamily: "'JetBrains Mono',monospace" }}>{score.white}-{score.black}</span>}
                        {!isBye && <span>{group.teamBlack}</span>}
                        {!isBye && score.pending && <span style={{ color: DIM, fontWeight: 600, fontSize: "0.72rem" }}>in play</span>}
                        {isBye && <span style={{ color: GOLD, fontWeight: 700, fontSize: "0.8rem" }}>BYE · +{bye.matchPoints} match point{bye.matchPoints === 1 ? "" : "s"}, no boards</span>}
                      </span>
                      <span style={{ color: DIM, fontSize: "0.72rem" }}>{isBye ? "Sits this round out, nobody marked absent" : `Team pairing · ${group.rows.length} boards`}</span>
                    </div>
                    {!isBye && group.rows.map((row) => {
                      // Each team keeps its own column: left is the team that has white on board 1,
                      // right is the other team, and the colour is a badge because the boards
                      // alternate inside the match.
                      const leftIsWhite = Number(row.board) % 2 === 1;
                      const leftName = leftIsWhite ? row.white : row.black;
                      const rightName = leftIsWhite ? row.black : row.white;
                      const leftColour = leftIsWhite ? "W" : "B";
                      const rightColour = leftIsWhite ? "B" : "W";
                      const badge = (colour) => ({
                        fontSize: "0.62rem", fontWeight: 900, padding: "1px 5px", borderRadius: "4px",
                        background: colour === "W" ? "#f2efe6" : "#1b1812",
                        color: colour === "W" ? "#141008" : "#f2efe6",
                        border: colour === "W" ? "1px solid #f2efe6" : "1px solid rgba(242,239,230,0.45)"
                      });
                      return (
                      <div key={row.id} style={{ display: "grid", gridTemplateColumns: "80px 1fr 210px 1fr", gap: "10px", alignItems: "center", padding: "9px 12px", borderTop: "1px solid rgba(255,255,255,0.05)", fontSize: "0.84rem" }}>
                        <span style={{ color: DIM, fontFamily: "'JetBrains Mono',monospace", fontSize: "0.72rem" }}>Board {row.board}</span>
                        <span style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <span>{leftName}</span>
                          <span title={leftColour === "W" ? "Plays White" : "Plays Black"} style={badge(leftColour)}>{leftColour}</span>
                        </span>
                        <select
                          value={row.result || "Pending"}
                          onChange={(event) => setResult(row.id, event.target.value)}
                          style={{ background: "#15120c", color: GOLD, border: `1px solid ${GOLD}`, padding: "4px 8px", borderRadius: "6px", fontWeight: 800, fontSize: "0.82rem", cursor: "pointer" }}
                        >
                          {RESULT_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                        <span style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <span>{rightName}</span>
                          <span title={rightColour === "W" ? "Plays White" : "Plays Black"} style={badge(rightColour)}>{rightColour}</span>
                        </span>
                      </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {section === "standings" && (
          <>
            <h2 style={{ margin: "0 0 4px", fontSize: "1.1rem" }}>🏆 Team standings</h2>
            <p style={{ margin: "0 0 12px", color: DIM, fontSize: "0.8rem" }}>
              Match points first, then game points (the boards), then Buchholz. A bye scores as a draw: {bye.matchPoints} match point{bye.matchPoints === 1 ? "" : "s"} and {bye.gamePoints} game points.
            </p>
            <div style={{ border: `1px solid ${LINE}`, borderRadius: "10px", overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ color: DIM, fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    <th style={{ textAlign: "left", padding: "10px 12px" }}>Rank</th>
                    <th style={{ textAlign: "left", padding: "10px 12px" }}>Team</th>
                    <th style={{ textAlign: "right", padding: "10px 12px" }}>Match pts</th>
                    <th style={{ textAlign: "right", padding: "10px 12px" }}>Game pts</th>
                    <th style={{ textAlign: "right", padding: "10px 12px" }}>W-D-L</th>
                    <th style={{ textAlign: "right", padding: "10px 12px" }}>Buchholz</th>
                    <th style={{ textAlign: "right", padding: "10px 12px" }}>Byes</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row) => (
                    <tr key={row.name} style={{ borderTop: "1px solid rgba(255,255,255,0.06)", background: row.name === "Giza Gambiteers" ? "rgba(243,193,68,0.06)" : "transparent" }}>
                      <td style={{ padding: "10px 12px", color: row.rank === 1 ? GOLD : "#cfc6b6", fontWeight: 800 }}>{row.rank === 1 ? "🥇 1st" : row.rank === 2 ? "🥈 2nd" : row.rank === 3 ? "🥉 3rd" : `#${row.rank}`}</td>
                      <td style={{ padding: "10px 12px", fontWeight: 700 }}>{row.name}</td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: GOLD, fontWeight: 800 }}>{row.points}</td>
                      <td style={{ padding: "10px 12px", textAlign: "right" }}>{row.boardPoints}</td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: DIM }}>{row.wins}-{row.draws}-{row.losses}</td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: DIM }}>{row.buchholz}</td>
                      <td style={{ padding: "10px 12px", textAlign: "right", color: DIM }}>{row.byes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <p style={{ marginTop: "26px", color: "#6b6358", fontSize: "0.75rem" }}>
          Preview page · sample data only · no database, no account, nothing saved.
        </p>
      </div>
    </div>
  );
};

export default TeamPreview;
