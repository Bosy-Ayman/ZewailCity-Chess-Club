import React, { useState, useEffect, useRef, useMemo } from "react";
import { PDFDocument } from "pdf-lib";
import { Link, useNavigate } from "react-router-dom";
import { X, Search, Users, UserPlus, Check, Download } from "lucide-react";
import Header from "../components/Header";
import Footer from "../components/Footer";
import ChallongeBracket, { extractDateForPicker, extractTimeForPicker, formatPickerToSchedule } from "../components/ChallongeBracket";
import OnlineKnockoutBracket from "../components/OnlineKnockoutBracket";
import WinnerCelebrationModal from "../components/WinnerCelebrationModal";
import { getPlayerAvatarUrl, compressImage } from "../utils/api";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import { findCommonFreeSlots, findNearOverlapSlots, UNIVERSAL_CAMPUS_SLOTS } from "../utils/availabilityMatcher";
import { createKnockoutAvailabilityWalkthroughUrl } from "../utils/availabilityGuidance";
import { isKnockoutTournament } from "../utils/tournamentRegistration";
import { isTeamEvent as isTeamEventOf, teamStandingsRows, boardsFilled, boardsPerTeamOf, teamMatchScore, byeScore } from "../utils/teamEvent";
import { TIEBREAK_LABELS, TIEBREAK_SHORT, TIEBREAK_CHOICES, TIEBREAK_CHOICES_RATED, tieBreakOrderOf, tieBreakCellValue, applyServerStandings } from "../utils/fideStandings";
import { computeKnockoutStandings } from "../utils/knockoutStandings";
import { podiumFromTournament } from "../utils/tournamentPodium";
import { knockoutResultOptions, finalLengthLabel, finalWinTarget, effectiveFinalBestOf } from "../utils/knockoutResultOptions";
import { isWhiteWinner, isBlackWinner } from "../utils/knockoutScore";
import { withAuthHeader } from "../utils/authHeaders";
import { can, canDownloadExports, canDownloadSheets } from "../utils/adminAccess";
import { generateWinnerCertificate } from "../utils/certificateGenerator";
import {
  getCrowdPredictionComparison,
  summarizeCrowdPredictionResults
} from "../utils/tournamentPredictionResults";
import { renderPredictionResultsSocialPng } from "../utils/predictionSocialExport";
import { LiveTournamentSkeleton, TableSkeleton, ListRowsSkeleton } from "../components/Skeleton";
import ChallengeMember from "../components/ChallengeMember";
import './TournamentDetails.css';

