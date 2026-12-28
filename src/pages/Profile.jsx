import React, { useState, useEffect, useRef, useCallback } from "react";
import { driver } from "driver.js";
import { cclTourCloseHandler, getCclTourStage, setCclTourStage, startCclSettingsStep } from "../utils/cclTour";
import "driver.js/dist/driver.css";
import ProfileChessSection from "../components/ProfileChessSection";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { safeFetchJson, safeSetLocalStorage, compressImage, getPlayerAvatarUrl } from "../utils/api";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import { buildClubBadges } from "../utils/clubBadges";
import ClubAccolades from "../components/ClubAccolades";
import { getUserTournamentAchievements, getHistoricalTournamentsForUser, ALL_HISTORICAL_PLAYERS } from "../utils/tournamentWinners";
import { findCommonFreeSlots, timeStringToMinutes, minutesToTimeString } from "../utils/availabilityMatcher";
import { generateWinnerCertificate } from "../utils/certificateGenerator";
import { withAuthHeader } from "../utils/authHeaders";
import { Link as RouterLink } from "react-router-dom";
import { ProfileSkeleton, ListRowsSkeleton } from "../components/Skeleton";
import MemberReviewsModal from "../components/MemberReviewsModal";
import "../components/ChessHub.css";
import { 
  Trophy, 
  Award, 
  Shield, 
  Swords, 
  Star, 
  Copy, 
  Check, 
  ExternalLink, 
  Camera, 
  Settings, 
  Phone, 
  BookOpen, 
  Crown, 
  Flame, 
  Share2, 
  Sparkles, 
  User, 
  Calendar, 
  Hash, 
  Target, 
  ChevronRight,
  Lock,
  Compass,
  CheckCircle2,
  Clock,
  UserPlus,
  UserCheck,
  Send,
  Heart,
  X,
  Search,
  Users,
  Plus,
  Trash2,
  BarChart3,
  TrendingUp
} from "lucide-react";
import "./Profile.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
const GOOGLE_CLIENT_ID = process.env.REACT_APP_GOOGLE_CLIENT_ID || "963065836254-h2pdhhkdgt5c9p4vim5ervkdc13iqhl9.apps.googleusercontent.com";
const TRAINING_SKILL_LABELS = {
  new: "Brand New",
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced"
};

export const FIDE_TITLE_NAMES = {
  GM: "Grandmaster (GM)",
  IM: "International Master (IM)",
  FM: "FIDE Master (FM)",
  CM: "Candidate Master (CM)",
  WGM: "Woman Grandmaster (WGM)",
  WIM: "Woman International Master (WIM)",
  WFM: "Woman FIDE Master (WFM)",
  WCM: "Woman Candidate Master (WCM)",
  NM: "National Master (NM)"
};

export const getValidFideTitle = (title) => {
  if (!title) return null;
  const clean = title.trim().toUpperCase();
  if (FIDE_TITLE_NAMES[clean]) return FIDE_TITLE_NAMES[clean];
  const foundKey = Object.keys(FIDE_TITLE_NAMES).find(
    k => FIDE_TITLE_NAMES[k].toLowerCase() === title.toLowerCase().trim()
  );
  if (foundKey) return FIDE_TITLE_NAMES[foundKey];
  return null;
};

