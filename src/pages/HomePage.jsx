import React, { useState, useEffect, useCallback, useMemo } from "react";
import Header from "../components/Header";
import Footer from "../components/Footer";
import {
  Bell, Images, Sparkles, Pin, ExternalLink,
  Calendar, MapPin, Users, Swords, Heart,
  CheckCircle2, Send,
  Mail, Copy, Check, Crown, UserPlus, UserCheck, User, X,
  ChevronLeft, ChevronRight
} from "lucide-react";
import Confetti from "react-confetti";
import { useWindowSize } from "react-use";
import { getPlayerAvatarUrl, safeFetchJson } from "../utils/api";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import { useSWRData } from "../utils/swrCache";
import { getCurrentTournamentRound, getLiveTournamentMatches } from "../utils/liveTournamentMatches";
import { HISTORICAL_TOURNAMENT_COUNT } from "../utils/historicalTournamentCount";

import { withAuthHeader } from "../utils/authHeaders";
import { TacticianGridSkeleton, LiveTournamentSkeleton } from "../components/Skeleton";
import LazyImage from "../components/LazyImage";
import DataErrorBanner from "../components/DataErrorBanner";
import "./HomePage.css";
const ANNOUNCEMENTS_URL = `${process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin)}/api/announcements`;

const CountUp = ({ end, duration = 2000, suffix = "" }) => {
  const [count, setCount] = useState(0);
  const countRef = React.useRef(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          let startTimestamp = null;
          const step = (timestamp) => {
            if (!startTimestamp) startTimestamp = timestamp;
            const progress = Math.min((timestamp - startTimestamp) / duration, 1);
            setCount(Math.floor(progress * end));
            if (progress < 1) {
              window.requestAnimationFrame(step);
            }
          };
          window.requestAnimationFrame(step);
          observer.disconnect();
        }
      },
      { threshold: 0.1 }
    );

    if (countRef.current) {
      observer.observe(countRef.current);
    }

    return () => observer.disconnect();
  }, [end, duration]);

  return <span ref={countRef}>{count}{suffix}</span>;
};

const CountdownTimer = ({ targetDate }) => {
  const [timeLeft, setTimeLeft] = useState({ days: 0, hours: 0, minutes: 0, seconds: 0 });

  useEffect(() => {
    const calculateTimeLeft = () => {
      const difference = +new Date(targetDate) - +new Date();
      if (difference > 0) {
        setTimeLeft({
          days: Math.floor(difference / (1000 * 60 * 60 * 24)),
          hours: Math.floor((difference / (1000 * 60 * 60)) % 24),
          minutes: Math.floor((difference / 1000 / 60) % 60),
          seconds: Math.floor((difference / 1000) % 60)
        });
      }
    };

    calculateTimeLeft();
    const timer = setInterval(calculateTimeLeft, 1000);
    return () => clearInterval(timer);
  }, [targetDate]);

  return (
    <div className="countdown-timer">
      <div className="countdown-item"><span className="countdown-value">{timeLeft.days}</span><span className="countdown-label">Days</span></div>
      <div className="countdown-item"><span className="countdown-value">{timeLeft.hours}</span><span className="countdown-label">Hrs</span></div>
      <div className="countdown-item"><span className="countdown-value">{timeLeft.minutes}</span><span className="countdown-label">Min</span></div>
      <div className="countdown-item"><span className="countdown-value">{timeLeft.seconds}</span><span className="countdown-label">Sec</span></div>
    </div>
  );
};

const clubRatingNumber = new Intl.NumberFormat("en-US");

