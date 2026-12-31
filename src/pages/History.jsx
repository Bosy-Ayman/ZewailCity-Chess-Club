import React, { useState, useEffect, useMemo } from "react";
import { X } from "lucide-react";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { findRegisteredUserForHistoricalPlayer, matchUserToHistoricalPlayer } from "../utils/tournamentWinners";
import { compressImage, safeFetchJson } from "../utils/api";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import { defaultHistoricalEvents } from "../utils/historyArchive";
import { mergeCompletedTournamentHistory } from "../utils/completedTournamentHistory";
import { isKnockoutTournament } from "../utils/tournamentRegistration";
import { podiumFromTournament } from "../utils/tournamentPodium";
import { HistoryArchiveSkeleton } from "../components/Skeleton";
import PastSeasonCard, { placementLineOf } from "../components/CclPastSeasonCard";
import "./History.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

// Podium slots are filled only from the database. These helpers keep the
// render safe when the API returns nothing (loading or error): every slot is
// still an object, and hasPodiumSlots tells the page whether to show a podium
// at all.
const EMPTY_PODIUM_SLOT = { name: "", badge: "", stats: "", avatar: "/Icons/unknown.png" };

const withPodiumSlots = (podium) => ({
  gold: { ...EMPTY_PODIUM_SLOT, ...((podium && podium.gold) || {}) },
  silver: { ...EMPTY_PODIUM_SLOT, tied: [], ...((podium && podium.silver) || {}) },
  bronze: { ...EMPTY_PODIUM_SLOT, tied: [], ...((podium && podium.bronze) || {}) }
});

// A silver or bronze podium slot: a cluster of avatars when two or more players
// tie for the place, a single player otherwise.
const renderTiedOrSingleSlot = (slot, kind, openPlayerModal, handleImageError) => {
  const tied = Array.isArray(slot.tied) ? slot.tied : [];
  if (!slot.name && !tied.length) return null;
  const medal = kind === "silver" ? "🥈" : "🥉";
  const place = kind === "silver" ? "2nd" : "3rd";
  if (tied.length > 1) {
    return (
      <div className={`podium-place ${kind}`}>
        <div className="podium-rank-ribbon">{medal} Tied {place} Place</div>
        <div className="podium-tied-avatars">
          {tied.map((tp, ti) => (
            <div
              key={ti}
              className="podium-tied-avatar-wrap"
              style={{ zIndex: tied.length - ti }}
              onClick={() => openPlayerModal(tp.name, { avatar: tp.avatar, role: tp.badge })}
              title={tp.name}
            >
              <img loading="lazy" decoding="async" src={tp.avatar} alt={tp.name} className="podium-avatar podium-tied-img" onError={handleImageError} />
            </div>
          ))}
          <span className="podium-medal">{medal}</span>
        </div>
        <div className="podium-tied-names">
          {tied.map((tp, ti) => (
            <span key={ti} className="podium-tied-name-btn" onClick={() => openPlayerModal(tp.name, { avatar: tp.avatar, role: tp.badge })}>
              {tp.name}
            </span>
          ))}
        </div>
        <span className={`podium-winner-badge ${kind}-bg`}>{slot.badge}</span>
        <p className="podium-event-name">{slot.stats}</p>
      </div>
    );
  }
  return (
    <div className={`podium-place ${kind}`} onClick={() => openPlayerModal(slot.name, { avatar: slot.avatar, role: slot.badge })} style={{ cursor: "pointer" }}>
      <div className="podium-rank-ribbon">{place} Place</div>
      <div className={`podium-avatar-wrapper ${kind}-border`}>
        <div className="podium-avatar-inner">
          <img loading="lazy" decoding="async" src={slot.avatar} alt={slot.name} className="podium-avatar" onError={handleImageError} />
        </div>
        <span className="podium-medal">{medal}</span>
      </div>
      <h3 className="podium-winner-name">{slot.name}</h3>
      <span className={`podium-winner-badge ${kind}-bg`}>{slot.badge}</span>
      <p className="podium-event-name">{slot.stats}</p>
    </div>
  );
};

// A puzzle challenge is not a tournament, so the champions gallery is split in
// two: tournament champions first, puzzle challenge winners in their own group
// below. The server tags every winner card with a stableId that says where the
// record came from: `winner-puzzle-<id>` for a closed puzzle arena,
// `winner-tournament-<id>` for a completed tournament, and `winner-<name>` for
// the hand-written historical records. Only the puzzle prefix is treated as a
// puzzle winner; everything else, historical records included, stays in the
// tournament group. The API already returns the records in display order, so
// filtering keeps the existing order inside each group.
const PUZZLE_CHAMPION_STABLE_ID_PREFIX = "winner-puzzle-";

const achievementKeys = (champ) => (Array.isArray(champ && champ.achievements) ? champ.achievements : [])
  .map((entry) => String((entry && entry.eventKey) || ""));

// One person has one card, and that card can hold a puzzle win and a tournament win at the same
// time. What puts it in a group is the achievements it carries, not the id it was first created
// under - a champion who also solves puzzles was being filed under puzzles only, so the newest
// tournament champion never appeared under Tournament Champions.
const holdsTournamentWin = (champ) => achievementKeys(champ).some((key) => key.startsWith("winner-tournament-"));
const holdsPuzzleWin = (champ) => achievementKeys(champ).some((key) => key.startsWith(PUZZLE_CHAMPION_STABLE_ID_PREFIX));
const hasNoAchievements = (champ) => achievementKeys(champ).length === 0;

// Additive on purpose: a card stays exactly where the old rule put it, and an achievement it
// carries can only add it to a second group. The first attempt replaced the old rule instead of
// adding to it, and thirteen legacy champions - whose achievements predate the "winner-tournament-"
// key and are named things like "kq1" or "teams-2025" - vanished from Tournament Champions.
const isPuzzleChampion = (champ) => {
  if (!champ) return false;
  return String(champ.stableId || "").startsWith(PUZZLE_CHAMPION_STABLE_ID_PREFIX) || holdsPuzzleWin(champ);
};

const isTournamentChampion = (champ) => {
  if (!champ) return false;
  return !String(champ.stableId || "").startsWith(PUZZLE_CHAMPION_STABLE_ID_PREFIX) || holdsTournamentWin(champ);
};

const championGroupsFrom = (champions) => {
  const all = Array.isArray(champions) ? champions : [];
  const puzzleChampions = all.filter(isPuzzleChampion);
  // A shared card is shown in both groups, and in the tournament group it is labelled by the
  // tournament it won rather than by whichever competition created the card.
  const tournamentChampions = all.filter(isTournamentChampion).map((champ) => {
    const puzzleBorn = String((champ && champ.stableId) || "").startsWith(PUZZLE_CHAMPION_STABLE_ID_PREFIX);
    if (!puzzleBorn || !holdsTournamentWin(champ)) return champ;
    const win = (champ.achievements || []).find((entry) => (
      String((entry && entry.eventKey) || "").startsWith("winner-tournament-") && Number(entry.place) === 1
    ));
    if (!win || !win.label) return champ;
    return { ...champ, role: `${win.label} Champion`, desc: `🥇 ${win.label}`, trophies: "1x 🥇" };
  });
  const groups = [];
  if (tournamentChampions.length > 0) {
    groups.push({
      key: "tournament",
      subtitle: "TOURNAMENTS",
      title: "🏆 Tournament Champions",
      desc: "Every campus and inter-university championship our players have won.",
      champions: tournamentChampions
    });
  }
  if (puzzleChampions.length > 0) {
    groups.push({
      key: "puzzle",
      subtitle: "PUZZLE CHALLENGE",
      title: "🧩 Puzzle Challenge Winners",
      desc: "Champions of our puzzle challenge arenas, a separate competition from our tournaments.",
      champions: puzzleChampions
    });
  }
  return groups;
};

const hasPodiumSlots = (podium) => Boolean(podium && (podium.gold || podium.silver || podium.bronze));

// A helper component for scroll-reveal animations using Intersection Observer
const ScrollReveal = ({ children, className = "" }) => {
  const [isVisible, setIsVisible] = useState(false);
  const domRef = React.useRef();

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setIsVisible(true);
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1 }
    );

    const currentRef = domRef.current;
    if (currentRef) {
      observer.observe(currentRef);
    }

    return () => {
      if (currentRef) {
        observer.unobserve(currentRef);
      }
    };
  }, []);

  return (
    <div ref={domRef} className={`scroll-reveal ${isVisible ? "is-visible" : ""} ${className}`}>
      {children}
    </div>
  );
};

