import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import { FileText, Image as ImageIcon, X } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import { getPlayerAvatarUrl } from "../utils/api";
import { knockoutScore, scoreParts } from "../utils/knockoutScore";
import { knockoutResultOptions } from "../utils/knockoutResultOptions";
import KnockoutFinalStandings from "./KnockoutFinalStandings";
import { canDownloadExports } from "../utils/adminAccess";
import { findCommonFreeSlots, findNearOverlapSlots, getNextDateForDay, UNIVERSAL_CAMPUS_SLOTS } from "../utils/availabilityMatcher";
import { BracketSkeleton } from "./Skeleton";
import "./ChallongeBracket.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

// Fixed geometric layout constants for pixel-perfect bracket geometry
const CARD_WIDTH = 390;
const CARD_HEIGHT = 168;
const COL_GAP = 85;
const HEADER_HEIGHT = 65;
const BASE_SLOT_HEIGHT = 224;

const escapeSvgText = (value) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&apos;");

const makeDownloadName = (value) => String(value || "knockout-bracket")
  .replace(/[<>:"/\\|?*]/g, "")
  .split("")
  .filter((character) => character.charCodeAt(0) >= 32)
  .join("")
  .trim()
  .replace(/\s+/g, "-")
  .toLowerCase() || "knockout-bracket";

/**
 * Helpers for easy visual date & time picking
 */
export function extractDateForPicker(str, defaultYear = 2026) {
  if (!str || typeof str !== "string") return "";
  const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const monthMap = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
  const m = str.match(/([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i);
  if (m) {
    const mon = monthMap[m[1].substring(0, 3).toLowerCase()];
    if (mon) {
      const day = String(m[2]).padStart(2, "0");
      const year = m[3] || defaultYear;
      return `${year}-${mon}-${day}`;
    }
  }
  return "";
}

export function extractTimeForPicker(str) {
  if (!str || typeof str !== "string") return "10:00";
  const m = str.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return "10:00";
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ampm = (m[3] || "").toUpperCase();
  if (ampm === "PM" && h < 12) h += 12;
  if (ampm === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${min}`;
}

export function formatPickerToSchedule(dateStr, timeStr) {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  if (parts.length < 3) return "";
  const [, m, d] = parts;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mName = monthNames[parseInt(m, 10) - 1] || m;
  const dayNum = parseInt(d, 10);

  let formattedTime = "";
  if (timeStr) {
    const timeParts = timeStr.split(":");
    let h = parseInt(timeParts[0], 10);
    const minStr = timeParts[1] || "00";
    const ampm = h >= 12 ? "PM" : "AM";
    if (h > 12) h -= 12;
    if (h === 0) h = 12;
    formattedTime = `, ${h}:${minStr} ${ampm}`;
  }

  return `${mName} ${dayNum}${formattedTime}`;
}

/**
 * Helper function to transform raw MongoDB matches into Challonge-style Round Columns
 */
function convertDBMatchesToBracket(dbMatches = [], dbPlayers = [], tournamentWinner = null, tournamentStatus = "", onlineMeta = null, thirdPlaceMatchTime = "", thirdPlaceResult = "") {
  if (!dbMatches || dbMatches.length === 0) {
    return { upper: [], lower: [], champion: null };
  }

  const playerSeedMap = {};
  if (dbPlayers && dbPlayers.length > 0) {
    const sorted = [...dbPlayers].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    sorted.forEach((p, idx) => { playerSeedMap[p.name] = p.seed || idx + 1; });
  }

  const parseMatches = (matchesArr) => {
    return matchesArr.map((m, mIdx) => {
      const res = String(m.result || "").trim();
      const resLower = res.toLowerCase();
      // One reader for every score the bracket can hold, so a two-game match (2-0) and a
      // final played as a longer series (3-1) are read by the same rule.
      const outcome = knockoutScore(res);
      const p1Winner = Boolean(outcome && outcome.white);
      const p2Winner = Boolean(outcome && outcome.black);
      const isDraw = res === "1/2-1/2" || res === "½ - ½" || res === "Draw";

      let p1Score = "-";
      let p2Score = "-";
      if (res && res !== "Pending") {
        const numbers = scoreParts(res);
        if (resLower.includes("armageddon")) {
          // Armageddon is written after the level score it settles: the games stay 1-1 and
          // the (A) is what says who took the match.
          p1Score = p1Winner ? "1 (A)" : "1";
          p2Score = p1Winner ? "1" : "1 (A)";
        } else if (numbers) {
          p1Score = numbers.white;
          p2Score = numbers.black;
        } else if (isDraw) { p1Score = "½"; p2Score = "½"; }
        else if (p1Winner) { p1Score = "W"; p2Score = "L"; }
        else if (p2Winner) { p1Score = "L"; p2Score = "W"; }
      }

      return {
        id: m._id || `db-match-${m.round}-${mIdx}`,
        matchCode: m.matchCode || `R${m.round}-M${mIdx + 1}`,
        p1: { 
          seed: playerSeedMap[m.white] || "-", 
          name: m.white || "TBD", 
          score: p1Score, 
          isWinner: p1Winner,
          playLink: (onlineMeta && onlineMeta.playLinks && onlineMeta.playLinks[m.white]) || ""
        },
        p2: { 
          seed: playerSeedMap[m.black] || "-", 
          name: m.black || "TBD", 
          score: p2Score, 
          isWinner: p2Winner,
          playLink: (onlineMeta && onlineMeta.playLinks && onlineMeta.playLinks[m.black]) || ""
        },
        status: (!m.result || m.result === "Pending") ? "Pending" : "Completed",
        matchTime: m.matchTime || "",
        location: m.location || "",
        // Online only: where the result came from, the game it came from, and whether the
        // tournament ended with no game played for this pairing (which is not a loss for
        // either player).
        resultSource: m.resultSource || "",
        gameUrl: m.resolvedGameUrl || "",
        waitingOnOrganizer: Boolean(onlineMeta && Array.isArray(onlineMeta.waitingMatchCodes)
          && onlineMeta.waitingMatchCodes.includes(m.matchCode || `R${m.round}-M${mIdx + 1}`))
      };
    });
  };

  const isDoubleElimMatches = dbMatches.some(m => m.bracket === 'lower' || m.bracket === 'grand_finals');

  const groupRounds = (matchesArr, namePrefix) => {
    const map = {};
    matchesArr.forEach(m => {
      const r = m.round || 1;
      if (!map[r]) map[r] = [];
      map[r].push(m);
    });
    const sorted = Object.keys(map).map(Number).sort((a, b) => a - b);
    return sorted.map(rNum => {
      const parsedMatches = parseMatches(map[rNum]);
      const mCount = parsedMatches.length;
      let roundName = `${namePrefix} ${rNum}`;

      if (namePrefix === "Lower") {
        if (mCount === 1) roundName = "Lower Finals";
        else if (mCount === 2) roundName = "Lower Semifinals";
        else roundName = `Lower Round ${rNum}`;
      } else if (isDoubleElimMatches) {
        if (mCount === 1) roundName = "Upper Finals";
        else if (mCount === 2) roundName = "Upper Semifinals";
        else if (mCount === 4) roundName = "Upper Quarterfinals";
        else if (mCount === 8) roundName = "Upper Round of 16";
        else roundName = `Upper Round ${rNum}`;
      } else {
        if (mCount === 1) roundName = "Championship Finals";
        else if (mCount === 2) roundName = "Semifinals";
        else if (mCount === 4) roundName = "Quarterfinals";
        else if (mCount === 8) roundName = "Round of 16";
        else if (mCount === 16) roundName = "Round of 32";
        else roundName = `Round ${rNum}`;
      }

      return {
        roundName,
        roundNumber: rNum,
        matches: parsedMatches
      };
    });
  };

  const upperMatches = dbMatches.filter(m => !m.bracket || m.bracket === 'upper');
  const lowerMatches = dbMatches.filter(m => m.bracket === 'lower');
  const gfMatch = dbMatches.find(m => m.bracket === 'grand_finals');
  const gfrMatch = dbMatches.find(m => m.bracket === 'grand_finals_reset');

  let upperRounds = groupRounds(upperMatches, "Upper");
  const lowerRounds = groupRounds(lowerMatches, "Lower");

  // For Single Elimination, dynamically project remaining rounds if not in DB yet
  if (!isDoubleElimMatches && upperRounds.length > 0) {
    let lastRound = upperRounds[upperRounds.length - 1];
    while (lastRound.matches.length > 1) {
      const nextRNum = lastRound.roundNumber + 1;
      const count = Math.ceil(lastRound.matches.length / 2);
      const projectedMatches = [];

      for (let i = 0; i < count; i++) {
        const feeder1 = lastRound.matches[i * 2];
        const feeder2 = lastRound.matches[i * 2 + 1];

        const f1Winner = feeder1 ? (feeder1.p1.isWinner ? feeder1.p1.name : (feeder1.p2.isWinner ? feeder1.p2.name : null)) : null;
        const f2Winner = feeder2 ? (feeder2.p1.isWinner ? feeder2.p1.name : (feeder2.p2.isWinner ? feeder2.p2.name : null)) : null;

        if (!feeder2) {
          // Odd match in the feeder round: feeder1 gets an automatic BYE advance into the next round!
          const p1Name = (f1Winner && f1Winner !== "BYE") ? f1Winner : `Winner of ${feeder1 ? feeder1.matchCode : `M${i * 2 + 1}`}`;
          const isRealP1 = f1Winner && f1Winner !== "BYE";

          projectedMatches.push({
            id: `projected-${nextRNum}-${i}`,
            matchCode: `R${nextRNum}-M${i + 1}`,
            p1: {
              seed: isRealP1 ? (playerSeedMap[p1Name] || "-") : "—",
              name: p1Name,
              score: isRealP1 ? "1" : "-",
              isWinner: isRealP1
            },
            p2: {
              seed: "—",
              name: "BYE",
              score: "0",
              isWinner: false
            },
            status: isRealP1 ? "Completed" : "Awaiting",
            isFeeder: true,
            matchTime: "",
            location: ""
          });
          continue;
        }

        const p1Name = (f1Winner && f1Winner !== "BYE") ? f1Winner : `Winner of ${feeder1 ? feeder1.matchCode : `M${i * 2 + 1}`}`;
        const p2Name = (f2Winner && f2Winner !== "BYE") ? f2Winner : `Winner of ${feeder2.matchCode}`;

        const isRealP1 = f1Winner && f1Winner !== "BYE";
        const isRealP2 = f2Winner && f2Winner !== "BYE";

        projectedMatches.push({
          id: `projected-${nextRNum}-${i}`,
          matchCode: `R${nextRNum}-M${i + 1}`,
          p1: {
            seed: isRealP1 ? (playerSeedMap[p1Name] || "-") : "—",
            name: p1Name,
            score: "-",
            isWinner: false
          },
          p2: {
            seed: isRealP2 ? (playerSeedMap[p2Name] || "-") : "—",
            name: p2Name,
            score: "-",
            isWinner: false
          },
          status: (isRealP1 && isRealP2) ? "Pending" : "Awaiting",
          isFeeder: true,
          matchTime: "",
          location: ""
        });
      }

      let roundName = "Round " + nextRNum;
      if (count === 1) roundName = "Championship Finals";
      else if (count === 2) roundName = "Semifinals";
      else if (count === 4) roundName = "Quarterfinals";
      else if (count === 8) roundName = "Round of 16";

      const newRoundObj = {
        roundName,
        roundNumber: nextRNum,
        matches: projectedMatches
      };
      upperRounds.push(newRoundObj);
      lastRound = newRoundObj;
    }
  }

  if (gfMatch) {
    const maxU = upperRounds.length > 0 ? Math.max(...upperRounds.map(r => r.roundNumber)) : 0;
    upperRounds.push({
      roundName: "Grand Finals",
      roundNumber: maxU + 1,
      matches: parseMatches([{ ...gfMatch, round: maxU + 1, matchCode: "GF-1" }])
    });
    if (gfrMatch) {
      upperRounds.push({
        roundName: "Bracket Reset",
        roundNumber: maxU + 2,
        matches: parseMatches([{ ...gfrMatch, round: maxU + 2, matchCode: "GFR" }])
      });
    }
  }

  let champion = null;
  let runnerUp = null;
  const anyPending = dbMatches.some(m => !m.result || m.result === "Pending");
  const isDoubleElim = isDoubleElimMatches;

  if (!anyPending && upperRounds.length > 0) {
    const finalRound = upperRounds[upperRounds.length - 1];
    const isSingleElimFinal = !isDoubleElim && finalRound.matches.length === 1 && (upperRounds.length > 1 || (dbPlayers && dbPlayers.length <= 2));
    const isDoubleElimFinal = isDoubleElim && (finalRound.roundName === "Grand Finals" || finalRound.roundName === "Bracket Reset") && finalRound.matches.length === 1;

    if (isSingleElimFinal || isDoubleElimFinal) {
      const finalMatch = finalRound.matches[0];
      if (finalMatch && finalMatch.status === "Completed") {
        const winnerName = finalMatch.p1.isWinner ? finalMatch.p1.name : (finalMatch.p2.isWinner ? finalMatch.p2.name : null);
        const winnerSeed = finalMatch.p1.isWinner ? finalMatch.p1.seed : (finalMatch.p2.isWinner ? finalMatch.p2.seed : "-");
        const runnerUpName = finalMatch.p1.isWinner ? finalMatch.p2.name : finalMatch.p1.name;
        const runnerUpSeed = finalMatch.p1.isWinner ? finalMatch.p2.seed : finalMatch.p1.seed;

        if (winnerName && winnerName !== "BYE") {
          champion = { name: winnerName, title: "Tournament Champion", seed: winnerSeed, trophy: "🥇 Grand Champion" };
          if (runnerUpName && runnerUpName !== "BYE") {
            runnerUp = { name: runnerUpName, seed: runnerUpSeed, trophy: "🥈 Finalist" };
          }
        }
      }
    }
  }

  // Third place is the match between the two beaten semi-finalists, so it is derived from the
  // semi-finals instead of being stored: every knockout draw that has semis has it, and a draw
  // with no semi-finals simply has no third-place node. A side whose semi is still open keeps the
  // placeholder the rest of the tree uses. If the club records the third-place match itself, that
  // match's players, winner and score take over.
  let thirdPlace = null;
  if (!isDoubleElim && upperRounds.length >= 2) {
    const semiRound = upperRounds[upperRounds.length - 2];
    if (semiRound && semiRound.matches.length === 2) {
      const loserSide = (match) => {
        if (!match) return null;
        if (match.status === "Completed") {
          const loser = match.p1.isWinner ? match.p2 : (match.p2.isWinner ? match.p1 : null);
          if (loser && loser.name && loser.name !== "BYE") {
            return { seed: loser.seed, name: loser.name, score: "-", isWinner: false, isOpen: false };
          }
        }
        return { seed: "—", name: `Loser ${match.matchCode}`, score: "-", isWinner: false, isOpen: true };
      };
      const openSide = loserSide(semiRound.matches[0]);
      const closedSide = loserSide(semiRound.matches[1]);
      const bothKnown = openSide && closedSide && !openSide.isOpen && !closedSide.isOpen;
      const played = bothKnown
        ? dbMatches.find((m) => [String(m.white || ""), String(m.black || "")].sort().join("|") === [openSide.name, closedSide.name].sort().join("|"))
        : null;
      // The result can come from a real match record, or - for this derived card - from the
      // string saved on the tournament by the same select every other card uses.
      const savedResult = String(thirdPlaceResult || "").trim();
      const derived = !played && bothKnown && savedResult && savedResult !== "Pending"
        ? { white: openSide.name, black: closedSide.name, result: savedResult, matchTime: thirdPlaceMatchTime || "", matchCode: "3rd Place" }
        : null;
      const parsed = played ? parseMatches([played])[0] : (derived ? parseMatches([derived])[0] : null);
      thirdPlace = {
        id: parsed ? parsed.id : "third-place",
        matchCode: parsed ? parsed.matchCode : "3rd Place",
        p1: parsed ? parsed.p1 : openSide,
        p2: parsed ? parsed.p2 : closedSide,
        // No stored or recorded third-place match means it was never played, not that it is
        // waiting: nothing is going to fill it on its own.
        status: parsed ? parsed.status : "Not played",
        // What the select on this card shows: the saved value, or Pending when nothing is.
        resultValue: savedResult || "Pending",
        // The card is derived, so its time comes from the tournament unless the club has
        // recorded the match itself, in which case the match is the authority.
        matchTime: parsed ? parsed.matchTime : (thirdPlaceMatchTime || ""),
        isThirdPlace: true,
        hasStoredMatch: Boolean(parsed),
        isFeeder: true
      };
    }
  }

  // Fallback: If tournament was explicitly marked Completed with a winner in DB
  if (!champion && (tournamentStatus === "Completed" || tournamentWinner)) {
    const winner = tournamentWinner;
    if (winner && winner !== "BYE") {
      const pSeed = playerSeedMap[winner] || "-";
      champion = { name: winner, title: "Tournament Champion", seed: pSeed, trophy: "🥇 Grand Champion" };
    }
  }

  return { upper: upperRounds, lower: lowerRounds, champion, runnerUp, thirdPlace };
}

export default function ChallongeBracket({ 
  tournamentId, 
  tournamentType,
  tournamentWinner,
  tournamentStatus,
  matchesData, 
  playersData, 
  playerAvatars = {},
  playersAvailability = {},
  tournamentStartDate = "",
  tournamentTitle = "Knockout Championship Bracket",
  isStaff = false,
  // Online knockouts only: the Chess.com play link per player, and the pairings the
  // tournament ended without a game. Campus knockouts pass nothing and render exactly as
  // they did before.
  onlineMeta = null,
  onlineViewerName = "",
  onUpdateMatch,
  onSelectPlayer,
  onScheduleMatch,
  // The third-place match has no document of its own, so its time is kept on the tournament.
  thirdPlaceMatchTime = "",
  thirdPlaceResult = "",
  // How long this tournament's final is. Two is the club's standard match, so a bracket that
  // never set it records results exactly as it always has.
  finalBestOf = 2,
  // How long the final is, written from here as its own small save: the organiser is already
  // in this panel to record the score, and the setting should not depend on another form.
  onSetFinalLength,
  onSetThirdPlaceResult,
  onSetThirdPlaceTime
}) {
  const [activeTab, setActiveTab] = useState("upper"); // "upper" or "lower"
  const [zoomLevel, setZoomLevel] = useState(1);
  const [highlightedPlayer, setHighlightedPlayer] = useState(null);
  const [hoveredPlayer, setHoveredPlayer] = useState(null);
  const [selectedMatchModal, setSelectedMatchModal] = useState(null);
  const [tempWhite, setTempWhite] = useState("");
  const [tempBlack, setTempBlack] = useState("");
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("");
  const [thirdPlaceSchedule, setThirdPlaceSchedule] = useState(thirdPlaceMatchTime || "");

  useEffect(() => { setThirdPlaceSchedule(thirdPlaceMatchTime || ""); }, [thirdPlaceMatchTime]);
  const [exportError, setExportError] = useState("");

  const activeHighlight = highlightedPlayer || hoveredPlayer;

  const [dbMatches, setDbMatches] = useState(matchesData || []);
  const [dbPlayers, setDbPlayers] = useState(playersData || []);
  const [dbTitle, setDbTitle] = useState(tournamentTitle);
  const [dbType, setDbType] = useState(tournamentType || "");
  const [dbWinner, setDbWinner] = useState(tournamentWinner || null);
  const [dbStatus, setDbStatus] = useState(tournamentStatus || "");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  // Pan & Drag handling
  const containerRef = useRef(null);
  const winnerPodiumRef = useRef(null);
  const [podiumHeight, setPodiumHeight] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  // Fetch matches directly from MongoDB API if tournamentId is provided
  useEffect(() => {
    if (tournamentId) {
      fetchFromDatabase(tournamentId);
    } else if (matchesData) {
      setDbMatches(matchesData);
    }
  }, [tournamentId, matchesData]);

  const fetchFromDatabase = async (id) => {
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${id}`);
      if (!res.ok) throw new Error("Failed to fetch tournament from database");
      const data = await res.json();
      setDbMatches(data.matches || []);
      setDbPlayers(data.playersList || []);
      if (data.type) setDbType(data.type);
      if (data.title) setDbTitle(data.title);
      if (data.winner) setDbWinner(data.winner);
      if (data.status) setDbStatus(data.status);
      if (typeof data.thirdPlaceMatchTime === "string") setThirdPlaceSchedule(data.thirdPlaceMatchTime);
    } catch (err) {
      console.error("Database fetch error for Challonge bracket:", err);
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  // Convert raw DB matches into Challonge tree structure
  const bracketData = useMemo(() => {
    return convertDBMatchesToBracket(dbMatches, dbPlayers, dbWinner || tournamentWinner, dbStatus || tournamentStatus, onlineMeta, thirdPlaceSchedule, thirdPlaceResult);
  }, [dbMatches, dbPlayers, dbWinner, tournamentWinner, dbStatus, tournamentStatus, onlineMeta, thirdPlaceSchedule, thirdPlaceResult]);

  const currentRounds = activeTab === "upper" ? bracketData.upper : bracketData.lower;

  // The final, already parsed, so the standings card reads exactly what the final card
  // reads: the same winner, the same two scores, no second opinion.
  const finalMatchForStandings = useMemo(() => {
    const rounds = bracketData.upper || [];
    if (!rounds.length) return null;
    const lastRound = rounds[rounds.length - 1];
    return (lastRound.matches || []).find((match) => !match.isThirdPlace) || null;
  }, [bracketData.upper]);

  // A bracket that opens with its last round off-screen is a bracket nobody trusts, so the
  // first render fits the whole tree to the width available. On a phone it is deliberately
  // not shrunk: a three-round tree squeezed into 390px is unreadable, so the phone keeps
  // full-size nodes and the round chips above the canvas move between them.
  const fittedOnceRef = useRef(false);
  useEffect(() => {
    if (fittedOnceRef.current) return;
    const el = containerRef.current;
    if (!el || !currentRounds.length) return;
    const isPhone = typeof window !== "undefined" && window.innerWidth < 720;
    if (isPhone) { fittedOnceRef.current = true; return; }
    const colCount = currentRounds.length + (activeTab === "upper" && bracketData.champion ? 1 : 0);
    const canvasWidth = colCount * (CARD_WIDTH + COL_GAP) + 60;
    const available = el.clientWidth || window.innerWidth;
    const fit = Math.min(1, Math.max(0.55, (available - 12) / canvasWidth));
    setZoomLevel(Number(fit.toFixed(2)));
    fittedOnceRef.current = true;
  }, [currentRounds.length, activeTab, bracketData.champion]);
  const typeStr = (dbType || tournamentType || "").toLowerCase();
  const isDoubleElimination = typeStr.includes("double") || bracketData.lower.length > 0;

  // ── MATHEMATICAL BRACKET POSITIONING ENGINE ──
  const layoutGeometry = useMemo(() => {
    if (currentRounds.length === 0) {
      return { positions: [], canvasWidth: 800, canvasHeight: 600, championPos: null };
    }

    const round0Count = currentRounds[0]?.matches?.length || 1;
    const canvasHeight = Math.max(round0Count * BASE_SLOT_HEIGHT + HEADER_HEIGHT + 80, 640);
    const positions = [];

    // Calculate Y centers for Round 0
    const r0Positions = [];
    const r0Matches = currentRounds[0].matches;
    for (let i = 0; i < r0Matches.length; i++) {
      const topY = HEADER_HEIGHT + i * BASE_SLOT_HEIGHT + 16;
      r0Positions.push(topY + CARD_HEIGHT / 2);
    }
    positions.push(r0Positions);

    // Calculate deterministic midpoint Y centers for all subsequent rounds
    for (let r = 1; r < currentRounds.length; r++) {
      const rMatches = currentRounds[r].matches;
      const prevPos = positions[r - 1];
      const currPositions = [];

      for (let m = 0; m < rMatches.length; m++) {
        let centerY = 0;
        if (activeTab === "upper") {
          // In upper bracket, 2 feeders condense into 1
          const f1Y = prevPos[m * 2];
          const f2Y = prevPos[m * 2 + 1];

          if (f1Y !== undefined && f2Y !== undefined) {
            centerY = (f1Y + f2Y) / 2;
          } else if (f1Y !== undefined) {
            centerY = f1Y;
          } else {
            centerY = HEADER_HEIGHT + (m + 0.5) * (canvasHeight - HEADER_HEIGHT) / rMatches.length;
          }
        } else {
          // In lower bracket
          if (rMatches.length === prevPos.length) {
            // 1-to-1 match alignment
            centerY = prevPos[m];
          } else if (rMatches.length === Math.ceil(prevPos.length / 2)) {
            // 2-to-1 condensation
            const f1Y = prevPos[m * 2];
            const f2Y = prevPos[m * 2 + 1];
            centerY = (f1Y !== undefined && f2Y !== undefined) ? (f1Y + f2Y) / 2 : (f1Y || HEADER_HEIGHT + 100);
          } else {
            centerY = HEADER_HEIGHT + (m + 0.5) * (canvasHeight - HEADER_HEIGHT) / rMatches.length;
          }
        }
        currPositions.push(centerY);
      }
      positions.push(currPositions);
    }

    // The standings card sits at the end of the draw, in the empty space to the right of
    // the final, so the run to the title ends on the three places instead of on one card.
    let standingsPos = null;
    if (activeTab === "upper" && positions.length > 0 && (bracketData.champion || bracketData.thirdPlace)) {
      const lastR = currentRounds.length - 1;
      const yFinal = positions[lastR][0] || canvasHeight / 2;
      // A decided tournament already puts the winner card in that last column, so the
      // standings card stacks under it there rather than landing on top of it.
      const winnerTop = yFinal - 120;
      const stackedTop = bracketData.champion && podiumHeight
        ? winnerTop + podiumHeight + 28
        : Math.max(HEADER_HEIGHT, yFinal - CARD_HEIGHT / 2);
      standingsPos = {
        x: lastR * (CARD_WIDTH + COL_GAP) + CARD_WIDTH + COL_GAP,
        y: stackedTop,
        // A phone has no empty column beside the final, so there the card goes straight
        // under the final, in the final's own column.
        phoneX: lastR * (CARD_WIDTH + COL_GAP),
        phoneY: bracketData.thirdPlace
          ? yFinal + CARD_HEIGHT / 2 + 96 + CARD_HEIGHT + 48
          : Math.max(HEADER_HEIGHT, yFinal - CARD_HEIGHT / 2) + CARD_HEIGHT + 48
      };
    }

    const colCount = currentRounds.length + (activeTab === "upper" && bracketData.champion ? 1 : 0) + (standingsPos ? 1 : 0);
    const canvasWidth = colCount * (CARD_WIDTH + COL_GAP) + 60;

    let championPos = null;
    if (activeTab === "upper" && bracketData.champion && positions.length > 0) {
      const lastRPos = positions[positions.length - 1];
      const champX = currentRounds.length * (CARD_WIDTH + COL_GAP);
      const champY = lastRPos[0] || (canvasHeight / 2);
      championPos = { x: champX, y: champY };
    }

    // The third-place node sits in the final's column, below the final, so it reads as its own
    // small match off to the side of the run to the title.
    let thirdPos = null;
    if (activeTab === "upper" && bracketData.thirdPlace && positions.length > 0) {
      const lastR = currentRounds.length - 1;
      const yFinal = positions[lastR][0] || canvasHeight / 2;
      thirdPos = {
        x: lastR * (CARD_WIDTH + COL_GAP),
        y: yFinal + CARD_HEIGHT / 2 + 96
      };
    }

    return {
      positions,
      canvasWidth,
      canvasHeight: Math.max(canvasHeight, thirdPos ? thirdPos.y + CARD_HEIGHT + 80 : 0),
      championPos,
      thirdPos,
      standingsPos
    };
  }, [currentRounds, activeTab, bracketData.champion, bracketData.thirdPlace, podiumHeight]);

  // The winner card's own height decides where the standings card starts, so it is measured
  // rather than guessed: the panel grows with a long name and with the runner-up strip.
  useLayoutEffect(() => {
    const el = winnerPodiumRef.current;
    const next = el ? Math.round(el.offsetHeight) : 0;
    setPodiumHeight((prev) => (prev === next ? prev : next));
  });

  // Zoom control handlers
  const handleZoomIn = () => setZoomLevel((prev) => Math.min(Number((prev + 0.15).toFixed(2)), 1.5));
  const handleZoomOut = () => setZoomLevel((prev) => Math.max(Number((prev - 0.15).toFixed(2)), 0.6));
  const handleResetZoom = () => setZoomLevel(1);
  const handleFitToScreen = () => {
    if (!containerRef.current || layoutGeometry.canvasWidth === 0) return;
    const availableWidth = containerRef.current.clientWidth - 40;
    const ratio = Math.max(0.45, Math.min(1.15, availableWidth / layoutGeometry.canvasWidth));
    setZoomLevel(Number(ratio.toFixed(2)));
    containerRef.current.scrollLeft = 0;
  };

  const createBracketSvg = () => {
    const paddingX = 32;
    const contentOffsetY = 100;
    const width = layoutGeometry.canvasWidth + paddingX * 2;
    const height = layoutGeometry.canvasHeight + contentOffsetY + 32;
    const title = escapeSvgText(dbTitle || "Knockout Championship Bracket");
    const sectionTitle = activeTab === "lower" ? "Lower Bracket" : "Upper Bracket";
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<rect width="${width}" height="${height}" fill="#12100c"/>`,
      `<text x="${paddingX}" y="42" fill="#ffffff" font-family="Arial, sans-serif" font-size="26" font-weight="700">${title}</text>`,
      `<text x="${paddingX}" y="72" fill="#f3c144" font-family="Arial, sans-serif" font-size="16" font-weight="700">${sectionTitle}</text>`
    ];

    currentRounds.forEach((round, roundIndex) => {
      const x = paddingX + roundIndex * (CARD_WIDTH + COL_GAP);
      parts.push(
        `<rect x="${x}" y="${contentOffsetY}" width="${CARD_WIDTH}" height="42" rx="9" fill="#201c14" stroke="#514a38"/>`,
        `<text x="${x + 14}" y="${contentOffsetY + 27}" fill="#f3c144" font-family="Arial, sans-serif" font-size="13" font-weight="700">R${round.roundNumber}</text>`,
        `<text x="${x + 58}" y="${contentOffsetY + 27}" fill="#ffffff" font-family="Arial, sans-serif" font-size="14" font-weight="700">${escapeSvgText(round.roundName)}</text>`
      );
    });

    currentRounds.forEach((round, roundIndex) => {
      if (roundIndex === currentRounds.length - 1) return;
      const nextRound = currentRounds[roundIndex + 1];
      round.matches.forEach((match, matchIndex) => {
        const targetIndex = activeTab === "upper"
          ? Math.floor(matchIndex / 2)
          : nextRound.matches.length === round.matches.length
            ? matchIndex
            : Math.floor(matchIndex / 2);
        if (!nextRound.matches[targetIndex]) return;

        const startX = paddingX + roundIndex * (CARD_WIDTH + COL_GAP) + CARD_WIDTH;
        const endX = paddingX + (roundIndex + 1) * (CARD_WIDTH + COL_GAP);
        const middleX = startX + COL_GAP / 2;
        const startY = contentOffsetY + layoutGeometry.positions[roundIndex][matchIndex];
        const endY = contentOffsetY + layoutGeometry.positions[roundIndex + 1][targetIndex];
        const radius = Math.min(10, Math.abs(endY - startY) / 2);
        const direction = endY > startY ? 1 : -1;
        const path = Math.abs(endY - startY) < 3
          ? `M ${startX} ${startY} H ${endX}`
          : `M ${startX} ${startY} H ${middleX - radius} Q ${middleX} ${startY} ${middleX} ${startY + radius * direction} V ${endY - radius * direction} Q ${middleX} ${endY} ${middleX + radius} ${endY} H ${endX}`;
        parts.push(`<path d="${path}" fill="none" stroke="#8a7135" stroke-width="3"/>`);
      });
    });

    if (activeTab === "upper" && layoutGeometry.championPos && bracketData.champion) {
      const lastRoundIndex = currentRounds.length - 1;
      const finalX = paddingX + lastRoundIndex * (CARD_WIDTH + COL_GAP) + CARD_WIDTH;
      const finalY = contentOffsetY + layoutGeometry.positions[lastRoundIndex][0];
      const championX = paddingX + layoutGeometry.championPos.x;
      const championY = contentOffsetY + layoutGeometry.championPos.y;
      const path = Math.abs(championY - finalY) < 2
        ? `M ${finalX} ${finalY} H ${championX}`
        : `M ${finalX} ${finalY} H ${finalX + 35} V ${championY} H ${championX}`;
      parts.push(`<path d="${path}" fill="none" stroke="#f3c144" stroke-width="3" stroke-dasharray="5 3"/>`);
    }

    currentRounds.forEach((round, roundIndex) => {
      const columnX = paddingX + roundIndex * (CARD_WIDTH + COL_GAP);
      const roundPositions = layoutGeometry.positions[roundIndex] || [];
      round.matches.forEach((match, matchIndex) => {
        const x = columnX;
        const y = contentOffsetY + (roundPositions[matchIndex] || (HEADER_HEIGHT + matchIndex * BASE_SLOT_HEIGHT + CARD_HEIGHT / 2)) - CARD_HEIGHT / 2;
        const isBye = match.p1.name === "BYE" || match.p2.name === "BYE";
        const isCompleted = match.status === "Completed";
        const status = isBye ? "BYE ADVANCE" : (match.status || "Pending").toUpperCase();
        const statusColor = isBye ? "#f3c144" : isCompleted ? "#2ecc71" : "#f3c144";

        parts.push(
          `<rect x="${x}" y="${y}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="14" fill="${isBye ? "#17150f" : "#1c1810"}" stroke="${isBye ? "#8a7135" : "#69562d"}" stroke-width="2"${isBye ? ' stroke-dasharray="7 5"' : ""}/>`,
          `<text x="${x + 14}" y="${y + 24}" fill="#bab19c" font-family="Arial, sans-serif" font-size="12" font-weight="700">${escapeSvgText(match.matchCode)}</text>`,
          `<text x="${x + CARD_WIDTH - 14}" y="${y + 24}" fill="${statusColor}" text-anchor="end" font-family="Arial, sans-serif" font-size="11" font-weight="700">${escapeSvgText(status)}</text>`,
          `<rect x="${x + 12}" y="${y + 38}" width="${CARD_WIDTH - 24}" height="50" rx="8" fill="${match.p1.isWinner ? "#4b3b17" : "#29251d"}" stroke="${match.p1.isWinner ? "#f3c144" : "#3c382f"}"/>`,
          `<rect x="${x + 12}" y="${y + 96}" width="${CARD_WIDTH - 24}" height="50" rx="8" fill="${match.p2.isWinner ? "#4b3b17" : "#29251d"}" stroke="${match.p2.isWinner ? "#f3c144" : "#3c382f"}"/>`
        );

        [[match.p1, y + 69], [match.p2, y + 127]].forEach(([player, playerY]) => {
          const playerName = String(player.name || "TBD");
          const visibleName = playerName.length > 30 ? `${playerName.slice(0, 27)}...` : playerName;
          const nameColor = player.name === "BYE" ? "#8c867a" : player.isWinner ? "#f3c144" : "#ffffff";
          parts.push(
            `<text x="${x + 24}" y="${playerY}" fill="#f3c144" font-family="Arial, sans-serif" font-size="12" font-weight="700">${escapeSvgText(player.seed && player.seed !== "-" ? `#${player.seed}` : "—")}</text>`,
            `<text x="${x + 66}" y="${playerY}" fill="${nameColor}" font-family="Arial, sans-serif" font-size="15" font-weight="${player.isWinner ? "700" : "500"}">${escapeSvgText(visibleName)}</text>`,
            `<text x="${x + CARD_WIDTH - 24}" y="${playerY}" fill="${player.isWinner ? "#f3c144" : "#b5afa1"}" text-anchor="end" font-family="Arial, sans-serif" font-size="15" font-weight="700">${escapeSvgText(player.score || "-")}</text>`
          );
        });
      });
    });

    if (activeTab === "upper" && layoutGeometry.championPos && bracketData.champion) {
      const x = paddingX + layoutGeometry.championPos.x;
      const y = contentOffsetY + layoutGeometry.championPos.y - 120;
      parts.push(
        `<rect x="${x}" y="${y}" width="${CARD_WIDTH}" height="42" rx="9" fill="#3a3118" stroke="#f3c144"/>`,
        `<text x="${x + 14}" y="${y + 27}" fill="#f3c144" font-family="Arial, sans-serif" font-size="14" font-weight="700">Tournament Winner</text>`,
        `<rect x="${x}" y="${y + 52}" width="${CARD_WIDTH}" height="128" rx="14" fill="#282113" stroke="#f3c144" stroke-width="2"/>`,
        `<text x="${x + CARD_WIDTH / 2}" y="${y + 91}" fill="#f3c144" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="700">CHAMPION</text>`,
        `<text x="${x + CARD_WIDTH / 2}" y="${y + 122}" fill="#ffffff" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="700">${escapeSvgText(bracketData.champion.name)}</text>`,
        `<text x="${x + CARD_WIDTH / 2}" y="${y + 151}" fill="#b5afa1" text-anchor="middle" font-family="Arial, sans-serif" font-size="13">${escapeSvgText(bracketData.champion.title || "Grand Champion")}</text>`
      );
      if (bracketData.runnerUp) {
        parts.push(`<text x="${x + CARD_WIDTH / 2}" y="${y + 202}" fill="#c6c6c6" text-anchor="middle" font-family="Arial, sans-serif" font-size="13">Runner-up: ${escapeSvgText(bracketData.runnerUp.name)}</text>`);
      }
    }

    parts.push("</svg>");
    return { svg: parts.join(""), width, height };
  };

  const loadExportImage = (svg) => new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not render the bracket for download."));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });

  const renderExportPng = async ({ svg, width, height }) => {
    const maxPixels = 30000000;
    const scale = Math.min(2, 12000 / width, 12000 / height, Math.sqrt(maxPixels / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not create the bracket image.");
    const image = await loadExportImage(svg);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The bracket image could not be created."));
      }, "image/png");
    });
  };

  const downloadBlob = (blob, extension) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${makeDownloadName(dbTitle)}-${activeTab}-bracket.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadPng = async () => {
    setExportError("");
    try {
      const png = await renderExportPng(createBracketSvg());
      downloadBlob(png, "png");
    } catch (err) {
      setExportError(err.message || "Could not download the bracket image.");
    }
  };

  const handleDownloadPdf = async () => {
    setExportError("");
    try {
      const bracket = createBracketSvg();
      const png = await renderExportPng(bracket);
      const pdf = await PDFDocument.create();
      const embeddedImage = await pdf.embedPng(await png.arrayBuffer());
      const pageScale = Math.min(0.75, 14400 / bracket.width, 14400 / bracket.height);
      const page = pdf.addPage([bracket.width * pageScale, bracket.height * pageScale]);
      page.drawImage(embeddedImage, {
        x: 0,
        y: 0,
        width: bracket.width * pageScale,
        height: bracket.height * pageScale
      });
      downloadBlob(new Blob([await pdf.save()], { type: "application/pdf" }), "pdf");
    } catch (err) {
      setExportError(err.message || "Could not download the bracket PDF.");
    }
  };

  // Mouse pan handlers
  const handleMouseDown = (e) => {
    if (e.target.closest("button") || e.target.closest("input") || e.target.closest("select") || e.target.closest(".match-card")) {
      return;
    }
    setIsDragging(true);
    setDragStart({
      x: e.pageX - containerRef.current.offsetLeft,
      y: e.pageY - containerRef.current.offsetTop,
      scrollLeft: containerRef.current.scrollLeft,
      scrollTop: containerRef.current.scrollTop
    });
  };

  const handleMouseMove = (e) => {
    if (!isDragging || !containerRef.current) return;
    e.preventDefault();
    const x = e.pageX - containerRef.current.offsetLeft;
    const y = e.pageY - containerRef.current.offsetTop;
    const walkX = (x - dragStart.x) * 1.2;
    const walkY = (y - dragStart.y) * 1.2;
    containerRef.current.scrollLeft = dragStart.scrollLeft - walkX;
    containerRef.current.scrollTop = dragStart.scrollTop - walkY;
  };

  const handleMouseUp = () => setIsDragging(false);

  // Toggle player highlight on click
  const handlePlayerClick = (playerName, e) => {
    if (e) e.stopPropagation();
    if (!playerName || playerName === "BYE" || playerName.startsWith("Winner of")) return;
    setHighlightedPlayer(prev => prev === playerName ? null : playerName);
  };

  const rawMatch = selectedMatchModal 
    ? dbMatches.find(m => m._id === selectedMatchModal.id) 
    : null;
  // The final is the last round of the upper bracket: the one row a longer series is
  // recorded on. A bracket with a single round has no final to speak of.
  const finalRoundNumber = dbMatches
    .filter((match) => !match.bracket || match.bracket === "upper")
    .reduce((max, match) => Math.max(max, Number(match.round) || 0), 0);
  const isFinalMatch = Boolean(rawMatch) && finalRoundNumber > 1 && Number(rawMatch.round) === finalRoundNumber;
  const isByePlayer = (playerName) => String(playerName || "").trim().toUpperCase() === "BYE";
  const getByeSide = (match) => isByePlayer(match?.white) ? "white" : isByePlayer(match?.black) ? "black" : null;
  const canReplaceByeMatch = (displayMatch) => {
    if (!isStaff || !displayMatch?.id || String(displayMatch.id).startsWith("projected-") || String(dbStatus || "").toLowerCase() === "completed") {
      return false;
    }

    const match = dbMatches.find(existingMatch => String(existingMatch._id) === String(displayMatch.id));
    if (!match) return false;
    const byeSide = getByeSide(match);
    if (!byeSide) return false;

    const expectedResult = byeSide === "black" ? "1-0" : "0-1";
    const normalizedResult = String(match.result || "").replace(/\s/g, "").toLowerCase();
    if (normalizedResult && normalizedResult !== "pending" && normalizedResult !== expectedResult) return false;

    if (typeStr.includes("swiss")) {
      const maxRound = dbMatches.reduce((max, existingMatch) => Math.max(max, Number(existingMatch.round) || 1), 0);
      return byeSide === "black" && Number(match.round) === maxRound;
    }

    const advancedPlayer = String(byeSide === "white" ? match.black : match.white || "").trim().toLowerCase();
    return !dbMatches.some(existingMatch =>
      Number(existingMatch.round) > Number(match.round) &&
      [existingMatch.white, existingMatch.black].some(player => String(player || "").trim().toLowerCase() === advancedPlayer) &&
      String(existingMatch.result || "Pending").toLowerCase() !== "pending"
    );
  };
  const getByeFeederSlot = (match) => {
    if (!match || typeStr.includes("swiss") || isDoubleElimination || !match.round) return null;

    const roundMatches = dbMatches.filter(existingMatch =>
      (!existingMatch.bracket || existingMatch.bracket === "upper") &&
      Number(existingMatch.round) === Number(match.round)
    );
    const matchNumber = Number(String(match.matchCode || "").match(/-M(\d+)$/)?.[1]);
    const matchIndex = Number.isInteger(matchNumber) && matchNumber > 0
      ? matchNumber - 1
      : roundMatches.findIndex(existingMatch => String(existingMatch._id) === String(match._id));
    if (matchIndex === -1) return null;

    const nextRoundMatches = dbMatches.filter(existingMatch =>
      (!existingMatch.bracket || existingMatch.bracket === "upper") &&
      Number(existingMatch.round) === Number(match.round) + 1
    );
    const expectedFeederCode = `R${Number(match.round) + 1}-M${Math.floor(matchIndex / 2) + 1}`;
    const feederMatch = nextRoundMatches.find(existingMatch => existingMatch.matchCode === expectedFeederCode) ||
      nextRoundMatches[Math.floor(matchIndex / 2)];
    if (!feederMatch || String(feederMatch.result || "Pending").toLowerCase() !== "pending") return null;

    return {
      matchId: String(feederMatch._id),
      side: matchIndex % 2 === 0 ? "white" : "black"
    };
  };
  const byeReplacementSlot = getByeSide(rawMatch);
  const isByeReplacementMode = Boolean(byeReplacementSlot && canReplaceByeMatch(selectedMatchModal));
  const byeReplacementCandidates = isByeReplacementMode ? (() => {
    const byeOpponent = String(byeReplacementSlot === "white" ? rawMatch.black : rawMatch.white || "").trim().toLowerCase();
    const otherMatches = dbMatches.filter(match => String(match._id) !== String(rawMatch._id));
    const pairedThisRound = new Set(
      otherMatches
        .filter(match => Number(match.round) === Number(rawMatch.round))
        .flatMap(match => [match.white, match.black])
        .map(player => String(player || "").trim().toLowerCase())
    );
    const feederSlot = getByeFeederSlot(rawMatch);
    const usedInKnockout = new Set();
    otherMatches.forEach(match => {
      ["white", "black"].forEach(side => {
        if (feederSlot && String(match._id) === feederSlot.matchId && side === feederSlot.side) return;
        usedInKnockout.add(String(match[side] || "").trim().toLowerCase());
      });
    });
    const priorByeOpponents = new Set(
      otherMatches
        .filter(match => Number(match.round) < Number(rawMatch.round))
        .flatMap(match => {
          const whiteName = String(match.white || "").trim().toLowerCase();
          const blackName = String(match.black || "").trim().toLowerCase();
          const byePlayer = String(byeReplacementSlot === "white" ? rawMatch.black : rawMatch.white || "").trim().toLowerCase();
          if (whiteName === byePlayer) return [blackName];
          if (blackName === byePlayer) return [whiteName];
          return [];
        })
    );

    return dbPlayers.filter(player => {
      const name = String(player.name || "").trim();
      const normalizedName = name.toLowerCase();
      return name &&
        normalizedName !== "bye" &&
        normalizedName !== "tbd" &&
        normalizedName !== byeOpponent &&
        !pairedThisRound.has(normalizedName) &&
        (typeStr.includes("swiss")
          ? !priorByeOpponents.has(normalizedName)
          : !usedInKnockout.has(normalizedName));
    });
  })() : [];
  const changedByeSides = isByeReplacementMode
    ? [
      ...(tempWhite !== selectedMatchModal.p1.name ? ["white"] : []),
      ...(tempBlack !== selectedMatchModal.p2.name ? ["black"] : [])
    ]
    : [];
  const canEditPendingMatch = isStaff && (rawMatch ? (!rawMatch.result || rawMatch.result === "Pending") : true);

  // ── CANVAS-RELATIVE SVG CONNECTOR PATHS ──
  const renderBracketLines = () => {
    if (currentRounds.length === 0 || layoutGeometry.positions.length === 0) return null;

    const paths = [];
    const { positions, championPos, thirdPos } = layoutGeometry;

    currentRounds.forEach((round, r) => {
      if (r === currentRounds.length - 1) return;

      const nextRound = currentRounds[r + 1];
      const currPos = positions[r];
      const nextPos = positions[r + 1];

      const x1 = r * (CARD_WIDTH + COL_GAP) + CARD_WIDTH;
      const x2 = (r + 1) * (CARD_WIDTH + COL_GAP);
      const xMid = x1 + COL_GAP / 2;

      round.matches.forEach((match, mIdx) => {
        let targetIdx = 0;
        if (activeTab === "upper") {
          targetIdx = Math.floor(mIdx / 2);
        } else {
          targetIdx = (nextRound.matches.length === round.matches.length) ? mIdx : Math.floor(mIdx / 2);
        }

        const nextMatch = nextRound.matches[targetIdx];
        if (!nextMatch) return;

        const y1 = currPos[mIdx];
        const yTarget = nextPos[targetIdx];

        if (y1 === undefined || yTarget === undefined) return;

        // Determine if line represents active highlighted/hovered player's winning pathway
        const winnerName = match.p1.isWinner ? match.p1.name : (match.p2.isWinner ? match.p2.name : null);
        const isPlayerLine = activeHighlight && winnerName === activeHighlight;

        // Orthogonal elbow bracket curve with rounded corner chamfer
        let d = "";
        const dy = yTarget - y1;
        if (Math.abs(dy) < 3) {
          // Perfectly straight horizontal line
          d = `M ${x1} ${y1} H ${x2}`;
        } else {
          const radius = Math.min(10, Math.abs(dy) / 2);
          const dirY = dy > 0 ? 1 : -1;
          d = `M ${x1} ${y1} H ${xMid - radius} Q ${xMid} ${y1} ${xMid} ${y1 + radius * dirY} V ${yTarget - radius * dirY} Q ${xMid} ${yTarget} ${xMid + radius} ${yTarget} H ${x2}`;
        }

        paths.push(
          <path
            key={`line-${round.roundNumber}-${mIdx}-${targetIdx}`}
            d={d}
            className={`bracket-connector-path ${isPlayerLine ? "path-highlighted" : ""}`}
            fill="none"
          />
        );

        // Circular junction node at the fork midpoint
        paths.push(
          <circle
            key={`node-${round.roundNumber}-${mIdx}-${targetIdx}`}
            cx={xMid}
            cy={yTarget}
            r={isPlayerLine ? 4 : 2.5}
            className={`bracket-junction-dot ${isPlayerLine ? "dot-highlighted" : ""}`}
          />
        );
      });
    });

    // Connector to Grand Champion Box
    if (activeTab === "upper" && championPos && positions.length > 0) {
      const lastR = currentRounds.length - 1;
      const xFinal = lastR * (CARD_WIDTH + COL_GAP) + CARD_WIDTH;
      const yFinal = positions[lastR][0];
      const xChamp = championPos.x;
      const isChampPlayer = activeHighlight && bracketData.champion?.name === activeHighlight;
      const yChamp = championPos.y;
      const champPath = Math.abs(yChamp - yFinal) < 2
        ? `M ${xFinal} ${yFinal} H ${xChamp}`
        : `M ${xFinal} ${yFinal} H ${xFinal + 35} V ${yChamp} H ${xChamp}`;

      paths.push(
        <path
          key="champ-line"
          d={champPath}
          className={`bracket-connector-path champ-line ${isChampPlayer ? "path-highlighted" : ""}`}
          fill="none"
        />
      );
    }

    // The two beaten semi-finalists feed the third-place match. The elbows run in the gap between
    // the semi-final and final columns, so they never cross a card.
    if (activeTab === "upper" && thirdPos && currentRounds.length >= 2) {
      const semiIdx = currentRounds.length - 2;
      const xSemi = semiIdx * (CARD_WIDTH + COL_GAP) + CARD_WIDTH;
      const xMidT = xSemi + COL_GAP / 2;
      const yTarget = thirdPos.y + CARD_HEIGHT * 0.5 + 14;

      [0, 1].forEach((i) => {
        const ySemi = positions[semiIdx] ? positions[semiIdx][i] : undefined;
        if (ySemi === undefined) return;
        const d = `M ${xSemi} ${ySemi} H ${xMidT} V ${yTarget} H ${thirdPos.x}`;
        paths.push(
          <path
            key={`third-line-${i}`}
            d={d}
            className="bracket-connector-path third-place-line"
            fill="none"
          />
        );
      });
      paths.push(
        <circle key="third-node" cx={xMidT} cy={yTarget} r={2.5} className="bracket-junction-dot" />
      );
    }

    return paths;
  };

  return (
    <div className="challonge-wrapper glass-panel">
      {/* ── TOP CONTROLS & HEADER ── */}
      <div className="challonge-header">
        <div className="challonge-title-area">
          <div className="badge-row">
            <span className="challonge-live-badge">⚡ Interactive Knockout Tree</span>
            {highlightedPlayer && (
              <span className="highlight-pill" onClick={() => setHighlightedPlayer(null)}>
                Tracing: <strong>{highlightedPlayer}</strong> ✕
              </span>
            )}
          </div>
          <h2 className="challonge-tournament-name">{dbTitle}</h2>
        </div>

        <div className="challonge-controls">
          {/* Upper / Lower Bracket Toggle */}
          {isDoubleElimination && (
            <div className="bracket-tab-group">
              <button
                className={`bracket-tab-btn ${activeTab === "upper" ? "active" : ""}`}
                onClick={() => setActiveTab("upper")}
              >
                👑 Upper Bracket
              </button>
              <button
                className={`bracket-tab-btn ${activeTab === "lower" ? "active" : ""}`}
                onClick={() => setActiveTab("lower")}
              >
                ⚡ Lower Bracket
              </button>
            </div>
          )}

          {/* Zoom & Reset Controls */}
          <div className="zoom-controls">
            <button onClick={handleZoomOut} title="Zoom Out" className="zoom-btn">−</button>
            <span className="zoom-percentage">{Math.round(zoomLevel * 100)}%</span>
            <button onClick={handleZoomIn} title="Zoom In" className="zoom-btn">+</button>
            <button onClick={handleResetZoom} title="Reset Zoom to 100%" className="zoom-btn reset">Reset</button>
            <button onClick={handleFitToScreen} title="Fit Entire Bracket to View" className="zoom-btn reset fit-btn">Fit View</button>
          </div>
          {/* The bracket picture and PDF are exports like any other: the admin tier only. */}
          {canDownloadExports() && (
            <div className="bracket-export-controls">
              <button type="button" className="bracket-export-btn" onClick={handleDownloadPng} disabled={currentRounds.length === 0 || isLoading} aria-label={`Download ${activeTab} bracket as PNG`}>
                <ImageIcon size={16} aria-hidden="true" />
                PNG
              </button>
              <button type="button" className="bracket-export-btn" onClick={handleDownloadPdf} disabled={currentRounds.length === 0 || isLoading} aria-label={`Download ${activeTab} bracket as PDF`}>
                <FileText size={16} aria-hidden="true" />
                PDF
              </button>
            </div>
          )}
        </div>
      </div>
      {exportError && <p className="bracket-export-error" role="alert">{exportError}</p>}

      {/* Round Quick Jump Navigation Bar */}
      {currentRounds.length > 0 && (
        <div className="round-jump-bar">
          <span className="jump-bar-label">⚡ Rounds:</span>
          <span className="jump-bar-hint">swipe, or tap a round</span>
          <div className="round-jump-chips">
            {currentRounds.map((r, idx) => (
              <button
                key={idx}
                className="round-jump-chip"
                onClick={() => {
                  if (containerRef.current) {
                    const targetX = idx * (CARD_WIDTH + COL_GAP) * zoomLevel;
                    containerRef.current.scrollTo({ left: targetX, behavior: "smooth" });
                  }
                }}
              >
                <span className="chip-badge">R{r.roundNumber}</span>
                <span className="chip-name">{r.roundName}</span>
              </button>
            ))}
            {activeTab === "upper" && bracketData.champion && (
              <button
                className="round-jump-chip gold"
                onClick={() => {
                  if (containerRef.current) {
                    const targetX = (currentRounds.length * (CARD_WIDTH + COL_GAP) - 100) * zoomLevel;
                    containerRef.current.scrollTo({ left: targetX, behavior: "smooth" });
                  }
                }}
              >
                <span className="chip-badge gold">👑</span> Champion
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bracket Interaction Hint */}
      <div className="bracket-interaction-hint">
        <span>💡 Hover over any player to preview their winning route. Click to lock tracking. Click &amp; drag canvas to pan.</span>
      </div>

      {/* ── MAIN INTERACTIVE BRACKET CANVAS ── */}
      <div 
        ref={containerRef}
        className={`bracket-canvas-container ${isDragging ? "dragging" : ""}`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {isLoading ? (
          <BracketSkeleton />
        ) : error ? (
          <div className="bracket-empty-state error">
            <p style={{ color: "#e74c3c", fontWeight: "700" }}>Database Error: {error}</p>
          </div>
        ) : currentRounds.length === 0 ? (
          <div className="bracket-empty-state">
            <p style={{ fontSize: "1.1rem", marginBottom: "8px", color: "#fff", fontWeight: "700" }}>No match results recorded yet.</p>
            <p style={{ fontSize: "0.88rem", color: "#888" }}>
              Staff members can generate matchups under <strong>Staff Actions</strong> to build the elimination tree live!
            </p>
          </div>
        ) : (
          <div
            className="bracket-tree-canvas"
            style={{
              width: `${layoutGeometry.canvasWidth}px`,
              height: `${layoutGeometry.canvasHeight}px`,
              transform: `scale(${zoomLevel})`,
              transformOrigin: "top left"
            }}
          >
            {/* SVG Elbow Bracket Connectors Layer */}
            <svg
              className="bracket-svg-layer"
              width={layoutGeometry.canvasWidth}
              height={layoutGeometry.canvasHeight}
            >
              <defs>
                <filter id="gold-glow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="3" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              {renderBracketLines()}
            </svg>

            {/* The three places, at the end of the draw: to the right of the final, in the
                space the last column leaves empty. It reads the final and the third-place
                pairing the bracket already works out, so there is no second source of truth. */}
            {layoutGeometry.standingsPos && (bracketData.lower || []).length === 0 && (
              <div
                className="kfs-in-bracket"
                style={{
                  "--kfs-x": `${layoutGeometry.standingsPos.x}px`,
                  "--kfs-y": `${layoutGeometry.standingsPos.y}px`,
                  "--kfs-x-phone": `${layoutGeometry.standingsPos.phoneX}px`,
                  "--kfs-y-phone": `${layoutGeometry.standingsPos.phoneY}px`,
                  width: `${CARD_WIDTH}px`
                }}
              >
                <KnockoutFinalStandings
                  finalMatch={finalMatchForStandings}
                  thirdPlace={bracketData.thirdPlace}
                  playerAvatars={playerAvatars}
                  tournamentName={dbTitle || tournamentTitle || ""}
                />
              </div>
            )}

            {/* Round Columns with Geometrically Positioned Match Cards */}
            {currentRounds.map((round, rIndex) => {
              const colX = rIndex * (CARD_WIDTH + COL_GAP);
              const roundPositions = layoutGeometry.positions[rIndex] || [];

              return (
                <div
                  key={rIndex}
                  className="bracket-round-column"
                  style={{
                    left: `${colX}px`,
                    width: `${CARD_WIDTH}px`
                  }}
                >
                  {/* Round Header Bar */}
                  <div className="round-header-box">
                    <span className="round-number-tag">R{round.roundNumber}</span>
                    <span className="round-name-text">{round.roundName}</span>
                  </div>

                  {/* Matchup Cards */}
                  {round.matches.map((match, mIdx) => {
                    const centerY = roundPositions[mIdx] || (HEADER_HEIGHT + mIdx * BASE_SLOT_HEIGHT + CARD_HEIGHT / 2);
                    const topY = centerY - (CARD_HEIGHT / 2);

                    const isByeMatch = match.p1.name === "BYE" || match.p2.name === "BYE";
                    const isFeederP1 = match.p1.name && match.p1.name.startsWith("Winner of");
                    const isFeederP2 = match.p2.name && match.p2.name.startsWith("Winner of");

                    const hasHighlightedPlayer = activeHighlight && (
                      match.p1.name === activeHighlight || match.p2.name === activeHighlight
                    );
                    const isDimmed = activeHighlight && !hasHighlightedPlayer;

                    return (
                      <div
                        key={match.id}
                        id={`match-${activeTab}-${round.roundNumber}-${mIdx}`}
                        className={`match-card glass-panel-card clickable-match ${isByeMatch ? "match-bye-card" : ""} ${hasHighlightedPlayer ? "card-highlighted" : ""} ${isDimmed ? "card-dimmed" : ""}`}
                        style={{
                          position: "absolute",
                          top: `${topY}px`,
                          left: 0,
                          width: `${CARD_WIDTH}px`,
                          height: `${CARD_HEIGHT}px`
                        }}
                        onClick={() => {
                          if (isByeMatch) {
                            if (!canReplaceByeMatch(match)) {
                              alert("⚡ This BYE advance can no longer be replaced.");
                              return;
                            }
                          }
                          if (match.id && String(match.id).startsWith("projected-")) {
                            if (isFeederP1 || isFeederP2) {
                              alert(`⏳ Match ${match.matchCode} is awaiting earlier round matches to complete.`);
                              return;
                            }
                          }
                          const raw = dbMatches.find(m => m._id === match.id || m.id === match.id);
                          const curTime = raw?.matchTime || match.matchTime || "";
                          let initDate = extractDateForPicker(curTime);
                          let initTime = extractTimeForPicker(curTime);

                          if (!curTime && match.p1?.name && match.p2?.name && match.p1.name !== "BYE" && match.p2.name !== "BYE" && match.p1.name !== "TBD" && match.p2.name !== "TBD") {
                            const p1Avail = playersAvailability[match.p1.name.trim()] || playersAvailability[match.p1.name.trim().toLowerCase()] || [];
                            const p2Avail = playersAvailability[match.p2.name.trim()] || playersAvailability[match.p2.name.trim().toLowerCase()] || [];
                            const mutuals = findCommonFreeSlots(p1Avail, p2Avail);
                            if (mutuals.length > 0) {
                              const firstSlot = mutuals[0];
                              const h24 = Math.floor(firstSlot.fromMinutes / 60);
                              const m24 = firstSlot.fromMinutes % 60;
                              initTime = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
                              initDate = getNextDateForDay(firstSlot.day, tournamentStartDate);
                            }
                          }

                          setSelectedMatchModal(match);
                          setTempWhite(match.p1.name);
                          setTempBlack(match.p2.name);
                          setScheduleDate(initDate);
                          setScheduleTime(initTime);
                        }}
                      >
                        {/* Match Header with Code & Scheduled Time */}
                        <div className="match-card-header">
                          <span className="match-code">{match.matchCode}</span>
                          {match.matchTime && (
                            <span className="match-scheduled-time" title={`Scheduled: ${match.matchTime}`}>
                              🕒 {match.matchTime}
                            </span>
                          )}
                          <span className={`match-status-badge ${isByeMatch ? "bye-advance" : (match.status ? match.status.toLowerCase().replace(/\s+/g, "-") : "pending")}`}>
                            {isByeMatch ? "BYE ADVANCE" : match.status}
                          </span>
                          {/* Online only. A manual result never claims to come from Chess.com. */}
                          {match.resultSource === "auto" && (
                            <span className="cb-source-chip" title="This result came back from the game on Chess.com">from Chess.com</span>
                          )}
                          {match.gameUrl && (
                            <a className="cb-game-link" href={match.gameUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>game</a>
                          )}
                          {match.waitingOnOrganizer && (
                            <span className="cb-waiting-chip" title="The tournament ended with no game played for this pairing; the organizer enters the result">waiting on organizer</span>
                          )}
                        </div>

                        {/* Player 1 Row */}
                        <div 
                          className={`match-player-row ${match.p1.isWinner ? "winner" : (match.p1.name === "BYE" ? "bye-row" : "loser")} ${activeHighlight && match.p1.name === activeHighlight ? "player-highlighted" : ""}`}
                          onClick={(e) => handlePlayerClick(match.p1.name, e)}
                          onMouseEnter={() => match.p1.name !== "BYE" && !isFeederP1 && setHoveredPlayer(match.p1.name)}
                          onMouseLeave={() => setHoveredPlayer(null)}
                        >
                          <div className="player-meta">
                            {match.p1.name !== "BYE" && !isFeederP1 ? (
                              <img loading="lazy" decoding="async" 
                                src={getPlayerAvatarUrl(match.p1.name, playerAvatars)} 
                                alt={match.p1.name} 
                                className="bracket-player-avatar"
                                onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                              />
                            ) : (
                              <span className="bracket-placeholder-icon">{match.p1.name === "BYE" ? "🚫" : "⏳"}</span>
                            )}
                            <span className={`player-seed ${match.p1.name === "BYE" ? "seed-bye" : ""}`}>
                              {match.p1.name === "BYE" ? "—" : (match.p1.seed !== "-" && match.p1.seed !== "—" ? `#${match.p1.seed}` : "—")}
                            </span>
                            <span className={`player-name ${match.p1.name === "BYE" ? "name-bye" : (isFeederP1 ? "name-feeder" : "")}`} title={match.p1.name}>
                              {match.p1.name === "BYE" ? "🚫 BYE (No Opponent)" : match.p1.name}
                            </span>
                            {match.p1.playLink && onlineViewerName && match.p1.name === onlineViewerName && match.status !== "Completed" && match.p1.name !== "BYE" && (
                              <a
                                className="cb-play-link"
                                href={match.p1.playLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`Open a game against ${match.p1.name} on Chess.com`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                Play
                              </a>
                            )}
                          </div>
                          <div className="player-score">
                            {match.p1.name === "BYE" ? "—" : match.p1.score}
                            {match.p1.isWinner && <span className="winner-check">✓</span>}
                          </div>
                        </div>

                        {/* One neutral link per pairing for anyone who is not in it: the
                            organizer, staff, a visitor. A player in the pairing sees their own
                            link next to their own name instead, never their opponent's. */}
                        {onlineViewerName
                          && match.status !== "Completed"
                          && match.p1.name !== "BYE" && match.p2.name !== "BYE"
                          && match.p1.name !== onlineViewerName && match.p2.name !== onlineViewerName
                          && match.p1.playLink && (
                          <a
                            className="cb-play-link cb-play-link--pairing"
                            href={match.p1.playLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Open a game between ${match.p1.name} and ${match.p2.name} on Chess.com`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            Play on Chess.com
                          </a>
                        )}

                        {/* Divider */}
                        <div className="match-vs-divider" />

                        {/* Player 2 Row */}
                        <div 
                          className={`match-player-row ${match.p2.isWinner ? "winner" : (match.p2.name === "BYE" ? "bye-row" : "loser")} ${activeHighlight && match.p2.name === activeHighlight ? "player-highlighted" : ""}`}
                          onClick={(e) => handlePlayerClick(match.p2.name, e)}
                          onMouseEnter={() => match.p2.name !== "BYE" && !isFeederP2 && setHoveredPlayer(match.p2.name)}
                          onMouseLeave={() => setHoveredPlayer(null)}
                        >
                          <div className="player-meta">
                            {match.p2.name !== "BYE" && !isFeederP2 ? (
                              <img loading="lazy" decoding="async" 
                                src={getPlayerAvatarUrl(match.p2.name, playerAvatars)} 
                                alt={match.p2.name} 
                                className="bracket-player-avatar"
                                onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                              />
                            ) : (
                              <span className="bracket-placeholder-icon">{match.p2.name === "BYE" ? "🚫" : "⏳"}</span>
                            )}
                            <span className={`player-seed ${match.p2.name === "BYE" ? "seed-bye" : ""}`}>
                              {match.p2.name === "BYE" ? "—" : (match.p2.seed !== "-" && match.p2.seed !== "—" ? `#${match.p2.seed}` : "—")}
                            </span>
                            <span className={`player-name ${match.p2.name === "BYE" ? "name-bye" : (isFeederP2 ? "name-feeder" : "")}`} title={match.p2.name}>
                              {match.p2.name === "BYE" ? "🚫 BYE (No Opponent)" : match.p2.name}
                            </span>
                            {match.p2.playLink && onlineViewerName && match.p2.name === onlineViewerName && match.status !== "Completed" && match.p2.name !== "BYE" && (
                              <a
                                className="cb-play-link"
                                href={match.p2.playLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`Open a game against ${match.p2.name} on Chess.com`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                Play
                              </a>
                            )}
                          </div>
                          <div className="player-score">
                            {match.p2.name === "BYE" ? "—" : match.p2.score}
                            {match.p2.isWinner && <span className="winner-check">✓</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* ── GRAND CHAMPION PODIUM CARD ── */}
            {activeTab === "upper" && layoutGeometry.championPos && bracketData.champion && (
              <div 
                className="bracket-champion-podium"
                ref={winnerPodiumRef}
                style={{
                  position: "absolute",
                  left: `${layoutGeometry.championPos.x}px`,
                  top: `${layoutGeometry.championPos.y - 120}px`,
                  width: `${CARD_WIDTH}px`
                }}
              >
                <div className="round-header-box gold">
                  <span className="round-number-tag gold">👑</span>
                  <span className="round-name-text gold">Tournament Winner</span>
                </div>

                <div 
                  id="champion-display-box" 
                  className={`champion-display-box glass-panel-card gold-glow ${activeHighlight && bracketData.champion.name === activeHighlight ? "card-highlighted" : ""}`}
                  onClick={() => handlePlayerClick(bracketData.champion.name)}
                  onMouseEnter={() => setHoveredPlayer(bracketData.champion.name)}
                  onMouseLeave={() => setHoveredPlayer(null)}
                >
                  <div className="champion-trophy-icon">🏆</div>
                  <img loading="lazy" decoding="async" 
                    src={getPlayerAvatarUrl(bracketData.champion.name, playerAvatars)} 
                    alt={bracketData.champion.name} 
                    className="bracket-champion-avatar"
                    onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                  />
                  <h3 className="champion-name">{bracketData.champion.name}</h3>
                  <span className="champion-title-tag">{bracketData.champion.title || "Grand Champion"}</span>
                  {/^\d+$/.test(String(bracketData.champion.seed || "")) && (
                    <span className="champion-seed-tag">Seed #{bracketData.champion.seed}</span>
                  )}
                </div>

                {/* Runner-Up Recognition Badge */}
                {bracketData.runnerUp && (
                  <div 
                    className={`champion-runnerup-pill ${activeHighlight === bracketData.runnerUp.name ? "pill-highlighted" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePlayerClick(bracketData.runnerUp.name);
                    }}
                    onMouseEnter={() => setHoveredPlayer(bracketData.runnerUp.name)}
                    onMouseLeave={() => setHoveredPlayer(null)}
                    title={`Click or hover to trace ${bracketData.runnerUp.name}'s path`}
                  >
                    <span className="runnerup-medal">🥈</span>
                    <div className="runnerup-info">
                      <span className="runnerup-tag">Runner-Up</span>
                      <span className="runnerup-name">{bracketData.runnerUp.name}</span>
                    </div>
                    {/^\d+$/.test(String(bracketData.runnerUp.seed || "")) && (
                      <span className="runnerup-seed">#{bracketData.runnerUp.seed}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ── THIRD PLACE: the match between the two beaten semi-finalists ── */}
            {activeTab === "upper" && layoutGeometry.thirdPos && bracketData.thirdPlace && (
              <div
                className="bracket-third-place"
                style={{
                  position: "absolute",
                  left: `${layoutGeometry.thirdPos.x}px`,
                  top: `${layoutGeometry.thirdPos.y}px`,
                  width: `${CARD_WIDTH}px`
                }}
              >
                <div className="round-header-box">
                  <span className="round-number-tag">🥉</span>
                  <span className="round-name-text">3rd Place</span>
                </div>

                <div
                  id="third-place-card"
                  className="match-card glass-panel-card"
                  style={{ position: "relative", width: `${CARD_WIDTH}px`, height: `${CARD_HEIGHT}px` }}
                  onClick={() => {
                    const node = bracketData.thirdPlace;
                    const raw = dbMatches.find((m) => m._id === node.id || m.id === node.id);
                    const curTime = raw?.matchTime || node.matchTime || "";
                    let initDate = extractDateForPicker(curTime);
                    let initTime = extractTimeForPicker(curTime);
                    if (!curTime && node.p1?.name && node.p2?.name
                      && node.p1.name !== "BYE" && node.p2.name !== "BYE"
                      && node.p1.name !== "TBD" && node.p2.name !== "TBD") {
                      const p1Avail = playersAvailability[node.p1.name.trim()] || playersAvailability[node.p1.name.trim().toLowerCase()] || [];
                      const p2Avail = playersAvailability[node.p2.name.trim()] || playersAvailability[node.p2.name.trim().toLowerCase()] || [];
                      const mutuals = findCommonFreeSlots(p1Avail, p2Avail);
                      if (mutuals.length > 0) {
                        const firstSlot = mutuals[0];
                        const h24 = Math.floor(firstSlot.fromMinutes / 60);
                        const m24 = firstSlot.fromMinutes % 60;
                        initTime = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
                        initDate = getNextDateForDay(firstSlot.day, tournamentStartDate);
                      }
                    }
                    setSelectedMatchModal(node);
                    setTempWhite(node.p1.name);
                    setTempBlack(node.p2.name);
                    setScheduleDate(initDate);
                    setScheduleTime(initTime);
                  }}
                >
                  <div className="match-card-header">
                    <span className="match-code">{bracketData.thirdPlace.matchCode}</span>
                    {bracketData.thirdPlace.matchTime && (
                      <span className="match-scheduled-time" title={`Scheduled: ${bracketData.thirdPlace.matchTime}`}>
                        🕒 {bracketData.thirdPlace.matchTime}
                      </span>
                    )}
                    <span className={`match-status-badge ${bracketData.thirdPlace.status ? bracketData.thirdPlace.status.toLowerCase().replace(/\s+/g, "-") : "pending"}`}>
                      {bracketData.thirdPlace.status}
                    </span>
                  </div>

                  {[bracketData.thirdPlace.p1, bracketData.thirdPlace.p2].map((side, sideIndex) => (
                    <React.Fragment key={sideIndex}>
                      {sideIndex === 1 && <div className="match-vs-divider" />}
                      <div className={`match-player-row ${side.isWinner ? "winner" : "loser"}`}>
                        <div className="player-meta">
                          <img loading="lazy" decoding="async"
                            src={side.isOpen ? "/Icons/unknown.png" : getPlayerAvatarUrl(side.name, playerAvatars)}
                            alt={side.name}
                            className="bracket-player-avatar"
                            onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                          />
                          <span className="player-seed">{side.seed !== "-" && side.seed !== "—" ? `#${side.seed}` : "—"}</span>
                          <span className={`player-name ${side.isOpen ? "name-feeder" : ""}`} title={side.name}>
                            {side.name}
                          </span>
                        </div>
                        <div className="player-score">
                          {side.score}
                          {side.isWinner && <span className="winner-check">✓</span>}
                        </div>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

      </div>

      {/* ── MATCH DETAILS & STAFF ACTIONS MODAL ── */}
      {selectedMatchModal && (
        <div className="match-modal-overlay" onClick={() => setSelectedMatchModal(null)}>
          <div className="match-modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close-btn" onClick={() => setSelectedMatchModal(null)} aria-label="Close match details">
              <X size={18} />
            </button>
            <div className="match-modal-header">
              <span className="match-code-tag">{selectedMatchModal.matchCode}</span>
              <h3 style={{ margin: "8px 0 0", color: "#fff", fontSize: "1.25rem" }}>Tournament Match Details</h3>
            </div>

            <div className="match-modal-vs-box">
              {/* Player 1 Details */}
              <div className={`modal-player-card ${selectedMatchModal.p1.isWinner ? "winner" : ""}`}>
                <img loading="lazy" decoding="async" 
                  src={getPlayerAvatarUrl(selectedMatchModal.p1.name, playerAvatars)} 
                  alt={selectedMatchModal.p1.name} 
                  className="modal-player-avatar"
                  style={{ cursor: onSelectPlayer && selectedMatchModal.p1.name !== "BYE" ? "pointer" : "default" }}
                  onClick={() => {
                    if (onSelectPlayer && selectedMatchModal.p1.name !== "BYE") {
                      onSelectPlayer(selectedMatchModal.p1.name);
                      setSelectedMatchModal(null);
                    }
                  }}
                  title="View player profile"
                  onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                />
                <span className="modal-seed">Seed #{selectedMatchModal.p1.seed}</span>
                {isByeReplacementMode || canEditPendingMatch ? (
                  <select
                    value={tempWhite}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => setTempWhite(e.target.value)}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "6px", borderRadius: "6px", width: "100%", marginTop: "8px", fontWeight: "600", fontSize: "0.85rem", outline: "none", cursor: "pointer" }}
                  >
                    {isByeReplacementMode && (
                      <option value={selectedMatchModal.p1.name}>{selectedMatchModal.p1.name}</option>
                    )}
                    {(isByeReplacementMode ? byeReplacementCandidates : dbPlayers).map(p => (
                      <option key={p.name} value={p.name}>{p.name}</option>
                    ))}
                  </select>
                ) : (
                  <h4 
                    className="modal-player-name"
                    style={{ cursor: onSelectPlayer && selectedMatchModal.p1.name !== "BYE" ? "pointer" : "default" }}
                    onClick={() => {
                      if (onSelectPlayer && selectedMatchModal.p1.name !== "BYE") {
                        onSelectPlayer(selectedMatchModal.p1.name);
                        setSelectedMatchModal(null);
                      }
                    }}
                  >
                    {selectedMatchModal.p1.name}
                  </h4>
                )}
                <span className="modal-score-big">{selectedMatchModal.p1.score}</span>
              </div>

              <div className="modal-vs-symbol">VS</div>

              {/* Player 2 Details */}
              <div className={`modal-player-card ${selectedMatchModal.p2.isWinner ? "winner" : ""}`}>
                <img loading="lazy" decoding="async" 
                  src={getPlayerAvatarUrl(selectedMatchModal.p2.name, playerAvatars)} 
                  alt={selectedMatchModal.p2.name} 
                  className="modal-player-avatar"
                  style={{ cursor: onSelectPlayer && selectedMatchModal.p2.name !== "BYE" ? "pointer" : "default" }}
                  onClick={() => {
                    if (onSelectPlayer && selectedMatchModal.p2.name !== "BYE") {
                      onSelectPlayer(selectedMatchModal.p2.name);
                      setSelectedMatchModal(null);
                    }
                  }}
                  title="View player profile"
                  onError={(e) => { e.target.onerror = null; e.target.src = "/Icons/unknown.png"; }}
                />
                <span className="modal-seed">Seed #{selectedMatchModal.p2.seed}</span>
                {isByeReplacementMode || canEditPendingMatch ? (
                  <select
                    value={tempBlack}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => setTempBlack(e.target.value)}
                    style={{ background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "6px", borderRadius: "6px", width: "100%", marginTop: "8px", fontWeight: "600", fontSize: "0.85rem", outline: "none", cursor: "pointer" }}
                  >
                    {isByeReplacementMode
                      ? <option value={selectedMatchModal.p2.name}>{selectedMatchModal.p2.name}</option>
                      : <option value="BYE">BYE</option>}
                    {(isByeReplacementMode ? byeReplacementCandidates : dbPlayers).map(p => (
                      <option key={p.name} value={p.name}>{p.name}</option>
                    ))}
                  </select>
                ) : (
                  <h4 
                    className="modal-player-name"
                    style={{ cursor: onSelectPlayer && selectedMatchModal.p2.name !== "BYE" ? "pointer" : "default" }}
                    onClick={() => {
                      if (onSelectPlayer && selectedMatchModal.p2.name !== "BYE") {
                        onSelectPlayer(selectedMatchModal.p2.name);
                        setSelectedMatchModal(null);
                      }
                    }}
                  >
                    {selectedMatchModal.p2.name}
                  </h4>
                )}
                <span className="modal-score-big">{selectedMatchModal.p2.score}</span>
              </div>
            </div>

            {isByeReplacementMode && (
              <p style={{ margin: "10px 0 0", color: "#bab19c", fontSize: "0.85rem" }}>
                {byeReplacementCandidates.length
                  ? `Choose a registered player to replace either the BYE or the player opposite it. Replacing the BYE makes the match Pending; replacing the player preserves the automatic advance.`
                  : "No eligible registered players are available for this BYE."}
              </p>
            )}

            {isStaff && (isByeReplacementMode ? changedByeSides.length === 1 : canEditPendingMatch && (tempWhite !== selectedMatchModal.p1.name || tempBlack !== selectedMatchModal.p2.name)) && (
              <button
                onClick={async () => {
                  try {
                    const update = isByeReplacementMode
                      ? changedByeSides[0] === "white" ? { white: tempWhite } : { black: tempBlack }
                      : { white: tempWhite, black: tempBlack };
                    const updated = await onUpdateMatch(selectedMatchModal.id, update);
                    if (updated !== false) setSelectedMatchModal(null);
                  } catch (err) {
                    alert("Error: " + err.message);
                  }
                }}
                style={{
                  background: "linear-gradient(135deg, #f3c144, #d4a32a)",
                  color: "#15120c",
                  border: "none",
                  padding: "8px 16px",
                  borderRadius: "6px",
                  fontWeight: "800",
                  width: "100%",
                  marginTop: "15px",
                  cursor: "pointer"
                }}
              >
                💾 Save Matchup Pairing
              </button>
            )}

            <div className="match-modal-info" style={{ marginTop: "14px" }}>
              <p style={{ margin: "4px 0" }}>Match Status: <strong>{selectedMatchModal.status}</strong></p>
              <p style={{ margin: "4px 0", color: "#b5afa1" }}>
                Scheduled Match Time:{" "}
                <strong style={{ color: (rawMatch?.matchTime || selectedMatchModal.matchTime) ? "#f3c144" : "#888" }}>
                  {rawMatch?.matchTime || selectedMatchModal.matchTime || "TBD (Not scheduled yet)"}
                </strong>
              </p>
            </div>

            {/* Smart Mutual Free Time Suggestions Panel */}
            {(() => {
              const p1Name = selectedMatchModal.p1?.name ? selectedMatchModal.p1.name.trim() : "";
              const p2Name = selectedMatchModal.p2?.name ? selectedMatchModal.p2.name.trim() : "";
              const isRealPairing = p1Name && p2Name && p1Name !== "BYE" && p2Name !== "BYE" && p1Name !== "TBD" && p2Name !== "TBD" && !p1Name.startsWith("Winner of") && !p2Name.startsWith("Winner of");
              if (!isRealPairing) return null;

              const p1Avail = playersAvailability[p1Name] || playersAvailability[p1Name.toLowerCase()] || [];
              const p2Avail = playersAvailability[p2Name] || playersAvailability[p2Name.toLowerCase()] || [];
              const mutualSlots = findCommonFreeSlots(p1Avail, p2Avail);
              const nearSlots = findNearOverlapSlots(p1Avail, p2Avail);

              return (
                <div style={{ background: mutualSlots.length > 0 ? "rgba(243, 193, 68, 0.08)" : (nearSlots.length > 0 ? "rgba(52, 152, 219, 0.08)" : "rgba(255, 255, 255, 0.03)"), border: `1px solid ${mutualSlots.length > 0 ? "rgba(243, 193, 68, 0.35)" : (nearSlots.length > 0 ? "rgba(52, 152, 219, 0.3)" : "rgba(255, 255, 255, 0.08)")}`, borderRadius: "10px", padding: "12px", marginTop: "14px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "6px" }}>
                    <span style={{ fontSize: "0.82rem", color: mutualSlots.length > 0 ? "#f3c144" : (nearSlots.length > 0 ? "#5dade2" : "#bab19c"), fontWeight: "800", display: "flex", alignItems: "center", gap: "6px" }}>
                      🤝 Mutual Free Hours ({p1Name.split(" ")[0]} &amp; {p2Name.split(" ")[0]}):
                    </span>
                    <span style={{ fontSize: "0.72rem", color: mutualSlots.length > 0 ? "#2ecc71" : (nearSlots.length > 0 ? "#5dade2" : "#888"), fontWeight: "700", background: "rgba(0,0,0,0.3)", padding: "2px 8px", borderRadius: "10px" }}>
                      {mutualSlots.length > 0 
                        ? `✓ ${mutualSlots.length} Matching Window${mutualSlots.length === 1 ? "" : "s"}` 
                        : (nearSlots.length > 0 ? `⚡ ${nearSlots.length} Adjacent / Near Slots` : "No Overlap Registered")}
                    </span>
                  </div>

                  {/* 1. Mutual Direct Overlapping Windows */}
                  {mutualSlots.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {mutualSlots.map((cs, idx) => {
                        const h24 = Math.floor(cs.fromMinutes / 60);
                        const m24 = cs.fromMinutes % 60;
                        const timeVal = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
                        const dateVal = getNextDateForDay(cs.day, tournamentStartDate);
                        const isSelected = scheduleTime === timeVal && scheduleDate === dateVal;
                        const isNearest = idx === 0;

                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setScheduleDate(dateVal);
                              setScheduleTime(timeVal);
                            }}
                            style={{
                              background: isSelected ? "#f3c144" : (isNearest ? "rgba(243, 193, 68, 0.15)" : "rgba(0, 0, 0, 0.4)"),
                              color: isSelected ? "#15120c" : "#fff",
                              border: `1px solid ${isSelected ? "#f3c144" : (isNearest ? "#d4a32a" : "rgba(243, 193, 68, 0.3)")}`,
                              padding: "7px 10px",
                              borderRadius: "7px",
                              fontSize: "0.78rem",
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
                            <span style={{ fontSize: "0.7rem", opacity: 0.9, background: isSelected ? "rgba(0,0,0,0.2)" : "rgba(243, 193, 68, 0.2)", color: isSelected ? "#15120c" : "#f3c144", padding: "2px 6px", borderRadius: "4px" }}>
                              {cs.durationLabel} • Select
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* 2. Adjacent / Transition Slots */}
                  {mutualSlots.length === 0 && nearSlots.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <p style={{ margin: "0 0 4px", fontSize: "0.72rem", color: "#d5dbdb" }}>
                        🔍 <strong>Adjacent Slots (Back-to-back free periods):</strong>
                      </p>
                      {nearSlots.map((ns, idx) => {
                        const h24 = Math.floor(ns.targetMinutes / 60);
                        const m24 = ns.targetMinutes % 60;
                        const timeVal = `${String(h24).padStart(2, "0")}:${String(m24).padStart(2, "0")}`;
                        const dateVal = getNextDateForDay(ns.day, tournamentStartDate);
                        const isSelected = scheduleTime === timeVal && scheduleDate === dateVal;

                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setScheduleDate(dateVal);
                              setScheduleTime(timeVal);
                            }}
                            style={{
                              background: isSelected ? "#5dade2" : "rgba(0, 0, 0, 0.4)",
                              color: isSelected ? "#15120c" : "#fff",
                              border: `1px solid ${isSelected ? "#5dade2" : "rgba(93, 173, 226, 0.35)"}`,
                              padding: "6px 10px",
                              borderRadius: "6px",
                              fontSize: "0.75rem",
                              fontWeight: "700",
                              textAlign: "left",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              cursor: "pointer"
                            }}
                          >
                            <span>📅 {ns.day} at {ns.time}</span>
                            <span style={{ fontSize: "0.68rem", background: isSelected ? "rgba(0,0,0,0.2)" : "rgba(93, 173, 226, 0.15)", color: isSelected ? "#15120c" : "#5dade2", padding: "2px 6px", borderRadius: "4px" }}>
                              {ns.gapLabel} • Select
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* 3. Universal Campus Breaks (12:00 PM Activity Breaks & 4:00 PM After-Hours) */}
                  {mutualSlots.length === 0 && (
                    <div style={{ marginTop: nearSlots.length > 0 ? "8px" : "2px", borderTop: nearSlots.length > 0 ? "1px solid rgba(255,255,255,0.08)" : "none", paddingTop: nearSlots.length > 0 ? "6px" : "0" }}>
                      <span style={{ fontSize: "0.72rem", color: "#bab19c", fontWeight: "700", display: "block", marginBottom: "4px" }}>
                        ⚡ Universal Campus Hours (12:00 PM Breaks &amp; 4:00 PM After-Hours):
                      </span>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: "5px" }}>
                        {UNIVERSAL_CAMPUS_SLOTS.map((bSlot, bIdx) => {
                          const dateVal = getNextDateForDay(bSlot.day, tournamentStartDate);
                          const isSelected = scheduleTime === bSlot.time && scheduleDate === dateVal;
                          return (
                            <button
                              key={bIdx}
                              type="button"
                              onClick={() => {
                                setScheduleDate(dateVal);
                                setScheduleTime(bSlot.time);
                              }}
                              style={{
                                background: isSelected ? "#f3c144" : "rgba(255, 255, 255, 0.06)",
                                color: isSelected ? "#15120c" : "#ddd",
                                border: `1px solid ${isSelected ? "#f3c144" : "rgba(243, 193, 68, 0.25)"}`,
                                padding: "5px 6px",
                                borderRadius: "6px",
                                fontSize: "0.7rem",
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

            {/* Staff Match Schedule Action */}
            {isStaff && onUpdateMatch && !isByeReplacementMode && (
              <div style={{ marginTop: "14px", border: "1px dashed rgba(243, 193, 68, 0.4)", borderRadius: "10px", padding: "12px", background: "rgba(243, 193, 68, 0.05)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span style={{ fontSize: "0.82rem", fontWeight: "700", color: "#f3c144" }}>🕒 Set Match Schedule:</span>
                  {scheduleDate && (
                    <span style={{ fontSize: "0.74rem", color: "#bab19c" }}>
                      Preview: {formatPickerToSchedule(scheduleDate, scheduleTime)}
                    </span>
                  )}
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "4px" }}>
                  <input
                    type="date"
                    value={scheduleDate}
                    onChange={(e) => setScheduleDate(e.target.value)}
                    style={{ flex: 1, minWidth: "120px", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "6px 10px", borderRadius: "6px", fontSize: "0.85rem", outline: "none" }}
                  />
                  <input
                    type="time"
                    value={scheduleTime}
                    onChange={(e) => setScheduleTime(e.target.value)}
                    style={{ width: "110px", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "6px 10px", borderRadius: "6px", fontSize: "0.85rem", outline: "none" }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const formatted = formatPickerToSchedule(scheduleDate, scheduleTime);
                      if (!formatted) {
                        alert("Please pick a date first!");
                        return;
                      }
                      // The third-place match is derived from the semi-finals, so it has no
                      // match of its own to update: its time is saved on the tournament.
                      if (selectedMatchModal.isThirdPlace && !selectedMatchModal.hasStoredMatch) {
                        if (!onSetThirdPlaceTime) {
                          alert("This card cannot be scheduled from here yet.");
                          return;
                        }
                        const saved = await onSetThirdPlaceTime(formatted);
                        if (saved) setThirdPlaceSchedule(formatted);
                        setSelectedMatchModal(null);
                        return;
                      }
                      await onUpdateMatch(selectedMatchModal.id, { matchTime: formatted });
                      setSelectedMatchModal(null);
                    }}
                    style={{ background: "linear-gradient(135deg, #f3c144, #d4a32a)", color: "#15120c", border: "none", padding: "6px 14px", borderRadius: "6px", fontWeight: "bold", fontSize: "0.82rem", cursor: "pointer" }}
                  >
                    Set Time
                  </button>
                </div>
              </div>
            )}

            {/* The final's length, next to the score it explains. Staff only, final only. */}
            {isStaff && isFinalMatch && onSetFinalLength && (
              <div style={{ marginTop: "14px", border: "1px dashed rgba(243, 193, 68, 0.4)", borderRadius: "10px", padding: "12px", background: "rgba(243, 193, 68, 0.05)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.82rem", fontWeight: "700", color: "#f3c144" }}>🏁 How long is the final?</span>
                  <select
                    value={String(finalBestOf || 2)}
                    onChange={async (e) => { await onSetFinalLength(Number(e.target.value)); }}
                    style={{ background: "#15120c", color: "#f3c144", border: "1px solid #f3c144", padding: "6px 10px", borderRadius: "6px", fontWeight: "800", fontSize: "0.82rem", cursor: "pointer" }}
                  >
                    <option value="2">Best of 2 (the club's standard match)</option>
                    <option value="3">Best of 3 (first to 2)</option>
                    <option value="5">Best of 5 (first to 3)</option>
                    <option value="7">Best of 7 (first to 4)</option>
                    <option value="9">Best of 9 (first to 5)</option>
                  </select>
                </div>
                <p style={{ margin: "8px 0 0", fontSize: "0.74rem", color: "#bab19c" }}>
                  Every other round stays two games. Saving this reloads the page with the final's scores in the picker below.
                </p>
              </div>
            )}

            {/* Staff Score Submission Action. The third-place card is derived from the
                semi-finals, so it has no match document to write to; its result is saved on
                the tournament instead. Same control, same seven options, same default. */}
            {isStaff && (onUpdateMatch || onSetThirdPlaceResult) && !isByeReplacementMode && (
              <div className="match-modal-actions" style={{ marginTop: "20px", borderTop: "1px solid #36332b", paddingTop: "15px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ color: "#bab19c", fontSize: "0.88rem", fontWeight: "600" }}>Record Winner:</span>
                <select
                  value={rawMatch ? rawMatch.result : (selectedMatchModal.resultValue || "Pending")}
                  onChange={async (e) => {
                    const newResult = e.target.value;
                    try {
                      // The derived third-place card has no match: its result lives on the
                      // tournament, saved by the same route that already saves its time.
                      if (selectedMatchModal.isThirdPlace && !selectedMatchModal.hasStoredMatch) {
                        if (!onSetThirdPlaceResult) {
                          alert("This card cannot record a result from here yet.");
                          return;
                        }
                        await onSetThirdPlaceResult(newResult);
                        setSelectedMatchModal(null);
                        return;
                      }
                      await onUpdateMatch(selectedMatchModal.id, { result: newResult });
                      setSelectedMatchModal(null);
                    } catch (err) {
                      alert("Error: " + err.message);
                    }
                  }}
                  style={{
                    background: "#15120c",
                    color: "#f3c144",
                    border: "1px solid #f3c144",
                    padding: "6px 12px",
                    borderRadius: "6px",
                    fontWeight: "800",
                    fontSize: "0.85rem",
                    cursor: "pointer"
                  }}
                >
                  {knockoutResultOptions({ finalBestOf, isFinal: isFinalMatch, first: selectedMatchModal.p1.name, second: selectedMatchModal.p2.name }).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