const HomePage = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  // The hero photographs are the heaviest thing on the page, so each one is served as
  // WebP at the width it is displayed at, with the original JPEG as the fallback for a
  // browser that cannot take WebP. Small screens get the 800px file, not the 1600px one.
  const heroSlides = [
    "/Images/Tournaments/2024-2025/KingQuest1_1",
    "/Images/Tournaments/2024-2025/KingQuest2",
    "/Images/Tournaments/2025-2026/TeamsTournament",
    "/Images/Tournaments/2024-2025/NileUni",
    "/Images/Tournaments/2018-2019/adhamfawzy",
    "/Images/Tournaments/2025-2026/AASTUni",
  ];

  const heroBackground = (base, small) => `image-set(url("${base}-${small ? 800 : 1600}.webp") type("image/webp"), url("${base}.jpg") type("image/jpeg"))`;
  const [heroIndex, setHeroIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => setHeroIndex((prev) => (prev + 1) % heroSlides.length), 6500);
    return () => clearInterval(interval);
  }, [heroSlides.length]);

  // The cards come from the announcements API now: the club writes them in the admin
  // panel, and only what is published reaches the homepage.
  const { data: announcementsPayload } = useSWRData(
    "announcements",
    () => safeFetchJson(ANNOUNCEMENTS_URL),
    { staleTimeMs: 60000 }
  );

  const announcements = useMemo(() => {
    const list = Array.isArray(announcementsPayload) ? announcementsPayload : [];
    return list.map((item) => ({
      id: item.id || item.slug,
      slug: item.slug,
      pinned: Boolean(item.pinned),
      category: item.category || "club",
      categoryLabel: item.categoryLabel || "Club",
      title: item.title,
      // The card shows the opening paragraph and can open the rest in place: an
      // announcement no longer has a page of its own to send a reader to.
      description: String(item.body || "").split(/\n{2,}/)[0],
      body: String(item.body || ""),
      hasMore: String(item.body || "").split(/\n{2,}/).filter((part) => part.trim()).length > 1,
      date: item.date || "",
      link: item.link || "",
      linkLabel: item.linkLabel || "",
    }));
  }, [announcementsPayload]);

  // The announcement opened over the homepage, if any. A card opens it rather than
  // sending the reader to a page of its own.
  const [openAnnouncement, setOpenAnnouncement] = useState(null);

  useEffect(() => {
    if (!openAnnouncement) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setOpenAnnouncement(null); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [openAnnouncement]);

  const pinnedAnnouncement = announcements.find((a) => a.pinned);
  const otherAnnouncements = announcements.filter((a) => !a.pinned);

  // eslint-disable-next-line no-unused-vars
  const [winnersMenuOpen, setWinnersMenuOpen] = useState(false);
  const [activeLightboxIndex, setActiveLightboxIndex] = useState(null);

  const galleryImages = [
    { src: "/Images/Tournaments/2020-2021/WomanTournament.jpg", title: "Women's Tournament", detail: "2020–21 season" },
    { src: "/Images/Tournaments/2024-2025/CareerFair.jpg", title: "Meet the chess club", detail: "ZC Career Fair · 2024–25" },
    { src: "/Images/Tournaments/2023-2024/Knockout24.jpg", title: "Knockout Championship", detail: "2023–24 season" },
  ];

  const handleNextLightbox = useCallback(() => {
    setActiveLightboxIndex((prev) => (prev !== null ? (prev + 1) % galleryImages.length : null));
  }, [galleryImages.length]);

  const handlePrevLightbox = useCallback(() => {
    setActiveLightboxIndex((prev) => (prev !== null ? (prev > 0 ? prev - 1 : galleryImages.length - 1) : null));
  }, [galleryImages.length]);

  // Keyboard navigation for Lightbox
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (activeLightboxIndex === null) return;
      if (e.key === "Escape") setActiveLightboxIndex(null);
      if (e.key === "ArrowRight") handleNextLightbox();
      if (e.key === "ArrowLeft") handlePrevLightbox();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeLightboxIndex, handleNextLightbox, handlePrevLightbox]);

  // Window size for Confetti
  const { width, height } = useWindowSize();

  // Dynamic tournament & avatar data from backend
  const [customAvatars, setCustomAvatars] = useState({});
  const [liveStats, setLiveStats] = useState({ members: null, matches: null, tournaments: null });
  const [featuredLiveEvent, setFeaturedLiveEvent] = useState(null);
  const [liveTournament, setLiveTournament] = useState(null);
  const [clockNow, setClockNow] = useState(() => new Date());
  const [tournamentsList, setTournamentsList] = useState([]);
  const [puzzleTournamentsList, setPuzzleTournamentsList] = useState([]);
  const [registeredUsers, setRegisteredUsers] = useState([]);

  // Campus Tacticians Community Network State
  const [selectedTactician, setSelectedTactician] = useState(null);
  const [tacticianModalOpen, setTacticianModalOpen] = useState(false);
  const [tacticianCheers, setTacticianCheers] = useState({});
  const [challengeTimeControl, setChallengeTimeControl] = useState("3+2 Blitz");
  const [challengeLocation, setChallengeLocation] = useState("Academic Building Lounge");
  const [challengeSent, setChallengeSent] = useState(false);
  const [modalCheered, setModalCheered] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Social & Admin State
  const loggedInEmail = localStorage.getItem("adminEmail") || localStorage.getItem("userEmail") || "";
  const isSignedIn = Boolean(localStorage.getItem("adminToken") && loggedInEmail);
  const memberName = localStorage.getItem("userName") || loggedInEmail.split("@")[0] || "Tactician";
  const userRole = localStorage.getItem("userRole") || "member";
  const isAdmin = userRole === "admin" || (loggedInEmail && loggedInEmail.toLowerCase() === "chesszc@zewailcity.edu.eg");
  const [followingState, setFollowingState] = useState({});
  const [copiedEmail, setCopiedEmail] = useState(null);


  const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

  useEffect(() => {
    const timerId = window.setInterval(() => setClockNow(new Date()), 30_000);
    return () => window.clearInterval(timerId);
  }, []);

  const fetchHomepagePayload = useCallback(async () => {
    try {
      const data = await safeFetchJson(`${API_BASE}/api/homepage`, { headers: withAuthHeader() });
      if (data && typeof data === "object" && (Array.isArray(data.tournaments) || Array.isArray(data.users))) {
        return data;
      }
    } catch (err) {
      // Fallback to parallel individual endpoints if combined endpoint is unavailable
    }

    const [liveRes, tournamentsRes, puzzlesRes, usersRes] = await Promise.allSettled([
      safeFetchJson(`${API_BASE}/api/tournaments/live`),
      safeFetchJson(`${API_BASE}/api/tournaments`),
      safeFetchJson(`${API_BASE}/api/puzzle-tournaments`),
      safeFetchJson(`${API_BASE}/api/users`, { headers: withAuthHeader() }),
    ]);

    const allRejected = [liveRes, tournamentsRes, puzzlesRes, usersRes].every((r) => r.status === "rejected");
    if (allRejected) {
      throw new Error(tournamentsRes.reason?.message || "Unable to reach the server. Please try again.");
    }

    const tournaments = tournamentsRes.status === "fulfilled" && Array.isArray(tournamentsRes.value) ? tournamentsRes.value : [];
    const puzzleTournaments = puzzlesRes.status === "fulfilled" && Array.isArray(puzzlesRes.value) ? puzzlesRes.value : [];
    const users = usersRes.status === "fulfilled" && Array.isArray(usersRes.value) ? usersRes.value : [];
    const liveTournamentData = liveRes.status === "fulfilled" ? liveRes.value : null;

    return {
      liveTournament: liveTournamentData,
      tournaments,
      puzzleTournaments,
      users,
      profile: null,
    };
  }, [API_BASE]);

  const homepageCacheKey = `homepage:${loggedInEmail ? loggedInEmail.toLowerCase() : "guest"}`;
  const {
    data: homepageData,
    error: homepageError,
    isLoading: homepageLoading,
    isValidating: homepageValidating,
    retry: retryHomepage,
  } = useSWRData(homepageCacheKey, fetchHomepagePayload, {
    staleTimeMs: 30000,
  });

  const clubChessComStrength = homepageData?.clubChessComStrength;
  const hasClubChessComStrength = Number.isInteger(clubChessComStrength?.memberCount)
    && clubChessComStrength.memberCount > 0
    && Number.isFinite(clubChessComStrength?.average)
    && clubChessComStrength.average > 0;

  // Apply homepage payload into component state whenever cached or fresh data arrives
  useEffect(() => {
    if (!homepageData) return;

    const tList = Array.isArray(homepageData.tournaments) ? homepageData.tournaments : [];
    const puzzleList = Array.isArray(homepageData.puzzleTournaments) ? homepageData.puzzleTournaments : [];
    const uList = Array.isArray(homepageData.users) ? homepageData.users : [];

    setTournamentsList(tList);
    setPuzzleTournamentsList(puzzleList);

    const completedTournaments = tList.filter((t) => t.status === "Completed");
    let totalMatches = 0;
    tList.forEach((t) => {
      totalMatches += t.matchesCount ?? t.matches?.length ?? 0;
    });
    setLiveStats({
      tournaments: completedTournaments.length,
      matches: Math.max(totalMatches, 100),
      members: uList.length > 0 ? uList.length : null,
    });

    const now = new Date();
    const chessEvents = tList
      .filter((t) => t.startDate && ["Upcoming", "Ongoing", "In Progress"].includes(t.status))
      .map((t) => ({
        ...t,
        eventKind: "tournament",
        eventState: t.status === "Upcoming" ? "upcoming" : "live",
      }));

    const puzzleEvents = puzzleList
      .filter((p) => p.startDate)
      .map((p) => {
        const start = new Date(`${p.startDate}T${p.startTime || "00:00"}:00`);
        const end = p.endDate ? new Date(`${p.endDate}T${p.endTime || "23:59"}:59`) : null;
        return {
          ...p,
          eventKind: "puzzle",
          eventState: start > now ? "upcoming" : !end || end >= now ? "live" : "completed",
        };
      })
      .filter((p) => p.eventState !== "completed");

    const featuredEvent = [...chessEvents, ...puzzleEvents].sort((a, b) => {
      if (a.eventState !== b.eventState) return a.eventState === "live" ? -1 : 1;
      return new Date(a.startDate) - new Date(b.startDate);
    })[0];
    if (featuredEvent) setFeaturedLiveEvent(featuredEvent);

    const ongoingFromList = tList
      .filter((t) => t.status === "Ongoing" || t.status === "In Progress")
      .sort((left, right) => new Date(right.startDate || 0) - new Date(left.startDate || 0))[0];
    if (homepageData.liveTournament) {
      setLiveTournament(homepageData.liveTournament);
    } else if (ongoingFromList) {
      setLiveTournament((current) => current || ongoingFromList);
    }

    const valid = uList.filter((u) => u._id);
    if (valid.length > 0) {
      setRegisteredUsers(valid);
      const cheerMap = {};
      valid.forEach((u) => {
        const c = u.cheers || 0;
        if (u.name) {
          cheerMap[u.name] = c;
          cheerMap[u.name.trim()] = c;
        }
      });
      setTacticianCheers((prev) => ({ ...prev, ...cheerMap }));

      if (loggedInEmail) {
        const followMap = {};
        valid.forEach((u) => {
          followMap[u._id] = Boolean(u.isFollowing);
        });
        setFollowingState(followMap);
      }
    }
  }, [homepageData, loggedInEmail]);

  // Load avatars AFTER main homepage content has rendered so heavy base64 strings never block initial paint
  const [avatarsReadyToLoad, setAvatarsReadyToLoad] = useState(false);
  useEffect(() => {
    if (homepageLoading) return undefined;
    let cancelled = false;
    const trigger = () => {
      if (!cancelled) setAvatarsReadyToLoad(true);
    };
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      const idleId = window.requestIdleCallback(trigger, { timeout: 300 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
      };
    }
    const timer = window.setTimeout(trigger, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [homepageLoading]);

  const { data: avatarsPayload } = useSWRData(
    avatarsReadyToLoad ? "players_avatars" : null,
    () => safeFetchJson(`${API_BASE}/api/players/avatars`),
    { staleTimeMs: 60000, enabled: avatarsReadyToLoad }
  );

  useEffect(() => {
    if (avatarsPayload?.avatars) {
      setCustomAvatars((prev) => ({ ...prev, ...avatarsPayload.avatars }));
    }
  }, [avatarsPayload]);

  const handleCopyEmail = (email, e) => {
    if (e) e.stopPropagation();
    navigator.clipboard.writeText(email);
    setCopiedEmail(email);
    setTimeout(() => setCopiedEmail(null), 2500);
  };

  const handleToggleFollow = async (targetEmail, targetName, e) => {
    if (e) e.stopPropagation();
    if (!loggedInEmail) {
      alert("Please log in with your Zewail City account to follow tacticians!");
      window.location.href = "/?login=true";
      return;
    }
    const cleanTarget = String(targetEmail || '').trim();
    if (!cleanTarget) return;

    const current = !!followingState[cleanTarget];
    setFollowingState(prev => ({ ...prev, [cleanTarget]: !current }));

    try {
      const res = await fetch(`${API_BASE}/api/users/follow`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ targetUserId: cleanTarget })
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.isFollowing === "boolean") {
          setFollowingState(prev => ({ ...prev, [cleanTarget]: data.isFollowing }));
          setRegisteredUsers(prev => prev.map(u => {
            if (u._id === cleanTarget) {
              return { ...u, isFollowing: data.isFollowing };
            }
            return u;
          }));
        }
      }
    } catch (err) {
      console.warn("Follow toggle warning:", err.message);
      setFollowingState(prev => ({ ...prev, [cleanTarget]: current }));
    }
  };

  const handleOpenTacticianModal = (tactician) => {
    setSelectedTactician(tactician);
    setTacticianModalOpen(true);
    setChallengeSent(false);
    setModalCheered(false);
  };

  const handleModalCheer = async () => {
    if (!selectedTactician) return;
    const name = selectedTactician.name;
    const email = selectedTactician.email;
    const cleanEmail = email ? email.toLowerCase() : "";
    // Optimistic update
    setTacticianCheers((prev) => ({
      ...prev,
      ...(name ? { [name]: (prev[name] || 0) + 1 } : {}),
      ...(cleanEmail ? { [cleanEmail]: (prev[cleanEmail] || 0) + 1 } : {})
    }));
    setModalCheered(true);
    setTimeout(() => setModalCheered(false), 2000);

    // Persist to server
    if (selectedTactician._id || email || name) {
      try {
        const res = await fetch(`${API_BASE}/api/users/cheer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUserId: selectedTactician._id,
            targetName: name || '',
            cheererName: localStorage.getItem('userName') || ''
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.cheers === 'number') {
            setTacticianCheers(prev => ({
              ...prev,
              ...(name ? { [name]: data.cheers } : {}),
              ...(cleanEmail ? { [cleanEmail]: data.cheers } : {})
            }));
          }
        }
      } catch (err) {
        console.warn('Modal cheer sync failed:', err.message);
      }
    }
  };

  const handleSendChallenge = async (e) => {
    e.preventDefault();
    setChallengeSent(true);
    if (selectedTactician?._id) {
      try {
        await fetch(`${API_BASE}/api/challenges`, {
          method: "POST",
          headers: withAuthHeader({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            fromName: localStorage.getItem("userName") || (loggedInEmail ? loggedInEmail.split("@")[0] : "Campus Visitor"),
            targetUserId: selectedTactician._id,
            timeControl: challengeTimeControl,
            location: challengeLocation,
            message: `Challenge dispatched from Home Page showcase for a ${challengeTimeControl} match at ${challengeLocation}.`
          })
        });
      } catch (err) {
        console.warn("Could not record challenge:", err.message);
      }
    }
  };

  const handleCopyInviteText = (targetTactician) => {
    const sender = localStorage.getItem("userName") || (loggedInEmail ? loggedInEmail.split("@")[0] : "A member");
    const target = targetTactician ? targetTactician.name : "tactician";
    const inviteText = `⚔️ Hey ${target}! I challenge you to a ${challengeTimeControl} chess match at ${challengeLocation}. Ready to play? — ${sender} (ZC Chess Club)`;
    navigator.clipboard.writeText(inviteText);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2500);
  };


  const campusTacticians = registeredUsers.map((u) => {
    const emailKey = "";
    const fideRating = u.fideRating || 0;
    const chessComRating = u.chessComRating || 0;
    const lichessRating = u.lichessRating || 0;
    const topRating = Math.max(fideRating, chessComRating, lichessRating);

    // 1. Leadership Check
    const isLeader = ["president", "vice_president", "admin", "hr", "pr", "oc", "media", "trainer", "officer"].includes(u.role) ||
      (Array.isArray(u.clubRoles) && u.clubRoles.length > 0) ||
      emailKey.includes("chesszc@zewailcity.edu.eg");

    // 2. Champions Check
    const wonTournament = (tournamentsList || []).some(t =>
      (t.winner && (t.winner.toLowerCase() === (u.name || "").toLowerCase() || t.winner.toLowerCase() === emailKey)) ||
      (Array.isArray(t.podium) && t.podium.some(p => p && p.name && (p.name.toLowerCase() === (u.name || "").toLowerCase() || p.name.toLowerCase() === emailKey)))
    );
    const wonPuzzle = (puzzleTournamentsList || []).some(pt =>
      (Array.isArray(pt.leaderboard) && pt.leaderboard.slice(0, 3).some(l => l && (l.email?.toLowerCase() === emailKey || l.name?.toLowerCase() === (u.name || "").toLowerCase())))
    );
    const isHistoricalChamp = ["abdelrahman mohamed", "abdelwahab hamdi", "mohamed eslam", "omar tarek", "youssef ghanem", "ahmed hassan", "bosy ayman", "poussy ayman", "omar ezz"].some(champ => (u.name || "").toLowerCase().includes(champ));
    const bioMentionsChamp = (u.bio || "").toLowerCase().includes("champion") || (u.bio || "").toLowerCase().includes("1st place") || (u.bio || "").toLowerCase().includes("gold");
    const hasChessTitle = !!(u.chessTitle && u.chessTitle.trim());

    const isChampion = hasChessTitle || wonTournament || wonPuzzle || isHistoricalChamp || bioMentionsChamp || topRating >= 1500 || u.role === "president" || u.role === "vice_president";

    // 3. Active Player Check: all registered players who have ratings, activity, or club membership
    const isActivePlayer = true;

    const title = u.major
      ? `🎓 ${u.major}${u.batch ? ` (Batch ${u.batch})` : ''}`
      : topRating > 0
        ? `⚡ Rated Contender (${topRating} Elo)`
        : "♟️ Zewailian Tactician";

    const badge = u.role === "president"
      ? "👑 President"
      : u.role === "vice_president"
        ? "⭐ Vice President"
        : u.role === "admin"
          ? "👑 High Board"
          : u.role === "oc"
            ? "🏆 OC Head"
            : u.role === "vice_head_oc"
              ? "⭐ OC Vice Head"
            : u.role === "hr"
              ? "🤝 HR Head"
              : u.role === "vice_head_hr"
                ? "⭐ HR Vice Head"
              : u.role === "pr"
                ? "📢 PR Head"
                : u.role === "vice_head_pr"
                  ? "⭐ PR Vice Head"
                : u.role === "media"
                  ? "🎨 Media Head"
                  : u.role === "vice_head_media"
                    ? "⭐ Media Vice Head"
                  : u.role === "trainer"
                    ? "♟️ Head Trainer"
                    : u.role === "vice_head_trainer"
                      ? "⭐ Training Vice Head"
                      : u.role === "member_trainer"
                        ? "🎓 Trainer Member"
                    : u.role === "trainee"
                      ? "🎯 Trainee"
                      : u.role === "officer"
                        ? "⚡ Officer"
                        : u.chessTitle
                          ? `👑 ${u.chessTitle}`
                          : (topRating > 0 ? `⚡ ${topRating} Elo` : isChampion ? "🏆 Champion" : "🎓 ZC Student");

    return {
      name: u.name || emailKey.split("@")[0],
      _id: u._id,
      isSelf: u.isSelf,
      isFollowing: u.isFollowing,
      role: u.role || "member",
      clubRoles: u.clubRoles || [],
      title,
      isLeader,
      isChampion,
      isActivePlayer,
      badge,
      fideRating,
      chessComRating,
      lichessRating,
      topRating,
      major: u.major || "Zewail City",
      batch: u.batch || "ZC",
      opening: u.favOpening || "",
      favOpening: u.favOpening || "",
      bio: u.bio || "",
      cheers: (u.email && tacticianCheers[u.email.toLowerCase()] !== undefined) ? tacticianCheers[u.email.toLowerCase()] : (tacticianCheers[u.name] ?? u.cheers ?? 0),
      verified: u.verified !== undefined ? u.verified : true,
      profileImage: u.profileImage || ""
    };
  });

  // Show follow recommendations, not the current user's own profile card.
  const displayedTacticians = campusTacticians
    .filter(player => !player.isSelf)
    .slice(0, 3);

  const featuredAnnouncement = featuredLiveEvent
    ? {
      ...pinnedAnnouncement,
      // The card is now the live event, not the announcement it borrowed its shape from.
      // It gets its own id so expanding one card never expands the other, and it has no
      // body to open, because the text above is written from the event itself.
      id: `live-${featuredLiveEvent.id || featuredLiveEvent.title || featuredLiveEvent.name || "event"}`,
      body: "",
      hasMore: false,
      category: featuredLiveEvent.eventKind === "puzzle" ? "puzzle" : "tournament",
      categoryLabel: featuredLiveEvent.eventKind === "puzzle" ? "Puzzle Challenge" : "Tournament",
      title: featuredLiveEvent.title || featuredLiveEvent.name,
      description: featuredLiveEvent.eventKind === "puzzle"
        ? `${featuredLiveEvent.title} is live in the ZC tactics arena. Register, solve the puzzles, and climb the leaderboard.`
        : `${featuredLiveEvent.title || featuredLiveEvent.name} is on the club calendar. Check the schedule, register your place, and compete for the podium.`,
      date: featuredLiveEvent.startDate,
      // The live event is the one card that carries a picture: its own if the calendar
      // gives one, otherwise a current-season image that exists in public/Images/Tournaments.
      image: featuredLiveEvent.image || (featuredLiveEvent.eventKind === "puzzle"
        ? "/Images/Tournaments/2025-2026/PuzzleChallenge.jpg"
        : "/Images/Tournaments/2025-2026/KingQuest4.jpg"),
      link: featuredLiveEvent.eventKind === "puzzle" ? "/puzzlechallenge" : "/tournaments",
      linkLabel: featuredLiveEvent.eventKind === "puzzle" ? "Enter Puzzle Arena" : "View Tournament"
    }
    : pinnedAnnouncement;

  // A live club event takes the featured slot while it runs, and the pinned
  // announcement must not disappear with it: it moves to the top of the list below.
  const newsCards = featuredLiveEvent ? announcements : otherAnnouncements;
  const historicalChampionships = HISTORICAL_TOURNAMENT_COUNT;
  const championshipCount = Math.max(liveStats.tournaments || 0, historicalChampionships);

  const liveSchedule = getLiveTournamentMatches(liveTournament, clockNow);
  // Faces on the live board come from the server's member-keyed map, so both sides of a
  // match resolve the same way; the global name map is only a backstop.
  const liveBoardAvatars = { ...customAvatars, ...(liveTournament?.playerAvatars || {}) };
  const liveTournamentType = (liveTournament?.type || "").toLowerCase();
  const isLiveKnockout = liveTournamentType.includes("knockout") || liveTournamentType.includes("elimination");

  return (
    <div className="homepage">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />
      <main>

      {/* 👑 Executive Administrator Mode Active Ribbon */}
      {isAdmin && (
        <div className="home-admin-ribbon">
          <div className="admin-ribbon-left">
            <span className="admin-ribbon-badge">
              <Crown size={14} /> Executive Admin
            </span>
            <span className="admin-ribbon-text">
              Active Administrator: <strong>{loggedInEmail || "chesszc@zewailcity.edu.eg"}</strong>. You have full oversight over all tactician dossiers, pairings & roles.
            </span>
          </div>
          <div className="admin-ribbon-links">
            <a href="/profile" className="admin-ribbon-btn">
              Admin Profile &amp; Inbox
            </a>
            <a href="/admin?tab=add-tournament" className="admin-ribbon-btn highlight">
              + Create Championship
            </a>
          </div>
        </div>
      )}

      {/* Hero Section */}
      <section className="hero-section" id="hero">
        <div className="hero-slideshow" aria-hidden="true">
          {heroSlides.map((src, i) => (
            <div
              key={src}
              className={`hero-slide${i === heroIndex ? " active" : ""}`}
              style={{ backgroundImage: i === heroIndex || i === (heroIndex + 1) % heroSlides.length ? heroBackground(src, width < 700) : "none" }}
            />
          ))}
        </div>
        <div className="hero-overlay" />
        <div className="hero-layout">
          <div className="hero-content">
            <div className="hero-badge">
              <Sparkles size={13} />
              <span>ZC Chess Club · Tournament memories</span>
            </div>
            <h1>{isSignedIn ? `Welcome back, ${memberName}` : "Your next move starts here"}</h1>
            <p>
              {isSignedIn
                ? "Find your next tournament, meet club players, and keep your chess journey moving."
                : "Play, learn, and compete with the Zewail City chess community."}
            </p>

            <div className="hero-buttons">
              <a href={isSignedIn ? "/community" : "/signup"} className="explore-btn">
                {isSignedIn ? "Open your community" : "Join the club"} <span className="btn-emoji">♟</span>
              </a>
              <a href="/chesshub" className="explore-btn">
                Chess Hub <span className="btn-emoji">⚔️</span>
              </a>
            </div>

          {/* Quick Metrics Strip — Live from API */}
          <div className={`hero-quick-stats${hasClubChessComStrength ? " hero-quick-stats-with-rating" : ""}`}>
            <div className="hero-stat-item">
              <span className="hero-stat-num">
                {liveStats.members != null
                  ? <CountUp end={liveStats.members} suffix="+" />
                  : <CountUp end={20} suffix="+" />}
              </span>
              <span className="hero-stat-lbl">Active Members</span>
            </div>
            <div className="hero-stat-divider" />
            <div className="hero-stat-item">
              <span className="hero-stat-num">
                <CountUp end={championshipCount} suffix="+" />
              </span>
              <span className="hero-stat-lbl">Championships &amp; Arenas</span>
            </div>
            {hasClubChessComStrength && (
              <>
                <div className="hero-stat-divider" />
                <div className="hero-stat-item hero-stat-club-rating">
                  <span className="hero-stat-num">{clubRatingNumber.format(clubChessComStrength.average)}</span>
                  <span className="hero-stat-lbl hero-stat-rating-label"><span>AVG CHESS.COM</span><span>RATING</span></span>
                  <span className="hero-stat-sample">from {clubRatingNumber.format(clubChessComStrength.memberCount)} rated {clubChessComStrength.memberCount === 1 ? "member" : "members"}</span>
                </div>
              </>
            )}
          </div>

          {/* Hero Slide Navigation Dots */}
          <div className="hero-slide-dots" role="group" aria-label="Hero background image selector">
            {heroSlides.map((_, idx) => (
              <button
                key={idx}
                type="button"
                className={`hero-dot${idx === heroIndex ? " active" : ""}`}
                onClick={() => setHeroIndex(idx)}
                aria-label={`Slide ${idx + 1}`}
                aria-current={idx === heroIndex ? "true" : undefined}
              />
            ))}
          </div>

          </div>

          {/* Hero Slide Navigation Chevrons */}
          <button
            type="button"
            className="hero-nav-btn hero-nav-prev"
            onClick={() => setHeroIndex((prev) => (prev - 1 + heroSlides.length) % heroSlides.length)}
            aria-label="Previous tournament photo"
          >
            <ChevronLeft size={22} />
          </button>
          <button
            type="button"
            className="hero-nav-btn hero-nav-next"
            onClick={() => setHeroIndex((prev) => (prev + 1) % heroSlides.length)}
            aria-label="Next tournament photo"
          >
            <ChevronRight size={22} />
          </button>

        </div>
      </section>

      {/* 🔴 Live Running Tournament Banner */}
      {homepageError && (
        <div style={{ maxWidth: "1240px", margin: "16px auto 0", padding: "0 16px" }}>
          <DataErrorBanner
            message={homepageError.message}
            hasCachedData={Boolean(homepageData)}
            onRetry={retryHomepage}
            isRetrying={homepageValidating}
          />
        </div>
      )}

      {homepageLoading && !liveTournament ? (
        <section className="live-tourney-banner-section" aria-label="Loading live tournament">
          <LiveTournamentSkeleton />
        </section>
      ) : liveTournament && (
        <section className="live-tourney-banner-section">
          <div className="live-tourney-container">
            <div className="live-tourney-left">
              <div className="live-pulse-badge">
                <span className="live-pulse-dot"></span>
                <span className="live-pulse-text">
                  {isLiveKnockout ? "LIVE KNOCKOUT SERIES IN PROGRESS" : "LIVE TOURNAMENT IN PROGRESS"}
                </span>
              </div>
              <h2 className="live-tourney-heading">
                {liveTournament.title || liveTournament.name || "King's Quest IV Championship"}
              </h2>
              <div className="live-tourney-submeta">
                <span className="live-round-badge">
                  ⚔️ Round {getCurrentTournamentRound(liveTournament, clockNow) || "—"} Active
                </span>
                <span className="live-tourney-meta">
                  <span className="live-meta-type">{liveTournament.type || "Swiss System"}</span>
                  <span className="live-meta-sep" aria-hidden="true">·</span>
                  <span className="live-meta-venue" title={liveTournament.location || "Academic Building Lounge"}>
                    {liveTournament.location || "Academic Building Lounge"}
                  </span>
                </span>
              </div>
            </div>

            <div className="live-tourney-center">
              <div className="live-board-preview-card">
                <span className="live-board-header-tag">
                  {liveSchedule.matches.length
                    ? liveSchedule.phase === "live"
                      ? `${liveSchedule.matches.length} ${isLiveKnockout ? "SERIES" : `MATCH${liveSchedule.matches.length === 1 ? "" : "ES"}`} IN PROGRESS`
                      : `${liveSchedule.matches.length} ${isLiveKnockout ? "SERIES" : `MATCH${liveSchedule.matches.length === 1 ? "" : "ES"}`} UP NEXT`
                    : isLiveKnockout ? "SERIES SCHEDULE" : "MATCH SCHEDULE"}
                </span>
                {liveSchedule.matches.length ? (
                  <div className="live-board-match-list">
                    {liveSchedule.matches.map(({ match, scheduledAt }, index) => {
                      const scheduledLabel = new Intl.DateTimeFormat(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit"
                      }).format(scheduledAt);
                      const roundNumber = match.round || liveTournament.currentRound || "—";
                      return (
                        <div className="live-board-match-item" key={match._id || `${match.matchCode || index}-${scheduledAt.toISOString()}`}>
                          <div className="live-board-match-meta">
                            <span>{match.matchCode || `Board ${index + 1}`}</span>
                            <time dateTime={scheduledAt.toISOString()}>
                              {isLiveKnockout
                                ? liveSchedule.phase === "live" ? "SERIES LIVE" : "SERIES START"
                                : liveSchedule.phase === "live" ? "LIVE" : "UP NEXT"} · {scheduledLabel}
                            </time>
                          </div>
                          <div className="live-board-players-row">
                            <div className="live-player-cell live-player-white">
                              <div className="live-avatar-frame">
                                <LazyImage
                                  src={getPlayerAvatarUrl(match.white, liveBoardAvatars)}
                                  alt={match.white}
                                  width={48}
                                  height={48}
                                  circle
                                  className="live-avatar-img"
                                />
                                <span className="live-color-indicator white-indicator" title="Playing White">⚪</span>
                              </div>
                              <span className="live-player-name">{match.white}</span>
                              <span className="live-player-score">
                                White{isLiveKnockout ? " • Game 1" : ""} • Round {roundNumber}
                              </span>
                            </div>
                            <div className="live-vs-divider">
                              <span className="live-swords-icon">⚔️</span>
                              <span className="live-vs-text">VS</span>
                            </div>
                            <div className="live-player-cell live-player-black">
                              <div className="live-avatar-frame">
                                <LazyImage
                                  src={getPlayerAvatarUrl(match.black, liveBoardAvatars)}
                                  alt={match.black}
                                  width={48}
                                  height={48}
                                  circle
                                  className="live-avatar-img"
                                />
                                <span className="live-color-indicator black-indicator" title="Playing Black">⚫</span>
                              </div>
                              <span className="live-player-name">{match.black}</span>
                              <span className="live-player-score">
                                Black{isLiveKnockout ? " • Game 1" : ""} • Round {roundNumber}
                              </span>
                            </div>
                          </div>
                          {isLiveKnockout && (
                            <p className="live-knockout-series-note">
                              Game 2: {match.black} as White, {match.white} as Black. A 1–1 tie after Game 2 goes to Armageddon.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="live-board-empty">No live or upcoming match has a scheduled date and time.</p>
                )}
              </div>
            </div>

            <div className="live-tourney-right">
              <a
                href={`/tournamentdetails?id=${liveTournament._id || '6aa0079fa457e9dc7b1adac1'}`}
                className="live-tourney-cta-btn"
              >
                <span>Watch Live Standings & Bracket</span>
                <ExternalLink size={16} />
              </a>
              <span className="live-players-status">
                <Users size={13} /> {liveTournament.players || (liveTournament.playersList ? liveTournament.playersList.length : 10)} Tacticians Competing Now
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Club Pillars Section */}
      <section className="pillars-section">
        <div className="pillars-header">
          <span className="pillars-badge">⚔️ The ZC Chess Experience</span>
          <h2>Find your place in the club</h2>
          <p>Compete, improve your game, and represent Zewail City.</p>
        </div>
        <div className="pillars-grid">
          <a href="/tournaments" className="pillar-card premium-card">
            <div className="pillar-icon-box">🏆</div>
            <h3>Play &amp; compete</h3>
            <p>Join Swiss, blitz, and knockout tournaments.</p>
            <span className="pillar-link-label">Explore tournaments <span aria-hidden="true">→</span></span>
          </a>
          <a href="/puzzlechallenge" className="pillar-card premium-card">
            <div className="pillar-icon-box">🧠</div>
            <h3>Build your skills</h3>
            <p>Practice tactics and sharpen your decision-making.</p>
            <span className="pillar-link-label">Train with puzzles <span aria-hidden="true">→</span></span>
          </a>
          <a href="/history?tab=events" className="pillar-card premium-card">
            <div className="pillar-icon-box">🏛️</div>
            <h3>Represent ZC</h3>
            <p>See the teams and events that take ZC beyond campus.</p>
            <span className="pillar-link-label">Explore club history <span aria-hidden="true">→</span></span>
          </a>
        </div>
      </section>

      <div className="section-divider" />

      {/* News & Announcements Section */}
      <section className="news-section" id="news">
        <div className="news-section-header">
          <div className="news-badge">
            <Bell size={14} />
            <span>Club Updates &amp; Bulletins</span>
          </div>
          <h2>News &amp; Announcements</h2>
          <p className="news-subtitle">
            Stay tuned with the latest tournament schedules, tactical puzzle challenges, and official club announcements.
          </p>
        </div>

        {/* Featured / Pinned announcement */}
        {featuredAnnouncement && (
          <div className="news-featured-card">
            {/* A plain announcement stays text-only, as she asked. The live event's card
                keeps its picture, which is the card that had one before the announcement
                images were removed. */}
            <div
              className={`news-featured-image${featuredLiveEvent && featuredAnnouncement.image ? " news-featured-image--photo" : ""}`}
              style={featuredLiveEvent && featuredAnnouncement.image
                ? { backgroundImage: `url("${featuredAnnouncement.image}")` }
                : undefined}
            >
              <div className="news-featured-overlay" />
              <div className="news-featured-body">
                <div className="news-featured-badges">
                  <span className="news-pin-badge">
                    <Pin size={11} />
                    Pinned
                  </span>
                  <span className={`news-category-tag news-category-tag--${featuredAnnouncement.category}`}>
                    {featuredAnnouncement.categoryLabel}
                  </span>
                </div>
                <h3 className="news-featured-title">{featuredAnnouncement.title}</h3>
                <p className="news-featured-desc">{featuredAnnouncement.description}</p>
                {featuredLiveEvent && featuredLiveEvent.startDate && (
                  <div className="news-live-countdown-wrap">
                    <span className="news-countdown-label">⏳ {featuredLiveEvent.eventState === "live" ? "Live now" : `${featuredLiveEvent.title} starts in:`}</span>
                    {featuredLiveEvent.eventState === "upcoming" && <CountdownTimer targetDate={`${featuredLiveEvent.startDate}T${featuredLiveEvent.startTime || "00:00"}:00`} />}
                  </div>
                )}
                <div className="news-featured-footer">
                  <span className="news-date">
                    <Calendar size={13} />
                    {featuredAnnouncement.date}
                  </span>
                  <span className="news-featured-actions">
                    {featuredAnnouncement.hasMore && (
                      <button
                        type="button"
                        className="news-cta-btn news-cta-btn--ghost"
                        onClick={() => setOpenAnnouncement(featuredAnnouncement)}
                      >
                        Read more
                      </button>
                    )}
                    {featuredAnnouncement.link && (
                      <a href={featuredAnnouncement.link} className="news-cta-btn">
                        {featuredAnnouncement.linkLabel}
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Smaller announcement cards */}
        {newsCards.length > 0 && (
          <div className="news-cards-grid">
            {newsCards.map((item) => (
              <div key={item.id} className="news-mini-card">
                <div className="news-mini-header">
                  <span className={`news-category-tag news-category-tag--${item.category}`}>
                    {item.categoryLabel}
                  </span>
                  <span className="news-date">
                    <Calendar size={12} />
                    {item.date}
                  </span>
                </div>
                <h3 className="news-mini-title">{item.title}</h3>
                <p className="news-mini-desc">{item.description}</p>
                <div className="news-mini-actions">
                  {item.hasMore && (
                    <button
                      type="button"
                      className="news-mini-link"
                      onClick={() => setOpenAnnouncement(item)}
                    >
                      Read more →
                    </button>
                  )}
                  {item.link && (
                    <a href={item.link} className="news-mini-link">
                      {item.linkLabel || "Open"} →
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {openAnnouncement && (
          <div
            className="news-modal-backdrop"
            role="presentation"
            onClick={(event) => { if (event.target === event.currentTarget) setOpenAnnouncement(null); }}
          >
            <div className="news-modal" role="dialog" aria-modal="true" aria-labelledby="news-modal-title">
              <button
                type="button"
                className="news-modal-close"
                onClick={() => setOpenAnnouncement(null)}
                aria-label="Close the announcement"
              >
                <X size={18} />
              </button>
              <div className="news-modal-meta">
                <span className={`news-category-tag news-category-tag--${openAnnouncement.category}`}>
                  {openAnnouncement.categoryLabel}
                </span>
                {openAnnouncement.date && (
                  <span className="news-date">
                    <Calendar size={13} />
                    {openAnnouncement.date}
                  </span>
                )}
              </div>
              <h3 id="news-modal-title" className="news-modal-title">{openAnnouncement.title}</h3>
              <div className="news-modal-body">
                {String(openAnnouncement.body || openAnnouncement.description || "")
                  .split(/\n{2,}/)
                  .filter((part) => part.trim())
                  .map((part, index) => <p key={index}>{part}</p>)}
              </div>
              {openAnnouncement.link && (
                <a href={openAnnouncement.link} className="news-cta-btn news-modal-cta">
                  {openAnnouncement.linkLabel || "Open"}
                  <ExternalLink size={13} />
                </a>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="section-divider" />

      {/* 👥 ZC Chess Club Community — Interactive Member Roster & Social Feed (Signed-in only) */}
      {isSignedIn && (
      <section className="tacticians-section" id="players">
        <div className="players-follow-heading">
          <h3>Players to follow</h3>
          <a href="/community">Explore <span aria-hidden="true">›</span></a>
        </div>
        <div className="tacticians-grid">
          {(homepageLoading || (homepageData?.users?.length > 0 && registeredUsers.length === 0)) ? (
            <div style={{ gridColumn: "1 / -1" }}>
              <TacticianGridSkeleton count={3} />
            </div>
          ) : displayedTacticians.length > 0 ? (
            displayedTacticians.map((player, idx) => {
              const isSelf = Boolean(player.isSelf);
              return (
                <div
                  key={player._id || idx}
                  className={`tactician-card premium-card ${isSelf ? "is-self-card" : ""}`}
                  onClick={() => handleOpenTacticianModal(player)}
                >
                  <div className="tactician-card-header">
                    <div className="tactician-avatar-wrap">
                      <LazyImage
                        src={resolveMemberAvatar(player, getPlayerAvatarUrl(player.name, customAvatars))}
                        alt={player.name}
                        width={56}
                        height={56}
                        circle
                        className="tactician-avatar-img"
                      />
                    </div>
                    <div className="tactician-header-meta">
                      {isSelf ? <span className="tactician-badge-pill self-pill">✨ You</span> : (
                        <span className={`tactician-badge-pill ${player.role === 'president' ? 'president' : player.role === 'vice_president' ? 'vice-president' : player.role === 'admin' ? 'admin' : ''}`}>
                          {player.badge}
                        </span>
                      )}
                      {player.email && <span className="tactician-email-chip" onClick={(e) => handleCopyEmail(player.email, e)} title={`Click to copy ${player.email}`}>
                        <Mail size={11} /><span>{player.email.split('@')[0]}</span>{copiedEmail === player.email ? <Check size={10} className="copy-ok" /> : <Copy size={10} />}
                      </span>}
                    </div>
                  </div>
                  <div className="tactician-body">
                    <div className="tactician-title-row"><h3 className="tactician-name">{player.name}</h3>{isAdmin && <a href={`/profile?name=${encodeURIComponent(player.name || '')}`} className="tactician-card-admin-pill" onClick={(e) => e.stopPropagation()} title="Admin Controls"><Crown size={11} /> Admin</a>}</div>
                    <p className="tactician-title">{player.title}</p>
                    {Array.isArray(player.clubRoles) && player.clubRoles.length > 0 && <div className="tactician-club-roles-row">{player.clubRoles.map((cr, cIdx) => <span key={cIdx} className="tactician-club-role-chip" title={`${cr.position} of ${cr.department}`}>{cr.position === "President" || cr.position === "Head" ? "👑" : "✨"} {cr.position} ({cr.department.replace("Executive High Board", "High Board").replace("Tournament Organizing Committee", "OC").replace("Human Resources", "HR").replace("Public Relations", "PR").replace("Multimedia & Design", "Media").replace("Training & Masterclasses", "Trainer").replace("Trainee Development Pathway", "Trainee")})</span>)}</div>}
                    {(player.fideRating > 0 || player.chessComRating > 0 || player.lichessRating > 0) && <div className="tactician-ratings-row" style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', margin: '4px 0 2px' }}>{player.fideRating > 0 && <span className="admin-rating-chip fide" style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', border: '1px solid rgba(59, 130, 246, 0.3)' }}>FIDE {player.fideRating}</span>}{player.chessComRating > 0 && <span className="admin-rating-chip chesscom" style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: 'rgba(34, 197, 94, 0.15)', color: '#4ade80', border: '1px solid rgba(34, 197, 94, 0.3)' }}>C.com {player.chessComRating}</span>}{player.lichessRating > 0 && <span className="admin-rating-chip lichess" style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', border: '1px solid rgba(245, 158, 11, 0.3)' }}>Lichess {player.lichessRating}</span>}</div>}
                    <div className="tactician-opening-box"><span className="opening-label">Fav. Opening:</span><span className="opening-val">{player.favOpening || player.opening || "Flexible"}</span></div>
                  </div>
                  {isSelf ? <div className="tactician-card-footer" onClick={(e) => e.stopPropagation()}><a href="/profile" className="tactician-self-profile-btn" title="Manage your profile and view your challenge invitations"><User size={14} /><span>Manage My Profile</span></a></div> : <div className="tactician-card-footer follow-card-footer" onClick={(e) => e.stopPropagation()}><button type="button" aria-pressed={Boolean(followingState[player._id] ?? player.isFollowing)} aria-label={`${(followingState[player._id] ?? player.isFollowing) ? "Unfollow" : "Follow"} ${player.name}`} className={`tactician-suggestion-follow ${(followingState[player._id] ?? player.isFollowing) ? "active" : ""}`} onClick={(e) => handleToggleFollow(player._id, player.name, e)}>{(followingState[player._id] ?? player.isFollowing) ? <><UserCheck size={15} /> Following</> : <><UserPlus size={15} /> Follow</>}</button></div>}
                </div>
              );
            })
          ) : <div className="empty-tacticians-notice glass-panel" style={{ gridColumn: "1 / -1", textAlign: "center", padding: "40px 20px", color: "#94a3b8" }}><p style={{ fontSize: "1.1rem", marginBottom: "8px", color: "#f8fafc" }}>No registered tacticians in this category.</p><p style={{ fontSize: "0.9rem" }}>Players will automatically appear here once they create their website account!</p></div>}
        </div>

      </section>
      )}

      <div className="section-divider" />

      {/* Visiting chess champions */}
      <section className="gm-legacy-section" id="grandmaster-legacy">
        <div className="gm-legacy-header">
          <div className="gm-legacy-badge">
            <span>♞</span>
            <span>Once Upon a Board</span>
          </div>
          <h2>A GM and WGM at Zewail City</h2>
          <p className="gm-legacy-subtitle">
            Adham Fawzy and Shahenda Wafa brought top-level chess to campus through masterclasses and simultaneous exhibitions.
          </p>
        </div>

        <div className="gm-legacy-showcase">
          <a
            className="gm-legacy-event-link"
            href="/history?tab=events"
            aria-label="View the 2018 History event featuring Adham Fawzy and Shahenda Wafa"
          >
            <div className="gm-legacy-feature-image">
              <LazyImage
                src="/Images/Tournaments/2018-2019/shahenda-adham.jpg"
                alt="Adham Fawzy and Shahenda Wafa visiting Zewail City Chess Club"
                width={640}
                height={380}
                fallbackSrc="/Images/Tournaments/2018-2019/shahenda-adham.jpg"
              />
              <div className="gm-legacy-image-caption">
                <span>Zewail City · 2018</span>
                <strong>Masterclasses &amp; simultaneous exhibitions</strong>
              </div>
            </div>
          </a>

          <div className="gm-legacy-guests">
            <article className="gm-guest-card gm-guest-card--adham">
              <LazyImage
                src="/Images/Tournaments/2018-2019/adham-fawzy-profile.png"
                alt="Adham Fawzy"
                width={76}
                height={76}
                circle
                fallbackSrc="/Icons/unknown.png"
              />
              <div>
                <span className="gm-guest-role">Grandmaster · GM</span>
                <h3>Adham Fawzy</h3>
                <p>Played a simultaneous exhibition with Zewail City students.</p>
                <a className="gm-fide-link" href="https://ratings.fide.com/profile/10613129" target="_blank" rel="noreferrer" aria-label="View Adham Fawzy's official FIDE profile">
                  Official FIDE profile <ExternalLink size={13} aria-hidden="true" />
                </a>
              </div>
            </article>
            <article className="gm-guest-card gm-guest-card--shahenda">
              <LazyImage
                src="/Images/Tournaments/2018-2019/shahenda-wafa-profile.png"
                alt="Shahenda Wafa"
                width={76}
                height={76}
                circle
                fallbackSrc="/Icons/unknown.png"
              />
              <div>
                <span className="gm-guest-role">Woman Grandmaster · WGM</span>
                <h3>Shahenda Wafa</h3>
                <p>Shared her experience in a campus exhibition.</p>
                <a className="gm-fide-link" href="https://ratings.fide.com/profile/10609962" target="_blank" rel="noreferrer" aria-label="View Shahenda Wafa's official FIDE profile">
                  Official FIDE profile <ExternalLink size={13} aria-hidden="true" />
                </a>
              </div>
            </article>
            <a href="/history?tab=events" className="gm-legacy-link">
              Explore the full story <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </section>

      <div className="section-divider" />

      {/* ♟️ Interactive Player Profile & Challenge Modal */}
      {tacticianModalOpen && selectedTactician && (
        <div className="tactician-modal-overlay" onClick={() => setTacticianModalOpen(false)}>
          <div className="tactician-modal-content" onClick={(e) => e.stopPropagation()}>
            <button
              className="tactician-modal-close"
              onClick={() => setTacticianModalOpen(false)}
              aria-label="Close Profile"
            >
              <X size={18} />
            </button>

            {modalCheered && (
              <Confetti width={width} height={height} recycle={false} numberOfPieces={80} />
            )}

            <div className="tactician-modal-header">
              <div className="tactician-modal-avatar-frame">
                <LazyImage
                  src={resolveMemberAvatar(selectedTactician, getPlayerAvatarUrl(selectedTactician.name, customAvatars))}
                  alt={selectedTactician.name}
                  width={88}
                  height={88}
                  circle
                  eager
                  className="tactician-modal-avatar"
                />
                <span className="tactician-modal-glow"></span>
              </div>
              <div className="tactician-modal-hero-info">
                <div className="tactician-modal-badge">{selectedTactician.badge}</div>
                <h2 className="tactician-modal-name">{selectedTactician.name}</h2>
                <p className="tactician-modal-title">{selectedTactician.bio ? selectedTactician.bio : "Zewail City Chess Club Tactician"}</p>

                {/* Email Display with Copy */}
                {selectedTactician.email && (
                  <div
                    className="modal-email-chip"
                    onClick={() => handleCopyEmail(selectedTactician.email)}
                    title="Click to copy student email"
                  >
                    <Mail size={13} />
                    <span>{selectedTactician.email}</span>
                    {copiedEmail === selectedTactician.email ? (
                      <span className="copy-tag ok"><Check size={11} /> Copied!</span>
                    ) : (
                      <span className="copy-tag"><Copy size={11} /> Copy</span>
                    )}
                  </div>
                )}

                <div className="tactician-modal-chips-row">
                  {selectedTactician.major && <span className="modal-chip">🎓 {selectedTactician.major}</span>}
                  {selectedTactician.batch && <span className="modal-chip">Class of {selectedTactician.batch}</span>}
                </div>
              </div>
            </div>

            {/* Direct Profile Link Row */}
            <div className="tactician-modal-links-bar">
              <a
                href={`/profile?name=${encodeURIComponent(selectedTactician.name || '')}`}
                className="btn-modal-full-profile"
              >
                <span>View Full Profile, Tournaments &amp; Accolades ➔</span>
              </a>

              {isAdmin && (
                <a
                  href={`/profile?name=${encodeURIComponent(selectedTactician.name || '')}`}
                  className="btn-modal-admin-ctrl"
                >
                  <Crown size={14} />
                  <span>Admin Controls (Manage User)</span>
                </a>
              )}
            </div>

            {/* Ratings & Real Profile Stats Strip */}
            <div className="tactician-modal-stats-grid">
              <div className="modal-stat-box">
                <span className="modal-stat-num">{selectedTactician.fideRating > 0 ? selectedTactician.fideRating : "—"}</span>
                <span className="modal-stat-label">FIDE Elo</span>
              </div>
              <div className="modal-stat-box">
                <span className="modal-stat-num">{selectedTactician.chessComRating > 0 ? selectedTactician.chessComRating : "—"}</span>
                <span className="modal-stat-label">Chess.com</span>
              </div>
              <div className="modal-stat-box">
                <span className="modal-stat-num">{selectedTactician.lichessRating > 0 ? selectedTactician.lichessRating : "—"}</span>
                <span className="modal-stat-label">Lichess</span>
              </div>
              <div className="modal-stat-box">
                <span className="modal-stat-num">{(selectedTactician.followers || []).length}</span>
                <span className="modal-stat-label">Followers</span>
              </div>
            </div>

            {/* Bio & Tactical Details */}
            <div className="tactician-modal-section">
              <h4>Tactical Attributes &amp; Preferences</h4>

              <div className="tactician-attributes-row">
                <div className="attribute-item">
                  <span className="attr-label">Signature Opening:</span>
                  <span className="attr-val">{selectedTactician.favOpening || selectedTactician.opening || "Flexible Openings"}</span>
                </div>
                <div className="attribute-item">
                  <span className="attr-label">Campus Role:</span>
                  <span className="attr-val">{selectedTactician.badge || "🎓 ZC Student"}</span>
                </div>
              </div>
            </div>

            {/* Cheer & Challenge Actions */}
            <div className="tactician-modal-actions-box">
              <div className="tactician-cheer-action-row">
                <button
                  className={`modal-cheer-cta ${modalCheered ? "active" : ""}`}
                  onClick={handleModalCheer}
                >
                  <Heart size={16} className={modalCheered ? "fill-heart" : ""} />
                  <span>Cheer for {selectedTactician.name.split(' ')[0]} ({(selectedTactician.email && tacticianCheers[selectedTactician.email.toLowerCase()] !== undefined) ? tacticianCheers[selectedTactician.email.toLowerCase()] : (tacticianCheers[selectedTactician.name] || selectedTactician.cheers || 0)})</span>
                </button>
                {loggedInEmail && selectedTactician._id && !selectedTactician.isSelf && (
                  <button
                    className={`tactician-follow-btn ${(followingState[selectedTactician._id] ?? selectedTactician.isFollowing) ? "active" : ""}`}
                    style={{ padding: "8px 16px", borderRadius: "10px", fontSize: "0.85rem", fontWeight: 700 }}
                    onClick={(e) => handleToggleFollow(selectedTactician._id, selectedTactician.name, e)}
                  >
                    {(followingState[selectedTactician._id] ?? selectedTactician.isFollowing) ? (
                      <>
                        <UserCheck size={14} />
                        <span>Following</span>
                      </>
                    ) : (
                      <>
                        <UserPlus size={14} />
                        <span>Follow</span>
                      </>
                    )}
                  </button>
                )}
                <span className="cheer-hint">Cheer & connect with your campus friends!</span>
              </div>

              {/* Challenge Form */}
              <div className="tactician-challenge-form-wrapper">
                <h4 className="challenge-form-title">
                  <Swords size={16} />
                  <span>Send a Friendly Campus Challenge</span>
                </h4>

                {challengeSent ? (
                  <div className="challenge-sent-alert">
                    <CheckCircle2 size={24} className="challenge-check-icon" />
                    <div>
                      <h5>Challenge Invitation Recorded!</h5>
                      <p>An in-app invitation for a {challengeTimeControl} match at {challengeLocation} has been delivered to {selectedTactician.name}'s account.</p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSendChallenge} className="campus-challenge-form">
                    <div className="challenge-inputs-row">
                      <div className="challenge-input-group">
                        <label>Time Control</label>
                        <select
                          value={challengeTimeControl}
                          onChange={(e) => setChallengeTimeControl(e.target.value)}
                        >
                          <option value="3+2 Blitz">⚡ 3+2 Blitz</option>
                          <option value="5+3 Blitz">⚡ 5+3 Blitz</option>
                          <option value="10+0 Rapid">⏱️ 10+0 Rapid</option>
                          <option value="15+10 Rapid">⏱️ 15+10 Rapid</option>
                          <option value="30+0 Classical">🏛️ 30+0 Classical</option>
                        </select>
                      </div>

                      <div className="challenge-input-group">
                        <label>Campus Venue</label>
                        <select
                          value={challengeLocation}
                          onChange={(e) => setChallengeLocation(e.target.value)}
                        >
                          <option value="Academic Building Lounge">Academic Building Lounge</option>
                          <option value="Zone E Chess Corner">Zone E Chess Corner</option>
                          <option value="Student Union Courtyard">Student Union Courtyard</option>
                          <option value="Online (Chess.com / Lichess)">Online (Chess.com / Lichess)</option>
                        </select>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: "10px", marginTop: "12px" }}>
                      <button
                        type="button"
                        className="ppm-btn-message"
                        onClick={() => handleCopyInviteText(selectedTactician)}
                        style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", padding: "10px", borderRadius: "10px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", color: "#eee", cursor: "pointer", fontSize: "0.82rem", fontWeight: 700 }}
                      >
                        {copiedInvite ? <Check size={14} style={{ color: "#2ecc71" }} /> : <Copy size={14} />}
                        <span>{copiedInvite ? "Copied! 📋" : "Copy Invite Text"}</span>
                      </button>
                      <button type="submit" className="challenge-submit-btn" style={{ flex: 1 }}>
                        <Send size={15} />
                        <span>Issue Campus Challenge</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}



      <div className="section-divider" />

      {/* Gallery Section */}
      <section className="gallery-section" id="gallery">
        <div className="gallery-section-header">
          <div className="gallery-badge">
            <Images size={14} />
            <span>Moments &amp; Memories</span>
          </div>
          <h2>Photo Gallery</h2>
          <p className="gallery-subtitle">A few moments from club life, across the years.</p>
        </div>
        <div className="gallery-grid">
          {galleryImages.map((moment, i) => (
            <button
              key={i}
              className="gallery-card premium-card"
              type="button"
              onClick={() => setActiveLightboxIndex(i)}
              aria-label={`View ${moment.title}, ${moment.detail}`}
            >
              <div
                className="gallery-image"
                style={{ backgroundImage: `url(${moment.src})` }}
              >
                <div className="gallery-card-caption">
                  <strong>{moment.title}</strong>
                  <span>{moment.detail}</span>
                </div>
              </div>
            </button>
          ))}
        </div>

        <div className="gallery-footer-action">
          <a className="gallery-archive-link" href="/history?tab=events">
            <span>Explore Full Event &amp; Photo Archive</span>
            <span className="gallery-archive-arrow" aria-hidden="true">→</span>
          </a>
        </div>
      </section>

      {/* 🖼️ Gallery Lightbox Modal */}
      {activeLightboxIndex !== null && (
        <div className="gallery-lightbox-overlay" onClick={() => setActiveLightboxIndex(null)}>
          <div className="gallery-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button
              className="lightbox-close-btn"
              onClick={() => setActiveLightboxIndex(null)}
              aria-label="Close Lightbox"
            >
              <X size={18} />
            </button>

            {/* Navigation buttons */}
            <button
              className="lightbox-nav-btn lightbox-prev-btn"
              onClick={handlePrevLightbox}
              aria-label="Previous image"
            >
              ‹
            </button>

            <div className="lightbox-image-wrapper">
              <img
                src={galleryImages[activeLightboxIndex].src}
                alt={`${galleryImages[activeLightboxIndex].title} · ${galleryImages[activeLightboxIndex].detail}`}
                className="lightbox-img"
              />
            </div>

            <button
              className="lightbox-nav-btn lightbox-next-btn"
              onClick={handleNextLightbox}
              aria-label="Next image"
            >
              ›
            </button>

            <div className="lightbox-footer">
              <span className="lightbox-counter">
                Moment {activeLightboxIndex + 1} of {galleryImages.length}
              </span>
              <p className="lightbox-caption">
                {galleryImages[activeLightboxIndex].title} · {galleryImages[activeLightboxIndex].detail}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="section-divider" />

      {/* Location Section
      <section className="location-section" id="location">
        <div className="location-section-header">
          <div className="location-badge">
            <MapPin size={14} />
            <span>Campus Headquarters</span>
          </div>
          <h2>Find Us on Campus</h2>
          <p className="location-subtitle">
            We're based at Zewail City of Science and Technology. Visit us to play, learn, and grow your chess skills!
          </p>
        </div>
        <div className="location-map-wrapper">
          <iframe
            src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d13829.260647009416!2d31.057944756637557!3d29.941612099605063!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x145851c4e4764643%3A0xc68aa33599a96301!2sZewail%20City%20of%20Science%20and%20Technology!5e0!3m2!1sen!2seg!4v1787918469421!5m2!1sen!2seg"
            width="100%"
            height="400"
            style={{ border: 0, borderRadius: "16px" }}
            allowFullScreen=""
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            title="Zewail City Location"
          />
        </div>
      </section> */}

      </main>
      <Footer />
    </div>
  );
};

export default HomePage;