// Admin editor for one club-history record (champion, podium slot or high
// board term). Saves through POST /api/club-history which upserts by stableId.
function RecordEditor({ modal, onClose, onSaved }) {
  const record = modal.record || {};
  const kind = modal.kind;
  const [form, setForm] = useState(() => ({
    stableId: record.stableId || "",
    name: record.name || "",
    role: record.role || "",
    desc: record.desc || "",
    image: record.image || record.avatar || "",
    trophies: record.trophies || "",
    category: record.category || "boys",
    podium: record.podium || "boys",
    place: record.place || "gold",
    firstName: record.firstName || "",
    stats: record.stats || "",
    badge: record.badge || "",
    tied: Array.isArray(record.tied) ? record.tied.map((t) => ({ name: t.name || "", avatar: t.avatar || "", badge: t.badge || "" })) : [],
    year: record.year || "",
    isCurrent: Boolean(record.isCurrent),
    members: Array.isArray(record.members) && record.members.length > 0
      ? record.members.map((m) => ({ name: m.name || "", role: m.role || "", major: m.major || "", batch: m.batch || "", image: m.image || "", email: m.email || "", startedAt: m.startedAt || "", endedAt: m.endedAt || "", note: m.note || "" }))
      : [{ name: "", role: "", major: "", batch: "", image: "", email: "", startedAt: "", endedAt: "", note: "" }]
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));
  const setMember = (index, field, value) => setForm((prev) => ({
    ...prev,
    members: prev.members.map((m, i) => (i === index ? { ...m, [field]: value } : m))
  }));
  const setTied = (index, field, value) => setForm((prev) => ({
    ...prev,
    tied: prev.tied.map((t, i) => (i === index ? { ...t, [field]: value } : t))
  }));

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const token = localStorage.getItem("adminToken");
      let body;
      if (kind === "winner") {
        body = { kind, stableId: form.stableId || undefined, name: form.name, role: form.role, desc: form.desc, image: form.image, trophies: form.trophies, category: form.category };
      } else if (kind === "podium") {
        body = { kind, stableId: form.stableId || undefined, podium: form.podium, place: form.place, name: form.name, firstName: form.firstName, stats: form.stats, badge: form.badge, avatar: form.image, tied: form.podium === "boys" && form.place === "silver" ? form.tied.filter((t) => t.name) : undefined };
      } else {
        body = {
          kind,
          stableId: form.stableId || undefined,
          year: form.year,
          isCurrent: form.isCurrent,
          members: form.members
            .filter((m) => m.name || m.role)
            .map((m) => ({
              name: m.name || "Unknown",
              role: m.role,
              major: m.major,
              batch: m.batch,
              image: m.image,
              email: m.email,
              startedAt: m.startedAt,
              endedAt: m.endedAt,
              note: m.note
            }))
        };
      }
      const res = await fetch(`${API_BASE}/api/club-history`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save record.");
      await onSaved();
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save record.");
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = { width: "100%", padding: "8px 10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.15)", background: "rgba(0,0,0,0.3)", color: "#e2e8f0", fontSize: "0.85rem", boxSizing: "border-box" };
  const labelStyle = { display: "block", fontSize: "0.72rem", fontWeight: "700", letterSpacing: "0.05em", textTransform: "uppercase", color: "#94a3b8", margin: "10px 0 4px" };

  return (
    <div className="event-modal-overlay" onClick={onClose}>
      <div className="event-modal-card glass-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "620px" }}>
        <button className="modal-close-btn" onClick={onClose} aria-label="Close editor"><X size={18} /></button>
        <div className="modal-content-body">
          <span className="modal-type-tag">Admin Editor</span>
          <h2 className="modal-title" style={{ fontSize: "1.15rem", marginBottom: "10px" }}>
            {kind === "winner" && (record.stableId ? "Edit Champion" : "Add Champion")}
            {kind === "podium" && (record.stableId ? "Edit Podium Slot" : "Add Podium Slot")}
            {kind === "highboard_term" && (record.stableId ? `Edit Term ${record.year}` : "Add High Board Term")}
          </h2>

          {kind === "winner" && (
            <>
              <label style={labelStyle}>Name *</label>
              <input style={inputStyle} value={form.name} onChange={(e) => set("name", e.target.value)} />
              <label style={labelStyle}>Role / Title tag</label>
              <input style={inputStyle} value={form.role} onChange={(e) => set("role", e.target.value)} />
              <label style={labelStyle}>Achievements description</label>
              <textarea style={{ ...inputStyle, minHeight: "64px" }} value={form.desc} onChange={(e) => set("desc", e.target.value)} />
              <label style={labelStyle}>Photo URL (e.g. /Winners/Name.png)</label>
              <input style={inputStyle} value={form.image} onChange={(e) => set("image", e.target.value)} />
              <label style={labelStyle}>Trophy badge (e.g. 2x 🥇 • 1x 🥈)</label>
              <input style={inputStyle} value={form.trophies} onChange={(e) => set("trophies", e.target.value)} />
              <label style={labelStyle}>Category</label>
              <select style={inputStyle} value={form.category} onChange={(e) => set("category", e.target.value)}>
                <option value="boys">Boys</option>
                <option value="girls">Girls</option>
              </select>
            </>
          )}

          {kind === "podium" && (
            <>
              <label style={labelStyle}>Podium</label>
              <select style={inputStyle} value={form.podium} onChange={(e) => set("podium", e.target.value)} disabled={Boolean(record.stableId)}>
                <option value="boys">Boys</option>
                <option value="girls">Girls</option>
              </select>
              <label style={labelStyle}>Place</label>
              <select style={inputStyle} value={form.place} onChange={(e) => set("place", e.target.value)} disabled={Boolean(record.stableId)}>
                <option value="gold">🥇 Gold (1st)</option>
                <option value="silver">🥈 Silver (2nd)</option>
                <option value="bronze">🥉 Bronze (3rd)</option>
              </select>
              <label style={labelStyle}>Display name *</label>
              <input style={inputStyle} value={form.name} onChange={(e) => set("name", e.target.value)} />
              {form.podium === "boys" && form.place === "silver" && (
                <>
                  <label style={labelStyle}>First name (for tied-2nd open modal)</label>
                  <input style={inputStyle} value={form.firstName} onChange={(e) => set("firstName", e.target.value)} />
                  <label style={labelStyle}>Tied players</label>
                  {form.tied.map((t, i) => (
                    <div key={i} style={{ display: "flex", gap: "6px", marginBottom: "6px", flexWrap: "wrap" }}>
                      <input style={{ ...inputStyle, flex: "1 1 120px" }} placeholder="Name" value={t.name} onChange={(e) => setTied(i, "name", e.target.value)} />
                      <input style={{ ...inputStyle, flex: "1 1 120px" }} placeholder="Photo URL" value={t.avatar} onChange={(e) => setTied(i, "avatar", e.target.value)} />
                      <input style={{ ...inputStyle, flex: "1 1 140px" }} placeholder="Badge" value={t.badge} onChange={(e) => setTied(i, "badge", e.target.value)} />
                      <button type="button" className="ch-admin-icon-btn" onClick={() => set("tied", form.tied.filter((_, j) => j !== i))}>🗑</button>
                    </div>
                  ))}
                  <button type="button" className="ch-admin-tool-btn" onClick={() => set("tied", [...form.tied, { name: "", avatar: "", badge: "" }])}>＋ Add tied player</button>
                </>
              )}
              <label style={labelStyle}>Stats line (e.g. 3 🥇 | 2 🥈 | 0 🥉)</label>
              <input style={inputStyle} value={form.stats} onChange={(e) => set("stats", e.target.value)} />
              <label style={labelStyle}>Badge (e.g. Grand Champion)</label>
              <input style={inputStyle} value={form.badge} onChange={(e) => set("badge", e.target.value)} />
              <label style={labelStyle}>Photo URL</label>
              <input style={inputStyle} value={form.image} onChange={(e) => set("image", e.target.value)} />
            </>
          )}

          {kind === "highboard_term" && (
            <>
              <label style={labelStyle}>Academic year * (e.g. 2027/2028)</label>
              <input style={inputStyle} value={form.year} onChange={(e) => set("year", e.target.value)} />
              <label style={{ ...labelStyle, display: "flex", alignItems: "center", gap: "8px", textTransform: "none", letterSpacing: 0 }}>
                <input type="checkbox" checked={form.isCurrent} onChange={(e) => set("isCurrent", e.target.checked)} />
                Current administration (supersedes any other current term)
              </label>
              <label style={labelStyle}>Board members</label>
              {form.members.map((m, i) => (
                <div key={i} style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "10px", padding: "10px", marginBottom: "8px" }}>
                  <div style={{ display: "flex", gap: "6px", marginBottom: "6px", flexWrap: "wrap" }}>
                    <input style={{ ...inputStyle, flex: "1 1 130px" }} placeholder="Name" value={m.name} onChange={(e) => setMember(i, "name", e.target.value)} />
                    <input style={{ ...inputStyle, flex: "1 1 130px" }} placeholder="Role (e.g. President)" value={m.role} onChange={(e) => setMember(i, "role", e.target.value)} />
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <input style={{ ...inputStyle, flex: "1 1 110px" }} placeholder="Major" value={m.major} onChange={(e) => setMember(i, "major", e.target.value)} />
                    <input style={{ ...inputStyle, flex: "0 0 80px" }} placeholder="Batch" value={m.batch} onChange={(e) => setMember(i, "batch", e.target.value)} />
                    <input style={{ ...inputStyle, flex: "1 1 130px" }} placeholder="Photo URL" value={m.image} onChange={(e) => setMember(i, "image", e.target.value)} />
                    <button type="button" className="ch-admin-icon-btn" onClick={() => set("members", form.members.filter((_, j) => j !== i))}>🗑</button>
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "6px" }}>
                    <input style={{ ...inputStyle, flex: "1 1 140px" }} placeholder="Registered account email (optional)" value={m.email} onChange={(e) => setMember(i, "email", e.target.value)} />
                    <input style={{ ...inputStyle, flex: "0 0 110px" }} placeholder="Started (e.g. 2026-09)" value={m.startedAt} onChange={(e) => setMember(i, "startedAt", e.target.value)} />
                    <input style={{ ...inputStyle, flex: "0 0 110px" }} placeholder="Ended (optional)" value={m.endedAt} onChange={(e) => setMember(i, "endedAt", e.target.value)} />
                  </div>
                  <input style={{ ...inputStyle, marginTop: "6px" }} placeholder="Note (optional, e.g. Mid-year position change)" value={m.note} onChange={(e) => setMember(i, "note", e.target.value)} />
                </div>
              ))}
              <button type="button" className="ch-admin-tool-btn" onClick={() => set("members", [...form.members, { name: "", role: "", major: "", batch: "", image: "" }])}>＋ Add member</button>
            </>
          )}

          {error && <p style={{ color: "#f87171", fontSize: "0.84rem", margin: "10px 0 0" }}>{error}</p>}
          <div style={{ display: "flex", gap: "10px", marginTop: "16px" }}>
            <button type="button" className="tc-view-timeline-btn" onClick={save} disabled={busy || (kind === "winner" && !form.name.trim()) || (kind === "highboard_term" && !form.year.trim())}>
              {busy ? "Saving…" : "💾 Save record"}
            </button>
            <button type="button" className="ch-admin-tool-btn" onClick={onClose}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Compact admin toolbar for one History tab: every database record is listed