export default function TournamentDetails() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  const [tournament, setTournament] = useState(null);
  // Whether this member may join: the server owns the answer (it knows the rating band
  // and the synced rating), the button only renders it.
  const [joinGate, setJoinGate] = useState(null);
  // Team Swiss registration: creating a team, asking to join one, and the captain's decisions.
  const [teamFormOpen, setTeamFormOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamBusy, setTeamBusy] = useState("");
  const [teamNotice, setTeamNotice] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [viewMode, setViewMode] = useState("bracket"); // "bracket" or "table"
  const [activeSection, setActiveSectionState] = useState(() => {
    const sectionHash = window.location.hash;
    if (sectionHash === "#tournament-participants") return "tournament-participants";
    if (sectionHash === "#tournament-bracket") return "tournament-bracket";
    if (sectionHash === "#tournament-predictions") return "tournament-predictions";
    return "tournament-rules";
  });
  const [activeTournamentTab, setActiveTournamentTab] = useState("tournament-rules");
  const [activePairingRound, setActivePairingRound] = useState(null);
  const [tournamentMenuOpen, setTournamentMenuOpen] = useState(false);
  const [certActionLoading, setCertActionLoading] = useState(false);
  const [certStatusMsg, setCertStatusMsg] = useState("");
  const [celebrationModalOpen, setCelebrationModalOpen] = useState(false);
  // Staff only: the Hall of Fame cards a finished knockout should have. Nothing is written
  // until the admin has seen the list and pressed the button.
  const [podiumCardPlan, setPodiumCardPlan] = useState(null);
  const [podiumCardBusy, setPodiumCardBusy] = useState(false);
  const [podiumCardNote, setPodiumCardNote] = useState("");
  const [feedbackNotice, setFeedbackNotice] = useState(null);
  const feedbackTimerRef = useRef(null);
  const [tournamentFeedback, setTournamentFeedback] = useState(null);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackHighlightTags, setFeedbackHighlightTags] = useState([]);
  const [feedbackContributions, setFeedbackContributions] = useState([]);
  const [feedbackOtherText, setFeedbackOtherText] = useState("");
  const [feedbackImprovements, setFeedbackImprovements] = useState("");
  const [tournamentPredictions, setTournamentPredictions] = useState({});
  const [predictionsLoaded, setPredictionsLoaded] = useState(false);
  const [predictionError, setPredictionError] = useState("");
  const [predictionSavingMatchId, setPredictionSavingMatchId] = useState("");
  const [predictionSettingsSaving, setPredictionSettingsSaving] = useState(false);
  const [predictionExporting, setPredictionExporting] = useState(false);
  const [predictionSocialExporting, setPredictionSocialExporting] = useState("");
  const [tomorrowPairingsExporting, setTomorrowPairingsExporting] = useState(false);
  // The pairings poster downloads in the club's gold unless the downloader asks for violet.
  const [pairingsPosterColour, setPairingsPosterColour] = useState("gold");
  const [bracketExporting, setBracketExporting] = useState(false);
  const [splitExporting, setSplitExporting] = useState("");
  const [predictionLeaderboard, setPredictionLeaderboard] = useState([]);
  const [predictionPersonalStats, setPredictionPersonalStats] = useState(null);
  const [adminPredictionVotes, setAdminPredictionVotes] = useState(null);

  // Interactive Player Preview Modal State
  const [selectedPlayerModal, setSelectedPlayerModal] = useState(null);
  const [cheerCount, setCheerCount] = useState(0);
  const [cheered, setCheered] = useState(false);
  const [challengeSent, setChallengeSent] = useState(false);
  const [challengeTimeControl, setChallengeTimeControl] = useState("3+2 Blitz");

  const notify = (message, tone = "info") => {
    setFeedbackNotice({ message, tone });
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedbackNotice(null), 5000);
  };

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  // Check role & auth
  const userRole = (localStorage.getItem("userRole") || "member").toLowerCase();
  const isLoggedIn = !!localStorage.getItem("adminToken") || !!localStorage.getItem("userEmail") || !!localStorage.getItem("adminEmail");
  const isStaff = isLoggedIn && (
    userRole === "admin" ||
    userRole === "oc" ||
    userRole === "hr" ||
    userRole === "president" ||
    userRole === "vice_president" ||
    userRole === "trainer" ||
    userRole === "media" ||
    userRole === "pr" ||
    userRole.includes("head") ||
    userRole.includes("board") ||
    userRole.includes("officer")
  );
  const isAdminOrTournamentOC = isLoggedIn && ["admin", "president", "vice_president", "oc", "member_oc"].includes(userRole);
  const canManagePredictions = isAdminOrTournamentOC || (isLoggedIn && userRole === "vice_head_oc");
  // Two download tiers, both read from the one capability table and both enforced by the server:
  // the working sheets belong to the executive and the organizing committee, the pictures that
  // carry the club's name out to the world belong to the executive alone.
  const showDownloads = isLoggedIn && canDownloadExports();
  const showSheetDownloads = isLoggedIn && canDownloadSheets();
  const loggedInUserName = (localStorage.getItem("userName") || "").trim();
  const loggedInUserEmail = (localStorage.getItem("userEmail") || localStorage.getItem("adminEmail") || "").trim().toLowerCase();
  // A browser can carry both a member email and an admin email; a team is recognised by either.
  const loggedInUserEmails = [localStorage.getItem("userEmail"), localStorage.getItem("adminEmail")]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);

  // A rating band, when the organizer set one, decides the Join button. Asked once per
  // page load, only for a signed-in member, and only when the event actually has a band.
  useEffect(() => {
    const hasBand = tournament && tournament.ratingBand
      && (Number(tournament.ratingBand.min) > 0 || Number(tournament.ratingBand.max) > 0);
    if (!hasBand || !loggedInUserEmail || !tournamentId) { setJoinGate(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/join-gate`, { headers: withAuthHeader() });
        const payload = await res.json().catch(() => null);
        if (!cancelled && res.ok && payload) setJoinGate(payload);
      } catch (err) {
        if (!cancelled) setJoinGate(null);
      }
    })();
    return () => { cancelled = true; };
    // tournamentId and API_BASE are declared below this effect; the callback reads them
    // after render, so only the values declared above belong in the dependency list.
  }, [tournament, loggedInUserEmail]);
  const hasPredictionToken = Boolean(localStorage.getItem("adminToken"));

  // Parse ID
  const queryParams = new URLSearchParams(window.location.search);
  const tournamentId = queryParams.get("id");
  const isTournamentEnded = String(tournament?.status || "").toLowerCase() === "completed";
  // For an online knockout the useful identifier on the roster is the Chess.com handle,
  // because that is who each person is when the game is played.
  const isOnlineKnockoutTournament = String(tournament?.type || "").trim().toLowerCase() === "online knockout";

  // What the shared bracket tree needs to render an online knockout: a Chess.com play
  // link per player, and the pairings left without a game past the tournament's end date.
  // Rounds advance by themselves, so the end date is the only clock. Campus knockouts get
  // null here and the tree renders exactly as before.
  const onlineBracketMeta = useMemo(() => {
    if (!isOnlineKnockoutTournament) return null;
    const playLinks = {};
    for (const entry of tournament?.entrants || []) {
      const name = String(entry.name || "").trim();
      const handle = String(entry.chessComUsername || "").trim();
      if (name && handle) playLinks[name] = `https://www.chess.com/play/online/new?opponent=${encodeURIComponent(handle)}`;
    }
    const now = Date.now();
    // Same rule the server uses: a date-only end date is the end of that day, in UTC.
    const endRaw = String(tournament?.endDate || "").trim();
    const endIso = /^\d{4}-\d{2}-\d{2}$/.test(endRaw) ? `${endRaw}T23:59:59Z` : endRaw;
    const endAt = endIso && !/^unknown$/i.test(endIso) ? new Date(endIso).getTime() : NaN;
    // Only a pairing whose two players are known can be played at all: a later round still
    // showing "Winner of R1-M2" is waiting on that earlier pairing, not on the organizer.
    const isRealPlayer = (name) => {
      const key = String(name || "").trim();
      return Boolean(key) && !/^(tbd|bye)$/i.test(key) && !/^winner of /i.test(key) && !/^loser of /i.test(key);
    };
    const waitingMatchCodes = [];
    if (Number.isFinite(endAt)) {
      for (const match of tournament?.matches || []) {
        const pending = !match.result || String(match.result).toLowerCase() === "pending";
        const playable = isRealPlayer(match.white) && isRealPlayer(match.black);
        if (pending && playable && now > endAt && match.matchCode) waitingMatchCodes.push(match.matchCode);
      }
    }
    return { playLinks, waitingMatchCodes };
  }, [isOnlineKnockoutTournament, tournament]);

  const chessHandleByName = useMemo(() => {
    const map = new Map();
    for (const entry of tournament?.entrants || []) {
      const key = String(entry.name || "").trim().toLowerCase();
      if (key && entry.chessComUsername) map.set(key, entry.chessComUsername);
    }
    return map;
  }, [tournament]);


  // An online knockout is an ordinary tournament everywhere except its bracket: the games
  // are played on Chess.com and their results come back on their own.

  const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
  const feedbackDismissalKey = tournamentId && loggedInUserEmail
    ? `zc-tournament-feedback-dismissed:${tournamentId}:${loggedInUserEmail}`
    : "";

// The final is the last round of the upper bracket, which is the round a longer series is
// recorded on. Empty bracket: no final.
const finalRoundOf = (matches) => (Array.isArray(matches) ? matches : [])
  .filter((match) => match && (!match.bracket || match.bracket === "upper"))
  .reduce((max, match) => Math.max(max, Number(match.round) || 0), 0);

// A bracket whose last round holds one match has a final; the last round is where a longer
// series is played, so that is the row the series scores are offered on.
const isFinalRoundMatch = (tournament, match) => {
  const last = finalRoundOf(tournament && tournament.matches);
  return last > 1 && Number(match && match.round) === last;
};

const SWISS_RESULT_OPTIONS = [
  { value: "Pending", label: "Pending" },
  { value: "1-0", label: "1 - 0 (White wins over the board)" },
  { value: "0-1", label: "0 - 1 (Black wins over the board)" },
  { value: "1-0F", label: "1 - 0F (White wins by forfeit)" },
  { value: "0-1F", label: "0 - 1F (Black wins by forfeit)" },
  { value: "1/2-1/2", label: "½ - ½ (Draw)" },
  { value: "0-0", label: "0 - 0 (Double forfeit)" },
];
// The full FIDE list lives in utils/fideStandings so the header, the CSV and the picker
// read the same names as the server's engine.
const SWISS_TIEBREAK_LABELS = TIEBREAK_LABELS;

const normalizeSwissResult = (result) => {
  if (!result) return "Pending";
  const r = String(result).trim();
  if (r === "1 - 0") return "1-0";
  if (r === "0 - 1") return "0-1";
  if (["1-0f", "1 - 0f", "1-0 (forfeit)"].includes(r.toLowerCase())) return "1-0F";
  if (["0-1f", "0 - 1f", "0-1 (forfeit)"].includes(r.toLowerCase())) return "0-1F";
  if (r === "½ - ½" || r === "Draw" || r === "1/2 - 1/2" || r === "0.5-0.5") return "1/2-1/2";
  if (r === "0 - 0") return "0-0";
  return r;
};

const formatSwissResult = (result) => {
  const norm = normalizeSwissResult(result);
  return norm === "1/2-1/2" ? "½ - ½" : norm === "0-0" ? "0 - 0 (Double forfeit)" : norm;
};

const isPredictionMatch = (match) => {
  const isRealPlayer = (name) => {
    const normalizedName = String(name || "").trim();
    return normalizedName &&
      !["bye", "tbd"].includes(normalizedName.toLowerCase()) &&
      !/^winner of\b/i.test(normalizedName);
  };
  return Boolean(match?._id && isRealPlayer(match.white) && isRealPlayer(match.black));
};

  // The first load brings the whole document. Every refresh after that - after a saved
  // result, a generated round, a removed player - asks for the board only: the matches, the
  // player list and the round state, a few kilobytes instead of a couple of hundred, and
  // merges it over what is already on screen so nothing else has to arrive again.
  const fetchTournamentDetails = async (forceFresh = false) => {
    if (!tournamentId) {
      setError("No tournament selected.");
      setIsLoading(false);
      return;
    }
    const boardOnly = forceFresh || tournamentLoadedRef.current;
    try {
      const url = boardOnly
        ? `${API_BASE}/api/tournaments/${tournamentId}/board?t=${Date.now()}`
        : `${API_BASE}/api/tournaments/${tournamentId}`;
      const res = await fetch(url, boardOnly ? { cache: "no-store" } : undefined);
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Could not connect to backend server on port 5000."); }
      if (!res.ok) throw new Error(data.error || "Tournament not found");
      if (boardOnly) {
        setTournament((prev) => (prev ? {
          ...prev,
          ...data,
          playersList: data.playersList || prev.playersList || [],
          matches: data.matches || prev.matches || [],
          registrations: data.registrations || prev.registrations || []
        } : data));
      } else {
        tournamentLoadedRef.current = true;
        setTournament(data);
        if (data.type === "Swiss") {
          setViewMode("table");
        } else {
          setViewMode("bracket");
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTournamentDetails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  useEffect(() => {
    if (!tournamentId) return undefined;
    let active = true;
    setPredictionsLoaded(false);
    setAdminPredictionVotes(null);
    const fetchPredictions = async () => {
      try {
        const token = localStorage.getItem("adminToken");
        const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/predictions`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load predictions.");
        if (!active) return;

        setTournament((current) => {
          if (!current) return current;
          const nextStatus = data.status || current.status;
          const nextEnabled = Boolean(data.enabled);
          return current.predictionsEnabled === nextEnabled && current.status === nextStatus
            ? current
            : { ...current, predictionsEnabled: nextEnabled, status: nextStatus };
        });
        setTournamentPredictions((data.matches || []).reduce((byMatchId, prediction) => {
          byMatchId[prediction.matchId] = prediction;
          return byMatchId;
        }, {}));
        setPredictionLeaderboard(Array.isArray(data.leaderboard) ? data.leaderboard : []);
        setPredictionPersonalStats(data.personal || null);
        setAdminPredictionVotes(Array.isArray(data.adminVotes) ? data.adminVotes : null);
        setPredictionsLoaded(true);
        setPredictionError("");
      } catch (requestError) {
        if (active) {
          setAdminPredictionVotes(null);
          setPredictionError(requestError.message);
        }
      }
    };

    fetchPredictions();
    const intervalId = isTournamentEnded ? null : window.setInterval(() => {
      if (!document.hidden) fetchPredictions();
    }, 20000);
    return () => {
      active = false;
      if (intervalId) window.clearInterval(intervalId);
    };
  }, [API_BASE, tournamentId, isTournamentEnded]);

  const jumpToNextPrediction = (roundMatches) => {
    if (!hasPredictionToken) {
      window.location.href = "/?login=true";
      return;
    }
    const nextMatch = roundMatches.find((match) => {
      const summary = tournamentPredictions[String(match._id)] || {};
      return summary.isOpen !== false && !summary.myVote;
    });
    if (!nextMatch) return;
    const row = document.getElementById(`prediction-match-${nextMatch._id}`);
    row?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => row?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true }), 250);
  };

  const handleCastMatchPrediction = async (matchId, winnerName) => {
    const token = localStorage.getItem("adminToken");
    if (!token) {
      notify("Please sign in to cast a prediction.", "warning");
      return;
    }

    const currentVote = String(tournamentPredictions[matchId]?.myVote || "").trim().toLowerCase();
    const removingVote = currentVote === String(winnerName || "").trim().toLowerCase();
    setPredictionSavingMatchId(matchId);
    setPredictionError("");
    let controller = null;
    let timeoutId = null;
    try {
      if (typeof AbortController !== "undefined") {
        controller = new AbortController();
        timeoutId = window.setTimeout(() => controller.abort(), 15000);
      }
      const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/predictions`, {
        method: removingVote ? "DELETE" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(removingVote ? { matchId } : { matchId, winnerName }),
        ...(controller ? { signal: controller.signal } : {})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save your prediction.");
      const prediction = data?.prediction || {};
      const match = tournament?.matches?.find((candidate) => String(candidate._id) === matchId);
      const white = prediction.white || match?.white;
      const black = prediction.black || match?.black;
      if (!white || !black) {
        const action = removingVote ? "removed" : "saved";
        throw new Error(`The ${action} prediction could not be matched to this pairing. Refresh the page and try again.`);
      }
      if (removingVote) {
        setTournamentPredictions((current) => ({
          ...current,
          [matchId]: {
            ...(current[matchId] || {}),
            ...prediction,
            matchId,
            white,
            black,
            myVote: null
          }
        }));
        notify("Your prediction has been removed.", "success");
        return;
      }

      setTournamentPredictions((current) => {
        const previous = current[matchId] || {};
        let whiteVotes = Number(previous.whiteVotes) || 0;
        let blackVotes = Number(previous.blackVotes) || 0;
        const previousVote = String(previous.myVote || "").trim().toLowerCase();
        const selectedVote = String(prediction.myVote || winnerName).trim().toLowerCase();
        const whiteName = String(white).trim().toLowerCase();
        const blackName = String(black).trim().toLowerCase();

        if (previousVote !== selectedVote) {
          if (previousVote === whiteName) whiteVotes = Math.max(0, whiteVotes - 1);
          if (previousVote === blackName) blackVotes = Math.max(0, blackVotes - 1);
          if (selectedVote === whiteName) whiteVotes += 1;
          if (selectedVote === blackName) blackVotes += 1;
        }

        const totalVotes = whiteVotes + blackVotes;
        const whitePercent = totalVotes ? Math.round((whiteVotes / totalVotes) * 100) : 0;
        return {
          ...current,
          [matchId]: {
            ...previous,
            ...prediction,
            matchId,
            white,
            black,
            myVote: prediction.myVote || winnerName,
            whiteVotes,
            blackVotes,
            totalVotes,
            whitePercent,
            blackPercent: totalVotes ? 100 - whitePercent : 0
          }
        };
      });
      notify("Your prediction has been saved. Tap the selected player again to remove it.", "success");
    } catch (requestError) {
      const errorMessage = requestError?.name === "AbortError"
        ? "Saving timed out. Refresh the vote totals before trying again; your vote may still have been recorded."
        : requestError?.message || "Could not save your prediction. Please try again.";
      setPredictionError(errorMessage);
      notify(errorMessage, "error");
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
      setPredictionSavingMatchId("");
    }
  };

  const handleTogglePredictions = async () => {
    const token = localStorage.getItem("adminToken");
    if (!token) {
      notify("Please sign in again to change tournament settings.", "warning");
      return;
    }

    const enabled = !Boolean(tournament?.predictionsEnabled);
    setPredictionSettingsSaving(true);
    try {
      const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/predictions/settings`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ enabled })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update prediction settings.");
      setTournament((current) => current ? { ...current, predictionsEnabled: data.predictionsEnabled } : current);
      if (!data.predictionsEnabled) {
        setActiveTournamentTab((current) => current === "tournament-predictions" ? "tournament-rules" : current);
        setActiveSectionState((current) => current === "tournament-predictions" ? "tournament-rules" : current);
      }
      notify(
        enabled
          ? "Match predictions are on. Participants will be emailed when pairings are ready."
          : "Match predictions and pairing emails are off.",
        "success"
      );
    } catch (requestError) {
      notify(requestError.message, "error");
    } finally {
      setPredictionSettingsSaving(false);
    }
  };

  // Modals state
  const [playerModalOpen, setPlayerModalOpen] = useState(false);
  const [playerForm, setPlayerForm] = useState({ name: "", rating: "", major: "", email: "" });
  const [dbUsers, setDbUsers] = useState([]);
  const [loadingDbUsers, setLoadingDbUsers] = useState(false);
  const [addParticipantMode, setAddParticipantMode] = useState("database"); // "database" | "manual"
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [selectedDbUser, setSelectedDbUser] = useState(null);

  const fetchDbUsers = async () => {
    if (dbUsers.length > 0) return;
    setLoadingDbUsers(true);
    try {
      const token = localStorage.getItem("adminToken");
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch(`${API_BASE}/api/users`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setDbUsers(data);
        }
      }
    } catch (e) {
      console.warn("Failed to fetch database users:", e.message);
    } finally {
      setLoadingDbUsers(false);
    }
  };

  useEffect(() => {
    if (playerModalOpen) {
      fetchDbUsers();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerModalOpen]);

  const checkUserInTournament = (user) => {
    if (!tournament || !user) return false;
    const uName = (user.name || "").trim().toLowerCase();
    const uEmail = (user.email || "").trim().toLowerCase();
    const inPlayersList = (tournament.playersList || []).some(
      (p) => (p.name || "").trim().toLowerCase() === uName
    );
    const inRegistrations = (tournament.registrations || []).some(
      (r) => (r.email || "").trim().toLowerCase() === uEmail || (r.name || "").trim().toLowerCase() === uName
    );
    return inPlayersList || inRegistrations;
  };

  const getUserBestRating = (user) => {
    if (!user) return 1200;
    return (
      (user.fideRating > 0 && user.fideRating) ||
      (user.chessComRating > 0 && user.chessComRating) ||
      (user.lichessRating > 0 && user.lichessRating) ||
      (user.rating > 0 && user.rating) ||
      1200
    );
  };

  const handleSelectDbUser = (user) => {
    setSelectedDbUser(user);
    const bestRating = getUserBestRating(user);
    setPlayerForm({
      name: user.name || "",
      rating: bestRating,
      major: user.major || "General / Foundation Year",
      email: user.email || ""
    });
  };

  const filteredDbUsers = dbUsers.filter((u) => {
    if (!userSearchQuery.trim()) return true;
    const q = userSearchQuery.trim().toLowerCase();
    return (
      (u.name && u.name.toLowerCase().includes(q)) ||
      (u.email && u.email.toLowerCase().includes(q)) ||
      (u.major && u.major.toLowerCase().includes(q)) ||
      (u.chessTitle && u.chessTitle.toLowerCase().includes(q))
    );
  });

  const tournamentLoadedRef = useRef(false);
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [matchForm, setMatchForm] = useState({ round: 1, white: "", black: "", result: "1-0", matchTime: "" });

  // Schedule Match Modal State (effortless visual date & time picker + mutual free time matching)
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [schedulingMatchData, setSchedulingMatchData] = useState({ matchId: null, date: "", time: "10:00", white: "", black: "" });
  const [arbiterNote, setArbiterNote] = useState("");
  const [isSubmittingSchedule, setIsSubmittingSchedule] = useState(false);
  const [scheduleSuccessMessage, setScheduleSuccessMessage] = useState("");

  const getNextDateForDay = (dayName, baseDateStr) => {
    const dayIndexMap = { 'Sunday': 0, 'Monday': 1, 'Tuesday': 2, 'Wednesday': 3, 'Thursday': 4 };
    const targetDay = dayIndexMap[dayName];
    if (targetDay === undefined) return baseDateStr || new Date().toISOString().split('T')[0];

    const base = baseDateStr ? new Date(baseDateStr) : new Date();
    if (isNaN(base.getTime())) return new Date().toISOString().split('T')[0];

    const currentDay = base.getDay();
    let diff = targetDay - currentDay;
    if (diff < 0) diff += 7;
    const targetDate = new Date(base.getTime() + diff * 86400000);
    return targetDate.toISOString().split('T')[0];
  };

  const handleDispatchScheduleNotice = async (isArbiterOverride = false) => {
    const formatted = formatPickerToSchedule(schedulingMatchData.date, schedulingMatchData.time);
    if (!formatted) {
      notify("Please select a date and time first.", "warning");
      return;
    }
    setIsSubmittingSchedule(true);
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/matches/${schedulingMatchData.matchId}/schedule-notice`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          senderName: isArbiterOverride ? "Tournament Arbiter" : (localStorage.getItem("userName") || "Competitor"),
          senderEmail: localStorage.getItem("userEmail") || "",
          matchTime: formatted,
          isArbiterOverride,
          arbiterNote: isArbiterOverride ? arbiterNote : undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to dispatch schedule notice");

      setScheduleSuccessMessage(isArbiterOverride ? "👑 Official Arbiter Schedule set and players notified!" : "📨 Match proposal dispatched and opponent alerted!");
      fetchTournamentDetails();
      setTimeout(() => {
        setScheduleModalOpen(false);
        setScheduleSuccessMessage("");
      }, 1200);
    } catch (err) {
      notify("Schedule error: " + err.message, "error");
    } finally {
      setIsSubmittingSchedule(false);
    }
  };

  const handleSend15MinReminder = async () => {
    if (!schedulingMatchData?.matchId) return;
    setIsSubmittingSchedule(true);
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/matches/${schedulingMatchData.matchId}/send-15min-reminder`, {
        method: "POST",
        headers: withAuthHeader()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send 15-minute reminder");

      setScheduleSuccessMessage("⏰ 15-Minute Game Alert & Rules dispatched to both players via email & notification!");
      fetchTournamentDetails();
      setTimeout(() => {
        setScheduleModalOpen(false);
        setScheduleSuccessMessage("");
      }, 1500);
    } catch (err) {
      notify("Reminder error: " + err.message, "error");
    } finally {
      setIsSubmittingSchedule(false);
    }
  };

  // Edit Tournament Modal State
  const [editModalOpen, setEditModalOpen] = useState(false);

  // The rating source the edit form loaded, so a save that leaves it alone does not post it.
  const editRatingSourceRef = useRef(null);
  const [editForm, setEditForm] = useState({
    title: "",
    type: "Swiss",
    status: "Upcoming",
    startDate: "",
    endDate: "",
    time: "",
    location: "",
    rounds: 5,
    tieBreakOrder: ["DE", "BH-C1", "SB"],
    organisers: [],
    ratingSource: { source: "chesscom", timeControl: "blitz", fallback: "1400" },
    description: "",
    image: ""
  });

  useEffect(() => {
    const modalOpen = playerModalOpen || matchModalOpen || editModalOpen || scheduleModalOpen || Boolean(selectedPlayerModal);
    if (!modalOpen) return undefined;

    const handleEscape = (event) => {
      if (event.key !== "Escape") return;
      setPlayerModalOpen(false);
      setMatchModalOpen(false);
      setEditModalOpen(false);
      setScheduleModalOpen(false);
      setSelectedPlayerModal(null);
    };

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [playerModalOpen, matchModalOpen, editModalOpen, scheduleModalOpen, selectedPlayerModal]);

  // What has been typed into each organiser search box, so the list can be filtered by
  // name instead of scrolling every member in the club.
  const [organiserQuery, setOrganiserQuery] = useState({});

  const handleOpenEditModal = () => {
    if (!tournament) return;
    // Where the ratings come from is fixed once Round 1 is drawn, and the server refuses a
    // save that changes it. The form fills its own defaults for a tournament that never set
    // one, so the value it loaded is kept here and an untouched field is not sent back.
    editRatingSourceRef.current = {
      // The values the form itself starts with, defaults included: what matters is whether
      // the organiser changed the field, not how the stored record happens to be spelled.
      source: tournament.ratingSource?.source || "chesscom",
      timeControl: tournament.ratingSource?.timeControl || "blitz",
      fallback: tournament.ratingSource?.fallback != null ? String(tournament.ratingSource.fallback) : "1400"
    };
    setEditForm({
      title: tournament.title || "",
      type: tournament.type || "Swiss",
      status: tournament.status || "Upcoming",
      startDate: tournament.startDate || "",
      endDate: tournament.endDate && tournament.endDate !== "Unknown" ? tournament.endDate : "",
      time: tournament.time || "",
      location: tournament.location || "Zewail Chess Club",
      organisers: (tournament.organisers || []).map((person) => ({ email: person.email || '', memberId: person.memberId || '', role: person.role || '', name: person.name || '' })),
      rounds: tournament.rounds || 5,
      // How long the final is. Two is the club's standard two-game match and is what a
      // tournament recorded before this setting existed keeps doing.
      finalBestOf: effectiveFinalBestOf(tournament),
      tieBreakOrder: Array.isArray(tournament.tieBreakOrder) ? tournament.tieBreakOrder : ["DE", "BH-C1", "SB"],
      ratingSource: {
        source: tournament.ratingSource?.source || "chesscom",
        timeControl: tournament.ratingSource?.timeControl || "blitz",
        fallback: tournament.ratingSource?.fallback != null ? String(tournament.ratingSource.fallback) : "1400"
      },
      description: tournament.description || "",
      image: tournament.image || "",
      imageUrl: tournament.imageUrl || ""
    });
    // The organiser search needs the member list, which otherwise only loads for the
    // add-player modal.
    fetchDbUsers();
    setEditModalOpen(true);
  };

  const handleEditTournamentSubmit = async (e) => {
    e.preventDefault();
    try {
      // The document now carries the image as a URL, not as bytes. Posting an empty image
      // back would wipe the stored one, so leave the field out unless the organizer picked
      // a new file or removed the image on purpose.
      const payload = { ...editForm };
      delete payload.imageUrl;
      // An untouched rating source is left out of the save entirely: sending the form's
      // default would read as a change to something the competition fixed at the start.
      const loaded = editRatingSourceRef.current;
      const sent = payload.ratingSource || {};
      if (loaded && String(sent.source || "") === String(loaded.source || "")
        && String(sent.timeControl || "") === String(loaded.timeControl || "")
        && String(sent.fallback == null ? "" : sent.fallback) === String(loaded.fallback || "")) {
        delete payload.ratingSource;
      }
      if (!payload.image && editForm.imageUrl && !editForm.imageRemoved) delete payload.image;
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload)
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (err) { throw new Error("Invalid server response"); }
      if (!res.ok) throw new Error(data.error || "Failed to update tournament");
      // A save that answers 200 but comes back without the value it was given has not saved
      // it. Saying so is better than a success message over an unchanged record.
      const sentFinal = payload.finalBestOf;
      const keptFinal = data?.data?.finalBestOf;
      if (sentFinal !== undefined && keptFinal !== undefined && Number(keptFinal) !== Number(sentFinal)) {
        throw new Error("the server kept the old final length");
      }
      notify("Tournament information updated successfully.", "success");
      setEditModalOpen(false);
      fetchTournamentDetails();
    } catch (err) {
      notify("Error updating tournament: " + err.message, "error");
    }
  };

  const handleJoinTournament = async () => {
    if (!isLoggedIn || !loggedInUserEmail) {
      window.location.href = "/?login=true";
      return;
    }

    try {
      const userRes = await fetch(`${API_BASE}/api/profile?me=1`, { headers: withAuthHeader() });
      const userData = await userRes.json();
      const name = userData.name || loggedInUserEmail.split("@")[0];

      // Knockout registration requires saved availability.
      const isKnockout = isKnockoutTournament(tournament?.type);

      if (isKnockout && (!Array.isArray(userData.availability) || userData.availability.length === 0)) {
        window.location.href = createKnockoutAvailabilityWalkthroughUrl(
          window.location.pathname + window.location.search + window.location.hash
        );
        return;
      }

      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/register`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ email: loggedInUserEmail, name }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.requiresAvailability || data.requiresChessIdentity) {
          window.location.href = createKnockoutAvailabilityWalkthroughUrl(
            window.location.pathname + window.location.search + window.location.hash
          );
          return;
        }
        throw new Error(data.error || "Failed to register for tournament");
      }

      notify("Successfully registered for " + (tournament.title || "the tournament") + ".", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleLeaveTournament = async () => {
    if (!isLoggedIn || !loggedInUserEmail) {
      window.location.href = "/?login=true";
      return;
    }

    const registration = (tournament?.registrations || []).find(
      (entry) => entry.email?.trim().toLowerCase() === loggedInUserEmail
    );
    const playerName = registration?.name || loggedInUserName || loggedInUserEmail.split("@")[0];

    if (!window.confirm(`Leave ${tournament?.title || "this tournament"}? You can join again while registration is open.`)) {
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/leave`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ email: loggedInUserEmail, name: playerName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to leave tournament");

      notify("You have left the tournament.", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleSetMatchSchedule = (matchId, currentTime, white = "", black = "") => {
    let defaultD = extractDateForPicker(currentTime);
    let defaultT = extractTimeForPicker(currentTime);

    if (!currentTime && white && black && white !== "BYE" && black !== "BYE" && white !== "TBD" && black !== "TBD") {
      const pAvailMap = tournament?.playersAvailability || {};
      const wAvail = pAvailMap[white.trim()] || pAvailMap[white.trim().toLowerCase()] || [];
      const bAvail = pAvailMap[black.trim()] || pAvailMap[black.trim().toLowerCase()] || [];
      const mutuals = findCommonFreeSlots(wAvail, bAvail);
      if (mutuals.length > 0) {
        const firstSlot = mutuals[0];
        const h24 = Math.floor(firstSlot.fromMinutes / 60);
        const m24 = firstSlot.fromMinutes % 60;
        defaultT = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
        defaultD = getNextDateForDay(firstSlot.day, tournament?.startDate);
      }
    }

    if (!defaultD) defaultD = tournament?.startDate || new Date().toISOString().split("T")[0];
    if (!defaultT) defaultT = "10:00";

    setSchedulingMatchData({ matchId, date: defaultD, time: defaultT, white, black });
    setArbiterNote("");
    setScheduleSuccessMessage("");
    setScheduleModalOpen(true);
  };

  const handleAddPlayerSubmit = async (e) => {
    e.preventDefault();
    if (!playerForm.name || playerForm.rating === "" || !playerForm.major) {
      notify("Player name, rating, and major are required.", "warning");
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/players`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: playerForm.name.trim(),
          rating: Number(playerForm.rating) || 1200,
          major: playerForm.major.trim(),
          email: playerForm.email ? playerForm.email.trim() : ""
        })
      });
      const text = await res.text();
      let result;
      try { result = JSON.parse(text); } catch (e) { throw new Error("Could not parse server response."); }
      if (!res.ok) {
        throw new Error(result.error || "Failed to add player.");
      }
      notify(`✓ Player "${playerForm.name}" added to tournament successfully!`, "success");
      setPlayerForm({ name: "", rating: "", major: "", email: "" });
      setSelectedDbUser(null);
      setUserSearchQuery("");
      setPlayerModalOpen(false);
      fetchTournamentDetails();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleAddMatchSubmit = async (e) => {
    e.preventDefault();
    if (!matchForm.white || !matchForm.black) {
      notify("Please fill in both player names.", "warning");
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/matches`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(matchForm)
      });
      const text = await res.text();
      let result;
      try { result = JSON.parse(text); } catch (e) { throw new Error("Could not parse server response."); }
      if (!res.ok) {
        throw new Error(result.error || "Failed to add match result.");
      }
      setMatchForm({ round: matchForm.round, white: "", black: "", result: "1-0", matchTime: "" });
      setMatchModalOpen(false);
      fetchTournamentDetails();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleUpdateMatch = async (matchId, updateData) => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/matches/${matchId}`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(updateData)
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server"); }
      if (!res.ok) throw new Error(data.error || "Failed to update match");
      fetchTournamentDetails();
      return true;
    } catch (err) {
      notify("Error updating match: " + err.message, "error");
      return false;
    }
  };

  // The third-place match is derived from the semi-finals, so it has no match of its own. Its
  // time is saved on the tournament, which is what the bracket card reads back.
  // The final's length, written on its own from the bracket panel. One field, one request,
  // so it does not depend on the whole edit form being saved correctly.
  const handleSetFinalLength = async (bestOf) => {
    const games = Number(bestOf);
    if (!Number.isFinite(games)) return false;
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ finalBestOf: games })
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server"); }
      if (!res.ok) throw new Error(data.error || "Failed to update the final length");
      // The save is only real if the record comes back carrying it.
      const saved = Number(data?.data?.finalBestOf);
      if (saved !== games) throw new Error("The server did not keep the final length");
      notify(`Final set to best of ${games}.`, "success");
      fetchTournamentDetails();
      return true;
    } catch (err) {
      notify("Error updating the final length: " + err.message, "error");
      return false;
    }
  };

  const handleSetThirdPlaceTime = async (matchTime) => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ thirdPlaceMatchTime: matchTime })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save the third-place time");
      fetchTournamentDetails();
      notify("Third-place time saved.", "success");
      return true;
    } catch (err) {
      notify("Error saving the third-place time: " + err.message, "error");
      return false;
    }
  };

  // The third-place card has no match document, so its result is saved on the tournament,
  // through the same route its time already uses. Same seven values as a match result.
  const handleSetThirdPlaceResult = async (result) => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ thirdPlaceResult: result })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save the third-place result");
      fetchTournamentDetails();
      notify(result === "Pending" ? "Third-place result set back to pending." : "Third-place result saved.", "success");
      return true;
    } catch (err) {
      notify("Error saving the third-place result: " + err.message, "error");
      return false;
    }
  };

  const handleReplaceByeOpponent = async (match, opponentName) => {
    const updated = await handleUpdateMatch(match._id, { black: opponentName });
    if (updated) {
      notify(`BYE for "${match.white}" replaced with ${opponentName}. The match is now pending.`, "success");
    }
  };

  // One place for the team registration calls, so every button reports the server's answer.
  const callTeamApi = async (path, options = {}) => {
    setTeamBusy(path);
    setTeamNotice("");
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        method: options.method || "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: options.body ? JSON.stringify(options.body) : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That did not work.");
      setTeamNotice(data.message || "Done.");
      fetchTournamentDetails();
      return data;
    } catch (err) {
      setTeamNotice(err.message);
      return null;
    } finally {
      setTeamBusy("");
    }
  };

  const handleCreateTeam = async () => {
    if (!teamName.trim()) { setTeamNotice("Give the team a name."); return; }
    const created = await callTeamApi(`/api/tournaments/${tournamentId}/teams`, { body: { name: teamName.trim() } });
    if (created) { setTeamName(""); setTeamFormOpen(false); }
  };

  const handleAskToJoinTeam = (name) => callTeamApi(`/api/tournaments/${tournamentId}/teams/${encodeURIComponent(name)}/join`);

  const handleTeamRequestDecision = (name, email, decision) => callTeamApi(
    `/api/tournaments/${tournamentId}/teams/${encodeURIComponent(name)}/requests/${encodeURIComponent(email)}/${decision}`
  );

  const handleGenerateNextRound = async () => {
    // Check for pending matches in frontend first
    const pendingMatches = (tournament?.matches || []).filter(m => !m.result || m.result === "Pending");
    if (pendingMatches.length > 0) {
      notify(`⚠️ Cannot generate next round! There are still ${pendingMatches.length} pending match(es) in the current round. Please select all match results first.`, "warning");
      return;
    }

    // A team event is drawn from its teams, not from the player list, so it has its own
    // check and its own endpoint. Individual Swiss below is untouched.
    if (isTeamEventTournament) {
      if ((tournament?.teams || []).length < 2) {
        notify("⚠️ A team event needs at least two teams before the first round can be drawn.", "warning");
        return;
      }
      try {
        const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/generate-team-swiss-round`, {
          method: "POST",
          headers: withAuthHeader({ "Content-Type": "application/json" })
        });
        const text = await res.text();
        let data;
        try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server."); }
        if (!res.ok) throw new Error(data.error || "Failed to draw the team round");
        notify(data.message || "Team round drawn!", "success");
        fetchTournamentDetails();
      } catch (err) {
        notify("Error drawing the team round: " + err.message, "error");
      }
      return;
    }

    // Enforce minimum players requirement for Swiss tournaments before the first round starts
    const isFirstRound = !tournament?.matches || tournament.matches.length === 0;
    const minPlayersRequired = tournament?.rounds ? tournament.rounds + 1 : 2;
    if (isFirstRound && (tournament?.playersList?.length || 0) < minPlayersRequired) {
      notify(`⚠️ Not enough players! A ${tournament.rounds}-round Swiss tournament requires at least ${minPlayersRequired} players to begin. Currently registered: ${tournament?.playersList?.length || 0}`, "warning");
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/generate-swiss-round`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" })
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server. Check backend terminal on port 5000."); }
      if (!res.ok) throw new Error(data.error || "Failed to generate Swiss pairings");
      notify(data.message || "Next round pairings generated!", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify("Error generating pairings: " + err.message, "error");
    }
  };

  const handleGenerateKnockoutBracket = async (shuffle = false) => {
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/generate-knockout-round`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ shuffle })
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server."); }
      if (!res.ok) throw new Error(data.error || "Failed to generate bracket");
      notify(data.message || "Knockout bracket generated successfully!", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify("Error generating bracket: " + err.message, "error");
    }
  };

  const handleGenerateNextKnockoutRound = async () => {
    const pendingMatches = (tournament?.matches || []).filter(m => !m.result || m.result === "Pending");
    if (pendingMatches.length > 0) {
      notify(`⚠️ Cannot generate next round! There are still ${pendingMatches.length} pending match(es) in the current round. Please score all matches first.`, "warning");
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/generate-knockout-round`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" })
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server."); }
      if (!res.ok) throw new Error(data.error || "Failed to generate next round");
      notify(data.message || "Next round matchups generated successfully!", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify("Error generating next round: " + err.message, "error");
    }
  };

  const handleResetBracket = async () => {
    if (!window.confirm("⚠️ Are you sure you want to reset the entire tournament bracket? This will remove all generated matches so you can generate a fresh bracket.")) {
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/matches`, {
        method: "DELETE",
        headers: withAuthHeader()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to reset bracket");
      notify("Bracket reset successfully. You can now generate a fresh bracket.", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify("Error resetting bracket: " + err.message, "error");
    }
  };

  const handleRollbackLastRound = async () => {
    if (!window.confirm("⚠️ Are you sure you want to rollback the last round? This will permanently delete all pairings and scores for the latest round!")) {
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/rounds/last`, {
        method: "DELETE",
        headers: withAuthHeader()
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server."); }
      if (!res.ok) throw new Error(data.error || "Failed to rollback round");
      notify(data.message || "Last round rolled back successfully!", "success");
      fetchTournamentDetails();
    } catch (err) {
      notify("Error rolling back round: " + err.message, "error");
    }
  };

  const handleRemovePlayer = async (playerName) => {
    if (!window.confirm(`⚠️ Are you sure you want to remove player "${playerName}" from this tournament? They will be removed from standing lists and will not be paired in future rounds.`)) {
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/players/${encodeURIComponent(playerName)}`, {
        method: "DELETE",
        headers: withAuthHeader()
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("Invalid response from server."); }
      if (!res.ok) throw new Error(data.error || "Failed to remove player");
      if (data?.data) {
        setTournament((prev) => ({
          ...(prev || {}),
          ...data.data,
          playersList: data.data.playersList || [],
          registrations: data.data.registrations || [],
          matches: data.data.matches || prev?.matches || []
        }));
      }
      notify(data.message || "Player removed successfully!", "success");
      fetchTournamentDetails(true);
    } catch (err) {
      notify("Error removing player: " + err.message, "error");
    }
  };

  const handleUpdateTournamentStatus = async (newStatus) => {
    try {
      const payload = { status: newStatus };
      if (newStatus === "Completed") {
        if (isSwissFormat && swissStandings && swissStandings.length > 0) {
          payload.winner = swissStandings[0].name;
          payload.podium = swissStandings.slice(0, 3).map((p, idx) => ({
            place: idx + 1,
            name: p.name,
            points: p.points
          }));
        } else {
          const matches = tournament?.matches || [];
          if (matches.length > 0) {
            const maxRound = Math.max(...matches.map(m => m.round || 1));
            const finalMatch = matches.find(m => m.round === maxRound);
            if (finalMatch && finalMatch.result) {
              if (finalMatch.result === "1-0") payload.winner = finalMatch.white;
              else if (finalMatch.result === "0-1") payload.winner = finalMatch.black;
            }
          }
        }
      }
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update tournament status");
      notify(`Tournament status updated to "${newStatus}".`, "success");
      fetchTournamentDetails();
    } catch (err) {
      notify("Error updating status: " + err.message, "error");
    }
  };

  // eslint-disable-next-line no-unused-vars
  const handleDispatchCertificates = async () => {
    if (isSwissFormat && swissStandings.length > 0) {
      const sMap = {};
      swissStandings.forEach((p, i) => { sMap[p.name] = { rank: i, points: p.points }; });
      return handleMassEmailCertificates(swissStandings, sMap);
    }
    return handleMassEmailCertificates();
  };

  // Export Official Tournament Summary Card as PNG Image
  const handleExportPNG = async () => {
    if (!tournament) return;
    const cleanTitle = (tournament.title || "ZC_Chess_Tournament").replace(/[^\w\s-]/g, "").trim();

    const canvas = document.createElement("canvas");
    const width = 1200;
    const height = 675;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Background gradient: Dark luxury chess theme
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, "#14110d");
    bgGrad.addColorStop(0.5, "#0d0b08");
    bgGrad.addColorStop(1, "#18140e");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle gold accent glow
    const goldGlow = ctx.createRadialGradient(width / 2, 0, 10, width / 2, 0, 550);
    goldGlow.addColorStop(0, "rgba(243, 193, 68, 0.2)");
    goldGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = goldGlow;
    ctx.fillRect(0, 0, width, height);

    // Outer border & framing
    ctx.strokeStyle = "rgba(243, 193, 68, 0.65)";
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, width - 40, height - 40);

    ctx.strokeStyle = "rgba(243, 193, 68, 0.22)";
    ctx.lineWidth = 1;
    ctx.strokeRect(28, 28, width - 56, height - 56);

    // Corner gold accents
    const drawCorner = (x, y, dx, dy) => {
      ctx.strokeStyle = "#f3c144";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + dx * 28, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * 28);
      ctx.stroke();
    };
    drawCorner(20, 20, 1, 1);
    drawCorner(width - 20, 20, -1, 1);
    drawCorner(20, height - 20, 1, -1);
    drawCorner(width - 20, height - 20, -1, -1);

    // Load and draw club crest logo
    const logo = new Image();
    logo.crossOrigin = "anonymous";
    await new Promise((resolve) => {
      logo.onload = () => resolve(true);
      logo.onerror = () => resolve(false);
      logo.src = "/Icons/chess-clublogo.png";
      setTimeout(resolve, 350);
    });

    if (logo.complete && logo.naturalWidth > 0) {
      ctx.drawImage(logo, 55, 45, 65, 65);
    } else {
      ctx.font = "40px sans-serif";
      ctx.fillText("♟️", 65, 90);
    }

    // Header texts
    ctx.font = "bold 16px 'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = "#f3c144";
    ctx.textAlign = "left";
    ctx.fillText("ZEWAIL CITY CHESS CLUB", 135, 68);

    ctx.font = "13px 'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = "#a8a296";
    ctx.fillText("OFFICIAL CHAMPIONSHIP & TOURNAMENT REPORT", 135, 92);

    // Status Badge on top right
    const statusText = (tournament.status || "Completed").toUpperCase();
    const statusBg = tournament.status === "Ongoing" ? "#e67e22" : (tournament.status === "Upcoming" ? "#2ecc71" : "#f3c144");
    ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
    ctx.beginPath();
    ctx.roundRect(width - 215, 48, 160, 36, 18);
    ctx.fill();
    ctx.strokeStyle = statusBg;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = "bold 13px 'Inter', sans-serif";
    ctx.fillStyle = statusBg;
    ctx.textAlign = "center";
    ctx.fillText(`● ${statusText}`, width - 135, 71);

    // Dividing header line
    ctx.strokeStyle = "rgba(243, 193, 68, 0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(55, 125);
    ctx.lineTo(width - 55, 125);
    ctx.stroke();

    // Tournament Title
    ctx.textAlign = "left";
    ctx.font = "bold 32px 'Inter', sans-serif";
    ctx.fillStyle = "#ffffff";
    const titleText = tournament.title || "Championship Tournament";
    ctx.fillText(titleText.length > 40 ? titleText.substring(0, 38) + "..." : titleText, 55, 172);

    // Metadata pills row (Format, Date, Location, Players)
    const metaPills = [
      `🏆 ${tournament.type || "Swiss"}`,
      `📅 ${tournament.startDate || "2026"}`,
      `📍 ${tournament.location || "Academic Building"}`,
      `👥 ${(tournament.playersList || tournament.registrations || []).length} Players`
    ];
    let curX = 55;
    ctx.font = "bold 13px 'Inter', sans-serif";
    metaPills.forEach((pill) => {
      const textW = ctx.measureText(pill).width;
      ctx.fillStyle = "rgba(243, 193, 68, 0.1)";
      ctx.beginPath();
      ctx.roundRect(curX, 192, textW + 24, 30, 8);
      ctx.fill();
      ctx.strokeStyle = "rgba(243, 193, 68, 0.35)";
      ctx.stroke();

      ctx.fillStyle = "#f3c144";
      ctx.fillText(pill, curX + 12, 212);
      curX += textW + 34;
    });

    // Podium Showcase Cards
    const p1 = podiumP1?.name || (tournament.winner || "TBD");
    const p2 = podiumP2?.name || "TBD";
    const p3 = podiumP3?.name || "TBD";

    const podiumCards = [
      { place: "🥇 Champion", name: p1, subtitle: podiumP1?.points ? `${podiumP1.points} pts` : "1st Place", border: "#f3c144", bg: "rgba(243, 193, 68, 0.15)", glow: true },
      { place: "🥈 2nd Place", name: p2, subtitle: podiumP2?.points ? `${podiumP2.points} pts` : "Runner-up", border: "#c0c0c0", bg: "rgba(192, 192, 192, 0.08)", glow: false },
      { place: "🥉 3rd Place", name: p3, subtitle: podiumP3?.points ? `${podiumP3.points} pts` : "Podium Finisher", border: "#cd7f32", bg: "rgba(205, 127, 50, 0.08)", glow: false }
    ];

    const cardW = 330;
    const cardH = 245;
    const startX = 55;
    const startY = 250;
    const gap = 50;

    podiumCards.forEach((c, idx) => {
      const cx = startX + idx * (cardW + gap);

      // Card background
      ctx.fillStyle = c.bg;
      ctx.beginPath();
      ctx.roundRect(cx, startY, cardW, cardH, 16);
      ctx.fill();

      // Card border
      ctx.strokeStyle = c.border;
      ctx.lineWidth = c.glow ? 2.5 : 1.5;
      ctx.stroke();

      // Header badge
      ctx.fillStyle = c.border;
      ctx.font = "bold 16px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(c.place, cx + cardW / 2, startY + 45);

      // Divider inside card
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
      ctx.beginPath();
      ctx.moveTo(cx + 20, startY + 65);
      ctx.lineTo(cx + cardW - 20, startY + 65);
      ctx.stroke();

      // Player Name
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 20px 'Inter', sans-serif";
      const displayName = c.name.length > 20 ? c.name.substring(0, 18) + "..." : c.name;
      ctx.fillText(displayName, cx + cardW / 2, startY + 125);

      // Subtitle / Points
      ctx.fillStyle = "#a8a296";
      ctx.font = "14px 'Inter', sans-serif";
      ctx.fillText(c.subtitle, cx + cardW / 2, startY + 160);

      // Decorative chess icon
      ctx.font = "24px sans-serif";
      ctx.fillText(idx === 0 ? "👑" : (idx === 1 ? "⚔️" : "🛡️"), cx + cardW / 2, startY + 208);
    });

    // Footer bar
    ctx.strokeStyle = "rgba(243, 193, 68, 0.2)";
    ctx.beginPath();
    ctx.moveTo(55, height - 70);
    ctx.lineTo(width - 55, height - 70);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#8e8677";
    ctx.font = "12px 'Inter', sans-serif";
    ctx.fillText("Official Record Verified • Zewail City of Science and Technology", 55, height - 38);

    ctx.textAlign = "right";
    ctx.fillStyle = "#f3c144";
    ctx.font = "bold 12px 'Inter', sans-serif";
    ctx.fillText("zc-chess-club.vercel.app", width - 55, height - 38);

    // Trigger download as PNG
    const dataUrl = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `${cleanTitle.replace(/\s+/g, "_")}_Official_Report.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportPredictionResultsPNG = async () => {
    if (!tournament || predictionResultRows.length === 0) return;
    setPredictionExporting(true);
    try {
      const width = 1400;
      const rowHeight = 68;
      const roundHeaderHeight = 42;
      const roundCount = new Set(predictionResultRows.map((row) => row.round)).size;
      // The rows start below the title block and the column header, so the frame has to count those
      // too, and leave the closing note its own strip under the last row instead of sitting on it.
      const height = 300 + 46 + predictionResultRows.length * rowHeight + roundCount * roundHeaderHeight + 110;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not prepare the prediction results image.");

      ctx.fillStyle = "#100e0a";
      ctx.fillRect(0, 0, width, height);
      const glow = ctx.createRadialGradient(width / 2, 0, 10, width / 2, 0, 650);
      glow.addColorStop(0, "rgba(243, 193, 68, 0.18)");
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, 310);
      ctx.strokeStyle = "rgba(243, 193, 68, 0.55)";
      ctx.lineWidth = 2;
      ctx.strokeRect(22, 22, width - 44, height - 44);

      ctx.textAlign = "left";
      ctx.fillStyle = "#f3c144";
      ctx.font = "700 17px Arial, sans-serif";
      ctx.fillText("ZEWAIL CITY CHESS CLUB", 62, 70);
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 34px Arial, sans-serif";
      ctx.fillText("Prediction Results", 62, 125);
      ctx.fillStyle = "#b7af9f";
      ctx.font = "18px Arial, sans-serif";
      ctx.fillText(String(tournament.title || "Tournament").slice(0, 90), 62, 160);

      const statY = 192;
      ctx.fillStyle = "rgba(243, 193, 68, 0.1)";
      ctx.beginPath();
      ctx.roundRect(62, statY, 410, 76, 12);
      ctx.fill();
      ctx.strokeStyle = "rgba(243, 193, 68, 0.35)";
      ctx.stroke();
      ctx.fillStyle = "#f3c144";
      ctx.font = "700 24px Arial, sans-serif";
      ctx.fillText(
        predictionResultStats.accuracy === null ? "—" : `${predictionResultStats.accuracy}%`,
        84,
        statY + 34
      );
      ctx.fillStyle = "#d5cebf";
      ctx.font = "15px Arial, sans-serif";
      ctx.fillText(
        `${predictionResultStats.correct} correct of ${predictionResultStats.scored} decisive crowd picks`,
        84,
        statY + 59
      );

      // Every player's face, resolved the way the posters do it: their own photo when the club has
      // one, the default avatar when it does not. Loaded before the rows are drawn, so no row can
      // come out faceless because a picture was still on its way.
      const avatarSize = Math.round(rowHeight * 0.4);
      const avatarRadius = avatarSize / 2;
      const avatarNames = Array.from(new Set(
        predictionResultRows
          .flatMap((row) => [row.white, row.black])
          .map((name) => String(name || "").trim())
          .filter(Boolean)
      ));
      const avatarImages = new Map();
      await Promise.all(avatarNames.map((name) => new Promise((resolve) => {
        // Only a face proven to belong to the player: the static club photos are keyed by a name,
        // so a second member with the same name would inherit a stranger's picture.
        const source = getPlayerAvatarUrl(name, tournament?.playerAvatars, { allowStaticClubPhotos: false });
        const loadFace = (src, attempt) => {
          const image = new Image();
          // Same-origin club photos load as they are; asking for CORS keeps a picture from any other
          // host from tainting the canvas, which would make the whole export throw.
          image.crossOrigin = "anonymous";
          image.onload = () => { avatarImages.set(name, image); resolve(); };
          image.onerror = () => {
            // One retry: a photo route that hiccups once must not cost the player their face.
            if (attempt === 0 && src !== "/Icons/unknown.png") { loadFace(src, 1); return; }
            const fallback = new Image();
            fallback.onload = () => { avatarImages.set(name, fallback); resolve(); };
            fallback.onerror = () => resolve();
            fallback.src = "/Icons/unknown.png";
          };
          image.src = src;
        };
        loadFace(source, 0);
      })));
      const drawFace = (name, centerX, centerY) => {
        const image = avatarImages.get(String(name || "").trim());
        ctx.save();
        ctx.beginPath();
        ctx.arc(centerX, centerY, avatarRadius, 0, Math.PI * 2);
        ctx.fillStyle = "#2b2317";
        ctx.fill();
        if (image && image.width && image.height) {
          ctx.save();
          ctx.clip();
          const scale = Math.max(avatarSize / image.width, avatarSize / image.height);
          const drawWidth = image.width * scale;
          const drawHeight = image.height * scale;
          ctx.drawImage(image, centerX - drawWidth / 2, centerY - drawHeight / 2, drawWidth, drawHeight);
          ctx.restore();
        }
        ctx.beginPath();
        ctx.arc(centerX, centerY, avatarRadius, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(243, 193, 68, 0.85)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      };

      const tableX = 62;
      const tableWidth = width - 124;
      let y = 300;
      ctx.fillStyle = "rgba(243, 193, 68, 0.12)";
      ctx.fillRect(tableX, y, tableWidth, 46);
      ctx.fillStyle = "#d5cebf";
      ctx.font = "700 14px Arial, sans-serif";
      ctx.fillText("MATCHUP", 82, y + 29);
      ctx.fillText("CROWD PICK", 535, y + 29);
      ctx.fillText("OFFICIAL RESULT", 835, y + 29);
      ctx.fillText("COMPARISON", 1110, y + 29);
      y += 46;

      let currentRound = null;
      predictionResultRows.forEach((row, index) => {
        if (row.round !== currentRound) {
          currentRound = row.round;
          ctx.fillStyle = "rgba(243, 193, 68, 0.08)";
          ctx.fillRect(tableX, y, tableWidth, roundHeaderHeight);
          ctx.fillStyle = "#f3c144";
          ctx.font = "700 15px Arial, sans-serif";
          ctx.fillText(`ROUND ${row.round}`, 82, y + 27);
          y += roundHeaderHeight;
        }

        const rowColors = {
          correct: "rgba(104, 211, 145, 0.08)",
          incorrect: "rgba(252, 129, 129, 0.07)",
          draw: "rgba(243, 193, 68, 0.06)"
        };
        ctx.fillStyle = rowColors[row.comparisonType] || (index % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.045)");
        ctx.fillRect(tableX, y, tableWidth, rowHeight);
        ctx.fillStyle = "#f3f0e8";
        ctx.font = "700 15px Arial, sans-serif";
        ctx.fillText(String(row.matchCode).slice(0, 24), 82, y + 27);
        // Each player's face sits beside their own name, inside the matchup cell. The names are
        // measured first: short ones keep their natural width and only a pair that would overrun
        // the cell is shared down, so nothing ever reaches the crowd-pick column.
        const cellLeft = 82;
        const cellRight = 515;
        const cellWidth = cellRight - cellLeft;
        const faceBlock = avatarSize + 9;
        const vsGap = 10;
        const vsWidth = 16;
        const faceY = y + rowHeight * 0.645;
        const whiteName = String(row.white || "").slice(0, 60);
        const blackName = String(row.black || "").slice(0, 60);
        ctx.font = "14px Arial, sans-serif";
        const naturalWhite = ctx.measureText(whiteName).width;
        const naturalBlack = ctx.measureText(blackName).width;
        const nameBudget = cellWidth - (faceBlock * 2) - (vsGap * 2) - vsWidth;
        let whiteWidth = naturalWhite;
        let blackWidth = naturalBlack;
        if (naturalWhite + naturalBlack > nameBudget) {
          const scale = nameBudget / (naturalWhite + naturalBlack);
          whiteWidth = naturalWhite * scale;
          blackWidth = naturalBlack * scale;
        }
        const whiteNameX = cellLeft + faceBlock;
        const vsX = whiteNameX + whiteWidth + vsGap;
        const secondFaceX = vsX + vsWidth + vsGap;
        drawFace(row.white, cellLeft + avatarRadius, faceY);
        ctx.fillStyle = "#b7af9f";
        ctx.font = "14px Arial, sans-serif";
        ctx.fillText(whiteName, whiteNameX, y + 49, Math.max(24, whiteWidth));
        ctx.fillStyle = "#8e8677";
        ctx.font = "13px Arial, sans-serif";
        ctx.fillText("vs", vsX, y + 48);
        drawFace(row.black, secondFaceX + avatarRadius, faceY);
        ctx.fillStyle = "#b7af9f";
        ctx.font = "14px Arial, sans-serif";
        ctx.fillText(blackName, secondFaceX + faceBlock, y + 49, Math.max(24, blackWidth));
        ctx.fillStyle = "#f3f0e8";
        ctx.font = "15px Arial, sans-serif";
        ctx.fillText(String(row.crowdPick).slice(0, 36), 535, y + 39, 270);
        ctx.fillText(String(row.actualResult).slice(0, 36), 835, y + 39, 245);
        const statusColors = {
          correct: "#68d391",
          incorrect: "#fc8181",
          draw: "#f3c144",
          pending: "#b7af9f"
        };
        ctx.fillStyle = statusColors[row.comparisonType] || "#b7af9f";
        ctx.font = "700 14px Arial, sans-serif";
        ctx.fillText(String(row.comparisonLabel).toUpperCase(), 1110, y + 39, 220);
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.beginPath();
        ctx.moveTo(tableX, y + rowHeight);
        ctx.lineTo(tableX + tableWidth, y + rowHeight);
        ctx.stroke();
        y += rowHeight;
      });

      ctx.fillStyle = "#8e8677";
      ctx.font = "13px Arial, sans-serif";
      ctx.fillText("Crowd accuracy counts only decisive results with a clear majority pick.", 62, height - 50);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not generate the PNG file.");

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const cleanTitle = String(tournament.title || "Tournament")
        .replace(/[^\w\s-]/g, "")
        .trim()
        .replace(/\s+/g, "_") || "Tournament";
      link.href = url;
      link.download = `${cleanTitle}_Prediction_Results.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      notify(`Could not export prediction results: ${exportError.message}`, "error");
    } finally {
      setPredictionExporting(false);
    }
  };

  const handleExportPredictionSocialPNG = async (format) => {
    if (!tournament || predictionResultRows.length === 0) return;
    setPredictionSocialExporting(format);
    try {
      const { blob, failedPhotos } = await renderPredictionResultsSocialPng({
        format,
        rows: predictionResultRows,
        tournamentTitle: tournament.title || "Tournament",
        stats: predictionResultStats,
        resolveAvatar: (name) => getPlayerAvatarUrl(name, tournament?.playerAvatars, { allowStaticClubPhotos: false })
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const cleanTitle = String(tournament.title || "Tournament")
        .replace(/[^\w\s-]/g, "")
        .trim()
        .replace(/\s+/g, "_") || "Tournament";
      link.href = url;
      link.download = `${cleanTitle}_Prediction_Results_${format === "story" ? "Story" : "Square"}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`${format === "story" ? "Story" : "Square post"} PNG downloaded.`, "success");
      if (failedPhotos.length > 0) {
        // A player the club has no picture for is expected; a picture that would not load is not.
        // Say so, so a lost face is never mistaken for a missing photo.
        notify(
          `${failedPhotos.length} player photo${failedPhotos.length === 1 ? "" : "s"} could not be loaded and ${failedPhotos.length === 1 ? "is" : "are"} drawn as the default avatar: ${failedPhotos.slice(0, 3).join(", ")}${failedPhotos.length > 3 ? "…" : ""}`,
          "warning"
        );
      }
    } catch (exportError) {
      notify(`Could not export the social image: ${exportError.message}`, "error");
    } finally {
      setPredictionSocialExporting("");
    }
  };

  const handleDownloadTomorrowPairingsPNG = async () => {
    if (!tournament || !tournamentId) return;
    setTomorrowPairingsExporting(true);
    try {
      const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/pairings/tomorrow.png?colour=${pairingsPosterColour}`, { headers: withAuthHeader() });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Could not download tomorrow's pairings.");
      }

      const png = await response.blob();
      if (png.type !== "image/png") throw new Error("The server did not return a PNG image.");
      const url = URL.createObjectURL(png);
      const link = document.createElement("a");
      const disposition = response.headers.get("content-disposition") || "";
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "Tomorrow_Pairings.png";
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("Tomorrow's pairing PNG downloaded.", "success");
    } catch (exportError) {
      notify(`Could not download tomorrow's pairings PNG: ${exportError.message}`, "error");
    } finally {
      setTomorrowPairingsExporting(false);
    }
  };


  const handleDownloadBracketPNG = async () => {
    if (!tournament || !tournamentId) return;
    setBracketExporting(true);
    try {
      const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/bracket.png`, { headers: withAuthHeader() });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Could not download the bracket image.");
      }

      const png = await response.blob();
      if (png.type !== "image/png") throw new Error("The server did not return a PNG image.");
      const url = URL.createObjectURL(png);
      const link = document.createElement("a");
      const disposition = response.headers.get("content-disposition") || "";
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "Knockout_Bracket.png";
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("Bracket PNG downloaded.", "success");
    } catch (exportError) {
      notify(`Could not download the bracket PNG: ${exportError.message}`, "error");
    } finally {
      setBracketExporting(false);
    }
  };


  // The championship poster: the whole draw in one picture, both halves converging on the final.
  const handleDownloadBracketPoster = async () => {
    if (!tournament || !tournamentId) return;
    setSplitExporting("poster");
    try {
      const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/bracket-poster.png`, { headers: withAuthHeader() });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Could not download the bracket poster.");
      }
      const png = await response.blob();
      if (png.type !== "image/png") throw new Error("The server did not return a PNG image.");
      const url = URL.createObjectURL(png);
      const link = document.createElement("a");
      const disposition = response.headers.get("content-disposition") || "";
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "Bracket_Poster.png";
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("Bracket poster downloaded.", "success");
    } catch (exportError) {
      notify(`Could not download the bracket poster: ${exportError.message}`, "error");
    } finally {
      setSplitExporting("");
    }
  };

  // Export Standings and Results as CSV (including FIDE BH-1 and SB tiebreaks)
  const handleExportCSV = () => {
    if (!tournament) return;
    const cleanTitle = (tournament.title || "ZC Chess Tournament").replace(/[^\w\s-]/g, "").trim();
    let csvContent = "";

    if (isSwissFormat) {
      csvContent = "Rank,Player Name,Points,BH-1,SB,Wins,Draws,Losses,Played,Byes,Rating,Major\n";
      swissStandings.forEach((p, idx) => {
        csvContent += `${idx + 1},"${p.name}",${p.points},${p.buchholzCut1 != null ? p.buchholzCut1 : ""},${p.sonnebornBerger != null ? p.sonnebornBerger : ""},${p.wins},${p.draws},${p.losses},${p.played},${p.byes},${p.rating},"${p.major}"\n`;
      });
    } else {
      csvContent = "Round,White,Black,Result\n";
      (tournament.matches || []).forEach((m) => {
        csvContent += `${m.round},"${m.white}","${m.black}","${m.result || "Pending"}"\n`;
      });
    }

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${cleanTitle.replace(/\s+/g, "_")}_Standings.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Export Official A4 Standings Sheet as PDF
  const handleExportStandingsPDF = async () => {
    if (!tournament) return;
    const cleanTitle = (tournament.title || "ZC Chess Tournament").replace(/[^\w\s-]/g, "").trim();
    const pageSize = 30;
    const pageCount = Math.max(1, Math.ceil(swissStandings.length / pageSize));
    const pdf = await PDFDocument.create();
    const dateStr = tournament.startDate ? new Date(tournament.startDate).toLocaleDateString() : new Date().toLocaleDateString();

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      const canvas = document.createElement("canvas");
      // Standard A4 landscape proportions at high DPI.
      canvas.width = 1920;
      canvas.height = 1357;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#0d0b08";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#f3c144";
      ctx.lineWidth = 3;
      ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 38px 'Inter', sans-serif";
      ctx.fillText("ZEWAIL CITY CHESS CLUB", 70, 95);
      ctx.fillStyle = "#f3c144";
      ctx.font = "bold 26px 'Inter', sans-serif";
      ctx.fillText(tournament.title || "Official Championship Standings", 70, 135);
      ctx.fillStyle = "#a89f91";
      ctx.font = "16px 'Inter', sans-serif";
      ctx.fillText(`Format: ${tournament.type || "Swiss System"}   |   Rounds: ${tournament.rounds || 5}   |   Status: ${tournament.status || "Completed"}   |   Date: ${dateStr}`, 70, 165);

      const startY = 210;
      const rowH = 34;
      ctx.fillStyle = "rgba(243, 193, 68, 0.18)";
      ctx.fillRect(60, startY - 24, canvas.width - 120, 32);
      ctx.fillStyle = "#f3c144";
      ctx.font = "bold 15px 'Inter', sans-serif";
      ctx.fillText("Rank", 75, startY);
      ctx.fillText("Player Name", 150, startY);
      ctx.fillText("Points", 550, startY);
      ctx.fillText("Record (W-D-L)", 660, startY);
      ctx.fillText("Played", 840, startY);
      ctx.fillText("BH-1", 930, startY);
      ctx.fillText("SB", 1020, startY);
      ctx.fillText("Rating", 1110, startY);
      ctx.fillText("Major", 1230, startY);

      const pagePlayers = swissStandings.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
      pagePlayers.forEach((p, pageRowIndex) => {
        const rank = pageIndex * pageSize + pageRowIndex;
        const y = startY + 36 + (pageRowIndex * rowH);
        if (pageRowIndex % 2 === 0) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
          ctx.fillRect(60, y - 22, canvas.width - 120, rowH);
        }

        ctx.fillStyle = rank === 0 ? "#f3c144" : rank === 1 ? "#d0d0d0" : rank === 2 ? "#cd7f32" : "#ffffff";
        ctx.font = rank < 3 ? "bold 15px 'Inter', sans-serif" : "14px 'Inter', sans-serif";
        ctx.fillText(`#${rank + 1}`, 75, y);
        ctx.fillText(p.name, 150, y);
        ctx.fillText(`${p.points} pts`, 550, y);

        ctx.fillStyle = "#cccccc";
        ctx.fillText(`${p.wins}W - ${p.draws}D - ${p.losses}L`, 660, y);
        ctx.fillText(String(p.played), 840, y);
        ctx.fillText(String(p.buchholzCut1 != null ? p.buchholzCut1 : "—"), 930, y);
        ctx.fillText(String(p.sonnebornBerger != null ? p.sonnebornBerger : "—"), 1020, y);
        ctx.fillText(String(p.rating || "Unrated"), 1110, y);
        ctx.fillText(String(p.major || "-"), 1230, y);
      });

      ctx.fillStyle = "#8e8677";
      ctx.font = "14px 'Inter', sans-serif";
      ctx.fillText("Official FIDE Swiss System Standings Sheet • Zewail City of Science and Technology Chess Club", 70, canvas.height - 60);
      ctx.textAlign = "right";
      ctx.fillText(`Page ${pageIndex + 1} of ${pageCount}`, canvas.width - 70, canvas.height - 60);

      const image = await pdf.embedJpg(canvas.toDataURL("image/jpeg", 0.98));
      const page = pdf.addPage([842, 595]);
      page.drawImage(image, { x: 0, y: 0, width: 842, height: 595 });
    }

    const pdfBlob = new Blob([await pdf.save()], { type: "application/pdf" });
    const url = URL.createObjectURL(pdfBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${cleanTitle.replace(/\s+/g, "_")}_Official_Standings.pdf`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Print or Save A4 Official Pairings Board Sheet for Campus Noticeboard
  const handlePrintPairingsSheet = (roundNumber) => {
    const targetRound = roundNumber || activePairingRound || 1;
    const matchesForRound = (tournament?.matches || []).filter(m => (m.round || 1) === targetRound);
    const cleanTitle = (tournament?.title || "ZC Chess Tournament").replace(/[^\w\s-]/g, "").trim();

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      alert("Please allow popups to open the printable pairings sheet.");
      return;
    }

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>${cleanTitle} - Round ${targetRound} Pairings Sheet</title>
        <style>
          @page { size: A4 portrait; margin: 15mm; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            color: #111;
            margin: 0;
            padding: 0;
          }
          .header {
            text-align: center;
            border-bottom: 2px solid #000;
            padding-bottom: 12px;
            margin-bottom: 16px;
          }
          .club-title {
            font-size: 14pt;
            font-weight: 800;
            letter-spacing: 1px;
            text-transform: uppercase;
            color: #444;
          }
          .tourney-title {
            font-size: 18pt;
            font-weight: 900;
            margin: 4px 0;
          }
          .meta-info {
            font-size: 10pt;
            color: #555;
            margin-top: 4px;
          }
          .round-badge {
            display: inline-block;
            background: #000;
            color: #fff;
            padding: 4px 14px;
            font-weight: 900;
            font-size: 12pt;
            border-radius: 4px;
            margin-top: 8px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 10.5pt;
            margin-top: 10px;
          }
          th, td {
            border: 1px solid #333;
            padding: 6px 10px;
            text-align: left;
          }
          th {
            background-color: #f0f0f0;
            font-weight: 800;
            text-transform: uppercase;
            font-size: 9.5pt;
          }
          .board-col { width: 10%; text-align: center; font-weight: bold; }
          .white-col { width: 35%; font-weight: 600; }
          .result-col { width: 20%; text-align: center; font-weight: bold; }
          .black-col { width: 35%; font-weight: 600; }
          .footer {
            margin-top: 20px;
            border-top: 1px solid #ccc;
            padding-top: 8px;
            font-size: 8.5pt;
            color: #666;
            display: flex;
            justify-content: space-between;
          }
          @media print {
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="no-print" style="background:#fff3cd; border:1px solid #ffeeba; padding:10px 14px; margin-bottom:15px; border-radius:5px; font-size:11pt; display:flex; justify-content:space-between; align-items:center;">
          <span><strong>Notice:</strong> Ready to print on standard A4 paper for the arbiter desk or campus board.</span>
          <button onclick="window.print()" style="background:#28a745; color:#fff; border:none; padding:8px 18px; font-weight:bold; font-size:11pt; border-radius:4px; cursor:pointer;">🖨️ Print Now</button>
        </div>
        <div class="header">
          <div class="club-title">Zewail City Chess Club • Official Pairing Sheet</div>
          <div class="tourney-title">${tournament?.title || "Championship Tournament"}</div>
          <div class="meta-info">Location: ${tournament?.location || "Zewail City Campus"} • Date: ${new Date().toLocaleDateString()}</div>
          <div class="round-badge">ROUND ${targetRound} PAIRINGS</div>
        </div>
        <table>
          <thead>
            <tr>
              <th class="board-col">Board</th>
              <th class="white-col">White (⚪)</th>
              <th class="result-col">Result</th>
              <th class="black-col">Black (⚫)</th>
            </tr>
          </thead>
          <tbody>
            ${matchesForRound.map((m, idx) => `
              <tr>
                <td class="board-col">${idx + 1}</td>
                <td class="white-col">${m.white}</td>
                <td class="result-col">${m.black === "BYE" ? "BYE (+1 pt)" : (m.result || "[   :   ]")}</td>
                <td class="black-col">${m.black === "BYE" ? "— BYE —" : m.black}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        <div class="footer">
          <span>Arbiter Signature: _______________________</span>
          <span>Printed from ZC Chess Club System</span>
        </div>
        <script>
          // Automatically prompt print dialog
          window.onload = function() { window.focus(); };
        </script>
      </body>
      </html>
    `;

    printWindow.document.open();
    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  // ── Certificate helpers ──────────────────────────────────────────────────
  const handleEmailPlayerCertificate = async (playerName, playerEmail, rankStr, pointsStr) => {
    try {
      setCertActionLoading(true);
      setCertStatusMsg(`Generating & emailing official PDF certificate to ${playerName}...`);

      const certResult = await generateWinnerCertificate({
        playerName: playerName,
        rank: rankStr,
        tournamentTitle: tournament?.title || "ZC Chess Tournament",
        tournamentType: tournament?.type || "Swiss Championship",
        pointsOrScore: pointsStr || "",
        format: "pdf",
        download: false
      });

      const res = await fetch(`${API_BASE}/api/certificates/send-email`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          recipientEmail: playerEmail,
          recipientName: playerName,
          tournamentTitle: tournament?.title || "ZC Chess Tournament",
          tournamentType: tournament?.type || "Tournament",
          rank: rankStr,
          pointsOrScore: pointsStr || "",
          pdfBase64: certResult?.pdfBase64 || ""
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCertStatusMsg(`✅ Certificate emailed to ${playerEmail || playerName} with official PDF attached!`);
        setTimeout(() => setCertStatusMsg(""), 5000);
      } else {
        throw new Error(data.error || "Failed to email certificate");
      }
    } catch (err) {
      setCertStatusMsg(`❌ Error: ${err.message}`);
      setTimeout(() => setCertStatusMsg(""), 6000);
    } finally {
      setCertActionLoading(false);
    }
  };

  const handleMassEmailCertificates = async (playersList = [], standingsMap = {}) => {
    if (!tournamentId) return;
    const targetPlayers = (playersList && playersList.length > 0)
      ? playersList
      : (isSwissFormat && swissStandings.length > 0)
        ? swissStandings
        : (tournament?.players || []);
    if (!targetPlayers || targetPlayers.length === 0) {
      notify("No players found in this tournament.", "warning");
      return;
    }
    if (!window.confirm(`Email official certificates with PDF to ALL ${targetPlayers.length} participants in "${tournament?.title}"?`)) return;

    try {
      setCertActionLoading(true);
      let successCount = 0;
      const skippedNoAddress = [];
      const skippedFailed = [];
      const total = targetPlayers.length;

      for (let idx = 0; idx < total; idx++) {
        const p = targetPlayers[idx];
        const pName = typeof p === "string" ? p : p.name;
        const normalizedName = pName?.trim().toLocaleLowerCase();
        const normalizedEmailName = value => typeof value === "string" ? value.trim().toLocaleLowerCase() : "";
        let pEmail = typeof p === "object" ? (p.email || "") : "";
        // Swiss standings are synthesized from playersList and matches, so their
        // rows don't carry registration emails. Resolve by name through the source
        // roster, registrations, and profile data before deciding an email is absent.
        const samePlayer = candidate => normalizedEmailName(candidate?.name) === normalizedEmailName(pName);
        if (!pEmail) {
          const matchedPlayer = (tournament?.playersList || []).find(samePlayer);
          pEmail = matchedPlayer?.email || "";
        }
        if (!pEmail) {
          const registration = (tournament?.registrations || []).find(samePlayer);
          pEmail = registration?.email || "";
        }
        if (!pEmail) {
          const profileEntries = Object.values(tournament?.playerProfiles || {});
          const profile = profileEntries.find(samePlayer);
          pEmail = profile?.email || "";
        }
        pEmail = typeof pEmail === "string" ? pEmail.trim() : "";
        // No address inside the tournament document is not a reason to skip anyone: the server
        // resolves the member account by name (findPlayerContact), exactly as the single-player
        // "Email PDF" button already does. Only an address that is present but malformed is
        // dropped here, so a typo can never become a recipient.
        if (pEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pEmail)) {
          console.warn(`Ignoring malformed email for ${pName}: ${pEmail}`);
          pEmail = "";
        }

        // Swiss certificates must use the same sorted standings order shown in the table.
        // Resolve by normalized name so casing/extra spaces cannot silently assign the
        // recipient their position in the email list instead.
        const swissRankIdx = isSwissFormat
          ? swissStandings.findIndex(sp => sp.name?.trim().toLocaleLowerCase() === normalizedName)
          : -1;
        const mappedStanding = standingsMap && Object.entries(standingsMap).find(([name]) =>
          name?.trim().toLocaleLowerCase() === normalizedName
        )?.[1];
        let rankIdx = swissRankIdx !== -1
          ? swissRankIdx
          : mappedStanding?.rank != null
            ? mappedStanding.rank
            : (p.rank != null && typeof p.rank === "number" ? p.rank - 1 : idx);

        const rankStr = rankIdx === 0
          ? "Grand Champion • First Place"
          : rankIdx === 1
          ? "Runner-Up Finalist • Second Place"
          : rankIdx === 2
          ? "Third Place Podium Master"
          : `#${rankIdx + 1} Rank Competitor`;

        let pointsStr = p.points != null ? `${p.points} pts` : "";
        if (!pointsStr && mappedStanding?.points != null) {
          pointsStr = `${mappedStanding.points} pts`;
        } else if (!pointsStr && swissRankIdx !== -1 && swissStandings[swissRankIdx].points != null) {
          pointsStr = `${swissStandings[swissRankIdx].points} pts`;
        }

        setCertStatusMsg(`Generating & emailing official certificate (${idx + 1}/${total}) to ${pName}...`);

        try {
          const certResult = await generateWinnerCertificate({
            playerName: pName,
            rank: rankStr,
            tournamentTitle: tournament?.title || "ZC Chess Tournament",
            tournamentType: tournament?.type || "Swiss Championship",
            pointsOrScore: pointsStr,
            format: "pdf",
            download: false
          });

          const res = await fetch(`${API_BASE}/api/certificates/send-email`, {
            method: "POST",
            headers: withAuthHeader({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              recipientEmail: pEmail,
              recipientName: pName,
              tournamentTitle: tournament?.title || "ZC Chess Tournament",
              tournamentType: tournament?.type || "Tournament",
              rank: rankStr,
              pointsOrScore: pointsStr,
              pdfBase64: certResult?.pdfBase64 || ""
            })
          });

          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            successCount++;
          } else if (/no email address/i.test(String(data.error || ""))) {
            // The server could not tie this name to a member account. That is a real skip, and
            // it is named in the summary so she knows who to chase.
            skippedNoAddress.push(pName);
            console.warn(`No member email for ${pName}: ${data.error || res.status}`);
          } else {
            skippedFailed.push(pName);
            console.warn(`Certificate failed for ${pName}: ${data.error || res.status}`);
          }
        } catch (itemErr) {
          skippedFailed.push(pName);
          console.warn(`Failed to dispatch cert for ${pName}:`, itemErr);
        }
      }

      const skippedTotal = skippedNoAddress.length + skippedFailed.length;
      const skippedDetail = [
        skippedNoAddress.length ? `no email address for ${skippedNoAddress.join(", ")}` : "",
        skippedFailed.length ? `failed for ${skippedFailed.join(", ")}` : ""
      ].filter(Boolean).join("; ");
      const skippedMessage = skippedTotal > 0 ? ` Skipped ${skippedTotal}: ${skippedDetail}.` : "";
      setCertStatusMsg(`🎉 Emailed ${successCount} of ${total} tournament certificates.${skippedMessage}`);
      setTimeout(() => setCertStatusMsg(""), 7000);
    } catch (err) {
      setCertStatusMsg(`❌ Error: ${err.message}`);
      setTimeout(() => setCertStatusMsg(""), 6000);
    } finally {
      setCertActionLoading(false);
    }
  };

  // Calculate Swiss Standings from live database matches (FIDE rules)
  const calculateSwissStandings = (players = [], matches = []) => {
    const statsMap = {};
    players.forEach((p) => {
      const profile = tournament?.playerProfiles?.[p.name] ||
                      tournament?.playerProfiles?.[p.name?.trim()] ||
                      tournament?.playerProfiles?.[p.name?.trim()?.toLowerCase()];
      const effectiveRating = profile?.effectiveRating ||
                              (profile?.chessComRating > 0 && profile.chessComRating) ||
                              (profile?.fideRating > 0 && profile.fideRating) ||
                              (profile?.lichessRating > 0 && profile.lichessRating) ||
                              (p.rating && p.rating > 0 && p.rating !== 1500 ? p.rating : null) ||
                              (profile?.rating > 0 && profile.rating) ||
                              0;
      statsMap[p.name] = {
        name: p.name,
        rating: effectiveRating > 0 ? effectiveRating : "Unrated",
        fideTitle: profile?.fideTitle || p.fideTitle || "",
        major: (profile && profile.major) || p.major || "-",
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        byes: 0,
        points: 0,
        roundResults: {}
      };
    });

    const titleOrder = ["GM", "IM", "WGM", "FM", "WIM", "CM", "WFM", "WCM"];
    Object.values(statsMap)
      .sort((a, b) => {
        const ratingDifference = (Number(b.rating) || 0) - (Number(a.rating) || 0);
        if (ratingDifference) return ratingDifference;
        const titleDifference = (titleOrder.indexOf(a.fideTitle) < 0 ? titleOrder.length : titleOrder.indexOf(a.fideTitle)) -
          (titleOrder.indexOf(b.fideTitle) < 0 ? titleOrder.length : titleOrder.indexOf(b.fideTitle));
        if (titleDifference) return titleDifference;
        return a.name.localeCompare(b.name);
      })
      .forEach((player, index) => { player.tpn = index + 1; });

    matches.forEach((m) => {
      const white = m.white;
      const black = m.black;
      const isWhiteBye = black === "BYE";

      // Only update stats for active players in statsMap (do not revive removed players)
      if (statsMap[white]) {
        if (isWhiteBye) {
          statsMap[white].byes += 1;
          statsMap[white].wins += 1;
          statsMap[white].points += 1;
          statsMap[white].roundResults[m.round || 1] = { value: "1", label: "BYE", tone: "win" };
        } else {
          if (!["1-0F", "0-1F", "0-0"].includes(normalizeSwissResult(m.result))) statsMap[white].played += 1;
          if (["1-0", "1-0F"].includes(normalizeSwissResult(m.result))) {
            statsMap[white].wins += 1;
            statsMap[white].points += 1;
            statsMap[white].roundResults[m.round || 1] = { value: "1", label: normalizeSwissResult(m.result) === "1-0F" ? "F-W" : "W", tone: "win" };
          } else if (["0-1", "0-1F"].includes(normalizeSwissResult(m.result))) {
            statsMap[white].losses += 1;
            statsMap[white].roundResults[m.round || 1] = { value: "0", label: normalizeSwissResult(m.result) === "0-1F" ? "F-L" : "L", tone: "loss" };
          } else if (normalizeSwissResult(m.result) === "1/2-1/2") {
            statsMap[white].draws += 1;
            statsMap[white].points += 0.5;
            statsMap[white].roundResults[m.round || 1] = { value: "0.5", label: "D", tone: "draw" };
          } else if (normalizeSwissResult(m.result) === "0-0") {
            // Double forfeit — both players absent, neither receives points
            statsMap[white].losses += 1;
            statsMap[white].roundResults[m.round || 1] = { value: "0", label: "F", tone: "loss" };
          } else {
            statsMap[white].roundResults[m.round || 1] = { value: "—", label: "Pending", tone: "pending" };
          }
        }
      }

      if (!isWhiteBye && statsMap[black]) {
        if (!["1-0F", "0-1F", "0-0"].includes(normalizeSwissResult(m.result))) statsMap[black].played += 1;
        if (["0-1", "0-1F"].includes(normalizeSwissResult(m.result))) {
          statsMap[black].wins += 1;
          statsMap[black].points += 1;
            statsMap[black].roundResults[m.round || 1] = { value: "1", label: normalizeSwissResult(m.result) === "0-1F" ? "F-W" : "W", tone: "win" };
        } else if (["1-0", "1-0F"].includes(normalizeSwissResult(m.result))) {
          statsMap[black].losses += 1;
          statsMap[black].roundResults[m.round || 1] = { value: "0", label: normalizeSwissResult(m.result) === "1-0F" ? "F-L" : "L", tone: "loss" };
        } else if (normalizeSwissResult(m.result) === "1/2-1/2") {
          statsMap[black].draws += 1;
          statsMap[black].points += 0.5;
          statsMap[black].roundResults[m.round || 1] = { value: "0.5", label: "D", tone: "draw" };
        } else if (normalizeSwissResult(m.result) === "0-0") {
          // Double forfeit — both players absent, neither receives points
          statsMap[black].losses += 1;
          statsMap[black].roundResults[m.round || 1] = { value: "0", label: "F", tone: "loss" };
        } else {
          statsMap[black].roundResults[m.round || 1] = { value: "—", label: "Pending", tone: "pending" };
        }
      }
    });

    // ── Second pass: Calculate FIDE Tiebreak Scores ──────────────────────────
    // 1. Direct Encounter (Head-to-head) lookup map: directScores[p1][p2] = score p1 got against p2
    const directScores = {};
    matches.forEach((m) => {
      const white = m.white;
      const black = m.black;
      if (!white || !black || black === "BYE" || !m.result) return;
      if (!directScores[white]) directScores[white] = {};
      if (!directScores[black]) directScores[black] = {};

      if (normalizeSwissResult(m.result) === "1-0") {
        directScores[white][black] = (directScores[white][black] || 0) + 1;
        directScores[black][white] = (directScores[black][white] || 0) + 0;
      } else if (normalizeSwissResult(m.result) === "0-1") {
        directScores[white][black] = (directScores[white][black] || 0) + 0;
        directScores[black][white] = (directScores[black][white] || 0) + 1;
      } else if (normalizeSwissResult(m.result) === "1/2-1/2") {
        directScores[white][black] = (directScores[white][black] || 0) + 0.5;
        directScores[black][white] = (directScores[black][white] || 0) + 0.5;
      }
    });

    // FIDE C.07 Article 6: apply the direct-encounter mini-table within each
    // tied score group. Forfeit encounters are excluded by default (6.1.1).
    // In an incomplete Swiss mini-table, only award a direct-encounter place
    // when it is guaranteed regardless of the missing encounters (6.3).
    const directRankByName = new Map();
    const rankByDirectEncounter = (group, startingRank = 0) => {
      if (group.length < 2) {
        group.forEach((player, index) => directRankByName.set(player.name, startingRank + index));
        return group.length;
      }
      const hasEncounter = (left, right) => directScores[left.name]?.[right.name] != null;
      const complete = group.every((player, index) => group.slice(index + 1).every(opponent => hasEncounter(player, opponent)));
      if (complete) {
        const byScore = new Map();
        group.forEach(player => {
          const score = group.reduce((sum, opponent) => sum + (directScores[player.name]?.[opponent.name] || 0), 0);
          const sameScore = byScore.get(score) || [];
          sameScore.push(player);
          byScore.set(score, sameScore);
        });
        let consumed = 0;
        for (const sameScore of [...byScore.entries()].sort((a, b) => b[0] - a[0]).map(([, playersAtScore]) => playersAtScore)) {
          if (sameScore.length === group.length) {
            sameScore.forEach(player => directRankByName.set(player.name, startingRank));
            return group.length;
          }
          consumed += rankByDirectEncounter(sameScore, startingRank + consumed);
        }
        return consumed;
      }

      let remaining = [...group];
      let consumed = 0;
      const directScoreWithinGroup = (player, opponents) => opponents.reduce((sum, opponent) => (
        opponent.name === player.name ? sum : sum + (directScores[player.name]?.[opponent.name] || 0)
      ), 0);
      const possibleExtraWithinGroup = (player, opponents) => opponents.reduce((count, opponent) => (
        opponent.name !== player.name && !hasEncounter(player, opponent) ? count + 1 : count
      ), 0);
      while (remaining.length > 1) {
        let guaranteedLeader = null;
        let guaranteedLeaderCount = 0;
        for (const candidate of remaining) {
          const candidateScore = directScoreWithinGroup(candidate, remaining);
          let isGuaranteedLeader = true;
          for (const opponent of remaining) {
            if (opponent.name === candidate.name) continue;
            const opponentBestPossibleScore = directScoreWithinGroup(opponent, remaining) +
              possibleExtraWithinGroup(opponent, remaining);
            if (candidateScore <= opponentBestPossibleScore) {
              isGuaranteedLeader = false;
              break;
            }
          }
          if (isGuaranteedLeader) {
            guaranteedLeader = candidate;
            guaranteedLeaderCount += 1;
          }
        }
        if (guaranteedLeaderCount !== 1) break;
        directRankByName.set(guaranteedLeader.name, startingRank + consumed);
        consumed += 1;
        const nextRemaining = [];
        for (const player of remaining) {
          if (player.name !== guaranteedLeader.name) nextRemaining.push(player);
        }
        remaining = nextRemaining;
      }
      remaining.forEach(player => directRankByName.set(player.name, startingRank + consumed));
      return consumed + remaining.length;
    };
    const pointsGroups = new Map();
    Object.values(statsMap).forEach(player => {
      const group = pointsGroups.get(player.points) || [];
      group.push(player);
      pointsGroups.set(player.points, group);
    });
    pointsGroups.forEach(group => rankByDirectEncounter(group));

    // FIDE C.07 Article 16.3: scores used for an opponent's tie-break must
    // reflect unplayed rounds. For forfeits the awarded win/draw/loss already
    // matches the standings score. A withdrawn player's later zero-point
    // rounds (16.2.5) are treated as draws for their opponents' tie-breaks.
    const allNames = new Set();
    const playedRoundsByName = new Map();
    const rawScoresByName = new Map();
    const award = (name, points) => {
      if (!name || name === "BYE") return;
      allNames.add(name);
      rawScoresByName.set(name, (rawScoresByName.get(name) || 0) + points);
    };
    matches.forEach((m) => {
      if (!m.white || !m.black) return;
      const round = Number(m.round) || 1;
      [m.white, m.black].forEach(name => {
        if (name && name !== "BYE") {
          allNames.add(name);
          const rounds = playedRoundsByName.get(name) || new Set();
          rounds.add(round);
          playedRoundsByName.set(name, rounds);
        }
      });
      const result = normalizeSwissResult(m.result);
      if (m.black === "BYE") {
        award(m.white, 1);
      } else if (result === "1-0" || result === "1-0F") {
        award(m.white, 1);
        award(m.black, 0);
      } else if (result === "0-1" || result === "0-1F") {
        award(m.white, 0);
        award(m.black, 1);
      } else if (result === "1/2-1/2") {
        award(m.white, 0.5);
        award(m.black, 0.5);
      } else if (result === "0-0") {
        award(m.white, 0);
        award(m.black, 0);
      }
    });
    players.forEach(p => { if (p?.name) allNames.add(p.name); });
    const tournamentRoundCount = Math.max(0, Number(tournament?.rounds) || 0);
    const adjustedScores = new Map(rawScoresByName);
    allNames.forEach(name => {
      // A player absent from the active roster after a recorded round has
      // withdrawn. Their remaining zero-point rounds are VURs/late requested
      // byes and Article 16.3.2 evaluates them as draws for opponent tie-breaks.
      if (!statsMap[name] && tournamentRoundCount > 0) {
        const playedRounds = playedRoundsByName.get(name) || new Set();
        const lastRecordedRound = playedRounds.size ? Math.max(...playedRounds) : 0;
        const laterUnplayedRounds = Math.max(0, tournamentRoundCount - lastRecordedRound);
        adjustedScores.set(name, (adjustedScores.get(name) || 0) + laterUnplayedRounds * 0.5);
      }
    });

    // 2. Compute Buchholz (sum of adjusted opponents' scores) & Sonneborn-Berger.
    Object.keys(statsMap).forEach((name) => {
      const player = statsMap[name];
      const buchholzContributions = [];
      let sbScore = 0;

      matches.forEach((m) => {
        if ((!m.result || m.result === "Pending") && m.black !== "BYE") return;
        let opponentName = null;
        let myScore = null;

        if (m.white === name && m.black === "BYE") {
          const virtualScore = Math.min(player.points, tournamentRoundCount * 0.5);
          buchholzContributions.push({ score: virtualScore, isVUR: false });
          sbScore += virtualScore;
          return;
        }

        if (m.white === name && m.black && m.black !== "BYE") {
          opponentName = m.black;
          if (["1-0", "1-0F"].includes(normalizeSwissResult(m.result))) myScore = 1;
          else if (["0-1", "0-1F"].includes(normalizeSwissResult(m.result))) myScore = 0;
          else if (normalizeSwissResult(m.result) === "1/2-1/2") myScore = 0.5;
          else if (normalizeSwissResult(m.result) === "0-0") myScore = 0; // Double forfeit — both get 0
        } else if (m.black === name && m.white) {
          opponentName = m.white;
          if (["0-1", "0-1F"].includes(normalizeSwissResult(m.result))) myScore = 1;
          else if (["1-0", "1-0F"].includes(normalizeSwissResult(m.result))) myScore = 0;
          else if (normalizeSwissResult(m.result) === "1/2-1/2") myScore = 0.5;
          else if (normalizeSwissResult(m.result) === "0-0") myScore = 0; // Double forfeit — both get 0
        }

        const normalizedResult = normalizeSwissResult(m.result);
        const isForfeit = normalizedResult === "1-0F" || normalizedResult === "0-1F" || normalizedResult === "0-0";
        if (opponentName && adjustedScores.has(opponentName)) {
          const opponentAdjustedScore = adjustedScores.get(opponentName) || 0;
          if (isForfeit) {
            // Article 16.4.1: a forfeited round is a game against a dummy whose
            // score is capped at both the player's score and the scheduled
            // opponent's Article 16.3-adjusted score.
            const virtualScore = Math.min(player.points, opponentAdjustedScore);
            buchholzContributions.push({ score: virtualScore, isVUR: myScore === 0 });
            sbScore += virtualScore * (myScore || 0);
          } else {
            buchholzContributions.push({ score: opponentAdjustedScore, isVUR: false });
            sbScore += opponentAdjustedScore * (myScore || 0);
          }
        }
      });

      const totalBuchholz = buchholzContributions.reduce((sum, contribution) => sum + contribution.score, 0);
      const minOpponentScore = buchholzContributions.length > 0
        ? Math.min(...buchholzContributions.map(contribution => contribution.score))
        : 0;
      let buchholzCut1 = totalBuchholz;
      if (buchholzContributions.length > 1) {
        const lowestVUR = buchholzContributions
          .filter(contribution => contribution.isVUR)
          .reduce((lowest, contribution) => contribution.score < (lowest ?? Infinity) ? contribution.score : lowest, null);
        // Article 16.5.1: for a player with a VUR, cut its lowest Buchholz
        // contribution when it is not lower than the least significant value.
        const cutValue = lowestVUR != null && lowestVUR >= minOpponentScore ? lowestVUR : minOpponentScore;
        buchholzCut1 = totalBuchholz - cutValue;
      }

      player.buchholz = Math.round(totalBuchholz * 10) / 10;
      player.buchholzCut1 = Math.round(buchholzCut1 * 10) / 10;
      player.sonnebornBerger = Math.round(sbScore * 100) / 100;
    });

    // Tie-break order must come from the event regulations; FIDE does not prescribe
    // one universal order for all Swiss tournaments.
    const tieBreakOrder = Array.isArray(tournament?.tieBreakOrder)
      ? tournament.tieBreakOrder.filter((criterion, index, all) => all.indexOf(criterion) === index)
      : ["DE", "BH-C1", "SB"];
    return Object.values(statsMap).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      for (const criterion of tieBreakOrder) {
        let difference = 0;
        if (criterion === "DE") {
          difference = (directRankByName.get(a.name) ?? 0) - (directRankByName.get(b.name) ?? 0);
        } else if (criterion === "BH-C1") difference = b.buchholzCut1 - a.buchholzCut1;
        else if (criterion === "BH") difference = b.buchholz - a.buchholz;
        else if (criterion === "SB") difference = b.sonnebornBerger - a.sonnebornBerger;
        else if (criterion === "WIN") difference = b.wins - a.wins;
        else if (criterion === "TPN") difference = (a.tpn || 0) - (b.tpn || 0);
        if (difference) return difference;
      }
      return 0;
    });
  };

  const isSwissFormat = tournament?.type === "Swiss" || Boolean(tournament?.type && tournament.type.toLowerCase().includes("swiss"));
  // Team Swiss: a Swiss event whose entrants are teams. Only the team views and the team
  // pairing read this, so every other tournament renders exactly as before.
  const isTeamEventTournament = isTeamEventOf(tournament);
  const teamBoardsPerTeam = boardsPerTeamOf(tournament);
  const myTeam = (tournament?.teams || []).find((team) => {
    const captain = String(team.captainEmail || "").trim().toLowerCase();
    if (captain && loggedInUserEmails.includes(captain)) return true;
    return (team.members || []).some((member) => loggedInUserEmails.includes(String(member.email || "").trim().toLowerCase()));
  });
  const myTeamName = myTeam?.name || "";
  const isDoubleElimination = Boolean(
    (tournament?.type && tournament.type.toLowerCase().includes("double")) ||
    (tournament?.matches && tournament.matches.some(m => m.bracket === "lower" || m.bracket === "grand_finals"))
  );
  const isTournamentUpcoming = tournament?.status?.toLowerCase() === "upcoming";
  const isTournamentOngoing = tournament?.status?.toLowerCase() === "ongoing";
  const certificatesAvailable = tournament?.status?.toLowerCase() === "completed";
  const tournamentSectionItems = isSwissFormat
    ? [
      ["tournament-rules", "📖", "Rules"],
      ["tournament-participants", "👥", "Registered"],
      ...(isTeamEventTournament ? [["tournament-teams", "🛡️", "Teams"]] : []),
      ["tournament-standings", "🏆", "Standings"],
      ["tournament-pairings", "🗓️", "Pairings"],
      ...(tournament?.predictionsEnabled ? [["tournament-predictions", "♟️", "Predictions"]] : [])
    ]
    : [
      ["tournament-rules", "📖", "Format"],
      ["tournament-bracket", "⚔️", "Bracket"],
      ["tournament-participants", "👥", "Registered"],
      ...(tournament?.predictionsEnabled ? [["tournament-predictions", "♟️", "Predictions"]] : [])
    ];
  const activeSectionId = isSwissFormat ? activeTournamentTab : (activeSection || "tournament-rules");
  const activeSectionItem = tournamentSectionItems.find(([id]) => id === activeSectionId) || tournamentSectionItems[0];
  const currentUserIsRegistered = Boolean(
    (loggedInUserEmail && tournament?.registrations?.some(
      (registration) => registration.email?.trim().toLowerCase() === loggedInUserEmail
    )) ||
    (loggedInUserName && tournament?.playersList?.some(
      (player) => player.name?.trim().toLowerCase() === loggedInUserName.toLowerCase()
    ))
  );
  const currentUserHasRegisteredEmail = Boolean(loggedInUserEmail && tournament?.registrations?.some(
    (registration) => registration.email?.trim().toLowerCase() === loggedInUserEmail && String(registration.status || "").toLowerCase() !== "rejected"
  ));
  const currentPlayerName = loggedInUserName || tournament?.registrations?.find(
    (registration) => registration.email?.trim().toLowerCase() === loggedInUserEmail
  )?.name || "";
  // In a team event the standings table ranks teams: match points first, then board points,
  // then Buchholz. Same table, same columns, different entrants.
  // The server computes the standings with the FIDE tie-break engine (server/fide) and
  // ships them with the tournament, so the table, the CSV export and the poster all read
  // one ranking. The local build still draws the per-round grid; the server decides the
  // score, the tie-break values and the order. Team events keep their own team ranking.
  const swissStandings = isSwissFormat
    ? (isTeamEventTournament
      ? teamStandingsRows(tournament)
      : applyServerStandings(
        calculateSwissStandings(tournament?.playersList, tournament?.matches),
        tournament?.standings
      ))
    : [];
  // Which tie-break columns the table shows: the organiser's published order.
  const standingsTieBreakColumns = isTeamEventTournament
    ? ["BH-C1", "SB"]
    : tieBreakOrderOf(tournament).slice(0, 4);
  // A column the server could not compute (a rating tie-break in a field with unrated
  // players) prints N/A and says why, instead of a number built from zeros.
  const computedTieBreakCodes = Array.isArray(tournament?.standings?.order) ? tournament.standings.order : null;
  const tieBreakRefusal = (code) => {
    if (!computedTieBreakCodes || computedTieBreakCodes.includes(code)) return "";
    const warning = (tournament?.standings?.warnings || []).find((line) => String(line).startsWith(code));
    return warning || `${TIEBREAK_LABELS[code] || code} is not used in this tournament.`;
  };
  const standingsRoundCount = Math.max(1, Number(tournament?.rounds) || 5);
  // FIDE's ARO and TPR are defined on FIDE ratings. When the event's published source is
  // anything else, the same figures are the club's own basis (C.07 article 4.1 allows a
  // competition to state its own), so the table says where they came from.
  const standingsRatingSource = tournament?.standings?.ratingSource || null;
  const standingsRatingNote = (() => {
    if (!standingsRatingSource) return "";
    const source = String(standingsRatingSource.source || "").toLowerCase();
    const label = standingsRatingSource.label || "the chosen source";
    const fallback = standingsRatingSource.fallback;
    if (source === "fide") return "ARO, TPR and the other rating columns are computed from FIDE ratings from the member profile.";
    const suffix = fallback ? `, with any player who has none counted as ${fallback}` : "";
    return `The rating columns (ARO, TPR and the rest) use ${label}${suffix}, the club's own basis for these tie-breaks. They are not FIDE ratings; C.07 article 4.1 lets a competition state its own basis instead.`;
  })();
  // The unrated-player rule is published before the start, so the form locks it once a
  // round exists.
  const hasRoundOneBeenDrawn = Boolean((tournament?.matches || []).length);
  const currentPlayerStanding = swissStandings.find((player) => (
    currentPlayerName && player.name?.trim().toLowerCase() === currentPlayerName.toLowerCase()
  ));
  const currentPlayerMatches = (tournament?.matches || []).filter((match) => (
    (currentPlayerName && (match.white || "").trim().toLowerCase() === currentPlayerName.toLowerCase()) ||
    (currentPlayerName && (match.black || "").trim().toLowerCase() === currentPlayerName.toLowerCase()) ||
    (loggedInUserEmail && (
      match.whiteEmail?.trim().toLowerCase() === loggedInUserEmail ||
      match.blackEmail?.trim().toLowerCase() === loggedInUserEmail
    ))
  ));
  const currentPlayerNextMatch = currentPlayerMatches.find((match) => !match.result || match.result === "Pending");

  useEffect(() => {
    if (!certificatesAvailable || !currentUserHasRegisteredEmail || !tournamentId) return;
    const token = localStorage.getItem("adminToken");
    if (!token) return;
    let cancelled = false;
    setFeedbackLoading(true);
    fetch(`${API_BASE}/api/tournaments/${tournamentId}/feedback/mine`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load feedback.");
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          if (feedbackDismissalKey && localStorage.getItem(feedbackDismissalKey) !== "1") setFeedbackModalOpen(true);
          return;
        }
        setTournamentFeedback(data);
        setFeedbackRating(Number(data.rating) || 0);
        setFeedbackHighlightTags(Array.isArray(data.highlightTags) ? data.highlightTags : []);
        setFeedbackContributions(Array.isArray(data.contributions) ? data.contributions : []);
        setFeedbackOtherText(data.otherText || "");
        setFeedbackImprovements(data.improvements || "");
      })
      .catch((err) => { if (!cancelled) setFeedbackError(err.message); })
      .finally(() => { if (!cancelled) setFeedbackLoading(false); });
    return () => { cancelled = true; };
  }, [API_BASE, certificatesAvailable, currentUserHasRegisteredEmail, feedbackDismissalKey, tournamentId]);

  const submitTournamentFeedback = async (event) => {
    event.preventDefault();
    setFeedbackError("");
    if (!feedbackRating) return setFeedbackError("Please choose an overall rating (1 to 5 stars).");
    if (feedbackContributions.includes("other") && !feedbackOtherText.trim()) return setFeedbackError("Please describe your other contribution.");
    const token = localStorage.getItem("adminToken");
    if (!token) return setFeedbackError("Please sign in again to submit feedback.");
    setFeedbackSaving(true);
    try {
      const response = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          rating: feedbackRating,
          highlightTags: feedbackHighlightTags,
          improvements: feedbackImprovements,
          contributions: feedbackContributions,
          otherText: feedbackOtherText
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save feedback.");
      setTournamentFeedback(data.feedback);
      setFeedbackModalOpen(false);
      notify("Thank you! Your feedback has been saved.", "success");
    } catch (err) {
      setFeedbackError(err.message);
    } finally {
      setFeedbackSaving(false);
    }
  };

  const toggleFeedbackHighlightTag = (tag) => {
    setFeedbackHighlightTags((current) =>
      current.includes(tag) ? current.filter(t => t !== tag) : [...current, tag]
    );
  };

  const toggleFeedbackContribution = (value) => {
    setFeedbackContributions((current) => value === "cannot_contribute"
      ? (current.includes(value) ? [] : [value])
      : current.includes(value) ? current.filter(item => item !== value && item !== "cannot_contribute") : [...current.filter(item => item !== "cannot_contribute"), value]);
  };

  const dismissFeedbackModal = () => {
    setFeedbackModalOpen(false);
    if (feedbackDismissalKey) localStorage.setItem(feedbackDismissalKey, "1");
  };

  const navigateToSection = (sectionId) => {
    if (isSwissFormat) {
      setActiveTournamentTab(sectionId === "tournament-pairings" || sectionId.startsWith("tournament-round-")
        ? "tournament-pairings"
        : sectionId === "tournament-rules"
          ? "tournament-rules"
          : sectionId === "tournament-predictions"
            ? "tournament-predictions"
            : sectionId === "tournament-participants"
              ? "tournament-participants"
              : sectionId === "tournament-teams"
                ? "tournament-teams"
                : "tournament-standings");
    } else {
      setActiveSectionState(sectionId);
    }
    setTournamentMenuOpen(false);
    window.history.replaceState(null, "", `#${sectionId}`);
    if (!sectionId.startsWith("tournament-round-")) {
      window.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    const scrollToCurrentSection = () => {
      const section = document.getElementById(sectionId);
      if (!section) return;
      const navHeight = document.querySelector(".tournament-quick-nav")?.getBoundingClientRect().height || 0;
      const top = section.getBoundingClientRect().top + window.scrollY - navHeight - 20;
      window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
    };

    window.requestAnimationFrame(scrollToCurrentSection);
    window.setTimeout(scrollToCurrentSection, 250);
  };

  useEffect(() => {
    if (!isSwissFormat) return;
    const hash = window.location.hash.replace("#", "");
    if (hash === "tournament-predictions") {
      setActiveTournamentTab("tournament-predictions");
      return;
    }
    if (isTournamentUpcoming) {
      setActiveTournamentTab("tournament-rules");
      return;
    }
    if (hash === "tournament-pairings" || hash.startsWith("tournament-round-")) {
      setActiveTournamentTab("tournament-pairings");
    } else if (hash === "tournament-participants") {
      setActiveTournamentTab("tournament-participants");
    } else if (hash === "tournament-standings") {
      setActiveTournamentTab("tournament-standings");
    } else if (hash === "tournament-rules") {
      setActiveTournamentTab("tournament-rules");
    }
  }, [isSwissFormat, isTournamentUpcoming, tournamentId]);

  // Group matches by Round for Swiss Round-by-Round display
  const matchesByRound = {};
  if (tournament?.matches) {
    tournament.matches.forEach((m) => {
      const r = m.round || 1;
      if (!matchesByRound[r]) matchesByRound[r] = [];
      matchesByRound[r].push(m);
    });
  }
  const sortedRounds = Object.keys(matchesByRound).map(Number).sort((a, b) => a - b);
  const maxCurrentRound = sortedRounds.length > 0 ? Math.max(...sortedRounds) : 0;
  const nextRoundNum = maxCurrentRound + 1;
  const activeRoundMatches = matchesByRound[activePairingRound] || [];
  const predictionMatchesByRound = {};
  (tournament?.matches || []).filter(isPredictionMatch).forEach((match) => {
    const round = Number(match.round) || 1;
    if (!predictionMatchesByRound[round]) predictionMatchesByRound[round] = [];
    predictionMatchesByRound[round].push(match);
  });
  const predictionRoundGroups = Object.entries(predictionMatchesByRound)
    .sort(([roundA], [roundB]) => Number(roundA) - Number(roundB));
  const predictionResultRows = predictionRoundGroups.flatMap(([round, matches]) =>
    matches.map((match, index) => {
      const summary = tournamentPredictions[String(match._id)] || {};
      return {
        ...match,
        round: Number(round),
        matchCode: match.matchCode || `Match ${index + 1}`,
        totalVotes: Number(summary.totalVotes) || 0,
        ...getCrowdPredictionComparison(match, summary)
      };
    })
  );
  const predictionResultStats = summarizeCrowdPredictionResults(predictionResultRows);
  const getByeReplacementCandidates = (byeMatch) => {
    if (
      !isStaff ||
      !isSwissFormat ||
      !byeMatch?._id ||
      Number(byeMatch.round) !== maxCurrentRound ||
      String(tournament?.status || "").toLowerCase() === "completed"
    ) return [];

    const byePlayerName = String(byeMatch.white || "").trim().toLowerCase();
    const alreadyPaired = new Set(
      activeRoundMatches
        .filter((match) => match !== byeMatch)
        .flatMap((match) => [match.white, match.black])
        .map((name) => String(name || "").trim().toLowerCase())
    );
    const earlierOpponentNames = new Set(
      (tournament?.matches || [])
        .filter((match) => Number(match.round) < Number(byeMatch.round))
        .flatMap((match) => {
          const whiteName = String(match.white || "").trim().toLowerCase();
          const blackName = String(match.black || "").trim().toLowerCase();
          if (whiteName === byePlayerName) return [blackName];
          if (blackName === byePlayerName) return [whiteName];
          return [];
        })
    );

    return (tournament?.playersList || []).filter((player) => {
      const name = String(player.name || "").trim();
      const normalizedName = name.toLowerCase();
      return name &&
        normalizedName !== byePlayerName &&
        normalizedName !== "bye" &&
        normalizedName !== "tbd" &&
        !alreadyPaired.has(normalizedName) &&
        !earlierOpponentNames.has(normalizedName);
    });
  };

  useEffect(() => {
    if (sortedRounds.length > 0 && !sortedRounds.includes(activePairingRound)) {
      setActivePairingRound(maxCurrentRound);
    }
    // sortedRounds is derived from the tournament matches and is intentionally represented by its length here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxCurrentRound, sortedRounds.length, activePairingRound]);

  const openPlayerPreview = (playerName, extra = {}) => {
    if (!playerName || playerName === "BYE" || playerName === "— BYE —" || playerName === "TBD") return;
    const clean = playerName.trim();
    const profileFromDb = tournament?.playerProfiles?.[clean] || tournament?.playerProfiles?.[clean.toLowerCase()] || {};
    const avatarUrl = getPlayerAvatarUrl(clean, tournament?.playerAvatars);

    // Find swiss standing if exists
    const standing = swissStandings.find(s => s.name.toLowerCase() === clean.toLowerCase());

    const dbCheers = typeof profileFromDb.cheers === "number" ? profileFromDb.cheers : 0;

    setSelectedPlayerModal({
      name: clean,
      id: profileFromDb.id || "",
      email: profileFromDb.email || "",
      avatar: avatarUrl,
      major: profileFromDb.major || extra.major || standing?.major || "Zewail City Tactician",
      batch: profileFromDb.batch || "ZC '25",
      rating: profileFromDb.effectiveRating ||
              (profileFromDb.chessComRating > 0 && profileFromDb.chessComRating) ||
              (profileFromDb.fideRating > 0 && profileFromDb.fideRating) ||
              (profileFromDb.lichessRating > 0 && profileFromDb.lichessRating) ||
              (extra.rating && extra.rating !== 1500 && extra.rating !== 0 ? extra.rating : null) ||
              (standing?.rating && standing?.rating !== 1500 && standing?.rating !== 0 ? standing?.rating : null) ||
              "Unrated",
      chessTitle: profileFromDb.chessTitle || "",
      favOpening: profileFromDb.favOpening || "",
      bio: profileFromDb.bio || "Active tournament tactician competing for Zewail City honors.",
      standing: standing || null
    });
    setCheerCount(dbCheers);
    setCheered(false);
    setChallengeSent(false);

    // Fetch fresh profile from database to ensure up-to-date cheer count, email, and favOpening
    const fetchFreshProfile = async () => {
      try {
        // Resolve by the exact account id. Emails are stripped from this payload and
        // names are shared by duplicate members, so ?name= can return another player.
        const queryUrl = profileFromDb.id
          ? `${API_BASE}/api/profile?id=${encodeURIComponent(profileFromDb.id)}`
          : profileFromDb.email
            ? `${API_BASE}/api/profile?email=${encodeURIComponent(profileFromDb.email)}&name=${encodeURIComponent(profileFromDb.name || clean)}`
            : `${API_BASE}/api/profile?name=${encodeURIComponent(clean)}`;
        const res = await fetch(queryUrl);
        if (res.ok) {
          const prof = await res.json();
          if (typeof prof.cheers === "number") {
            setCheerCount(prof.cheers);
            if (tournament?.playerProfiles) {
              if (!tournament.playerProfiles[clean]) tournament.playerProfiles[clean] = {};
              tournament.playerProfiles[clean].cheers = prof.cheers;
              if (prof.email) tournament.playerProfiles[clean].email = prof.email;
              if (prof.favOpening !== undefined) tournament.playerProfiles[clean].favOpening = prof.favOpening;
              // Keep the card pointed at the account we just resolved: the View Profile
              // link must not fall back to the shared display name.
              if (prof._id) {
                tournament.playerProfiles[clean].id = prof._id;
                setSelectedPlayerModal(prev => (prev && prev.name === clean ? { ...prev, id: prof._id } : prev));
              }
            }
          }
          if (prof) {
            setSelectedPlayerModal(prev => {
              if (!prev || prev.name !== clean) return prev;
              const freshRating = (prof.chessComRating > 0 && prof.chessComRating) ||
                                  (prof.fideRating > 0 && prof.fideRating) ||
                                  (prof.lichessRating > 0 && prof.lichessRating) ||
                                  (prof.rating > 0 && prof.rating ? prof.rating : null) ||
                                  "Unrated";
              return {
                ...prev,
                email: prof.email || prev.email,
                avatar: resolveMemberAvatar(prof, prev.avatar),
                favOpening: prof.favOpening || "",
                rating: freshRating,
                major: prof.major || prev.major,
                bio: prof.bio || prev.bio,
                chessTitle: prof.chessTitle || prev.chessTitle
              };
            });
          }
        }
      } catch (e) {}
    };
    fetchFreshProfile();
  };

  const handleSendCheer = async () => {
    if (!selectedPlayerModal) return;
    const newCount = cheerCount + 1;
    setCheerCount(newCount);
    setCheered(true);

    const playerName = selectedPlayerModal.name;
    // Structured identity only: the plain name is stripped of student IDs on the server
    // and is NOT a column in the users collection, so it can match the wrong member.
    const playerEmail = selectedPlayerModal.email || "";
    const loggedInEmail = localStorage.getItem("adminEmail") || localStorage.getItem("userEmail") || "";
    const loggedInName = localStorage.getItem("userName") || "";

    try {
      const res = await fetch(`${API_BASE}/api/users/cheer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetEmail: playerEmail || "",
          targetName: playerName || "",
          cheererEmail: loggedInEmail,
          cheererName: loggedInName
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.cheers === "number") {
          setCheerCount(data.cheers);
          if (tournament?.playerProfiles) {
            if (tournament.playerProfiles[playerName]) tournament.playerProfiles[playerName].cheers = data.cheers;
            if (playerEmail && tournament.playerProfiles[playerEmail]) tournament.playerProfiles[playerEmail].cheers = data.cheers;
          }
        }
      }
    } catch (err) {
      console.warn("Cheer failed:", err.message);
    }
  };

  const handleSendChallenge = (e) => {
    e.preventDefault();
    setChallengeSent(true);
  };

  // Derive podium winners for celebration modal (works for both Swiss and Knockout formats)
  let podiumP1 = (swissStandings && swissStandings[0]) || null;
  let podiumP2 = (swissStandings && swissStandings[1]) || null;
  let podiumP3 = (swissStandings && swissStandings[2]) || null;

  if (!podiumP1 && tournament) {
    if (tournament.winner) {
      podiumP1 = { name: tournament.winner, points: "Champion" };
    }
    const matches = tournament.matches || [];
    const allMatchesCompleted = matches.length > 0 && matches.every(m => m.result && m.result !== "Pending");
    if (allMatchesCompleted) {
      const maxRound = Math.max(...matches.map(m => m.round || 1));
      const roundMatches = matches.filter(m => (m.round || 1) === maxRound);
      const isKnockout = (tournament.type || "").toLowerCase().includes("knockout") ||
                         (tournament.type || "").toLowerCase().includes("elimination");

      if (isKnockout && roundMatches.length === 1 && (maxRound > 1 || (tournament.playersList && tournament.playersList.length <= 2))) {
        const finalMatch = roundMatches[0];
        if (finalMatch && finalMatch.result && finalMatch.result !== "Pending") {
          const champ = isWhiteWinner(finalMatch.result) ? finalMatch.white : (isBlackWinner(finalMatch.result) ? finalMatch.black : null);
          const runnerUp = isWhiteWinner(finalMatch.result) ? finalMatch.black : (isBlackWinner(finalMatch.result) ? finalMatch.white : null);
          if (champ && champ !== "BYE" && !podiumP1) podiumP1 = { name: champ, points: "1st Place" };
          if (runnerUp && runnerUp !== "BYE" && !podiumP2) podiumP2 = { name: runnerUp, points: "Finalist" };
        }
      }
    }
    if (tournament.podium && Array.isArray(tournament.podium)) {
      if (tournament.podium[0] && !podiumP1) podiumP1 = tournament.podium[0];
      if (tournament.podium[1] && !podiumP2) podiumP2 = tournament.podium[1];
      if (tournament.podium[2] && !podiumP3) podiumP3 = tournament.podium[2];
    }
  }

  // A knockout keeps no third place on the podium array: it is the beaten semi-finalist the
  // third-place match settled, so read it from the bracket instead of leaving the card blank.
  if (tournament && !podiumP3 && isKnockoutTournament(tournament.type)) {
    const bracketPodium = podiumFromTournament(tournament);
    if (!podiumP1 && bracketPodium.winner) podiumP1 = bracketPodium.winner;
    if (!podiumP2 && bracketPodium.runnerUp) podiumP2 = bracketPodium.runnerUp;
    podiumP3 = bracketPodium.thirdPlace;
  }

  const loadPodiumCardPlan = async () => {
    const res = await fetch(`${API_BASE}/api/tournaments/${tournament._id || tournament.id}/podium-cards`, { headers: withAuthHeader() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not read the podium cards.");
    setPodiumCardPlan(data);
  };

  const openPodiumCardPlan = async () => {
    setPodiumCardBusy(true);
    setPodiumCardNote("");
    try {
      await loadPodiumCardPlan();
    } catch (err) {
      setPodiumCardPlan(null);
      setPodiumCardNote(err.message || "Could not read the podium cards.");
    } finally {
      setPodiumCardBusy(false);
    }
  };

  const confirmPodiumCards = async () => {
    setPodiumCardBusy(true);
    setPodiumCardNote("");
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournament._id || tournament.id}/podium-cards`, {
        method: "POST",
        headers: withAuthHeader()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not write the podium cards.");
      setPodiumCardNote(data.written && data.written.length
        ? `Wrote ${data.written.length} card${data.written.length === 1 ? "" : "s"}: ${data.written.map((card) => `${card.name} (${card.role})`).join(", ")}.`
        : "Nothing to write - every place is already recorded.");
      await loadPodiumCardPlan();
    } catch (err) {
      setPodiumCardNote(err.message || "Could not write the podium cards.");
    } finally {
      setPodiumCardBusy(false);
    }
  };

  return (
    <div className="tournament-wrapper">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />

      <div className="layout-container">
        <div className="main-content">
          {feedbackNotice && (
            <div
              className={`tournament-feedback-notice tournament-feedback-${feedbackNotice.tone}`}
              role="status"
              aria-live="polite"
            >
              <span className={`tournament-notice-icon tournament-notice-icon-${feedbackNotice.tone}`} aria-hidden="true">
                {feedbackNotice.tone === "success" ? "✓" : feedbackNotice.tone === "error" ? "!" : "i"}
              </span>
              <span>{feedbackNotice.message}</span>
              <button type="button" onClick={() => setFeedbackNotice(null)} aria-label="Dismiss notification">×</button>
            </div>
          )}
          {isLoading ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "20px", padding: "12px 0" }}>
              <LiveTournamentSkeleton />
              <TableSkeleton rows={5} />
            </div>
          ) : error || !tournament ? (
            <div className="details-error-state">
              <span className="details-error-icon">⚠️</span>
              <p>{error || "Could not retrieve tournament details. Please verify the URL."}</p>
              <button
                type="button"
                className="details-retry-btn"
                onClick={() => {
                  setError(null);
                  setIsLoading(true);
                  fetchTournamentDetails();
                }}
              >
                Retry loading tournament
              </button>
            </div>
          ) : (
            <>
              {/* Premium Hero Banner */}
              <div id="tournament-overview" className="tournament-hero-card tournament-section-anchor">
                <div className="tournament-hero-top">
                  <div className="tournament-breadcrumb">
                    <a href="/tournaments" className="back-link">← All Tournaments</a>
                    <span className="breadcrumb-sep">/</span>
                    <span className="breadcrumb-curr">{tournament.type || "Tournament"}</span>
                  </div>
                  <div className={`tournament-type-pill status-${(tournament.status || "upcoming").toLowerCase()}`}>
                    <span className="pill-dot"></span>
                    <span>{tournament.status || "Upcoming"} · {tournament.type || "Swiss Format"}</span>
                  </div>
                </div>

                <h1 className="tournament-hero-title">{tournament.title}</h1>

                <div className="tournament-hero-meta-grid">
                  <div className="hero-meta-item">
                    <span className="meta-icon">📅</span>
                    <div className="meta-texts">
                      <span className="meta-label">Dates</span>
                      <span className="meta-val">{tournament.startDate} {tournament.endDate && tournament.endDate !== 'Unknown' ? `to ${tournament.endDate}` : ""}</span>
                    </div>
                  </div>

                  <div className="hero-meta-item">
                    <span className="meta-icon">📍</span>
                    <div className="meta-texts">
                      <span className="meta-label">Location</span>
                      <span className="meta-val">{tournament.location || "Zewail City Campus"}</span>
                    </div>
                  </div>

                  <div className="hero-meta-item">
                    <span className="meta-icon">⏱️</span>
                    <div className="meta-texts">
                      <span className="meta-label">Time Control</span>
                      <span className="meta-val">{tournament.time || "10 min Rapid"}</span>
                    </div>
                  </div>

                  <div className="hero-meta-item">
                    <span className="meta-icon">👥</span>
                    <div className="meta-texts">
                      <span className="meta-label">Competitors</span>
                      <span className="meta-val">{tournament.playersList?.length || tournament.players || 0} Registered</span>
                    </div>
                  </div>

                  {/* A final longer than the standard two-game match is part of the format, so
                      it is published with the rest of the format rather than at the end. */}
                  {effectiveFinalBestOf(tournament) > 2 && (
                    <div className="hero-meta-item">
                      <span className="meta-icon">🏁</span>
                      <div className="meta-texts">
                        <span className="meta-label">Final</span>
                        <span className="meta-val">{finalLengthLabel(effectiveFinalBestOf(tournament))}</span>
                      </div>
                    </div>
                  )}
                </div>

                {(tournament.organisers || []).length > 0 && (
                  <div className="tournament-organisers">
                    <span className="organisers-label">Organised by</span>
                    <div className="organisers-list">
                      {(tournament.organisers || []).map((person) => {
                        const profileHref = `/profile?id=${encodeURIComponent(person.memberId || '')}${person.name ? `&name=${encodeURIComponent(person.name)}` : ''}`;
                        return (
                          <a key={person.email || person.name} className="organiser-chip" href={profileHref}>
                            <img
                              src={person.avatarUrl || "/Icons/unknown.png"}
                              alt=""
                              className="organiser-avatar"
                              onError={(event) => { if (!event.currentTarget.src.endsWith('/Icons/unknown.png')) event.currentTarget.src = '/Icons/unknown.png'; }}
                            />
                            <span className="organiser-text">
                              <span className="organiser-name">{person.name || person.email}</span>
                              {person.role && <span className="organiser-role">{person.role}</span>}
                            </span>
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}

                {tournament.description && (
                  <p className="tournament-hero-desc">
                    {tournament.description}
                  </p>
                )}

                {currentUserIsRegistered && (
                  <div className="player-tournament-focus-card">
                    <div className="player-focus-heading">
                      <div>
                        <span className="player-focus-eyebrow">YOUR TOURNAMENT STATUS</span>
                        <h2>{isTournamentUpcoming ? "You are registered" : "Your tournament dashboard"}</h2>
                      </div>
                      <span className={`player-focus-status status-${(tournament.status || "upcoming").toLowerCase()}`}>
                        {tournament.status || "Upcoming"}
                      </span>
                    </div>
                    <div className="player-focus-grid">
                      <div>
                        <span className="player-focus-label">Standing</span>
                        <strong>{currentPlayerStanding ? `#${swissStandings.indexOf(currentPlayerStanding) + 1}` : "Not started"}</strong>
                      </div>
                      <div>
                        <span className="player-focus-label">Score</span>
                        <strong>{currentPlayerStanding ? `${currentPlayerStanding.points} pts` : "—"}</strong>
                      </div>
                      <div>
                        <span className="player-focus-label">Record</span>
                        <strong>{currentPlayerStanding ? `${currentPlayerStanding.wins}W · ${currentPlayerStanding.draws}D · ${currentPlayerStanding.losses}L` : "—"}</strong>
                      </div>
                      <div className="player-focus-next-match">
                        <span className="player-focus-label">Next pairing</span>
                        <strong>
                          {currentPlayerNextMatch
                            ? `${currentPlayerNextMatch.white} vs ${currentPlayerNextMatch.black}`
                            : isTournamentUpcoming
                              ? "Pairings will appear when play begins"
                              : "No pending pairing"}
                        </strong>
                      </div>
                    </div>
                    {isTournamentOngoing && currentPlayerNextMatch && (
                      <p className="player-focus-note">
                        Round {currentPlayerNextMatch.round || tournament.currentRound || 1} is waiting for a result. Check the pairings section below for match details.
                      </p>
                    )}
                  </div>
                )}

                {/* Sleek Integrated Tournament Progress Tracker */}
                {(() => {
                  const currentStatus = tournament.status || "Upcoming";
                  let progressPct = 0;
                  let progressMsg = "";
                  let badgeColor = "#3498db";

                  if (currentStatus === "Completed") {
                    progressPct = 100;
                    progressMsg = "Tournament Completed 🏆";
                    badgeColor = "#2ecc71";
                  } else if (currentStatus === "Ongoing") {
                    const matches = tournament.matches || [];
                    const completed = matches.filter(m => m.result && m.result !== "Pending").length;
                    if (matches.length > 0) {
                      progressPct = Math.round((completed / matches.length) * 100);
                      progressMsg = `Live In Progress — Round ${tournament.currentRound || 1}`;
                    } else {
                      progressPct = 15;
                      progressMsg = "Live In Progress — Pairings Active";
                    }
                    badgeColor = "#f3c144";
                  } else {
                    progressPct = 0;
                    progressMsg = `Registration Open — Starts ${tournament.startDate || "Soon"}`;
                    badgeColor = "#3498db";
                  }

                  return (
                    <div className="hero-progress-wrapper">
                      <div className="hero-progress-meta">
                        <div className="hero-progress-status">
                          <span className="hero-progress-indicator" style={{ background: badgeColor, boxShadow: `0 0 10px ${badgeColor}` }}></span>
                          <span className="hero-progress-label">{progressMsg}</span>
                        </div>
                        <span className="hero-progress-percent" style={{ color: badgeColor }}>{progressPct}% Completed</span>
                      </div>
                      <div className="hero-progress-track">
                        <div
                          className="hero-progress-fill"
                          style={{
                            width: `${progressPct}%`,
                            background: badgeColor === "#2ecc71" ? "#2ecc71" : badgeColor === "#f3c144" ? "linear-gradient(90deg, #f3c144, #e2b033)" : "#3498db"
                          }}
                        />
                      </div>
                    </div>
                  );
                })()}

                <div className="tournament-export-actions">
                  {tournament.status === "Completed" && (
                    <button
                      type="button"
                      onClick={() => setCelebrationModalOpen(true)}
                      className="export-tournament-btn celebration-trigger-btn"
                      style={{
                        background: "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)",
                        color: "#12100d",
                        fontWeight: "900",
                        boxShadow: "0 4px 18px rgba(243, 193, 68, 0.45)",
                        border: "none"
                      }}
                      title="View Championship Podium & Winner Celebration"
                    >
                      <span>🏆</span>
                      <span>Championship Podium</span>
                    </button>
                  )}
                  {tournament.status === "Completed" && isKnockoutTournament(tournament.type) && can("history.manage") && (
                    <>
                      <button
                        type="button"
                        onClick={openPodiumCardPlan}
                        className="export-tournament-btn"
                        disabled={podiumCardBusy}
                        style={{
                          background: "rgba(243,193,68,0.12)",
                          color: "#f3c144",
                          fontWeight: "800",
                          border: "1px solid rgba(243,193,68,0.45)"
                        }}
                        title="Check the Hall of Fame cards this bracket should have written"
                      >
                        <span>🏅</span>
                        <span>Podium cards</span>
                      </button>
                      {(podiumCardPlan || podiumCardNote) && (
                        <div
                          style={{
                            flexBasis: "100%",
                            border: "1px solid rgba(243,193,68,0.35)",
                            background: "rgba(18,16,13,0.72)",
                            borderRadius: "12px",
                            padding: "12px 14px",
                            color: "#f4efe4",
                            fontSize: "13px",
                            lineHeight: 1.5
                          }}
                        >
                          {podiumCardPlan && (
                            <>
                              <div style={{ fontWeight: 900, marginBottom: "4px" }}>
                                Hall of Fame cards for {podiumCardPlan.title}
                              </div>
                              <div style={{ color: "#b9b2c8", marginBottom: "8px" }}>
                                Champion: {podiumCardPlan.podium && podiumCardPlan.podium.winner ? podiumCardPlan.podium.winner : "not recorded"}
                                {" · "}Runner-up: {podiumCardPlan.podium && podiumCardPlan.podium.runnerUp ? podiumCardPlan.podium.runnerUp : "not recorded"}
                                {" · "}Third: {podiumCardPlan.podium && podiumCardPlan.podium.third ? podiumCardPlan.podium.third : "not recorded"}
                              </div>
                              {(podiumCardPlan.cards || []).map((card) => (
                                <div key={card.stableId} style={{ display: "flex", justifyContent: "space-between", gap: "12px", padding: "3px 0" }}>
                                  <span>{card.desc} - {card.name}</span>
                                  <span style={{ color: card.exists ? "#7ee0a1" : "#f3c144", fontWeight: 800, whiteSpace: "nowrap" }}>
                                    {card.exists ? "already recorded" : "missing"}
                                  </span>
                                </div>
                              ))}
                              {podiumCardPlan.missing > 0 ? (
                                <button
                                  type="button"
                                  onClick={confirmPodiumCards}
                                  disabled={podiumCardBusy}
                                  className="export-tournament-btn"
                                  style={{
                                    marginTop: "10px",
                                    background: "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)",
                                    color: "#12100d",
                                    fontWeight: "900",
                                    border: "none"
                                  }}
                                >
                                  <span>✅</span>
                                  <span>{podiumCardBusy ? "Writing..." : `Write ${podiumCardPlan.missing} missing card${podiumCardPlan.missing === 1 ? "" : "s"}`}</span>
                                </button>
                              ) : (
                                <div style={{ marginTop: "8px", color: "#7ee0a1", fontWeight: 800 }}>
                                  Every place this bracket earned is already in the Hall of Fame.
                                </div>
                              )}
                            </>
                          )}
                          {podiumCardNote && (
                            <div style={{ marginTop: "8px", color: "#f3c144", fontWeight: 700 }}>{podiumCardNote}</div>
                          )}
                          <button
                            type="button"
                            onClick={() => { setPodiumCardPlan(null); setPodiumCardNote(""); }}
                            style={{ marginTop: "8px", background: "transparent", border: "none", color: "#9d94b8", cursor: "pointer", fontSize: "12px" }}
                          >
                            Close
                          </button>
                        </div>
                      )}
                    </>
                  )}
                  {certificatesAvailable && currentUserHasRegisteredEmail && localStorage.getItem("adminToken") && (
                    <button type="button" className="export-tournament-btn feedback-podium-btn" onClick={() => setFeedbackModalOpen(true)}>
                      <span>💬</span><span>{tournamentFeedback ? "Update tournament feedback" : "Give tournament feedback"}</span>
                    </button>
                  )}
                  {/* Certificate download is available in the player standings table below */}
                  {!isStaff && isTournamentUpcoming && (
                    currentUserIsRegistered ? (
                      <button
                        type="button"
                        onClick={handleLeaveTournament}
                        className="export-tournament-btn tournament-action-btn leave-tournament-btn"
                        title="Leave this tournament"
                      >
                        <span>↩</span>
                        <span>Exit Tournament</span>
                      </button>
                    ) : (
                      <div className="join-gate-wrap">
                        <button
                          type="button"
                          onClick={handleJoinTournament}
                          className="export-tournament-btn tournament-action-btn join-tournament-btn"
                          style={joinGate && !joinGate.allowed ? {
                            background: "rgba(255,255,255,0.06)",
                            color: "#9aa3b2",
                            fontWeight: "800",
                            border: "1px solid rgba(255,255,255,0.14)",
                            cursor: "not-allowed",
                            boxShadow: "none"
                          } : {
                            background: "linear-gradient(135deg, #2ecc71, #27ae60)",
                            color: "#fff",
                            fontWeight: "800",
                            boxShadow: "0 4px 15px rgba(46, 204, 113, 0.4)"
                          }}
                          disabled={Boolean(joinGate && !joinGate.allowed)}
                          title={joinGate && !joinGate.allowed ? joinGate.reason : "Register for this tournament"}
                        >
                          <span>♟️</span>
                          <span>Join Tournament</span>
                        </button>
                        {joinGate && !joinGate.allowed && (
                          <p className="join-gate-reason">
                            {joinGate.reason}
                            {/* The reason already names their rating when we have one;
                                only add it when it is not in the sentence. */}
                            {joinGate.ratingLabel && !String(joinGate.reason || "").includes(joinGate.ratingLabel)
                              ? ` (you: ${joinGate.ratingLabel})`
                              : ""}
                          </p>
                        )}
                      </div>
                    )
                  )}
                  {isStaff && (
                    <button
                      type="button"
                      onClick={handleOpenEditModal}
                      className="export-tournament-btn edit-btn"
                      title="Manage tournament timings, dates, format, and campus venue"
                    >
                      <span>⚙️</span>
                      <span>Manage / Edit Info</span>
                    </button>
                  )}
                  {showSheetDownloads && (
                    <span
                      role="group"
                      aria-label="Pairings poster colour"
                      style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px", borderRadius: "10px", border: "1px solid rgba(243,193,68,0.32)", background: "rgba(20,18,13,0.6)" }}
                    >
                      {[["gold", "Gold"], ["violet", "Violet"]].map(([value, label]) => {
                        const active = pairingsPosterColour === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setPairingsPosterColour(value)}
                            aria-pressed={active}
                            title={`Download the pairings poster in ${label.toLowerCase()}`}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                              border: active ? "1px solid rgba(243,193,68,0.6)" : "1px solid transparent",
                              background: active ? "linear-gradient(135deg,#f7ce68,#f3c144)" : "transparent",
                              color: active ? "#12100d" : "#a89f91",
                              borderRadius: "7px",
                              padding: "5px 9px",
                              fontSize: "0.72rem",
                              fontWeight: 800,
                              cursor: "pointer"
                            }}
                          >
                            <span aria-hidden="true" style={{ width: "9px", height: "9px", borderRadius: "50%", background: value === "gold" ? "#f3c144" : "#7c3aed", border: active ? "1px solid rgba(0,0,0,0.35)" : "1px solid rgba(255,255,255,0.25)" }} />
                            {label}
                          </button>
                        );
                      })}
                    </span>
                  )}
                  {showSheetDownloads && (
                    <button
                      type="button"
                      onClick={handleDownloadTomorrowPairingsPNG}
                      className="export-tournament-btn png-btn"
                      disabled={tomorrowPairingsExporting}
                      title={`Download tomorrow's scheduled pairings and times as a PNG (Cairo local time), in ${pairingsPosterColour}`}
                    >
                      <Download size={15} aria-hidden="true" />
                      <span>{tomorrowPairingsExporting ? "Preparing pairings PNG…" : "Tomorrow's Pairings PNG"}</span>
                    </button>
                  )}
                  {showSheetDownloads && tournament.status === "Completed" && (
                    <button
                      type="button"
                      onClick={handleExportPNG}
                      className="export-tournament-btn png-btn"
                      title="Download Official Branded Tournament Summary Card as PNG Image"
                    >
                      <span>🖼️</span>
                      <span>Download PNG (Image)</span>
                    </button>
                  )}
                  {showSheetDownloads && isSwissFormat && (
                    <button
                      type="button"
                      onClick={handleExportStandingsPDF}
                      className="export-tournament-btn pdf-btn"
                      style={{
                        background: "linear-gradient(135deg, rgba(243, 193, 68, 0.15) 0%, rgba(212, 163, 42, 0.08) 100%)",
                        border: "1px solid rgba(243, 193, 68, 0.4)",
                        color: "#f3c144"
                      }}
                      title="Download Official A4 Standings Sheet as PDF"
                    >
                      <span>📜</span>
                      <span>Export Standings PDF</span>
                    </button>
                  )}
                  {showSheetDownloads && <button
                    type="button"
                    onClick={handleExportCSV}
                    className="export-tournament-btn csv-btn"
                    title="Export Standings Report as CSV"
                  >
                    <span>📊</span>
                    <span>Export CSV Report</span>
                  </button>}
                </div>
              </div>

              <nav className="dashboard-tabs tournament-desktop-tabs tournament-quick-nav" aria-label="Tournament sections">
                <span className="quick-nav-label">Tournament sections</span>
                <div className="quick-nav-links">
                  {tournamentSectionItems.map(([id, , label]) => (
                    <a
                      key={id}
                      className={activeSectionId === id ? "active" : ""}
                      href={`#${id}`}
                      onClick={(event) => {
                        event.preventDefault();
                        navigateToSection(id);
                      }}
                    >
                      {label}
                    </a>
                  ))}
                </div>
              </nav>

              <div className="tournament-mobile-nav-wrapper">
                <button
                  type="button"
                  className="tournament-mobile-nav-trigger"
                  onClick={() => setTournamentMenuOpen(true)}
                  aria-label="Open tournament sections menu"
                  aria-expanded={tournamentMenuOpen}
                >
                  <div className="tournament-mobile-nav-left">
                    <span className="tournament-mobile-nav-menu-icon">☰</span>
                    <span className="tournament-mobile-nav-active-icon">{activeSectionItem[1]}</span>
                    <div className="tournament-mobile-nav-text">
                      <span className="tournament-mobile-nav-section-label">Active Section</span>
                      <span className="tournament-mobile-nav-active-title">{activeSectionItem[2]}</span>
                    </div>
                  </div>
                  <div className="tournament-mobile-nav-right">
                    <span className="tournament-mobile-nav-switch-hint">Switch</span>
                    <span className="tournament-mobile-nav-arrow">›</span>
                  </div>
                </button>
              </div>

              {tournamentMenuOpen && (
                <div className="tournament-mobile-menu-overlay" onClick={() => setTournamentMenuOpen(false)}>
                  <div className="tournament-mobile-menu-drawer" role="dialog" aria-modal="true" aria-label="Tournament sections menu" onClick={(event) => event.stopPropagation()}>
                    <div className="tournament-mobile-menu-header">
                      <h3>☰ Tournament Sections</h3>
                      <button type="button" onClick={() => setTournamentMenuOpen(false)} aria-label="Close tournament sections menu">✕</button>
                    </div>
                    {tournamentSectionItems.map(([id, icon, label]) => (
                      <button
                        type="button"
                        key={id}
                        className={`tournament-mobile-menu-item${activeSectionId === id ? " active" : ""}`}
                        onClick={() => navigateToSection(id)}
                      >
                        <span>{icon}</span>
                        <span>{label}</span>
                        {activeSectionId === id && <span className="tournament-mobile-menu-check">✓</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Staff controls for OC and Admins */}
              {isStaff && (
                <div style={{ marginTop: "30px" }}>
                  <h2 className="section-title">Staff Actions (Organizing Committee)</h2>
                  <div className="staff-actions" style={{ gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
                    {canManagePredictions && (
                      <div className="prediction-setting-control">
                        <div>
                          <strong>Match predictions &amp; pairing emails</strong>
                          <span>Enable live winner voting and email participants when a round’s pairings are ready.</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(tournament.predictionsEnabled)}
                          aria-label="Enable match prediction voting and pairing emails"
                          className={`prediction-toggle${tournament.predictionsEnabled ? " enabled" : ""}`}
                          onClick={handleTogglePredictions}
                          disabled={predictionSettingsSaving}
                        >
                          <span className="prediction-toggle-thumb" />
                          <span>{predictionSettingsSaving ? "Saving…" : tournament.predictionsEnabled ? "ON" : "OFF"}</span>
                        </button>
                      </div>
                    )}
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", background: "#15120c", padding: "8px 14px", borderRadius: "8px", border: "1px solid #f3c144" }}>
                      <span style={{ color: "#f3c144", fontWeight: "bold", fontSize: "0.85rem" }}>Update Status:</span>
                      <select
                        value={tournament.status || "Upcoming"}
                        onChange={(e) => handleUpdateTournamentStatus(e.target.value)}
                        style={{ background: "transparent", color: "#fff", border: "none", fontWeight: "800", cursor: "pointer", outline: "none" }}
                      >
                        <option value="Upcoming" style={{ background: "#15120c" }}>Upcoming (Registration Open)</option>
                        <option value="Ongoing" style={{ background: "#15120c" }}>Ongoing (Tournament Live)</option>
                        <option value="Completed" style={{ background: "#15120c" }}>Completed (Finished)</option>
                      </select>
                    </div>


                    {/* Email Certificates removed as requested */}

                    {/* Add Match Pairing only makes sense for Knockout if no bracket is generated yet */}
                    {!isSwissFormat && isTournamentOngoing && (!tournament.matches || tournament.matches.length === 0) && (
                      <button className="add-btn" onClick={() => setMatchModalOpen(true)}>
                        + Add Manual Matchup
                      </button>
                    )}

                    {/* Bracket Generation buttons for Knockout */}
                    {!isSwissFormat && isTournamentOngoing && (!tournament.matches || tournament.matches.length === 0) && (
                      <button
                        className="add-btn"
                        onClick={() => handleGenerateKnockoutBracket(false)}
                        style={{ background: "linear-gradient(135deg, #f3c144, #d4a32a)", color: "#15120c", fontWeight: "800" }}
                      >
                        ⚡ Generate Seeded Bracket
                      </button>
                    )}
                    {!isSwissFormat && (!tournament.matches || tournament.matches.length === 0) && (
                      <button
                        className="add-btn"
                        onClick={() => handleGenerateKnockoutBracket(true)}
                        style={{ background: "linear-gradient(135deg, #bab19c, #8c8575)", color: "#15120c", fontWeight: "800" }}
                      >
                        🎲 Generate Random Bracket
                      </button>
                    )}

                    {/* Advance to next round for Knockout */}
                    {!isSwissFormat && isTournamentOngoing && tournament.matches && tournament.matches.length > 0 && (
                      <button
                        className="add-btn"
                        onClick={handleGenerateNextKnockoutRound}
                        style={{ background: "linear-gradient(135deg, #f3c144, #d4a32a)", color: "#15120c", fontWeight: "800" }}
                      >
                        ⚡ Generate Next Round Pairings ➔
                      </button>
                    )}

                    {/* Swiss pairings generation */}
                    {isSwissFormat && isTournamentOngoing && (!tournament.rounds || sortedRounds.length < tournament.rounds) && (
                      <button
                        className="add-btn"
                        onClick={handleGenerateNextRound}
                        style={{ background: "linear-gradient(135deg, #f3c144, #d4a32a)", color: "#15120c", fontWeight: "800" }}
                      >
                        ⚡ Generate Round {nextRoundNum} Pairings
                      </button>
                    )}

                    {/* Rollback Last Round button (only visible if tournament has matches and tournament is NOT completed) */}
                    {tournament.status !== "Completed" && tournament.matches && tournament.matches.length > 0 && (
                      <button
                        className="add-btn"
                        onClick={handleRollbackLastRound}
                        style={{ background: "linear-gradient(135deg, #d9534f, #c9302c)", color: "#fff", fontWeight: "800" }}
                      >
                        ↩ Rollback Last Round
                      </button>
                    )}

                    {/* Reset Tournament Bracket (Knockout only, if not completed) */}
                    {!isSwissFormat && tournament.status !== "Completed" && tournament.matches && tournament.matches.length > 0 && (
                      <button
                        className="add-btn"
                        onClick={handleResetBracket}
                        style={{ background: "linear-gradient(135deg, #e67e22, #d35400)", color: "#fff", fontWeight: "800" }}
                        title="Reset bracket and clear all matches to re-seed"
                      >
                        🔄 Reset Bracket
                      </button>
                    )}
                  </div>
                </div>
              )}

              {tournament?.predictionsEnabled && (
                <section
                  id="tournament-predictions"
                  className="tournament-predictions-panel tournament-section-anchor"
                  hidden={activeSectionId !== "tournament-predictions"}
                >
                  <div className="tournament-predictions-header">
                    <div>
                      <h2>♟️ Predict the Round Winners</h2>
                      <p>Choose a winner for each matchup, then compare the crowd favorite with the official result.</p>
                    </div>
                    <div className="prediction-header-actions">
                      {showDownloads && (<>
                      <button
                        type="button"
                        className="prediction-export-button"
                        onClick={handleExportPredictionResultsPNG}
                        disabled={!predictionsLoaded || predictionResultRows.length === 0 || predictionExporting}
                      >
                        <Download size={15} aria-hidden="true" />
                        {predictionExporting ? "Preparing PNG…" : "Download results PNG"}
                      </button>
                      <button
                        type="button"
                        className="prediction-export-button"
                        onClick={() => handleExportPredictionSocialPNG("square")}
                        disabled={!predictionsLoaded || predictionResultRows.length === 0 || Boolean(predictionSocialExporting)}
                      >
                        <Download size={15} aria-hidden="true" />
                        {predictionSocialExporting === "square" ? "Preparing…" : "Square post"}
                      </button>
                      <button
                        type="button"
                        className="prediction-export-button"
                        onClick={() => handleExportPredictionSocialPNG("story")}
                        disabled={!predictionsLoaded || predictionResultRows.length === 0 || Boolean(predictionSocialExporting)}
                      >
                        <Download size={15} aria-hidden="true" />
                        {predictionSocialExporting === "story" ? "Preparing…" : "Story"}
                      </button>
                      </>)}
                      <span className="prediction-live-badge"><span /> LIVE</span>
                    </div>
                  </div>

                  {predictionsLoaded && predictionResultRows.length > 0 && (
                    <div className="prediction-accuracy-summary">
                      <strong>
                        {predictionResultStats.accuracy === null
                          ? "Crowd accuracy: —"
                          : `Crowd accuracy: ${predictionResultStats.accuracy}%`}
                      </strong>
                      <span>
                        {predictionResultStats.correct} correct of {predictionResultStats.scored} decisive results with a clear majority pick
                      </span>
                    </div>
                  )}
                  {predictionsLoaded && (
                    <div className="prediction-leaderboard" aria-live="polite">
                      <div className="prediction-leaderboard-heading">
                        <strong>{isTournamentEnded ? "🏆 Final top 3 predictors" : "🏆 Top 3 predictors"}</strong>
                        <span className={isTournamentEnded ? "final" : "live"}>
                          {isTournamentEnded ? "FINAL" : "LIVE"}
                        </span>
                      </div>
                      {predictionLeaderboard.length > 0 ? (
                        <div className="prediction-leader-list">
                          {predictionLeaderboard.map((leader, index) => {
                            // Same face rule as every other member list on the site, so a
                            // predictor with no picture gets the club placeholder rather than a
                            // broken image.
                            const avatarSrc = resolveMemberAvatar({ avatarUrl: leader.avatarUrl });
                            // A predictor the club can still point at gets a face and a link; a
                            // scorer whose account no longer resolves keeps the plain name and
                            // no link, because a dead link is worse than none.
                            const profilePath = leader.memberId
                              ? `/profile?id=${encodeURIComponent(leader.memberId)}`
                              : null;
                            const face = (
                              <img
                                src={avatarSrc}
                                alt=""
                                className="prediction-leader-avatar"
                                loading="lazy"
                                onError={(event) => {
                                  if (!event.currentTarget.src.endsWith("/Icons/unknown.png")) {
                                    event.currentTarget.src = "/Icons/unknown.png";
                                  }
                                }}
                              />
                            );
                            return (
                              <div className="prediction-leader" key={`${leader.name}-${leader.rank}-${index}`}>
                                <span className="prediction-leader-rank">#{leader.rank}</span>
                                {profilePath ? (
                                  <Link to={profilePath} className="prediction-leader-face" aria-label={`Open ${leader.name}'s profile`}>
                                    {face}
                                  </Link>
                                ) : face}
                                {profilePath ? (
                                  <Link to={profilePath} className="prediction-leader-name">
                                    <strong>{leader.name}</strong>
                                  </Link>
                                ) : (
                                  <strong>{leader.name}</strong>
                                )}
                                <span>
                                  {leader.correctPredictions} correct {leader.correctPredictions === 1 ? "pick" : "picks"}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p>No correct winner predictions yet. The leaderboard updates as match results are recorded.</p>
                      )}
                      {hasPredictionToken && predictionPersonalStats && (
                        <div className="prediction-personal-stats">
                          <div>
                            <strong>Your standing</strong>
                            <span>
                              {predictionPersonalStats.correctPredictions} correct · {predictionPersonalStats.rank
                                ? `#${predictionPersonalStats.rank} of ${predictionPersonalStats.participantCount}`
                                : "make a pick to join the leaderboard"}
                            </span>
                          </div>
                          <div className="prediction-streak" aria-live="polite">
                            <span aria-hidden="true">🔥</span>
                            <strong>{predictionPersonalStats.currentStreak}</strong>
                            <span>{predictionPersonalStats.currentStreak
                              ? predictionPersonalStats.currentStreak === 1 ? "correct pick in a row" : "correct picks in a row"
                              : "start a winning streak"}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {Array.isArray(adminPredictionVotes) && (
                    <details className="prediction-voter-audit">
                      <summary>Admin-only voter audit ({adminPredictionVotes.length})</summary>
                      {adminPredictionVotes.length > 0 ? (
                        <div className="prediction-voter-audit-list">
                          {adminPredictionVotes.map((vote) => (
                            <div className="prediction-voter-audit-row" key={`${vote.matchId}:${vote.voterEmail}`}>
                              <div>
                                <strong>{vote.voterName}</strong>
                                <small>{vote.voterEmail}</small>
                              </div>
                              <span>
                                Round {vote.round}: {vote.white} vs {vote.black}
                              </span>
                              <span>
                                Voted for <strong>{vote.winnerName}</strong>
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p>No predictions have been submitted yet.</p>
                      )}
                    </details>
                  )}
                  {predictionError && <p className="prediction-error" role="alert">{predictionError}</p>}
                  {!predictionsLoaded && !predictionError && (
                    <ListRowsSkeleton rows={2} showAvatar={false} />
                  )}
                  {predictionRoundGroups.length === 0 ? (
                    <p className="prediction-empty-state">Predictions will open when the next unresolved pairings are established.</p>
                  ) : (
                    predictionRoundGroups.map(([round, matches]) => (
                      <div className="prediction-round-group" key={round}>
                        {(() => {
                          const openMatches = matches.filter((match) => (tournamentPredictions[String(match._id)] || {}).isOpen !== false);
                          const completedPicks = openMatches.filter((match) => (tournamentPredictions[String(match._id)] || {}).myVote).length;
                          const completionPercent = openMatches.length ? Math.round((completedPicks / openMatches.length) * 100) : 100;
                          return (
                            <div className="prediction-round-heading">
                              <h3>Round {round}</h3>
                              <div className="prediction-round-progress">
                                <span>{hasPredictionToken
                                  ? openMatches.length ? `${completedPicks} of ${openMatches.length} picks in` : "Predictions closed"
                                  : `${openMatches.length} open ${openMatches.length === 1 ? "match" : "matches"}`}</span>
                                <span className="prediction-round-progress-track" aria-hidden="true">
                                  <span style={{ width: `${hasPredictionToken ? completionPercent : 0}%` }} />
                                </span>
                                {hasPredictionToken && (openMatches.length > completedPicks ? (
                                  <button
                                    type="button"
                                    className="prediction-next-button"
                                    onClick={() => jumpToNextPrediction(matches)}
                                  >
                                    Predict next
                                  </button>
                                ) : openMatches.length > 0 ? (
                                  <span className="prediction-round-complete">All picks in ✓</span>
                                ) : null)}
                              </div>
                            </div>
                          );
                        })()}
                        <div className="prediction-table-wrapper">
                          <table className="prediction-table">
                            <thead>
                              <tr>
                                <th scope="col">Match</th>
                                <th scope="col">Choose a winner</th>
                                <th scope="col">Crowd favorite</th>
                                <th scope="col">Official result</th>
                                <th scope="col">Votes</th>
                              </tr>
                            </thead>
                            <tbody>
                          {matches.map((match, index) => {
                            const summary = tournamentPredictions[String(match._id)] || {};
                            const whitePercent = Number(summary.whitePercent) || 0;
                            const blackPercent = Number(summary.blackPercent) || 0;
                            const comparison = getCrowdPredictionComparison(match, summary);
                            const myVote = String(summary.myVote || "").trim().toLowerCase();
                            const isSaving = predictionSavingMatchId === String(match._id);
                            const whiteVoteSelected = myVote === String(match.white).trim().toLowerCase();
                            const blackVoteSelected = myVote === String(match.black).trim().toLowerCase();
                            return (
                              <React.Fragment key={match._id}>
                                <tr id={`prediction-match-${match._id}`}>
                                  <th scope="row">{match.matchCode || `Match ${index + 1}`}</th>
                                  <td data-label="Choose a winner" className="prediction-match-choices">
                                    <div className="prediction-choice-pair">
                                      <button
                                        type="button"
                                        className={`prediction-choice white-choice${whiteVoteSelected ? " selected" : ""}`}
                                        aria-pressed={whiteVoteSelected}
                                        aria-label={whiteVoteSelected ? `Remove your prediction for ${match.white}` : `Predict ${match.white} to win`}
                                        title={whiteVoteSelected ? "Click again to remove your prediction" : undefined}
                                        disabled={!hasPredictionToken || isSaving || !predictionsLoaded || summary.isOpen === false}
                                        onClick={() => handleCastMatchPrediction(String(match._id), match.white)}
                                      >
                                        <span className="prediction-choice-name">
                                          <img loading="lazy" decoding="async"
                                            src={getPlayerAvatarUrl(match.white, tournament?.playerAvatars)}
                                            alt=""
                                            aria-hidden="true"
                                            onError={(event) => {
                                              event.currentTarget.onerror = null;
                                              event.currentTarget.src = "/Icons/unknown.png";
                                            }}
                                          />
                                          <span>⚪ {match.white}</span>
                                        </span>
                                        <strong>{whitePercent}%</strong>
                                      </button>
                                      <button
                                        type="button"
                                        className={`prediction-choice black-choice${blackVoteSelected ? " selected" : ""}`}
                                        aria-pressed={blackVoteSelected}
                                        aria-label={blackVoteSelected ? `Remove your prediction for ${match.black}` : `Predict ${match.black} to win`}
                                        title={blackVoteSelected ? "Click again to remove your prediction" : undefined}
                                        disabled={!hasPredictionToken || isSaving || !predictionsLoaded || summary.isOpen === false}
                                        onClick={() => handleCastMatchPrediction(String(match._id), match.black)}
                                      >
                                        <span className="prediction-choice-name">
                                          <img loading="lazy" decoding="async"
                                            src={getPlayerAvatarUrl(match.black, tournament?.playerAvatars)}
                                            alt=""
                                            aria-hidden="true"
                                            onError={(event) => {
                                              event.currentTarget.onerror = null;
                                              event.currentTarget.src = "/Icons/unknown.png";
                                            }}
                                          />
                                          <span>⚫ {match.black}</span>
                                        </span>
                                        <strong>{blackPercent}%</strong>
                                      </button>
                                    </div>
                                  </td>
                                  <td data-label="Crowd favorite" className="prediction-result-cell">
                                    {comparison.crowdPick}
                                  </td>
                                  <td data-label="Official result" className="prediction-result-cell">
                                    <span>{comparison.actualResult}</span>
                                    <span className={`prediction-result-status ${comparison.comparisonType}`}>
                                      {comparison.comparisonLabel}
                                    </span>
                                  </td>
                                  <td data-label="Total votes" className="prediction-table-total">
                                    {summary.isOpen === false && (
                                      <span className="prediction-closed-label">Voting closed</span>
                                    )}
                                    {summary.totalVotes || 0} {(summary.totalVotes || 0) === 1 ? "vote" : "votes"}
                                    {isSaving ? " · Saving…" : ""}
                                  </td>
                                </tr>
                                <tr className="prediction-progress-row">
                                  <td colSpan="5">
                                    <div
                                      className="prediction-percent-track"
                                      role="img"
                                      aria-label={`Votes: ${whitePercent}% for ${match.white}, ${blackPercent}% for ${match.black}`}
                                    >
                                      <span style={{ width: `${whitePercent}%` }} />
                                      <span className="black-vote-share" style={{ width: `${blackPercent}%` }} />
                                    </div>
                                  </td>
                                </tr>
                              </React.Fragment>
                            );
                          })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))
                  )}
                  {!hasPredictionToken && predictionRoundGroups.length > 0 && (
                    <div className="prediction-signin-note">
                      <span>Sign in to make your picks, build a streak, and track your place. Live crowd percentages stay visible either way.</span>
                      <button type="button" onClick={() => { window.location.href = "/?login=true"; }}>
                        Sign in to predict
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* SWISS FORMAT SPECIFIC DISPLAY */}
              {isSwissFormat ? (
                <>
                  {/* Official FIDE Swiss System Match Format & Rules Card */}
                  <div id="tournament-rules" style={{ display: activeTournamentTab === "tournament-rules" ? undefined : "none" }} className="format-rules-guide-card tournament-section-anchor rules-open">
                    <div className="format-rules-header">
                      <div className="format-rules-title-group">
                        <span className="format-rules-icon">🏛️</span>
                        <div>
                          <h3 className="format-rules-main-title">
                            Official FIDE Swiss System Match Format &amp; Rules
                          </h3>
                          <span className="format-rules-subtitle">
                            {isTeamEventTournament
                              ? `Team Swiss • Teams of ${teamBoardsPerTeam} boards • FIDE C.04.6 colour allocation`
                              : "Non-Elimination Championship • Dynamic Score-Group Dutch Pairings • FIDE Color Balance & Tiebreaks"}
                          </span>
                        </div>
                      </div>

                      <div className="format-rules-badge">
                        <span>♟️</span>
                        <span>{tournament.rounds || 5} Scheduled Rounds</span>
                      </div>
                    </div>

                    {/* ── TEAM REGULATIONS ── Team Swiss only: the short version a member needs.
                        The full text is the club's Team Tournament Regulations document, linked
                        quietly at the bottom for anyone who wants it. */}
                    {isTeamEventTournament && (
                      <div style={{ border: "1px solid rgba(243,193,68,0.18)", borderRadius: "12px", padding: "16px 18px", marginBottom: "20px", background: "rgba(20,18,13,0.55)" }}>
                        <h3 style={{ margin: "0 0 10px", fontSize: "1rem", color: "#fff" }}>How a team tournament works</h3>
                        <ul style={{ margin: 0, paddingLeft: "18px", color: "#d8cfbe", fontSize: "0.88rem", lineHeight: 1.65 }}>
                          <li>Teams of {teamBoardsPerTeam} play team against team on {teamBoardsPerTeam} boards, every round.</li>
                          <li>{Number(tournament?.rounds) > 0 ? `${tournament.rounds} rounds` : "Three rounds for eight teams, four for nine or more"}. Nobody is eliminated.</li>
                          <li>A board win is 1 game point, a draw 0.5. The team with more game points wins the match: 2 match points for a win, 1 for a draw, 0 for a loss.</li>
                          <li>Colours alternate: the team with White on board 1 has White on boards 1 and 3 and Black on board 2. Every player's colour is shown on the pairing.</li>
                          <li>With an odd number of teams one team sits out: it scores 1 match point and 1.5 game points, as if it drew.</li>
                          <li>Substitutes: {tournament?.teamSettings?.substitutesAllowed ? `allowed, up to ${Number(tournament?.teamSettings?.maxSubstitutes) || 2} per team` : "none for this tournament"}.</li>
                        </ul>
                        <p style={{ margin: "12px 0 0", fontSize: "0.76rem", color: "#8e8677" }}>
                          Full regulations: <a href="/ZC-Chess-Club-Team-Tournament-Regulations.pdf" target="_blank" rel="noreferrer" style={{ color: "#a89f91", textDecoration: "underline" }}>ZC Chess Club Team Tournament Regulations (PDF)</a>
                        </p>
                      </div>
                    )}

                    {!isTeamEventTournament && (
                    <div className="format-rules-grid">
                      {/* 1. Non-Elimination System */}
                      <div className="rules-pillar-box">
                        <div className="rules-pillar-title">
                          <span>1.</span>
                          <span>♾️ Non-Elimination System</span>
                        </div>
                        <ul className="rules-pillar-list">
                          <li><strong>Full Participation:</strong> No player is ever knocked out. All registered participants play all {tournament.rounds || 5} rounds from start to finish.</li>
                          <li><strong>Every Game Counts:</strong> Win, draw, or loss, every result contributes directly to your final tournament standings and club rating.</li>
                        </ul>
                      </div>

                      {/* 2. Score-Group Dutch Pairings */}
                      <div className="rules-pillar-box">
                        <div className="rules-pillar-title">
                          <span>2.</span>
                          <span>🎯 Score-Group Dutch Pairings</span>
                        </div>
                        <ul className="rules-pillar-list">
                          <li><strong>Equal Score Groups:</strong> In every round, players are paired strictly against opponents with the exact same (or closest) accumulated points.</li>
                          <li><strong>No Rematches:</strong> Two players can <strong>never play each other twice</strong> in the same tournament.</li>
                        </ul>
                      </div>

                      {/* 3. Color Balance & Alternation */}
                      <div className="rules-pillar-box">
                        <div className="rules-pillar-title">
                          <span>3.</span>
                          <span>⚖️ Color Balance &amp; Alternation</span>
                        </div>
                        <ul className="rules-pillar-list">
                          <li><strong>FIDE Color Alternation:</strong> Pieces (White ⚪ / Black ⚫) alternate round-by-round to ensure equal color distribution across the tournament.</li>
                          <li><strong>Streak Prevention:</strong> The pairing algorithm guarantees no player receives the same color 3 times consecutively.</li>
                        </ul>
                      </div>

                      {/* 4. Scoring & FIDE Tiebreaks */}
                      <div className="rules-pillar-box highlight">
                        <div className="rules-pillar-title">
                          <span>4.</span>
                          <span>📊 FIDE Scoring &amp; Tiebreaks</span>
                        </div>
                        <ul className="rules-pillar-list">
                          <li><strong>Points:</strong> Win = <strong>1.0 pt</strong>, Draw = <strong>0.5 pt</strong>, Loss = <strong>0.0 pt</strong>, Bye = <strong>1.0 pt</strong>.</li>
                          <li><strong>Tiebreaker Hierarchy:</strong> {(tournament?.tieBreakOrder || ["DE", "BH-C1", "SB"]).map((code, index) => `${index + 1}. ${TIEBREAK_LABELS[code] || code}`).join(" • ")}.</li>
                          {tournament?.standings?.ratingSource?.fallback ? (
                            tournament.standings.ratingSource.chosen === false ? (
                              <li>
                                <strong>Ratings used:</strong> no organiser chose a rating source for this event, so the rating tie-breaks run on the club default: {tournament.standings.ratingSource.label}, with any player who has no such rating counted as <strong>{tournament.standings.ratingSource.fallback}</strong>. {String(tournament.standings.ratingSource.source || "").toLowerCase() === "fide" ? "These are FIDE ratings." : "These are the club's own basis for the tie-break, not FIDE ratings (C.07 article 4.1 allows a competition to state its own)."} The same figures are used for the pairing estimate.
                              </li>
                            ) : (
                              <li>
                                <strong>Ratings used:</strong> {tournament.standings.ratingSource.label}, with any player who has no such rating counted as <strong>{tournament.standings.ratingSource.fallback}</strong> (published before Round 1). {String(tournament.standings.ratingSource.source || "").toLowerCase() === "fide" ? "These are FIDE ratings, so ARO and TPR are FIDE's own." : "These are the club's own basis for the tie-break, not FIDE ratings (C.07 article 4.1 allows a competition to state its own)."} The same figures are used for the pairing estimate.
                              </li>
                            )
                          ) : (
                            <li><strong>Ratings used:</strong> the rating-based tie-breaks (ARO, TPR, PTP, APRO, APPO, Rating) are not used in this event, because FIDE C.07 Article 10 requires a published rule for where the ratings come from and what happens to a player who has none.</li>
                          )}
                        </ul>
                      </div>
                    </div>
                    )}
                  </div>

                  {/* ── REGISTERED PLAYERS TAB ── Clean roster, no game stats */}
                  <div style={{ display: activeTournamentTab === "tournament-participants" ? undefined : "none" }}>
                    <div id="tournament-participants" className="tournament-section-anchor" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "10px" }}>
                      <div>
                        <h2 className="section-title" style={{ margin: 0 }}>👥 Registered Players</h2>
                        <p style={{ margin: "2px 0 0", color: "#a89f91", fontSize: "0.8rem" }}>
                          {isTournamentUpcoming
                            ? `${tournament?.playersList?.length || 0} players registered — rankings appear when the tournament starts.`
                            : `${tournament?.playersList?.length || 0} participants — click a name to view their profile card.`}
                        </p>
                      </div>
                      {isStaff && tournament?.status !== "Completed" && (!tournament?.rounds || sortedRounds.length < tournament?.rounds) && (
                        <button className="add-btn" onClick={() => setPlayerModalOpen(true)}>+ Add Participant</button>
                      )}
                    </div>

                    {/* Desktop roster table */}
                    <div className="application-table-wrapper tournaments-desktop-table" style={{ marginBottom: "40px" }}>
                      <table className="application-table registered-players-table">
                        <thead>
                          <tr>
                            <th style={{ width: "48px" }}>#</th>
                            <th>Player Name</th>
                            {isOnlineKnockoutTournament && <th>Chess.com</th>}
                            <th>Rating</th>
                            <th>Major</th>
                            {isStaff && <th>Actions</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {(tournament?.playersList || []).map((p, idx) => {
                            const isMe = Boolean(
                              (p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase())
                            );
                            const profile = tournament?.playerProfiles?.[p.name] || {};
                            const displayRating = profile?.effectiveRating || profile?.chessComRating || profile?.fideRating || profile?.lichessRating || p.rating || null;
                            return (
                              <tr key={idx} style={{ background: isMe ? "rgba(243,193,68,0.06)" : "transparent" }}>
                                <td style={{ color: "#8e8677", fontWeight: "700", fontSize: "0.9rem" }}>{idx + 1}</td>
                                <td style={{ fontWeight: "600", color: "#fff" }}>
                                  <div
                                    className="tournament-player-cell"
                                    onClick={() => openPlayerPreview(p.name, p)}
                                    title={`Click to view ${p.name}'s profile`}
                                    style={{ cursor: "pointer" }}
                                  >
                                    <div className="player-avatar-ring">
                                      <img loading="lazy" decoding="async"
                                        src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)}
                                        alt={p.name}
                                        className="player-avatar-mini"
                                        onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                      />
                                    </div>
                                    <span className="player-name-text">{p.name}</span>
                                    {Number(p.eligibleFromRound) > 1 && <small className="player-round-eligibility">Joins from Round {p.eligibleFromRound}</small>}
                                    {isMe && (
                                      <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg, #f7ce68, #f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>
                                    )}
                                  </div>
                                </td>
                                {isOnlineKnockoutTournament && (
                                  <td style={{ color: "#7dd3fc", fontWeight: "600" }}>
                                    {chessHandleByName.get(String(p.name || "").trim().toLowerCase()) || "—"}
                                  </td>
                                )}
                                <td>{(!displayRating || displayRating === 0 || displayRating === 1500) ? <span style={{ color: "#8e8677", fontStyle: "italic" }}>Unrated</span> : displayRating}</td>
                                <td style={{ color: "#bab19c" }}>{p.major || profile?.major || "—"}</td>
                                {isStaff && (
                                  <td>
                                    <button
                                      onClick={() => handleRemovePlayer(p.name)}
                                      style={{ background: "rgba(217,83,79,0.15)", color: "#d9534f", border: "1px solid #d9534f", padding: "3px 8px", borderRadius: "4px", fontSize: "0.75rem", fontWeight: "bold", cursor: "pointer" }}
                                    >
                                      Remove
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile roster cards */}
                    <div className="tournaments-mobile-cards" style={{ marginBottom: "40px" }}>
                      {(tournament?.playersList || []).map((p, idx) => {
                        const isMe = Boolean(p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase());
                        const profile = tournament?.playerProfiles?.[p.name] || {};
                        const displayRating = profile?.effectiveRating || profile?.chessComRating || profile?.fideRating || profile?.lichessRating || p.rating || null;
                        return (
                          <div key={idx} className="mobile-tournament-card" style={{ borderColor: isMe ? "rgba(243,193,68,0.5)" : "rgba(57,52,40,0.6)" }}>
                            <div className="mobile-card-header">
                              <span style={{ color: "#8e8677", fontWeight: "700", fontSize: "0.85rem" }}>#{idx + 1}</span>
                            </div>
                            <div
                              className="mobile-player-cell"
                              onClick={() => openPlayerPreview(p.name, p)}
                              title={`Click to view ${p.name}'s profile`}
                            >
                              <img loading="lazy" decoding="async"
                                src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)}
                                alt={p.name}
                                className="player-avatar-mini"
                                onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                              />
                              <h3 className="mobile-card-title" style={{ margin: 0 }}>{p.name}</h3>
                              {Number(p.eligibleFromRound) > 1 && <small className="player-round-eligibility">Joins from Round {p.eligibleFromRound}</small>}
                              {isMe && <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>}
                            </div>
                            <div className="mobile-card-details">
                              <div className="detail-item">
                                <span className="detail-label">Rating</span>
                                <span className="detail-val">{(!displayRating || displayRating === 0 || displayRating === 1500) ? "Unrated" : displayRating}</span>
                              </div>
                              <div className="detail-item">
                                <span className="detail-label">Major</span>
                                <span className="detail-val">{p.major || profile?.major || "—"}</span>
                              </div>
                            </div>
                            {isStaff && (
                              <button
                                onClick={() => handleRemovePlayer(p.name)}
                                className="mobile-full-btn"
                                style={{ marginTop: "10px", background: "rgba(217,83,79,0.15)", color: "#d9534f", border: "1px solid #d9534f", borderRadius: "8px", fontWeight: "bold" }}
                              >
                                Remove Participant
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* ── TEAMS TAB ── Team Swiss only: one card per team, in the same shell as the rest */}
                  {isTeamEventTournament && (
                  <div style={{ display: activeTournamentTab === "tournament-teams" ? undefined : "none" }}>
                    <div id="tournament-teams" className="tournament-section-anchor" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "10px" }}>
                      <div>
                        <h2 className="section-title" style={{ margin: 0 }}>🛡️ Teams</h2>
                        <p style={{ margin: "2px 0 0", color: "#a89f91", fontSize: "0.8rem" }}>
                          {(tournament?.teams || []).length} teams, {teamBoardsPerTeam} players each — {Number(tournament?.rounds) > 0 ? `${tournament.rounds} rounds` : "rounds set once the teams are in"}.
                          {myTeamName ? ` You are on ${myTeamName}.` : ""}
                        </p>
                      </div>
                      {Number(tournament?.rounds) > 0 && (
                        <span style={{ border: "1px solid rgba(243,193,68,0.4)", color: "#f3c144", borderRadius: "999px", padding: "4px 12px", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                          {tournament.rounds} rounds
                        </span>
                      )}
                    </div>

                    {teamNotice && (
                      <p style={{ margin: "0 0 12px", padding: "8px 12px", borderRadius: "8px", fontSize: "0.8rem", background: "rgba(243,193,68,0.10)", border: "1px solid rgba(243,193,68,0.35)", color: "#e8e2d6" }}>{teamNotice}</p>
                    )}

                    {loggedInUserEmail && !myTeamName && isTournamentUpcoming && (
                      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "14px" }}>
                        {teamFormOpen ? (
                          <>
                            <input
                              value={teamName}
                              onChange={(event) => setTeamName(event.target.value)}
                              placeholder="Team name"
                              maxLength={40}
                              style={{ background: "#15120c", color: "#efe9dd", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "8px", padding: "8px 10px", fontSize: "0.85rem", minWidth: "220px" }}
                            />
                            <button type="button" className="add-btn" disabled={Boolean(teamBusy)} onClick={handleCreateTeam}>Create team</button>
                            <button type="button" onClick={() => { setTeamFormOpen(false); setTeamName(""); }} style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.16)", color: "#a89f91", borderRadius: "8px", padding: "8px 12px", fontSize: "0.82rem", cursor: "pointer" }}>Cancel</button>
                          </>
                        ) : (
                          <button type="button" className="add-btn" onClick={() => setTeamFormOpen(true)}>+ Create a team</button>
                        )}
                      </div>
                    )}

                    {(tournament?.teams || []).length === 0 ? (
                      <div style={{ textAlign: "center", padding: "40px 20px", color: "#6b6358", border: "1px solid rgba(243,193,68,0.16)", borderRadius: "12px", marginBottom: "40px" }}>
                        <span style={{ fontSize: "2rem" }}>🛡️</span>
                        <p style={{ fontWeight: 700, color: "#8e8677", margin: "10px 0 4px" }}>No teams yet</p>
                        <p style={{ fontSize: "0.82rem", margin: 0 }}>Teams appear here as members create or join them.</p>
                      </div>
                    ) : (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: "14px", marginBottom: "40px" }}>
                        {(tournament?.teams || []).map((team) => {
                          const isMine = Boolean(myTeamName && String(team.name || "").trim().toLowerCase() === myTeamName.trim().toLowerCase());
                          const filled = boardsFilled(team, teamBoardsPerTeam);
                          const playing = (team.members || []).filter((member) => Number(member.board) > 0).sort((a, b) => Number(a.board) - Number(b.board));
                          const subs = (team.members || []).filter((member) => !(Number(member.board) > 0));
                          return (
                            <div key={team.name} style={{ border: isMine ? "1px solid rgba(243,193,68,0.65)" : "1px solid rgba(57,52,40,0.9)", background: isMine ? "rgba(243,193,68,0.06)" : "rgba(20,18,13,0.6)", borderRadius: "12px", padding: "14px", display: "flex", flexDirection: "column", gap: "10px" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                                <div style={{ width: "40px", height: "40px", borderRadius: "10px", background: "linear-gradient(140deg,#f3c144,#b98b1f)", color: "#141008", fontWeight: 800, fontSize: "0.8rem", display: "flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>
                                  {String(team.name || "?").split(" ").map((word) => word[0]).join("").slice(0, 2).toUpperCase()}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                    <span style={{ fontWeight: 800, color: "#fff", fontSize: "0.95rem" }}>{team.name}</span>
                                    {isMine && (
                                      <span style={{ fontSize: "0.62rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", fontWeight: 900, letterSpacing: "0.04em" }}>YOUR TEAM</span>
                                    )}
                                  </div>
                                  <div style={{ fontSize: "0.72rem", color: "#a89f91" }}>Captain {team.captainName || "—"}</div>
                                </div>
                              </div>
                              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                                {playing.map((member) => (
                                  <div key={`${member.name}-${member.board}`} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.8rem" }}>
                                    <img loading="lazy" decoding="async" src={getPlayerAvatarUrl(member.name, tournament?.playerAvatars)} alt={member.name} className="player-avatar-mini" onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }} />
                                    <span style={{ color: "#e8e2d6", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{member.name}</span>
                                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "0.68rem", color: "#8e8677" }}>B{member.board}</span>
                                  </div>
                                ))}
                                {subs.map((member) => (
                                  <div key={`sub-${member.name}`} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.8rem", opacity: 0.75 }}>
                                    <img loading="lazy" decoding="async" src={getPlayerAvatarUrl(member.name, tournament?.playerAvatars)} alt={member.name} className="player-avatar-mini" onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }} />
                                    <span style={{ color: "#e8e2d6", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{member.name}</span>
                                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "0.68rem", color: "#8e8677" }}>SUB</span>
                                  </div>
                                ))}
                              </div>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: "1px solid rgba(57,52,40,0.9)", paddingTop: "8px", fontSize: "0.72rem", color: "#a89f91" }}>
                                <span>{filled} of {teamBoardsPerTeam} boards</span>
                                {filled >= teamBoardsPerTeam && (
                                  <span style={{ border: "1px solid rgba(243,193,68,0.45)", color: "#f3c144", borderRadius: "999px", padding: "1px 8px", fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.08em" }}>FULL</span>
                                )}
                              </div>
                              {loggedInUserEmail && !isAdminOrTournamentOC && !myTeamName && !isMine && isTournamentUpcoming && (
                                <button
                                  type="button"
                                  disabled={Boolean(teamBusy)}
                                  onClick={() => handleAskToJoinTeam(team.name)}
                                  style={{ background: "transparent", border: "1px solid rgba(243,193,68,0.5)", color: "#f3c144", borderRadius: "8px", padding: "5px 10px", fontSize: "0.74rem", fontWeight: 800, cursor: "pointer" }}
                                >
                                  Ask to join
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* The captain, or the club admin, decides who joins */}
                    {(() => {
                      const captainTeams = (tournament?.teams || []).filter((team) => (
                        (isAdminOrTournamentOC || String(team.captainEmail || "").trim().toLowerCase() === loggedInUserEmail)
                        && (team.requests || []).length > 0
                      ));
                      if (!loggedInUserEmail || captainTeams.length === 0) return null;
                      const iAmCaptain = captainTeams.some((team) => (
                        String(team.captainEmail || "").trim().toLowerCase() === loggedInUserEmail
                      ));
                      return (
                        <div style={{ border: "1px solid rgba(243,193,68,0.35)", borderRadius: "12px", padding: "14px", marginBottom: "40px", background: "rgba(20,18,13,0.7)" }}>
                          <h3 style={{ margin: "0 0 10px", fontSize: "0.95rem" }}>
                            {iAmCaptain ? "Requests to join your team" : "Requests to join a team"}
                            <span style={{ marginLeft: "8px", fontSize: "0.72rem", fontWeight: 800, color: "#f3c144" }}>
                              {captainTeams.reduce((total, team) => total + (team.requests || []).length, 0)} waiting
                            </span>
                          </h3>
                          {captainTeams.map((team) => (
                            <div key={team.name} style={{ marginBottom: "10px" }}>
                              <div style={{ fontSize: "0.78rem", color: "#a89f91", marginBottom: "6px" }}>{team.name}</div>
                              {(team.requests || []).map((request) => (
                                <div key={request.email} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", padding: "7px 0", borderTop: "1px solid rgba(255,255,255,0.06)", flexWrap: "wrap" }}>
                                  <span style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.84rem" }}>
                                    <img loading="lazy" decoding="async" src={getPlayerAvatarUrl(request.name, tournament?.playerAvatars)} alt="" className="player-avatar-mini" onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }} />
                                    {request.name || request.email}
                                    {request.rating ? <span style={{ color: "#8e8677", fontSize: "0.72rem" }}>{request.rating}</span> : null}
                                  </span>
                                  <span style={{ display: "flex", gap: "6px" }}>
                                    <button type="button" className="add-btn" disabled={Boolean(teamBusy)} onClick={() => handleTeamRequestDecision(team.name, request.email, "approve")}>Approve</button>
                                    <button type="button" disabled={Boolean(teamBusy)} onClick={() => handleTeamRequestDecision(team.name, request.email, "reject")} style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.16)", color: "#a89f91", borderRadius: "8px", padding: "6px 12px", fontSize: "0.78rem", cursor: "pointer" }}>Reject</button>
                                  </span>
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                  )}

                  {/* ── STANDINGS TAB ── Always visible; empty state shown before tournament starts */}
                  <div style={{ display: activeTournamentTab === "tournament-standings" ? undefined : "none" }}>

                    <div id="tournament-standings" className="tournament-section-anchor" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "10px" }}>
                      <div>
                        <h2 className="section-title" style={{ margin: 0 }}>{isTeamEventTournament ? "🏆 Team Standings & Honors" : "🏆 Swiss System Standings & Honors"}</h2>
                        <p style={{ margin: "2px 0 0", color: "#a89f91", fontSize: "0.8rem" }}>
                          {isTournamentUpcoming
                            ? "Standings will populate here once the first round begins."
                            : isStaff
                            ? "Staff View: All certificates unlocked. Mass-dispatch or email individual certificates."
                            : `Ranked by points, then the published tie-break order: ${(tournament?.tieBreakOrder || ["DE", "BH-C1", "SB"]).map((criterion) => SWISS_TIEBREAK_LABELS[criterion] || criterion).join(" → ")}. Click a name to view the player's profile.`}
                        </p>
                      </div>
                      {isStaff && certificatesAvailable && (
                        <button
                          type="button"
                          disabled={certActionLoading}
                          onClick={() => {
                            const sMap = {};
                            swissStandings.forEach((p, i) => { sMap[p.name] = { rank: i, points: p.points }; });
                            handleMassEmailCertificates(swissStandings, sMap);
                          }}
                          style={{
                            background: "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)",
                            color: "#12100d", fontWeight: "900", border: "none",
                            padding: "8px 18px", borderRadius: "8px", fontSize: "0.82rem",
                            cursor: certActionLoading ? "wait" : "pointer",
                            boxShadow: "0 4px 14px rgba(243,193,68,0.35)",
                            display: "inline-flex", alignItems: "center", gap: "6px"
                          }}
                          title="Dispatch official certificates with PDF to ALL participants"
                        >
                          <span>✉️</span>
                          <span>Email Certificates to All (PDF Attached)</span>
                        </button>
                      )}
                    </div>

                    {certStatusMsg && (
                      <div style={{
                        padding: "10px 16px", marginBottom: "14px", borderRadius: "8px",
                        background: certStatusMsg.startsWith("❌") ? "rgba(231,76,60,0.15)" : "rgba(72,187,120,0.15)",
                        border: certStatusMsg.startsWith("❌") ? "1px solid #e74c3c" : "1px solid #48bb78",
                        color: certStatusMsg.startsWith("❌") ? "#ff7675" : "#68d391",
                        fontSize: "0.85rem", fontWeight: "700"
                      }}>
                        {certStatusMsg}
                      </div>
                    )}

                    {/* Desktop standings table */}
                    <div className="application-table-wrapper tournaments-desktop-table" style={{ marginBottom: "40px" }}>
                      {standingsRatingNote && !isTournamentUpcoming && (
                        <p style={{ margin: "0 4px 10px", color: "#8e8677", fontSize: "0.76rem", lineHeight: 1.5 }}>
                          {standingsRatingNote}
                        </p>
                      )}
                      <table className="application-table">
                        <thead>
                          <tr>
                            <th>Rank</th>
                            <th>{isTeamEventTournament ? "Team" : "Player Name"}</th>
                            {standingsTieBreakColumns.map((code) => (
                              <th key={`tb-head-${code}`} title={tieBreakRefusal(code) || `${TIEBREAK_LABELS[code] || code}: a FIDE tie-break`}>{TIEBREAK_SHORT[code] || code}</th>
                            ))}
                            <th>Points</th>
                            {Array.from({ length: standingsRoundCount }, (_, roundIndex) => (
                              <th key={`round-header-${roundIndex + 1}`} className="standing-round-column">R{roundIndex + 1}</th>
                            ))}
                            <th>Record (W-D-L)</th>
                            <th>Played</th>
                            <th>Byes</th>
                            <th>Rating</th>
                            {certificatesAvailable && <th style={{ textAlign: "center" }}>Honors Certificate</th>}
                            {isStaff && certificatesAvailable && <th style={{ textAlign: "center" }}>Email PDF</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {isTournamentUpcoming ? (
                            <tr>
                              <td colSpan={99} style={{ textAlign: "center", padding: "52px 20px", color: "#6b6358" }}>
                                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                                  <span style={{ fontSize: "2rem" }}>⏳</span>
                                  <span style={{ fontWeight: "700", fontSize: "0.95rem", color: "#8e8677" }}>Standings not yet available</span>
                                  <span style={{ fontSize: "0.8rem" }}>Rankings will appear here once Round 1 pairings are generated and results recorded.</span>
                                </div>
                              </td>
                            </tr>
                          ) : swissStandings.map((p, idx) => {
                            const isMe = Boolean(
                              (p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase()) ||
                              (p.email && loggedInUserEmail && p.email.trim().toLowerCase() === loggedInUserEmail)
                            );
                            const canViewCert = certificatesAvailable && (isStaff || isMe);
                            const rankStr = idx === 0 ? "Grand Champion • First Place" : idx === 1 ? "Runner-Up Finalist • Second Place" : idx === 2 ? "Third Place Podium Master" : `#${idx + 1} Rank Competitor`;
                            return (
                              <tr key={idx} style={{ background: (idx === 0 && (tournament?.status === "Completed" || ((tournament?.matches || []).length > 0 && (tournament?.matches || []).every(m => m.result && m.result !== "Pending") && sortedRounds.length >= (Number(tournament?.rounds) || 5)))) ? "rgba(243,193,68,0.08)" : "transparent" }}>
                                <td style={{ fontWeight: "bold", color: idx === 0 ? "#f3c144" : idx === 1 ? "#d0d0d0" : idx === 2 ? "#cd7f32" : "#e8e8e8" }}>
                                  {(() => {
                                    const isLastRoundDone = tournament?.status === "Completed" || ((tournament?.matches || []).length > 0 && (tournament?.matches || []).every(m => m.result && m.result !== "Pending") && sortedRounds.length >= (Number(tournament?.rounds) || 5));
                                    // The server's place, so players level on every published tie-break
                                    // share a place and the "=" says so (FIDE leaves it to the drawing of lots).
                                    const place = p.place != null ? p.place : idx + 1;
                                    const tieMark = p.tied ? "=" : "";
                                    if (place === 1) return isLastRoundDone ? "🥇 1st" : `#1${tieMark}`;
                                    if (place === 2) return isLastRoundDone ? "🥈 2nd" : `#2${tieMark}`;
                                    if (place === 3) return isLastRoundDone ? "🥉 3rd" : `#3${tieMark}`;
                                    return `#${place}${tieMark}`;
                                  })()}
                                </td>
                                <td style={{ fontWeight: "600", color: "#fff" }}>
                                  <div className="tournament-player-cell" onClick={() => openPlayerPreview(p.name, p)} title={`Click to view ${p.name}'s Profile Card`}>
                                    <div className="player-avatar-ring">
                                      <img loading="lazy" decoding="async" src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)} alt={p.name} className="player-avatar-mini" onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }} />
                                    </div>
                                    <span className="player-name-text">{p.name}</span>
                                    {isMe && <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>}
                                  </div>
                                </td>
                                {standingsTieBreakColumns.map((code) => {
                                  const refusal = tieBreakRefusal(code);
                                  return (
                                    <td key={`tb-${p.name}-${code}`} style={{ color: refusal ? "#8e8677" : "#e2d9cc", fontWeight: "700" }} title={refusal || TIEBREAK_LABELS[code] || code}>
                                      {refusal ? "N/A" : tieBreakCellValue(p, code)}
                                    </td>
                                  );
                                })}
                                <td style={{ color: "#f3c144", fontWeight: "800", fontSize: "1.05rem" }}>{p.points} pts</td>
                                {Array.from({ length: standingsRoundCount }, (_, roundIndex) => {
                                  const result = p.roundResults?.[roundIndex + 1] || { value: "—", label: "Not played", tone: "pending" };
                                  return (
                                    <td key={`round-${p.name}-${roundIndex + 1}`} className={`standing-round-result standing-round-${result.tone}`} title={result.label}>
                                      <strong>{result.value}</strong>
                                      <small>{result.label === "Pending" || result.label === "Not played" ? "" : result.label}</small>
                                    </td>
                                  );
                                })}
                                <td style={{ color: "#bab19c" }}>{p.wins}W - {p.draws}D - {p.losses}L</td>
                                <td>{p.played}</td>
                                <td>{p.byes > 0 ? <span style={{ color: "#f3c144", fontWeight: "bold" }}>{p.byes} BYE</span> : "—"}</td>
                                <td>{(!p.rating || p.rating === "Unrated" || p.rating === 0) ? <span style={{ color: "#8e8677", fontStyle: "italic" }}>Unrated</span> : p.rating}</td>
                                {certificatesAvailable && (
                                  <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                                    {canViewCert ? (
                                      <button type="button" onClick={() => generateWinnerCertificate({ playerName: p.name, rank: rankStr, tournamentTitle: tournament?.title || "ZC Chess Tournament", tournamentType: tournament?.type || "Swiss Championship", pointsOrScore: p.points != null ? `${p.points} pts` : "", format: "pdf" })}
                                        style={{ background: isMe ? "linear-gradient(135deg,#f7ce68 0%,#f3c144 60%,#c99522 100%)" : "linear-gradient(135deg,rgba(243,193,68,0.2) 0%,rgba(212,163,42,0.1) 100%)", border: isMe ? "none" : "1px solid rgba(243,193,68,0.45)", color: isMe ? "#12100d" : "#f3c144", padding: "5px 12px", borderRadius: "6px", fontSize: "0.78rem", fontWeight: "800", cursor: "pointer", boxShadow: isMe ? "0 2px 8px rgba(243,193,68,0.4)" : "none", display: "inline-flex", alignItems: "center", gap: "5px" }}
                                        title={isMe ? "Download your official diploma certificate (PDF)" : `Download certificate for ${p.name}`}
                                      >
                                        <span>📜</span><span>{isMe ? "My Certificate" : "Certificate (PDF)"}</span>
                                      </button>
                                    ) : (
                                      <span style={{ color: "#7a7267", fontSize: "0.75rem", fontStyle: "italic" }}>🔒 Private</span>
                                    )}
                                  </td>
                                )}
                                {isStaff && certificatesAvailable && (
                                  <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                                    <button type="button" disabled={certActionLoading} onClick={() => handleEmailPlayerCertificate(p.name, p.email || "", rankStr, p.points != null ? `${p.points} pts` : "")}
                                      style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.2)", color: "#e2d9cc", padding: "5px 9px", borderRadius: "6px", fontSize: "0.75rem", fontWeight: "700", cursor: certActionLoading ? "wait" : "pointer" }}
                                      title={`Email official PDF certificate to ${p.email || p.name}`}
                                    >
                                      ✉️ Email PDF
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile standings cards — empty state when upcoming */}
                    {isTournamentUpcoming ? (
                      <div className="tournaments-mobile-cards" style={{ textAlign: "center", padding: "40px 20px", color: "#6b6358", alignItems: "center", gap: "10px", marginBottom: "40px" }}>
                        <span style={{ fontSize: "2rem" }}>⏳</span>
                        <span style={{ fontWeight: "700", fontSize: "0.95rem", color: "#8e8677" }}>Standings not yet available</span>
                        <span style={{ fontSize: "0.8rem" }}>Rankings will appear here once Round 1 pairings are generated.</span>
                      </div>
                    ) : (
                      <div className="tournaments-mobile-cards" style={{ marginBottom: "40px" }}>
                      {swissStandings.map((p, idx) => {
                        const isMe = Boolean(
                          (p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase()) ||
                          (p.email && loggedInUserEmail && p.email.trim().toLowerCase() === loggedInUserEmail)
                        );
                        const canViewCert = certificatesAvailable && (isStaff || isMe);
                        const rankStr = idx === 0 ? "Grand Champion • First Place" : idx === 1 ? "Runner-Up Finalist • Second Place" : idx === 2 ? "Third Place Podium Master" : `#${idx + 1} Rank Competitor`;
                        return (
                          <div key={idx} className="mobile-tournament-card" style={{ borderColor: (idx === 0 && (tournament?.status === "Completed" || ((tournament?.matches || []).length > 0 && (tournament?.matches || []).every(m => m.result && m.result !== "Pending") && sortedRounds.length >= (Number(tournament?.rounds) || 5)))) ? "rgba(243,193,68,0.5)" : "rgba(57,52,40,0.6)" }}>
                            <div className="mobile-card-header">
                              <span style={{ fontWeight: "bold", fontSize: "0.95rem", color: (idx === 0 && (tournament?.status === "Completed" || ((tournament?.matches || []).length > 0 && (tournament?.matches || []).every(m => m.result && m.result !== "Pending") && sortedRounds.length >= (Number(tournament?.rounds) || 5)))) ? "#f3c144" : "#e8e8e8" }}>
                                {(() => { const isLastRoundDone = tournament?.status === "Completed" || ((tournament?.matches || []).length > 0 && (tournament?.matches || []).every(m => m.result && m.result !== "Pending") && sortedRounds.length >= (Number(tournament?.rounds) || 5)); if (idx === 0) return isLastRoundDone ? "🥇 1st Rank" : "#1 Rank"; if (idx === 1) return isLastRoundDone ? "🥈 2nd Rank" : "#2 Rank"; if (idx === 2) return isLastRoundDone ? "🥉 3rd Rank" : "#3 Rank"; return `#${idx + 1} Rank`; })()}
                              </span>
                              <span style={{ color: "#f3c144", fontWeight: "800", fontSize: "1.1rem" }}>{p.points} pts</span>
                            </div>
                            <div className="mobile-player-cell" onClick={() => openPlayerPreview(p.name, p)} title={`Click to view ${p.name}'s Profile Card`}>
                              <img loading="lazy" decoding="async" src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)} alt={p.name} className="player-avatar-mini" onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }} />
                              <h3 className="mobile-card-title" style={{ margin: 0 }}>{p.name}</h3>
                              {isMe && <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>}
                            </div>
                            <div className="mobile-card-details">
                              <div className="detail-item"><span className="detail-label">Record</span><span className="detail-val">{p.wins}W - {p.draws}D - {p.losses}L</span></div>
                              <div className="detail-item"><span className="detail-label">Played</span><span className="detail-val">{p.played}</span></div>
                              <div className="detail-item" title="Buchholz Cut-1"><span className="detail-label">BH-1</span><span className="detail-val">{p.buchholzCut1 != null ? p.buchholzCut1 : "—"}</span></div>
                              <div className="detail-item" title="Sonneborn-Berger"><span className="detail-label">SB</span><span className="detail-val gold">{p.sonnebornBerger != null ? p.sonnebornBerger : "—"}</span></div>
                              <div className="detail-item"><span className="detail-label">Rating</span><span className="detail-val">{(!p.rating || p.rating === "Unrated" || p.rating === 0) ? "Unrated" : p.rating}</span></div>
                              {p.byes > 0 && <div className="detail-item"><span className="detail-label">Byes</span><span className="detail-val gold">{p.byes} BYE</span></div>}
                            </div>

                            {/* Round-by-Round Breakdown (R1, R2, R3, ...) */}
                            {standingsRoundCount > 0 && (
                              <div className="mobile-standings-rounds-row" style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "5px" }}>
                                <span className="detail-label" style={{ letterSpacing: "0.04em" }}>Rounds Breakdown:</span>
                                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                                  {Array.from({ length: standingsRoundCount }, (_, roundIndex) => {
                                    const result = p.roundResults?.[roundIndex + 1] || { value: "—", label: "Not played", tone: "pending" };
                                    const isWin = result.tone === "win";
                                    const isDraw = result.tone === "draw";
                                    const isLoss = result.tone === "loss";
                                    const bg = isWin ? "rgba(104, 211, 145, 0.15)" : isDraw ? "rgba(243, 193, 68, 0.15)" : isLoss ? "rgba(252, 129, 129, 0.15)" : "rgba(255, 255, 255, 0.05)";
                                    const borderColor = isWin ? "rgba(104, 211, 145, 0.4)" : isDraw ? "rgba(243, 193, 68, 0.4)" : isLoss ? "rgba(252, 129, 129, 0.4)" : "rgba(255, 255, 255, 0.1)";
                                    const textColor = isWin ? "#68d391" : isDraw ? "#f3c144" : isLoss ? "#fc8181" : "#8e8777";
                                    return (
                                      <div
                                        key={`mobile-r-${p.name}-${roundIndex + 1}`}
                                        title={`Round ${roundIndex + 1}: ${result.label}`}
                                        style={{
                                          background: bg,
                                          border: `1px solid ${borderColor}`,
                                          borderRadius: "6px",
                                          padding: "3px 8px",
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: "4px",
                                          fontSize: "0.74rem"
                                        }}
                                      >
                                        <span style={{ color: "#8e8777", fontWeight: "700", fontSize: "0.68rem" }}>R{roundIndex + 1}:</span>
                                        <strong style={{ color: textColor }}>{result.value}</strong>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Honors Certificate and Staff Email buttons */}
                            {certificatesAvailable && (
                              <div style={{ marginTop: "12px", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
                                {canViewCert && (
                                  <button type="button" onClick={() => generateWinnerCertificate({ playerName: p.name, rank: rankStr, tournamentTitle: tournament?.title || "ZC Chess Tournament", tournamentType: tournament?.type || "Swiss Championship", pointsOrScore: p.points != null ? `${p.points} pts` : "", format: "pdf" })}
                                    style={{ background: isMe ? "linear-gradient(135deg,#f7ce68 0%,#f3c144 60%,#c99522 100%)" : "linear-gradient(135deg,rgba(243,193,68,0.2) 0%,rgba(212,163,42,0.1) 100%)", border: isMe ? "none" : "1px solid rgba(243,193,68,0.45)", color: isMe ? "#12100d" : "#f3c144", padding: "6px 14px", borderRadius: "6px", fontSize: "0.8rem", fontWeight: "800", cursor: "pointer", width: "100%", justifyContent: "center", display: "inline-flex", alignItems: "center", gap: "6px" }}
                                  >
                                    <span>📜</span><span>{isMe ? "Download My Certificate (PDF)" : `Certificate (${p.name})`}</span>
                                  </button>
                                )}
                                {isStaff && (
                                  <button type="button" disabled={certActionLoading} onClick={() => handleEmailPlayerCertificate(p.name, p.email || "", rankStr, p.points != null ? `${p.points} pts` : "")}
                                    style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.2)", color: "#e2d9cc", padding: "6px 12px", borderRadius: "6px", fontSize: "0.78rem", fontWeight: "700", cursor: certActionLoading ? "wait" : "pointer", width: "100%", justifyContent: "center", display: "inline-flex", alignItems: "center", gap: "6px" }}
                                    title={`Email official PDF certificate to ${p.email || p.name}`}
                                  >
                                    <span>✉️</span><span>Email Certificate PDF</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    )}
                  </div>

                  {/* Swiss Round-by-Round Results */}
                  <div style={{ display: activeTournamentTab === "tournament-pairings" ? undefined : "none" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", marginBottom: "15px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
                      <h2 id="tournament-pairings" className="section-title tournament-section-anchor" style={{ margin: 0 }}>🗓️ Round-by-Round Pairings & Results</h2>
                      {tournament?.rounds > 0 && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                          <span style={{ fontSize: "0.78rem", color: "#888" }}>
                            Round{" "}
                            <strong style={{ color: "#f3c144" }}>{sortedRounds.length}</strong>
                            {" "}of{" "}
                            <strong style={{ color: "#f3c144" }}>{tournament.rounds}</strong>
                            {" "}played
                          </span>
                          <div style={{ width: "120px", height: "4px", background: "rgba(255,255,255,0.1)", borderRadius: "2px", overflow: "hidden" }}>
                            <div style={{ height: "100%", width: `${Math.min((sortedRounds.length / tournament.rounds) * 100, 100)}%`, background: "linear-gradient(90deg, #f3c144, #d4a32a)", borderRadius: "2px", transition: "width 0.4s ease" }} />
                          </div>
                        </div>
                      )}
                    </div>
                    {isStaff && isTournamentOngoing && (!tournament?.rounds || sortedRounds.length < tournament.rounds) && (
                      <button
                        onClick={handleGenerateNextRound}
                        style={{
                          background: "linear-gradient(135deg, #f3c144, #d4a32a)",
                          color: "#15120c",
                          border: "none",
                          padding: "8px 18px",
                          borderRadius: "8px",
                          fontWeight: "800",
                          fontSize: "0.85rem",
                          cursor: "pointer",
                          boxShadow: "0 4px 12px rgba(243, 193, 68, 0.25)"
                        }}
                      >
                        ⚡ Generate Round {nextRoundNum} Pairings ➔
                      </button>
                    )}
                  </div>

                  {sortedRounds.length > 0 && (
                    <nav className="round-quick-nav" aria-label="Round navigation">
                      <span className="round-quick-nav-label">Rounds</span>
                      <div className="round-quick-nav-links">
                        {sortedRounds.map((rNum) => (
                          <button
                            key={rNum}
                            type="button"
                            className={activePairingRound === rNum ? "active" : ""}
                            aria-pressed={activePairingRound === rNum}
                            onClick={(event) => {
                              setActivePairingRound(rNum);
                            }}
                          >
                            R{rNum}
                          </button>
                        ))}
                      </div>
                    </nav>
                  )}

                  {sortedRounds.length === 0 ? (
                    <div className="rounds-empty-state">
                      <span className="rounds-empty-icon">🗓️</span>
                      <strong>No pairings yet</strong>
                      <span>Round 1 pairings will appear here when the tournament starts.</span>
                    </div>
                  ) : (
                    <div key={activePairingRound} id={`tournament-round-${activePairingRound}`} className="tournament-section-anchor round-pairing-section" style={{ marginBottom: "28px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "10px" }}>
                          <h3 style={{ color: "#f3c144", fontSize: "1.1rem", margin: 0, textTransform: "uppercase", letterSpacing: "0.5px" }}>
                            Round {activePairingRound} Pairings & Results
                          </h3>
                          {showSheetDownloads && (<button
                            type="button"
                            onClick={() => handlePrintPairingsSheet(activePairingRound)}
                            style={{
                              background: "rgba(243, 193, 68, 0.12)",
                              border: "1px solid rgba(243, 193, 68, 0.35)",
                              color: "#f3c144",
                              padding: "6px 14px",
                              borderRadius: "6px",
                              fontSize: "0.8rem",
                              fontWeight: "800",
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px"
                            }}
                            title={`Print or Save Round ${activePairingRound} Official Pairing Sheet (A4 PDF) for Campus Board`}
                          >
                            <span>🖨️</span>
                            <span>Print Round {activePairingRound} Board Sheet</span>
                          </button>)}
                        </div>
                        {/* Desktop Table View */}
                        <div className="application-table-wrapper tournaments-desktop-table tournament-standings-wrapper">
                          <table className="application-table tournament-standings-table">
                            <thead>
                              <tr>
                                <th>Board</th>
                                <th>{isTeamEventTournament ? "Team One" : "White Player"}</th>
                                <th>Result / Toggle (Staff)</th>
                                <th>{isTeamEventTournament ? "Team Two" : "Black Player"}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {activeRoundMatches.map((m, idx) => {
                                const isByeRow = m.black === "BYE";
                                // A team bye is settled by the rules, not by finding an opponent.
                                const byeReplacementCandidates = isByeRow && !isTeamEventTournament ? getByeReplacementCandidates(m) : [];
                                // In a team match each team keeps its own column: the left column is the
                                // team that has white on board 1, with all its boards stacked under each
                                // other, and the right column is the other team. Colour is a badge, not a
                                // column, because the boards alternate inside the match.
                                const isTeamBoard = isTeamEventTournament && Number(m.board) > 0;
                                const leftIsWhite = Number(m.board) % 2 === 1;
                                const leftPlayerName = isTeamBoard ? (leftIsWhite ? m.white : m.black) : m.white;
                                const rightPlayerName = isTeamBoard ? (leftIsWhite ? m.black : m.white) : m.black;
                                const leftColour = leftIsWhite ? "W" : "B";
                                const rightColour = leftIsWhite ? "B" : "W";
                                // A team match is one header row over its boards. Only the boards
                                // carry a result; the header carries the team score.
                                const previousMatch = idx > 0 ? activeRoundMatches[idx - 1] : null;
                                const startsTeamMatch = isTeamEventTournament && Boolean(m.teamMatchId) && Number(m.board) > 0
                                  && (!previousMatch || previousMatch.teamMatchId !== m.teamMatchId);
                                const teamMatchRows = startsTeamMatch
                                  ? activeRoundMatches.filter((row) => row.teamMatchId === m.teamMatchId)
                                  : [];
                                const teamScore = startsTeamMatch ? teamMatchScore(teamMatchRows) : null;
                                const teamHeaderRow = startsTeamMatch ? (
                                  <tr key={`team-${m.teamMatchId}`} style={{ background: "rgba(243,193,68,0.07)" }}>
                                    <td colSpan={4} style={{ padding: "10px 12px" }}>
                                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                                        <span style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 800, color: "#fff", fontSize: "0.9rem" }}>
                                          <span>{m.teamWhite}</span>
                                          <span style={{ color: "#f3c144", fontFamily: "'JetBrains Mono',monospace" }}>{teamScore.white}-{teamScore.black}</span>
                                          <span>{m.teamBlack}</span>
                                          {teamScore.pending && <span style={{ color: "#8e8677", fontWeight: 600, fontSize: "0.72rem" }}>in play</span>}
                                        </span>
                                        <span style={{ color: "#8e8677", fontSize: "0.72rem", letterSpacing: "0.04em" }}>Team pairing · {teamMatchRows.length} board{teamMatchRows.length === 1 ? "" : "s"}</span>
                                      </div>
                                    </td>
                                  </tr>
                                ) : null;
                                return (
                                  <React.Fragment key={m._id || idx}>
                                  {teamHeaderRow}
                                  <tr style={{ background: isByeRow ? "rgba(243,193,68,0.05)" : "transparent", opacity: isByeRow ? 0.8 : 1 }}>
                                    <td style={{ color: "#888" }}>{isTeamEventTournament && Number(m.board) === 0 ? "Bye" : `Board ${isTeamEventTournament && Number(m.board) > 0 ? m.board : idx + 1}`}</td>
                                    <td style={{ fontWeight: (m.result === "1-0" || m.result === "1 - 0") ? "bold" : "normal", color: (m.result === "1-0" || m.result === "1 - 0") ? "#f3c144" : "#fff" }}>
                                      <div
                                        className="pairing-player-cell"
                                        onClick={() => openPlayerPreview(m.white)}
                                        title={`Click to view ${m.white}'s Profile Card`}
                                      >
                                        <img loading="lazy" decoding="async"
                                          src={getPlayerAvatarUrl(m.white, tournament?.playerAvatars)}
                                          alt={m.white}
                                          className="player-avatar-tiny"
                                          onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                        />
                                        <span>{leftPlayerName} {!isByeRow && (m.result === "1-0" || m.result === "1 - 0") ? "✓" : ""}</span>
                                        {isTeamBoard && !isByeRow && (
                                          <span
                                            title={leftColour === "W" ? "Plays White" : "Plays Black"}
                                            style={{
                                              marginLeft: "6px", fontSize: "0.62rem", fontWeight: 900, padding: "1px 5px",
                                              borderRadius: "4px", letterSpacing: "0.04em", flex: "0 0 auto",
                                              background: leftColour === "W" ? "#f2efe6" : "#1b1812",
                                              color: leftColour === "W" ? "#141008" : "#f2efe6",
                                              border: leftColour === "W" ? "1px solid #f2efe6" : "1px solid rgba(242,239,230,0.45)"
                                            }}
                                          >{leftColour}</span>
                                        )}
                                      </div>
                                    </td>
                                    <td>
                                      {isByeRow ? (
                                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
                                          <span style={{ color: "#f3c144", fontWeight: "bold", fontSize: "0.9rem", background: "rgba(243,193,68,0.12)", padding: "2px 8px", borderRadius: "4px" }}>
                                            {isTeamEventTournament ? `BYE · +${byeScore(tournament).matchPoints} match point${byeScore(tournament).matchPoints === 1 ? "" : "s"}, no boards` : "BYE (+1 pt)"}
                                          </span>
                                          {byeReplacementCandidates.length > 0 && (
                                            <select
                                              value=""
                                              aria-label={`Replace BYE for ${m.white} with a registered opponent`}
                                              onChange={(e) => {
                                                if (e.target.value) handleReplaceByeOpponent(m, e.target.value);
                                              }}
                                              style={{ maxWidth: "220px", background: "#15120c", color: "#f3c144", border: "1px solid #f3c144", padding: "5px 8px", borderRadius: "6px", fontSize: "0.78rem", cursor: "pointer" }}
                                            >
                                              <option value="">Play against a new member…</option>
                                              {byeReplacementCandidates.map((player) => (
                                                <option key={player.name} value={player.name}>{player.name}</option>
                                              ))}
                                            </select>
                                          )}
                                        </div>
                                      ) : isStaff && m._id ? (
                                        <select
                                          value={normalizeSwissResult(m.result)}
                                          onChange={(e) => handleUpdateMatch(m._id, { result: e.target.value })}
                                          style={{ background: "#15120c", color: "#f3c144", border: "1px solid #f3c144", padding: "4px 10px", borderRadius: "6px", fontWeight: "800", fontSize: "0.88rem", cursor: "pointer" }}
                                        >
                                          {SWISS_RESULT_OPTIONS.map((o) => (
                                            <option key={o.value} value={o.value}>{o.label}</option>
                                          ))}
                                        </select>
                                      ) : (
                                        <span style={{ color: "#f4c653", fontWeight: "bold", fontSize: "1rem" }}>{formatSwissResult(m.result)}</span>
                                      )}
                                    </td>
                                    <td style={{ fontWeight: (m.result === "0-1" || m.result === "0 - 1") ? "bold" : "normal", color: (m.result === "0-1" || m.result === "0 - 1") ? "#f3c144" : isByeRow ? "#888" : "#fff" }}>
                                      {isByeRow ? <em>— BYE —</em> : (
                                        <div
                                          className="pairing-player-cell"
                                          onClick={() => openPlayerPreview(m.black)}
                                          title={`Click to view ${m.black}'s Profile Card`}
                                        >
                                          <img loading="lazy" decoding="async"
                                            src={getPlayerAvatarUrl(m.black, tournament?.playerAvatars)}
                                            alt={m.black}
                                            className="player-avatar-tiny"
                                            onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                          />
                                          <span>{rightPlayerName} {(m.result === "0-1" || m.result === "0 - 1") ? "✓" : ""}</span>
                                          {isTeamBoard && (
                                            <span
                                              title={rightColour === "W" ? "Plays White" : "Plays Black"}
                                              style={{
                                                marginLeft: "6px", fontSize: "0.62rem", fontWeight: 900, padding: "1px 5px",
                                                borderRadius: "4px", letterSpacing: "0.04em", flex: "0 0 auto",
                                                background: rightColour === "W" ? "#f2efe6" : "#1b1812",
                                                color: rightColour === "W" ? "#141008" : "#f2efe6",
                                                border: rightColour === "W" ? "1px solid #f2efe6" : "1px solid rgba(242,239,230,0.45)"
                                              }}
                                            >{rightColour}</span>
                                          )}
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {/* Mobile Match Cards View */}
                        <div className="tournaments-mobile-cards">
                          {activeRoundMatches.map((m, idx) => {
                            const isByeRow = m.black === "BYE";
                            const byeReplacementCandidates = isByeRow ? getByeReplacementCandidates(m) : [];
                            return (
                              <div key={m._id || idx} className="mobile-tournament-card" style={{ padding: "14px" }}>
                                <div className="mobile-card-header">
                                  <span style={{ fontSize: "0.78rem", color: "#888", fontWeight: "bold" }}>Board {idx + 1}</span>
                                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                    {isByeRow ? (
                                      <span style={{ color: "#f3c144", fontWeight: "bold", fontSize: "0.78rem", background: "rgba(243,193,68,0.12)", padding: "2px 8px", borderRadius: "4px" }}>
                                        BYE (+1 pt)
                                      </span>
                                    ) : (
                                      <span style={{ color: "#f3c144", fontWeight: "bold", fontSize: "0.85rem" }}>{formatSwissResult(m.result)}</span>
                                    )}
                                  </div>
                                </div>

                                <div className="mobile-match-pairing-row">
                                  <div
                                    className="mobile-match-player"
                                    onClick={() => openPlayerPreview(m.white)}
                                    title={`Click to view ${m.white}'s Profile Card`}
                                  >
                                    <img loading="lazy" decoding="async"
                                      src={getPlayerAvatarUrl(m.white, tournament?.playerAvatars)}
                                      alt={m.white}
                                      className="player-avatar-tiny"
                                      onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                    />
                                    <span style={{ fontWeight: (m.result === "1-0" || m.result === "1 - 0") ? "bold" : "normal", color: (m.result === "1-0" || m.result === "1 - 0") ? "#f3c144" : "#fff", fontSize: "0.92rem" }}>
                                      ⚪ {m.white}
                                    </span>
                                  </div>
                                  <span style={{ color: "#888", fontSize: "0.75rem", fontWeight: "bold" }}>VS</span>
                                  <div
                                    className="mobile-match-player"
                                    onClick={() => !isByeRow && openPlayerPreview(m.black)}
                                    title={!isByeRow ? `Click to view ${m.black}'s Profile Card` : ""}
                                  >
                                    {!isByeRow && (
                                      <img loading="lazy" decoding="async"
                                        src={getPlayerAvatarUrl(m.black, tournament?.playerAvatars)}
                                        alt={m.black}
                                        className="player-avatar-tiny"
                                        onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                      />
                                    )}
                                    <span style={{ fontWeight: (m.result === "0-1" || m.result === "0 - 1") ? "bold" : "normal", color: (m.result === "0-1" || m.result === "0 - 1") ? "#f3c144" : isByeRow ? "#888" : "#fff", fontSize: "0.92rem" }}>
                                      ⚫ {isByeRow ? "BYE" : m.black}
                                    </span>
                                  </div>
                                </div>

                                {byeReplacementCandidates.length > 0 && (
                                  <select
                                    value=""
                                    aria-label={`Replace BYE for ${m.white} with a registered opponent`}
                                    onChange={(e) => {
                                      if (e.target.value) handleReplaceByeOpponent(m, e.target.value);
                                    }}
                                    style={{ width: "100%", marginTop: "10px", background: "#15120c", color: "#f3c144", border: "1px solid #f3c144", padding: "8px 12px", borderRadius: "8px", fontWeight: "800", fontSize: "0.85rem", cursor: "pointer" }}
                                  >
                                    <option value="">Play against a new member…</option>
                                    {byeReplacementCandidates.map((player) => (
                                      <option key={player.name} value={player.name}>{player.name}</option>
                                    ))}
                                  </select>
                                )}

                                {isStaff && !isByeRow && m._id && (
                                  <select
                                    value={normalizeSwissResult(m.result)}
                                    onChange={(e) => handleUpdateMatch(m._id, { result: e.target.value })}
                                    style={{ width: "100%", marginTop: "8px", background: "#15120c", color: "#f3c144", border: "1px solid #f3c144", padding: "8px 12px", borderRadius: "8px", fontWeight: "800", fontSize: "0.85rem", cursor: "pointer" }}
                                  >
                                    {SWISS_RESULT_OPTIONS.map((o) => (
                                      <option key={o.value} value={o.value}>{o.label}</option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            );
                          })}
                        </div>
                    </div>
                  )}
                  </div>
                </>
              ) : (
                /* KNOCKOUT FORMAT SPECIFIC DISPLAY (Challonge Tree + Table View) */
                <div className="tournament-knockout-tab-panels">
                  {/* Knockout & Double Knockout 2-Game & Armageddon Guide Card */}
                  <div
                    id="tournament-rules-panel"
                    className="tournament-knockout-tab-panel"
                    role="tabpanel"
                    hidden={activeSectionId !== "tournament-rules"}
                  >
                    <div id="tournament-rules" className="format-rules-guide-card tournament-section-anchor rules-open">
                    <div className="format-rules-header">
                      <div className="format-rules-title-group">
                        <span className="format-rules-icon">{isDoubleElimination ? "⚡" : "⚔️"}</span>
                        <div>
                          <h3 className="format-rules-main-title">
                            {isDoubleElimination
                              ? "Official Double Elimination (Double Knockout) Format & Rules"
                              : "Official Knockout Match Format & Armageddon Rules"}
                          </h3>
                          <span className="format-rules-subtitle">
                            {isDoubleElimination
                              ? "Winners & Losers Brackets (Two Lives) • 2-Game Mini-Matches • Armageddon Sudden-Death • Grand Finals Reset"
                              : "2-Game Mini-Matches with Color Reversal • Decisive Armageddon Sudden-Death"}
                          </span>
                        </div>
                      </div>

                      <a
                        href="https://www.youtube.com/watch?v=JAYrNhOG-OM"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="armageddon-video-link-btn"
                      >
                        <span>▶</span>
                        <span>Watch Armageddon Video Guide</span>
                      </a>
                    </div>

                    <div className="format-rules-grid">
                      {/* Double Elimination Bracket Structure (Two Lives) */}
                      {isDoubleElimination && (
                        <div className="rules-pillar-box">
                          <div className="rules-pillar-title">
                            <span>1.</span>
                            <span>🛡️ Two Lives (Winners &amp; Losers Brackets)</span>
                          </div>
                          <ul className="rules-pillar-list">
                            <li><strong>Upper (Winners) Bracket:</strong> All players start in the Upper Bracket. Winning keeps you advancing on the upper path.</li>
                            <li><strong>Lower (Losers) Bracket:</strong> Losing a match moves you to the Lower Bracket for a second chance at glory.</li>
                            <li><strong>Elimination:</strong> A player is only knocked out of the tournament upon suffering their <strong>second match loss</strong>.</li>
                          </ul>
                        </div>
                      )}

                      {/* 2-Game Mini Match Rule */}
                      <div className="rules-pillar-box">
                        <div className="rules-pillar-title">
                          <span>{isDoubleElimination ? "2." : "1."}</span>
                          <span>⚔️ Two-Game Mini-Match</span>
                        </div>
                        <ul className="rules-pillar-list">
                          <li><strong>Game 1:</strong> Initial assigned colors (White ⚪ vs Black ⚫).</li>
                          <li><strong>Game 2:</strong> Immediate color reversal (Black ⚫ vs White ⚪).</li>
                          <li><strong>Target:</strong> First player to score <strong>1.5 points</strong> (win + draw or 2 wins) wins the match series!</li>
                          {/* The format page is where the rules are published, so a final that is
                              not the standard two games is said here as well as on the date row. */}
                          {effectiveFinalBestOf(tournament) > 2 && (
                            <li><strong>The final:</strong> the exception - best of {effectiveFinalBestOf(tournament)}, first to {finalWinTarget(effectiveFinalBestOf(tournament))} games. Every other round stays two games.</li>
                          )}
                        </ul>
                      </div>

                      {/* Armageddon Tiebreaker Rule */}
                      <div className="rules-pillar-box highlight">
                        <div className="rules-pillar-title">
                          <span>{isDoubleElimination ? "3." : "2."}</span>
                          <span>⚡ Armageddon Time Bidding (1 - 1 Tie)</span>
                        </div>
                        <ul className="rules-pillar-list">
                          <li><strong>Secret Time Bid:</strong> Both players write down the time they want for Black. The player who bids <strong>less time gets Black</strong> and plays with their chosen clock time.</li>
                          <li><strong>White Clock:</strong> The other player gets <strong>White</strong> with the standard base time.</li>
                          <li><strong>Draw Odds:</strong> <strong>White must win to advance</strong>. Black only needs a <strong>draw or win</strong> to win the match and advance!</li>
                        </ul>
                      </div>

                      {/* Grand Finals & Reset (Double Knockout Only) */}
                      {isDoubleElimination && (
                        <div className="rules-pillar-box highlight">
                          <div className="rules-pillar-title">
                            <span>4.</span>
                            <span>👑 Grand Finals &amp; Bracket Reset</span>
                          </div>
                          <ul className="rules-pillar-list">
                            <li><strong>Championship Duel:</strong> The Winners Bracket Champion battles the Losers Bracket Champion.</li>
                            <li><strong>Bracket Reset:</strong> Because the Winners Champion has zero losses, if the Losers Champion wins Match 1, a <strong>decisive Bracket Reset Match</strong> is immediately played for the championship!</li>
                          </ul>
                        </div>
                      )}
                    </div>
                    </div>
                  </div>

                  <div
                    id="tournament-bracket-panel"
                    className="tournament-knockout-tab-panel"
                    role="tabpanel"
                    hidden={activeSectionId !== "tournament-bracket"}
                  >
                  {/* Online knockouts use this same bracket tree below; this line only adds
                      what the online mode needs (registration, the draw, the result check). */}
                  {isOnlineKnockoutTournament && <OnlineKnockoutBracket tournamentId={tournamentId} isStaff={isStaff} />}
                  <div className="knockout-section-heading">
                    <h2 id="tournament-bracket" className="section-title tournament-section-anchor">Knockout Matches &amp; Bracket</h2>

                    {/* View Mode Toggle Buttons */}
                    <div className="knockout-view-toggle" role="group" aria-label="Choose match display">
                      <button
                        type="button"
                        aria-pressed={viewMode === "bracket"}
                        onClick={() => setViewMode("bracket")}
                        className={`knockout-view-toggle-btn${viewMode === "bracket" ? " active" : ""}`}
                      >
                        ⚡ Challonge Bracket Tree
                      </button>
                      <button
                        type="button"
                        aria-pressed={viewMode === "table"}
                        onClick={() => setViewMode("table")}
                        className={`knockout-view-toggle-btn${viewMode === "table" ? " active" : ""}`}
                      >
                        📋 Table View
                      </button>
                    </div>

                    {showDownloads && (
                      <>
                        <button
                          type="button"
                          onClick={handleDownloadBracketPNG}
                          className="export-tournament-btn png-btn bracket-export-btn"
                          disabled={bracketExporting}
                          title="Download a 1080x1350 picture of the whole bracket with each player's photo, ready to post"
                        >
                          <Download size={15} aria-hidden="true" />
                          <span>{bracketExporting ? "Preparing PNG…" : "Instagram PNG"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadBracketPoster}
                          className="export-tournament-btn png-btn bracket-export-btn"
                          disabled={Boolean(splitExporting)}
                          title="Download the whole draw as one poster: both halves converging on the final"
                        >
                          <Download size={15} aria-hidden="true" />
                          <span>{splitExporting === "poster" ? "Preparing PNG…" : "Bracket poster"}</span>
                        </button>
                      </>
                    )}
                  </div>

                  {viewMode === "bracket" ? (
                    <>
                      <ChallongeBracket
                        tournamentId={tournamentId}
                        tournamentType={tournament.type}
                        tournamentWinner={tournament.winner}
                        tournamentStatus={tournament.status}
                        matchesData={tournament.matches}
                        playersData={tournament.playersList}
                        playerAvatars={tournament?.playerAvatars}
                        playersAvailability={tournament?.playersAvailability}
                        tournamentStartDate={tournament?.startDate}
                        tournamentTitle={`${tournament.title} (${tournament.type || "Knockout Bracket"})`}
                        isStaff={isStaff}
                        onUpdateMatch={handleUpdateMatch}
                        onSelectPlayer={(pName) => openPlayerPreview(pName)}
                        onScheduleMatch={(matchId, matchTime, white, black) => handleSetMatchSchedule(matchId, matchTime, white, black)}
                        thirdPlaceMatchTime={tournament?.thirdPlaceMatchTime || ""}
                        thirdPlaceResult={tournament?.thirdPlaceResult || ""}
                        onSetThirdPlaceTime={handleSetThirdPlaceTime}
                        onSetThirdPlaceResult={handleSetThirdPlaceResult}
                        onlineMeta={onlineBracketMeta}
                        onlineViewerName={loggedInUserName || ""}
                        finalBestOf={effectiveFinalBestOf(tournament)}
                        onSetFinalLength={handleSetFinalLength}
                      />

                    </>
                  ) : (!tournament.matches || tournament.matches.length === 0) ? (
                    <p style={{ color: "#888", fontStyle: "italic", margin: "10px 0" }}>No match results recorded yet.</p>
                  ) : (
                    <>
                      {/* Desktop Knockout Table View */}
                      <div className="application-table-wrapper tournaments-desktop-table">
                        <table className="application-table">
                          <thead>
                            <tr>
                              <th>Round</th>
                              <th>White Player</th>
                              <th>Black Player</th>
                              <th>Schedule</th>
                              <th>Result</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tournament.matches.map((m, index) => (
                              <tr key={index}>
                                <td>Round {m.round}</td>
                                <td style={{ fontWeight: isWhiteWinner(m.result) ? "bold" : "normal", color: isWhiteWinner(m.result) ? "#f3c144" : "#fff" }}>
                                  {m.white} {isWhiteWinner(m.result) ? "✓" : ""}
                                </td>
                                <td style={{ fontWeight: isBlackWinner(m.result) ? "bold" : "normal", color: isBlackWinner(m.result) ? "#f3c144" : "#fff" }}>
                                  {m.black} {isBlackWinner(m.result) ? "✓" : ""}
                                </td>
                                <td>
                                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                    <span style={{ color: m.matchTime ? "#f3c144" : "#777", fontSize: "0.85rem", fontWeight: m.matchTime ? "600" : "normal" }}>
                                      {m.matchTime ? `🕒 ${m.matchTime}` : "TBD"}
                                    </span>
                                    {((isStaff || (loggedInUserName && (m.white?.toLowerCase() === loggedInUserName.toLowerCase() || m.black?.toLowerCase() === loggedInUserName.toLowerCase()))) && m._id) && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetMatchSchedule(m._id, m.matchTime, m.white, m.black)}
                                        title="Schedule date and time for this match"
                                        style={{
                                          background: "rgba(243, 193, 68, 0.12)",
                                          border: "1px solid rgba(243, 193, 68, 0.3)",
                                          color: "#f3c144",
                                          borderRadius: "4px",
                                          padding: "2px 6px",
                                          fontSize: "0.72rem",
                                          cursor: "pointer"
                                        }}
                                      >
                                        🕒 {isStaff ? "Time" : "Propose"}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td>
                                  {isStaff && m._id ? (
                                    <select
                                      value={m.result}
                                      onChange={(e) => handleUpdateMatch(m._id, { result: e.target.value })}
                                      style={{
                                        background: "#15120c",
                                        color: "#f3c144",
                                        border: "1px solid #f3c144",
                                        padding: "4px 10px",
                                        borderRadius: "6px",
                                        fontWeight: "800",
                                        fontSize: "0.88rem",
                                        cursor: "pointer"
                                      }}
                                    >
                                      {knockoutResultOptions({ finalBestOf: effectiveFinalBestOf(tournament), isFinal: isFinalRoundMatch(tournament, m), first: m.white, second: m.black }).map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span style={{ color: "#f4c653", fontWeight: "bold", fontSize: "1rem" }}>{m.result}</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Knockout Cards View */}
                      <div className="tournaments-mobile-cards">
                        {tournament.matches.map((m, index) => (
                          <div key={index} className="mobile-tournament-card" style={{ padding: "14px" }}>
                            <div className="mobile-card-header">
                              <span style={{ fontSize: "0.78rem", color: "#888", fontWeight: "bold" }}>Round {m.round}</span>
                              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                {m.matchTime && (
                                  <span style={{ fontSize: "0.72rem", color: "#f3c144", background: "rgba(243, 193, 68, 0.12)", border: "1px solid rgba(243, 193, 68, 0.25)", padding: "2px 6px", borderRadius: "4px", fontWeight: "bold" }}>
                                    🕒 {m.matchTime}
                                  </span>
                                )}
                                <span style={{ color: "#f3c144", fontWeight: "bold", fontSize: "0.85rem" }}>{m.result}</span>
                              </div>
                            </div>

                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", margin: "6px 0" }}>
                              <span style={{ fontWeight: isWhiteWinner(m.result) ? "bold" : "normal", color: isWhiteWinner(m.result) ? "#f3c144" : "#fff", fontSize: "0.95rem" }}>
                                ⚪ {m.white} {isWhiteWinner(m.result) ? "✓" : ""}
                              </span>
                              <span style={{ color: "#888", fontSize: "0.75rem", fontWeight: "bold" }}>VS</span>
                              <span style={{ fontWeight: isBlackWinner(m.result) ? "bold" : "normal", color: isBlackWinner(m.result) ? "#f3c144" : "#fff", fontSize: "0.95rem" }}>
                                ⚫ {m.black} {isBlackWinner(m.result) ? "✓" : ""}
                              </span>
                            </div>

                            {((isStaff || (loggedInUserName && (m.white?.toLowerCase() === loggedInUserName.toLowerCase() || m.black?.toLowerCase() === loggedInUserName.toLowerCase()))) && m._id) && (
                              <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
                                {isStaff && (
                                  <div style={{ flex: 1 }}>
                                    <select
                                      value={m.result}
                                      onChange={(e) => handleUpdateMatch(m._id, { result: e.target.value })}
                                      style={{ width: "100%", background: "#15120c", color: "#f3c144", border: "1px solid #f3c144", padding: "8px 12px", borderRadius: "8px", fontWeight: "800", fontSize: "0.85rem", cursor: "pointer" }}
                                    >
                                      {knockoutResultOptions({ finalBestOf: effectiveFinalBestOf(tournament), isFinal: isFinalRoundMatch(tournament, m), first: m.white, second: m.black }).map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                      ))}
                                    </select>
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleSetMatchSchedule(m._id, m.matchTime, m.white, m.black)}
                                  style={{
                                    background: "rgba(243, 193, 68, 0.12)",
                                    border: "1px solid rgba(243, 193, 68, 0.35)",
                                    color: "#f3c144",
                                    padding: "8px 12px",
                                    borderRadius: "8px",
                                    fontWeight: "bold",
                                    fontSize: "0.82rem",
                                    cursor: "pointer",
                                    whiteSpace: "nowrap",
                                    flex: isStaff ? "none" : 1
                                  }}
                                  title="Set or update scheduled match time"
                                >
                                  ⏰ {isStaff ? (m.matchTime ? "Time" : "Set Time") : (m.matchTime ? "Reschedule" : "Propose Time")}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {/* ── Knockout Standings & Honors ─────────────────────── */}
                  {(() => {
                    const players = tournament?.playersList || [];
                    if (players.length === 0) return null;

                    // A knockout is ranked by how far each player got, never by the order they
                    // registered in: champion, runner-up, then everyone still alive, then the
                    // rounds they went out in, latest first. Players who share a round share a
                    // rank. The rule and the bracket reading live in utils/knockoutStandings.
                    const knockout = computeKnockoutStandings(
                      players,
                      tournament?.matches || [],
                      (result) => (isWhiteWinner(result) ? "white" : isBlackWinner(result) ? "black" : null),
                      tournament?.winner,
                      // The third-place match lives on the tournament, not in the bracket, and it
                      // is what separates third from fourth when it has been played.
                      { result: tournament?.thirdPlaceResult || "" }
                    );
                    const champName = knockout.championName;
                    const runnerUpName = knockout.runnerUpName;
                    const playersByName = new Map(players.map((player) => [String(player.name || "").trim(), player]));
                    const sorted = knockout.rows.map((row) => ({ ...(playersByName.get(row.name) || { name: row.name }), ...row }));
                    const knockoutRankStr = (pName) => {
                      const row = knockout.rows.find((entry) => entry.name === String(pName || "").trim());
                      return row ? row.rankString : "";
                    };

                    return (
                      <div style={{ marginTop: "40px" }}>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "10px" }}>
                          <div>
                            <h2 className="section-title" style={{ margin: 0 }}>🏆 Knockout Tournament Standings & Honors</h2>
                            <p style={{ margin: "2px 0 0", color: "#a89f91", fontSize: "0.8rem" }}>
                              {isStaff
                                ? "Staff View: All certificates unlocked. Mass-dispatch or email individual certificates."
                                : "Players can view and download their personalized certificate."}
                            </p>
                          </div>
                          {isStaff && certificatesAvailable && (
                            <button
                              type="button"
                              disabled={certActionLoading}
                              onClick={() => {
                                const sMap = {};
                                sorted.forEach((p, i) => { sMap[p.name] = { rank: i }; });
                                handleMassEmailCertificates(sorted, sMap);
                              }}
                              style={{
                                background: "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)",
                                color: "#12100d",
                                fontWeight: "900",
                                border: "none",
                                padding: "8px 18px",
                                borderRadius: "8px",
                                fontSize: "0.82rem",
                                cursor: certActionLoading ? "wait" : "pointer",
                                boxShadow: "0 4px 14px rgba(243,193,68,0.35)",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "6px"
                              }}
                              title="Dispatch official certificates with PDF to ALL participants"
                            >
                              <span>✉️</span>
                              <span>Email Certificates to All (PDF Attached)</span>
                            </button>
                          )}
                        </div>

                        {certStatusMsg && (
                          <div style={{
                            padding: "10px 16px",
                            marginBottom: "14px",
                            borderRadius: "8px",
                            background: certStatusMsg.startsWith("❌") ? "rgba(231,76,60,0.15)" : "rgba(72,187,120,0.15)",
                            border: certStatusMsg.startsWith("❌") ? "1px solid #e74c3c" : "1px solid #48bb78",
                            color: certStatusMsg.startsWith("❌") ? "#ff7675" : "#68d391",
                            fontSize: "0.85rem",
                            fontWeight: "700"
                          }}>
                            {certStatusMsg}
                          </div>
                        )}

                        {/* Desktop Table */}
                        <div className="application-table-wrapper tournaments-desktop-table">
                          <table className="application-table">
                            <thead>
                              <tr>
                                <th>Rank</th>
                                <th>Player</th>
                                <th>Rating</th>
                                {certificatesAvailable && <th style={{ textAlign: "center" }}>Honors Certificate</th>}
                                {isStaff && certificatesAvailable && <th style={{ textAlign: "center" }}>Email PDF</th>}
                              </tr>
                            </thead>
                            <tbody>
                              {sorted.map((p, idx) => {
                                const isMe = Boolean(
                                  (p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase()) ||
                                  (p.email && loggedInUserEmail && p.email.trim().toLowerCase() === loggedInUserEmail)
                                );
                                const canViewCert = certificatesAvailable && (isStaff || isMe);
                                const rStr = knockoutRankStr(p.name, idx);
                                const rankColor = p.name === champName ? "#f3c144" : p.name === runnerUpName ? "#d0d0d0" : "#e8e8e8";
                                const rankLabel = p.rankLabel;
                                return (
                                  <tr key={idx} style={{ background: p.name === champName ? "rgba(243,193,68,0.08)" : "transparent" }}>
                                    <td style={{ fontWeight: "bold", color: rankColor }}>{rankLabel}</td>
                                    <td style={{ fontWeight: "600", color: "#fff" }}>
                                      <div className="tournament-player-cell" onClick={() => openPlayerPreview(p.name, p)} title={`Click to view ${p.name}'s Profile Card`}>
                                        <div className="player-avatar-ring">
                                          <img loading="lazy" decoding="async"
                                            src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)}
                                            alt={p.name}
                                            className="player-avatar-mini"
                                            onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                          />
                                        </div>
                                        <span className="player-name-text">{p.name}</span>
                                        {isMe && (
                                          <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg, #f7ce68, #f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>
                                        )}
                                      </div>
                                    </td>
                                    <td>{p.rating || "—"}</td>
                                    {certificatesAvailable && <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                                      {canViewCert ? (
                                        <button
                                          type="button"
                                          onClick={() => generateWinnerCertificate({
                                            playerName: p.name,
                                            rank: rStr,
                                            tournamentTitle: tournament?.title || "ZC Chess Tournament",
                                            tournamentType: tournament?.type || "Knockout",
                                            pointsOrScore: "",
                                            format: "pdf"
                                          })}
                                          style={{
                                            background: isMe
                                              ? "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)"
                                              : "linear-gradient(135deg, rgba(243,193,68,0.2) 0%, rgba(212,163,42,0.1) 100%)",
                                            border: isMe ? "none" : "1px solid rgba(243,193,68,0.45)",
                                            color: isMe ? "#12100d" : "#f3c144",
                                            padding: "5px 12px",
                                            borderRadius: "6px",
                                            fontSize: "0.78rem",
                                            fontWeight: "800",
                                            cursor: "pointer",
                                            boxShadow: isMe ? "0 2px 8px rgba(243,193,68,0.4)" : "none",
                                            display: "inline-flex",
                                            alignItems: "center",
                                            gap: "5px"
                                          }}
                                          title={isMe ? "Download your official certificate" : `Download certificate for ${p.name}`}
                                        >
                                          <span>📜</span>
                                          <span>{isMe ? "My Certificate" : "Certificate (PDF)"}</span>
                                        </button>
                                      ) : (
                                        <span style={{ color: "#7a7267", fontSize: "0.75rem", fontStyle: "italic" }}>🔒 Private</span>
                                      )}
                                    </td>}
                                    {isStaff && certificatesAvailable && (
                                      <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                                        <button
                                          type="button"
                                          disabled={certActionLoading}
                                          onClick={() => handleEmailPlayerCertificate(p.name, p.email || "", rStr, "")}
                                          style={{
                                            background: "rgba(255,255,255,0.07)",
                                            border: "1px solid rgba(255,255,255,0.2)",
                                            color: "#e2d9cc",
                                            padding: "5px 9px",
                                            borderRadius: "6px",
                                            fontSize: "0.75rem",
                                            fontWeight: "700",
                                            cursor: certActionLoading ? "wait" : "pointer"
                                          }}
                                          title={`Email official PDF certificate to ${p.email || p.name}`}
                                        >
                                          ✉️ Email PDF
                                        </button>
                                      </td>
                                    )}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {/* Mobile Cards */}
                        <div className="tournaments-mobile-cards">
                          {sorted.map((p, idx) => {
                            const isMe = Boolean(
                              (p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase()) ||
                              (p.email && loggedInUserEmail && p.email.trim().toLowerCase() === loggedInUserEmail)
                            );
                            const canViewCert = certificatesAvailable && (isStaff || isMe);
                            const rStr = knockoutRankStr(p.name, idx);
                            const rankColor = p.name === champName ? "#f3c144" : p.name === runnerUpName ? "#d0d0d0" : "#e8e8e8";
                            // The row already carries its label: champion, finalist, in the final, or a rank.
                            const rankLabel = p.rankLabel;
                            return (
                              <div key={idx} className="mobile-tournament-card" style={{ borderColor: p.name === champName ? "rgba(243,193,68,0.5)" : "rgba(57,52,40,0.6)" }}>
                                <div className="mobile-card-header">
                                  <span style={{ fontWeight: "bold", fontSize: "0.95rem", color: rankColor }}>{rankLabel}</span>
                                  <span style={{ color: "#f3c144", fontWeight: "800", fontSize: "0.9rem" }}>{p.rating ? `${p.rating} elo` : "—"}</span>
                                </div>
                                <div className="mobile-player-cell" onClick={() => openPlayerPreview(p.name, p)}>
                                  <img loading="lazy" decoding="async"
                                    src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)}
                                    alt={p.name}
                                    className="player-avatar-mini"
                                    onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                  />
                                  <h3 className="mobile-card-title" style={{ margin: 0 }}>{p.name}</h3>
                                  {isMe && (
                                    <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg, #f7ce68, #f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>
                                  )}
                                </div>
                                {canViewCert && (
                                  <div style={{ marginTop: "10px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                                    <button
                                      type="button"
                                      onClick={() => generateWinnerCertificate({
                                        playerName: p.name,
                                        rank: rStr,
                                        tournamentTitle: tournament?.title || "ZC Chess Tournament",
                                        tournamentType: tournament?.type || "Knockout",
                                        pointsOrScore: "",
                                        format: "pdf"
                                      })}
                                      style={{
                                        flex: 1,
                                        background: isMe
                                          ? "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)"
                                          : "linear-gradient(135deg, rgba(243,193,68,0.2) 0%, rgba(212,163,42,0.1) 100%)",
                                        border: isMe ? "none" : "1px solid rgba(243,193,68,0.45)",
                                        color: isMe ? "#12100d" : "#f3c144",
                                        padding: "7px 12px",
                                        borderRadius: "6px",
                                        fontSize: "0.8rem",
                                        fontWeight: "800",
                                        cursor: "pointer",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        gap: "5px"
                                      }}
                                    >
                                      📜 {isMe ? "My Certificate" : "PDF Cert"}
                                    </button>
                                    {isStaff && certificatesAvailable && (
                                      <button
                                        type="button"
                                        disabled={certActionLoading}
                                        onClick={() => handleEmailPlayerCertificate(p.name, p.email || "", rStr, "")}
                                        style={{
                                          background: "rgba(255,255,255,0.07)",
                                          border: "1px solid rgba(255,255,255,0.2)",
                                          color: "#e2d9cc",
                                          padding: "7px 12px",
                                          borderRadius: "6px",
                                          fontSize: "0.8rem",
                                          fontWeight: "700",
                                          cursor: certActionLoading ? "wait" : "pointer"
                                        }}
                                      >
                                        ✉️ Email PDF
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                  </div>
                  <div
                    id="tournament-participants-panel"
                    className="tournament-knockout-tab-panel"
                    role="tabpanel"
                    hidden={activeSectionId !== "tournament-participants"}
                  >
                    <div
                      id="tournament-participants"
                      className="tournament-section-anchor"
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "10px" }}
                    >
                      <div>
                        <h2 className="section-title" style={{ margin: 0 }}>👥 Registered Players</h2>
                        <p style={{ margin: "2px 0 0", color: "#a89f91", fontSize: "0.8rem" }}>
                          {tournament?.playersList?.length || 0} participants — click a name to view their profile card.
                        </p>
                      </div>
                      {isStaff && tournament?.status !== "Completed" && (
                        <button className="add-btn" onClick={() => setPlayerModalOpen(true)}>+ Add Participant</button>
                      )}
                    </div>

                    <div className="application-table-wrapper tournaments-desktop-table" style={{ marginBottom: "40px" }}>
                      <table className="application-table registered-players-table">
                        <thead>
                          <tr>
                            <th style={{ width: "48px" }}>#</th>
                            <th>Player Name</th>
                            {isOnlineKnockoutTournament && <th>Chess.com</th>}
                            <th>Rating</th>
                            <th>Major</th>
                            {isStaff && <th>Actions</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {(tournament?.playersList || []).map((p, idx) => {
                            const isMe = Boolean(p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase());
                            const profile = tournament?.playerProfiles?.[p.name] || {};
                            const displayRating = profile?.effectiveRating || profile?.chessComRating || profile?.fideRating || profile?.lichessRating || p.rating || null;
                            return (
                              <tr key={idx} style={{ background: isMe ? "rgba(243,193,68,0.06)" : "transparent" }}>
                                <td style={{ color: "#8e8677", fontWeight: "700", fontSize: "0.9rem" }}>{idx + 1}</td>
                                <td style={{ fontWeight: "600", color: "#fff" }}>
                                  <div
                                    className="tournament-player-cell"
                                    onClick={() => openPlayerPreview(p.name, p)}
                                    title={`Click to view ${p.name}'s profile`}
                                    style={{ cursor: "pointer" }}
                                  >
                                    <div className="player-avatar-ring">
                                      <img loading="lazy" decoding="async"
                                        src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)}
                                        alt={p.name}
                                        className="player-avatar-mini"
                                        onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                                      />
                                    </div>
                                    <span className="player-name-text">{p.name}</span>
                                    {isMe && (
                                      <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg, #f7ce68, #f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>
                                    )}
                                  </div>
                                </td>
                                {isOnlineKnockoutTournament && (
                                  <td style={{ color: "#7dd3fc", fontWeight: "600" }}>
                                    {chessHandleByName.get(String(p.name || "").trim().toLowerCase()) || "—"}
                                  </td>
                                )}
                                <td>{(!displayRating || displayRating === 0 || displayRating === 1500) ? <span style={{ color: "#8e8677", fontStyle: "italic" }}>Unrated</span> : displayRating}</td>
                                <td style={{ color: "#bab19c" }}>{p.major || profile?.major || "—"}</td>
                                {isStaff && (
                                  <td>
                                    <button
                                      onClick={() => handleRemovePlayer(p.name)}
                                      style={{ background: "rgba(217,83,79,0.15)", color: "#d9534f", border: "1px solid #d9534f", padding: "3px 8px", borderRadius: "4px", fontSize: "0.75rem", fontWeight: "bold", cursor: "pointer" }}
                                    >
                                      Remove
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="tournaments-mobile-cards" style={{ marginBottom: "40px" }}>
                      {(tournament?.playersList || []).map((p, idx) => {
                        const isMe = Boolean(p.name && loggedInUserName && p.name.trim().toLowerCase() === loggedInUserName.toLowerCase());
                        const profile = tournament?.playerProfiles?.[p.name] || {};
                        const displayRating = profile?.effectiveRating || profile?.chessComRating || profile?.fideRating || profile?.lichessRating || p.rating || null;
                        return (
                          <div key={idx} className="mobile-tournament-card" style={{ borderColor: isMe ? "rgba(243,193,68,0.5)" : "rgba(57,52,40,0.6)" }}>
                            <div className="mobile-card-header">
                              <span style={{ color: "#8e8677", fontWeight: "700", fontSize: "0.85rem" }}>#{idx + 1}</span>
                            </div>
                            <div
                              className="mobile-player-cell"
                              onClick={() => openPlayerPreview(p.name, p)}
                              title={`Click to view ${p.name}'s profile`}
                            >
                              <img loading="lazy" decoding="async"
                                src={getPlayerAvatarUrl(p.name, tournament?.playerAvatars)}
                                alt={p.name}
                                className="player-avatar-mini"
                                onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                              />
                              <h3 className="mobile-card-title" style={{ margin: 0 }}>{p.name}</h3>
                              {isMe && <span style={{ marginLeft: "6px", fontSize: "0.7rem", padding: "1px 6px", borderRadius: "4px", background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", fontWeight: "900" }}>YOU</span>}
                            </div>
                            <div className="mobile-card-details">
                              <div className="detail-item">
                                <span className="detail-label">Rating</span>
                                <span className="detail-val">{(!displayRating || displayRating === 0 || displayRating === 1500) ? "Unrated" : displayRating}</span>
                              </div>
                              <div className="detail-item">
                                <span className="detail-label">Major</span>
                                <span className="detail-val">{p.major || profile?.major || "—"}</span>
                              </div>
                            </div>
                            {isStaff && (
                              <button
                                onClick={() => handleRemovePlayer(p.name)}
                                className="mobile-full-btn"
                                style={{ marginTop: "10px", background: "rgba(217,83,79,0.15)", color: "#d9534f", border: "1px solid #d9534f", borderRadius: "8px", fontWeight: "bold" }}
                              >
                                Remove Participant
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {feedbackModalOpen && certificatesAvailable && currentUserHasRegisteredEmail && (
        <div className="tournament-feedback-modal-backdrop" role="presentation" onClick={dismissFeedbackModal}>
          <section className="tournament-feedback-modal" role="dialog" aria-modal="true" aria-labelledby="tournament-feedback-title" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="tournament-feedback-modal-close" onClick={dismissFeedbackModal} aria-label="Close feedback survey"><X size={20} /></button>
            <form className="tournament-feedback-form" onSubmit={submitTournamentFeedback}>
              <div className="tournament-feedback-heading">
                <span className="tournament-feedback-icon" aria-hidden="true">💬</span>
                <div>
                  <h2 id="tournament-feedback-title">Share your tournament feedback</h2>
                  <p lang="ar" dir="rtl">عايزين نعرف رأيكم في المسابقة وإيه اللي حابين نضيفه، وهنحاول نراعي آرائكم في المسابقات الجاية.</p>
                </div>
              </div>
              {feedbackLoading ? <ListRowsSkeleton rows={3} showAvatar={false} /> : (
                <>
                  {/* 1. Overall Rating with Descriptive Anchors */}
                  <fieldset className="tournament-feedback-fieldset">
                    <legend>1. How would you rate your overall tournament experience? <span aria-hidden="true">*</span></legend>
                    <div className="tournament-feedback-rating-labels" role="radiogroup" aria-label="Rate the tournament day from 1 to 5 stars">
                      {[
                        { score: 1, star: "⭐", label: "Poor" },
                        { score: 2, star: "⭐⭐", label: "Fair" },
                        { score: 3, star: "⭐⭐⭐", label: "Good" },
                        { score: 4, star: "⭐⭐⭐⭐", label: "Great" },
                        { score: 5, star: "⭐⭐⭐⭐⭐", label: "Outstanding" }
                      ].map(({ score, star, label }) => (
                        <label key={score} className={`feedback-rate-btn ${feedbackRating === score ? "selected" : ""}`}>
                          <input type="radio" name="tournament-feedback-rating" value={score} checked={feedbackRating === score} onChange={() => setFeedbackRating(score)} required />
                          <span className="rate-num">{score} ★</span>
                          <span className="rate-desc">{label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  {/* 2. Quick Highlight Chips */}
                  <fieldset className="tournament-feedback-fieldset">
                    <legend>2. Quick Highlights &amp; Impressions <span style={{ fontSize: "0.78rem", fontWeight: "400", color: "#a89f91" }}>(select all that apply)</span></legend>
                    <div className="feedback-tag-cloud">
                      {[
                        ["smooth_pairings", "⚡ Punctual & Fair Pairings"],
                        ["great_atmosphere", "🎉 Great Hall Atmosphere"],
                        ["friendly_arbiters", "🤝 Helpful Organizers"],
                        ["quality_boards", "♟️ Good Boards & Clocks"],
                        ["long_waiting", "⏳ Too Much Waiting Between Rounds"],
                        ["noisy_hall", "📢 Hall Was Noisy / Distracting"],
                        ["clearer_rules", "📖 Needed Clearer Tiebreak Rules"],
                        ["more_rounds", "⏱️ Preferred Longer Time Control"]
                      ].map(([tagKey, tagLabel]) => {
                        const isSelected = feedbackHighlightTags.includes(tagKey);
                        return (
                          <button
                            type="button"
                            key={tagKey}
                            className={`feedback-chip ${isSelected ? "selected" : ""}`}
                            onClick={() => toggleFeedbackHighlightTag(tagKey)}
                          >
                            <span>{tagLabel}</span>
                            {isSelected && <span className="chip-check">✓</span>}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* 3. Suggestions & Open Thoughts */}
                  <label className="tournament-feedback-field">
                    <span>3. What do you think can be improved? <span style={{ fontSize: "0.78rem", fontWeight: "400", color: "#a89f91" }}>(Optional ideas or suggestions)</span></span>
                    <textarea value={feedbackImprovements} onChange={(event) => setFeedbackImprovements(event.target.value)} maxLength={3000} rows={3} placeholder="Share any feedback on the schedule, venue, arbitration, prizes, or what you'd like to see next time…" />
                  </label>

                  {/* 4. Future Involvement & Community Support */}
                  <fieldset className="tournament-feedback-fieldset">
                    <legend>4. Is there a way you can help us improve the chess experience in Zewail?</legend>
                    {[
                      ["highboard", "Apply as a member in the High Board"],
                      ["organizing", "Help with tournament arbitration & organizing matches"],
                      ["media", "Media, photography & social content creation"],
                      ["equipment", "Bring personal chess boards or chess clocks to future events"],
                      ["cannot_contribute", "Just here to play! (Can’t contribute right now)"],
                      ["other", "Other"]
                    ].map(([value, label]) => (
                      <label className="tournament-feedback-choice" key={value}>
                        <input type="checkbox" checked={feedbackContributions.includes(value)} onChange={() => toggleFeedbackContribution(value)} />
                        <span>{label}</span>
                      </label>
                    ))}
                    {feedbackContributions.includes("other") && <input className="tournament-feedback-input" value={feedbackOtherText} onChange={(event) => setFeedbackOtherText(event.target.value)} maxLength={500} placeholder="Tell us how you’d like to contribute" aria-label="Other contribution" />}
                  </fieldset>

                  {feedbackError && <p className="tournament-feedback-error" role="alert">{feedbackError}</p>}
                  <div className="tournament-feedback-modal-actions">
                    <button type="button" className="tournament-feedback-later" onClick={dismissFeedbackModal}>Not now</button>
                    <button type="submit" disabled={feedbackSaving || feedbackLoading}>{feedbackSaving ? "Saving…" : tournamentFeedback ? "Save changes" : "Send feedback"}</button>
                  </div>
                </>
              )}
            </form>
          </section>
        </div>
      )}

      {/* Footer */}
      <Footer />

      {/* --- ADD PLAYER MODAL --- */}
      {playerModalOpen && (
        <div className="modal-overlay" role="presentation" onClick={() => setPlayerModalOpen(false)}>
          <div
            className="modal-card add-participant-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-participant-title"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "600px", width: "95%" }}
          >
            <button
              className="modal-close-btn"
              onClick={() => setPlayerModalOpen(false)}
              aria-label="Close add participant modal"
            >
              <X size={18} />
            </button>

            {/* Modal Header */}
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "6px" }}>
              <div style={{ width: "38px", height: "38px", borderRadius: "10px", background: "rgba(244, 198, 83, 0.15)", border: "1px solid rgba(244, 198, 83, 0.3)", display: "flex", alignItems: "center", justifyContent: "center", color: "#f4c653" }}>
                <UserPlus size={20} />
              </div>
              <div>
                <h3 id="add-participant-title" className="modal-title" style={{ margin: 0, fontSize: "20px" }}>Add Tournament Participant</h3>
                <p style={{ margin: "2px 0 0", color: "#a89f91", fontSize: "0.82rem" }}>
                  Add a participant to <strong style={{ color: "#f4c653" }}>{tournament?.title}</strong>
                </p>
              </div>
            </div>

            {/* Mode Switcher Tabs */}
            <div style={{ display: "flex", gap: "8px", margin: "14px 0", background: "#14120c", padding: "4px", borderRadius: "10px", border: "1px solid rgba(244, 198, 83, 0.2)" }}>
              <button
                type="button"
                onClick={() => setAddParticipantMode("database")}
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "8px 12px",
                  fontSize: "0.85rem",
                  fontWeight: "600",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                  background: addParticipantMode === "database" ? "linear-gradient(135deg, #f4c653, #d4a326)" : "transparent",
                  color: addParticipantMode === "database" ? "#14120c" : "#caba91"
                }}
              >
                <Users size={15} /> Database Users {dbUsers.length > 0 ? `(${dbUsers.length})` : ""}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddParticipantMode("manual");
                  setSelectedDbUser(null);
                }}
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "8px 12px",
                  fontSize: "0.85rem",
                  fontWeight: "600",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                  background: addParticipantMode === "manual" ? "linear-gradient(135deg, #f4c653, #d4a326)" : "transparent",
                  color: addParticipantMode === "manual" ? "#14120c" : "#caba91"
                }}
              >
                <UserPlus size={15} /> Manual / Guest Entry
              </button>
            </div>

            {/* --- TAB 1: DATABASE USERS --- */}
            {addParticipantMode === "database" && (
              <div style={{ marginBottom: "14px" }}>
                {/* Search Bar */}
                <div style={{ position: "relative", marginBottom: "10px" }}>
                  <Search size={16} style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#a89f91", pointerEvents: "none" }} />
                  <input
                    type="text"
                    placeholder="Search users by name, email, major, or title..."
                    value={userSearchQuery}
                    onChange={(e) => setUserSearchQuery(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "10px 12px 10px 36px",
                      background: "#181611",
                      border: "1px solid rgba(244, 198, 83, 0.25)",
                      borderRadius: "8px",
                      color: "#fff",
                      fontSize: "0.88rem"
                    }}
                  />
                  {userSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setUserSearchQuery("")}
                      style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "#a89f91", cursor: "pointer" }}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Users List Box */}
                <div
                  className="db-users-picker-list"
                  style={{
                    maxHeight: "220px",
                    overflowY: "auto",
                    background: "#14120c",
                    border: "1px solid rgba(244, 198, 83, 0.2)",
                    borderRadius: "10px",
                    padding: "6px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px"
                  }}
                >
                  {loadingDbUsers ? (
                    <div style={{ padding: "8px 0" }}>
                      <ListRowsSkeleton rows={4} />
                    </div>
                  ) : filteredDbUsers.length === 0 ? (
                    <div style={{ padding: "24px", textAlign: "center", color: "#a89f91", fontSize: "0.88rem" }}>
                      {userSearchQuery ? `No users matching "${userSearchQuery}"` : "No registered users found."}
                    </div>
                  ) : (
                    filteredDbUsers.map((u) => {
                      const isAlreadyInTournament = checkUserInTournament(u);
                      const isSelected = selectedDbUser && (selectedDbUser._id === u._id || selectedDbUser.email === u.email);
                      const bestRating = getUserBestRating(u);
                      const avatarUrl = resolveMemberAvatar(u, getPlayerAvatarUrl(u.name, tournament?.playerAvatars));

                      return (
                        <div
                          key={u._id || u.email || u.name}
                          className={`db-user-picker-row ${isAlreadyInTournament ? "disabled" : ""}`}
                          onClick={() => {
                            if (!isAlreadyInTournament) {
                              handleSelectDbUser(u);
                            }
                          }}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "8px 12px",
                            borderRadius: "8px",
                            cursor: isAlreadyInTournament ? "not-allowed" : "pointer",
                            background: isSelected
                              ? "rgba(244, 198, 83, 0.18)"
                              : isAlreadyInTournament
                                ? "rgba(255, 255, 255, 0.02)"
                                : "#1b1812",
                            border: isSelected
                              ? "1px solid #f4c653"
                              : "1px solid rgba(255, 255, 255, 0.05)",
                            opacity: isAlreadyInTournament ? 0.55 : 1
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: 1 }}>
                            {/* Avatar */}
                            <div style={{ width: "34px", height: "34px", borderRadius: "50%", overflow: "hidden", background: "#2a2418", border: "1px solid rgba(244, 198, 83, 0.3)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                              {avatarUrl && avatarUrl !== "/Icons/unknown.png" ? (
                                <img loading="lazy" decoding="async" src={avatarUrl} alt={u.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                              ) : (
                                <span style={{ color: "#f4c653", fontWeight: "700", fontSize: "0.8rem" }}>
                                  {(u.name || "P").charAt(0).toUpperCase()}
                                </span>
                              )}
                            </div>

                            {/* User Info */}
                            <div style={{ minWidth: 0, overflow: "hidden" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span style={{ fontWeight: "600", color: "#fff", fontSize: "0.88rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                  {u.name}
                                </span>
                                {u.chessTitle && (
                                  <span style={{ fontSize: "0.68rem", fontWeight: "800", background: "rgba(244, 198, 83, 0.2)", color: "#f4c653", padding: "1px 5px", borderRadius: "4px" }}>
                                    {u.chessTitle}
                                  </span>
                                )}
                              </div>
                              <div style={{ color: "#8e8679", fontSize: "0.74rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {u.email} {u.major ? `• ${u.major}` : ""}
                              </div>
                            </div>
                          </div>

                          {/* Right Badges / Action */}
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, marginLeft: "10px" }}>
                            <div style={{ textAlign: "right" }}>
                              <div style={{ fontSize: "0.82rem", fontWeight: "700", color: "#f4c653" }}>
                                {u.fideRating > 0 ? `♟️ FIDE ${u.fideRating}` : `⚡ ${bestRating}`}
                              </div>
                              {u.fideRating > 0 && u.chessComRating > 0 && (
                                <div style={{ fontSize: "0.68rem", color: "#8e8679" }}>
                                  Chess.com: {u.chessComRating}
                                </div>
                              )}
                            </div>

                            {isAlreadyInTournament ? (
                              <span style={{ fontSize: "0.72rem", background: "rgba(255,255,255,0.08)", color: "#a89f91", padding: "3px 8px", borderRadius: "6px", fontWeight: "600" }}>
                                ✓ In Roster
                              </span>
                            ) : isSelected ? (
                              <span style={{ fontSize: "0.72rem", background: "#f4c653", color: "#14120c", padding: "3px 8px", borderRadius: "6px", fontWeight: "700", display: "flex", alignItems: "center", gap: "3px" }}>
                                <Check size={12} /> Selected
                              </span>
                            ) : (
                              <span style={{ fontSize: "0.72rem", background: "rgba(244, 198, 83, 0.12)", color: "#f4c653", padding: "3px 8px", borderRadius: "6px", fontWeight: "600" }}>
                                Select
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Selected User Badge */}
            {selectedDbUser && addParticipantMode === "database" && (
              <div style={{ padding: "10px 14px", background: "rgba(244, 198, 83, 0.08)", border: "1px solid rgba(244, 198, 83, 0.3)", borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <div style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#2a2418", border: "1px solid #f4c653", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                    {resolveMemberAvatar(selectedDbUser, getPlayerAvatarUrl(selectedDbUser.name, tournament?.playerAvatars)) && resolveMemberAvatar(selectedDbUser, getPlayerAvatarUrl(selectedDbUser.name, tournament?.playerAvatars)) !== "/Icons/unknown.png" ? (
                      <img loading="lazy" decoding="async" src={resolveMemberAvatar(selectedDbUser, getPlayerAvatarUrl(selectedDbUser.name, tournament?.playerAvatars))} alt={selectedDbUser.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    ) : (
                      <span style={{ color: "#f4c653", fontWeight: "700", fontSize: "0.8rem" }}>
                        {(selectedDbUser.name || "P").charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: "0.86rem", fontWeight: "700", color: "#fff" }}>
                      Selected: <span style={{ color: "#f4c653" }}>{selectedDbUser.name}</span>
                    </div>
                    <div style={{ fontSize: "0.74rem", color: "#a89f91" }}>
                      {selectedDbUser.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDbUser(null);
                    setPlayerForm({ name: "", rating: "", major: "", email: "" });
                  }}
                  style={{ background: "rgba(255,255,255,0.06)", border: "none", color: "#a89f91", padding: "4px 8px", borderRadius: "6px", fontSize: "0.75rem", cursor: "pointer" }}
                >
                  Clear
                </button>
              </div>
            )}

            {/* Participant Details Form */}
            <form onSubmit={handleAddPlayerSubmit} className="modal-form">
              <div>
                <label>Player Name *</label>
                <input
                  type="text"
                  value={playerForm.name}
                  onChange={(e) => setPlayerForm({ ...playerForm, name: e.target.value })}
                  placeholder="e.g. Magnus Carlsen"
                  required
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label>
                    Tournament Rating *
                    {selectedDbUser?.fideRating > 0 && (
                      <span style={{ fontSize: "0.72rem", color: "#f4c653", marginLeft: "6px" }}>(FIDE Rating)</span>
                    )}
                  </label>
                  <input
                    type="number"
                    value={playerForm.rating}
                    onChange={(e) => setPlayerForm({ ...playerForm, rating: e.target.value })}
                    placeholder="e.g. 1500"
                    required
                  />
                </div>

                <div>
                  <label>Major / Program *</label>
                  <select
                    value={playerForm.major || ""}
                    onChange={(e) => setPlayerForm({ ...playerForm, major: e.target.value })}
                    required
                    style={{ width: "100%", padding: "10px 12px", background: "#1c1914", border: "1px solid rgba(243, 193, 68, 0.3)", borderRadius: "8px", color: "#fff", fontSize: "14px" }}
                  >
                    <option value="" disabled>-- Select ZC Major / Program --</option>

                    <optgroup label="🏛️ School of Engineering">
                      <option value="Aerospace Engineering">Aerospace Engineering</option>
                      <option value="Chemical and Environmental Engineering">Chemical and Environmental Engineering</option>
                      <option value="Communications and Computer Engineering">Communications and Computer Engineering</option>
                      <option value="Mechatronics Engineering">Mechatronics Engineering</option>
                      <option value="Nanotechnology and Nanoelectronics Engineering">Nanotechnology and Nanoelectronics Engineering</option>
                      <option value="Renewable Energy Engineering">Renewable Energy Engineering</option>
                    </optgroup>

                    <optgroup label="🔬 School of Science">
                      <option value="Biomedical Sciences">Biomedical Sciences</option>
                      <option value="Biotechnology">Biotechnology</option>
                      <option value="Nano Science">Nano Science</option>
                      <option value="Physics (Physics of the Universe)">Physics (Physics of the Universe)</option>
                    </optgroup>

                    <optgroup label="💻 School of Business & Computing (CSAI)">
                      <option value="Data Science and Artificial Intelligence (DSAI)">Data Science and Artificial Intelligence (DSAI)</option>
                      <option value="Software Development (SW)">Software Development (SW)</option>
                      <option value="Information Technology (IT)">Information Technology (IT)</option>
                      <option value="Computer Science and Artificial Intelligence (CSAI - General)">Computer Science and Artificial Intelligence (CSAI - General)</option>
                      <option value="Business Informatics">Business Informatics</option>
                    </optgroup>

                    <optgroup label="🎓 Faculty & Academic Staff">
                      <option value="Teaching Assistant (TA)">Teaching Assistant (TA)</option>
                      <option value="Research Assistant (RA)">Research Assistant (RA)</option>
                      <option value="Professor / Faculty">Professor / Faculty</option>
                    </optgroup>

                    <optgroup label="✨ General & Other">
                      <option value="General / Foundation Year">General / Foundation Year</option>
                      <option value="Other">Other</option>
                    </optgroup>
                  </select>
                </div>
              </div>

              {/* Late Entrant Note for In-Progress Swiss Tournaments */}
              {isSwissFormat && tournament?.matches && tournament.matches.length > 0 && (
                <div style={{ padding: "8px 12px", background: "rgba(244, 198, 83, 0.08)", border: "1px solid rgba(244, 198, 83, 0.2)", borderRadius: "8px", fontSize: "0.78rem", color: "#caba91", display: "flex", gap: "8px", alignItems: "center" }}>
                  <span>ℹ️</span>
                  <span>
                    <strong>FIDE Late Entry:</strong> This participant will be recorded with 0 points for past rounds and paired in the next round you generate.
                  </span>
                </div>
              )}

              <div className="modal-btn-row">
                <button type="button" className="btn-secondary" onClick={() => setPlayerModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={addParticipantMode === "database" && !selectedDbUser && !playerForm.name}
                >
                  + Add Participant
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- ADD MATCH MODAL --- */}
      {matchModalOpen && (
        <div className="modal-overlay" role="presentation" onClick={() => setMatchModalOpen(false)}>
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="record-match-title" onClick={(e) => e.stopPropagation()}>
            <button
              className="modal-close-btn"
              onClick={() => setMatchModalOpen(false)}
              aria-label="Close match result modal"
            >
              <X size={18} />
            </button>
            <h3 id="record-match-title" className="modal-title">Record Match Result</h3>
            <form onSubmit={handleAddMatchSubmit} className="modal-form">
              <div>
                <label>Round *</label>
                <input
                  type="number"
                  value={matchForm.round}
                  onChange={(e) => setMatchForm({ ...matchForm, round: e.target.value })}
                  min="1"
                  required
                />
              </div>
              <div>
                <label>White Player *</label>
                <select
                  value={matchForm.white}
                  onChange={(e) => setMatchForm({ ...matchForm, white: e.target.value })}
                  style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                  required
                >
                  <option value="">-- Select White Player --</option>
                  {(tournament.playersList || []).map(p => (
                    <option key={p.name} value={p.name}>{p.name} ({p.rating || 1500})</option>
                  ))}
                </select>
              </div>
              <div>
                <label>Black Player *</label>
                <select
                  value={matchForm.black}
                  onChange={(e) => setMatchForm({ ...matchForm, black: e.target.value })}
                  style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                  required
                >
                  <option value="">-- Select Black Player --</option>
                  <option value="BYE">BYE (Free Win)</option>
                  {(tournament.playersList || []).map(p => (
                    <option key={p.name} value={p.name}>{p.name} ({p.rating || 1500})</option>
                  ))}
                </select>
              </div>
              <div>
                <label>Result *</label>
                <select
                  value={matchForm.result}
                  onChange={(e) => setMatchForm({ ...matchForm, result: e.target.value })}
                >
                  {isSwissFormat ? SWISS_RESULT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  )) : (
                    <>
                      <option value="1-0">1 - 0 (White Wins)</option>
                      <option value="0-1">0 - 1 (Black Wins)</option>
                      <option value="1/2-1/2">½ - ½ (Draw)</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label>Scheduled Match Time (Optional)</label>
                <input
                  type="text"
                  value={matchForm.matchTime || ""}
                  onChange={(e) => setMatchForm({ ...matchForm, matchTime: e.target.value })}
                  placeholder="e.g. Tomorrow 8:00 PM, or Sept 15, 18:30"
                  style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                />
              </div>
              <div className="modal-btn-row">
                <button type="button" className="btn-secondary" onClick={() => setMatchModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save Result
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- EDIT TOURNAMENT DETAILS MODAL --- */}
      {editModalOpen && (
        <div className="modal-overlay" role="presentation" onClick={() => setEditModalOpen(false)}>
          <div className="modal-card edit-tournament-modal" role="dialog" aria-modal="true" aria-labelledby="edit-tournament-title" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "620px" }}>
            <button
              className="modal-close-btn"
              onClick={() => setEditModalOpen(false)}
              aria-label="Close edit tournament modal"
            >
              <X size={18} />
            </button>
            <h3 id="edit-tournament-title" className="modal-title" style={{ color: "#f3c144" }}>⚙️ Manage Tournament Information</h3>
            <p style={{ color: "#b5afa1", fontSize: "0.84rem", marginTop: "-8px", marginBottom: "18px" }}>
              Configure tournament schedule, match timings, format, status, and campus location.
            </p>

            <form onSubmit={handleEditTournamentSubmit} className="modal-form">
              <div>
                <label>Tournament Title *</label>
                <input
                  type="text"
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                  placeholder="e.g. ZC Annual Rapid Championship 2026"
                  required
                />
              </div>

              <div className="modal-grid-2">
                <div>
                  <label>Tournament Type / Format *</label>
                  <select
                    value={editForm.type}
                    onChange={(e) => setEditForm({ ...editForm, type: e.target.value })}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                  >
                    <option value="Swiss">Swiss System</option>
                    <option value="Single Elimination">Single Elimination (Knockout)</option>
                    <option value="Double Elimination">Double Elimination</option>
                  </select>
                </div>
                <div>
                  <label>Tournament Status *</label>
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                  >
                    <option value="Upcoming">Upcoming (Registration Open)</option>
                    <option value="Ongoing">Ongoing (Tournament Live)</option>
                    <option value="Completed">Completed (Finished)</option>
                  </select>
                </div>
              </div>

              {/* Only a knockout has a final, so only a knockout is asked how long it is. */}
              {String(editForm.type || "").toLowerCase().includes("elimination") && (
                <div>
                  <label>Final length</label>
                  <select
                    value={String(editForm.finalBestOf || 2)}
                    onChange={(e) => setEditForm({ ...editForm, finalBestOf: Number(e.target.value) })}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                  >
                    <option value="2">Best of 2 (the club's standard match)</option>
                    <option value="3">Best of 3 (first to 2)</option>
                    <option value="5">Best of 5 (first to 3)</option>
                    <option value="7">Best of 7 (first to 4)</option>
                    <option value="9">Best of 9 (first to 5)</option>
                  </select>
                  <p style={{ color: "#8d8577", fontSize: "0.76rem", margin: "6px 0 0" }}>
                    Every other round stays two games. A level final goes to Armageddon, the same as a 1-1 match.
                  </p>
                </div>
              )}

              <div className="modal-grid-2">
                <div>
                  <label>Start Date *</label>
                  <input
                    type="date"
                    value={editForm.startDate}
                    onChange={(e) => setEditForm({ ...editForm, startDate: e.target.value })}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                    required
                  />
                </div>
                <div>
                  <label>End Date (Optional)</label>
                  <input
                    type="date"
                    value={editForm.endDate}
                    onChange={(e) => setEditForm({ ...editForm, endDate: e.target.value })}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                  />
                </div>
              </div>

              <div className="modal-grid-2">
                <div>
                  <label>⏱️ Clock &amp; Time Control *</label>
                  {/* Quick Time Preset Buttons */}
                  <div style={{ display: "flex", gap: "6px", margin: "5px 0", flexWrap: "wrap" }}>
                    {["3 min Blitz", "3+2 Blitz", "5 min Blitz", "5+3 Blitz", "10 min Rapid", "10+2 Rapid", "15+10 Classical"].map((tPreset) => (
                      <button
                        key={tPreset}
                        type="button"
                        onClick={() => setEditForm({ ...editForm, time: tPreset })}
                        style={{
                          background: editForm.time === tPreset ? "#f3c144" : "rgba(243, 193, 68, 0.12)",
                          color: editForm.time === tPreset ? "#15120c" : "#f3c144",
                          border: "1px solid rgba(243, 193, 68, 0.3)",
                          borderRadius: "10px",
                          padding: "2px 7px",
                          fontSize: "0.72rem",
                          fontWeight: "700",
                          cursor: "pointer"
                        }}
                      >
                        {tPreset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={editForm.time}
                    onChange={(e) => setEditForm({ ...editForm, time: e.target.value })}
                    placeholder="e.g. 10 min Rapid, 5+3 Blitz, 3+2 Blitz"
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%" }}
                    required
                  />
                </div>
                <div>
                  <label>Location / Venue *</label>
                  <input
                    type="text"
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                    placeholder="e.g. Academic Building Lounge 2"
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px", borderRadius: "8px", width: "100%", marginTop: "5px" }}
                    required
                  />
                </div>
              </div>

              <div className="modal-grid-2">
                <div>
                  <label>Total Planned Rounds</label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={editForm.rounds}
                    onChange={(e) => setEditForm({ ...editForm, rounds: Number(e.target.value) })}
                    placeholder="5"
                  />
                </div>
              </div>

              {editForm.type?.toLowerCase().includes("swiss") && (
                <div style={{ marginTop: "14px" }}>
                  <label style={{ display: "block", marginBottom: "6px" }}>Swiss tie-break order (publish before Round 1)</label>
                  <p style={{ margin: "0 0 8px", color: "#a89f91", fontSize: "0.78rem" }}>
                    FIDE requires the event regulations to state the order. Unselected criteria are skipped; unresolved ties remain tied for the arbiter to resolve under the published rules.
                  </p>
                  {[0, 1, 2, 3, 4, 5].map((position) => {
                    const choices = [...TIEBREAK_CHOICES, ...TIEBREAK_CHOICES_RATED];
                    const currentOrder = editForm.tieBreakOrder || [];
                    return (
                      <div key={`tiebreak-${position}`} style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                        <span style={{ minWidth: "52px", color: "#c8bda8", fontSize: "0.82rem" }}>{position + 1}.</span>
                        <select
                          aria-label={`Tie-break criterion ${position + 1}`}
                          value={currentOrder[position] || ""}
                          onChange={(event) => {
                            const next = [...currentOrder];
                            next[position] = event.target.value;
                            setEditForm({ ...editForm, tieBreakOrder: next.filter(Boolean).filter((value, index, all) => all.indexOf(value) === index) });
                          }}
                          style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "7px", borderRadius: "7px", flex: 1 }}
                        >
                          <option value="">No further tie-break</option>
                          {choices.filter(([value]) => !currentOrder.includes(value) || currentOrder[position] === value).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                  {/* C.07 Article 10: the rating tie-breaks may only be used when the
                      regulations, published before the start, say where a rating comes
                      from and what happens to a player who has none. */}
                  <div style={{ marginTop: "12px", paddingTop: "10px", borderTop: "1px solid #2b2820" }}>
                    <label style={{ display: "block", marginBottom: "4px" }}>
                      Ratings for the rating tie-breaks
                    </label>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <select
                        aria-label="Rating source"
                        value={editForm.ratingSource?.source || "chesscom"}
                        disabled={hasRoundOneBeenDrawn}
                        onChange={(e) => setEditForm({ ...editForm, ratingSource: { ...editForm.ratingSource, source: e.target.value } })}
                        style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "7px", borderRadius: "7px", flex: "1 1 190px" }}
                      >
                        <option value="chesscom">Chess.com rating</option>
                        <option value="fide">FIDE rating from the member profile</option>
                        <option value="club">The club rating</option>
                        <option value="fixed">A fixed number for everyone</option>
                      </select>
                      {(editForm.ratingSource?.source || "chesscom") === "chesscom" && (
                        <select
                          aria-label="Chess.com time control"
                          value={editForm.ratingSource?.timeControl || "blitz"}
                          disabled={hasRoundOneBeenDrawn}
                          onChange={(e) => setEditForm({ ...editForm, ratingSource: { ...editForm.ratingSource, timeControl: e.target.value } })}
                          style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "7px", borderRadius: "7px", flex: "0 1 130px" }}
                        >
                          <option value="rapid">Rapid</option>
                          <option value="blitz">Blitz</option>
                          <option value="bullet">Bullet</option>
                        </select>
                      )}
                      <input
                        type="number"
                        min="1"
                        max="3000"
                        aria-label="Fallback rating"
                        value={editForm.ratingSource?.fallback ?? ""}
                        disabled={hasRoundOneBeenDrawn}
                        onChange={(e) => setEditForm({ ...editForm, ratingSource: { ...editForm.ratingSource, fallback: e.target.value } })}
                        placeholder="Fallback rating"
                        style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "7px", borderRadius: "7px", flex: "0 1 130px" }}
                      />
                    </div>
                    <p style={{ margin: "6px 0 0", color: "#a89f91", fontSize: "0.76rem" }}>
                      A player with nothing in the chosen source falls back to the fixed number, so the rating tie-breaks (ARO, TPR, PTP, APRO, APPO, Rating) always have a value. The same figure is used for the pairing estimate.
                      {hasRoundOneBeenDrawn ? " Round 1 has been drawn, so this is now locked." : " Published before Round 1 and fixed after that."}
                    </p>
                  </div>
                </div>
              )}

              {/* Who is organising: the OC members a player should go to. Set here, in the
                  form that already edits the tournament, rather than on a screen of its own. */}
              <div style={{ marginTop: "14px" }}>
                <label style={{ display: "block", marginBottom: "6px" }}>Organisers (the OC members to ask for help)</label>
                <p style={{ margin: "0 0 8px", color: "#a89f91", fontSize: "0.78rem" }}>
                  Shown on the tournament page with their photo, name and role. Clicking one opens their profile.
                </p>
                {(editForm.organisers || []).map((person, index) => {
                                    const pickedLabel = person.name || person.email || "";
                  const personKey = String(person.memberId || person.email || "").toLowerCase();
                  const query = organiserQuery[index] !== undefined ? organiserQuery[index] : pickedLabel;
                  const needle = String(query || "").trim().toLowerCase();
                  const alreadyPicked = Boolean(personKey) && query === pickedLabel;
                  const takenElsewhere = (editForm.organisers || [])
                    .filter((_, i) => i !== index)
                    .flatMap((other) => [String(other.memberId || "").toLowerCase(), String(other.email || "").toLowerCase()])
                    .filter(Boolean);
                  const matches = needle && !alreadyPicked
                    ? (dbUsers || []).filter((member) => {
                        const id = String(member._id || "").toLowerCase();
                        const email = String(member.email || "").toLowerCase();
                        if (!id && !email) return false;
                        if (takenElsewhere.includes(id) || (email && takenElsewhere.includes(email))) return false;
                        return String(member.name || "").toLowerCase().includes(needle) || email.includes(needle);
                      }).slice(0, 6)
                    : [];
                  const pick = (member) => {
                    const next = [...(editForm.organisers || [])];
                    next[index] = { ...next[index], email: String(member.email || "").toLowerCase(), memberId: String(member._id || ""), name: member.name || member.email || "" };
                    setEditForm({ ...editForm, organisers: next });
                    setOrganiserQuery({ ...organiserQuery, [index]: member.name || member.email || "" });
                  };
                  return (
                    <div key={`organiser-${index}`} style={{ display: "flex", gap: "8px", alignItems: "flex-start", marginBottom: "8px", flexWrap: "wrap" }}>
                      <div style={{ position: "relative", flex: "1 1 200px" }}>
                        <input
                          aria-label={`Organiser ${index + 1} search`}
                          value={query}
                          onChange={(event) => {
                            const value = event.target.value;
                            setOrganiserQuery({ ...organiserQuery, [index]: value });
                            const next = [...(editForm.organisers || [])];
                            const typed = value.trim().toLowerCase();
                            const stillPicked = personKey && (typed === String(person.name || "").toLowerCase() || typed === String(person.email || "").toLowerCase());
                            if (!stillPicked) next[index] = { ...next[index], email: "", memberId: "", name: "" };
                            setEditForm({ ...editForm, organisers: next });
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && matches.length > 0) {
                              event.preventDefault();
                              pick(matches[0]);
                            }
                          }}
                          placeholder="Search a member by name"
                          style={{ background: "#15120c", color: "#fff", border: `1px solid ${personKey ? "rgba(243,193,68,0.55)" : "#36332b"}`, padding: "7px", borderRadius: "7px", width: "100%" }}
                        />
                        {matches.length > 0 && (
                          <div style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "#1b170f", border: "1px solid #36332b", borderRadius: "7px", zIndex: 20, overflow: "hidden", boxShadow: "0 10px 24px rgba(0,0,0,0.5)" }}>
                            {matches.map((member) => (
                              <button
                                key={member._id || member.email}
                                type="button"
                                onClick={() => pick(member)}
                                style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", color: "#fff", border: "none", borderBottom: "1px solid rgba(255,255,255,0.06)", padding: "8px 10px", cursor: "pointer", fontSize: "0.85rem" }}
                              >
                                {member.name || member.email}
                                {member.name && member.email && <span style={{ color: "#a89f91", fontSize: "0.72rem" }}> · {member.email}</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <input
                        aria-label={`Organiser ${index + 1} role`}
                        value={person.role || ""}
                        onChange={(event) => {
                          const next = [...(editForm.organisers || [])];
                          next[index] = { ...next[index], role: event.target.value };
                          setEditForm({ ...editForm, organisers: next });
                        }}
                        placeholder="Role, e.g. Tournament Director"
                        style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "7px", borderRadius: "7px", flex: "1 1 180px" }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setEditForm({ ...editForm, organisers: (editForm.organisers || []).filter((_, i) => i !== index) });
                          setOrganiserQuery({});
                        }}
                        style={{ background: "transparent", color: "#f87171", border: "1px solid #f87171", borderRadius: "7px", padding: "6px 10px", cursor: "pointer", fontSize: "0.75rem", fontWeight: "800" }}
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setEditForm({ ...editForm, organisers: [...(editForm.organisers || []), { email: "", role: "", name: "" }] });
                    setOrganiserQuery({});
                  }}
                  style={{ background: "transparent", color: "#f3c144", border: "1px dashed rgba(243,193,68,0.5)", borderRadius: "7px", padding: "6px 12px", cursor: "pointer", fontSize: "0.78rem", fontWeight: "800" }}
                >
                  + Add organiser
                </button>
              </div>

              <div>
                <label>Description &amp; Rules</label>
                <textarea
                  rows="3"
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  placeholder="Tournament guidelines, time controls, and eligibility details..."
                  style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "10px", borderRadius: "8px", width: "100%", fontFamily: "inherit" }}
                ></textarea>
              </div>

              <div>
                <label style={{ display: "block", marginBottom: "6px", color: "#f3c144", fontWeight: "700" }}>
                  📷 Tournament Photo / Podium Celebration (Visible in History)
                </label>
                {editForm.image || editForm.imageUrl ? (
                  <div style={{ position: "relative", marginBottom: "10px" }}>
                    <img loading="lazy" decoding="async"
                      src={editForm.image || editForm.imageUrl}
                      alt="Tournament Cover"
                      style={{ width: "100%", maxHeight: "180px", objectFit: "cover", borderRadius: "10px", border: "1.5px solid #f3c144" }}
                    />
                    <button
                      type="button"
                      onClick={() => setEditForm(prev => ({ ...prev, image: "", imageUrl: "", imageRemoved: true }))}
                      style={{ position: "absolute", top: "8px", right: "8px", background: "rgba(0,0,0,0.8)", color: "#f87171", border: "1px solid #f87171", borderRadius: "6px", padding: "4px 10px", cursor: "pointer", fontSize: "0.75rem", fontWeight: "800" }}
                    >
                      ✕ Remove Photo
                    </button>
                  </div>
                ) : (
                  <div style={{ border: "2px dashed rgba(243, 193, 68, 0.35)", borderRadius: "10px", padding: "16px", textAlign: "center", background: "rgba(243, 193, 68, 0.04)" }}>
                    <p style={{ margin: "0 0 8px", color: "#bab19c", fontSize: "0.85rem" }}>
                      Upload event poster, trophy celebration, or podium champions photo.
                    </p>
                    <label style={{ display: "inline-block", background: "rgba(243, 193, 68, 0.15)", color: "#f3c144", border: "1px solid rgba(243, 193, 68, 0.4)", borderRadius: "8px", padding: "6px 16px", cursor: "pointer", fontSize: "0.85rem", fontWeight: "800" }}>
                      Choose Photo File
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: "none" }}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            try {
                              const compressed = await compressImage(file, 900, 600, 0.8);
                              setEditForm(prev => ({ ...prev, image: compressed }));
                            } catch (err) {
                              notify("Failed to process image: " + err.message, "error");
                            }
                          }
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="modal-btn-row">
                <button type="button" className="btn-secondary" onClick={() => setEditModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ background: "linear-gradient(135deg, #f3c144, #d4a32a)", color: "#15120c", fontWeight: "800" }}>
                  💾 Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- VISUAL MATCH SCHEDULE MODAL --- */}
      {scheduleModalOpen && (
        <div className="modal-overlay" role="presentation" onClick={() => setScheduleModalOpen(false)}>
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="schedule-match-title" style={{ maxWidth: "520px", maxHeight: "90vh", overflowY: "auto", background: "#1b1710", border: "1px solid rgba(243, 193, 68, 0.35)", borderRadius: "16px", padding: "24px", boxShadow: "0 20px 50px rgba(0,0,0,0.8)" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px", borderBottom: "1px solid #36332b", paddingBottom: "12px" }}>
              <div>
                <h3 style={{ margin: 0, color: "#f3c144", fontSize: "1.25rem", fontWeight: "800", display: "flex", alignItems: "center", gap: "8px" }}>
                  <span id="schedule-match-title">🕒 Set Match Schedule</span>
                </h3>
                {schedulingMatchData.white && schedulingMatchData.black && (
                  <span style={{ fontSize: "0.82rem", color: "#bab19c", marginTop: "4px", display: "block" }}>
                    ⚔️ <strong>{schedulingMatchData.white}</strong> vs <strong>{schedulingMatchData.black}</strong>
                  </span>
                )}
              </div>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setScheduleModalOpen(false)}
                aria-label="Close schedule modal"
              >
                <X size={18} />
              </button>
            </div>

            {/* Success Banner */}
            {scheduleSuccessMessage && (
              <div style={{ background: "rgba(46, 204, 113, 0.15)", border: "1px solid #2ecc71", borderRadius: "8px", padding: "10px 14px", marginBottom: "14px", color: "#2ecc71", fontSize: "0.85rem", fontWeight: "700", display: "flex", alignItems: "center", gap: "8px" }}>
                <span>✓</span>
                <span>{scheduleSuccessMessage}</span>
              </div>
            )}

            {/* MUTUAL FREE TIME & NEAR-OVERLAP SUGGESTIONS */}
            {(() => {
              const pAvailMap = tournament?.playersAvailability || {};
              const whiteKey = schedulingMatchData.white ? schedulingMatchData.white.trim() : "";
              const blackKey = schedulingMatchData.black ? schedulingMatchData.black.trim() : "";
              const whiteAvail = pAvailMap[whiteKey] || pAvailMap[whiteKey.toLowerCase()] || [];
              const blackAvail = pAvailMap[blackKey] || pAvailMap[blackKey.toLowerCase()] || [];

              if (!whiteKey || !blackKey || whiteKey === "BYE" || blackKey === "BYE" || whiteKey === "TBD" || blackKey === "TBD") {
                return null;
              }

              const commonSlots = findCommonFreeSlots(whiteAvail, blackAvail);
              const nearSlots = findNearOverlapSlots(whiteAvail, blackAvail);

              return (
                <div style={{ background: commonSlots.length > 0 ? "rgba(243, 193, 68, 0.08)" : (nearSlots.length > 0 ? "rgba(52, 152, 219, 0.08)" : "rgba(255, 255, 255, 0.03)"), border: `1px solid ${commonSlots.length > 0 ? "rgba(243, 193, 68, 0.35)" : (nearSlots.length > 0 ? "rgba(52, 152, 219, 0.3)" : "rgba(255, 255, 255, 0.08)")}`, borderRadius: "12px", padding: "14px", marginBottom: "16px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "6px" }}>
                    <span style={{ fontSize: "0.82rem", color: commonSlots.length > 0 ? "#f3c144" : (nearSlots.length > 0 ? "#5dade2" : "#bab19c"), fontWeight: "800", display: "flex", alignItems: "center", gap: "6px" }}>
                      🤝 Mutual Free Hours ({whiteKey.split(" ")[0]} &amp; {blackKey.split(" ")[0]}):
                    </span>
                    <span style={{ fontSize: "0.72rem", color: commonSlots.length > 0 ? "#2ecc71" : (nearSlots.length > 0 ? "#5dade2" : "#888"), fontWeight: "700", background: "rgba(0,0,0,0.3)", padding: "2px 8px", borderRadius: "10px" }}>
                      {commonSlots.length > 0
                        ? `✓ ${commonSlots.length} Direct Window${commonSlots.length === 1 ? "" : "s"}`
                        : (nearSlots.length > 0 ? `⚡ ${nearSlots.length} Adjacent / Near Slots` : "No Overlap Registered")}
                    </span>
                  </div>

                  {/* 1. Direct Overlapping Free Windows */}
                  {commonSlots.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "6px" }}>
                      {commonSlots.map((cs, idx) => {
                        const h24 = Math.floor(cs.fromMinutes / 60);
                        const m24 = cs.fromMinutes % 60;
                        const timeVal = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
                        const dateVal = getNextDateForDay(cs.day, tournament?.startDate);
                        const isSelected = schedulingMatchData.time === timeVal && schedulingMatchData.date === dateVal;
                        const isNearest = idx === 0;

                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setSchedulingMatchData(prev => ({
                                ...prev,
                                date: dateVal,
                                time: timeVal
                              }));
                            }}
                            style={{
                              background: isSelected ? "#f3c144" : (isNearest ? "rgba(243, 193, 68, 0.15)" : "rgba(0, 0, 0, 0.4)"),
                              color: isSelected ? "#15120c" : "#fff",
                              border: `1px solid ${isSelected ? "#f3c144" : (isNearest ? "#d4a32a" : "rgba(243, 193, 68, 0.3)")}`,
                              padding: "8px 12px",
                              borderRadius: "8px",
                              fontSize: "0.8rem",
                              fontWeight: "700",
                              textAlign: "left",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              cursor: "pointer",
                              transition: "all 0.15s ease"
                            }}
                          >
                            <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                              {isNearest && <span style={{ background: isSelected ? "#15120c" : "#f3c144", color: isSelected ? "#f3c144" : "#15120c", padding: "1px 5px", borderRadius: "4px", fontSize: "0.68rem", fontWeight: "900" }}>⭐ Nearest</span>}
                              <span>📅 {cs.day}: {cs.from} – {cs.to}</span>
                            </span>
                            <span style={{ fontSize: "0.72rem", opacity: 0.9, background: isSelected ? "rgba(0,0,0,0.2)" : "rgba(243, 193, 68, 0.15)", color: isSelected ? "#15120c" : "#f3c144", padding: "2px 8px", borderRadius: "4px" }}>
                              {cs.durationLabel} window • 1-Click Apply
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* 2. Adjacent / Transition Free Slots (When no direct overlap) */}
                  {commonSlots.length === 0 && nearSlots.length > 0 && (
                    <div style={{ marginTop: "6px" }}>
                      <p style={{ margin: "0 0 8px", fontSize: "0.75rem", color: "#d5dbdb" }}>
                        🔍 <strong>Adjacent Free Slots Detected:</strong> Opponents have back-to-back free periods. You can schedule at the boundary transition time:
                      </p>
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {nearSlots.map((ns, idx) => {
                          const h24 = Math.floor(ns.targetMinutes / 60);
                          const m24 = ns.targetMinutes % 60;
                          const timeVal = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
                          const dateVal = getNextDateForDay(ns.day, tournament?.startDate);
                          const isSelected = schedulingMatchData.time === timeVal && schedulingMatchData.date === dateVal;

                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                setSchedulingMatchData(prev => ({
                                  ...prev,
                                  date: dateVal,
                                  time: timeVal
                                }));
                              }}
                              style={{
                                background: isSelected ? "#5dade2" : "rgba(0, 0, 0, 0.4)",
                                color: isSelected ? "#15120c" : "#fff",
                                border: `1px solid ${isSelected ? "#5dade2" : "rgba(93, 173, 226, 0.35)"}`,
                                padding: "8px 12px",
                                borderRadius: "8px",
                                fontSize: "0.8rem",
                                fontWeight: "700",
                                textAlign: "left",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                cursor: "pointer"
                              }}
                            >
                              <span>📅 {ns.day} at {ns.time}</span>
                              <span style={{ fontSize: "0.72rem", background: isSelected ? "rgba(0,0,0,0.2)" : "rgba(93, 173, 226, 0.15)", color: isSelected ? "#15120c" : "#5dade2", padding: "2px 8px", borderRadius: "4px" }}>
                                {ns.gapLabel} • Apply
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 3. Universal Campus Activity Breaks (12:00 PM Breaks & 4:00 PM After-Hours) */}
                  {commonSlots.length === 0 && (
                    <div style={{ marginTop: nearSlots.length > 0 ? "10px" : "4px", borderTop: nearSlots.length > 0 ? "1px solid rgba(255,255,255,0.08)" : "none", paddingTop: nearSlots.length > 0 ? "8px" : "0" }}>
                      <span style={{ fontSize: "0.74rem", color: "#bab19c", fontWeight: "700", display: "block", marginBottom: "6px" }}>
                        ⚡ Universal Campus Hours (12:00 PM Activity Breaks &amp; 4:00 PM After-Hours):
                      </span>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))", gap: "6px" }}>
                        {UNIVERSAL_CAMPUS_SLOTS.map((bSlot, bIdx) => {
                          const dateVal = getNextDateForDay(bSlot.day, tournament?.startDate);
                          const isSelected = schedulingMatchData.time === bSlot.time && schedulingMatchData.date === dateVal;
                          return (
                            <button
                              key={bIdx}
                              type="button"
                              onClick={() => {
                                setSchedulingMatchData(prev => ({
                                  ...prev,
                                  date: dateVal,
                                  time: bSlot.time
                                }));
                              }}
                              style={{
                                background: isSelected ? "#f3c144" : "rgba(255, 255, 255, 0.06)",
                                color: isSelected ? "#15120c" : "#ddd",
                                border: `1px solid ${isSelected ? "#f3c144" : "rgba(243, 193, 68, 0.25)"}`,
                                padding: "6px 8px",
                                borderRadius: "6px",
                                fontSize: "0.73rem",
                                fontWeight: "700",
                                textAlign: "left",
                                cursor: "pointer",
                                transition: "all 0.15s ease"
                              }}
                            >
                              🏛️ {bSlot.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Quick Date Presets */}
            <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "10px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.75rem", color: "#bab19c", fontWeight: "700" }}>📅 Quick Date:</span>
              {[
                { label: "Today", val: new Date().toISOString().split("T")[0] },
                { label: "Tomorrow", val: new Date(Date.now() + 86400000).toISOString().split("T")[0] },
                ...(tournament?.startDate ? [{ label: `Tournament (${tournament.startDate})`, val: tournament.startDate }] : [])
              ].map((d, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSchedulingMatchData({ ...schedulingMatchData, date: d.val })}
                  style={{
                    background: schedulingMatchData.date === d.val ? "#f3c144" : "rgba(255, 255, 255, 0.08)",
                    color: schedulingMatchData.date === d.val ? "#15120c" : "#ddd",
                    border: "1px solid rgba(243, 193, 68, 0.25)",
                    padding: "3px 9px",
                    borderRadius: "10px",
                    fontSize: "0.74rem",
                    fontWeight: "700",
                    cursor: "pointer"
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>

            {/* Quick Time Presets */}
            <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "14px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.75rem", color: "#bab19c", fontWeight: "700" }}>🕒 Quick Time:</span>
              {["10:00", "11:30", "12:00", "13:00", "14:30", "16:00", "17:00", "19:00"].map((tStr) => {
                const h = parseInt(tStr.split(":")[0], 10);
                const m = tStr.split(":")[1];
                const ampm = h >= 12 ? "PM" : "AM";
                const dispH = h > 12 ? h - 12 : (h === 0 ? 12 : h);
                const label = `${dispH}:${m} ${ampm}`;
                return (
                  <button
                    key={tStr}
                    type="button"
                    onClick={() => setSchedulingMatchData({ ...schedulingMatchData, time: tStr })}
                    style={{
                      background: schedulingMatchData.time === tStr ? "#f3c144" : "rgba(243, 193, 68, 0.12)",
                      color: schedulingMatchData.time === tStr ? "#15120c" : "#f3c144",
                      border: "1px solid rgba(243, 193, 68, 0.3)",
                      padding: "3px 8px",
                      borderRadius: "10px",
                      fontSize: "0.74rem",
                      fontWeight: "700",
                      cursor: "pointer"
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Native Visual Date & Time Pickers */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "14px" }}>
              <div>
                <label style={{ fontSize: "0.75rem", color: "#8c867a", display: "block", marginBottom: "4px", fontWeight: "600" }}>
                  Pick Date:
                </label>
                <input
                  type="date"
                  value={schedulingMatchData.date}
                  onChange={(e) => setSchedulingMatchData({ ...schedulingMatchData, date: e.target.value })}
                  style={{ width: "100%", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px 10px", borderRadius: "6px", fontSize: "0.88rem", outline: "none", boxSizing: "border-box" }}
                />
              </div>
              <div>
                <label style={{ fontSize: "0.75rem", color: "#8c867a", display: "block", marginBottom: "4px", fontWeight: "600" }}>
                  Pick Time:
                </label>
                <input
                  type="time"
                  value={schedulingMatchData.time}
                  onChange={(e) => setSchedulingMatchData({ ...schedulingMatchData, time: e.target.value })}
                  style={{ width: "100%", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px 10px", borderRadius: "6px", fontSize: "0.88rem", outline: "none", boxSizing: "border-box" }}
                />
              </div>
            </div>

            {/* Live Preview Pill */}
            <div style={{ background: "rgba(0,0,0,0.3)", padding: "10px 14px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.06)", display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <span style={{ fontSize: "0.78rem", color: "#8c867a" }}>Selected Schedule:</span>
              <strong style={{ color: "#f3c144", fontSize: "0.95rem" }}>
                📅 {formatPickerToSchedule(schedulingMatchData.date, schedulingMatchData.time) || "Pick date and time"}
              </strong>
            </div>

            {/* 👑 MANAGER / ARBITER OFFICIAL OVERRIDE SECTION */}
            {isStaff && (
              <div style={{ background: "linear-gradient(135deg, rgba(243, 193, 68, 0.1), rgba(212, 163, 42, 0.05))", border: "1px solid rgba(243, 193, 68, 0.4)", borderRadius: "10px", padding: "14px", marginBottom: "16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                  <span style={{ fontSize: "1.1rem" }}>👑</span>
                  <div>
                    <h4 style={{ margin: 0, color: "#f3c144", fontSize: "0.88rem", fontWeight: "800" }}>
                      Arbiter / Manager Official Schedule Assignment
                    </h4>
                    <span style={{ fontSize: "0.72rem", color: "#bab19c" }}>
                      Set the official match schedule manually and automatically notify both competitors.
                    </span>
                  </div>
                </div>

                <div style={{ marginTop: "8px" }}>
                  <input
                    type="text"
                    placeholder="Arbiter instructions (e.g. Round deadline, play in Lounge Board 1)..."
                    value={arbiterNote}
                    onChange={(e) => setArbiterNote(e.target.value)}
                    style={{
                      width: "100%",
                      background: "#15120c",
                      border: "1px solid rgba(243, 193, 68, 0.3)",
                      color: "#fff",
                      borderRadius: "6px",
                      padding: "8px 10px",
                      fontSize: "0.8rem",
                      boxSizing: "border-box",
                      marginBottom: "10px"
                    }}
                  />

                  <button
                    type="button"
                    disabled={isSubmittingSchedule}
                    onClick={() => handleDispatchScheduleNotice(true)}
                    style={{
                      width: "100%",
                      background: "linear-gradient(135deg, #f3c144, #d4a32a)",
                      color: "#15120c",
                      border: "none",
                      padding: "9px 16px",
                      borderRadius: "6px",
                      fontWeight: "800",
                      fontSize: "0.84rem",
                      cursor: "pointer",
                      boxShadow: "0 4px 15px rgba(243, 193, 68, 0.3)"
                    }}
                  >
                    {isSubmittingSchedule ? "⏳ Dispatching Arbiter Order..." : "👑 Set Official Arbiter Order & Alert Both Players"}
                  </button>
                </div>
              </div>
            )}

            {/* ACTION BUTTONS */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", borderTop: "1px solid #36332b", paddingTop: "14px" }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setScheduleModalOpen(false)}
                style={{ padding: "8px 16px", borderRadius: "6px" }}
              >
                Cancel
              </button>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {/* 15-Minute Match Reminder button */}
                <button
                  type="button"
                  disabled={isSubmittingSchedule}
                  onClick={handleSend15MinReminder}
                  style={{
                    background: "rgba(243, 193, 68, 0.15)",
                    border: "1px solid #f3c144",
                    color: "#f3c144",
                    padding: "8px 14px",
                    borderRadius: "6px",
                    fontWeight: "700",
                    fontSize: "0.82rem",
                    cursor: "pointer"
                  }}
                  title="Send 15-minute countdown alert and rules reminder to both players"
                >
                  ⏰ Alert 15-Min Reminder
                </button>

                {/* Competitor proposal button */}
                <button
                  type="button"
                  disabled={isSubmittingSchedule}
                  onClick={() => handleDispatchScheduleNotice(false)}
                  style={{
                    background: "rgba(52, 152, 219, 0.15)",
                    border: "1px solid #3498db",
                    color: "#5dade2",
                    padding: "8px 14px",
                    borderRadius: "6px",
                    fontWeight: "700",
                    fontSize: "0.82rem",
                    cursor: "pointer"
                  }}
                >
                  {isSubmittingSchedule ? "⏳ Dispatching..." : "📨 Propose & Alert Opponent"}
                </button>

                <button
                  type="button"
                  className="btn-primary"
                  onClick={async () => {
                    const formatted = formatPickerToSchedule(schedulingMatchData.date, schedulingMatchData.time);
                    if (!formatted) {
                      notify("Please select a date first.", "warning");
                      return;
                    }
                    await handleUpdateMatch(schedulingMatchData.matchId, { matchTime: formatted });
                    setScheduleModalOpen(false);
                  }}
                  style={{ padding: "8px 16px", borderRadius: "6px", fontWeight: "800", fontSize: "0.82rem" }}
                >
                  💾 Save &amp; Sync Calendar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --- CELEBRATION MODAL --- */}
      <WinnerCelebrationModal
        isOpen={celebrationModalOpen}
        onClose={() => setCelebrationModalOpen(false)}
        tournamentTitle={tournament?.title}
        tournamentType={tournament?.type}
        winner={podiumP1}
        runnerUp={podiumP2}
        thirdPlace={podiumP3}
        customAvatars={tournament?.playerAvatars}
        isCompletedStatus={tournament?.status === "Completed"}
        isStaff={isStaff}
        onMarkCompleted={() => handleUpdateTournamentStatus("Completed")}
      />
      {/* Interactive Player Profile Modal */}
      {selectedPlayerModal && (
        <div className="player-modal-overlay" role="presentation" onClick={() => setSelectedPlayerModal(null)}>
          <div className="player-modal-card glass-panel" role="dialog" aria-modal="true" aria-labelledby="player-profile-title" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close-btn" onClick={() => setSelectedPlayerModal(null)} aria-label="Close player profile modal">
              <X size={18} />
            </button>

            <div className="player-modal-header">
              <h2 id="player-profile-title" className="sr-only">Player profile</h2>
              <div className="player-modal-avatar-box">
                <img loading="lazy" decoding="async"
                  src={selectedPlayerModal.avatar}
                  alt={selectedPlayerModal.name}
                  className="player-modal-avatar"
                  onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                />
                <span className="player-modal-status-dot" title="Active Competitor"></span>
              </div>
              <div className="player-modal-identity">
                <h3 className="player-modal-name">{selectedPlayerModal.name}</h3>
                {selectedPlayerModal.chessTitle && (
                  <span className="player-modal-tag">{selectedPlayerModal.chessTitle}</span>
                )}
                <p className="player-modal-major">{selectedPlayerModal.major} • {selectedPlayerModal.batch}</p>
              </div>
            </div>

            <div className="player-modal-stats-grid">
              <div className="player-stat-card">
                <span className="stat-label">Rating</span>
                <span className="stat-val">{selectedPlayerModal.rating}</span>
              </div>
              {selectedPlayerModal.standing ? (
                <>
                  <div className="player-stat-card">
                    <span className="stat-label">Tournament Pts</span>
                    <span className="stat-val gold">{selectedPlayerModal.standing.points} pts</span>
                  </div>
                  <div className="player-stat-card">
                    <span className="stat-label">Record</span>
                    <span className="stat-val">{selectedPlayerModal.standing.wins}W - {selectedPlayerModal.standing.draws}D - {selectedPlayerModal.standing.losses}L</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="player-stat-card">
                    <span className="stat-label">Status</span>
                    <span className="stat-val gold">In Tournament</span>
                  </div>
                  <div className="player-stat-card">
                    <span className="stat-label">Style</span>
                    <span className="stat-val">Tactical</span>
                  </div>
                </>
              )}
            </div>

            {selectedPlayerModal.favOpening && (
              <div className="player-modal-opening">
                <span className="opening-label">Favorite Opening:</span>
                <span className="opening-val">{selectedPlayerModal.favOpening}</span>
              </div>
            )}

            {/* Direct Profile Link Button */}
            <div className="player-modal-profile-action">
              <button
                type="button"
                className="player-view-profile-btn"
                onClick={() => {
                  const target = selectedPlayerModal.id
                    ? `/profile?id=${encodeURIComponent(selectedPlayerModal.id)}`
                    : selectedPlayerModal.email
                      ? `/profile?email=${encodeURIComponent(selectedPlayerModal.email)}${selectedPlayerModal.name ? `&name=${encodeURIComponent(selectedPlayerModal.name)}` : ''}`
                      : `/profile?name=${encodeURIComponent(selectedPlayerModal.name)}`;
                  setSelectedPlayerModal(null);
                  navigate(target);
                }}
              >
                <span>👤 View Full Player Profile &amp; Stats</span>
                <span className="btn-arrow">↗</span>
              </button>
            </div>

            {/* Interactive Social Actions */}
            <div className="player-modal-actions">
              <button
                className={`player-cheer-btn ${cheered ? "cheered" : ""}`}
                onClick={handleSendCheer}
              >
                <span>👏 Send Cheer</span>
                <span className="cheer-badge">{cheerCount}</span>
              </button>
            </div>

            {/* Challenge: a real game on Chess.com, recorded by the Hub sync */}
            <div className="player-challenge-box">
              <ChallengeMember
                name={selectedPlayerModal.name}
                username={
                  chessHandleByName.get(String(selectedPlayerModal.name || "").trim().toLowerCase())
                  || selectedPlayerModal.chessComUsername
                }
                compact
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