export const deriveAuthorityRoleFromClubRoles = (clubRoles, fallbackRole = 'member') => {
  if (Array.isArray(clubRoles) && clubRoles.length > 0) {
    if (clubRoles.some(r => r.department === 'Executive High Board' && r.position === 'President')) return 'president';
    if (clubRoles.some(r => r.department === 'Executive High Board' && r.position === 'Vice President')) return 'vice_president';
    if (clubRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Head')) return 'oc';
    if (clubRoles.some(r => r.department === 'Human Resources' && r.position === 'Head')) return 'hr';
    if (clubRoles.some(r => r.department === 'Public Relations' && r.position === 'Head')) return 'pr';
    if (clubRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Head')) return 'media';
    if (clubRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Head')) return 'trainer';
    if (clubRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Vice Head')) return 'vice_head_oc';
    if (clubRoles.some(r => r.department === 'Human Resources' && r.position === 'Vice Head')) return 'vice_head_hr';
    if (clubRoles.some(r => r.department === 'Public Relations' && r.position === 'Vice Head')) return 'vice_head_pr';
    if (clubRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Vice Head')) return 'vice_head_media';
    if (clubRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Vice Head')) return 'vice_head_trainer';
    if (clubRoles.some(r => r.department === 'Tournament Organizing Committee' && r.position === 'Member')) return 'member_oc';
    if (clubRoles.some(r => r.department === 'Human Resources' && r.position === 'Member')) return 'member_hr';
    if (clubRoles.some(r => r.department === 'Public Relations' && r.position === 'Member')) return 'member_pr';
    if (clubRoles.some(r => r.department === 'Multimedia & Design' && r.position === 'Member')) return 'member_media';
    if (clubRoles.some(r => r.department === 'Training & Masterclasses' && r.position === 'Member')) return 'member_trainer';
    if (clubRoles.some(r => r.department === 'Executive High Board')) return 'president';
    if (clubRoles.some(r => r.department === 'Trainee Development Pathway')) return 'trainee';
  }
  if (fallbackRole === 'admin') return 'president';
  return fallbackRole || 'member';
};

export default function Profile() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  const queryParams = new URLSearchParams(window.location.search);
  // A page can ask to get the member back after they connect (the Collegiate League prompt does).
  // Only an in-app path is honoured, so the parameter can never send anyone off the site.
  // The Collegiate League walkthrough continues here when a member arrives from the league prompt.
  const cclTourRef = useRef(null);
  const isCclTourEntry = new URLSearchParams(window.location.search).get("cclTour") === "1";
  const settingsReturnTo = (() => {
    const raw = new URLSearchParams(window.location.search).get("returnTo") || "";
    return /^\/(?!\/)/.test(raw) ? raw : "";
  })();
  const queryId = queryParams.get("id");
  const queryEmail = queryParams.get("email");
  const queryName = queryParams.get("name");
  const isKnockoutAvailabilityWalkthrough = queryParams.get("walkthrough") === "knockout-availability";
  const requestedWalkthroughReturnTo = queryParams.get("returnTo");
  const walkthroughReturnTo = requestedWalkthroughReturnTo &&
    requestedWalkthroughReturnTo.startsWith("/") &&
    !requestedWalkthroughReturnTo.startsWith("//") &&
    !requestedWalkthroughReturnTo.startsWith("/\\")
    ? requestedWalkthroughReturnTo
    : "/tournaments";
  
  const loggedInEmail = localStorage.getItem("adminEmail") || localStorage.getItem("userEmail") || "";
  const loggedInRole = localStorage.getItem("userRole") || "member";
  const isAdmin = loggedInRole === "admin" || (loggedInEmail && (
    loggedInEmail.toLowerCase() === "chesszc@zewailcity.edu.eg" ||
    loggedInEmail.toLowerCase().includes("poussy.ayman") ||
    loggedInEmail.toLowerCase().includes("bosy.ayman") ||
    loggedInEmail.toLowerCase().includes("poussyayman")
  ));
  
  // An explicit identity in the URL (?id / ?email / ?name) always wins. Treating ?id=
  // as "no target" made /profile?id=... load the signed-in visitor's own profile.
  const hasExplicitTarget = Boolean(queryId || queryEmail || queryName);
  const targetEmail = queryEmail || (queryName ? null : loggedInEmail);
  const isOwnProfile = !hasExplicitTarget ||
    Boolean(queryEmail && loggedInEmail && queryEmail.toLowerCase() === loggedInEmail.toLowerCase()) ||
    Boolean(queryId && localStorage.getItem("userId") && queryId === localStorage.getItem("userId"));
  const isTrainingStaff = ['trainer', 'vice_head_trainer', 'member_trainer'].includes(loggedInRole);
  const canViewProgress = isOwnProfile || isTrainingStaff || isAdmin;

  const [activeTab, setActiveTab] = useState(() => (
    queryParams.get("tab") === "settings"
      ? "settings"
      : queryParams.get("tab") === "reviews" && isOwnProfile
      ? "reviews"
      : queryParams.get("tab") === "availability"
      ? "availability"
      : queryParams.get("tab") === "progress" && canViewProgress
        ? "progress"
        : "overview"
  )); // 'overview' | 'progress' | 'reviews' | 'tournaments' | 'challenges' | 'settings' | 'admin'
  // ---- Account controls: what email you get, deactivating, asking for deletion ----
  const [accountSettings, setAccountSettings] = useState({ emailScope: 'all', deactivatedAt: null, deletionRequestedAt: null });
  const [accountPassword, setAccountPassword] = useState('');
  const [accountBusy, setAccountBusy] = useState('');
  const [accountMessage, setAccountMessage] = useState('');
  const [accountError, setAccountError] = useState('');
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [confirmDeletion, setConfirmDeletion] = useState(false);


  useEffect(() => {
    if (!isOwnProfile || !localStorage.getItem('adminToken')) return undefined;
    let cancelled = false;
    fetch(`${API_BASE}/api/account/settings`, { headers: withAuthHeader() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data !== 'object') return;
        // Merge, never replace: a response that omits a field must not blank the control.
        setAccountSettings((prev) => ({ ...prev, ...data }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOwnProfile]);

  const saveEmailScope = async (scope) => {
    setAccountBusy('scope');
    setAccountError('');
    setAccountMessage('');
    try {
      const res = await fetch(`${API_BASE}/api/account/email-preferences`, {
        method: 'PUT',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ scope })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save that.');
      setAccountSettings((prev) => ({ ...prev, emailScope: data.emailScope }));
      setAccountMessage('Saved. This is the same setting the unsubscribe link in our emails changes.');
    } catch (err) {
      setAccountError(err.message);
    } finally {
      setAccountBusy('');
    }
  };

  const deactivateAccount = async () => {
    setAccountBusy('deactivate');
    setAccountError('');
    setAccountMessage('');
    try {
      const res = await fetch(`${API_BASE}/api/account/deactivate`, {
        method: 'POST',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ password: accountPassword })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not deactivate the account.');
      ['adminToken', 'userEmail', 'userName', 'userRole', 'userId', 'userAvatar'].forEach((key) => localStorage.removeItem(key));
      window.location.href = '/';
    } catch (err) {
      setAccountError(err.message);
      setAccountBusy('');
    }
  };

  const requestDeletion = async () => {
    setAccountBusy('deletion');
    setAccountError('');
    setAccountMessage('');
    try {
      const res = await fetch(`${API_BASE}/api/account/deletion-request`, {
        method: 'POST',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not record the request.');
      setAccountSettings((prev) => ({ ...prev, deletionRequestedAt: data.deletionRequestedAt }));
      setConfirmDeletion(false);
      setAccountMessage('Your request is recorded and the organisers have been notified. Nothing has been deleted.');
    } catch (err) {
      setAccountError(err.message);
    } finally {
      setAccountBusy('');
    }
  };

  const availabilityWalkthroughRef = useRef(null);
  const chessIdentitySavedRef = useRef(false);
  const [walkthroughChessUsername, setWalkthroughChessUsername] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [profile, setProfile] = useState(() => {
    if (isOwnProfile && loggedInEmail) {
      const cachedAvatar = localStorage.getItem("userAvatar");
      const cachedName = localStorage.getItem("userName");
      const cachedRole = localStorage.getItem("userRole");
      return {
        email: loggedInEmail,
        name: cachedName || loggedInEmail.split("@")[0],
        role: cachedRole || "member",
        profileImage: (cachedAvatar && cachedAvatar !== "null" && cachedAvatar !== "undefined") ? cachedAvatar : ""
      };
    }
    return null;
  });

  // Head-to-head and the statistics block, from stored results only. Null until it is known
  // that the member has at least one completed game.
  const [headToHead, setHeadToHead] = useState(null);
  // The counts behind the badge shelf that the profile payload does not already carry:
  // predictions, weekly puzzle challenges and Chess Hub nights. Read-only, from the same
  // records those features show.
  const [memberBadges, setMemberBadges] = useState(null);
  // The statistics block is public data about whoever's profile this is, so it loads for every
  // profile, signed in or not.
  useEffect(() => {
    const memberName = profile && profile.name;
    if (!memberName) return undefined;
    let statsCancelled = false;
    fetch(`${API_BASE}/api/members/head-to-head?name=${encodeURIComponent(memberName)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (statsCancelled) return;
        // Nothing to show for a member with no completed games, so the section stays away.
        setHeadToHead(data && Array.isArray(data.opponents) && data.opponents.length > 0 ? data : null);
      })
      .catch(() => { if (!statsCancelled) setHeadToHead(null); });
    return () => { statsCancelled = true; };
  }, [profile]);

  useEffect(() => {
    const memberId = profile?.id || profile?._id;
    if (!memberId) return undefined;
    let cancelled = false;
    fetch(`${API_BASE}/api/members/${encodeURIComponent(memberId)}/badges`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled) setMemberBadges(data); })
      .catch(() => { if (!cancelled) setMemberBadges(null); });
    return () => { cancelled = true; };
  }, [profile]);

  const savedChessIdentity = (profile?.chessComProfileLinked && profile.chessComUsername)
    || (profile?.lichessProfileLinked && profile.lichessUsername) || "";
  const profileLoaded = Boolean(profile?.id);
  useEffect(() => { chessIdentitySavedRef.current = Boolean(savedChessIdentity); }, [savedChessIdentity]);

  // The Chess.com handle a game can be opened against. Only a linked account counts: an
  // address typed into the profile but never confirmed is not proof the account is theirs.
  const chessGameUsername = profile?.chessComProfileLinked && profile?.chessComUsername
    ? String(profile.chessComUsername).trim()
    : "";

  const [tournaments, setTournaments] = useState([]);
  const [progressHistory, setProgressHistory] = useState(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState("");
  const [assessmentTier, setAssessmentTier] = useState("beginner");
  const [assessmentNotes, setAssessmentNotes] = useState("");
  const [assessmentSaving, setAssessmentSaving] = useState(false);
  const [assessmentError, setAssessmentError] = useState("");
  const [assessmentSuccess, setAssessmentSuccess] = useState("");
  const [isLoading, setIsLoading] = useState(!profile);
  const [error, setError] = useState("");
  const [copiedField, setCopiedField] = useState(null);
  const [showReviewsModal, setShowReviewsModal] = useState(false);
  const [myReviewsData, setMyReviewsData] = useState(null);
  const [myReviewsLoading, setMyReviewsLoading] = useState(false);
  const [myReviewsError, setMyReviewsError] = useState("");

  // Social Following & Challenge State
  const [isFollowing, setIsFollowing] = useState(false);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [followersList, setFollowersList] = useState([]);
  const [followingList, setFollowingList] = useState([]);
  const [networkModalOpen, setNetworkModalOpen] = useState(false);
  const [networkModalTab, setNetworkModalTab] = useState("followers"); // 'followers' | 'following'
  const [networkSearch, setNetworkSearch] = useState("");
  const [isNetworkLoading, setIsNetworkLoading] = useState(false);
  const [challenges, setChallenges] = useState([]);
  const [challengeModalOpen, setChallengeModalOpen] = useState(false);
  const [challengeTimeControl, setChallengeTimeControl] = useState("3+2 Blitz");
  const [challengeLocation, setChallengeLocation] = useState("Academic Building Lounge");
  const [challengeMessage, setChallengeMessage] = useState("");
  const [challengeSuccess, setChallengeSuccess] = useState("");
  const [cheered, setCheered] = useState(false);
  const [cheerCount, setCheerCount] = useState(0);

const DEPARTMENT_POSITIONS = {
  "Executive High Board": [
    { value: "President", label: "👑 President (Club Leader)" },
    { value: "Vice President", label: "⭐ Vice President (Deputy Club Leader)" }
  ],
  "Human Resources": [
    { value: "Head", label: "👑 Head of HR (Department Leader)" },
    { value: "Vice Head", label: "⭐ Vice Head of HR (Deputy Leader)" },
    { value: "Member", label: "✨ HR Member (Committee Member)" }
  ],
  "Public Relations": [
    { value: "Head", label: "👑 Head of PR (Department Leader)" },
    { value: "Vice Head", label: "⭐ Vice Head of PR (Deputy Leader)" },
    { value: "Member", label: "✨ PR Member (Committee Member)" }
  ],
  "Tournament Organizing Committee": [
    { value: "Head", label: "👑 Head of OC (Department Leader)" },
    { value: "Vice Head", label: "⭐ Vice Head of OC (Deputy Leader)" },
    { value: "Member", label: "✨ OC Member (Committee Member)" }
  ],
  "Multimedia & Design": [
    { value: "Head", label: "👑 Head of Multimedia (Department Leader)" },
    { value: "Vice Head", label: "⭐ Vice Head of Multimedia (Deputy Leader)" },
    { value: "Member", label: "✨ Multimedia Member (Committee Member)" }
  ],
  "Training & Masterclasses": [
    { value: "Head", label: "👑 Head of Training (Department Leader)" },
    { value: "Vice Head", label: "⭐ Vice Head of Training (Deputy Leader)" },
    { value: "Member", label: "✨ Trainer Member (Committee Member)" }
  ],
  "Trainee Development Pathway": [
    { value: "Trainee", label: "♟️ Dedicated Trainee" }
  ]
};

const deriveAuthorityRoleFromClubRoles = (roles) => {
  if (!Array.isArray(roles) || roles.length === 0) return "member";
  if (roles.some(r => r.department === "Executive High Board" && r.position === "President")) return "president";
  if (roles.some(r => r.department === "Executive High Board" && r.position === "Vice President")) return "vice_president";
  if (roles.some(r => r.department === "Human Resources" && r.position === "Head")) return "hr";
  if (roles.some(r => r.department === "Public Relations" && r.position === "Head")) return "pr";
  if (roles.some(r => r.department === "Tournament Organizing Committee" && r.position === "Head")) return "oc";
  if (roles.some(r => r.department === "Multimedia & Design" && r.position === "Head")) return "media";
  if (roles.some(r => r.department === "Training & Masterclasses" && r.position === "Head")) return "trainer";
  if (roles.some(r => r.department === "Human Resources" && r.position === "Vice Head")) return "vice_head_hr";
  if (roles.some(r => r.department === "Public Relations" && r.position === "Vice Head")) return "vice_head_pr";
  if (roles.some(r => r.department === "Tournament Organizing Committee" && r.position === "Vice Head")) return "vice_head_oc";
  if (roles.some(r => r.department === "Multimedia & Design" && r.position === "Vice Head")) return "vice_head_media";
  if (roles.some(r => r.department === "Training & Masterclasses" && r.position === "Vice Head")) return "vice_head_trainer";
  if (roles.some(r => r.department === "Human Resources" && r.position === "Member")) return "member_hr";
  if (roles.some(r => r.department === "Public Relations" && r.position === "Member")) return "member_pr";
  if (roles.some(r => r.department === "Tournament Organizing Committee" && r.position === "Member")) return "member_oc";
  if (roles.some(r => r.department === "Multimedia & Design" && r.position === "Member")) return "member_media";
  if (roles.some(r => r.department === "Training & Masterclasses" && r.position === "Member")) return "member_trainer";
  if (roles.some(r => r.department === "Executive High Board")) return "president";
  if (roles.some(r => r.department === "Trainee Development Pathway")) return "trainee";
  return "member";
};

  // Admin Management State
  const [adminRoleForm, setAdminRoleForm] = useState({
    name: "",
    idNumber: "",
    phone: "",
    major: "",
    batch: "",
    fideRating: 0,
    fideId: "",
    favOpening: "",
    chessTitle: "",
    playstyle: "",
    bio: "",
    role: "member",
    clubRoles: []
  });
  const [newRoleDept, setNewRoleDept] = useState("Executive High Board");
  const [newRolePos, setNewRolePos] = useState("President");
  const [adminSaveSuccess, setAdminSaveSuccess] = useState("");
  const [adminSaveError, setAdminSaveError] = useState("");

  // Settings Form State
  const [settingsForm, setSettingsForm] = useState({
    name: localStorage.getItem("userName") || "",
    phone: "",
    idNumber: "",
    major: "",
    batch: "",
    chessTitle: "",
    favOpening: "",
    playstyle: "",
    bio: "",
    fideRating: 0,
    fideId: "",
    chessComUsername: "",
    linkedHistoricalName: "",
    password: "",
    confirmPassword: ""
  });
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState("");
  const [saveError, setSaveError] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [emailVerificationCode, setEmailVerificationCode] = useState("");
  const [emailChangePending, setEmailChangePending] = useState(false);
  const [isEmailChangeLoading, setIsEmailChangeLoading] = useState(false);
  const [isChessComLoading, setIsChessComLoading] = useState(false);
  const [isLichessLoading, setIsLichessLoading] = useState(false);

  // Weekly Free Hours & Match Availability State
  const [availability, setAvailability] = useState([]);
  const availabilityRef = useRef(availability);
  const [viewerAvailability, setViewerAvailability] = useState([]);
  const [newSlotDay, setNewSlotDay] = useState("Tuesday");
  const [newSlotFrom, setNewSlotFrom] = useState("08:00");
  const [newSlotTo, setNewSlotTo] = useState("09:00");
  const [isSavingAvailability, setIsSavingAvailability] = useState(false);
  const [availSuccessMsg, setAvailSuccessMsg] = useState("");

  const handleSaveAvailability = async (updatedList) => {
    setIsSavingAvailability(true);
    setAvailSuccessMsg("");
    try {
      const email = profile?.email || loggedInEmail;
      const res = await fetch(`${API_BASE}/api/users/availability`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ email, availability: updatedList })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update availability");
      availabilityRef.current = updatedList;
      setAvailability(updatedList);
      setProfile(prev => prev ? { ...prev, availability: updatedList } : prev);
      if (
        isKnockoutAvailabilityWalkthrough &&
        availabilityWalkthroughRef.current?.getActiveIndex() === 1
      ) {
        availabilityWalkthroughRef.current.advance();
      }
      setAvailSuccessMsg("Weekly free hours saved & synced with tournament matchmaker!");
      setTimeout(() => setAvailSuccessMsg(""), 4000);
    } catch (err) {
      alert("Error saving availability: " + err.message);
    } finally {
      setIsSavingAvailability(false);
    }
  };

  const handleAddSlot = (e) => {
    if (e) e.preventDefault();
    if (!newSlotFrom || !newSlotTo) {
      alert("Please specify both start and end time.");
      return;
    }
    const updated = [...availability, {
      day: newSlotDay,
      from: newSlotFrom,
      to: newSlotTo
    }];
    handleSaveAvailability(updated);
  };

  const handleRemoveSlot = (indexToRemove) => {
    const updated = availability.filter((_, idx) => idx !== indexToRemove);
    handleSaveAvailability(updated);
  };

  const handleQuickPreset = (day, from, to) => {
    const updated = [...availability, { day, from, to }];
    handleSaveAvailability(updated);
  };

  const dismissAvailabilityWalkthrough = useCallback(() => {
    availabilityWalkthroughRef.current?.destroy();
    availabilityWalkthroughRef.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete("walkthrough");
    url.searchParams.delete("returnTo");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    if (!isOwnProfile || !isKnockoutAvailabilityWalkthrough || !profileLoaded || activeTab !== "availability") return undefined;

    const walkthrough = driver({
      animate: true,
      smoothScroll: true,
      allowScroll: true,
      overlayOpacity: 0.72,
      overlayClickBehavior: "none",
      stagePadding: 8,
      stageRadius: 12,
      showProgress: true,
      progressText: "Step {{current}} of {{total}}",
      nextBtnText: "Next",
      prevBtnText: "Back",
      doneBtnText: "Return to tournament",
      closeBtnLabel: "Exit walkthrough",
      popoverClass: "knockout-availability-tour",
      onCloseClick: dismissAvailabilityWalkthrough,
      onDoneClick: (_element, _step, { driver: tour }) => {
        if (!availabilityRef.current.length) {
          tour.moveTo(1);
          return;
        }
        if (!chessIdentitySavedRef.current) {
          tour.nudge("Connect and save one of the two accounts before returning to join.");
          return;
        }
        availabilityWalkthroughRef.current?.destroy();
        availabilityWalkthroughRef.current = null;
        window.location.href = walkthroughReturnTo;
      },
      steps: [
        {
          element: "#availability-tour-heading",
          popover: {
            title: "Knockout registration: availability",
            description: "You’re in the right section. Add your weekly campus free hours here before joining the Knockout tournament.",
            side: "bottom",
            showButtons: ["next", "close"]
          }
        },
        {
          element: "#availability-tour-add-form",
          popover: {
            title: "Add at least one free time slot",
            description: "Use a Quick Preset, or select a day and enter your From Time and To Time, then click + Add Slot. The tour continues after your availability is saved.",
            showButtons: ["next", "previous", "close"],
            onNextClick: (_element, _step, { driver: tour }) => {
              if (availabilityRef.current.length === 0) {
                tour.nudge("Save at least one free-time slot before continuing.");
                return;
              }
              tour.moveNext();
            }
          }
        },
        {
          element: "#availability-tour-chess-identity",
          focus: "none",
          scrollIntoView: false,
          onHighlighted: (element, _step, { driver: tour }) => {
            element?.scrollIntoView({ block: "center", behavior: "instant" });
            tour.refresh();
          },
          popover: {
            title: "Connect one chess account",
            description: "Save your Chess.com username or connect your Lichess account. Then return to the tournament and select Join.",
            side: "top",
            showButtons: ["previous", "next", "close"]
          }
        }
      ]
    });

    availabilityWalkthroughRef.current = walkthrough;
    walkthrough.drive(availabilityRef.current.length ? 2 : 0);

    return () => {
      if (availabilityWalkthroughRef.current === walkthrough) {
        availabilityWalkthroughRef.current = null;
      }
      walkthrough.destroy();
    };
  }, [activeTab, dismissAvailabilityWalkthrough, isKnockoutAvailabilityWalkthrough, isOwnProfile, profileLoaded, walkthroughReturnTo]);

  useEffect(() => {
    // An explicit ?id= is a target too: it is how the Hall of Fame modal links
    // a historical player to the account behind the card.
    if (!targetEmail && !queryName && !queryId) {
      window.location.href = "/?login=true";
      return;
    }
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetEmail, queryName, queryId]);

  useEffect(() => {
    if (!isOwnProfile || activeTab !== "settings" || profile?.googleConnected) return undefined;

    let interval;
    let isMounted = true;
    const initializeGoogleLink = () => {
      const button = document.getElementById("profile-google-connect-btn");
      if (!button || !window.google?.accounts?.id) return false;

      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (response) => {
          if (!isMounted) return;
          setSaveError("");
          setSaveSuccess("");
          try {
            const token = localStorage.getItem("adminToken");
            await safeFetchJson(`${API_BASE}/api/profile/google-link`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {})
              },
              body: JSON.stringify({ credential: response.credential })
            });
            setProfile(prev => prev ? { ...prev, googleConnected: true } : prev);
            setSaveSuccess("Your Google account is now connected.");
          } catch (err) {
            setSaveError(err.message || "Failed to connect Google account.");
          }
        }
      });
      window.google.accounts.id.renderButton(button, {
        theme: "filled_blue",
        size: "large",
        text: "continue_with",
        shape: "pill",
        width: 240
      });
      return true;
    };

    if (!initializeGoogleLink()) {
      interval = setInterval(() => {
        if (initializeGoogleLink()) clearInterval(interval);
      }, 100);
    }

    return () => {
      isMounted = false;
      if (interval) clearInterval(interval);
    };
  }, [activeTab, isOwnProfile, profile?.googleConnected]);

  useEffect(() => {
    const status = new URLSearchParams(window.location.search).get("lichess");
    if (!status) return;

    if (status === "connected") {
      setSaveSuccess("Your Lichess account is connected and its public rating has been synced.");
    } else if (status === "denied") {
      setSaveError("Lichess connection was cancelled.");
    } else if (status === "already-linked") {
      setSaveError("That Lichess account is already connected to another club account.");
    } else if (status === "expired") {
      setSaveError("Lichess connection expired. Please try again.");
    } else {
      setSaveError("Could not connect your Lichess account. Please try again.");
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("lichess");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const fetchData = async () => {
    if (!profile) setIsLoading(true);
    try {
      const ownProfile = isOwnProfile;
      const fetchUrl = ownProfile
        ? `${API_BASE}/api/profile?me=1`
        : queryId
          ? `${API_BASE}/api/profile?id=${encodeURIComponent(queryId)}`
          : targetEmail
            ? `${API_BASE}/api/profile?email=${encodeURIComponent(targetEmail)}&name=${encodeURIComponent(queryName || targetEmail.split('@')[0])}`
            : `${API_BASE}/api/profile?name=${encodeURIComponent(queryName || '')}`;

      const profData = await safeFetchJson(fetchUrl, { headers: withAuthHeader() });
      if (!profData) return;

      if (profData.error || profData.unregistered) {
        const searchedName = queryName || (targetEmail ? targetEmail.split('@')[0] : "Campus Tactician");
        const fallbackAvatar = getPlayerAvatarUrl(searchedName);
        setProfile({
          name: searchedName,
          email: targetEmail || "",
          role: "member",
          isUnregistered: true,
          profileImage: fallbackAvatar !== "/Icons/unknown.png" ? fallbackAvatar : "",
          major: "Zewail City Tactician",
          batch: "ZC",
          bio: "Competitor in Zewail City Chess Club tournaments. Has not registered a web account yet.",
          fideRating: 0,
          chessComRating: 0,
          cheers: 0
        });
        setIsLoading(false);
        return;
      }

      const effectiveLoadedRole = deriveAuthorityRoleFromClubRoles(profData.clubRoles, profData.role);

      setProfile({
        ...profData,
        role: effectiveLoadedRole
      });
      availabilityRef.current = profData.availability || [];
      setAvailability(availabilityRef.current);
      setCheerCount(profData.cheers || 0);
      setIsFollowing(!!profData.isFollowing);
      setFollowersCount(profData.followersCount || 0);
      setFollowingCount(profData.followingCount || 0);
      setFollowersList(profData.followersList || []);
      setFollowingList(profData.followingList || []);
      setChallenges(profData.challenges || []);
      setAdminRoleForm({
        name: profData.name || "",
        idNumber: profData.idNumber || "",
        phone: profData.phone || "",
        major: profData.major || "",
        batch: profData.batch || "",
        fideRating: profData.fideRating || 0,
        fideId: profData.fideId || "",
        favOpening: profData.favOpening || "",
        chessTitle: profData.chessTitle || "",
        playstyle: profData.playstyle || "",
        bio: profData.bio || "",
        role: effectiveLoadedRole,
        clubRoles: Array.isArray(profData.clubRoles) ? profData.clubRoles : []
      });

      if (isOwnProfile && profData) {
        safeSetLocalStorage("userRole", effectiveLoadedRole);
        window.dispatchEvent(new Event("userRoleUpdated"));
        setSettingsForm({
          name: profData.name || "",
          phone: profData.phone || "",
          idNumber: profData.idNumber || "",
          major: profData.major || "",
          batch: profData.batch || "",
          chessTitle: profData.chessTitle || "",
          favOpening: profData.favOpening || "",
          playstyle: profData.playstyle || "",
          bio: profData.bio || "",
          fideRating: profData.fideRating || 0,
          fideId: profData.fideId || "",
          chessComUsername: profData.chessComUsername || "",
          linkedHistoricalName: profData.linkedHistoricalName || "",
          password: "",
          confirmPassword: ""
        });

        if (profData.name) {
          safeSetLocalStorage("userName", profData.name);
          window.dispatchEvent(new Event("userNameUpdated"));
        }
        if (profData.profileImage) {
          safeSetLocalStorage("userAvatar", profData.profileImage);
          window.dispatchEvent(new Event("userAvatarUpdated"));
        }
      }

      // Fetch this member's tournaments, keyed by the profile being viewed, so the
      // numbers belong to the person on the page whether or not the visitor is them.
      try {
        const memberKey = profData.id || profData._id;
        const tourData = memberKey
          ? await safeFetchJson(`${API_BASE}/api/members/${encodeURIComponent(memberKey)}/tournaments`, { headers: withAuthHeader() })
          : [];
        setTournaments(Array.isArray(tourData) ? tourData : []);
      } catch (tErr) {
        setTournaments([]);
      }

      // If viewing another tactician, fetch viewer's availability to calculate mutual free windows
      if (!isOwnProfile && loggedInEmail) {
        try {
          const myAvailRes = await safeFetchJson(`${API_BASE}/api/users/me/availability`, { headers: withAuthHeader() });
          if (myAvailRes && Array.isArray(myAvailRes.availability)) {
            setViewerAvailability(myAvailRes.availability);
          }
        } catch (e) {
          // ignore
        }
      }
    } catch (err) {
      const errMsg = err?.message || "";
      if (errMsg.includes("not registered") || errMsg.includes("404") || errMsg.includes("Tactician profile not found") || errMsg.includes("User not found")) {
        const searchedName = queryName || (targetEmail ? targetEmail.split('@')[0] : "Campus Tactician");
        const fallbackAvatar = getPlayerAvatarUrl(searchedName);
        setProfile({
          name: searchedName,
          email: targetEmail || "",
          role: "member",
          isUnregistered: true,
          profileImage: fallbackAvatar !== "/Icons/unknown.png" ? fallbackAvatar : "",
          major: "Zewail City Tactician",
          batch: "ZC",
          bio: "Competitor in Zewail City Chess Club tournaments. Has not registered a web account yet.",
          fideRating: 0,
          chessComRating: 0,
          cheers: 0
        });
        setError(null);
      } else if (!profile) {
        setError(err.message);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const targetId = profile?.id || profile?._id;
    if (activeTab !== "progress" || (!targetId && !profile?.email) || profile?.isUnregistered) return undefined;
    let isMounted = true;
    setProgressLoading(true);
    setProgressError("");
    setProgressHistory(null);

    const progressUrl = isOwnProfile
      ? `${API_BASE}/api/profile/progress?me=1`
      : targetId
        ? `${API_BASE}/api/profile/progress?userId=${encodeURIComponent(targetId)}`
        : `${API_BASE}/api/profile/progress?email=${encodeURIComponent(profile.email)}`;

    safeFetchJson(
      progressUrl,
      { headers: withAuthHeader() }
    )
      .then((data) => {
        if (isMounted) setProgressHistory(data);
      })
      .catch((fetchError) => {
        if (isMounted) setProgressError(fetchError.message || "Could not load player progress.");
      })
      .finally(() => {
        if (isMounted) setProgressLoading(false);
      });

    return () => { isMounted = false; };
  }, [activeTab, isOwnProfile, profile?.id, profile?._id, profile?.email, profile?.isUnregistered, loggedInEmail]);

  const handleSubmitAssessment = async (event) => {
    event.preventDefault();
    setAssessmentSaving(true);
    setAssessmentError("");
    setAssessmentSuccess("");
    try {
      const result = await safeFetchJson(`${API_BASE}/api/training-assessments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trainerEmail: loggedInEmail,
          traineeEmail: profile?.email,
          skillTier: assessmentTier,
          notes: assessmentNotes
        })
      });
      if (!result?.assessment) throw new Error("The assessment could not be saved.");
      setProgressHistory((previous) => {
        const assessments = (previous?.assessments || [])
          .filter((assessment) => assessment.weekStart !== result.assessment.weekStart);
        assessments.push(result.assessment);
        assessments.sort((a, b) => String(a.weekStart).localeCompare(String(b.weekStart)));
        return { ...previous, assessments };
      });
      setAssessmentNotes("");
      setAssessmentSuccess("This week's training assessment was saved.");
    } catch (saveError) {
      setAssessmentError(saveError.message || "Could not save this assessment.");
    } finally {
      setAssessmentSaving(false);
    }
  };

  const handleSendCheer = async () => {
    setCheered(true);
    setCheerCount(prev => prev + 1);
    try {
      const res = await fetch(`${API_BASE}/api/users/cheer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: profile?.id,
          targetName: profile?.name || queryName || "",
          cheererName: localStorage.getItem("userName") || ""
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.cheers === "number") {
          setCheerCount(data.cheers);
        }
      }
    } catch (e) {
      console.warn("Cheer failed:", e.message);
    }
    setTimeout(() => setCheered(false), 2000);
  };

  const handleCopy = (text, fieldName) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2500);
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      alert("Image must be smaller than 10MB");
      return;
    }

    try {
      const compressedBase64 = await compressImage(file, 250, 250, 0.75);
      const targetUserEmail = profile?.email || queryEmail || loggedInEmail;

      // Instant 0ms visual update in local state
      setProfile(prev => ({ ...prev, profileImage: compressedBase64 }));
      setAdminRoleForm(prev => ({ ...prev, profileImage: compressedBase64 }));

      if (isOwnProfile) {
        safeSetLocalStorage("userAvatar", compressedBase64);
        window.dispatchEvent(new Event("userAvatarUpdated"));
      }

      // Background DB sync
      try {
        const data = await safeFetchJson(`${API_BASE}/api/profile/image`, {
          method: 'PUT',
          headers: withAuthHeader({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ email: targetUserEmail, profileImage: compressedBase64 })
        });
        if (data?.profileImage) {
          setProfile(prev => ({ ...prev, profileImage: data.profileImage }));
          setAdminRoleForm(prev => ({ ...prev, profileImage: data.profileImage }));
          if (isOwnProfile) {
            safeSetLocalStorage("userAvatar", data.profileImage);
            window.dispatchEvent(new Event("userAvatarUpdated"));
          }
        }
      } catch (saveErr) {
        console.warn("Background profile image save warning:", saveErr.message);
      }
    } catch (err) {
      alert("Error processing image: " + err.message);
    }
  };

  const handleSettingsChange = (e) => {
    const { name, value } = e.target;
    setSettingsForm(prev => ({ ...prev, [name]: value }));
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSaveSuccess("");
    setSaveError("");

    if (settingsForm.password && settingsForm.password !== settingsForm.confirmPassword) {
      setSaveError("Passwords do not match!");
      return;
    }

    setIsSaving(true);

    try {
      const payload = {
        email: loggedInEmail,
        name: settingsForm.name,
        phone: settingsForm.phone,
        idNumber: settingsForm.idNumber,
        major: settingsForm.major,
        batch: settingsForm.batch,
        chessTitle: settingsForm.chessTitle,
        favOpening: settingsForm.favOpening,
        playstyle: settingsForm.playstyle || "",
        bio: settingsForm.bio,
        fideRating: Number(settingsForm.fideRating) || 0,
        fideId: settingsForm.fideId,
        linkedHistoricalName: settingsForm.linkedHistoricalName || "",
      };

      if (settingsForm.password.trim()) {
        payload.password = settingsForm.password.trim();
      }

      let res;
      try {
        res = await safeFetchJson(`${API_BASE}/api/profile`, {
          method: "PUT",
          headers: withAuthHeader({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload)
        });
      } catch (putErr) {
        res = await safeFetchJson(`${API_BASE}/api/profile`, {
          method: "POST",
          headers: withAuthHeader({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload)
        });
      }

      if (res?.user) {
        setProfile(prev => ({
          ...prev,
          ...res.user,
          linkedHistoricalName: settingsForm.linkedHistoricalName || ""
        }));
        if (res.user.name) {
          safeSetLocalStorage("userName", res.user.name);
          window.dispatchEvent(new Event("userNameUpdated"));
        }
      }

      // Re-fetch all data to ensure badges, tournament records, and network reload fresh
      await fetchData();

      const linkedName = settingsForm.linkedHistoricalName;
      if (linkedName) {
        setSaveSuccess(`Profile updated! Successfully linked to historical record "${linkedName}".`);
      } else {
        setSaveSuccess("Profile & chess ratings updated successfully!");
      }
      setSettingsForm(prev => ({ ...prev, password: "", confirmPassword: "" }));
      setTimeout(() => setSaveSuccess(""), 6000);
    } catch (err) {
      setSaveError(err.message || "Failed to update profile settings.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRequestEmailChange = async () => {
    setSaveError("");
    setSaveSuccess("");
    setIsEmailChangeLoading(true);
    try {
      const token = localStorage.getItem("adminToken");
      const data = await safeFetchJson(`${API_BASE}/api/profile/email-change/request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ newEmail: pendingEmail })
      });
      setEmailChangePending(true);
      setEmailVerificationCode("");
      setSaveSuccess(data.message || "A verification code has been sent to your new email address.");
    } catch (err) {
      setSaveError(err.message || "Could not request an email change.");
    } finally {
      setIsEmailChangeLoading(false);
    }
  };

  const handleVerifyEmailChange = async () => {
    setSaveError("");
    setSaveSuccess("");
    setIsEmailChangeLoading(true);
    try {
      const token = localStorage.getItem("adminToken");
      const data = await safeFetchJson(`${API_BASE}/api/profile/email-change/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ code: emailVerificationCode })
      });
      safeSetLocalStorage("adminToken", data.token);
      safeSetLocalStorage("adminEmail", data.email);
      if (localStorage.getItem("userEmail")) safeSetLocalStorage("userEmail", data.email);
      setProfile(prev => prev ? { ...prev, email: data.email } : prev);
      setPendingEmail("");
      setEmailVerificationCode("");
      setEmailChangePending(false);
      setSaveSuccess(data.message || "Email updated successfully. Refreshing your account…");
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      setSaveError(err.message || "Could not verify the new email address.");
    } finally {
      setIsEmailChangeLoading(false);
    }
  };

  const handleChessComConnect = async (usernameOverride) => {
    setSaveError("");
    setSaveSuccess("");
    const username = String(usernameOverride || settingsForm.chessComUsername).trim();
    if (!username) {
      setSaveError("Enter your Chess.com username above before connecting.");
      return;
    }

    setIsChessComLoading(true);
    try {
      const token = localStorage.getItem("adminToken");
      const data = await safeFetchJson(`${API_BASE}/api/profile/chesscom/connect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ username })
      });
      setSettingsForm(prev => ({ ...prev, chessComUsername: data.username }));
      setProfile(prev => prev ? {
        ...prev,
        chessComUsername: data.username,
        chessComRating: data.rating,
        chessComRapidRating: data.rapidRating,
        chessComBlitzRating: data.blitzRating,
        chessComBulletRating: data.bulletRating,
        chessComRatingType: data.ratingType,
        chessComProfileLinked: true
      } : prev);
      setSaveSuccess(`Chess.com profile connected. Rapid: ${data.rapidRating || "Unrated"} · Blitz: ${data.blitzRating || "Unrated"} · Bullet: ${data.bulletRating || "Unrated"}. Ratings sync automatically each day.`);
      if (settingsReturnTo) {
        // Back where they came from, ready to carry on with what needed the account.
        window.location.href = settingsReturnTo;
        return;
      }
    } catch (err) {
      setSaveError(err.message || "Could not connect Chess.com profile.");
    } finally {
      setIsChessComLoading(false);
    }
  };

  const handleChessComDisconnect = async () => {
    setSaveError("");
    setSaveSuccess("");
    setIsChessComLoading(true);
    try {
      const token = localStorage.getItem("adminToken");
      await safeFetchJson(`${API_BASE}/api/profile/chesscom/disconnect`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setSettingsForm(prev => ({
        ...prev,
        chessComUsername: ""
      }));
      setProfile(prev => prev ? {
        ...prev,
        chessComUsername: "",
        chessComRating: 0,
        chessComRapidRating: 0,
        chessComBlitzRating: 0,
        chessComBulletRating: 0,
        chessComRatingType: "",
        chessComProfileLinked: false
      } : prev);
      setSaveSuccess("Chess.com profile disconnected.");
    } catch (err) {
      setSaveError(err.message || "Could not disconnect Chess.com profile.");
    } finally {
      setIsChessComLoading(false);
    }
  };

  const handleLichessConnect = async ({ knockoutReturnTo } = {}) => {
    setSaveError("");
    setIsLichessLoading(true);
    try {
      const data = await safeFetchJson(`${API_BASE}/api/profile/lichess/connect`, {
        method: "POST",
        headers: withAuthHeader(knockoutReturnTo ? { "Content-Type": "application/json" } : {}),
        ...(knockoutReturnTo ? { body: JSON.stringify({ knockoutReturnTo }) } : {})
      });
      window.location.assign(data.authorizationUrl);
    } catch (err) {
      setSaveError(err.message || "Could not start Lichess account connection.");
      setIsLichessLoading(false);
    }
  };

  const handleLichessDisconnect = async () => {
    setSaveError("");
    setSaveSuccess("");
    setIsLichessLoading(true);
    try {
      const token = localStorage.getItem("adminToken");
      await safeFetchJson(`${API_BASE}/api/profile/lichess/disconnect`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setProfile(prev => prev ? {
        ...prev,
        lichessUsername: "",
        lichessRating: 0,
        lichessRapidRating: 0,
        lichessBlitzRating: 0,
        lichessBulletRating: 0,
        lichessRatingType: "",
        lichessProfileLinked: false
      } : prev);
      setSaveSuccess("Lichess account disconnected.");
    } catch (err) {
      setSaveError(err.message || "Could not disconnect Lichess account.");
    } finally {
      setIsLichessLoading(false);
    }
  };

  const handleFollowToggle = async () => {
    if (!loggedInEmail) {
      alert("Please log in with your Zewail City account to follow tacticians!");
      window.location.href = "/?login=true";
      return;
    }
    const current = isFollowing;
    setIsFollowing(!current);
    setFollowersCount(prev => Math.max(0, prev + (current ? -1 : 1)));

    try {
      const res = await safeFetchJson(`${API_BASE}/api/users/follow`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ targetUserId: profile.id })
      });
      setIsFollowing(res.isFollowing);
      if (typeof res.followersCount === "number") {
        setFollowersCount(res.followersCount);
      }
    } catch (err) {
      setIsFollowing(current);
      alert(err.message);
    }
  };

  const handleOpenNetworkModal = async (tab = "followers") => {
    setNetworkModalTab(tab);
    setNetworkSearch("");
    setNetworkModalOpen(true);
    if (profile?.email) {
      setIsNetworkLoading(true);
      try {
        const netData = await safeFetchJson(`${API_BASE}/api/users/me/network`, { headers: withAuthHeader() });
        if (netData) {
          const freshFollowers = Array.isArray(netData.followers) ? netData.followers : [];
          const freshFollowing = Array.isArray(netData.following) ? netData.following : [];
          setFollowersList(freshFollowers);
          setFollowersCount(freshFollowers.length);
          setFollowingList(freshFollowing);
          setFollowingCount(freshFollowing.length);
        }
      } catch (err) {
        console.warn("Could not refresh live network:", err);
      } finally {
        setIsNetworkLoading(false);
      }
    }
  };

  const handleNetworkFollowToggle = async (targetUser) => {
    if (!loggedInEmail) {
      window.location.href = "/?login=true";
      return;
    }
    const cleanTarget = String(targetUser?._id || '');
    if (!cleanTarget) return;
    try {
      await safeFetchJson(`${API_BASE}/api/users/follow`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ targetUserId: cleanTarget })
      });
      // Refresh network lists & counts
      if (profile?.id) {
        const netData = await safeFetchJson(`${API_BASE}/api/users/me/network`, { headers: withAuthHeader() });
        if (netData) {
          const freshFollowers = Array.isArray(netData.followers) ? netData.followers : [];
          const freshFollowing = Array.isArray(netData.following) ? netData.following : [];
          setFollowersList(freshFollowers);
          setFollowersCount(freshFollowers.length);
          setFollowingList(freshFollowing);
          setFollowingCount(freshFollowing.length);
        }
      }
    } catch (err) {
      alert("Follow failed: " + err.message);
    }
  };

  const handleSendDirectChallenge = async (e) => {
    e.preventDefault();
    try {
      const res = await safeFetchJson(`${API_BASE}/api/challenges`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          fromName: localStorage.getItem("userName") || (loggedInEmail ? loggedInEmail.split("@")[0] : "Campus Tactician"),
          targetUserId: profile.id,
          timeControl: challengeTimeControl,
          location: challengeLocation,
          message: challengeMessage
        })
      });
      setChallengeSuccess(res.message);
      setTimeout(() => {
        setChallengeSuccess("");
        setChallengeModalOpen(false);
      }, 2000);
    } catch (err) {
      alert("Error sending challenge: " + err.message);
    }
  };

  const handleRespondChallenge = async (challengeId, status) => {
    try {
      await safeFetchJson(`${API_BASE}/api/challenges/respond`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          userEmail: profile.email,
          challengeId,
          status
        })
      });
      setChallenges(prev => prev.map(c => c._id === challengeId ? { ...c, status } : c));
    } catch (err) {
      alert("Error responding: " + err.message);
    }
  };

  const handleDeptChange = (dept) => {
    setNewRoleDept(dept);
    const available = DEPARTMENT_POSITIONS[dept] || [];
    if (available.length > 0) {
      setNewRolePos(available[0].value);
    }
  };

  const handleAddClubRole = () => {
    if (!newRoleDept || !newRolePos) return;
    setAdminRoleForm(prev => {
      const existing = prev.clubRoles || [];
      if (existing.some(r => r.department === newRoleDept && r.position === newRolePos)) {
        return prev;
      }
      const updatedRoles = [...existing, { department: newRoleDept, position: newRolePos, assignedAt: new Date().toISOString() }];
      const newAuthorityRole = deriveAuthorityRoleFromClubRoles(updatedRoles);

      return {
        ...prev,
        role: newAuthorityRole,
        clubRoles: updatedRoles
      };
    });
  };

  const handleRemoveClubRole = (indexToRemove) => {
    setAdminRoleForm(prev => {
      const updatedRoles = (prev.clubRoles || []).filter((_, idx) => idx !== indexToRemove);
      const newAuthorityRole = deriveAuthorityRoleFromClubRoles(updatedRoles);
      return {
        ...prev,
        role: newAuthorityRole,
        clubRoles: updatedRoles
      };
    });
  };

  const handleAdminSaveUser = async (e) => {
    e.preventDefault();
    setAdminSaveSuccess("");
    setAdminSaveError("");

    if (!loggedInEmail) {
      setAdminSaveError("Please log in with your administrator account before managing user dossiers.");
      return;
    }

    const effectiveTargetEmail = profile?.email || targetEmail;
    if (!effectiveTargetEmail) {
      setAdminSaveError("Target player email is missing. Make sure this tactician has an email assigned.");
      return;
    }

    try {
      const res = await safeFetchJson(`${API_BASE}/api/admin/manage-user`, {
        method: "PUT",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          adminEmail: loggedInEmail,
          targetEmail: effectiveTargetEmail,
          ...adminRoleForm
        })
      });

      const effectiveSavedRole = (adminRoleForm.clubRoles && adminRoleForm.clubRoles.length > 0)
        ? deriveAuthorityRoleFromClubRoles(adminRoleForm.clubRoles)
        : (adminRoleForm.role === 'admin' ? 'president' : (adminRoleForm.role || 'member'));

      setAdminSaveSuccess(res.message || "Player dossier and privileges updated successfully!");
      setProfile(prev => ({
        ...prev,
        ...adminRoleForm,
        role: effectiveSavedRole
      }));
      setAdminRoleForm(prev => ({
        ...prev,
        role: effectiveSavedRole
      }));

      // If editing current user, sync localStorage and broadcast update
      if (isOwnProfile || (effectiveTargetEmail && loggedInEmail && effectiveTargetEmail.toLowerCase() === loggedInEmail.toLowerCase())) {
        safeSetLocalStorage("userRole", effectiveSavedRole);
        window.dispatchEvent(new Event("userRoleUpdated"));
      }
    } catch (err) {
      setAdminSaveError(err.message);
    }
  };

  const handleLeaveTournament = async (tournamentId) => {
    if (!profile) return;
    if (!window.confirm("Are you sure you want to leave this tournament?")) return;
    
    try {
      const res = await fetch(`${API_BASE}/api/tournaments/${tournamentId}/leave`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: profile.email, name: profile.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to leave tournament");
      alert("Successfully left the tournament!");
      fetchData();
    } catch (err) {
      alert(err.message);
    }
  };

  const highestRating = Math.max(
    profile?.fideRating || 0,
    profile?.chessComRating || 0,
    profile?.chessComRapidRating || 0,
    profile?.chessComBlitzRating || 0,
    profile?.chessComBulletRating || 0,
    profile?.lichessRating || 0
  );

  // Chess.com stores three separate ratings and the card reads those. The single
  // chessComRating field is the older one and can still be zero for a member whose
  // rapid, blitz and bullet numbers are all real, so it is only the last resort.
  const chessComControls = [
    { key: "rapid", label: "Rapid", value: Number(profile?.chessComRapidRating) || 0 },
    { key: "blitz", label: "Blitz", value: Number(profile?.chessComBlitzRating) || 0 },
    { key: "bullet", label: "Bullet", value: Number(profile?.chessComBulletRating) || 0 }
  ].filter((control) => control.value > 0);
  const chessComLegacy = Number(profile?.chessComRating) || 0;
  const chessComLead = chessComControls[0] || (chessComLegacy > 0
    ? { key: "legacy", label: profile?.chessComRatingType || "Rapid / Blitz", value: chessComLegacy }
    : null);

  const tournamentAchievements = getUserTournamentAchievements(profile, tournaments);
  const activeTournaments = tournaments.filter(t => !(t.status === "Completed" || t.status === "completed" || t.status === "closed" || t.status === "Finished"));

  const getDynamicCampusStanding = () => {
    if (!profile) return { value: "Registered", hint: "Tactician", badgeClass: "green", detailTitle: "Club Contender" };

    // Priority 0: clubRoles array is always the source of truth
    if (Array.isArray(profile.clubRoles) && profile.clubRoles.length > 0) {
      const sorted = [...profile.clubRoles].sort((a, b) => {
        const rank = p => p === 'President' ? 0 : p === 'Vice President' ? 1 : p === 'Head' ? 2 : p === 'Vice Head' ? 3 : 4;
        return rank(a.position) - rank(b.position);
      });
      const fmt = (cr) => {
        const d = (cr.department || '')
          .replace('Tournament Organizing Committee', 'OC')
          .replace('Human Resources', 'HR')
          .replace('Public Relations', 'PR')
          .replace('Multimedia & Design', 'Media')
          .replace('Training & Masterclasses', 'Training')
          .replace('Executive High Board', 'High Board')
          .replace('Trainee Development Pathway', 'Trainee');
        return cr.position === 'Member' ? d + ' Member'
          : cr.position === 'Head' ? d + ' Head'
          : cr.position === 'Vice Head' ? d + ' Vice Head'
          : cr.position === 'President' ? 'Club President'
          : cr.position === 'Vice President' ? 'Vice President'
          : cr.position || 'Staff';
      };
      const labels = sorted.map(fmt);
      const primaryCR = sorted[0];
      const deptHint = (primaryCR.department || '')
        .replace('Tournament Organizing Committee', 'OC')
        .replace('Human Resources', 'HR')
        .replace('Public Relations', 'PR')
        .replace('Multimedia & Design', 'Media')
        .replace('Training & Masterclasses', 'Training')
        .replace('Executive High Board', 'High Board');
      return {
        value: labels[0],
        hint: labels.length > 1 ? ('✨ ' + labels.slice(1).join(' & ')) : ('✨ ' + deptHint),
        badgeClass: 'gold',
        detailTitle: '✨ ' + labels.join(' • ')
      };
    }

    // 1. Executive Board Roles
    if (profile.role === 'president') {
      return { value: "President", hint: "👑 High Board Executive", badgeClass: "gold", detailTitle: "👑 Club President & High Board" };
    }
    if (profile.role === 'vice_president') {
      return { value: "Vice President", hint: "⭐ High Board Executive", badgeClass: "purple", detailTitle: "⭐ Vice President & High Board" };
    }
    if (profile.role === 'admin') {
      return { value: "High Board", hint: "👑 Club Administrator", badgeClass: "gold", detailTitle: "👑 High Board Executive" };
    }
    if (profile.role === 'oc') {
      return { value: "Head of OC", hint: "⚡ Tournament Organizing", badgeClass: "gold", detailTitle: "⚡ Head of Tournament Organizing Committee" };
    }
    if (profile.role === 'vice_head_oc') {
      return { value: "Vice Head of OC", hint: "⚡ Tournament Organizing", badgeClass: "gold", detailTitle: "⚡ Vice Head of Tournament Organizing Committee" };
    }
    if (profile.role === 'hr') {
      return { value: "Head of HR", hint: "👥 Human Resources", badgeClass: "gold", detailTitle: "👥 Head of Human Resources" };
    }
    if (profile.role === 'vice_head_hr') {
      return { value: "Vice Head of HR", hint: "👥 Human Resources", badgeClass: "gold", detailTitle: "👥 Vice Head of Human Resources" };
    }
    if (profile.role === 'pr') {
      return { value: "Head of PR", hint: "📢 Public Relations", badgeClass: "gold", detailTitle: "📢 Head of Public Relations" };
    }
    if (profile.role === 'vice_head_pr') {
      return { value: "Vice Head of PR", hint: "📢 Public Relations", badgeClass: "gold", detailTitle: "📢 Vice Head of Public Relations" };
    }
    if (profile.role === 'media') {
      return { value: "Head of Media", hint: "🎨 Multimedia & Design", badgeClass: "gold", detailTitle: "🎨 Head of Multimedia & Design" };
    }
    if (profile.role === 'vice_head_media') {
      return { value: "Vice Head of Media", hint: "🎨 Multimedia & Design", badgeClass: "gold", detailTitle: "🎨 Vice Head of Multimedia & Design" };
    }
    if (profile.role === 'trainer') {
      return { value: "Head Trainer", hint: "🎓 Training & Masterclasses", badgeClass: "gold", detailTitle: "🎓 Masterclass Head Trainer" };
    }
    if (profile.role === 'vice_head_trainer') {
      return { value: "Vice Head of Training", hint: "🎓 Training & Masterclasses", badgeClass: "gold", detailTitle: "🎓 Vice Head of Training & Masterclasses" };
    }
    if (profile.role === 'member_trainer') {
      return { value: "Trainer Member", hint: "🎓 Training & Masterclasses", badgeClass: "gold", detailTitle: "🎓 Training & Masterclasses Member" };
    }
    if (profile.role === 'trainee') {
      return { value: "Club Trainee", hint: "♟️ Trainee Pathway", badgeClass: "cyan", detailTitle: "♟️ Trainee Development Pathway" };
    }

    // 2. Department Committee Role in clubRoles array
    if (Array.isArray(profile.clubRoles) && profile.clubRoles.length > 0) {
      const primaryRole = profile.clubRoles[0];
      const deptShort = (primaryRole.department || "")
        .replace("Tournament Organizing Committee", "OC")
        .replace("Human Resources", "HR")
        .replace("Public Relations", "PR")
        .replace("Multimedia & Design", "Media")
        .replace("Training & Masterclasses", "Training");
      return {
        value: primaryRole.position || "Staff",
        hint: `✨ ${deptShort}`,
        badgeClass: "gold",
        detailTitle: `✨ ${primaryRole.position} of ${primaryRole.department}`
      };
    }

    // 3. Tournament Champion
    if (tournamentAchievements?.isChampion) {
      const wonList = tournamentAchievements.wonTournaments || [];
      const winCount = wonList.length;
      const topWon = wonList[0] || "Tournament Victor";
      return {
        value: winCount > 1 ? `${winCount}x Champion 🏆` : "Champion 🏆",
        hint: winCount > 1 ? `🥇 ${winCount} Titles: ${wonList.join(', ')}` : `🥇 ${topWon}`,
        badgeClass: "gold",
        detailTitle: winCount > 1 ? `🏆 ${winCount}x Tournament Champion (${wonList.join(' • ')})` : `🏆 Tournament Champion (${topWon})`
      };
    }

    // 4. Tournament Podium
    if (tournamentAchievements?.isPodium) {
      const podList = tournamentAchievements.podiumTournaments || [];
      const podCount = podList.length;
      const topPodium = podList[0] || "Top 3";
      return {
        value: podCount > 1 ? `${podCount}x Podium 🥈` : "Podium 🥈",
        hint: podCount > 1 ? `🥈 ${podCount} Podiums: ${podList.join(', ')}` : `🥈 ${topPodium}`,
        badgeClass: "cyan",
        detailTitle: podCount > 1 ? `🥈 ${podCount}x Podium Finisher (${podList.join(' • ')})` : `🥈 Podium Finisher (${topPodium})`
      };
    }

    // 5. Official Chess Title
    if (profile.chessTitle) {
      return {
        value: profile.chessTitle,
        hint: "🎖️ Official Title",
        badgeClass: "gold",
        detailTitle: `🎖️ ${profile.chessTitle} (Official Title)`
      };
    }

    // 6. Active Competitor
    if (activeTournaments.length > 0) {
      return {
        value: "Competitor",
        hint: `⚔️ Enrolled in ${activeTournaments.length} Event${activeTournaments.length > 1 ? 's' : ''}`,
        badgeClass: "cyan",
        detailTitle: `⚔️ Active Competitor (${activeTournaments.length} Tournament${activeTournaments.length > 1 ? 's' : ''})`
      };
    }

    // 7. Rated Contender
    if (highestRating > 0) {
      return {
        value: "Rated Player",
        hint: `⚡ Peak ${highestRating} Elo`,
        badgeClass: "green",
        detailTitle: `⚡ Rated Contender (Peak ${highestRating} Elo)`
      };
    }

    // 8. Academic Affiliation
    if (profile.major) {
      return {
        value: profile.batch ? `Batch ${profile.batch}` : "ZC Student",
        hint: `🎓 ${profile.major.split(' ')[0]}`,
        badgeClass: "green",
        detailTitle: `🎓 ${profile.major} ${profile.batch ? `(Batch ${profile.batch})` : ''}`
      };
    }

    return {
      value: "Verified Member",
      hint: "♟️ ZC Chess Club",
      badgeClass: "green",
      detailTitle: "♟️ Verified Zewail City Member"
    };
  };

  const dynamicStanding = getDynamicCampusStanding();

  const chessSummary = tournaments.reduce((summary, tournament) => {
    const result = tournament.userResult || {};
    summary.tournaments += 1;
    if (result.isChampion || result.place === 1) summary.titles += 1;
    if (result.place && Number(result.place) <= 3) summary.podiums += 1;
    (tournament.matches || []).forEach((match) => {
      const isWhite = match.white?.trim().toLowerCase() === profile?.name?.trim().toLowerCase();
      const isBlack = match.black?.trim().toLowerCase() === profile?.name?.trim().toLowerCase();
      if (!isWhite && !isBlack) return;
      if (match.result === "1/2-1/2" || match.result === "½ - ½" || match.result === "Draw") {
        summary.draws += 1;
      } else if ((isWhite && (match.result === "1-0" || match.result === "1 - 0")) || (isBlack && (match.result === "0-1" || match.result === "0 - 1"))) {
        summary.wins += 1;
      } else if (match.result && match.result !== "Pending") {
        summary.losses += 1;
      }
    });
    return summary;
  }, { tournaments: 0, titles: 0, podiums: 0, wins: 0, draws: 0, losses: 0 });
  const completedMatches = chessSummary.wins + chessSummary.draws + chessSummary.losses;
  const winRate = completedMatches > 0 ? Math.round((chessSummary.wins / completedMatches) * 100) : 0;

  const renderMatches = (tournament) => {
    if (!profile) return null;
    const myMatches = tournament.matches?.filter(
      (m) => m.white === profile.name || m.black === profile.name
    );

    if (!myMatches || myMatches.length === 0) {
      return (
        <div className="no-matches-box">
          <Clock size={16} />
          <span>Pairings in progress — your match fixture will appear here soon.</span>
        </div>
      );
    }

    return (
      <div className="matches-list">
        <div className="matches-list-title">
          <Swords size={15} />
          <span>Your Tournament Fixtures</span>
        </div>
        {myMatches.map((match, idx) => (
          <div key={idx} className="match-card">
            <span className="match-round">Round {match.round}</span>
            <div className="match-players">
              <span className={`player-pill ${match.white === profile.name ? "highlight-white" : ""}`}>
                ♔ {match.white}
              </span>
              <span className="vs-badge">VS</span>
              <span className={`player-pill ${match.black === profile.name ? "highlight-black" : ""}`}>
                ♚ {match.black}
              </span>
            </div>
            <div className="match-result-pill">
              Result: <strong>{match.result || "Scheduled"}</strong>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const ownProfileId = profile?._id || profile?.id;
  // A shareable link must uniquely identify the profile regardless of how it was
  // A link from another page (the Collegiate League prompt) can land straight on the Chess.com card.
  useEffect(() => {
    if (activeTab !== 'settings' || window.location.hash !== '#chesscom-account') return undefined;
    const timer = setTimeout(() => {
      const card = document.getElementById('chesscom-account');
      if (card) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 300);
    return () => clearTimeout(timer);
  }, [activeTab, profileLoaded]);

  // Arriving from the league prompt with no Chess.com account: point at the Connect button.
  useEffect(() => {
    if (!isOwnProfile || !isCclTourEntry || !profileLoaded || activeTab !== "settings") return undefined;
    if (profile?.chessComProfileLinked) return undefined;
    const email = String(profile?.email || localStorage.getItem("userEmail") || "member").toLowerCase();
    if (getCclTourStage(email) === "done") return undefined;
    setCclTourStage(email, "settings");
    const timer = setTimeout(() => {
      cclTourRef.current = startCclSettingsStep(cclTourCloseHandler(email, cclTourRef));
    }, 600);
    return () => clearTimeout(timer);
  }, [isOwnProfile, isCclTourEntry, profileLoaded, activeTab, profile?.chessComProfileLinked, profile?.email]);

  // reached: the raw location.href can carry transient view state (tabs, walkthrough
  // params) or, on one's own profile, no identity at all. '?id=' is resolved on load
  // for any viewer.
  const canonicalProfileUrl = (profile?._id || profile?.id)
    ? `${window.location.origin}/profile?id=${encodeURIComponent(profile._id || profile.id)}`
    : window.location.href.split('?')[0];

  const loadMyReviews = useCallback(async () => {
    if (!isOwnProfile || !ownProfileId) return;
    setMyReviewsLoading(true);
    setMyReviewsError("");
    try {
      const res = await safeFetchJson(`${API_BASE}/api/members/${ownProfileId}/feedback-warnings`, {
        headers: withAuthHeader(),
      });
      setMyReviewsData(res);
    } catch (err) {
      setMyReviewsError(err.message || "Could not load your reviews and warnings.");
    } finally {
      setMyReviewsLoading(false);
    }
  }, [isOwnProfile, ownProfileId]);

  useEffect(() => {
    loadMyReviews();
  }, [loadMyReviews]);

  if (isLoading) return (
    <div className="profile">
      <Header toggleSidebar={toggleSidebar} sidebarOpen={sidebarOpen} />
      <main className="profile-wrapper profile-main">
        <ProfileSkeleton />
      </main>
      <Footer />
      {showReviewsModal && ownProfileId && (
        <MemberReviewsModal userId={ownProfileId} onClose={() => setShowReviewsModal(false)} />
      )}
    </div>
  );

  if (error) {
    const isUnregistered = error.toLowerCase().includes("not registered") || error.toLowerCase().includes("not found");
    return (
      <div className="profile">
        <Header toggleSidebar={toggleSidebar} sidebarOpen={sidebarOpen} />
        <main className="profile-wrapper profile-main">
          <div className="page-error glass-panel" style={{ maxWidth: "580px", margin: "80px auto", padding: "40px 24px", textAlign: "center", borderRadius: "18px", border: "1px solid rgba(243, 193, 68, 0.25)", background: "linear-gradient(145deg, rgba(30, 26, 20, 0.95), rgba(18, 16, 13, 0.95))" }}>
            <div className="error-icon" style={{ fontSize: "3.2rem", marginBottom: "16px" }}>{isUnregistered ? "♟️" : "⚠️"}</div>
            <h2 style={{ fontSize: "1.5rem", fontWeight: "800", color: "#f8fafc", marginBottom: "12px" }}>
              {isUnregistered ? "Tactician Account Not Registered Yet" : "Profile Unavailable"}
            </h2>
            <p style={{ color: "#94a3b8", fontSize: "0.95rem", lineHeight: "1.65", marginBottom: "28px" }}>
              {isUnregistered
                ? "This player is a verified tactician competing in campus tournaments, but they have not created an online account on the website yet. Once they sign up, their official player card, ratings, and match history will be accessible here."
                : error}
            </p>
            <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
              <a href="/" className="btn-modal-full-profile" style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "10px 22px", textDecoration: "none", borderRadius: "10px", fontWeight: "700", background: "#f3c144", color: "#181611" }}>
                ← Return to Home
              </a>
              <a href="/tournaments" style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "10px 22px", textDecoration: "none", borderRadius: "10px", fontWeight: "700", background: "rgba(255,255,255,0.08)", color: "#e2e8f0", border: "1px solid rgba(255,255,255,0.15)" }}>
                View Tournaments 🏆
              </a>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="profile">
      <Header toggleSidebar={toggleSidebar} sidebarOpen={sidebarOpen} />
      
      <main className="profile-wrapper profile-main">
        
        {/* =========================================================================
            1. HERO DASHBOARD BANNER & CARD
           ========================================================================= */}
        {profile && (
          <section className="dashboard-hero-card">
            {/* Ambient Background Glow Effect */}
            <div className="hero-ambient-glow" />

            {/* Admin Viewing Notice Banner */}
            {isAdmin && !isOwnProfile && (
              <div className="admin-view-banner">
                <Crown size={14} />
                <span>Administrator Mode: Managing <strong>{profile.name}</strong> ({profile.email})</span>
                <button 
                  className="btn-admin-quick-tab" 
                  onClick={() => setActiveTab('admin')}
                >
                  Open Admin Controls ⚙️
                </button>
              </div>
            )}

            <div className="hero-top-layout">
              {/* Avatar Area */}
              <div className="hero-avatar-area">
                <div className="avatar-ring-container">
                  {(isOwnProfile || isAdmin) ? (
                    <label 
                      htmlFor="profileImageUpload" 
                      className="profile-image-upload-label" 
                      title={isAdmin && !isOwnProfile ? `Change ${profile.name || 'Member'}'s Profile Picture (Admin Mode)` : "Click to upload profile photo"}
                      style={{ cursor: "pointer" }}
                    >
                      <div 
                        className="profile-user-img" 
                        style={{ backgroundImage: `url("${resolveMemberAvatar(profile, getPlayerAvatarUrl(profile.name))}")` }}
                      >
                        <div className="profile-img-overlay">
                          <Camera size={26} />
                          <span>{isAdmin && !isOwnProfile ? "Change Member Photo" : "Change Photo"}</span>
                        </div>
                      </div>
                    </label>
                  ) : (
                    <div 
                      className="profile-user-img" 
                      style={{ backgroundImage: `url("${resolveMemberAvatar(profile, getPlayerAvatarUrl(profile.name))}")` }}
                    />
                  )}
                  <div className="avatar-status-dot" title="Active ZC Member" />
                  {(isOwnProfile || isAdmin) && (
                    <input 
                      type="file" 
                      id="profileImageUpload" 
                      accept="image/*" 
                      style={{ display: "none" }} 
                      onChange={handleImageUpload}
                    />
                  )}
                </div>
              </div>

              {/* Player Identity Details */}
              <div className="hero-details-area">
                <div className="hero-name-row">
                  <h1 className="hero-player-name">{profile.name}</h1>
                  <span className="hero-user-handle">@{profile.email ? profile.email.split("@")[0] : "tactician"}</span>
                </div>

                <div className="hero-badges-wrap">
                  {getValidFideTitle(profile.chessTitle) && (
                    <span className="badge-chess-title" title={`Official FIDE Chess Title: ${getValidFideTitle(profile.chessTitle)}`}>
                      🏆 {profile.chessTitle.toUpperCase()}
                    </span>
                  )}

                  {profile.clubRoles && profile.clubRoles.length > 0 ? (
                    profile.clubRoles.map((cr, idx) => (
                      <span key={idx} className="badge-club-department-role" title={`${cr.position} of ${cr.department}`}>
                        {cr.position === 'President' || cr.position === 'Head' ? '👑' : cr.position === 'Vice President' || cr.position === 'Vice Head' ? '⭐' : '✨'} {cr.position} of {cr.department}
                      </span>
                    ))
                  ) : (
                    profile.role && profile.role !== 'member' ? (
                      <span className={`hero-role-badge ${profile.role}`}>
                        {profile.role === 'president' && <>👑 Club President</>}
                        {profile.role === 'vice_president' && <>⭐ Vice President</>}
                        {profile.role === 'oc' && <>⚡ Head of OC</>}
                        {profile.role === 'vice_head_oc' && <>⭐ Vice Head of OC</>}
                        {profile.role === 'member_oc' && <>✨ Member of OC</>}
                        {profile.role === 'member_hr' && <>👥 Member of HR</>}
                        {profile.role === 'member_pr' && <>📢 Member of PR</>}
                        {profile.role === 'member_media' && <>🎨 Member of Multimedia</>}
                        {profile.role === 'member_trainer' && <>🎓 Trainer Member</>}
                        {profile.role === 'hr' && <>👥 Head of HR</>}
                        {profile.role === 'vice_head_hr' && <>⭐ Vice Head of HR</>}
                        {profile.role === 'pr' && <>📢 Head of PR</>}
                        {profile.role === 'vice_head_pr' && <>⭐ Vice Head of PR</>}
                        {profile.role === 'media' && <>🎨 Head of Multimedia</>}
                        {profile.role === 'vice_head_media' && <>⭐ Vice Head of Multimedia</>}
                        {profile.role === 'trainer' && <>🎓 Head of Training</>}
                        {profile.role === 'vice_head_trainer' && <>⭐ Vice Head of Training</>}
                        {profile.role === 'trainee' && <>♟️ Dedicated Trainee</>}
                        {profile.role === 'admin' && <>👑 High Board Executive</>}
                      </span>
                    ) : (
                      <span className="hero-role-badge member">
                        🎓 ZC Student
                      </span>
                    )
                  )}

                  {!isOwnProfile && profile.followsViewer && (
                    <span className={`badge-follows-you ${isFollowing ? 'mutual' : ''}`} title={isFollowing ? "You follow each other" : "This tactician follows your profile"}>
                      {isFollowing ? "✨ Mutual Tacticians" : "Follows You"}
                    </span>
                  )}

                  {tournamentAchievements.isChampion && (
                    <span 
                      className="badge-tournament-champion" 
                      title={`Official Tournament Champion:\n${tournamentAchievements.wonTournaments.map(t => '• ' + t).join('\n')}`}
                    >
                      {tournamentAchievements.primaryBadge}
                    </span>
                  )}

                  {!tournamentAchievements.isChampion && tournamentAchievements.isPodium && (
                    <span 
                      className="badge-tournament-podium" 
                      title={`Official Tournament Podium:\n${tournamentAchievements.podiumTournaments.map(t => '• ' + t).join('\n')}`}
                    >
                      🥈 Podium Finisher
                    </span>
                  )}
                </div>

                {/* Social Followers and Following Strip */}
                <div className="hero-social-strip">
                  <button 
                    type="button" 
                    className="hero-social-stat-btn"
                    onClick={() => handleOpenNetworkModal('followers')}
                    title="View members who follow this profile"
                  >
                    <strong>{followersCount}</strong> Followers
                  </button>
                  <span className="social-stat-dot">•</span>
                  <button 
                    type="button" 
                    className="hero-social-stat-btn"
                    onClick={() => handleOpenNetworkModal('following')}
                    title="View members this profile is following"
                  >
                    <strong>{followingCount}</strong> Following
                  </button>
                  <span className="social-stat-dot">•</span>
                  <span className="social-stat-item highlight">
                    ⚔️ {activeTournaments.length + (tournamentAchievements?.historicalList?.length || 0)} Championships
                  </span>
                  <span className="social-stat-dot">•</span>
                  <span className="social-stat-item highlight-cheers">
                    👏 <strong>{cheerCount}</strong> Cheers
                  </span>
                </div>

                <p className="hero-bio">
                  {profile.bio ? `"${profile.bio}"` : (isOwnProfile ? "Click 'Edit Profile & Ratings' to add your chess motto and personal bio." : "Zewail City Chess Club tactician.")}
                </p>

                {/* Metadata Pills Strip */}
                <div className="hero-meta-strip">
                  {profile.major && (
                    <div className="hero-meta-item">
                      <BookOpen size={14} className="meta-icon" />
                      <span>{profile.major}</span>
                    </div>
                  )}

                  {profile.batch && (
                    <div className="hero-meta-item">
                      <Calendar size={14} className="meta-icon" />
                      <span>Batch {profile.batch}</span>
                    </div>
                  )}

                  {profile.playstyle && (
                    <div className="hero-meta-item" title="Chess Playstyle">
                      <Flame size={14} className="meta-icon" />
                      <span>{profile.playstyle}</span>
                    </div>
                  )}

                  {profile.createdAt && (
                    <div className="hero-meta-item" title="Club Join Date">
                      <Clock size={14} className="meta-icon" />
                      <span>Joined {new Date(profile.createdAt).toLocaleDateString("en-US", { month: "short", year: "numeric" })}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Hero Action Buttons */}
              <div className="hero-actions-area">
                {isOwnProfile ? (
                  <>
                    <button 
                      className={`btn-hero-action ${activeTab === 'settings' ? 'active' : ''}`}
                      onClick={() => setActiveTab('settings')}
                    >
                      <Settings size={16} />
                      <span>Edit Profile & Ratings</span>
                    </button>

                    <button 
                      className="btn-hero-action secondary"
                      onClick={() => handleCopy(canonicalProfileUrl, 'share')}
                    >
                      {copiedField === 'share' ? <Check size={16} /> : <Share2 size={16} />}
                      <span>{copiedField === 'share' ? "Link Copied!" : "Share Profile"}</span>
                    </button>

                    {ownProfileId && (
                      <button
                        type="button"
                        className={`btn-hero-action secondary ${activeTab === 'reviews' ? 'active' : ''}`}
                        onClick={() => setActiveTab('reviews')}
                      >
                        <Award size={16} />
                        <span>Feedback &amp; Warnings</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {/* Follow / Unfollow Button */}
                    <button 
                      className={`btn-hero-action ${isFollowing ? 'following' : 'primary-glow'}`}
                      onClick={handleFollowToggle}
                    >
                      {isFollowing ? (
                        <>
                          <UserCheck size={16} />
                          <span>Following</span>
                        </>
                      ) : (
                        <>
                          <UserPlus size={16} />
                          <span>Follow</span>
                        </>
                      )}
                    </button>

                    {/* Direct Challenge Button */}
                    <button 
                      className="btn-hero-action challenge-btn"
                      onClick={() => setChallengeModalOpen(true)}
                    >
                      <Swords size={16} />
                      <span>Challenge ⚔️</span>
                    </button>

                    {/* Open a real game against this member on Chess.com. The address is the
                        one Chess.com itself uses for a new game with a named opponent, so it
                        lands on the create-game screen with them already in the seat. A member
                        with no linked account gets the reason instead of a link that would go
                        nowhere. */}
                    {chessGameUsername ? (
                      <a
                        className="btn-hero-action chesscom-play-btn"
                        href={`https://www.chess.com/play/online/new?opponent=${encodeURIComponent(chessGameUsername)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Start a game against ${profile?.name || "this member"} on Chess.com`}
                      >
                        <Swords size={16} />
                        <span>Play on Chess.com</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="btn-hero-action secondary chesscom-play-btn is-unavailable"
                        disabled
                        title="This member has not linked a Chess.com account, so there is no one to open a game against."
                      >
                        <Swords size={16} />
                        <span>No Chess.com account linked</span>
                      </button>
                    )}

                    {/* Cheer Button */}
                    <button 
                      className={`btn-hero-action cheer-btn ${cheered ? 'cheered' : ''}`}
                      onClick={handleSendCheer}
                      title="Send Cheers"
                    >
                      <Heart size={16} fill={cheered ? "#ef4444" : "none"} color={cheered ? "#ef4444" : "currentColor"} />
                      <span>{cheerCount} Cheers</span>
                    </button>

                    {/* Admin Switch Tab */}
                    {isAdmin && (
                      <button 
                        className={`btn-hero-action admin-btn ${activeTab === 'admin' ? 'active' : ''}`}
                        onClick={() => setActiveTab('admin')}
                      >
                        <Crown size={16} />
                        <span>Admin Controls</span>
                      </button>
                    )}

                    <button 
                      className="btn-hero-action secondary"
                      onClick={() => handleCopy(canonicalProfileUrl, 'share')}
                    >
                      {copiedField === 'share' ? <Check size={16} /> : <Share2 size={16} />}
                      <span>{copiedField === 'share' ? "Link Copied!" : "Share"}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Hero Fast Stat Strip */}
            <div className="hero-stats-row">
              <div className="hero-stat-box">
                <div className="stat-label">Tournaments</div>
                <div className="stat-value">{activeTournaments.length}</div>
                <div className="stat-hint">Active Enrolled</div>
              </div>
              <div className="hero-stat-divider" />
              <div className="hero-stat-box">
                <div className="stat-label">Peak Rating</div>
                <div className="stat-value gold">{highestRating > 0 ? highestRating : "—"}</div>
                <div className="stat-hint">All Platforms</div>
              </div>
              <div className="hero-stat-divider" />
              <div className="hero-stat-box">
                <div className="stat-label">Preferred Opening</div>
                <div className="stat-value text-ellipsis">{profile.favOpening ? profile.favOpening.split(":")[0] : "Universal"}</div>
                <div className="stat-hint">Favorite Repertoire</div>
              </div>
              <div className="hero-stat-divider" />
              <div className="hero-stat-box">
                <div className="stat-label">Campus Standing</div>
                <div className={`stat-value ${dynamicStanding.badgeClass}`}>{dynamicStanding.value}</div>
                <div className="stat-hint" title={dynamicStanding.hint}>{dynamicStanding.hint}</div>
              </div>
            </div>
          </section>
        )}


        {/* =========================================================================
            2. CHESS RATING SUMMARY CARDS (GLASSSMORPHIC GRID)
           ========================================================================= */}
        <section className="ratings-hero-grid">
          {/* FIDE Rating */}
          <div className="rating-card fide">
            <div className="rating-ambient-glow" />
            <div className="rating-badge-header">
              <span className="rating-platform-name">
                <Trophy size={16} className="platform-icon" /> FIDE Official
              </span>
              <span className="rating-platform-tag gold">FIDE</span>
            </div>
            <div className="rating-score-container">
              <span className="rating-score">{profile?.fideRating ? profile.fideRating : "Unrated"}</span>
              {profile?.fideRating > 0 && <span className="rating-delta">Official Elo</span>}
            </div>
            <div className="rating-subtext">
              {profile?.fideId ? (
                <div className="subtext-copy" onClick={() => handleCopy(profile.fideId, 'fideId')}>
                  <span>FIDE ID: {profile.fideId}</span>
                  {copiedField === 'fideId' ? <Check size={12} /> : <Copy size={12} />}
                </div>
              ) : (
                <span>No FIDE ID linked</span>
              )}
            </div>
          </div>

          {/* Chess.com */}
          <div className="rating-card chesscom">
            <div className="rating-ambient-glow" />
            <div className="rating-badge-header">
              <span className="rating-platform-name">
                <Target size={16} className="platform-icon" /> Chess.com
              </span>
              {profile?.chessComProfileLinked ? (
                <span className="rating-platform-tag green">♟️ Live</span>
              ) : (
                <span className="rating-platform-tag amber">♟ Not linked</span>
              )}
            </div>
            <div className="rating-score-container">
              {chessComLead ? (
                <>
                  <span className="rating-score">{chessComLead.value}</span>
                  <span className="rating-delta green">{chessComLead.label}</span>
                </>
              ) : (
                <span className="rating-score">Unrated</span>
              )}
            </div>
            <div className="rating-subtext">
              {profile?.chessComUsername && chessComControls.length > 0 && (
                <div className="rating-provider-breakdown">
                  {chessComControls.map((control) => (
                    <span key={control.key}>{control.label} <strong>{control.value}</strong></span>
                  ))}
                </div>
              )}
              {profile?.chessComUsername ? (
                <a 
                  href={`https://www.chess.com/member/${profile.chessComUsername}`} 
                  target="_blank" 
                  rel="noreferrer"
                  className="rating-link"
                >
                  <span>@{profile.chessComUsername}</span>
                  <ExternalLink size={13} />
                </a>
              ) : (
                <span>No username linked</span>
              )}
            </div>
          </div>

          {/* Lichess.org */}
          <div className="rating-card lichess">
            <div className="rating-ambient-glow" />
            <div className="rating-badge-header">
              <span className="rating-platform-name">
                <Flame size={16} className="platform-icon" /> Lichess.org
              </span>
              {profile?.lichessProfileLinked ? (
                <span className="rating-platform-tag green oauth-verified-tag" aria-label="Verified through Lichess OAuth">
                  <CheckCircle2 size={11} /> OAuth verified
                </span>
              ) : (
                <span className="rating-platform-tag amber">♞ Open</span>
              )}
            </div>
            <div className="rating-score-container">
              <span className="rating-score">
                {profile?.lichessRapidRating > 0
                  ? profile.lichessRapidRating
                  : profile?.lichessBlitzRating > 0
                    ? profile.lichessBlitzRating
                    : profile?.lichessRatingType === "Classical"
                      ? "—"
                      : profile?.lichessRating || "Unrated"}
              </span>
              {profile?.lichessRating > 0 && (
                <span className="rating-delta amber">
                  {profile.lichessRapidRating > 0 ? "Rapid" : profile.lichessBlitzRating > 0 ? "Blitz" : profile.lichessRatingType === "Classical" ? "Rapid / Blitz pending" : profile.lichessRatingType || "Rapid / Blitz"}
                </span>
              )}
            </div>
            <div className="rating-subtext">
              {profile?.lichessUsername && (
                <div className="rating-provider-breakdown">
                  <span>Rapid <strong>{profile.lichessRapidRating || "—"}</strong></span>
                  <span>Blitz <strong>{profile.lichessBlitzRating || "—"}</strong></span>
                  <span>Bullet <strong>{profile.lichessBulletRating || "—"}</strong></span>
                </div>
              )}
              {profile?.lichessUsername ? (
                <a 
                  href={`https://lichess.org/@/${profile.lichessUsername}`} 
                  target="_blank" 
                  rel="noreferrer"
                  className="rating-link"
                >
                  <span>@{profile.lichessUsername}</span>
                  <ExternalLink size={13} />
                </a>
              ) : (
                <span>No username linked</span>
              )}
            </div>
          </div>


          {/* ZC Club Championships */}
          <div className="rating-card zc-club">
            <div className="rating-ambient-glow" />
            <div className="rating-badge-header">
              <span className="rating-platform-name">
                <Crown size={16} className="platform-icon" /> ZC Championships
              </span>
              <span className="rating-platform-tag blue">Club Hub</span>
            </div>
            <div className="rating-score-container">
              <span className="rating-score">{activeTournaments.length}</span>
              <span className="rating-delta blue">Enrolled</span>
            </div>
            <div className="rating-subtext">
              <a href="/tournaments" className="rating-link blue">
                <span>Browse Tournaments</span>
                <ChevronRight size={13} />
              </a>
            </div>
          </div>
        </section>

        {/* =========================================================================
            3. DASHBOARD TABS NAVIGATION (2-Level Mobile Header + Desktop Tabs)
           ========================================================================= */}
        {(() => {
          const profileNavItems = [
            {
              id: "overview",
              label: "Overview & Dossier",
              icon: <User size={18} />,
              desc: "Performance metrics, rating progression, tactical achievements",
              badge: null
            },
            ...(canViewProgress ? [{
              id: "progress",
              label: "Progress Over Time",
              icon: <TrendingUp size={18} />,
              desc: "Weekly puzzle accuracy, ratings, and coach assessments",
              badge: null
            }] : []),
            {
              id: "tournaments",
              label: "Championships",
              icon: <Trophy size={18} />,
              desc: "Registered tournaments, standings, and match records",
              badge: (activeTournaments.length + (tournamentAchievements?.historicalList?.length || 0)) > 0 ? (activeTournaments.length + (tournamentAchievements?.historicalList?.length || 0)) : null
            },
            {
              id: "chesshub",
              label: "Chess Nights",
              icon: <Swords size={18} />,
              desc: "Club nights played, season place and Chess Nights achievements",
              badge: null
            },
            {
              id: "challenges",
              label: "Challenges Inbox",
              icon: <Swords size={18} />,
              desc: "Head-to-head match challenges and duels",
              badge: challenges.length > 0 ? challenges.length : null
            },
            {
              id: "availability",
              label: "Free Hours & Schedule",
              icon: <Clock size={18} />,
              desc: "Weekly campus availability, presence, and match preferences",
              badge: availability.length > 0 ? availability.length : null
            },
            ...(isOwnProfile ? [{
              id: "reviews",
              label: "Reviews & Warnings",
              icon: <Award size={18} />,
              desc: "Performance feedback from club staff and your warning status",
              badge: (myReviewsData?.activeWarningCount || 0) > 0
                ? myReviewsData.activeWarningCount
                : ((myReviewsData?.feedbacks || []).length > 0 ? (myReviewsData.feedbacks || []).length : null)
            }] : []),
            ...(isOwnProfile ? [{
              id: "settings",
              label: "Account Settings",
              icon: <Settings size={18} />,
              desc: "Profile preferences, avatar customization, and credentials",
              badge: null
            }] : []),
            ...(isAdmin ? [{
              id: "admin",
              label: "Admin Controls",
              icon: <Crown size={18} />,
              desc: "Switch directly to administrator dashboard and tools",
              badge: null
            }] : [])
          ];

          const currentProfileNav = profileNavItems.find(item => item.id === activeTab) || profileNavItems[0] || { id: activeTab, icon: <User size={18} />, label: "Profile Section" };

          return (
            <>
              {/* Level 1: Mobile Compact Current-Section Trigger */}
              <div className="profile-mobile-nav-wrapper">
                <button
                  type="button"
                  className="profile-mobile-nav-trigger"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open Profile Sections Menu"
                  aria-expanded={mobileMenuOpen}
                >
                  <div className="profile-mobile-nav-left">
                    <span className="profile-mobile-nav-menu-icon">☰</span>
                    <span className="profile-mobile-nav-active-icon">{currentProfileNav.icon}</span>
                    <div className="profile-mobile-nav-text">
                      <span className="profile-mobile-nav-section-label">Active Section</span>
                      <span className="profile-mobile-nav-active-title">
                        {currentProfileNav.label}
                        {currentProfileNav.badge !== null && currentProfileNav.badge !== undefined && (
                          <span className="profile-mobile-nav-badge">{currentProfileNav.badge}</span>
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="profile-mobile-nav-right">
                    <span className="profile-mobile-nav-switch-hint">Switch</span>
                    <span className="profile-mobile-nav-arrow">›</span>
                  </div>
                </button>
              </div>

              {/* Level 2: Mobile Expandable Bottom-Sheet Menu Drawer */}
              {mobileMenuOpen && (
                <div className="profile-mobile-menu-overlay" onClick={() => setMobileMenuOpen(false)}>
                  <div 
                    className="profile-mobile-menu-drawer"
                    onClick={(e) => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                  >
                    <div className="profile-mobile-menu-header">
                      <div className="profile-mobile-menu-title-row">
                        <span className="profile-menu-icon">♟️</span>
                        <h3>Profile Navigation Menu</h3>
                      </div>
                      <button
                        type="button"
                        className="profile-mobile-menu-close"
                        onClick={() => setMobileMenuOpen(false)}
                        aria-label="Close menu"
                      >
                        ✕
                      </button>
                    </div>
                    
                    <p className="profile-mobile-menu-subtitle">
                      Tap a section to navigate instantly:
                    </p>

                    <div className="profile-mobile-menu-list">
                      {profileNavItems.map((item) => {
                        const isActive = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`profile-mobile-menu-item ${isActive ? "active-item" : ""}`}
                            onClick={() => {
                              setActiveTab(item.id);
                              setMobileMenuOpen(false);
                            }}
                          >
                            <div className="profile-item-status-icon">
                              {isActive ? "✓" : ""}
                            </div>
                            <span className="profile-item-icon">{item.icon}</span>
                            <div className="profile-item-content">
                              <div className="profile-item-title-row">
                                <span className="profile-item-title">{item.label}</span>
                                {item.badge !== null && item.badge !== undefined && (
                                  <span className={`profile-item-badge ${isActive ? "active-badge" : ""}`}>
                                    {item.badge}
                                  </span>
                                )}
                              </div>
                              <span className="profile-item-desc">{item.desc}</span>
                            </div>
                            <span className="profile-item-arrow">›</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Desktop Dashboard Tabs Navigation (>= 768px) */}
              <div className="dashboard-tabs profile-desktop-tabs">
                <button 
                  type="button"
                  className={`dashboard-tab-btn ${activeTab === 'overview' ? 'active' : ''}`}
                  onClick={() => setActiveTab('overview')}
                >
                  <User size={16} />
                  <span>Overview & Dossier</span>
                </button>

                {canViewProgress && (
                  <button
                    type="button"
                    className={`dashboard-tab-btn ${activeTab === 'progress' ? 'active' : ''}`}
                    onClick={() => setActiveTab('progress')}
                  >
                    <TrendingUp size={16} />
                    <span>Progress</span>
                  </button>
                )}
                
                <button 
                  type="button"
                  className={`dashboard-tab-btn ${activeTab === 'tournaments' ? 'active' : ''}`}
                  onClick={() => setActiveTab('tournaments')}
                >
                  <Trophy size={16} />
                  <span>Championships</span>
                  <span className="tab-badge-count">{activeTournaments.length + (tournamentAchievements?.historicalList?.length || 0)}</span>
                </button>

                <button
                  type="button"
                  className={`dashboard-tab-btn ${activeTab === 'chesshub' ? 'active' : ''}`}
                  onClick={() => setActiveTab('chesshub')}
                >
                  <Swords size={16} />
                  <span>Chess Nights</span>
                </button>

                <button 
                  type="button"
                  className={`dashboard-tab-btn ${activeTab === 'challenges' ? 'active' : ''}`}
                  onClick={() => setActiveTab('challenges')}
                >
                  <Swords size={16} />
                  <span>Challenges Inbox</span>
                  {challenges.length > 0 && <span className="tab-badge-count gold">{challenges.length}</span>}
                </button>

                <button 
                  type="button"
                  className={`dashboard-tab-btn ${activeTab === 'availability' ? 'active' : ''}`}
                  onClick={() => setActiveTab('availability')}
                >
                  <Clock size={16} />
                  <span>Free Hours &amp; Match Schedule</span>
                  {availability.length > 0 && <span className="tab-badge-count gold">{availability.length}</span>}
                </button>

                {isOwnProfile && (
                  <button
                    type="button"
                    className={`dashboard-tab-btn ${activeTab === 'reviews' ? 'active' : ''}`}
                    onClick={() => setActiveTab('reviews')}
                  >
                    <Award size={16} />
                    <span>Reviews &amp; Warnings</span>
                    {(myReviewsData?.activeWarningCount || 0) > 0 && (
                      <span className="tab-badge-count gold">{myReviewsData.activeWarningCount}</span>
                    )}
                  </button>
                )}

                {isOwnProfile && (
                  <button 
                    type="button"
                    className={`dashboard-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
                    onClick={() => setActiveTab('settings')}
                  >
                    <Settings size={16} />
                    <span>Account Settings</span>
                  </button>
                )}

                {isAdmin && (
                  <button 
                    type="button"
                    className={`dashboard-tab-btn admin ${activeTab === 'admin' ? 'active' : ''}`}
                    onClick={() => setActiveTab('admin')}
                  >
                    <Crown size={16} />
                    <span>👑 Admin Controls</span>
                  </button>
                )}
              </div>
            </>
          );
        })()}

        {/* =========================================================================
            4. TAB CONTENT: OVERVIEW
           ========================================================================= */}
        {activeTab === 'overview' && (
          <div className="profile-tab-pane profile-fade-in">
            <div className="my-chess-summary-card glass-panel">
              <div>
                <span className="my-chess-eyebrow">MY CHESS</span>
                <h2>Performance snapshot</h2>
                <p>Keep track of your tournament journey at ZC Chess Club.</p>
              </div>
              <div className="my-chess-summary-grid">
                <div><strong>{chessSummary.tournaments}</strong><span>Tournaments</span></div>
                <div><strong>{chessSummary.wins}</strong><span>Wins</span></div>
                <div><strong>{winRate}%</strong><span>Win rate</span></div>
                <div><strong>{chessSummary.podiums}</strong><span>Podiums</span></div>
              </div>
            </div>
            <div className="overview-bento-grid">
              
              {/* Card 1: Academic & Personal Dossier */}
              <div className="bento-card glass-panel">
                <div className="bento-card-header">
                  <div className="header-icon-box gold">
                    <User size={18} />
                  </div>
                  <div>
                    <h3 className="card-title">Academic & Student Dossier</h3>
                    <p className="card-subtitle">Official university identity and member contact information</p>
                  </div>
                </div>

                <div className="details-list">
                  <div className="detail-item">
                    <span className="detail-label"><User size={14} /> Full Name</span>
                    <span className="detail-val">{profile?.name || "Not specified"}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label"><Calendar size={14} /> Batch / Year</span>
                    <span className="detail-val">{profile?.batch ? `Batch ${profile.batch}` : "N/A"}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label"><Clock size={14} /> Member Since</span>
                    <span className="detail-val">
                      {profile?.createdAt 
                        ? new Date(profile.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" }) 
                        : "Active ZC Tactician"}
                    </span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label"><Shield size={14} /> Campus Standing</span>
                    <span className="detail-val">
                      {dynamicStanding.detailTitle}
                    </span>
                  </div>
                  {(isOwnProfile || isAdmin) && (
                    <div className="detail-item">
                      <span className="detail-label"><Phone size={14} /> Contact Phone</span>
                      <span className="detail-val">
                        {profile?.phone || "Not set"}
                        {isOwnProfile && (
                          <span className="privacy-pill-badge" title="Strictly private: Only you and verified Club Administrators can see this">
                            🔒 Private (Admin only)
                          </span>
                        )}
                        {isAdmin && !isOwnProfile && (
                          <span className="admin-only-badge" title="Visible to Administrator">
                            👑 Admin View
                          </span>
                        )}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Card 2: Chess Philosophy & Preferences */}
              <div className="bento-card glass-panel">
                <div className="bento-card-header">
                  <div className="header-icon-box amber">
                    <Swords size={18} />
                  </div>
                  <div>
                    <h3 className="card-title">Chess Identity & Philosophy</h3>
                    <p className="card-subtitle">Personal playing style, repertoire, and tournament motto</p>
                  </div>
                </div>

                <div className="details-list">
                  <div className="detail-item">
                    <span className="detail-label"><Crown size={14} /> Official FIDE Chess Title</span>
                    <span className="detail-val highlight-gold">
                      {getValidFideTitle(profile?.chessTitle) ? `🏆 ${getValidFideTitle(profile.chessTitle)}` : "None / Un-titled"}
                    </span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label"><Compass size={14} /> Favorite Opening Repertoire</span>
                    <span className="detail-val opening-badge">
                      ♟️ {profile?.favOpening || "Not specified"}
                    </span>
                  </div>
                  {profile?.playstyle && (
                    <div className="detail-item">
                      <span className="detail-label"><Flame size={14} /> Preferred Playing Style</span>
                      <span className="detail-val playstyle-badge">
                        ⚡ {profile.playstyle}
                      </span>
                    </div>
                  )}
                  <div className="detail-item">
                    <span className="detail-label"><Heart size={14} /> Campus Cheers Received</span>
                    <span className="detail-val cheer-count-badge">
                      👏 {cheerCount} Community Cheers
                    </span>
                  </div>
                  {profile?.linkedHistoricalName && (
                    <div className="detail-item">
                      <span className="detail-label"><Trophy size={14} /> Historical Champion Profile</span>
                      <span className="detail-val highlight-gold">
                        🏅 Linked to: {profile.linkedHistoricalName}
                      </span>
                    </div>
                  )}
                  <div className="detail-item full-width">
                    <span className="detail-label"><Star size={14} /> Personal Chess Motto & Bio</span>
                    <blockquote className="bio-quote-box">
                      {profile?.bio ? `"${profile.bio}"` : (isOwnProfile ? "No personal bio set yet. You can add your chess philosophy and tournament motto in Account Settings." : "No personal bio provided.")}
                    </blockquote>
                  </div>
                </div>
              </div>

              {/* Card 3: Club Accolades & Badges */}
              <div className="bento-card glass-panel full-width-card">
                <div className="bento-card-header">
                  <div className="header-icon-box blue">
                    <Award size={18} />
                  </div>
                  <div>
                    <h3 className="card-title">Club Accolades & Milestones</h3>
                    <p className="card-subtitle">Badges unlocked as an active member of ZC Chess Club</p>
                  </div>
                </div>

                <ClubAccolades
                  badges={buildClubBadges({
                    profile,
                    tournamentAchievements,
                    activeTournaments,
                    tournaments,
                    headToHead,
                    memberBadges
                  })}
                />
              </div>

            </div>
          </div>
        )}

        {activeTab === 'reviews' && isOwnProfile && (
          <div className="dashboard-tab-content" style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
            <div className="glass-panel" style={{ padding: "20px", borderRadius: "16px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.2rem", color: "#f3c144" }}>My Reviews &amp; Warnings</h2>
                <p style={{ margin: "4px 0 0", fontSize: "0.88rem", color: "#bab19c" }}>
                  Active Warnings: <strong>{myReviewsData?.activeWarningCount || 0}</strong> • Feedback Received: <strong>{(myReviewsData?.feedbacks || []).length}</strong>
                </p>
              </div>
              <button type="button" className="btn-hero-action secondary" onClick={loadMyReviews} disabled={myReviewsLoading}>
                <span>{myReviewsLoading ? "Refreshing..." : "Refresh"}</span>
              </button>
            </div>

            {myReviewsError && (
              <div className="progress-error" role="alert">{myReviewsError}</div>
            )}

            {myReviewsLoading && !myReviewsData ? (
              <ListRowsSkeleton rows={4} showAvatar={false} />
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: "18px" }}>
                <div className="glass-panel" style={{ padding: "20px", borderRadius: "16px" }}>
                  <h3 style={{ marginTop: 0, color: "#f3c144" }}>Performance Feedback ({(myReviewsData?.feedbacks || []).length})</h3>
                  {(myReviewsData?.feedbacks || []).length === 0 ? (
                    <p style={{ color: "#bab19c", fontSize: "0.9rem" }}>No feedback recorded yet.</p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      {myReviewsData.feedbacks.map((fb) => (
                        <article key={fb._id} style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: "12px", padding: "14px", display: "flex", flexDirection: "column", gap: "6px" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
                            <strong>{fb.period} — Avg {fb.averageRating}/5</strong>
                            <span style={{ fontSize: "0.78rem", color: "#9c9484" }}>By {fb.authorName} • {new Date(fb.createdAt).toLocaleDateString()}</span>
                          </div>
                          <div style={{ fontSize: "0.8rem", color: "#bab19c" }}>
                            Attendance {fb.ratings?.attendance}/5 • Commitment {fb.ratings?.taskCommitment}/5 • Teamwork {fb.ratings?.teamwork}/5 • Initiative {fb.ratings?.initiative}/5 • Comm {fb.ratings?.communication}/5
                          </div>
                          <div><strong>Strength:</strong> {fb.strength}</div>
                          <div><strong>To Improve:</strong> {fb.improvement}</div>
                          {fb.extraNotes && <div><strong>Notes:</strong> {fb.extraNotes}</div>}
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                <div className="glass-panel" style={{ padding: "20px", borderRadius: "16px" }}>
                  <h3 style={{ marginTop: 0, color: "#f3c144" }}>Warnings ({(myReviewsData?.warnings || []).length})</h3>
                  {(myReviewsData?.warnings || []).length === 0 ? (
                    <p style={{ color: "#bab19c", fontSize: "0.9rem" }}>No warnings on record.</p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      {myReviewsData.warnings.map((w) => (
                        <article key={w._id} style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: "12px", padding: "14px", opacity: w.status === "revoked" ? 0.72 : 1, display: "flex", flexDirection: "column", gap: "6px" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
                            <strong>Warning #{w.warningNumber} ({w.status === "revoked" ? "Revoked" : "Active"})</strong>
                            <span style={{ fontSize: "0.78rem", color: "#9c9484" }}>By {w.issuedByName} • {new Date(w.createdAt).toLocaleDateString()}</span>
                          </div>
                          <div><strong>Reason:</strong> {w.reason}</div>
                          {w.eventDate && <div style={{ fontSize: "0.8rem", color: "#9c9484" }}>Event Date: {w.eventDate}</div>}
                          {w.status === "revoked" && (
                            <div style={{ fontSize: "0.8rem", color: "#9c9484" }}>Revoked by {w.revokedByName}: {w.revokeReason}</div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'progress' && canViewProgress && (
          <div className="profile-tab-pane profile-fade-in">
            <div className="progress-pane-header">
              <div>
                <span className="my-chess-eyebrow">WEEKLY DEVELOPMENT</span>
                <h2><BarChart3 size={22} /> Progress over time</h2>
                <p>Puzzle results, rating changes, and coach-assessed training levels.</p>
              </div>
              <a href="/puzzlechallenge" className="btn-browse-tournaments">Practice weekly puzzles</a>
            </div>

            {progressLoading && <ListRowsSkeleton rows={3} showAvatar={false} />}
            {progressError && <div className="progress-error" role="alert">{progressError}</div>}

            {!progressLoading && !progressError && progressHistory && (
              <div className="progress-history-grid">
                <section className="progress-history-card glass-panel">
                  <div className="progress-history-card-heading">
                    <Target size={18} />
                    <div>
                      <h3>Puzzle accuracy</h3>
                      <p>Correctly solved puzzles per weekly challenge</p>
                    </div>
                  </div>
                  {(progressHistory.puzzleAccuracy || []).length > 0 ? (
                    <div className="progress-chart-scroll">
                      {progressHistory.puzzleAccuracy.slice(-10).map((week) => (
                        <div className="progress-chart-column" key={week.tournamentId}>
                          <strong>{week.accuracy}%</strong>
                          <div className="progress-chart-track">
                            <div
                              className="progress-chart-fill"
                              style={{ height: `${Math.max(4, week.accuracy)}%` }}
                            />
                          </div>
                          <span title={week.title}>{week.title}</span>
                          <small>{week.solved}/{week.attempted} solved</small>
                          <small>{week.week || "Date unavailable"}</small>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="progress-empty-message">Complete a weekly puzzle challenge to start your accuracy history.</p>
                  )}
                </section>

                <section className="progress-history-card glass-panel">
                  <div className="progress-history-card-heading">
                    <TrendingUp size={18} />
                    <div>
                      <h3>Rating history</h3>
                      <p>Weekly FIDE, Chess.com, and Lichess snapshots</p>
                    </div>
                  </div>
                  {(progressHistory.ratingHistory || []).length > 0 ? (
                    <>
                      <div className="rating-history-list">
                        {progressHistory.ratingHistory.slice(-10).reverse().map((snapshot, index) => (
                          <div className="rating-history-row" key={`${snapshot.recordedAt}-${index}`}>
                            <time>{snapshot.weekStart ? `Week of ${snapshot.weekStart}` : snapshot.recordedAt ? new Date(snapshot.recordedAt).toLocaleDateString() : "Date unavailable"}</time>
                            <span>FIDE <strong>{snapshot.fideRating || "—"}</strong></span>
                            <span>Chess.com <strong>{snapshot.chessComRating || "—"}</strong></span>
                            <span>Lichess <strong>{snapshot.lichessRating || "—"}</strong></span>
                            {snapshot.source === "baseline" && <small>Starting snapshot</small>}
                          </div>
                        ))}
                      </div>
                      <p className="progress-history-note">Rating history starts from the first recorded snapshot; earlier changes are not available.</p>
                    </>
                  ) : (
                    <p className="progress-empty-message">Add or update a rating in your profile settings to begin tracking it.</p>
                  )}
                </section>

                <section className="progress-history-card glass-panel training-progress-card">
                  <div className="progress-history-card-heading">
                    <Users size={18} />
                    <div>
                      <h3>Training progress</h3>
                      <p>Weekly skill level reviewed by the training team</p>
                    </div>
                  </div>

                  {(isTrainingStaff || isAdmin) && profile?.email?.toLowerCase() !== loggedInEmail.toLowerCase() && (
                    <form className="assessment-form" onSubmit={handleSubmitAssessment}>
                      <label>
                        This week’s skill level
                        <select value={assessmentTier} onChange={(event) => setAssessmentTier(event.target.value)}>
                          {Object.entries(TRAINING_SKILL_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Coach notes (optional)
                        <textarea
                          value={assessmentNotes}
                          onChange={(event) => setAssessmentNotes(event.target.value)}
                          maxLength={500}
                          rows={3}
                          placeholder="Add a short note for the player"
                        />
                      </label>
                      {assessmentError && <p className="progress-error" role="alert">{assessmentError}</p>}
                      {assessmentSuccess && <p className="progress-success" role="status">{assessmentSuccess}</p>}
                      <button type="submit" className="btn-primary-action" disabled={assessmentSaving}>
                        {assessmentSaving ? "Saving…" : "Save this week’s assessment"}
                      </button>
                    </form>
                  )}

                  {(progressHistory.assessments || []).length > 0 ? (
                    <div className="assessment-history-list">
                      {[...progressHistory.assessments].reverse().map((assessment) => (
                        <article className="assessment-history-row" key={assessment.weekStart}>
                          <div>
                            <strong>{TRAINING_SKILL_LABELS[assessment.skillTier] || assessment.skillTier}</strong>
                            <span>Week of {assessment.weekStart}</span>
                          </div>
                          <small>Coach: {assessment.trainerName || "Training team"}</small>
                          {assessment.notes && <p>{assessment.notes}</p>}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="progress-empty-message">No weekly coach assessments have been recorded yet.</p>
                  )}
                </section>
              </div>
            )}
            {headToHead && headToHead.totals && headToHead.totals.games > 0 && (
              <div className="settings-section" id="statistics" style={{ marginTop: '18px' }}>
                <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  📊 Statistics
                </h3>
                <p className="settings-subtitle">Every number here comes from finished games already recorded. Nothing is entered by hand.</p>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))', gap: '10px', margin: '14px 0' }}>
                  {[
                    ['Games', headToHead.totals.games],
                    ['Wins', headToHead.totals.wins],
                    ['Draws', headToHead.totals.draws],
                    ['Losses', headToHead.totals.losses],
                    ['Win %', headToHead.winPercentage === null ? '—' : `${headToHead.winPercentage}%`]
                  ].map(([label, value]) => (
                    <div key={label} style={{ padding: '10px 12px', borderRadius: '10px', background: 'rgba(243, 193, 68, 0.07)', border: '1px solid rgba(243, 193, 68, 0.22)' }}>
                      <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#f3c144' }}>{value}</div>
                      <div style={{ fontSize: '0.74rem', color: '#bab19c', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</div>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', fontSize: '0.82rem', color: '#bab19c', marginBottom: '16px' }}>
                  <span><strong style={{ color: '#f0f0f0' }}>As White:</strong> {headToHead.totals.asWhite.games} {headToHead.totals.asWhite.games === 1 ? 'game' : 'games'} · {headToHead.totals.asWhite.wins}W {headToHead.totals.asWhite.draws}D {headToHead.totals.asWhite.losses}L</span>
                  <span><strong style={{ color: '#f0f0f0' }}>As Black:</strong> {headToHead.totals.asBlack.games} {headToHead.totals.asBlack.games === 1 ? 'game' : 'games'} · {headToHead.totals.asBlack.wins}W {headToHead.totals.asBlack.draws}D {headToHead.totals.asBlack.losses}L</span>
                </div>

                <h4 style={{ margin: '0 0 8px', fontSize: '0.95rem' }}>Head to head</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {headToHead.opponents.map((opponent) => (
                    <div key={`${opponent.name}-${opponent.email || 'none'}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', padding: '9px 12px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                      <div>
                        {opponent.email ? (
                          <a href={`/profile?email=${encodeURIComponent(opponent.email)}`} style={{ color: '#f3c144', fontWeight: 700, textDecoration: 'none' }}>{opponent.name}</a>
                        ) : (
                          <span style={{ fontWeight: 700 }}>{opponent.name}</span>
                        )}
                        <span style={{ color: '#7d7663', fontSize: '0.76rem', marginLeft: '8px' }}>{opponent.games} game{opponent.games === 1 ? '' : 's'}</span>
                      </div>
                      <div style={{ fontSize: '0.82rem', color: '#d9d2c2' }}>
                        <span style={{ color: '#6ee7b7', fontWeight: 700 }}>{opponent.wins}W</span>
                        {' · '}
                        <span style={{ color: '#bab19c' }}>{opponent.draws}D</span>
                        {' · '}
                        <span style={{ color: '#fca5a5', fontWeight: 700 }}>{opponent.losses}L</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* =========================================================================
            5. TAB CONTENT: MY TOURNAMENTS
           ========================================================================= */}
        {activeTab === 'tournaments' && (
          <div className="profile-tab-pane profile-fade-in">
            <div className="tournaments-pane-header">
              <div>
                <h3 className="section-title">My Registered Championships</h3>
                <p className="section-subtitle">Track your upcoming tournament schedules, pairings, and match fixtures</p>
              </div>
              <a href="/tournaments" className="btn-browse-tournaments">
                <Sparkles size={16} />
                <span>Explore Tournaments</span>
              </a>
            </div>

            {activeTournaments.length === 0 && (!tournamentAchievements.historicalList || tournamentAchievements.historicalList.length === 0) ? (
              <div className="empty-state-card glass-panel">
                <div className="empty-icon-glow">
                  <Trophy size={48} />
                </div>
                <h4>No Active Championships Enrolled</h4>
                <p>You haven't registered for any Zewail City Chess Club tournaments yet. Join our Swiss & Knockout events to compete for trophies, club ratings, and campus glory!</p>
                <a href="/tournaments" className="btn-primary-action">
                  <span>Browse Active Championships ➔</span>
                </a>
              </div>
            ) : (
              <div className="tournament-grid-dashboard">
                {activeTournaments.map((t) => {
                  const reg = t.myRegistration || t.registrations?.find((r) => r.email && profile?.email && r.email.toLowerCase() === profile.email.toLowerCase());
                  const isPlayer = t.myPlayersList != null
                    ? !!t.myPlayersList
                    : (t.playersList || []).some((p) => typeof p === 'string' ? p.toLowerCase() === (profile?.name || '').toLowerCase() : p.name && (p.name.toLowerCase() === (profile?.name || '').toLowerCase() || (profile?.email && p.email && p.email.toLowerCase() === profile.email.toLowerCase())));
                  const isCompleted = t.status === "Completed" || t.status === "completed" || t.status === "closed" || t.status === "Finished";
                  const isPuzzle = t.category === "puzzle" || (t.type || "").toLowerCase().includes("puzzle");

                  let status = "Pending Review";
                  if (isCompleted) {
                    status = "Completed";
                  } else if (isPlayer) {
                    status = "Playing (Approved)";
                  } else if (reg) {
                    status = reg.status === "Approved" ? "Playing (Approved)" : reg.status;
                  }

                  const userRankStr = t.userResult?.rank || (t.userResult?.isChampion ? "🥇 1st Place Champion" : (isPuzzle ? "Honored Tactician" : "Honored Competitor"));
                  const userScoreStr = t.userResult?.score || "";

                  return (
                    <div 
                      key={t._id} 
                      className="tournament-card-dashboard glass-panel"
                      style={{
                        borderColor: isCompleted && t.userResult?.isChampion ? "rgba(243, 193, 68, 0.45)" : undefined,
                        borderLeft: isCompleted && t.userResult?.isChampion ? "3px solid #f3c144" : undefined
                      }}
                    >
                      <div className="t-header">
                        <div>
                          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "4px" }}>
                            <div className="t-format-pill">{t.format || t.type || "Swiss System"}</div>
                            {isPuzzle && (
                              <span style={{
                                display: "inline-block",
                                padding: "2px 8px",
                                borderRadius: "10px",
                                fontSize: "0.7rem",
                                fontWeight: 700,
                                background: "rgba(139,92,246,0.15)",
                                color: "#a78bfa",
                                border: "1px solid rgba(139,92,246,0.3)"
                              }}>
                                🧩 Puzzle Arena
                              </span>
                            )}
                          </div>
                          <h3 className="t-title">{t.title}</h3>
                        </div>
                        <span className={`t-status ${isCompleted ? 'approved' : (status.toLowerCase().includes('approved') || status.toLowerCase().includes('playing') ? 'approved' : '')}`} style={{ background: isCompleted ? "rgba(72,187,120,0.15)" : undefined, color: isCompleted ? "#68d391" : undefined, border: isCompleted ? "1px solid #48bb78" : undefined }}>
                          {isCompleted ? "✅ Completed" : status}
                        </span>
                      </div>

                      {/* Completed Result Banner */}
                      {isCompleted && (
                        <div style={{
                          background: "rgba(243, 193, 68, 0.08)",
                          border: "1px solid rgba(243, 193, 68, 0.25)",
                          borderRadius: "10px",
                          padding: "10px 14px",
                          margin: "12px 0",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          flexWrap: "wrap",
                          gap: "8px"
                        }}>
                          <div>
                            <span style={{ fontSize: "0.74rem", textTransform: "uppercase", letterSpacing: "0.5px", color: "#a89f91", display: "block", fontWeight: 700 }}>
                              Final Standing & Honors
                            </span>
                            <span style={{ fontSize: "0.95rem", fontWeight: 800, color: t.userResult?.isChampion ? "#f3c144" : "#e2e8f0" }}>
                              {userRankStr} {userScoreStr && <span style={{ color: "#a89f91", fontSize: "0.85rem", fontWeight: 600 }}>({userScoreStr})</span>}
                            </span>
                          </div>
                          <span style={{ fontSize: "1.2rem" }}>
                            {t.userResult?.isChampion ? "🏆" : (t.userResult?.place === 2 ? "🥈" : (t.userResult?.place === 3 ? "🥉" : "📜"))}
                          </span>
                        </div>
                      )}

                      <div className="t-info-grid">
                        <div className="t-info-col">
                          <Calendar size={14} className="t-icon" />
                          <span><strong>Date:</strong> {t.startDate ? new Date(t.startDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "TBD"}</span>
                        </div>
                        <div className="t-info-col">
                          <Compass size={14} className="t-icon" />
                          <span><strong>Location:</strong> {t.location || "Zewail City"}</span>
                        </div>
                        <div className="t-info-col">
                          <Swords size={14} className="t-icon" />
                          <span><strong>Players:</strong> {t.players || t.playersList?.length || 0} Registered</span>
                        </div>
                      </div>

                      {!isCompleted && isPlayer && renderMatches(t)}

                      {/* Action buttons for completed vs upcoming */}
                      {isCompleted ? (
                        <div style={{ marginTop: "14px", display: "flex", gap: "8px", flexWrap: "wrap", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "12px" }}>
                          <button
                            type="button"
                            onClick={() => {
                              generateWinnerCertificate({
                                playerName: profile?.name || "Player",
                                rank: userRankStr,
                                tournamentTitle: t.title,
                                tournamentType: t.type || (isPuzzle ? "Puzzle Tactics Arena" : "Swiss Championship"),
                                pointsOrScore: userScoreStr,
                                date: t.startDate ? new Date(t.startDate).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
                                location: t.location || "Zewail City of Science and Technology",
                                format: "pdf"
                              });
                            }}
                            style={{
                              background: "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)",
                              color: "#12100d",
                              border: "none",
                              padding: "8px 14px",
                              borderRadius: "8px",
                              fontSize: "0.82rem",
                              fontWeight: 800,
                              cursor: "pointer",
                              boxShadow: "0 2px 10px rgba(243,193,68,0.35)",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px"
                            }}
                            title="Download your official diploma certificate (PDF)"
                          >
                            <span>📜</span>
                            <span>{isOwnProfile ? "My Certificate (PDF)" : "Certificate (PDF)"}</span>
                          </button>

                          <a
                            href={isPuzzle ? "/puzzles" : `/tournaments/${t._id}`}
                            style={{
                              background: "rgba(255, 255, 255, 0.06)",
                              color: "#e2d9cc",
                              border: "1px solid rgba(255, 255, 255, 0.15)",
                              padding: "8px 12px",
                              borderRadius: "8px",
                              fontSize: "0.8rem",
                              fontWeight: 700,
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px"
                            }}
                          >
                            <span>{isPuzzle ? "View Arena ➔" : "View Results ➔"}</span>
                          </a>
                        </div>
                      ) : (
                        t.status === "Upcoming" && (
                          <div className="t-actions">
                            <button 
                              type="button"
                              onClick={() => handleLeaveTournament(t._id)}
                              className="btn-leave-tournament"
                            >
                              Leave Tournament
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Historical Championships & Hall of Fame Records */}
            {tournamentAchievements.historicalList && tournamentAchievements.historicalList.length > 0 && (
              <div className="historical-tournaments-section" style={{ marginTop: "40px" }}>
                <div className="tournaments-pane-header">
                  <div>
                    <h3 className="section-title">🏆 Historical Championships & Hall of Fame</h3>
                    <p className="section-subtitle">
                      Official tournaments and puzzle challenges completed — your full competitive record with scores, ranks, and official certificates
                    </p>
                  </div>
                  <a href="/history?tab=halloffame" className="btn-browse-tournaments">
                    <Trophy size={16} />
                    <span>View Hall of Fame</span>
                  </a>
                </div>

                {/* Unified Card View */}
                <div className="tournament-grid-dashboard">
                  {tournamentAchievements.historicalList.map((ht, idx) => {
                    const rankLabel = ht.place === 1 ? "🥇 1st" : ht.place === 2 ? "🥈 2nd" : ht.place === 3 ? "🥉 3rd" : `#${ht.place}`;
                    // eslint-disable-next-line no-unused-vars
                    const certRankStr = ht.place === 1 ? "🥇 1st Place Champion" : ht.place === 2 ? "🥈 2nd Place" : ht.place === 3 ? "🥉 3rd Place" : `#${ht.place} Place`;
                    const categoryLabel = (ht.category || "tournament") === "puzzle" ? "🧩 Puzzle" : "♟️ Tournament";
                    const canDownloadCert = isOwnProfile || isAdmin;

                    return (
                      <div
                        key={`hist-mobile-${idx}`}
                        className="tournament-card-dashboard glass-panel historical-card"
                        style={{
                          borderColor: ht.isChampion ? "rgba(243, 193, 68, 0.4)" : "rgba(255, 255, 255, 0.1)",
                          borderLeft: ht.isChampion ? "3px solid #f3c144" : undefined
                        }}
                      >
                        <div className="t-header">
                          <div>
                            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "6px" }}>
                              <span className="t-format-pill" style={{ background: "rgba(243, 193, 68, 0.15)", color: "#f3c144", border: "1px solid rgba(243, 193, 68, 0.3)" }}>
                                📜 Historical
                              </span>
                              <span style={{
                                display: "inline-block",
                                padding: "2px 8px",
                                borderRadius: "10px",
                                fontSize: "0.7rem",
                                fontWeight: 700,
                                background: (ht.category || "tournament") === "puzzle" ? "rgba(139,92,246,0.15)" : "rgba(59,130,246,0.15)",
                                color: (ht.category || "tournament") === "puzzle" ? "#a78bfa" : "#60a5fa",
                                border: (ht.category || "tournament") === "puzzle" ? "1px solid rgba(139,92,246,0.3)" : "1px solid rgba(59,130,246,0.3)"
                              }}>
                                {categoryLabel}
                              </span>
                            </div>
                            <h3 className="t-title">{ht.title}</h3>
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: "8px", alignItems: "center", margin: "10px 0", flexWrap: "wrap" }}>
                          <span style={{
                            display: "inline-block",
                            padding: "4px 14px",
                            borderRadius: "8px",
                            fontSize: "0.88rem",
                            fontWeight: 900,
                            background: ht.place === 1 ? "linear-gradient(135deg, rgba(243,193,68,0.25), rgba(212,163,42,0.12))" : ht.place === 2 ? "rgba(192,192,192,0.15)" : ht.place === 3 ? "rgba(205,127,50,0.15)" : "rgba(255,255,255,0.08)",
                            color: ht.place === 1 ? "#f3c144" : ht.place === 2 ? "#c0c0c0" : ht.place === 3 ? "#cd7f32" : "#94a3b8",
                            border: ht.place === 1 ? "1px solid rgba(243,193,68,0.4)" : "1px solid rgba(255,255,255,0.1)"
                          }}>
                            {rankLabel}
                          </span>
                          <span style={{ fontSize: "0.82rem", color: "#cbd5e1", fontWeight: 600 }}>
                            {ht.award}
                          </span>
                        </div>

                        <div className="t-info-grid" style={{ marginBottom: "12px" }}>
                          <div className="t-info-col">
                            <span className="info-label">Date</span>
                            <span className="info-value">📅 {new Date(ht.date).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</span>
                          </div>
                          <div className="t-info-col">
                            <span className="info-label">Location</span>
                            <span className="info-value">📍 {ht.location}</span>
                          </div>
                          <div className="t-info-col">
                            <span className="info-label">Format</span>
                            <span className="info-value">⚡ {ht.type}</span>
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "12px" }}>
                          {canDownloadCert && (
                            <button
                              type="button"
                              onClick={() => {
                                generateWinnerCertificate({
                                  playerName: profile?.name || "Player",
                                  rank: ht.award || (ht.place === 1 ? "🥇 1st Place Champion" : ht.place === 2 ? "🥈 2nd Place" : ht.place === 3 ? "🥉 3rd Place" : `#${ht.place} Place`),
                                  tournamentTitle: ht.title,
                                  tournamentType: ht.type,
                                  pointsOrScore: ht.score || "",
                                  date: new Date(ht.date).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
                                  location: ht.location || "Zewail City of Science and Technology",
                                  format: "pdf"
                                });
                              }}
                              style={{
                                background: isOwnProfile
                                  ? "linear-gradient(135deg, #f7ce68 0%, #f3c144 60%, #c99522 100%)"
                                  : "linear-gradient(135deg, rgba(243,193,68,0.2) 0%, rgba(212,163,42,0.1) 100%)",
                                border: isOwnProfile ? "none" : "1px solid rgba(243,193,68,0.45)",
                                color: isOwnProfile ? "#12100d" : "#f3c144",
                                padding: "7px 14px",
                                borderRadius: "6px",
                                fontSize: "0.8rem",
                                fontWeight: 800,
                                cursor: "pointer",
                                boxShadow: isOwnProfile ? "0 2px 8px rgba(243,193,68,0.4)" : "none",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "5px"
                              }}
                              title="Download official diploma certificate (PDF)"
                            >
                              <span>📜</span>
                              <span>{isOwnProfile ? "My Certificate" : "Certificate"}</span>
                            </button>
                          )}
                          <a
                            href={`/history?tab=events&q=${encodeURIComponent(profile?.name?.split(' ')[0] || "")}`}
                            className="btn-browse-tournaments"
                            style={{ padding: "7px 14px", fontSize: "0.8rem", textDecoration: "none" }}
                          >
                            <span>📜 Timeline ➔</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* =========================================================================
            5A2. TAB CONTENT: CHESS HUB
            The club's own points and rank system: identity, tiles, ladder, every club
            night, and the placements that go with them. It is its own section because
            Championships above is about club championships, not Chess.com results.
           ========================================================================= */}
        {activeTab === 'chesshub' && (
          <div className="profile-tab-pane profile-fade-in">
        {/* The person's chess, as part of their profile rather than a second page. */}
        <ProfileChessSection
          memberId={ownProfileId}
          memberRatings={{
            rapid: profile?.chessComRapidRating,
            blitz: profile?.chessComBlitzRating,
            bullet: profile?.chessComBulletRating,
          }}
        />

          </div>
        )}

        {/* =========================================================================
            5B. TAB CONTENT: CHALLENGES INBOX
           ========================================================================= */}
        {activeTab === 'challenges' && (
          <div className="profile-tab-pane profile-fade-in">
            <div className="challenges-container glass-panel">
              <div className="settings-header-strip">
                <div>
                  <h3 className="card-title">
                    <Swords size={20} /> Campus Challenges Inbox
                  </h3>
                  <p className="settings-subtitle">Direct 1-on-1 duel invitations and matches across Zewail City campus.</p>
                </div>
                {!isOwnProfile && (
                  <button 
                    type="button" 
                    className="btn-open-challenge-modal" 
                    onClick={() => setChallengeModalOpen(true)}
                  >
                    <Swords size={15} />
                    <span>Challenge {profile.name?.split(' ')[0]}</span>
                  </button>
                )}
              </div>

              {challenges.length === 0 ? (
                <div className="empty-state-box">
                  <div className="empty-icon-circle">
                    <Swords size={32} />
                  </div>
                  <h4>No Active Challenges Yet</h4>
                  <p>
                    {isOwnProfile 
                      ? "You have no incoming challenge invitations. Browse the campus roster to challenge fellow members to blitz or rapid!"
                      : `${profile.name} has no open public challenges right now. Be the first to issue a duel!`}
                  </p>
                  <a href="/#players" className="btn-browse-players">
                    <span>Browse Club Community ➔</span>
                  </a>
                </div>
              ) : (
                <div className="challenges-list-grid">
                  {challenges.map((c, idx) => {
                    const isPending = c.status === "Pending" || c.status === "pending";
                    const isAccepted = c.status === "Accepted" || c.status === "accepted";
                    const isDeclined = c.status === "Declined" || c.status === "declined";

                    return (
                      <div key={c._id || idx} className={`challenge-item-card ${c.status?.toLowerCase()}`}>
                        <div className="challenge-item-header">
                          <div className="challenger-identity">
                            <div className="challenger-avatar-placeholder">
                              {(c.fromName || "M")[0].toUpperCase()}
                            </div>
                            <div>
                              <h4 className="challenger-name">{c.fromName || "Student"}</h4>
                              <span className="challenger-email">{c.fromEmail}</span>
                            </div>
                          </div>
                          <span className={`challenge-status-badge ${c.status?.toLowerCase()}`}>
                            {isPending && "⏳ Pending"}
                            {isAccepted && "⚔️ Accepted"}
                            {isDeclined && "✕ Declined"}
                          </span>
                        </div>

                        <div className="challenge-details-grid">
                          <div className="c-detail-item">
                            <span className="c-label">Time Control:</span>
                            <span className="c-val">{c.timeControl || "3+2 Blitz"}</span>
                          </div>
                          <div className="c-detail-item">
                            <span className="c-label">Venue / Link:</span>
                            <span className="c-val">{c.location || "Academic Building Lounge"}</span>
                          </div>
                          {c.message && (
                            <div className="c-detail-item full">
                              <span className="c-label">Note:</span>
                              <span className="c-val message">"{c.message}"</span>
                            </div>
                          )}
                        </div>

                        {isOwnProfile && isPending && (
                          <div className="challenge-actions-row">
                            <button 
                              type="button" 
                              className="btn-challenge-accept"
                              onClick={() => handleRespondChallenge(c._id, "Accepted")}
                            >
                              <CheckCircle2 size={15} />
                              <span>Accept Duel</span>
                            </button>
                            <button 
                              type="button" 
                              className="btn-challenge-decline"
                              onClick={() => handleRespondChallenge(c._id, "Declined")}
                            >
                              <X size={15} />
                              <span>Decline</span>
                            </button>
                          </div>
                        )}

                        {isAccepted && (
                          <div className="challenge-accepted-banner">
                            <CheckCircle2 size={16} />
                            <span>Duel accepted! Coordinate with {c.fromName} at {c.location}.</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            6. TAB CONTENT: ACCOUNT SETTINGS
           ========================================================================= */}
        {activeTab === 'settings' && (
          <div className="profile-tab-pane profile-fade-in">
            <div className="settings-container glass-panel">
              <div className="settings-header-strip">
                <div>
                  <h3 className="card-title">
                    <Settings size={20} /> Account & Profile Settings
                  </h3>
                  <p className="settings-subtitle">Manage your personal university details, official FIDE & online chess ratings, and credentials.</p>
                </div>
              </div>

              {saveSuccess && (
                <div className="alert-toast success" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <CheckCircle2 size={18} />
                    <span>{saveSuccess}</span>
                  </div>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button 
                      type="button" 
                      onClick={() => setActiveTab('overview')} 
                      style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", padding: "4px 10px", borderRadius: "6px", fontSize: "0.78rem", cursor: "pointer", fontWeight: "600" }}
                    >
                      View Badge in Overview ➔
                    </button>
                    <button 
                      type="button" 
                      onClick={() => setActiveTab('tournaments')} 
                      style={{ background: "#d97706", border: "none", color: "#fff", padding: "4px 10px", borderRadius: "6px", fontSize: "0.78rem", cursor: "pointer", fontWeight: "600" }}
                    >
                      View Tournaments 🏆
                    </button>
                  </div>
                </div>
              )}

              {saveError && (
                <div className="alert-toast error">
                  <Shield size={18} />
                  <span>{saveError}</span>
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="settings-form">
                
                {/* SECTION 1: PERSONAL & STUDENT INFO */}
                <div className="form-section-card">
                  <div className="form-section-head">
                    <User size={18} className="head-icon gold" />
                    <div>
                      <h4 className="form-section-heading">Student & Academic Identity</h4>
                      <p className="form-section-desc">Your basic details displayed on match scorecards and club rosters</p>
                    </div>
                  </div>

                  <div className="form-grid">
                    <div className="form-group">
                      <label><User size={13} /> Full Name</label>
                      <input 
                        type="text" 
                        name="name"
                        value={settingsForm.name} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. Bosy Ayman"
                        required
                      />
                    </div>

                    <div className="form-group">
                      <label><Phone size={13} /> Phone Number <span style={{ color: "#f59e0b", fontSize: "0.72rem", fontWeight: "600" }}>🔒 Private</span></label>
                      <input 
                        type="tel" 
                        name="phone"
                        value={settingsForm.phone} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. 01012345678"
                      />
                      <span className="form-hint" style={{ fontSize: "0.75rem", color: "#94a3b8", marginTop: "4px", display: "block" }}>
                        🔒 Kept strictly private. Only visible to you and verified Club Administrators.
                      </span>
                    </div>

                    <div className="form-group">
                      <label><Hash size={13} /> Student ID Number</label>
                      <input 
                        type="text" 
                        name="idNumber"
                        value={settingsForm.idNumber} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. 202100123"
                      />
                    </div>

                    <div className="form-group">
                      <label><BookOpen size={13} /> Major / Program</label>
                      <select 
                        name="major"
                        value={settingsForm.major || ""} 
                        onChange={handleSettingsChange}
                      >
                        <option value="">-- Select Your Major / Program --</option>
                        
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

                    <div className="form-group">
                      <label><Calendar size={13} /> Academic Batch / Year</label>
                      <input 
                        type="text" 
                        name="batch"
                        value={settingsForm.batch} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. 2026 or Year 3"
                      />
                    </div>

                    <div className="form-group">
                      <label><Crown size={13} /> Official FIDE Chess Title</label>
                      <select name="chessTitle" value={settingsForm.chessTitle} onChange={handleSettingsChange}>
                        <option value="">None / Un-titled Contender</option>
                        <option value="GM">Grandmaster (GM)</option>
                        <option value="IM">International Master (IM)</option>
                        <option value="FM">FIDE Master (FM)</option>
                        <option value="CM">Candidate Master (CM)</option>
                        <option value="WGM">Woman Grandmaster (WGM)</option>
                        <option value="WIM">Woman International Master (WIM)</option>
                        <option value="WFM">Woman FIDE Master (WFM)</option>
                        <option value="WCM">Woman Candidate Master (WCM)</option>
                        <option value="NM">National Master (NM)</option>
                      </select>
                    </div>

                    <div className="form-group">
                      <label><Flame size={13} /> Preferred Playing Style</label>
                      <select name="playstyle" value={settingsForm.playstyle || ""} onChange={handleSettingsChange}>
                        <option value="">-- Select Your Playing Style --</option>
                        <option value="Dynamic & Tactical">⚡ Dynamic & Tactical (Attacking & Combinations)</option>
                        <option value="Positional & Strategic">♟️ Positional & Strategic (Long-term squeeze)</option>
                        <option value="Universal & Balanced">✨ Universal & Balanced (Adaptable play)</option>
                        <option value="Solid & Defensive">🛡️ Solid & Defensive (Counter-attacking)</option>
                        <option value="Aggressive & Gambiteer">🔥 Aggressive & Gambiteer (High risk, initiative)</option>
                        <option value="Endgame Specialist">👑 Endgame Specialist (Technical precision)</option>
                      </select>
                    </div>

                    <div className="form-group full">
                      <label><Compass size={13} /> Favorite Chess Opening Repertoire</label>
                      <input 
                        type="text" 
                        name="favOpening"
                        value={settingsForm.favOpening} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. Sicilian Defense: Najdorf / King's Indian"
                      />
                    </div>

                    <div className="form-group full">
                      <label><Award size={13} /> 🔗 Link to Historical Club Record (Hall of Fame / Timeline)</label>
                      <select 
                        name="linkedHistoricalName" 
                        value={settingsForm.linkedHistoricalName || ""} 
                        onChange={handleSettingsChange}
                      >
                        <option value="">-- Auto-match based on Name & Email --</option>
                        {ALL_HISTORICAL_PLAYERS.map(p => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                      <small style={{ color: "#94a3b8", fontSize: "0.78rem", marginTop: "4px", display: "block" }}>
                        Connect your account to championships and tournament matches held via external applications (Challonge) prior to the website launch.
                      </small>

                      {/* Interactive Preview of Historical Tournaments & Honors */}
                      {(() => {
                        const targetPlayerName = settingsForm.linkedHistoricalName || profile?.name;
                        const previewTournaments = getHistoricalTournamentsForUser({
                          ...profile,
                          name: targetPlayerName,
                          linkedHistoricalName: settingsForm.linkedHistoricalName
                        });

                        if (previewTournaments && previewTournaments.length > 0) {
                          return (
                            <div style={{
                              marginTop: "12px",
                              padding: "14px 16px",
                              borderRadius: "10px",
                              background: "rgba(245, 158, 11, 0.08)",
                              border: "1px solid rgba(245, 158, 11, 0.25)",
                              display: "flex",
                              flexDirection: "column",
                              gap: "8px"
                            }}>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                                <span style={{ color: "#fbbf24", fontWeight: "700", fontSize: "0.85rem", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                                  <Trophy size={15} /> Verified Historical Record Found ({previewTournaments.length} Tournaments)
                                </span>
                                <span style={{ fontSize: "0.76rem", color: "#cbd5e1", background: "rgba(255,255,255,0.08)", padding: "3px 8px", borderRadius: "6px" }}>
                                  Will award: <strong>🏆 Tournament Champion</strong> badge
                                </span>
                              </div>
                              <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "4px" }}>
                                {previewTournaments.map((ht, idx) => (
                                  <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.82rem", color: "#e2e8f0", background: "rgba(0,0,0,0.2)", padding: "6px 10px", borderRadius: "6px" }}>
                                    <span>🏅 <strong>{ht.title}</strong></span>
                                    <span style={{ color: ht.isChampion ? "#f3c144" : "#94a3b8", fontWeight: "600", fontSize: "0.78rem" }}>
                                      {ht.award}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        } else if (settingsForm.linkedHistoricalName) {
                          return (
                            <div style={{ marginTop: "8px", fontSize: "0.8rem", color: "#94a3b8" }}>
                              No archived tournament wins found under this name.
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>


                    <div className="form-group full">
                      <label><Star size={13} /> Chess Motto & Personal Bio</label>
                      <textarea 
                        name="bio"
                        rows="3"
                        value={settingsForm.bio} 
                        onChange={handleSettingsChange}
                        placeholder="Tell fellow ZC chess players about your playing style, aspirations, or memorable games..."
                      />
                    </div>
                  </div>
                </div>

                {/* SECTION 2: CHESS RATINGS & PLATFORMS */}
                <div className="form-section-card" id="chesscom-account">
                  <div className="form-section-head">
                    <Trophy size={18} className="head-icon amber" />
                    <div>
                      <h4 className="form-section-heading">Chess Ratings & Online Accounts</h4>
                      <p className="form-section-desc">Connect your official FIDE Elo and online gaming profiles</p>
                    </div>
                  </div>

                  <div className="form-grid">
                    <div className="form-group">
                      <label htmlFor="profile-fide-rating"><Trophy size={13} /> FIDE Official Rating</label>
                      <input 
                        id="profile-fide-rating"
                        type="number" 
                        step="1"
                        name="fideRating"
                        value={settingsForm.fideRating} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. 1850 (0 if unrated)"
                      />
                    </div>

                    <div className="form-group">
                      <label><Hash size={13} /> FIDE ID</label>
                      <input 
                        type="text" 
                        name="fideId"
                        value={settingsForm.fideId} 
                        onChange={handleSettingsChange}
                        placeholder="e.g. 1250912"
                      />
                    </div>

                    <div className="form-group">
                      <label htmlFor="profile-chesscom-username"><Target size={13} /> Chess.com Username</label>
                      <input 
                        id="profile-chesscom-username"
                        type="text" 
                        name="chessComUsername"
                        value={settingsForm.chessComUsername} 
                        onChange={handleSettingsChange}
                        disabled={!!profile?.chessComProfileLinked}
                        placeholder="e.g. magnuscarlsen"
                      />
                      <div className="rating-provider-actions">
                        {profile?.chessComProfileLinked ? (
                          <>
                            <span className="rating-provider-status public-profile">
                              Public profile linked · Auto-syncs daily · Rapid {profile.chessComRapidRating || "—"} · Blitz {profile.chessComBlitzRating || "—"} · Bullet {profile.chessComBulletRating || "—"}
                            </span>
                            <div className="rating-provider-buttons">
                              <button type="button" className="rating-provider-button secondary" onClick={handleChessComDisconnect} disabled={isChessComLoading}>
                                Disconnect
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <button type="button" className="rating-provider-button rating-provider-brand chesscom-connect-button" onClick={() => handleChessComConnect()} disabled={isChessComLoading}>
                              <img loading="lazy" decoding="async" src="/Icons/chess_com.png" alt="" className="rating-provider-logo chesscom-logo" />
                              <span>{isChessComLoading ? "Connecting…" : "Connect Chess.com"}</span>
                            </button>
                            <span className="rating-provider-status">
                              Linking your Chess.com account is what puts your name and your tournament results on the club's Chess Nights.
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="form-group">
                      <label><Award size={13} /> Chess.com Rating</label>
                      <span className="rating-provider-status">{chessComLead ? chessComLead.value : "Connect a public profile to load ratings"}</span>
                    </div>

                    <div className="form-group">
                      <label><Flame size={13} /> Lichess Account</label>
                      <div className="rating-provider-actions">
                        {profile?.lichessProfileLinked ? (
                          <>
                            <span className="rating-provider-status">
                              <CheckCircle2 size={13} /> OAuth connected · Auto-syncs daily · Rapid {profile.lichessRapidRating || "—"} · Blitz {profile.lichessBlitzRating || "—"} · Bullet {profile.lichessBulletRating || "—"}
                            </span>
                            <div className="rating-provider-buttons">
                              <button type="button" className="rating-provider-button secondary" onClick={handleLichessDisconnect} disabled={isLichessLoading}>
                                Disconnect
                              </button>
                            </div>
                          </>
                        ) : (
                          <button type="button" className="rating-provider-button rating-provider-brand lichess-connect-button" onClick={() => handleLichessConnect()} disabled={isLichessLoading}>
                            <img loading="lazy" decoding="async" src="/Icons/Lichess.png" alt="" className="rating-provider-logo lichess-logo" />
                            <span>{isLichessLoading ? "Connecting…" : "Connect with Lichess"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* SECTION 3: SECURITY */}
                <div className="form-section-card">
                  <div className="form-section-head">
                    <Lock size={18} className="head-icon blue" />
                    <div>
                      <h4 className="form-section-heading">Account & Security</h4>
                      <p className="form-section-desc">Manage your sign-in email, connected Google account, and password</p>
                    </div>
                  </div>

                  <div className="account-security-panel">
                    <div className="account-security-heading">
                      <div>
                        <h5>Account email</h5>
                        <p>Current email: <strong>{profile?.email || loggedInEmail}</strong></p>
                      </div>
                    </div>
                    <div className="form-grid">
                      <div className="form-group">
                        <label htmlFor="profile-new-email">New email address</label>
                        <input
                          id="profile-new-email"
                          type="email"
                          autoComplete="email"
                          value={pendingEmail}
                          onChange={(e) => setPendingEmail(e.target.value)}
                          disabled={emailChangePending || isEmailChangeLoading}
                          placeholder="you@example.com"
                        />
                      </div>
                      <div className="account-security-action">
                        <button
                          type="button"
                          className="btn-save-settings-primary account-security-button"
                          onClick={handleRequestEmailChange}
                          disabled={isEmailChangeLoading || !pendingEmail.trim()}
                        >
                          {isEmailChangeLoading ? "Please wait…" : emailChangePending ? "Resend verification code" : "Verify new email"}
                        </button>
                      </div>
                      {emailChangePending && (
                        <div className="form-group">
                          <label htmlFor="profile-email-verification-code">Verification code</label>
                          <input
                            id="profile-email-verification-code"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={emailVerificationCode}
                            onChange={(e) => setEmailVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            placeholder="6-digit code"
                          />
                        </div>
                      )}
                      {emailChangePending && (
                        <div className="account-security-action">
                          <button
                            type="button"
                            className="btn-save-settings-primary account-security-button"
                            onClick={handleVerifyEmailChange}
                            disabled={isEmailChangeLoading || emailVerificationCode.length !== 6}
                          >
                            {isEmailChangeLoading ? "Please wait…" : "Confirm email change"}
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="account-security-hint">
                      {emailChangePending
                        ? `Enter the code sent to ${pendingEmail}.`
                        : "We’ll only update your account after you confirm the code sent to the new address."}
                    </p>
                  </div>

                  <div className="account-security-panel google-account-panel">
                    <div className="account-security-heading">
                      <div>
                        <h5>Google account</h5>
                        <p>Connect Google for faster sign-in to your club account.</p>
                      </div>
                    </div>
                    {profile?.googleConnected ? (
                      <button type="button" className="google-linked-status" disabled>
                        <CheckCircle2 size={17} /> Connected with Google
                      </button>
                    ) : (
                      <div id="profile-google-connect-btn" className="google-connect-button" />
                    )}
                  </div>

                  <div className="form-grid">
                    <div className="form-group">
                      <label><Lock size={13} /> New Password (leave blank to keep current)</label>
                      <input 
                        type="password" 
                        name="password"
                        value={settingsForm.password} 
                        onChange={handleSettingsChange}
                        placeholder="••••••••"
                      />
                    </div>

                    <div className="form-group">
                      <label><Lock size={13} /> Confirm New Password</label>
                      <input 
                        type="password" 
                        name="confirmPassword"
                        value={settingsForm.confirmPassword} 
                        onChange={handleSettingsChange}
                        placeholder="••••••••"
                      />
                    </div>
                  </div>
                </div>

                {/* Form Submit Button */}
                <div className="form-actions">
                  <button type="submit" className="btn-save-settings-primary" disabled={isSaving}>
                    <CheckCircle2 size={18} />
                    <span>{isSaving ? "Saving Updates…" : "Save Profile & Ratings"}</span>
                  </button>
                </div>

              </form>

              {/* ---- Account: what email you get, and the two ways out ---- */}
              <div className="settings-section" id="account" style={{ marginTop: '28px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '22px' }}>
                <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Settings size={18} /> Account
                </h3>
                <p className="settings-subtitle">Email settings, and how to close your account if you want to.</p>

                {accountMessage && <p className="settings-success-text" role="status" style={{ color: '#6ee7b7', margin: '10px 0' }}>{accountMessage}</p>}
                {accountError && <p className="settings-error-text" role="alert" style={{ color: '#fca5a5', margin: '10px 0' }}>{accountError}</p>}

                <div style={{ marginTop: '16px' }}>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Club emails</strong>
                  <p className="settings-subtitle" style={{ marginTop: 0 }}>What the club sends to your inbox.</p>
                  {[
                    ['all', 'All emails', 'Match results, reminders, and club announcements.'],
                    ['matches', 'Match results and reminders only', 'No announcements or news.'],
                    ['none', 'No emails at all', 'The same as clicking unsubscribe in any email we send.']
                  ].map(([value, label, hint]) => (
                    <label key={value} style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '10px 0', cursor: accountBusy === 'scope' ? 'wait' : 'pointer' }}>
                      <input
                        type="radio"
                        name="emailScope"
                        value={value}
                        checked={accountSettings.emailScope === value}
                        disabled={accountBusy === 'scope'}
                        onChange={() => saveEmailScope(value)}
                        style={{ marginTop: '3px' }}
                      />
                      <span>
                        <span style={{ display: 'block' }}>{label}</span>
                        <span className="settings-subtitle" style={{ display: 'block', marginTop: '2px' }}>{hint}</span>
                      </span>
                    </label>
                  ))}
                </div>

                <div style={{ marginTop: '26px' }}>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Deactivate account</strong>
                  <p className="settings-subtitle" style={{ marginTop: 0 }}>
                    It closes sign-in, and hides your name and photo from member lists and leaderboards. Your old results and tournaments stay exactly as they are, and an admin can restore the account.
                  </p>
                  {!confirmDeactivate ? (
                    <button type="button" className="btn-save-settings-primary" style={{ background: 'transparent', border: '1px solid rgba(243,193,68,0.45)', color: '#f3c144' }} onClick={() => setConfirmDeactivate(true)}>
                      Deactivate account
                    </button>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '440px' }}>
                      <div className="form-group">
                        <label><Lock size={13} /> Password to confirm</label>
                        <input
                          type="password"
                          placeholder="Your current password"
                          value={accountPassword}
                          onChange={(event) => setAccountPassword(event.target.value)}
                          autoComplete="current-password"
                        />
                      </div>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button type="button" className="btn-save-settings-primary" disabled={accountBusy === 'deactivate' || !accountPassword} onClick={deactivateAccount}>
                          {accountBusy === 'deactivate' ? '…' : 'Confirm deactivation'}
                        </button>
                        <button type="button" className="btn-save-settings-primary" style={{ background: 'transparent', border: '1px solid rgba(243,193,68,0.45)', color: '#f3c144' }} onClick={() => { setConfirmDeactivate(false); setAccountPassword(''); }}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: '26px' }}>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Request account deletion</strong>
                  <p className="settings-subtitle" style={{ marginTop: 0 }}>
                    It records your request and notifies the committee. Nothing is deleted from here.
                  </p>
                  {accountSettings.deletionRequestedAt ? (
                    <p className="settings-subtitle" role="status">Request recorded. The committee will be in touch.</p>
                  ) : !confirmDeletion ? (
                    <button type="button" className="btn-save-settings-primary" style={{ background: 'transparent', border: '1px solid rgba(243,193,68,0.45)', color: '#f3c144' }} onClick={() => setConfirmDeletion(true)}>
                      Request account deletion
                    </button>
                  ) : (
                    <div style={{ display: 'flex', gap: '10px' }}>
                      <button type="button" className="btn-save-settings-primary" disabled={accountBusy === 'deletion'} onClick={requestDeletion}>
                        {accountBusy === 'deletion' ? '…' : 'Yes, record the request'}
                      </button>
                      <button type="button" className="btn-save-settings-primary" style={{ background: 'transparent', border: '1px solid rgba(243,193,68,0.45)', color: '#f3c144' }} onClick={() => setConfirmDeletion(false)}>
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            7. TAB CONTENT: 🕒 WEEKLY FREE HOURS & MATCH AVAILABILITY
           ========================================================================= */}
        {activeTab === 'availability' && (() => {
          const DAYS_LIST = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
          const mutualSlots = (!isOwnProfile && viewerAvailability.length > 0 && availability.length > 0)
            ? findCommonFreeSlots(viewerAvailability, availability)
            : [];

          return (
            <div className="profile-tab-pane profile-fade-in">
              {/* Header Hero */}
              <div className="tab-pane-header-row" style={{ marginBottom: "20px" }}>
                <div>
                  <h3 id="availability-tour-heading" className="section-title" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <Clock size={22} className="gold" />
                    <span>Campus Free Time &amp; Match Schedule (Sun – Thu)</span>
                  </h3>
                  <p className="section-subtitle">
                    {isOwnProfile
                      ? "Set your weekly open hours on campus (Sunday through Thursday). The tournament pairing engine automatically cross-references your availability with opponents to effortlessly schedule knockout rounds!"
                      : `View ${profile.name}'s weekly campus availability (Sunday–Thursday) and check common free hours for scheduling casual duels or tournament matches.`}
                  </p>
                </div>
              </div>

              {/* Success Notification Alert */}
              {availSuccessMsg && (
                <div style={{ background: "rgba(46, 204, 113, 0.15)", border: "1px solid #2ecc71", color: "#2ecc71", padding: "12px 18px", borderRadius: "10px", marginBottom: "20px", display: "flex", alignItems: "center", gap: "10px", fontWeight: "700", fontSize: "0.9rem" }}>
                  <CheckCircle2 size={18} />
                  <span>{availSuccessMsg}</span>
                </div>
              )}

              {/* MUTUAL FREE TIME OVERLAP BANNER (when viewing another profile) */}
              {!isOwnProfile && loggedInEmail && (
                <div style={{ background: mutualSlots.length > 0 ? "linear-gradient(135deg, rgba(243, 193, 68, 0.15), rgba(46, 204, 113, 0.15))" : "rgba(255, 255, 255, 0.04)", border: `1px solid ${mutualSlots.length > 0 ? "rgba(243, 193, 68, 0.4)" : "rgba(255, 255, 255, 0.1)"}`, borderRadius: "14px", padding: "20px", marginBottom: "24px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
                    <h4 style={{ margin: 0, color: "#f3c144", fontSize: "1.1rem", display: "flex", alignItems: "center", gap: "8px" }}>
                      🤝 Mutual Free Windows with You
                    </h4>
                    <span style={{ fontSize: "0.8rem", color: "#bab19c", background: "rgba(0,0,0,0.3)", padding: "4px 10px", borderRadius: "20px", border: "1px solid rgba(255,255,255,0.08)" }}>
                      {mutualSlots.length} overlapping window{mutualSlots.length === 1 ? "" : "s"} found
                    </span>
                  </div>

                  {mutualSlots.length > 0 ? (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "10px" }}>
                      {mutualSlots.map((ms, idx) => (
                        <div key={idx} style={{ background: "rgba(0, 0, 0, 0.4)", border: "1px solid rgba(243, 193, 68, 0.3)", borderRadius: "10px", padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <div>
                            <div style={{ fontWeight: "800", color: "#fff", fontSize: "0.95rem" }}>
                              📅 {ms.day}
                            </div>
                            <div style={{ color: "#f3c144", fontSize: "0.85rem", fontWeight: "700", marginTop: "2px" }}>
                              🕒 {ms.from} – {ms.to}
                            </div>
                          </div>
                          <span style={{ background: "rgba(46, 204, 113, 0.15)", color: "#2ecc71", border: "1px solid rgba(46, 204, 113, 0.3)", padding: "3px 8px", borderRadius: "6px", fontSize: "0.75rem", fontWeight: "700" }}>
                            {ms.durationLabel} window
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, color: "#9c9484", fontSize: "0.88rem" }}>
                      {viewerAvailability.length === 0
                        ? "You haven't set your own weekly availability yet. Add your free hours in your profile to auto-detect matching match times!"
                        : `No direct overlapping hours detected between your schedule and ${profile.name}'s current open slots.`}
                    </p>
                  )}
                </div>
              )}

              {/* QUICK ADD PRESETS & SLOT CREATION (For Profile Owner) */}
              {isOwnProfile && (
                <div id="availability-tour-add-form" className="glass-panel" style={{ padding: "20px", borderRadius: "14px", marginBottom: "24px", border: "1px solid rgba(243, 193, 68, 0.25)" }}>
                  <h4 style={{ margin: "0 0 8px", color: "#f3c144", fontSize: "1.05rem", display: "flex", alignItems: "center", gap: "8px" }}>
                    <Plus size={18} /> Add New Free Time Window
                  </h4>
                  <p style={{ margin: "0 0 16px", color: "#9c9484", fontSize: "0.84rem" }}>
                    Enter the hours you are typically available on campus for chess matches and tournament rounds.
                  </p>

                  {/* 1-Click Quick Presets */}
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
                    <span style={{ fontSize: "0.76rem", color: "#bab19c", fontWeight: "700" }}>⚡ Quick Presets:</span>
                    {[
                      { day: "Tuesday", from: "08:00", to: "09:00" },
                      { day: "Tuesday", from: "12:00", to: "14:00" },
                      { day: "Sunday", from: "10:00", to: "12:00" },
                      { day: "Thursday", from: "16:00", to: "18:00" },
                      { day: "Monday", from: "13:00", to: "15:00" }
                    ].map((preset, pIdx) => (
                      <button
                        key={pIdx}
                        type="button"
                        onClick={() => handleQuickPreset(preset.day, preset.from, preset.to)}
                        disabled={isSavingAvailability}
                        style={{
                          background: "rgba(243, 193, 68, 0.1)",
                          color: "#f3c144",
                          border: "1px solid rgba(243, 193, 68, 0.25)",
                          padding: "4px 10px",
                          borderRadius: "12px",
                          fontSize: "0.75rem",
                          fontWeight: "700",
                          cursor: "pointer",
                          transition: "all 0.2s ease"
                        }}
                      >
                        + {preset.day} {minutesToTimeString(timeStringToMinutes(preset.from))}–{minutesToTimeString(timeStringToMinutes(preset.to))}
                      </button>
                    ))}
                  </div>

                  {/* Form Inputs Grid */}
                  <form onSubmit={handleAddSlot} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr)) auto", gap: "10px", alignItems: "flex-end" }}>
                    <div>
                      <label style={{ display: "block", fontSize: "0.75rem", color: "#bab19c", fontWeight: "700", marginBottom: "4px" }}>
                        Day of Week
                      </label>
                      <select
                        value={newSlotDay}
                        onChange={(e) => setNewSlotDay(e.target.value)}
                        style={{ width: "100%", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px 10px", borderRadius: "8px", fontSize: "0.85rem", outline: "none" }}
                      >
                        {DAYS_LIST.map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label style={{ display: "block", fontSize: "0.75rem", color: "#bab19c", fontWeight: "700", marginBottom: "4px" }}>
                        From Time
                      </label>
                      <input
                        type="time"
                        value={newSlotFrom}
                        onChange={(e) => setNewSlotFrom(e.target.value)}
                        style={{ width: "100%", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px 10px", borderRadius: "8px", fontSize: "0.85rem", outline: "none", boxSizing: "border-box" }}
                      />
                    </div>

                    <div>
                      <label style={{ display: "block", fontSize: "0.75rem", color: "#bab19c", fontWeight: "700", marginBottom: "4px" }}>
                        To Time
                      </label>
                      <input
                        type="time"
                        value={newSlotTo}
                        onChange={(e) => setNewSlotTo(e.target.value)}
                        style={{ width: "100%", background: "#15120c", color: "#fff", border: "1px solid #36332b", padding: "8px 10px", borderRadius: "8px", fontSize: "0.85rem", outline: "none", boxSizing: "border-box" }}
                      />
                    </div>

                    <div>
                      <button
                        type="submit"
                        disabled={isSavingAvailability}
                        style={{
                          background: "linear-gradient(135deg, #f7ce68 0%, #f3c144 100%)",
                          color: "#15120c",
                          border: "none",
                          padding: "9px 18px",
                          borderRadius: "8px",
                          fontWeight: "800",
                          fontSize: "0.88rem",
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                          height: "38px"
                        }}
                      >
                        {isSavingAvailability ? "Saving…" : "+ Add Slot"}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {isOwnProfile && isKnockoutAvailabilityWalkthrough && (
                <section id="availability-tour-chess-identity" className="glass-panel knockout-chess-identity" aria-labelledby="knockout-chess-identity-heading">
                  <h3 id="knockout-chess-identity-heading">One chess account is required</h3>
                  {savedChessIdentity ? (
                    <p role="status">Connected: <strong>{savedChessIdentity}</strong>. You can return to the tournament.</p>
                  ) : (
                    <>
                      <form onSubmit={(event) => { event.preventDefault(); handleChessComConnect(walkthroughChessUsername); }}>
                        <label htmlFor="knockout-chess-username">Chess.com username</label>
                        <div className="knockout-chess-input-row">
                          <input id="knockout-chess-username" autoComplete="off" maxLength={30} required value={walkthroughChessUsername} onChange={(event) => setWalkthroughChessUsername(event.target.value)} />
                          <button type="submit" disabled={isChessComLoading || isLichessLoading || !walkthroughChessUsername.trim()}>{isChessComLoading ? "Saving…" : "Save username"}</button>
                        </div>
                      </form>
                      <p>Or <button type="button" disabled={isLichessLoading || isChessComLoading} onClick={() => handleLichessConnect({ knockoutReturnTo: walkthroughReturnTo })}>{isLichessLoading ? "Connecting…" : "Connect your Lichess account"}</button></p>
                      <p>No account yet? Create a <a href="https://www.chess.com/register" target="_blank" rel="noreferrer">Chess.com account</a> or a <a href="https://lichess.org/signup" target="_blank" rel="noreferrer">Lichess account</a>, then come back to connect it.</p>
                    </>
                  )}
                  {saveError && <p role="alert" className="knockout-chess-error">{saveError}</p>}
                </section>
              )}

              {/* CURRENT WEEKLY SCHEDULE BY DAY */}
              <div id="availability-tour-schedule" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "16px" }}>
                {DAYS_LIST.map((day) => {
                  const daySlots = availability.filter(s => s && s.day === day);
                  return (
                    <div
                      key={day}
                      className="glass-panel"
                      style={{
                        padding: "16px",
                        borderRadius: "12px",
                        border: daySlots.length > 0 ? "1px solid rgba(243, 193, 68, 0.3)" : "1px solid rgba(255, 255, 255, 0.06)",
                        background: daySlots.length > 0 ? "rgba(243, 193, 68, 0.03)" : "rgba(0, 0, 0, 0.2)"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px", borderBottom: "1px solid rgba(255, 255, 255, 0.06)", paddingBottom: "6px" }}>
                        <h5 style={{ margin: 0, color: daySlots.length > 0 ? "#f3c144" : "#888", fontSize: "0.95rem", fontWeight: "800" }}>
                          📅 {day}
                        </h5>
                        <span style={{ fontSize: "0.72rem", color: daySlots.length > 0 ? "#2ecc71" : "#666", fontWeight: "700" }}>
                          {daySlots.length > 0 ? `${daySlots.length} slot${daySlots.length === 1 ? "" : "s"}` : "Free hours not set"}
                        </span>
                      </div>

                      {daySlots.length === 0 ? (
                        <p style={{ margin: 0, color: "#666", fontSize: "0.8rem", fontStyle: "italic" }}>
                          No availability listed
                        </p>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          {daySlots.map((slot, slotIdx) => {
                            const globalIdx = availability.findIndex(s => s === slot);
                            const fromFormatted = minutesToTimeString(timeStringToMinutes(slot.from));
                            const toFormatted = minutesToTimeString(timeStringToMinutes(slot.to));
                            const durMinutes = timeStringToMinutes(slot.to) - timeStringToMinutes(slot.from);
                            const durLabel = durMinutes > 0 ? (durMinutes >= 60 ? `${Math.floor(durMinutes / 60)}h${durMinutes % 60 > 0 ? ` ${durMinutes % 60}m` : ""}` : `${durMinutes}m`) : "";

                            return (
                              <div
                                key={slotIdx}
                                style={{
                                  background: "rgba(0, 0, 0, 0.4)",
                                  border: "1px solid rgba(243, 193, 68, 0.18)",
                                  borderRadius: "8px",
                                  padding: "8px 12px",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: "8px"
                                }}
                              >
                                <div>
                                  <div style={{ color: "#fff", fontWeight: "800", fontSize: "0.88rem" }}>
                                    🕒 {fromFormatted} – {toFormatted}
                                  </div>
                                  <div style={{ color: "#bab19c", fontSize: "0.74rem", marginTop: "2px" }}>
                                    {durLabel && <span style={{ color: "#f3c144", fontWeight: "700" }}>{durLabel} window</span>}
                                  </div>
                                </div>

                                {isOwnProfile && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSlot(globalIdx)}
                                    title="Delete this time slot"
                                    style={{
                                      background: "rgba(231, 76, 60, 0.15)",
                                      color: "#e74c3c",
                                      border: "1px solid rgba(231, 76, 60, 0.3)",
                                      padding: "4px 8px",
                                      borderRadius: "6px",
                                      cursor: "pointer",
                                      fontSize: "0.75rem",
                                      fontWeight: "700"
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* =========================================================================
            8. TAB CONTENT: 👑 ADMINISTRATOR COMMAND & REGISTRY
           ========================================================================= */}
        {isAdmin && activeTab === 'admin' && (
          <div className="profile-tab-pane profile-fade-in">
            <div className="admin-panel-card glass-panel">
              <div className="admin-panel-header">
                <div className="admin-header-icon">
                  <Crown size={24} />
                </div>
                <div>
                  <h3 className="admin-title">👑 Administrator Dossier & Privileges</h3>
                  <p className="admin-subtitle">
                    Authorized executive controls for <strong>{profile.name}</strong> ({profile.email})
                  </p>
                </div>
              </div>

              {adminSaveSuccess && (
                <div className="admin-alert success">
                  <CheckCircle2 size={16} />
                  <span>{adminSaveSuccess}</span>
                </div>
              )}

              {adminSaveError && (
                <div className="admin-alert error">
                  <X size={16} />
                  <span>{adminSaveError}</span>
                </div>
              )}

              {/* Dossier Quick Specs */}
              <div className="admin-dossier-specs">
                <div className="dossier-spec-item">
                  <span className="label">Registered Email</span>
                  <span className="value">{profile.email}</span>
                </div>
                <div className="dossier-spec-item">
                  <span className="label">Current Role</span>
                  <span className={`value role-pill ${profile.role}`}>{profile.role?.toUpperCase()}</span>
                </div>
                <div className="dossier-spec-item">
                  <span className="label">Followers Count</span>
                  <span className="value">{followersCount} Tacticians</span>
                </div>
              </div>

              {/* Privilege & Dossier Editor Form */}
              <form onSubmit={handleAdminSaveUser} className="admin-control-form">
                {/* Section 0: Member Profile Picture */}
                <div className="admin-section-header">
                  <Camera size={18} className="section-icon gold" />
                  <h4>Member Profile Picture & Avatar</h4>
                </div>

                <div className="admin-photo-mgmt-card" style={{ display: 'flex', alignItems: 'center', gap: '20px', padding: '16px', background: 'rgba(243, 193, 68, 0.05)', border: '1px solid rgba(243, 193, 68, 0.2)', borderRadius: '12px', marginBottom: '20px' }}>
                  <div 
                    style={{ 
                      width: '72px', 
                      height: '72px', 
                      borderRadius: '50%', 
                      backgroundImage: `url("${resolveMemberAvatar({ profileImage: adminRoleForm.profileImage || profile.profileImage })}")`, // raw-photo: the admin form's own preview of the field being edited 
                      backgroundSize: 'cover', 
                      backgroundPosition: 'center', 
                      border: '2px solid #f3c144',
                      flexShrink: 0
                    }} 
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: '700', color: '#f8fafc', marginBottom: '4px' }}>
                      {profile.profileImage ? "Custom Profile Photo Active" : "Default Avatar (No Custom Image)"}
                    </div>
                    <div style={{ fontSize: '0.85rem', color: '#94a3b8', marginBottom: '10px' }}>
                      Admins have executive authority to upload, replace, or reset this player's profile image.
                    </div>
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                      <label 
                        className="btn-modal-action primary" 
                        style={{ padding: '6px 14px', fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <Camera size={15} />
                        <span>Upload / Replace Photo</span>
                        <input 
                          type="file" 
                          accept="image/*" 
                          style={{ display: 'none' }} 
                          onChange={handleImageUpload} 
                        />
                      </label>
                      {profile.profileImage && (
                        <button
                          type="button"
                          className="btn-modal-action secondary"
                          style={{ padding: '6px 14px', fontSize: '0.85rem', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                          onClick={async () => {
                            if (window.confirm("Remove this player's custom profile picture?")) {
                              try {
                                setProfile(prev => ({ ...prev, profileImage: "" }));
                                setAdminRoleForm(prev => ({ ...prev, profileImage: "" }));
                                await safeFetchJson(`${API_BASE}/api/profile/image`, {
                                  method: 'PUT',
                                  headers: withAuthHeader({ 'Content-Type': 'application/json' }),
                                  body: JSON.stringify({ email: profile.email, profileImage: "" })
                                });
                              } catch (e) {
                                alert("Failed to remove photo: " + e.message);
                              }
                            }
                          }}
                        >
                          Remove Photo
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Section 1: Academic & Personal Dossier */}
                <div className="admin-section-header">
                  <User size={18} className="section-icon gold" />
                  <h4>Academic & Student Dossier</h4>
                </div>

                <div className="admin-form-grid">
                  <div className="form-group">
                    <label>Full Name</label>
                    <input 
                      type="text" 
                      value={adminRoleForm.name}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, name: e.target.value }))}
                      placeholder="Student Full Name"
                      className="admin-input"
                    />
                  </div>

                  <div className="form-group">
                    <label>Student ID Number</label>
                    <input 
                      type="text" 
                      value={adminRoleForm.idNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoBatch = val.trim().length >= 4 && /^\d{4}/.test(val.trim()) ? val.trim().slice(0, 4) : "";
                        setAdminRoleForm(prev => ({ 
                          ...prev, 
                          idNumber: val,
                          batch: autoBatch || prev.batch
                        }));
                      }}
                      placeholder="e.g. 202100123"
                      className="admin-input"
                    />
                  </div>

                  <div className="form-group">
                    <label>Contact Phone</label>
                    <input 
                      type="text" 
                      value={adminRoleForm.phone}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, phone: e.target.value }))}
                      placeholder="Phone number"
                      className="admin-input"
                    />
                  </div>

                  <div className="form-group">
                    <label>Academic Major</label>
                    <select 
                      value={adminRoleForm.major || ""}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, major: e.target.value }))}
                      className="admin-input"
                    >
                      <option value="">-- Select ZC Major / Program --</option>
                      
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

                  <div className="form-group">
                    <label>Batch / Year</label>
                    <input 
                      type="text" 
                      value={adminRoleForm.batch}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, batch: e.target.value }))}
                      placeholder="e.g. 2026 or Year 3"
                      className="admin-input"
                    />
                  </div>
                </div>

                {/* Section 2: Ratings & Online Accounts */}
                <div className="admin-section-header" style={{ marginTop: '24px' }}>
                  <Trophy size={18} className="section-icon amber" />
                  <h4>Chess Ratings & Platform Handles</h4>
                </div>

                <div className="admin-form-grid">
                  <div className="form-group">
                    <label>FIDE Elo Rating</label>
                    <input 
                      type="number" 
                      value={adminRoleForm.fideRating}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, fideRating: e.target.value }))}
                      placeholder="0 if unrated"
                      className="admin-input"
                    />
                  </div>

                  <div className="form-group">
                    <label>FIDE ID</label>
                    <input 
                      type="text" 
                      value={adminRoleForm.fideId}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, fideId: e.target.value }))}
                      placeholder="Official FIDE ID"
                      className="admin-input"
                    />
                  </div>

                </div>

                {/* Section 3: Chess Identity & Philosophy */}
                <div className="admin-section-header" style={{ marginTop: '24px' }}>
                  <Crown size={18} className="section-icon gold" />
                  <h4>Chess Identity & Bio</h4>
                </div>

                <div className="admin-form-grid">
                  <div className="form-group">
                    <label>Official Chess Title</label>
                    <select
                      value={adminRoleForm.chessTitle || ""}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, chessTitle: e.target.value }))}
                      className="admin-select"
                    >
                      <option value="">None / Un-titled Contender</option>
                      <option value="GM">Grandmaster (GM)</option>
                      <option value="IM">International Master (IM)</option>
                      <option value="FM">FIDE Master (FM)</option>
                      <option value="CM">Candidate Master (CM)</option>
                      <option value="WGM">Woman Grandmaster (WGM)</option>
                      <option value="WIM">Woman International Master (WIM)</option>
                      <option value="WFM">Woman FIDE Master (WFM)</option>
                      <option value="WCM">Woman Candidate Master (WCM)</option>
                      <option value="NM">National Master (NM)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Favorite Opening Repertoire</label>
                    <input 
                      type="text" 
                      value={adminRoleForm.favOpening}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, favOpening: e.target.value }))}
                      placeholder="e.g. Sicilian Defense, King's Indian"
                      className="admin-input"
                    />
                  </div>

                  <div className="form-group">
                    <label>🔗 Link Historical Player Archive</label>
                    <select
                      value={adminRoleForm.linkedHistoricalName || ""}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, linkedHistoricalName: e.target.value }))}
                      className="admin-select"
                    >
                      <option value="">-- None / Auto-match --</option>
                      {ALL_HISTORICAL_PLAYERS.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </div>


                  <div className="form-group full-width">
                    <label>Player Bio / Official Notes</label>
                    <textarea 
                      rows={3}
                      value={adminRoleForm.bio}
                      onChange={(e) => setAdminRoleForm(prev => ({ ...prev, bio: e.target.value }))}
                      placeholder="Official notes or custom player biography..."
                      className="admin-textarea"
                    />
                  </div>
                </div>

                {/* Section 4: Unified Club Leadership & Department Roles */}
                <div className="admin-section-header" style={{ marginTop: '24px' }}>
                  <Shield size={18} className="section-icon red" />
                  <h4>Club Leadership & Department Roles</h4>
                </div>

                <div className="admin-form-grid">
                  <div className="form-group full-width admin-club-roles-section">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                      <label style={{ margin: 0, fontWeight: 700, color: "#fff" }}>Official Assigned Positions</label>
                      <span className={`hero-role-badge ${adminRoleForm.role || 'member'}`} style={{ fontSize: "0.74rem", padding: "3px 12px" }}>
                        {adminRoleForm.role === 'president' ? '👑 President Level' :
                         adminRoleForm.role === 'vice_president' ? '⭐ Vice President Level' :
                         adminRoleForm.role === 'oc' ? '⚡ Head of OC / OC Level' :
                         adminRoleForm.role === 'vice_head_oc' ? '⚡ Vice Head of OC' :
                         adminRoleForm.role === 'member_oc' ? '✨ OC Member' :
                         adminRoleForm.role === 'hr' ? '👥 Head of HR / HR Level' :
                         adminRoleForm.role === 'vice_head_hr' ? '👥 Vice Head of HR' :
                         adminRoleForm.role === 'member_hr' ? '👥 HR Member' :
                         adminRoleForm.role === 'pr' ? '📢 Head of PR / PR Level' :
                         adminRoleForm.role === 'vice_head_pr' ? '📢 Vice Head of PR' :
                         adminRoleForm.role === 'member_pr' ? '📢 PR Member' :
                         adminRoleForm.role === 'media' ? '🎨 Head of Multimedia Level' :
                         adminRoleForm.role === 'vice_head_media' ? '🎨 Vice Head of Multimedia' :
                         adminRoleForm.role === 'member_media' ? '🎨 Multimedia Member' :
                         adminRoleForm.role === 'trainer' ? '🎓 Head of Training Level' :
                         adminRoleForm.role === 'vice_head_trainer' ? '🎓 Vice Head of Training' :
                         adminRoleForm.role === 'member_trainer' ? '🎓 Trainer Member' :
                         adminRoleForm.role === 'trainee' ? '♟️ Dedicated Trainee Level' :
                         adminRoleForm.role === 'admin' ? '👑 High Board Executive Level' :
                         '♟️ Standard Member Level'}
                      </span>
                    </div>
                    <span className="form-hint">Assign specific leadership or committee positions. System authority & administrative privileges automatically synchronize with the assigned positions.</span>
                    
                    {/* Active Club Roles List */}
                    <div className="admin-roles-list">
                      {(adminRoleForm.clubRoles || []).length === 0 ? (
                        <div className="admin-no-roles">No department positions assigned (Standard Member).</div>
                      ) : (
                        (adminRoleForm.clubRoles || []).map((r, idx) => (
                          <div key={idx} className="admin-role-tag">
                            <span className="role-tag-text">{r.position === 'President' || r.position === 'Head' ? '👑' : r.position === 'Vice President' || r.position === 'Vice Head' ? '⭐' : '✨'} <strong>{r.position}</strong> of {r.department}</span>
                            <button 
                              type="button" 
                              className="btn-remove-role" 
                              onClick={() => handleRemoveClubRole(idx)}
                              title="Remove Position"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Add New Role Row */}
                    <div className="admin-add-role-row">
                      <select 
                        value={newRoleDept} 
                        onChange={(e) => handleDeptChange(e.target.value)}
                        className="admin-select role-dept-select"
                      >
                        <option value="Executive High Board">Executive High Board (President / Vice President)</option>
                        <option value="Human Resources">Human Resources (HR)</option>
                        <option value="Public Relations">Public Relations (PR)</option>
                        <option value="Tournament Organizing Committee">Tournament Organizing Committee (OC)</option>
                        <option value="Multimedia & Design">Multimedia & Design (Media)</option>
                        <option value="Training & Masterclasses">Training & Masterclasses (Trainer)</option>
                        <option value="Trainee Development Pathway">Trainee Development Pathway (Trainee)</option>
                      </select>

                      <select 
                        value={newRolePos} 
                        onChange={(e) => setNewRolePos(e.target.value)}
                        className="admin-select role-pos-select"
                      >
                        {(DEPARTMENT_POSITIONS[newRoleDept] || []).map((pos) => (
                          <option key={pos.value} value={pos.value}>
                            {pos.label}
                          </option>
                        ))}
                      </select>

                      <button 
                        type="button" 
                        className="btn-add-role" 
                        onClick={handleAddClubRole}
                      >
                        <Plus size={16} />
                        <span>Add Position</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="admin-form-actions">
                  <button type="submit" className="btn-admin-save">
                    <CheckCircle2 size={18} />
                    <span>Save Privileges & Dossier to Database</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* =========================================================================
            9. DIRECT CHALLENGE MODAL POPUP
           ========================================================================= */}
        {challengeModalOpen && (
          <div className="modal-overlay-backdrop" onClick={() => setChallengeModalOpen(false)}>
            <div className="challenge-modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
              <button 
                className="modal-close-btn" 
                onClick={() => setChallengeModalOpen(false)}
                title="Close"
              >
                <X size={20} />
              </button>

              <div className="modal-header-area">
                <div className="modal-icon-glow">
                  <Swords size={28} />
                </div>
                <h3>Challenge {profile.name}</h3>
                <p>Send an official 1-on-1 chess challenge across Zewail City campus</p>
              </div>

              {challengeSuccess ? (
                <div className="modal-success-state">
                  <CheckCircle2 size={40} className="success-icon" />
                  <h4>Challenge Dispatched!</h4>
                  <p>{challengeSuccess}</p>
                </div>
              ) : (
                <form onSubmit={handleSendDirectChallenge} className="challenge-modal-form">
                  <div className="form-group">
                    <label>⚡ Time Control</label>
                    <select 
                      value={challengeTimeControl}
                      onChange={(e) => setChallengeTimeControl(e.target.value)}
                      className="modal-select"
                    >
                      <option value="1+0 Bullet">1+0 Bullet (Lightning Reflexes)</option>
                      <option value="3+2 Blitz">3+2 Blitz (Campus Standard Favorite)</option>
                      <option value="5+3 Blitz">5+3 Blitz (Tactical Precision)</option>
                      <option value="10+0 Rapid">10+0 Rapid (Strategic Combat)</option>
                      <option value="30+0 Classical">30+0 Classical (Deep Calculation)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>📍 Campus Location</label>
                    <select 
                      value={challengeLocation}
                      onChange={(e) => setChallengeLocation(e.target.value)}
                      className="modal-select"
                    >
                      <option value="Academic Building Lounge">Academic Building Lounge</option>
                      <option value="Student Union Hall">Student Union Hall</option>
                      <option value="ZC Dorms Recreation Room">ZC Dorms Recreation Room</option>
                      <option value="Library Study Area (Silent Chess)">Library Study Area (Silent Chess)</option>
                      <option value="Lichess / Chess.com Online">Lichess / Chess.com Online</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>💬 Note / Custom Message (Optional)</label>
                    <input 
                      type="text" 
                      value={challengeMessage}
                      onChange={(e) => setChallengeMessage(e.target.value)}
                      placeholder="e.g. Ready for blitz after physics lecture? White or Black?"
                      className="modal-input"
                    />
                  </div>

                  <div className="modal-actions-row">
                    <button type="button" className="btn-modal-cancel" onClick={() => setChallengeModalOpen(false)}>
                      Cancel
                    </button>
                    <button type="submit" className="btn-modal-submit">
                      <Send size={16} />
                      <span>Dispatch Challenge ⚔️</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            10. EXPLORE TOURNAMENTS BANNER (BOTTOM CTA)
           ========================================================================= */}
        <section className="dashboard-section" style={{ marginBottom: "50px" }}>
          <div className="explore-tournaments-banner glass-panel">
            <div className="banner-text-content">
              <div className="banner-chip">
                <Sparkles size={14} /> Official Championships Hub
              </div>
              <h3>Explore & Join Active Championships</h3>
              <p>
                Browse our active schedule of Swiss & Knockout tournaments, view match pairings, check standings, and register directly from the official Tournaments Hub!
              </p>
            </div>
            <a 
              href="/tournaments" 
              className="btn-banner-action"
            >
              <span>Go to Tournaments Page</span>
              <ChevronRight size={16} />
            </a>
          </div>
        </section>

        {/* =========================================================================
            11. FOLLOWERS & FOLLOWING NETWORK MODAL
           ========================================================================= */}
        {networkModalOpen && (
          <div className="modal-overlay-backdrop" onClick={() => setNetworkModalOpen(false)}>
            <div className="network-modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
              <button 
                className="modal-close-btn" 
                onClick={() => setNetworkModalOpen(false)}
                title="Close"
              >
                <X size={20} />
              </button>

              <div className="network-modal-header">
                <div className="modal-icon-glow">
                  <Users size={26} />
                </div>
                <h3>{isOwnProfile ? "My Chess Network" : `${profile.name}'s Network`}</h3>
                <p>
                  {networkModalTab === 'followers' 
                    ? `Tacticians who followed ${isOwnProfile ? 'you' : profile.name}` 
                    : `Tacticians ${isOwnProfile ? 'you follow' : profile.name + ' is following'}`}
                </p>
              </div>

              {/* Tabs */}
              <div className="network-modal-tabs">
                <button 
                  className={`network-tab-btn ${networkModalTab === 'followers' ? 'active' : ''}`}
                  onClick={() => { setNetworkModalTab('followers'); setNetworkSearch(''); }}
                >
                  <Users size={14} />
                  <span>Followers ({followersList.length})</span>
                </button>
                <button 
                  className={`network-tab-btn ${networkModalTab === 'following' ? 'active' : ''}`}
                  onClick={() => { setNetworkModalTab('following'); setNetworkSearch(''); }}
                >
                  <UserCheck size={14} />
                  <span>Following ({followingList.length})</span>
                </button>
              </div>

              {/* Search Bar inside Modal */}
              <div className="network-search-box">
                <Search size={15} />
                <input 
                  type="text" 
                  placeholder={`Search ${networkModalTab === 'followers' ? 'followers' : 'following'} by name, major, or title...`}
                  value={networkSearch}
                  onChange={(e) => setNetworkSearch(e.target.value)}
                />
                {networkSearch && (
                  <button className="clear-search-mini" onClick={() => setNetworkSearch('')}>
                    <X size={13} />
                  </button>
                )}
              </div>

              {/* List */}
              <div className="network-members-list">
                {isNetworkLoading ? (
                  <div style={{ padding: "12px 4px" }}>
                    <ListRowsSkeleton rows={4} />
                  </div>
                ) : (() => {
                  const targetList = networkModalTab === 'followers' ? followersList : followingList;
                  const filtered = targetList.filter(u => 
                    !networkSearch || 
                    (u.name && u.name.toLowerCase().includes(networkSearch.toLowerCase())) ||
                    (u.email && u.email.toLowerCase().includes(networkSearch.toLowerCase())) ||
                    (u.major && u.major.toLowerCase().includes(networkSearch.toLowerCase())) ||
                    (u.chessTitle && u.chessTitle.toLowerCase().includes(networkSearch.toLowerCase()))
                  );

                  if (filtered.length === 0) {
                    return (
                      <div className="network-empty-box">
                        <Users size={32} className="empty-net-icon" />
                        <p>
                          {networkSearch 
                            ? `No members found matching "${networkSearch}".` 
                            : (networkModalTab === 'followers' 
                                ? `${isOwnProfile ? 'You have' : profile.name + ' has'} 0 followers currently.` 
                                : `${isOwnProfile ? 'You are' : profile.name + ' is'} following 0 members currently.`)}
                        </p>
                        <a href="/community" className="btn-explore-net" onClick={() => setNetworkModalOpen(false)}>
                          <span>Explore Campus Directory ➔</span>
                        </a>
                      </div>
                    );
                  }

                  return filtered.map((member, i) => {
                    const isSelf = Boolean(member._id && String(member._id) === String(profile.id));
                    const hasRating = (member.fideRating && member.fideRating > 0) || (member.chessComRating && member.chessComRating > 0) || (member.lichessRating && member.lichessRating > 0);
                    const displayRating = member.fideRating || member.chessComRating || member.lichessRating;
                    
                    // Relationship checks relative to logged-in user
                    const isFollowingThem = isOwnProfile && networkModalTab === 'following';

                    const theyFollowMe = isOwnProfile && networkModalTab === 'followers';

                    const isMutual = isFollowingThem && theyFollowMe;

                    return (
                      <div key={member._id || i} className="network-member-row">
                        <div className="net-member-info">
                          <img loading="lazy" decoding="async" 
                            src={resolveMemberAvatar(member)} 
                            alt={member.name}
                            className="net-member-avatar"
                            onError={(e) => { e.target.src = "/Icons/unknown.png"; }}
                          />
                          <div className="net-member-texts">
                            <div className="net-name-row">
                              <span className="net-name">{member.name || 'Tactician'}</span>
                              {isSelf ? (
                                <span className="net-self-tag">You</span>
                              ) : isMutual ? (
                                <span className="net-mutual-tag">🤝 Mutual</span>
                              ) : theyFollowMe ? (
                                <span className="net-follows-you-tag">Follows You</span>
                              ) : null}
                              {member.role === 'president' && <span className="net-role-tag president">👑 President</span>}
                              {member.role === 'vice_president' && <span className="net-role-tag vp">⭐ VP</span>}
                              {member.role === 'admin' && <span className="net-role-tag admin">👑 Admin</span>}
                              {member.role === 'oc' && <span className="net-role-tag oc">🏆 OC</span>}
                              {member.role === 'vice_head_oc' && <span className="net-role-tag oc">⭐ OC Vice Head</span>}
                              {member.role === 'hr' && <span className="net-role-tag hr">🤝 HR</span>}
                              {member.role === 'vice_head_hr' && <span className="net-role-tag hr">⭐ HR Vice Head</span>}
                              {member.role === 'pr' && <span className="net-role-tag pr">📢 PR</span>}
                              {member.role === 'vice_head_pr' && <span className="net-role-tag pr">⭐ PR Vice Head</span>}
                              {member.role === 'media' && <span className="net-role-tag media">🎨 Media</span>}
                              {member.role === 'vice_head_media' && <span className="net-role-tag media">⭐ Media Vice Head</span>}
                              {member.role === 'trainer' && <span className="net-role-tag trainer">♟️ Trainer</span>}
                              {member.role === 'vice_head_trainer' && <span className="net-role-tag trainer">⭐ Training Vice Head</span>}
                              {member.role === 'member_trainer' && <span className="net-role-tag trainer">🎓 Trainer Member</span>}
                              {member.chessTitle && (
                                <span className="net-title-tag">{member.chessTitle}</span>
                              )}
                            </div>
                            <div className="net-subtext-row">
                              {hasRating ? (
                                <span className="net-rating">⭐ {displayRating} Elo</span>
                              ) : (
                                <span className="net-rating unrated" style={{ color: "#94a3b8" }}>🎓 ZC Student</span>
                              )}
                              {member.major && (
                                <>
                                  <span className="net-dot">•</span>
                                  <span className="net-major">{member.major}</span>
                                </>
                              )}
                            </div>
                            {Array.isArray(member.clubRoles) && member.clubRoles.length > 0 && (
                              <div className="net-club-roles-mini-row" style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "3px" }}>
                                {member.clubRoles.map((cr, crIdx) => (
                                  <span key={crIdx} style={{ fontSize: "0.68rem", background: "rgba(243, 193, 68, 0.1)", color: "#f3c144", padding: "1px 5px", borderRadius: "3px", border: "1px solid rgba(243, 193, 68, 0.25)" }}>
                                    {cr.position === "President" || cr.position === "Head" ? "👑" : cr.position === "Vice Head" || cr.position === "Vice President" ? "⭐" : "✨"} {cr.position} ({cr.department.replace("Executive High Board", "High Board").replace("Tournament Organizing Committee", "OC").replace("Human Resources", "HR").replace("Public Relations", "PR").replace("Multimedia & Design", "Media").replace("Training & Masterclasses", "Trainer").replace("Trainee Development Pathway", "Trainee")})
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="net-member-actions">
                          {!isSelf && loggedInEmail && (
                            <button
                              type="button"
                              className={`btn-net-follow-toggle ${isFollowingThem ? 'following' : ''}`}
                              onClick={() => handleNetworkFollowToggle(member)}
                              title={isFollowingThem ? "Unfollow" : (theyFollowMe ? "Follow back" : "Follow")}
                            >
                              {isFollowingThem ? <UserCheck size={13} /> : <UserPlus size={13} />}
                              <span>{isFollowingThem ? "Following" : (theyFollowMe ? "Follow Back" : "Follow")}</span>
                            </button>
                          )}
                          {!isSelf && (
                            <button 
                              type="button" 
                              className="btn-net-duel"
                              onClick={() => {
                                setNetworkModalOpen(false);
                                setChallengeTimeControl("3+2 Blitz");
                                setChallengeModalOpen(true);
                              }}
                              title="Challenge to a duel"
                            >
                              <Swords size={13} />
                              <span>Duel</span>
                            </button>
                          )}
                          <a 
                            href={`/profile?name=${encodeURIComponent(member.name || '')}`}
                            className="btn-net-view"
                            onClick={() => setNetworkModalOpen(false)}
                          >
                            <span>Profile</span>
                            <ExternalLink size={12} />
                          </a>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        )}

      </main>
      <Footer />
      {showReviewsModal && ownProfileId && (
        <MemberReviewsModal userId={ownProfileId} onClose={() => setShowReviewsModal(false)} />
      )}
    </div>
  );
}