// as an edit chip (with delete) plus an add button. Lives inside the tab render,
// so regular visitors never see it.
function ClubHistoryAdminTools({ title, addLabel, chips, onAdd, onEdit, onDelete }) {
  return (
    <div className="ch-admin-tools glass-panel">
      <div className="ch-admin-tools-head">
        <strong>🛠️ {title}</strong>
        <button type="button" className="ch-admin-tool-btn" onClick={onAdd}>{addLabel}</button>
      </div>
      <div className="ch-admin-tools-grid">
        {chips.map((chip) => (
          <span key={chip.stableId || chip.label} className="ch-admin-chip">
            <button type="button" className="ch-admin-chip-btn" onClick={() => onEdit(chip.record)} title={chip.label}>
              ✏️ {chip.label}
            </button>
            {chip.deletable !== false && (
              <button type="button" className="ch-admin-chip-del" onClick={() => onDelete(chip.stableId)} aria-label={`Delete ${chip.label}`}>🗑</button>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function EventHistory() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  const [pastEvents, setPastEvents] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("events"); // "events", "halloffame", or "highboard"
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all"); // "all", "tournament", "exhibition", "training", "online"
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEventModal, setSelectedEventModal] = useState(null);
  const [selectedPlayerModal, setSelectedPlayerModal] = useState(null);
  const [highboardYearFilter, setHighboardYearFilter] = useState("all");
  const [registeredUsers, setRegisteredUsers] = useState([]);
  // The club's CCL seasons: the same records, and the same card, as the CCL page.
  const [cclSeasons, setCclSeasons] = useState([]);

  // Club history (Hall of Fame & Winners + High Board History) comes only from
  // the database through /api/club-history. There is no static fallback
  // content: an empty answer renders an empty section.
  const [dbWinners, setDbWinners] = useState([]);
  const [dbPodiumBoys, setDbPodiumBoys] = useState(null);
  const [dbPodiumGirls, setDbPodiumGirls] = useState(null);
  const [highboardHistory, setHighboardHistory] = useState([]);
  // 'loading' while the request is in flight, then 'live' (the database
  // answered) or 'error' (the request failed and the sections stay empty).
  const [clubHistoryStatus, setClubHistoryStatus] = useState("loading");
  const [recordModal, setRecordModal] = useState(null); // {kind, record, ...}

  const fetchClubHistory = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/club-history`);
      if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
      const data = await res.json();
      setDbWinners(Array.isArray(data.winners) ? data.winners : []);
      setDbPodiumBoys(data.podiumBoys && Object.keys(data.podiumBoys).length > 0 ? data.podiumBoys : null);
      setDbPodiumGirls(data.podiumGirls && Object.keys(data.podiumGirls).length > 0 ? data.podiumGirls : null);
      setHighboardHistory(
        Array.isArray(data.highboard)
          ? data.highboard.map((t) => ({
              _id: t._id,
              stableId: t.stableId,
              year: t.year,
              isCurrent: Boolean(t.isCurrent),
              members: Array.isArray(t.members) ? t.members : []
            }))
          : []
      );
      setClubHistoryStatus("live");
    } catch (err) {
      console.warn("Could not load club history from the database:", err);
      setClubHistoryStatus("error");
    }
  };

  useEffect(() => {
    fetchClubHistory();
  }, []);

  // --- Admin: club-history record management ------------------------------
  const openRecordModal = (kind, record = {}) => setRecordModal({ kind, record });

  const deleteClubRecord = async (stableId) => {
    if (!stableId || !window.confirm("Delete this record permanently from the database?")) return;
    try {
      const token = localStorage.getItem("adminToken");
      const res = await fetch(`${API_BASE}/api/club-history/${encodeURIComponent(stableId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to delete record.");
      await fetchClubHistory();
    } catch (err) {
      alert(err.message || "Failed to delete record.");
    }
  };
  
  const userRole = localStorage.getItem("userRole") || "member";
  const isLoggedIn = !!localStorage.getItem("adminToken");
  const isStaff = isLoggedIn && (userRole === "admin" || userRole === "oc");
  const isAdmin = isLoggedIn && userRole === "admin";
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const handleUploadEventPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file || !selectedEventModal) return;

    setIsUploadingPhoto(true);
    try {
      const base64Data = await compressImage(file, 900, 600, 0.8);
      const token = localStorage.getItem("adminToken");

      const isPuzzleEvent = selectedEventModal.sourceType === "puzzle";
      const isMongoId = selectedEventModal._id && !selectedEventModal._id.startsWith("hist-") && !isPuzzleEvent;

      if (isMongoId) {
        await safeFetchJson(`${API_BASE}/api/tournaments/${selectedEventModal._id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ image: base64Data })
        });
      } else if (isPuzzleEvent && selectedEventModal.puzzleTournamentId) {
        await safeFetchJson(`${API_BASE}/api/puzzle-tournaments/${selectedEventModal.puzzleTournamentId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ image: base64Data })
        });
      }

      // Update state locally for instant UI reflection
      setSelectedEventModal((prev) => (prev ? { ...prev, image: base64Data } : null));
      setPastEvents((prev) =>
        prev.map((ev) => (ev._id === selectedEventModal._id ? { ...ev, image: base64Data } : ev))
      );
      alert("Tournament photo updated successfully!");
    } catch (err) {
      console.error("Failed to upload tournament photo:", err);
      alert(err.message || "Failed to upload photo. Please try again.");
    } finally {
      setIsUploadingPhoto(false);
      e.target.value = "";
    }
  };

  // Check URL query params for active tab (e.g. ?tab=halloffame)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    if (tabParam && ["events", "halloffame", "highboard"].includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, []);

  // Avatar mapping pointing directly to photos in /Winners/ and highboard directories
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const avatarMap = {
    // Winners folder mappings
    "Abdelrahman Mohamed": "/Winners/AbdelrahmanMohamed.png",
    "Abdelrahman Mane3": "/Winners/AbdelrahmanMane3.png",
    "Abdelrahman Manee3": "/Winners/AbdelrahmanMane3.png",
    "Abdelwahab Hamdi": "/Winners/AbdelwahabHamdi.jpg",
    "Ahmed Elkodariy": "/Winners/AhmedElkodariy.PNG",
    "Bosy Ayman": "/Winners/BosyAyman.png",
    "Haneen Yasser": "/Winners/HaneenYasser.png",
    "Hanen Yasser": "/Winners/HaneenYasser.png",
    "Mazen Allam": "/Winners/MazenAllam.png",
    "Mazen Ayman": "/Winners/MazenAyman.jpg",
    "Mohamed Eslam": "/Winners/MohamedEslam.png",
    "Mohamed Ezz": "/Winners/MohamedEzz.jpg",
    "Mohamed Ahmed Ezz": "/Winners/MohamedEzz.jpg",
    "Omar Ezz": "/Winners/OmarEzz.jpg",
    "Omar Hafez": "/Winners/OmarHafez.jpeg",
    "Raphael Robier": "/Winners/RaphaelRobier.png",
    "Youssef Yasser": "/Winners/YoussefYasser.jpg",
    "Ahmed Emad": "/Winners/AhmedEmad.png",
    "Amr Khaled": "/Winners/AmrKhaled.jpg",
    "Noureldin Mohamed": "/Winners/NourEldinMohamed.jpg",
    "Nour Eldin Mohamed": "/Winners/NourEldinMohamed.jpg",
    "Noureldin Newer": "/Winners/NourEldinNewer.png",
    "Nour Eldin Newer": "/Winners/NourEldinNewer.png",
    "NourEldin Newer": "/Winners/NourEldinNewer.png",
    "Knights": "/Teams/25/Knights.png",
    "Gambling": "/Teams/25/Gambling.png",
    "Epsilon": "/Teams/25/Epsilon.png",

    // Leadership & past board members
    "Mohamed Adel": "/Images/highboard/20-21/MohamedAdel.png",
    "Muhammed Alaa Eldin": "/Images/highboard/20-21/MuhammedAlaaEldin.jpg",
    "Aya Nageh": "/Images/highboard/20-21/AyaNageh.png",
    "Mohamed Ebrahim": "/Images/highboard/22-23/MohamedEbrahim.jpg",
    "Ahmed Fateen": "/Images/highboard/22-23/AhmedFateen.png",
    "Thomas Emad": "/Images/highboard/23-24/ThomasEmad.png",
    "Elaf Ahmed": "/Images/highboard/23-24/ElafAhmed.jpg",
    "Amira Elhussainy": "/Images/highboard/23-24/AmiraElhussainy.jpg",
    "Amr Yasser": "/Images/highboard/24-25/AmrYasser.png",
    "Momen Mahmoud": "/Images/highboard/24-25/Momen.png",
    "Momen": "/Images/highboard/24-25/Momen.png",
    "Adham Elawady": "/Images/highboard/24-25/Adham.png",
    "Adham": "/Images/highboard/24-25/Adham.png",
    "Alaa Ibrahim": "/Images/highboard/24-25/Alaa.png",
    "Alaa": "/Images/highboard/24-25/Alaa.png",
    "Aml Ali": "/Images/highboard/24-25/Aml.png",
    "Aml": "/Images/highboard/24-25/Aml.png",
    "Rana Ahmed": "/Images/highboard/24-25/Rana.jpg"
  };

  // Highboard history comes only from the database (see /api/club-history).

  // Helper to parse highlight strings into rich format (emoji, role, name)
  const parseHighlight = (highlightText) => {
    const match = highlightText.match(/(🥇|🥈|🥉|🏅|🏆|🎯|♟️|👥|👑)\s*([^:]+):\s*(.*)/);
    if (match) {
      const emoji = match[1];
      const role = match[2].trim();
      const name = match[3].trim();
      return { emoji, role, name, isPlacement: true };
    }
    
    const simpleMatch = highlightText.match(/(🥇|🥈|🥉|🏅|🏆|🎯|♟️|👥|👑)\s*(.*)/);
    if (simpleMatch) {
      return { emoji: simpleMatch[1], role: "", name: simpleMatch[2].trim(), isPlacement: false };
    }
    
    return { emoji: "♟️", role: "", name: highlightText.trim(), isPlacement: false };
  };

  // Helper to format image URLs safely (handling local assets & backend uploads)
  const getImageUrl = (imgSrc) => {
    if (!imgSrc) return "/Icons/unknown.png";
    if (imgSrc.startsWith("http://") || imgSrc.startsWith("https://")) {
      return imgSrc;
    }
    // The cacheable image routes are server paths, so they need the API origin in dev.
    if (imgSrc.startsWith("/api/")) {
      return `${API_BASE}${imgSrc}`;
    }
    if (imgSrc.startsWith("/uploads") || imgSrc.startsWith("uploads")) {
      const cleanPath = imgSrc.startsWith("/") ? imgSrc : `/${imgSrc}`;
      return `${API_BASE}${cleanPath}`;
    }
    return imgSrc;
  };

  // Helper for image fallback to prevent broken UI icons
  const handleImageError = (e) => {
    e.target.onerror = null;
    e.target.src = "/Icons/unknown.png";
  };

  const getHistoricalPlayerAvatar = (name, email) => {
    const cleanName = (name || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
    const normalizedName = cleanName.toLowerCase();
    const normalizedEmail = (email || "").trim().toLowerCase();
    // Shared matcher (exact/substring name, explicit link, known aliases) so
    // registered display variants like "Farah Ahmed 202500990" still resolve.
    const registeredUser = registeredUsers.find((user) =>
      (normalizedEmail && user.email?.toLowerCase() === normalizedEmail) ||
      (normalizedName && matchUserToHistoricalPlayer(user, cleanName))
    );
    return getImageUrl(resolveMemberAvatar(registeredUser, avatarMap[cleanName] || "/Icons/unknown.png"));
  };

  // Helper to trigger rich player trading card modal
  const openPlayerModal = (playerName, extraData = {}) => {
    if (!playerName || playerName.toLowerCase() === "unknown") return;
    const cleanName = playerName.trim().replace(/\(.*\)/, "").trim();
    if (!cleanName) return;

    const statsData = sortedPlayers.find((s) => s.name.toLowerCase() === cleanName.toLowerCase());
    const champData = championsGallery.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());

    const avatar =
      extraData.avatar ||
      (statsData && statsData.avatar) ||
      avatarMap[cleanName] ||
      (champData && champData.image) ||
      "/Icons/unknown.png";

    // Build comprehensive, deduplicated honors list:
    let honorsList = [];
    if (statsData && statsData.titles && statsData.titles.length > 0) {
      honorsList = [...statsData.titles];
    } else if (champData && champData.trophies) {
      honorsList = champData.trophies.split("•").map((s) => s.trim()).filter(Boolean);
    } else if (champData && champData.desc) {
      honorsList = champData.desc
        .split("•")
        .map((s) => s.trim())
        .filter((s) => s && (s.includes("🥇") || s.includes("🥈") || s.includes("🥉") || s.includes("🏅") || s.includes("🏆") || s.includes("👑")));
    } else if (extraData.titles) {
      honorsList = Array.isArray(extraData.titles) ? extraData.titles : [extraData.titles];
    }

    // Deduplicate honors list strictly
    honorsList = Array.from(new Set(honorsList.map((h) => h.trim()))).filter(Boolean);

    const playerData = {
      name: cleanName,
      score: statsData ? statsData.score : (extraData.score || 0),
      gold: statsData ? statsData.gold : (extraData.gold || 0),
      silver: statsData ? statsData.silver : (extraData.silver || 0),
      bronze: statsData ? statsData.bronze : (extraData.bronze || 0),
      titles: honorsList,
      role: extraData.role || (champData ? champData.role : (statsData ? statsData.badge : "")),
      desc: extraData.desc || (champData ? champData.trophies : ""),
      major: extraData.major || "",
      batch: extraData.batch || "",
      avatar: avatar
    };

    setSelectedPlayerModal(playerData);
  };

  // State for Podium Category Selection: 'both', 'boys', 'girls'
  const [podiumCategory, setPodiumCategory] = useState("both");

  const { sortedPlayers, championsGallery, boysPodium, girlsPodium } = useMemo(() => {
    const playerScores = {};
    const eventsToProcess = pastEvents && pastEvents.length > 0 ? pastEvents : defaultHistoricalEvents;

    eventsToProcess.forEach((t) => {
      if (t.playersList) {
        t.playersList.forEach((p) => {
          if (!p.name) return;
          const colonIdx = p.name.indexOf(":");
          if (colonIdx !== -1) {
            const placeStr = p.name.substring(0, colonIdx).trim();
            const namesStr = p.name.substring(colonIdx + 1).trim();

            const rawNames = namesStr.split(",");
            rawNames.forEach((rawName) => {
              const clean = rawName.trim().replace(/\(.*\)/, "").trim();
              if (
                !clean ||
                clean.toLowerCase() === "unknown" ||
                clean.toLowerCase().includes("team") ||
                clean.toLowerCase().includes("representatives") ||
                clean.toLowerCase().includes("participants") ||
                clean.toLowerCase().includes("challengers") ||
                clean.toLowerCase().includes("champion")
              ) {
                return;
              }

              if (!playerScores[clean]) {
                playerScores[clean] = { score: 0, gold: 0, silver: 0, bronze: 0, eventsCount: 0, titles: [] };
              }

              playerScores[clean].eventsCount += 1;

              const lowerPlace = placeStr.toLowerCase();
              if (placeStr.includes("🥇") || lowerPlace.includes("1st") || lowerPlace.includes("champion")) {
                playerScores[clean].score += 3;
                playerScores[clean].gold += 1;
                playerScores[clean].titles.push(`🥇 ${t.title} (Champion)`);
              } else if (placeStr.includes("🥈") || lowerPlace.includes("2nd") || lowerPlace.includes("runner-up")) {
                playerScores[clean].score += 2;
                playerScores[clean].silver += 1;
                playerScores[clean].titles.push(`🥈 ${t.title} (Runner-up)`);
              } else if (placeStr.includes("🥉") || lowerPlace.includes("3rd")) {
                playerScores[clean].score += 1;
                playerScores[clean].bronze += 1;
                playerScores[clean].titles.push(`🥉 ${t.title} (3rd Place)`);
              } else if (placeStr.includes("🏅") || lowerPlace.includes("4th") || lowerPlace.includes("5th") || lowerPlace.includes("6th") || lowerPlace.includes("7th") || lowerPlace.includes("8th")) {
                playerScores[clean].score += 1;
                const cleanRank = placeStr
                  .replace(/[^\w\s\d]/g, "")
                  .replace(/Boys/gi, "")
                  .replace(/Girls/gi, "")
                  .replace(/Category/gi, "")
                  .trim();
                playerScores[clean].titles.push(`🏅 ${t.title}${cleanRank ? ` (${cleanRank})` : ""}`);
              }
            });
          }
        });
      }
    });

    const sorted = Object.keys(playerScores)
      .map((name) => {
        const stats = `${playerScores[name].gold} 🥇 | ${playerScores[name].silver} 🥈 | ${playerScores[name].bronze} 🥉`;
        return {
          name,
          score: playerScores[name].score,
          gold: playerScores[name].gold,
          silver: playerScores[name].silver,
          bronze: playerScores[name].bronze,
          stats,
          titles: playerScores[name].titles,
          avatar: avatarMap[name] || "/Icons/unknown.png"
        };
      })
      .sort((a, b) => b.score - a.score || b.gold - a.gold);

    // Podiums and the champions gallery come straight from the database
    // (Hall of Fame & Winners). Nothing is merged with static content, so a
    // slot deleted in the admin tools simply disappears.
    const boysPodium = withPodiumSlots(dbPodiumBoys);
    const girlsPodium = withPodiumSlots(dbPodiumGirls);
    const championsGallery = dbWinners || [];
    return { sortedPlayers: sorted, championsGallery, boysPodium, girlsPodium };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avatarMap, defaultHistoricalEvents, pastEvents, dbWinners, dbPodiumBoys, dbPodiumGirls]);

  // Tournament champions and puzzle challenge winners are two different
  // competitions, so the gallery renders one group per kind of winner.
  const championGroups = championGroupsFrom(championsGallery);

  // A finished CCL season is part of the club's history, so it is shown here too. The records
  // come from the same endpoint the CCL page reads, and the card is the same component, so the
  // two pages cannot drift apart. A failure here leaves the section out and nothing else changes.
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/ccl/board`);
        if (!res.ok) return;
        const data = await res.json();
        if (live && Array.isArray(data?.pastSeasons)) setCclSeasons(data.pastSeasons);
      } catch (err) {
        console.warn("Could not load the CCL seasons for history:", err);
      }
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    fetchEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchEvents = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/tournaments`);
      let combined = [...defaultHistoricalEvents];
      let completedPuzzleEvents = [];
      if (res.ok) {
        const data = await res.json();
        combined = mergeCompletedTournamentHistory(defaultHistoricalEvents, data, (t, matchingDefault) => {
          // 1. Build rich podium/winner entries from MongoDB podium or winner
          const podiumEntries = [];
          if (Array.isArray(t.podium) && t.podium.length > 0) {
            t.podium
              .filter((item) => item && item.name)
              .sort((a, b) => (a.place || 1) - (b.place || 1))
              .forEach((item) => {
                const placeEmoji = item.place === 1 ? "🥇" : item.place === 2 ? "🥈" : item.place === 3 ? "🥉" : "🏅";
                const placeTitle = item.place === 1 ? "1st Place (Champion)" : item.place === 2 ? "2nd Place (Runner-up)" : item.place === 3 ? "3rd Place" : `${item.place}th Place`;
                const ptsText = (item.points !== undefined && item.points !== null && item.points !== "") ? ` (${item.points} pts)` : "";
                podiumEntries.push({
                  name: `${placeEmoji} ${placeTitle}: ${item.name}${ptsText}`,
                  email: item.email || ""
                });
              });
          } else if (t.winner) {
            // A knockout never fills `podium`, so its places come from the bracket - champion,
            // runner-up and third, the same rule the celebration card and the standings use.
            const bracketPodium = isKnockoutTournament(t.type) ? podiumFromTournament(t) : null;
            podiumEntries.push({
              name: `🥇 1st Place (Champion): ${t.winner}`,
              email: ""
            });
            if (bracketPodium && bracketPodium.runnerUp && bracketPodium.runnerUp.name) {
              podiumEntries.push({ name: `🥈 2nd Place (Runner-up): ${bracketPodium.runnerUp.name}`, email: "" });
            }
            if (bracketPodium && bracketPodium.thirdPlace && bracketPodium.thirdPlace.name) {
              podiumEntries.push({ name: `🥉 3rd Place: ${bracketPodium.thirdPlace.name}`, email: "" });
            }
          }

          // 2. Check if matchingDefault has curated historical winners/placements
          const defaultHasMedals = matchingDefault && matchingDefault.playersList && matchingDefault.playersList.some(
            (p) => p && p.name && p.name.match(/(🥇|🥈|🥉|🏅|🏆|👑)/)
          );

          // 3. Determine the best combined playersList:
          let finalPlayersList = [];

          if (podiumEntries.length > 0) {
            finalPlayersList = [...podiumEntries];
            const winnerNames = new Set(
              podiumEntries.map((e) => {
                const colonIdx = e.name.indexOf(":");
                const n = colonIdx !== -1 ? e.name.substring(colonIdx + 1).trim() : e.name;
                return n.replace(/\(.*?\)/g, "").trim().toLowerCase();
              })
            );

            const sourceList = (t.playersList && t.playersList.length > 0)
              ? t.playersList
              : (matchingDefault ? matchingDefault.playersList : []);

            sourceList.forEach((p) => {
              if (!p || !p.name) return;
              const cleanName = p.name.replace(/(🥇|🥈|🥉|🏅|🏆|👑|🎯|♟️|👥)\s*([^:]+:)?/g, "").replace(/\(.*?\)/g, "").trim().toLowerCase();
              if (!winnerNames.has(cleanName) && !p.name.match(/(🥇|🥈|🥉|🏅|🏆|👑)/)) {
                finalPlayersList.push(p);
              }
            });
          } else if (defaultHasMedals) {
            finalPlayersList = [...matchingDefault.playersList];
            if (t.playersList && t.playersList.length > 0) {
              const existingNames = new Set(
                finalPlayersList.map((p) => (p.name || "").toLowerCase().replace(/[^a-z0-9]/g, ""))
              );
              t.playersList.forEach((p) => {
                if (!p || !p.name) return;
                const clean = p.name.toLowerCase().replace(/[^a-z0-9]/g, "");
                if (!existingNames.has(clean)) {
                  finalPlayersList.push(p);
                }
              });
            }
          } else if (t.playersList && t.playersList.length > 0) {
            finalPlayersList = t.playersList;
          } else if (matchingDefault && matchingDefault.playersList) {
            finalPlayersList = matchingDefault.playersList;
          }

          return {
            ...matchingDefault,
            ...t,
            category: "tournament",
            // The API ships the photo as imageUrl (the bytes live behind a cacheable
            // route); reading only image left every refreshed card and modal blank.
            image: t.imageUrl || t.image || (matchingDefault ? matchingDefault.image : null),
            description: t.description || (matchingDefault ? matchingDefault.description : ""),
            playersList: finalPlayersList
          };
        });
      }

      try {
        const puzzleRes = await fetch(`${API_BASE}/api/puzzle-tournaments`);
        if (puzzleRes.ok) {
          const puzzleData = await puzzleRes.json();
          const now = new Date();
          completedPuzzleEvents = (Array.isArray(puzzleData) ? puzzleData : [])
            .filter((puzzle) => {
              if (!puzzle.endDate) return false;
              const endDate = new Date(`${puzzle.endDate}T${puzzle.endTime || "23:59"}:59`);
              return !Number.isNaN(endDate.getTime()) && endDate < now;
            })
            .map((puzzle) => {
              const rankedPlayers = [...(puzzle.leaderboard || [])]
                .sort((a, b) => (b.score || 0) - (a.score || 0));
              return {
                _id: `puzzle-${puzzle._id}`,
                sourceType: "puzzle",
                puzzleTournamentId: puzzle._id,
                title: puzzle.title,
                type: "Puzzle Tactics Arena",
                category: "training",
                startDate: puzzle.startDate,
                endDate: puzzle.endDate,
                location: "ZC Chess Club Online Arena",
                image: puzzle.imageUrl || puzzle.image || "/Images/Tournaments/2025-2026/PuzzleChallenge.jpg",
                description: `${puzzle.title} completed with ${rankedPlayers.length} participating tactician${rankedPlayers.length === 1 ? "" : "s"}.`,
                playersList: rankedPlayers.map((player, index) => ({
                  email: player.email,
                  name: `${index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : `#${index + 1}`} ${player.name} (${player.score || 0} pts, ${player.solvedCount || 0} solved)`
                }))
              };
            });
        }
      } catch (puzzleErr) {
        console.warn("Could not load completed puzzle arenas for history:", puzzleErr);
      }

      combined = [...combined, ...completedPuzzleEvents];

      combined.sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
      setPastEvents(combined);

      // Fetch registered users to link historical players with live profiles
      try {
        const uRes = await fetch(`${API_BASE}/api/users`);
        if (uRes.ok) {
          const uData = await uRes.json();
          setRegisteredUsers(Array.isArray(uData) ? uData : []);
        }
      } catch (uErr) {
        console.warn("Could not fetch registered users in history:", uErr);
      }
    } catch (err) {
      console.error("Failed to fetch events for history:", err);
      setPastEvents(defaultHistoricalEvents);
    } finally {
      setIsLoading(false);
    }
  };

  // A CCL season is part of the club's history, so it is a card in the timeline like any other
  // event - built from the season record itself, so a season added in the admin panel appears here
  // with no extra work. It carries the whole record, which is what the card opens to.
  const seasonEvents = useMemo(() => (cclSeasons || []).map((season) => {
    const record = season.result || {};
    // The team the season is about, where it placed and the division it played in - the same three
    // things the season's card prints. A match result is not one of them, so it stays unsaid here.
    const onlyTeam = (season.teams || []).length === 1 ? season.teams[0] : null;
    const placement = onlyTeam?.placement || record.placement;
    const division = onlyTeam?.division ?? record.division ?? null;
    const line = [onlyTeam?.name, placement, division ? `Division ${division}` : ""]
      .filter(Boolean)
      .join(" · ");
    // A season without dates still belongs in its year: Fall 2026 ran from September.
    const derived = /^\s*(fall|spring|summer|winter)?\s*(\d{4})/i.exec(season.name || "");
    const year = season.dates?.startsOn?.slice(0, 4) || (derived ? derived[2] : "");
    const seasonWord = /spring/i.test(season.name || "") ? "02" : /summer/i.test(season.name || "") ? "06" : "09";
    const startDate = season.dates?.startsOn || (year ? `${year}-${seasonWord}-01` : "");
    return {
      _id: `ccl-season-${season.name}`,
      sourceType: "ccl-season",
      category: "ccl",
      type: "Collegiate League",
      title: `${season.name} · Collegiate Chess League`,
      startDate,
      endDate: season.dates?.endsOn || "",
      location: "Chess.com Collegiate Chess League",
      image: season.resultPicture?.url || season.banner?.url || "",
      description: line || "The club's Collegiate Chess League season.",
      playersList: [],
      season
    };
  }), [cclSeasons]);

  // Everything the timeline shows: the events the page already had, plus one card per CCL season.
  const allEvents = useMemo(() => {
    const merged = [...pastEvents, ...seasonEvents];
    return merged.sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
  }, [pastEvents, seasonEvents]);

  // Filter events by category and search query
  const filteredEventsList = allEvents.filter((event) => {
    const matchesCategory =
      categoryFilter === "all" || (event.category || "").toLowerCase() === categoryFilter.toLowerCase();
    const matchesSearch =
      !searchQuery.trim() ||
      event.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (event.location && event.location.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (event.description && event.description.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (event.playersList &&
        event.playersList.some((p) => p.name.toLowerCase().includes(searchQuery.toLowerCase())));
    return matchesCategory && matchesSearch;
  });

  // Group events by year
  const groupedEvents = {};
  filteredEventsList.forEach((event) => {
    const d = new Date(event.startDate);
    const parsedYear = d && !isNaN(d.getFullYear()) ? d.getFullYear() : null;
    const fallbackYear = event.startDate ? String(event.startDate).substring(0, 4) : "Unknown Year";
    const year = parsedYear || (isNaN(Number(fallbackYear)) ? "Unknown Year" : fallbackYear);

    if (!groupedEvents[year]) {
      groupedEvents[year] = [];
    }
    groupedEvents[year].push(event);
  });

  const years = Object.keys(groupedEvents).sort((a, b) => b - a);
  const tournamentCount = (allEvents.length > 0 ? allEvents : defaultHistoricalEvents)
    .filter((event) => event.category === "tournament").length;

  let globalItemCounter = 0;

  return (
    <div className="history-page">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />

      <main className="history-content">
        {/* Hero Section */}
        <section className="history-hero-section">
          <div className="history-badge">
            <span className="badge-icon">👑</span> ZC Chess Club Archives & Legacy
          </div>
          <h1 className="history-main-title site-page-title">
            Club History & <span className="gold-gradient-text">Hall of Fame</span>
          </h1>
          <p className="history-subtitle">
            Relive the greatest moments in Zewail City Chess Club history — from high-stakes campus championships and
            Grandmaster simultaneous exhibitions to inter-university triumphs and leadership milestones.
          </p>

          {/* Key Accomplishment Stats Bar */}
          <div className="history-stats-bar">
            <div className="stat-box">
              <div className="stat-icon-wrap">🥇</div>
              <div className="stat-info">
                <span className="stat-number">1st Place</span>
                <span className="stat-label">Inter-Uni Girls (AAST & Nile)</span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-icon-wrap">🏆</div>
              <div className="stat-info">
                <span className="stat-number">{tournamentCount}</span>
                <span className="stat-label">Campus Tournaments</span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-icon-wrap">👑</div>
              <div className="stat-info">
                <span className="stat-number">2 GM</span>
                <span className="stat-label">Grandmaster Simuls</span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-icon-wrap">♟</div>
              <div className="stat-info">
                <span className="stat-number">300+</span>
                <span className="stat-label">ZC Competitors</span>
              </div>
            </div>
          </div>
        </section>

        {/* 📱 2-Level Mobile History Navigation + Desktop Tabs */}
        {(() => {
          const historyNavItems = [
            {
              id: "events",
              label: "Tournament Timeline",
              icon: "🏆",
              desc: "Chronological milestone events, archives, and past tournaments",
              badge: allEvents.length > 0 ? allEvents.length : null
            },
            {
              id: "halloffame",
              label: "Hall of Fame & Winners",
              icon: "🥇",
              desc: "All-time campus champions, tournament podiums, and winners gallery",
              badge: null
            },
            {
              id: "highboard",
              label: "High Board History",
              icon: "👑",
              desc: "Club executive leadership, presidents, and committee heads",
              badge: null
            }
          ];

          const currentNav = historyNavItems.find(item => item.id === activeTab) || historyNavItems[0];

          return (
            <>
              {/* Level 1: Compact Header Trigger */}
              <div className="history-mobile-nav-wrapper">
                <button
                  type="button"
                  className="history-mobile-nav-trigger"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open History Sections Menu"
                  aria-expanded={mobileMenuOpen}
                >
                  <div className="history-mobile-nav-left">
                    <span className="history-mobile-nav-menu-icon">☰</span>
                    <span className="history-mobile-nav-active-icon">{currentNav.icon}</span>
                    <div className="history-mobile-nav-text">
                      <span className="history-mobile-nav-section-label">Active Chronicle</span>
                      <span className="history-mobile-nav-active-title">
                        {currentNav.label}
                        {currentNav.badge !== null && currentNav.badge !== undefined && (
                          <span className="history-mobile-nav-badge">{currentNav.badge}</span>
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="history-mobile-nav-right">
                    <span className="history-mobile-nav-switch-hint">Switch</span>
                    <span className="history-mobile-nav-arrow">›</span>
                  </div>
                </button>
              </div>

              {/* Level 2: Mobile Bottom-Sheet Drawer */}
              {mobileMenuOpen && (
                <div className="history-mobile-menu-overlay" onClick={() => setMobileMenuOpen(false)}>
                  <div 
                    className="history-mobile-menu-drawer"
                    onClick={(e) => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                  >
                    <div className="history-mobile-menu-header">
                      <div className="history-mobile-menu-title-row">
                        <span className="history-menu-icon">📜</span>
                        <h3>History & Legacy Archives</h3>
                      </div>
                      <button
                        type="button"
                        className="history-mobile-menu-close"
                        onClick={() => setMobileMenuOpen(false)}
                        aria-label="Close menu"
                      >
                        ✕
                      </button>
                    </div>
                    
                    <p className="history-mobile-menu-subtitle">
                      Select a legacy archive to explore:
                    </p>

                    <div className="history-mobile-menu-list">
                      {historyNavItems.map((item) => {
                        const isActive = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`history-mobile-menu-item ${isActive ? "active-item" : ""}`}
                            onClick={() => {
                              setActiveTab(item.id);
                              setMobileMenuOpen(false);
                            }}
                          >
                            <div className="history-item-status-icon">
                              {isActive ? "✓" : ""}
                            </div>
                            <span className="history-item-icon">{item.icon}</span>
                            <div className="history-item-content">
                              <div className="history-item-title-row">
                                <span className="history-item-title">{item.label}</span>
                                {item.badge !== null && item.badge !== undefined && (
                                  <span className={`history-item-badge ${isActive ? "active-badge" : ""}`}>
                                    {item.badge}
                                  </span>
                                )}
                              </div>
                              <span className="history-item-desc">{item.desc}</span>
                            </div>
                            <span className="history-item-arrow">›</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Desktop Tabs (>= 768px) */}
              <nav className="history-nav-tabs history-desktop-nav-tabs" aria-label="History Categories">
                <button
                  className={`history-tab-btn ${activeTab === "events" ? "active" : ""}`}
                  onClick={() => setActiveTab("events")}
                >
                  <span className="tab-icon">🏆</span>
                  <span className="tab-text">Tournament Timeline</span>
                </button>
                <button
                  className={`history-tab-btn ${activeTab === "halloffame" ? "active" : ""}`}
                  onClick={() => setActiveTab("halloffame")}
                >
                  <span className="tab-icon">🥇</span>
                  <span className="tab-text">Hall of Fame & Winners</span>
                </button>
                <button
                  className={`history-tab-btn ${activeTab === "highboard" ? "active" : ""}`}
                  onClick={() => setActiveTab("highboard")}
                >
                  <span className="tab-icon">👑</span>
                  <span className="tab-text">High Board History</span>
                </button>
              </nav>
            </>
          );
        })()}

        {/* ==============================
            TAB 1: TOURNAMENTS & TIMELINE
        ============================== */}
        {activeTab === "events" && (
          <div className="tab-events-view">
            {/* Search & Filter Bar */}
            <div className="history-filter-controls">
              <div className="history-search-wrapper">
                <span className="search-icon">🔍</span>
                <input
                  type="text"
                  placeholder="Search tournaments, winners, venues..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="history-search-input"
                />
                {searchQuery && (
                  <button className="search-clear-btn" onClick={() => setSearchQuery("")}>
                    ✕
                  </button>
                )}
              </div>

              <div className="category-filter-bar">
                <button
                  className={`filter-chip ${categoryFilter === "all" ? "active" : ""}`}
                  onClick={() => setCategoryFilter("all")}
                >
                  🌟 All Events ({allEvents.length})
                </button>
                <button
                  className={`filter-chip ${categoryFilter === "tournament" ? "active" : ""}`}
                  onClick={() => setCategoryFilter("tournament")}
                >
                  🏆 Tournaments
                </button>
                <button
                  className={`filter-chip ${categoryFilter === "exhibition" ? "active" : ""}`}
                  onClick={() => setCategoryFilter("exhibition")}
                >
                  👑 GM Exhibitions
                </button>
                <button
                  className={`filter-chip ${categoryFilter === "training" ? "active" : ""}`}
                  onClick={() => setCategoryFilter("training")}
                >
                  🎓 Tactics & Arenas
                </button>
                <button
                  className={`filter-chip ${categoryFilter === "ccl" ? "active" : ""}`}
                  onClick={() => setCategoryFilter("ccl")}
                >
                  ♟️ Collegiate League
                </button>
              </div>
            </div>

            {isLoading ? (
              <HistoryArchiveSkeleton count={4} />
            ) : years.length === 0 ? (
              <div className="history-empty-state">
                <span className="empty-icon">♟️</span>
                <h3>No tournaments found</h3>
                <p>Try clearing your search query or switching the category filter.</p>
                <button
                  className="reset-filter-btn"
                  onClick={() => {
                    setCategoryFilter("all");
                    setSearchQuery("");
                  }}
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <>
                {years.length > 1 && (
                  <div className="timeline-year-jump-bar">
                    <span className="year-jump-label">Jump to Season:</span>
                    <div className="year-jump-pills">
                      {years.map((yr) => (
                        <button
                          key={yr}
                          className="year-jump-pill"
                          onClick={() => {
                            const el = document.getElementById(`season-${yr.replace(/[^a-zA-Z0-9]/g, "-")}`);
                            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                          }}
                        >
                          📅 {yr}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="timeline-container">
                  {years.map((year, yearIndex) => (
                    <div
                      key={yearIndex}
                      id={`season-${year.replace(/[^a-zA-Z0-9]/g, "-")}`}
                      className="timeline-year-section"
                    >
                      <div className="timeline-year-marker">
                        <div className="year-badge">
                          <span>📅</span> Season {year}
                        </div>
                      </div>

                      <div className="timeline-events-grid">
                      {groupedEvents[year].map((event, eventIndex) => {
                        const isLeft = globalItemCounter % 2 === 0;
                        globalItemCounter++;

                        return (
                          <ScrollReveal key={event._id || eventIndex}>
                            <div className={`timeline-item ${isLeft ? "left" : "right"}`}>
                              <div className="timeline-dot">
                                <div className="dot-inner"></div>
                              </div>
                              <article
                                className="timeline-card glass-panel"
                                onClick={() => setSelectedEventModal(event)}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => e.key === "Enter" && setSelectedEventModal(event)}
                              >
                                <div
                                  className={`card-image-banner ${
                                    !getImageUrl(event.image) ? "fallback-banner" : ""
                                  }`}
                                >
                                  {getImageUrl(event.image) && (
                                    <img
                                      src={getImageUrl(event.image)}
                                      alt={event.title}
                                      loading="lazy"
                                      onError={(e) => {
                                        e.target.onerror = null;
                                        e.target.parentNode.classList.add("fallback-banner");
                                        e.target.style.display = "none";
                                      }}
                                    />
                                  )}
                                  <div className="banner-overlay-badge">{event.type}</div>
                                </div>

                                <div className="card-body-content">
                                  <div className="card-header-group">
                                    <h3 className="card-event-title">{event.title}</h3>
                                    <div className="card-meta-tags">
                                      <span className="card-tag-date">
                                        <span className="meta-icon">📅</span> {event.startDate}
                                      </span>
                                      <span className="card-tag-location">
                                        <span className="meta-icon">📍</span> {event.location}
                                      </span>
                                    </div>
                                  </div>

                                  <p className="card-event-desc">
                                    {event.description ||
                                      "An exciting competitive event hosted by Zewail City Chess Club bringing together campus tacticians."}
                                  </p>

                                  {/* Highlight Winners Chips with Photos */}
                                  {event.playersList && event.playersList.length > 0 && (
                                    <div className="card-highlights-section">
                                      <span className="highlights-title">TOP PODIUM & HIGHLIGHTS</span>
                                      <div className="highlights-tags-list">
                                        {event.playersList.slice(0, 4).map((p, i) => {
                                          const h = parseHighlight(p.name);
                                          const playerAvatar = getHistoricalPlayerAvatar(h.name, p.email);
                                          
                                          const names = h.name ? h.name.split(',').map(n => n.trim().replace(/\(.*\)/, "").trim()) : [];
                                          const isTeamEvent = (event.type || "").toLowerCase().includes("team");
                                          const teamMatch = h.role ? h.role.match(/\((.*?)\)/) : null;
                                          const potentialTeam = teamMatch ? teamMatch[1] : null;
                                          const teamName = potentialTeam && (isTeamEvent || avatarMap[potentialTeam]) ? potentialTeam : null;
                                          const teamLogo = teamName && avatarMap[teamName] ? avatarMap[teamName] : null;
                                          const isTeam = isTeamEvent || (names.length > 1 && Boolean(teamName));
                                          
                                          const singleAvatar = playerAvatar;
                                          
                                          const tagClass =
                                            h.emoji === "🥇"
                                              ? "medal-gold"
                                              : h.emoji === "🥈"
                                              ? "medal-silver"
                                              : h.emoji === "🥉"
                                              ? "medal-bronze"
                                              : "";

                                          return (
                                            <span key={i} className={`timeline-highlight-tag ${tagClass}`}>
                                              <span className="tag-emoji">{h.emoji}</span>
                                              
                                              {teamLogo && (
                                                <img loading="lazy" decoding="async" src={teamLogo} alt={teamName} className="timeline-highlight-avatar team-logo-avatar" onError={handleImageError} title={teamName} style={{borderRadius: '4px', marginRight: '4px'}} />
                                              )}
                                              
                                              {isTeam && names.length > 1 ? names.map((n, idx) => {
                                                const uAvatar = getHistoricalPlayerAvatar(n);
                                                return uAvatar ? (
                                                  <img loading="lazy" decoding="async" key={idx} src={uAvatar} alt={n} className="timeline-highlight-avatar" onError={handleImageError} title={n} />
                                                ) : null;
                                              }) : (singleAvatar && (
                                                <img loading="lazy" decoding="async" src={singleAvatar} alt={h.name} className="timeline-highlight-avatar" onError={handleImageError} />
                                              ))}

                                              <span className="highlight-text">
                                                {h.role && <span className="highlight-role">{h.role}: </span>}
                                                <strong className="highlight-name">{h.name}</strong>
                                              </span>
                                            </span>
                                          );
                                        })}
                                        {event.playersList.length > 4 && (
                                          <span className="more-tag">+{event.playersList.length - 4} more</span>
                                        )}
                                      </div>
                                    </div>
                                  )}

                                  <div className="view-details-prompt">
                                    <span>Explore Full Details & Photo</span>
                                    <span className="arrow-icon">→</span>
                                  </div>
                                </div>
                              </article>
                            </div>
                          </ScrollReveal>
                        );
                      })}
                    </div>
                  </div>
                ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* ==============================
            TAB 2: HALL OF FAME & WINNERS
        ============================== */}
        {activeTab === "halloffame" && (
          <div className="hall-of-fame-container">
            {clubHistoryStatus === "loading" && <HistoryArchiveSkeleton count={6} />}
            {clubHistoryStatus === "error" && (
              <div className="ch-history-fallback-banner glass-panel">
                📜 The live database could not be reached — the Hall of Fame is empty until the connection is restored. Nothing is shown from a static copy.
              </div>
            )}
            {isAdmin && (
              <ClubHistoryAdminTools
                title="Manage Hall of Fame records (database-driven)"
                addLabel="＋ Add Champion"
                onAdd={() => openRecordModal("winner")}
                onEdit={(record) => openRecordModal("winner", record)}
                onDelete={deleteClubRecord}
                chips={[
                  ...championsGallery.map((w) => ({ stableId: w.stableId, label: w.name, record: w })),
                  ...(!boysPodium.gold.computed ? [
                    { stableId: "podium-boys-gold", label: "Boys 🥇", record: boysPodium.gold, deletable: false },
                    { stableId: "podium-boys-silver", label: "Boys 🥈", record: boysPodium.silver, deletable: false },
                    { stableId: "podium-boys-bronze", label: "Boys 🥉", record: boysPodium.bronze, deletable: false }
                  ] : []),
                  { stableId: "podium-girls-gold", label: "Girls 🥇", record: girlsPodium.gold, deletable: false },
                  { stableId: "podium-girls-silver", label: "Girls 🥈", record: girlsPodium.silver, deletable: false },
                  { stableId: "podium-girls-bronze", label: "Girls 🥉", record: girlsPodium.bronze, deletable: false }
                ]}
              />
            )}

            {/* Podium Category Toggle Bar */}
            {clubHistoryStatus === "live" && (hasPodiumSlots(dbPodiumBoys) || hasPodiumSlots(dbPodiumGirls)) && (
            <div className="podium-toggle-bar">
              <button
                className={`podium-toggle-btn ${podiumCategory === "both" ? "active" : ""}`}
                onClick={() => setPodiumCategory("both")}
              >
                🌟 View Both Podiums
              </button>
              <button
                className={`podium-toggle-btn girls-btn ${podiumCategory === "girls" ? "active" : ""}`}
                onClick={() => setPodiumCategory("girls")}
              >
                👑 Girls Champions Podium
              </button>
              <button
                className={`podium-toggle-btn boys-btn ${podiumCategory === "boys" ? "active" : ""}`}
                onClick={() => setPodiumCategory("boys")}
              >
                🏆 Boys Champions Podium
              </button>
            </div>
            )}

            {/* 👑 GIRLS PODIUM */}
            {(podiumCategory === "girls" || podiumCategory === "both") && clubHistoryStatus === "live" && hasPodiumSlots(dbPodiumGirls) && (
              <ScrollReveal>
                <div className="champions-podium-card glass-panel girls-podium-card">
                  <div className="podium-header">
                    <div className="podium-trophy-badge girls-badge">👑 GIRLS CHAMPIONSHIP PODIUM</div>
                    <h2 className="podium-title girls-title">ZC Women's & Inter-University Champions</h2>
                    <p className="podium-subtitle">
                      Celebrating our female champions leading Zewail City in university championships and executive leadership
                    </p>
                  </div>

                  <div className="podium-grid">
                    {/* 🥈 2nd Place Silver */}
                    <div className="podium-place silver" onClick={() => openPlayerModal(girlsPodium.silver.name, { avatar: girlsPodium.silver.avatar, role: girlsPodium.silver.badge })} style={{ cursor: "pointer" }}>
                      <div className="podium-rank-ribbon">2nd Place</div>
                      <div className="podium-avatar-wrapper silver-border">
                        <div className="podium-avatar-inner">
                          <img loading="lazy" decoding="async"
                            src={girlsPodium.silver.avatar}
                            alt={girlsPodium.silver.name}
                            className="podium-avatar"
                            onError={handleImageError}
                          />
                        </div>
                        <span className="podium-medal">🥈</span>
                      </div>
                      <h3 className="podium-winner-name">{girlsPodium.silver.name}</h3>
                      <span className="podium-winner-badge silver-bg">{girlsPodium.silver.badge}</span>
                      <p className="podium-event-name">{girlsPodium.silver.stats}</p>
                    </div>

                    {/* 🥇 1st Place Gold */}
                    <div className="podium-place gold" onClick={() => openPlayerModal(girlsPodium.gold.name, { avatar: girlsPodium.gold.avatar, role: girlsPodium.gold.badge })} style={{ cursor: "pointer" }}>
                      <div className="podium-crown-wrapper">
                        <span className="podium-crown">👑</span>
                      </div>
                      <div className="podium-rank-ribbon gold-ribbon">Grand Champion</div>
                      <div className="podium-avatar-wrapper gold-border">
                        <div className="podium-avatar-inner">
                          <img loading="lazy" decoding="async"
                            src={girlsPodium.gold.avatar}
                            alt={girlsPodium.gold.name}
                            className="podium-avatar"
                            onError={handleImageError}
                          />
                        </div>
                        <span className="podium-medal gold-medal">🥇</span>
                      </div>
                      <h3 className="podium-winner-name gold-name">{girlsPodium.gold.name}</h3>
                      <span className="podium-winner-badge gold-bg">{girlsPodium.gold.badge}</span>
                      <p className="podium-event-name">{girlsPodium.gold.stats}</p>
                    </div>

                    {/* 🥉 3rd Place Bronze */}
                    <div className="podium-place bronze" onClick={() => openPlayerModal(girlsPodium.bronze.name, { avatar: girlsPodium.bronze.avatar, role: girlsPodium.bronze.badge })} style={{ cursor: "pointer" }}>
                      <div className="podium-rank-ribbon">3rd Place</div>
                      <div className="podium-avatar-wrapper bronze-border">
                        <div className="podium-avatar-inner">
                          <img loading="lazy" decoding="async"
                            src={girlsPodium.bronze.avatar}
                            alt={girlsPodium.bronze.name}
                            className="podium-avatar"
                            onError={handleImageError}
                          />
                        </div>
                        <span className="podium-medal">🥉</span>
                      </div>
                      <h3 className="podium-winner-name">{girlsPodium.bronze.name}</h3>
                      <span className="podium-winner-badge bronze-bg">{girlsPodium.bronze.badge}</span>
                      <p className="podium-event-name">{girlsPodium.bronze.stats}</p>
                    </div>
                  </div>
                </div>
              </ScrollReveal>
            )}

            {/* 🏆 BOYS / OPEN PODIUM */}
            {(podiumCategory === "boys" || podiumCategory === "both") && clubHistoryStatus === "live" && hasPodiumSlots(dbPodiumBoys) && (
              <ScrollReveal>
                <div className="champions-podium-card glass-panel boys-podium-card">
                  <div className="podium-header">
                    <div className="podium-trophy-badge boys-badge">🏆 BOYS / OPEN CHAMPIONSHIP PODIUM</div>
                    <h2 className="podium-title">ZC Open Tournament Champions</h2>
                    <p className="podium-subtitle">
                      Honoring our top campus tournament champions and Swiss & Knockout masters
                    </p>
                  </div>

                  <div className="podium-grid">
                    {/* 🥈 2nd Place Silver (tied or single) */}
                    {renderTiedOrSingleSlot(boysPodium.silver, "silver", openPlayerModal, handleImageError)}

                    {/* 🥇 1st Place Gold */}
                    <div className="podium-place gold" onClick={() => openPlayerModal(boysPodium.gold.name, { avatar: boysPodium.gold.avatar, role: boysPodium.gold.badge })} style={{ cursor: "pointer" }}>
                      <div className="podium-crown-wrapper">
                        <span className="podium-crown">👑</span>
                      </div>
                      <div className="podium-rank-ribbon gold-ribbon">Grand Champion</div>
                      <div className="podium-avatar-wrapper gold-border">
                        <div className="podium-avatar-inner">
                          <img loading="lazy" decoding="async"
                            src={boysPodium.gold.avatar}
                            alt={boysPodium.gold.name}
                            className="podium-avatar"
                            onError={handleImageError}
                          />
                        </div>
                        <span className="podium-medal gold-medal">🥇</span>
                      </div>
                      <h3 className="podium-winner-name gold-name">{boysPodium.gold.name}</h3>
                      <span className="podium-winner-badge gold-bg">{boysPodium.gold.badge}</span>
                      <p className="podium-event-name">{boysPodium.gold.stats}</p>
                    </div>

                    {/* 🥉 3rd Place Bronze (tied or single) */}
                    {renderTiedOrSingleSlot(boysPodium.bronze, "bronze", openPlayerModal, handleImageError)}
                  </div>
                </div>
              </ScrollReveal>
            )}

            {/* Champions Gallery: Features all key winners from the /Winners directory */}
            <div className="champions-gallery-section">
              <div className="section-head-banner">
                <span className="section-subtitle">COMMUNITY ACCOMPLISHMENTS</span>
                <h2 className="section-title">🏆 ZC Chess Club Champions & Grand Finalists</h2>
                <p className="section-desc">
                  Meet the champions who conquered campus tournaments, represented Zewail City across universities, and led our training programs.
                </p>
              </div>

              {championGroups.map((group) => (
                <div
                  key={group.key}
                  className="champions-group"
                  style={group.key === "puzzle" ? { marginTop: "48px" } : undefined}
                >
                  <div style={{ textAlign: "center", marginBottom: "24px" }}>
                    <span className="section-subtitle">{group.subtitle}</span>
                    <h3 className="section-title" style={{ fontSize: "1.35rem", marginBottom: "8px" }}>{group.title}</h3>
                    <p className="section-desc" style={{ maxWidth: "620px" }}>{group.desc}</p>
                  </div>
                  <div className="champions-cards-grid">
                    {group.champions.map((champ, cIdx) => (
                      <ScrollReveal key={cIdx}>
                        <div 
                          className="champion-profile-card glass-panel"
                          onClick={() => openPlayerModal(champ.name, { avatar: champ.image, role: champ.role, desc: champ.desc })}
                          style={{ cursor: "pointer" }}
                        >
                          <div className="champion-card-top">
                            <div className="champion-avatar-box">
                              <img loading="lazy" decoding="async"
                                src={champ.image}
                                alt={champ.name}
                                className="champion-photo"
                                onError={handleImageError}
                              />
                            </div>
                            <div className="champion-trophy-badge">{champ.trophies}</div>
                          </div>
                          <div className="champion-card-body">
                            <h3 className="champion-name">{champ.name}</h3>
                            <span className="champion-role-tag">{champ.role}</span>
                            <p className="champion-desc">{champ.desc}</p>
                          </div>
                        </div>
                      </ScrollReveal>
                    ))}
                  </div>
                </div>
              ))}
            </div>


          </div>
        )}

        {/* ==============================
            TAB 3: HIGH BOARD HISTORY
        ============================== */}
        {activeTab === "highboard" && (
          <div className="board-history-container">
            {clubHistoryStatus === "loading" && <HistoryArchiveSkeleton count={4} />}
            {clubHistoryStatus === "error" && (
              <div className="ch-history-fallback-banner glass-panel">
                📜 The live database could not be reached — the board history is empty until the connection is restored. Nothing is shown from a static copy.
              </div>
            )}
            {isAdmin && (
              <ClubHistoryAdminTools
                title="Manage High Board History (database-driven)"
                addLabel="＋ Add Term"
                onAdd={() => openRecordModal("highboard_term")}
                onEdit={(record) => openRecordModal("highboard_term", record)}
                onDelete={deleteClubRecord}
                chips={highboardHistory.map((t) => ({
                  stableId: t.stableId,
                  label: t.isCurrent ? `${t.year} (current)` : t.year,
                  record: t
                }))}
              />
            )}
            <div className="section-head-banner" style={{ textAlign: "center", marginBottom: "30px" }}>
              <span className="section-subtitle">EXECUTIVE LEADERSHIP</span>
              <h2 className="section-title">👑 High Board History Through The Years</h2>
              <p className="section-desc" style={{ maxWidth: "680px", margin: "0 auto" }}>
                Honoring the presidents, vice presidents, and board directors who built and shaped the ZC Chess Club community.
              </p>
            </div>

            {/* High Board Year Quick-Nav Pills */}
            <div className="board-year-nav-bar">
              <button
                className={`board-year-nav-btn ${highboardYearFilter === "all" ? "active" : ""}`}
                onClick={() => setHighboardYearFilter("all")}
              >
                🌟 All Terms
              </button>
              {highboardHistory.map((b) => (
                <button
                  key={b.year}
                  className={`board-year-nav-btn ${highboardYearFilter === b.year ? "active" : ""} ${b.isCurrent ? "current-year-btn" : ""}`}
                  onClick={() => setHighboardYearFilter(b.year)}
                >
                  {b.isCurrent ? `✨ ${b.year}` : b.year}
                </button>
              ))}
            </div>

            {highboardHistory
              .filter((board) => highboardYearFilter === "all" || board.year === highboardYearFilter)
              .map((board, index) => (
                <ScrollReveal key={index}>
                  <section className="board-year-section glass-panel">
                    <div className="board-year-header">
                      <div className="board-year-title-group">
                        <h2 className="board-year-title">
                          🎓 Academic Year {board.year}
                        </h2>
                        {/* Count = identified members only; unidentified historical
                            positions are shown separately so placeholders never
                            inflate the number. */}
                        <span className="board-members-count">
                          {board.members.filter((m) => m.name.toLowerCase() !== "unknown").length} Board Members
                          {(() => {
                            const unidentified = board.members.filter((m) => m.name.toLowerCase() === "unknown").length;
                            return unidentified > 0 ? ` · ${unidentified} unidentified position${unidentified === 1 ? "" : "s"}` : "";
                          })()}
                        </span>
                      </div>
                      {board.isCurrent && <span className="current-badge">✨ Current Administration</span>}
                    </div>

                    <div className="board-members-grid-custom">
                      {board.members.map((member, idx) => {
                        const isUnknown = member.name.toLowerCase() === "unknown";
                        const isPresident = !isUnknown && member.role.toLowerCase().includes("president") && !member.role.toLowerCase().includes("vice");
                        // Vice President and department Vice Heads share the deputy styling.
                        const isVP = !isUnknown && !isPresident && /vice (president|head)/.test(member.role.toLowerCase());
                        // Registered-account photo first (live profile image), then the
                        // curated archive photo, then the generic icon. Matching never
                        // creates a second membership record — it only picks the avatar.
                        const avatarSrc = isUnknown
                          ? "/Icons/unknown.png"
                          : getHistoricalPlayerAvatar(member.name, member.email);
                        const period = member.startedAt || member.endedAt
                          ? [member.startedAt, member.endedAt].filter(Boolean).join(" → ")
                          : "";

                        return (
                          <div
                            key={idx}
                            className={`board-member-card glass-panel ${isPresident ? "president-card" : isVP ? "vp-card" : ""} ${isUnknown ? "unknown-position-card" : ""}`}
                            onClick={() => { if (!isUnknown) openPlayerModal(member.name, { avatar: member.image, role: member.role, major: member.major, batch: member.batch }); }}
                            style={{ "--delay": `${idx * 0.06}s`, cursor: isUnknown ? "default" : "pointer" }}
                          >
                            <div className={`member-avatar-container ${isPresident ? "president-ring" : isVP ? "vp-ring" : ""}`}>
                              <img loading="lazy" decoding="async"
                                src={avatarSrc}
                                alt={isUnknown ? "Unidentified position" : member.name}
                                className="board-member-avatar"
                                onError={handleImageError}
                              />
                            </div>
                            <div className="board-member-info">
                              <h3 className="board-member-name">{isUnknown ? "Unidentified" : member.name}</h3>
                              
                              <span className={`board-member-role ${isPresident ? "president-role" : isVP ? "vp-role" : ""} ${isUnknown ? "unknown-role" : ""}`}>
                                {isUnknown ? "❔ " : isPresident ? "👑 " : isVP ? "⭐ " : ""}{member.role}
                              </span>
                              {isUnknown && <span className="board-member-unidentified-tag">📜 Historical position — member not recorded</span>}

                              {!isUnknown && (member.major || member.batch || period || member.note) && (
                                <div className="board-member-meta-tags">
                                  {member.major && (
                                    <span className="board-member-major-tag">
                                      🎓 {member.major}
                                    </span>
                                  )}
                                  {member.batch && (
                                    <span className="board-member-batch-tag">
                                      🗓️ Batch {member.batch}
                                    </span>
                                  )}
                                  {period && (
                                    <span className="board-member-period-tag">
                                      ⏳ {period}
                                    </span>
                                  )}
                                  {member.note && (
                                    <span className="board-member-note-tag" title={member.note}>
                                      📝 {member.note}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </ScrollReveal>
              ))}
          </div>
        )}

        {/* ==============================
            EVENT DETAIL MODAL
        ============================== */}
        {selectedEventModal && (
          <div className="event-modal-overlay" onClick={() => setSelectedEventModal(null)}>
            <div className="event-modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
              <button
                className="modal-close-btn"
                onClick={() => setSelectedEventModal(null)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>

              {selectedEventModal.image && (
                <div className="modal-banner">
                  <img loading="lazy" decoding="async"
                    src={getImageUrl(selectedEventModal.image)}
                    alt={selectedEventModal.title}
                    onError={(e) => {
                      e.target.style.display = "none";
                    }}
                  />
                </div>
              )}

              <div className="modal-content-body">
                <span className="modal-type-tag">{selectedEventModal.type}</span>
                <h2 className="modal-title">{selectedEventModal.title}</h2>
                <div className="modal-meta-row">
                  <span>📅 {selectedEventModal.startDate}</span>
                  <span>📍 {selectedEventModal.location}</span>
                </div>

                {/* A season event's description was written as the same line the card prints
                    under the title (team, placement, division). Printing both repeats it. */}
                {(() => {
                  const placement = selectedEventModal.season ? placementLineOf(selectedEventModal.season) : "";
                  const flat = (text) => String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
                  if (placement && flat(placement) === flat(selectedEventModal.description)) return null;
                  return <p className="modal-desc">{selectedEventModal.description}</p>;
                })()}

                {/* A Collegiate League season opens to its whole record: placement, captain, the
                    squad with each player's rating and photo, the matches and the archive link.
                    The same card the CCL page shows, so the two cannot drift apart. */}
                {selectedEventModal.season ? (
                  <ul className="ccl-past-list">
                    <PastSeasonCard entry={selectedEventModal.season} />
                  </ul>
                ) : null}

                {!selectedEventModal.season && (() => {
                  const placements = [];
                  const participants = [];
                  const rawList = selectedEventModal.playersList || [];

                  rawList.forEach((p) => {
                    if (!p || !p.name) return;
                    const h = { ...parseHighlight(p.name), email: p.email };
                    if (h.emoji.match(/(🥇|🥈|🥉|🏅|🏆|👑)/) || h.isPlacement) {
                      placements.push(h);
                    } else {
                      participants.push(h);
                    }
                  });

                  // Fallback: If placements are not in playersList, extract directly from podium or winner
                  if (placements.length === 0 && Array.isArray(selectedEventModal.podium) && selectedEventModal.podium.length > 0) {
                    selectedEventModal.podium
                      .filter((item) => item && item.name)
                      .sort((a, b) => (a.place || 1) - (b.place || 1))
                      .forEach((item) => {
                        const emoji = item.place === 1 ? "🥇" : item.place === 2 ? "🥈" : item.place === 3 ? "🥉" : "🏅";
                        const role = item.place === 1 ? "1st Place (Champion)" : item.place === 2 ? "2nd Place (Runner-up)" : item.place === 3 ? "3rd Place" : `${item.place}th Place`;
                        const pts = (item.points !== undefined && item.points !== null && item.points !== "") ? ` (${item.points} pts)` : "";
                        placements.push({
                          emoji,
                          role,
                          name: `${item.name}${pts}`,
                          email: item.email || "",
                          isPlacement: true
                        });
                      });
                  } else if (placements.length === 0 && selectedEventModal.winner) {
                    placements.push({
                      emoji: "🥇",
                      role: "1st Place (Champion)",
                      name: selectedEventModal.winner,
                      email: "",
                      isPlacement: true
                    });
                  }

                  // Remove winner names from participants list if they were duplicated
                  const winnerNames = new Set(
                    placements.map((p) => (p.name || "").replace(/\(.*?\)/g, "").trim().toLowerCase())
                  );
                  const filteredParticipants = participants.filter((p) => {
                    const cleanP = (p.name || "").replace(/\(.*?\)/g, "").trim().toLowerCase();
                    return !winnerNames.has(cleanP);
                  });

                  if (placements.length === 0 && filteredParticipants.length === 0) {
                    return null;
                  }

                  return (
                    <>
                      {placements.length > 0 && (
                        <div className="modal-winners-section">
                          <h4>🏆 Tournament Winners & Podium</h4>
                          <div className="modal-winners-grid">
                            {placements.map((h, pIdx) => {
                              const medalClass =
                                h.emoji === "🥇"
                                  ? "medal-gold"
                                  : h.emoji === "🥈"
                                  ? "medal-silver"
                                  : h.emoji === "🥉"
                                  ? "medal-bronze"
                                  : "medal-cup";

                              const names = h.name
                                ? h.name.split(",").map((n) => n.trim().replace(/\(.*\)/, "").trim()).filter(Boolean)
                                : [];
                              const isTeamEvent = (selectedEventModal.type || "").toLowerCase().includes("team");
                              const teamMatch = h.role ? h.role.match(/\((.*?)\)/) : null;
                              const potentialTeam = teamMatch ? teamMatch[1] : null;
                              const teamName = potentialTeam && (isTeamEvent || avatarMap[potentialTeam]) ? potentialTeam : null;
                              const teamLogo = teamName && avatarMap[teamName] ? avatarMap[teamName] : null;
                              const singleAvatar = getHistoricalPlayerAvatar(h.name, h.email);
                              const isTeam = isTeamEvent || (names.length > 1 && Boolean(teamName));

                              return (
                                <div key={pIdx} className={`modal-winner-card ${medalClass} ${isTeam ? "modal-winner-team-card" : ""}`}>
                                  <div className="modal-winner-avatar-wrapper">
                                    <img loading="lazy" decoding="async"
                                      src={isTeam && teamLogo ? teamLogo : singleAvatar || "/Icons/unknown.png"}
                                      alt={teamName || h.name}
                                      className={`modal-winner-avatar ${isTeam ? "modal-team-avatar" : ""}`}
                                      onError={handleImageError}
                                      style={isTeam ? { borderRadius: "8px" } : {}}
                                    />
                                    <span className="modal-winner-medal-badge">{h.emoji}</span>
                                  </div>
                                  <div className="modal-winner-info">
                                    {h.role && <span className="modal-winner-role">{h.role}</span>}
                                    {isTeam && teamName && <h4 className="modal-winner-name">{teamName}</h4>}
                                    {!isTeam && <h4 className="modal-winner-name">{h.name}</h4>}

                                    {isTeam && names.length > 0 && (
                                      <div
                                        className="modal-team-members-list"
                                        style={{
                                          display: "flex",
                                          flexWrap: "wrap",
                                          gap: "6px",
                                          marginTop: "6px"
                                        }}
                                      >
                                        {names.map((memberName, mIdx) => {
                                          const memberAvatar = getHistoricalPlayerAvatar(memberName);
                                          return (
                                            <div
                                              key={mIdx}
                                              className="modal-team-member-chip"
                                              style={{
                                                display: "inline-flex",
                                                alignItems: "center",
                                                gap: "5px",
                                                background: "rgba(255, 255, 255, 0.07)",
                                                padding: "3px 8px 3px 4px",
                                                borderRadius: "14px",
                                                fontSize: "0.76rem"
                                              }}
                                            >
                                              <img loading="lazy" decoding="async"
                                                src={memberAvatar}
                                                alt={memberName}
                                                onError={handleImageError}
                                                style={{
                                                  width: "18px",
                                                  height: "18px",
                                                  borderRadius: "50%",
                                                  objectFit: "cover"
                                                }}
                                              />
                                              <span style={{ color: "#f0f0f0", fontWeight: "600" }}>{memberName}</span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {filteredParticipants.length > 0 && (
                        <div className="modal-winners-section" style={{ borderTop: "none", paddingTop: 0 }}>
                          <h4>📋 Highlights & Tournament Information</h4>
                          <div className="modal-tags-grid">
                            {filteredParticipants.map((h, pIdx) => (
                              <div key={pIdx} className="modal-participant-chip">
                                <span>{h.emoji}</span>
                                <span className="highlight-name">{h.name}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}

                {/* Admin / Staff Photo Management */}
                {isStaff && (
                  <div
                    style={{
                      background: "rgba(243, 193, 68, 0.08)",
                      border: "1px dashed rgba(243, 193, 68, 0.4)",
                      borderRadius: "10px",
                      padding: "14px 16px",
                      marginBottom: "16px"
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
                      <div>
                        <div style={{ color: "#f3c144", fontWeight: "700", fontSize: "0.85rem", display: "flex", alignItems: "center", gap: "6px" }}>
                          <span>🛡️ Staff Controls</span>
                          <span style={{ fontSize: "0.75rem", color: "#888", fontWeight: "normal" }}>({selectedEventModal.image ? "Photo uploaded" : "No photo attached"})</span>
                        </div>
                        <p style={{ margin: "3px 0 0", fontSize: "0.78rem", color: "#aaa" }}>
                          Upload or change the trophy podium or memory photo for this tournament.
                        </p>
                      </div>
                      <label
                        style={{
                          background: "linear-gradient(135deg, #f3c144, #e5a922)",
                          color: "#111",
                          fontWeight: "700",
                          fontSize: "0.82rem",
                          padding: "8px 14px",
                          borderRadius: "8px",
                          cursor: isUploadingPhoto ? "wait" : "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                          transition: "all 0.2s ease"
                        }}
                      >
                        {isUploadingPhoto ? "⏳ Uploading..." : "📷 Upload Photo"}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: "none" }}
                          disabled={isUploadingPhoto}
                          onChange={handleUploadEventPhoto}
                        />
                      </label>
                    </div>
                  </div>
                )}

                <div className="modal-footer-actions">
                  <a
                    href={
                      selectedEventModal.link ||
                      selectedEventModal.instagramUrl ||
                      selectedEventModal.url ||
                      "https://www.instagram.com/zc.chessclub/"
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="modal-instagram-btn"
                  >
                    📷 View Post on Instagram
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Player Profile Trading Card Modal */}
        {selectedPlayerModal && (
          <div
            className="event-modal-overlay active"
            onClick={() => setSelectedPlayerModal(null)}
            role="dialog"
            aria-modal="true"
          >
            <div className="event-modal-content trading-card-modal glass-panel" onClick={(e) => e.stopPropagation()}>
              <button
                className="modal-close-btn"
                onClick={() => setSelectedPlayerModal(null)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>

              <div className="trading-card-inner">
                <div className="tc-image-section">
                  <img loading="lazy" decoding="async"
                    src={getImageUrl(selectedPlayerModal.avatar)}
                    alt={selectedPlayerModal.name}
                    className="tc-avatar"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = "/Icons/unknown.png";
                    }}
                  />
                  <div className="tc-score-badge">
                    <span className="tc-score-val">{selectedPlayerModal.score}</span>
                    <span className="tc-score-lbl">Total Score</span>
                  </div>
                </div>

                <div className="tc-info-section">
                  <h2 className="tc-name">{selectedPlayerModal.name}</h2>

                  {selectedPlayerModal.role && (
                    <div style={{ textAlign: "center", marginBottom: "12px" }}>
                      <span className="champion-role-tag">{selectedPlayerModal.role}</span>
                    </div>
                  )}

                  {(selectedPlayerModal.major || selectedPlayerModal.batch) && (
                    <div className="board-member-meta-tags" style={{ justifyContent: "center", marginBottom: "14px" }}>
                      {selectedPlayerModal.major && (
                        <span className="board-member-major-tag">🎓 {selectedPlayerModal.major}</span>
                      )}
                      {selectedPlayerModal.batch && (
                        <span className="board-member-batch-tag">📅 Batch {selectedPlayerModal.batch}</span>
                      )}
                    </div>
                  )}

                  {selectedPlayerModal.desc && (
                    <p className="champion-desc" style={{ textAlign: "center", marginBottom: "18px" }}>
                      {selectedPlayerModal.desc}
                    </p>
                  )}

                  <div className="tc-medals-row">
                    <div className="tc-medal">
                      <span className="tc-medal-icon">🥇</span>
                      <span className="tc-medal-count">{selectedPlayerModal.gold}</span>
                      <span className="tc-medal-lbl">Gold</span>
                    </div>
                    <div className="tc-medal">
                      <span className="tc-medal-icon">🥈</span>
                      <span className="tc-medal-count">{selectedPlayerModal.silver}</span>
                      <span className="tc-medal-lbl">Silver</span>
                    </div>
                    <div className="tc-medal">
                      <span className="tc-medal-icon">🥉</span>
                      <span className="tc-medal-count">{selectedPlayerModal.bronze}</span>
                      <span className="tc-medal-lbl">Bronze</span>
                    </div>
                  </div>

                  <div className="tc-titles-section">
                    <h4>🏆 Championship Titles & Honors</h4>
                    {selectedPlayerModal.titles && selectedPlayerModal.titles.length > 0 ? (
                      <ul className="tc-titles-list">
                        {selectedPlayerModal.titles.map((title, i) => (
                          <li key={i}>{title}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="tc-no-titles">No major 1st place titles yet.</p>
                    )}
                  </div>

                  {(() => {
                    const matchedUser = findRegisteredUserForHistoricalPlayer(selectedPlayerModal.name, registeredUsers);
                    if (matchedUser) {
                      return (
                        <div className="tc-registered-account-card" style={{ background: "rgba(243, 193, 68, 0.08)", border: "1px solid rgba(243, 193, 68, 0.3)", borderRadius: "12px", padding: "14px 16px", margin: "16px 0", textAlign: "left" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "6px" }}>
                            <span style={{ fontSize: "0.82rem", fontWeight: "800", color: "#f3c144" }}>
                              ⚡ Verified Registered Account
                            </span>
                            <span style={{ fontSize: "0.78rem", color: "#94a3b8" }}>{matchedUser.name}</span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                            <span style={{ fontSize: "0.84rem", color: "#e2e8f0" }}>
                              {matchedUser.role === "admin" ? "👑 Club Officer" : "🎓 ZC Student"}
                              {(matchedUser.fideRating || matchedUser.chessComRating || matchedUser.lichessRating) ? ` • ⭐ ${matchedUser.fideRating || matchedUser.chessComRating || matchedUser.lichessRating} Elo` : ""}
                            </span>
                            <span style={{ display: "inline-flex", gap: "8px", flexWrap: "wrap" }}>
                              {matchedUser.chessComUsername ? (
                                <a
                                  href={`https://www.chess.com/member/${encodeURIComponent(matchedUser.chessComUsername)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "6px",
                                    background: "linear-gradient(135deg, #f3c144, #d4a32a)",
                                    color: "#15120c",
                                    fontWeight: "800",
                                    fontSize: "0.82rem",
                                    padding: "7px 14px",
                                    borderRadius: "8px",
                                    textDecoration: "none",
                                    boxShadow: "0 2px 8px rgba(243, 193, 68, 0.25)"
                                  }}
                                >
                                  <span>View Chess.com Profile ({matchedUser.name?.split(' ')[0]}) ➔</span>
                                </a>
                              ) : null}
                              <a
                                href={matchedUser._id ? `/profile?id=${encodeURIComponent(matchedUser._id)}` : `/profile?name=${encodeURIComponent(matchedUser.name || selectedPlayerModal.name || "")}`}
                                title="View the club profile"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "6px",
                                  background: "rgba(255, 255, 255, 0.06)",
                                  border: "1px solid rgba(243, 193, 68, 0.35)",
                                  color: "#f3c144",
                                  fontWeight: "700",
                                  fontSize: "0.82rem",
                                  padding: "7px 14px",
                                  borderRadius: "8px",
                                  textDecoration: "none"
                                }}
                              >
                                <span>Club Profile ➔</span>
                              </a>
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div style={{ background: "rgba(255, 255, 255, 0.04)", border: "1px solid rgba(255, 255, 255, 0.1)", borderRadius: "10px", padding: "10px 14px", margin: "14px 0", fontSize: "0.82rem", color: "#94a3b8", textAlign: "center" }}>
                        📜 Historical Championship Archive • Organized via external app (Challonge) prior to website launch
                      </div>
                    );
                  })()}

                  <div className="tc-modal-actions">
                    <button
                      className="tc-view-timeline-btn"
                      onClick={() => {
                        const pName = selectedPlayerModal.name;
                        setSelectedPlayerModal(null);
                        setActiveTab("events");
                        setSearchQuery(pName);
                        setTimeout(() => {
                          const el = document.querySelector(".tab-events-view");
                          if (el) el.scrollIntoView({ behavior: "smooth" });
                        }, 80);
                      }}
                    >
                      🔍 View All Tournaments by {selectedPlayerModal.name.split(" ")[0]} →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Admin editor modal for club-history records */}
        {recordModal && (
          <RecordEditor
            modal={recordModal}
            onClose={() => setRecordModal(null)}
            onSaved={fetchClubHistory}
          />
        )}
      </main>

      <Footer />
    </div>
  );
}
