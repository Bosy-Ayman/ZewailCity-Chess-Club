import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { safeFetchJson } from "../utils/api";
import { withAuthHeader } from "../utils/authHeaders";
import "./AddPuzzleToChallenge.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);
const STAFF_ROLES = ["admin", "president", "vice_president", "oc", "vice_head_oc", "member_oc"];

// The puzzle challenge stores its puzzles as a position plus the winning line in UCI
// (from/to, and a promotion piece when there is one), so the featured puzzle has to be
// converted before it can join a challenge.
const toChallengePuzzle = (puzzle) => {
  if (!puzzle || !puzzle.pgn || !puzzle.answer) return null;
  try {
    const position = new Chess();
    position.loadPgn(puzzle.pgn);
    const initialFen = position.fen();
    const played = new Chess(initialFen).move(puzzle.answer);
    if (!played) return null;
    const uci = `${played.from}${played.to}${played.promotion || ""}`;
    return {
      initialFen,
      mateIn: 1,
      correctMoves: [uci],
      description: `${puzzle.white} vs ${puzzle.black}${puzzle.tournamentName ? `, ${puzzle.tournamentName}` : ""}. The move that ended the game.`
    };
  } catch (err) {
    return null;
  }
};

// Only a position whose answer is checkmate can join a challenge: a challenge asks for
// mate in N, and for any other ending the "answer" is just the move the game ended on.
const AddPuzzleToChallenge = ({ puzzle }) => {
  const [open, setOpen] = useState(false);
  const [tournaments, setTournaments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const isStaff = useMemo(() => {
    if (typeof localStorage === "undefined") return false;
    const token = localStorage.getItem("adminToken");
    const role = String(localStorage.getItem("userRole") || "").toLowerCase();
    return Boolean(token) && STAFF_ROLES.includes(role);
  }, []);

  const converted = useMemo(() => toChallengePuzzle(puzzle), [puzzle]);

  useEffect(() => {
    if (!open || tournaments.length) return;
    setLoading(true);
    safeFetchJson(`${API_BASE}/api/puzzle-tournaments`)
      .then((data) => setTournaments(Array.isArray(data) ? data : []))
      .catch(() => setError("The puzzle challenges could not be loaded."))
      .finally(() => setLoading(false));
  }, [open, tournaments.length]);

  if (!isStaff) return null;

  const add = async () => {
    if (!converted || !target) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_BASE}/api/puzzle-tournaments/${target}/puzzles`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(converted)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The puzzle could not be added.");
      const chosen = tournaments.find((t) => t._id === target);
      setNotice(`Added to ${chosen?.title || "the challenge"}.`);
    } catch (err) {
      setError(err.message || "The puzzle could not be added.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="chub-addpuzzle">
      <button type="button" className="chub-link-btn" onClick={() => { setOpen((v) => !v); setNotice(""); setError(""); }}>
        {open ? "Close" : "Add this puzzle to a challenge"}
      </button>
      {open && (
        <div className="chub-addpuzzle-panel">
          {!puzzle?.isMate && (
            <p className="chub-addpuzzle-note">
              Only a puzzle whose answer is checkmate can join a challenge, because a challenge asks for mate in N. This one ended another way.
            </p>
          )}
          {puzzle?.isMate && !converted && (
            <p className="chub-addpuzzle-note">This position could not be read from the game, so it cannot be added.</p>
          )}
          {puzzle?.isMate && converted && (
            <>
              <p className="chub-addpuzzle-note">
                This goes in as mate in 1, from the position before {puzzle.answer}. Participants will see the same board you just solved.
              </p>
              {loading && <p className="chub-addpuzzle-note">Loading challenges…</p>}
              {!loading && tournaments.length === 0 && !error && (
                <p className="chub-addpuzzle-note">There is no puzzle challenge to add it to yet.</p>
              )}
              {!loading && tournaments.length > 0 && (
                <div className="chub-addpuzzle-controls">
                  <label>
                    Challenge
                    <select value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">Choose a challenge</option>
                      {tournaments.map((t) => (
                        <option key={t._id} value={t._id}>
                          {t.title} ({Array.isArray(t.puzzles) ? t.puzzles.length : 0} puzzles)
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" className="chub-link-btn primary" onClick={add} disabled={!target || saving}>
                    {saving ? "Adding…" : "Add to challenge"}
                  </button>
                </div>
              )}
            </>
          )}
          {notice && <p className="chub-addpuzzle-ok">{notice}</p>}
          {error && <p className="chub-addpuzzle-error">{error}</p>}
        </div>
      )}
    </div>
  );
};

export default AddPuzzleToChallenge;
