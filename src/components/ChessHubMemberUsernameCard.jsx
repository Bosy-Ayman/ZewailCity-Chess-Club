import { useState } from "react";
import { withAuthHeader } from "../utils/authHeaders";
import ChessHubAvatar from "./ChessHubAvatar";
import "./ChessHub.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const api = async (path, options = {}) => {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...withAuthHeader(), "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || `Request failed (HTTP ${res.status})`);
  return payload;
};

// Attach a Chess.com account to a member so their picture and results show up on the
// Hub. It saves in one step: the only thing that can stop it is a username another
// member already holds, and that refusal names who has it.
//
// One component, rendered wherever a member is edited, so the behaviour cannot drift
// between the Chess Hub admin tab and Manage Users.
const ChessHubMemberUsernameCard = () => {
  // --- Member Chess.com usernames -------------------------------------------
  // Attach an account to a member so their picture and results show up on the Hub.
  // It saves in one step: the only thing that can stop it is a username another
  // member already holds, and that refusal names who has it.
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState(null);
  const [pickedMember, setPickedMember] = useState(null);
  const [usernameDraft, setUsernameDraft] = useState("");
  const [usernameMessage, setUsernameMessage] = useState(null);
  const [usernameBusy, setUsernameBusy] = useState(false);

  const memberUsernameLine = (member) => {
    if (!member || !member.chessComUsername) return "No Chess.com username yet.";
    if (member.usernameSource === "admin") {
      const who = member.setByEmail ? ` by ${member.setByEmail}` : "";
      const when = member.setAt ? ` on ${new Date(member.setAt).toLocaleDateString()}` : "";
      return `Added by the club${who}${when}`;
    }
    return "Linked by the member themselves";
  };

  const handleMemberSearch = async () => {
    const q = memberQuery.trim();
    if (q.length < 2) return;
    setUsernameBusy(true);
    setUsernameMessage(null);
    try {
      const data = await api(`/api/admin/members/search?q=${encodeURIComponent(q)}`);
      setMemberResults(Array.isArray(data.members) ? data.members : []);
    } catch (err) {
      setUsernameMessage({ kind: "error", text: err.message });
    } finally {
      setUsernameBusy(false);
    }
  };

  const pickMember = (member) => {
    setPickedMember(member);
    setUsernameDraft(member.chessComUsername || "");
    setUsernameMessage(null);
  };

  const handleSaveUsername = async () => {
    if (!pickedMember) return;
    setUsernameBusy(true);
    setUsernameMessage(null);
    try {
      const data = await api(`/api/admin/members/${pickedMember.id}/chesscom-username`, {
        method: "PUT",
        body: JSON.stringify({ username: usernameDraft })
      });
      const saved = data.member;
      setPickedMember(saved);
      setUsernameDraft(saved.chessComUsername || "");
      setMemberResults((prev) => (prev ? prev.map((m) => (m.id === saved.id ? saved : m)) : prev));
      const bits = [`Saved ${saved.chessComUsername} for ${saved.name || saved.email}.`];
      if (data.replacedMemberUsername) {
        bits.push(`It replaces ${data.replacedMemberUsername}, which the member had linked themselves.`);
      }
      if (data.note) bits.push(data.note);
      setUsernameMessage({ kind: "ok", text: bits.join(" ") });
    } catch (err) {
      setUsernameMessage({ kind: "error", text: err.message });
    } finally {
      setUsernameBusy(false);
    }
  };

  const handleClearUsername = async () => {
    if (!pickedMember) return;
    setUsernameBusy(true);
    setUsernameMessage(null);
    try {
      const data = await api(`/api/admin/members/${pickedMember.id}/chesscom-username`, { method: "DELETE" });
      const cleared = data.member;
      setPickedMember(cleared);
      setUsernameDraft("");
      setMemberResults((prev) => (prev ? prev.map((m) => (m.id === cleared.id ? cleared : m)) : prev));
      setUsernameMessage({ kind: "ok", text: `Cleared the username for ${cleared.name || cleared.email}.` });
    } catch (err) {
      setUsernameMessage({ kind: "error", text: err.message });
    } finally {
      setUsernameBusy(false);
    }
  };

  return (
    <div className="chub-admin-card">
      <h4>🆔 Member Chess.com usernames</h4>
      <p style={{ margin: "0 0 10px", opacity: 0.7, fontSize: "0.82rem" }}>
        Attach a Chess.com account to a member so their picture and results appear on Chess Nights.
        Saving is one step: the username is stored as soon as you press Save.
      </p>
      <div className="chub-admin-row">
        <input
        className="chub-admin-input"
        placeholder="Search a member by name, email or username"
        value={memberQuery}
        onChange={(e) => setMemberQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleMemberSearch(); } }}
        />
        <button
        type="button"
        className="chub-admin-btn"
        onClick={handleMemberSearch}
        disabled={usernameBusy || memberQuery.trim().length < 2}
        >
        {usernameBusy && !pickedMember ? "Searching…" : "Search"}
        </button>
      </div>

      {memberResults && memberResults.length === 0 && (
        <p style={{ margin: "10px 0 0", opacity: 0.7, fontSize: "0.82rem" }}>No member matches that.</p>
      )}
      {memberResults && memberResults.length > 0 && (
        <div style={{ display: "grid", gap: 6, margin: "10px 0 0" }}>
        {memberResults.map((member) => (
          <button
            key={member.id}
            type="button"
            className={pickedMember && pickedMember.id === member.id ? "chub-admin-btn" : "chub-admin-btn secondary"}
            style={{ textAlign: "left", display: "flex", alignItems: "center", gap: 10 }}
            onClick={() => pickMember(member)}
          >
            <ChessHubAvatar src={member.avatarUrl} name={member.name || member.email} size={26} />
            <span>
            {member.name || member.email}
            <span style={{ opacity: 0.7, marginLeft: 8 }}>
              {member.chessComUsername || "no username"}
            </span>
            </span>
          </button>
        ))}
        </div>
      )}

      {pickedMember && (
        <div style={{ marginTop: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <ChessHubAvatar src={pickedMember.avatarUrl} name={pickedMember.name || pickedMember.email} size={34} />
          <div>
            <strong>{pickedMember.name || pickedMember.email}</strong>
            <div style={{ fontSize: "0.78rem", opacity: 0.7 }}>{memberUsernameLine(pickedMember)}</div>
          </div>
        </div>
        <div className="chub-admin-row">
          <input
            className="chub-admin-input"
            placeholder="Chess.com username"
            value={usernameDraft}
            onChange={(e) => setUsernameDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSaveUsername(); } }}
          />
          <button
            type="button"
            className="chub-admin-btn"
            onClick={handleSaveUsername}
            disabled={usernameBusy || !usernameDraft.trim()}
          >
            {usernameBusy ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="chub-admin-btn secondary"
            onClick={handleClearUsername}
            disabled={usernameBusy || !pickedMember.chessComUsername}
          >
            Clear
          </button>
        </div>
        {usernameMessage && (
          <p
            className={usernameMessage.kind === "ok" ? undefined : "chub-error"}
            style={{ margin: "10px 0 0", fontSize: "0.82rem", opacity: usernameMessage.kind === "ok" ? 0.8 : 1 }}
          >
            {usernameMessage.text}
          </p>
        )}
        </div>
      )}
    </div>

  );
};

export default ChessHubMemberUsernameCard;
