import React, { useState, useEffect, useRef } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { X, Home, Users, Trophy, MoreHorizontal, Swords } from "lucide-react";
import "./Header.css";
import LoginModal from "./LoginModal";
import GlobalWinnerAlert from "./GlobalWinnerAlert";
import WinnerCelebrationModal from "./WinnerCelebrationModal";
import { ListRowsSkeleton } from "./Skeleton";
import { safeFetchJson, safeSetLocalStorage, compressBase64Image } from "../utils/api";
import { podiumFromTournament } from "../utils/tournamentPodium";
import { chessAudio } from "../utils/chessAudio";
import { withAuthHeader } from "../utils/authHeaders";
import { getAdminSectionLinks } from "../utils/adminAccess";
import { SESSION_ENDED_EVENT, endSession, isTokenExpired, startIdleWatcher } from "../utils/session";
import { notificationBody, notificationIcon, notificationTitle, relativeTime } from "../utils/notifications";
import { enablePushNotifications, disablePushNotifications, pushSupport, notificationPermission, pushServerReady, ensurePushSubscription, sendTestPush, fetchPushStatus, pushDeviceState, clearStraySubscriptions } from "../utils/pushNotifications";
import { alertIncomingMessage, primeMessageSound } from "../utils/messageAlerts";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);

const deriveAuthorityRoleFromClubRoles = (clubRoles, fallbackRole = 'member') => {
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

const NAV_ITEMS = [
  { to: "/", label: "Home", icon: "♟", end: true },
  { to: "/community", label: "Community", icon: "👥" },
  { to: "/tournaments", label: "Tournaments", icon: "🏆" },
  { to: "/chesshub", label: "Chess Nights", icon: "♞" },
  { to: "/puzzlechallenge", label: "Puzzles", icon: "🧩" },
  { to: "/history", label: "History", icon: "📜" },
  { to: "/calendar", label: "Calendar", icon: "📅" },
  { to: "/clubroles", label: "Club Roles", icon: "✨", badge: "Hiring" },
  { to: "/about", label: "About", icon: "ℹ️" },
  { to: "/contact", label: "Contact", icon: "📬" },
];

const Header = ({ sidebarOpen: externalSidebarOpen, toggleSidebar: externalToggleSidebar }) => {
  const navigate = useNavigate();
  const [internalSidebarOpen, setInternalSidebarOpen] = useState(false);
  const sidebarOpen = externalSidebarOpen !== undefined ? externalSidebarOpen : internalSidebarOpen;
  const toggleSidebar = externalToggleSidebar || (() => setInternalSidebarOpen(prev => !prev));
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [useCompactNav, setUseCompactNav] = useState(window.innerWidth < 1150);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [sessionMessage, setSessionMessage] = useState("");
  const [idleWarning, setIdleWarning] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(() => !!localStorage.getItem("adminToken"));

  // Half an hour with no click, key, scroll or pointer movement ends the session through the
  // same endSession the 401 path uses, so the header drops to signed out and the login opens
  // with the same plain line. Any interaction resets the clock and clears the warning.
  useEffect(() => {
    if (!isLoggedIn) {
      setIdleWarning(false);
      return undefined;
    }
    return startIdleWatcher({
      onWarn: setIdleWarning,
      onEnd: () => endSession({ message: "Your session ended. Please sign in again.", reason: "idle" })
    });
  }, [isLoggedIn]);

  // One way to end a session, whether the API refused the token or the token simply ran out.
  // The header drops to signed out and the login opens with one plain line, instead of the
  // page showing a raw "Authentication required" under a signed-in name.
  useEffect(() => {
    const onSessionEnded = (event) => {
      // Only a session that actually existed can end. A signed-out visitor browsing public pages
      // was being told to sign in again because a public request answered 401.
      if (event?.detail?.hadSession === false) return;
      const message = event?.detail?.message || "Your session ended. Please sign in again.";
      setIsLoggedIn(false);
      setUserRole(null);
      setUserEmail("");
      setUserName("");
      setUserAvatar("");
      setUserDrawerOpen(false);
      if (event?.detail?.reason !== "logout") {
        setSessionMessage(message);
        setShowLoginModal(true);
      }
    };
    window.addEventListener(SESSION_ENDED_EVENT, onSessionEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onSessionEnded);
  }, []);

  useEffect(() => {
    // The token lasts 7 days (server/server.js signs it with expiresIn '7d'), so a tab left
    // open past that should log itself out cleanly before any request is refused.
    const check = () => {
      const token = localStorage.getItem("adminToken");
      if (token && isTokenExpired(token)) {
        endSession({ message: "Your session has expired. Please sign in again.", reason: "expired" });
      }
    };
    check();
    const interval = setInterval(() => { if (!document.hidden) check(); }, 60000);
    const onVisible = () => { if (!document.hidden) check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const [userRole, setUserRole] = useState(() => localStorage.getItem("userRole") || null);
  const [userClubRoles, setUserClubRoles] = useState(() => { try { return JSON.parse(localStorage.getItem("userClubRoles") || "[]"); } catch { return []; } });
  // The admin sections this member may open, straight from the capability table.
  const managementLinks = getAdminSectionLinks(userRole || "member", userClubRoles);
  const [userEmail, setUserEmail] = useState(() => localStorage.getItem("adminEmail") || "");
  const [userName, setUserName] = useState(() => {
    const email = localStorage.getItem("adminEmail") || "";
    return localStorage.getItem("userName") || (email ? email.split("@")[0] : "");
  });
  const [userAvatar, setUserAvatar] = useState(() => {
    const rawAvatar = localStorage.getItem("userAvatar");
    return (rawAvatar && rawAvatar !== "null" && rawAvatar !== "undefined") ? rawAvatar : "";
  });
  const [userDrawerOpen, setUserDrawerOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState([]);
  // Direct messages: the small panel in the top bar shows the latest conversations, and the
  // count on the icon is the number of unread messages. The full inbox is /messages.
  const [showMessages, setShowMessages] = useState(false);
  const [messageConversations, setMessageConversations] = useState([]);
  const [messageUnread, setMessageUnread] = useState(0);
  const [messagesLoading, setMessagesLoading] = useState(false);
  // Desktop notifications: the ask lives inside the notifications panel, one compact row, and
  // disappears once the browser has an answer.
  const [pushAvailable, setPushAvailable] = useState(false);
  const [pushOn, setPushOn] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const [pushTestResult, setPushTestResult] = useState("");
  const [pushAsk, setPushAsk] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  // The two views a member needs when a notification does not arrive: what this phone holds,
  // and what the server holds for the account.
  const [pushDevice, setPushDevice] = useState(null);
  const [pushServer, setPushServer] = useState(null);
  // The bundle this page is running against the one the site is serving now. The fix lives in
  // the code the page has already loaded, so a stale page cannot apply it.
  const [pushBuild, setPushBuild] = useState(null);
  const [totalUnread, setTotalUnread] = useState(0);
  const [notifTotal, setNotifTotal] = useState(0);
  const [winnerCelebrationData, setWinnerCelebrationData] = useState(null);
  const [notifLoading, setNotifLoading] = useState(false);
  const [activeTacticians, setActiveTacticians] = useState(12);
  const [soundActive, setSoundActive] = useState(() => chessAudio.isSoundEnabled());
  const prevUnreadRef = useRef(-1);
  const location = useLocation();


  const handleNavigateToDestination = (link) => {
    if (!link || link === '/' || link === '#' || link.trim() === '') return;
    let target = link.trim();
    if (target.startsWith('http://') || target.startsWith('https://')) {
      window.open(target, '_blank', 'noopener,noreferrer');
    } else {
      if (!target.startsWith('/')) target = `/${target}`;
      navigate(target);
    }
  };

  const unreadCount = totalUnread;

  const fetchNotifications = async (email) => {
    const targetEmail = email || userEmail || localStorage.getItem('adminEmail') || localStorage.getItem('userEmail');
    if (!targetEmail) return;
    try {
      setNotifLoading(true);
      const data = await safeFetchJson(
        `${API_BASE}/api/notifications?limit=6`,
        { headers: withAuthHeader() },
        { retries: 1, retryDelayMs: 350 }
      );
      if (data && Array.isArray(data.items)) {
        const count = data.totalUnread || 0;
        if (prevUnreadRef.current !== -1 && count > prevUnreadRef.current) {
          chessAudio.playNotification();
        }
        prevUnreadRef.current = count;
        setNotifications(data.items);
        setTotalUnread(count);
        setNotifTotal(data.total || data.items.length);
      }
    } catch (e) {
      // silently ignore
    } finally {
      setNotifLoading(false);
    }
  };

  useEffect(() => {
    const support = pushSupport();
    if (!support.supported) return;
    let cancelled = false;

    const permission = notificationPermission();
    if (permission === "default") {
      // The row appears only when the server can really deliver a push.
      pushServerReady().then((ready) => {
        if (!cancelled && ready) setPushAvailable(true);
      });
      return () => { cancelled = true; };
    }

    // Permission is already granted. That is exactly the state where nothing used to happen:
    // the panel asked only while the permission was undecided, so a member who granted it
    // elsewhere never got a subscription and the server had nothing to send to. Finish the
    // subscription quietly instead, and say plainly whether this device is ready.
    if (permission === "granted") {
      ensurePushSubscription()
        .then((subscription) => { if (!cancelled) setPushOn(Boolean(subscription)); })
        .catch(() => { if (!cancelled) setPushOn(false); });
      // Read both sides straight away, so the panel can answer "is it on, and where" without
      // the member having to press anything.
      pushDeviceState().then((state) => { if (!cancelled) setPushDevice(state); }).catch(() => {});
      fetchPushStatus().then((status) => { if (!cancelled) setPushServer(status); }).catch(() => {});
      // Which build is this page running, and is it the one being served?
      (async () => {
        const running = [...document.querySelectorAll('script[src*="/static/js/main."]')]
          .map((el) => el.getAttribute('src'))
          .find(Boolean) || "";
        let live = "";
        try {
          const res = await fetch(`/asset-manifest.json?cb=${Date.now()}`);
          if (res.ok) {
            const data = await res.json();
            live = Object.entries(data.files || {}).find(([key]) => key.endsWith("main.js"))?.[1] || "";
          }
        } catch (error) {
          live = "";
        }
        if (!cancelled) {
          const short = (value) => (value ? String(value).split("/").pop() : "");
          setPushBuild({
            running: short(running),
            live: short(live),
            stale: Boolean(running && live && !String(live).endsWith(short(running)))
          });
        }
      })();
    }
    return () => { cancelled = true; };
  }, []);


// The device behind a stored subscription, in the few words a member needs to tell her phone
// from a laptop. The user agent is the only thing kept at subscribe time.
const describeDevice = (userAgent) => {
  const ua = String(userAgent || "");
  if (!ua) return "device with no name recorded";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  const platform = /Android/.test(ua) ? "Android" : /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "unknown device";
  return `${browser} on ${platform}`;
};

const shortDate = (value) => {
  if (!value) return "date not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "date not recorded";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

  // Replaces this phone's subscription: the old endpoint is unsubscribed and deleted, and a
  // fresh one is created and stored. This is what fixes a device holding a dead endpoint.
  const fixThisPhone = async () => {
    setPushBusy(true);
    setPushTestResult("");
    try {
      // Subscriptions left behind by the app's own worker receive pushes nothing ever shows,
      // so they go first, on the device and on the server.
      const removed = await clearStraySubscriptions();
      await disablePushNotifications();
      await enablePushNotifications();
      setPushOn(true);
      const [state, status] = await Promise.all([pushDeviceState(), fetchPushStatus()]);
      setPushDevice(state);
      setPushServer(status);
      const onWorker = String(state.worker || "").split("/").pop() || "no worker";
      const onPushWorker = String(state.worker || "").endsWith("/push-sw.js");
      if (!onPushWorker) {
        setPushTestResult(
          `The fix did not take: this phone still reports ${onWorker} as the worker holding its subscription`
          + `${state.strays ? `, with ${state.strays} old subscription${state.strays === 1 ? "" : "s"} still there` : ""}. `
          + (pushBuild && pushBuild.stale
            ? `This page is running ${pushBuild.running || "an old build"} but the site is serving ${pushBuild.live}; reload the page and press it again.`
            : "Reload the page and press it again; if it still says this, the browser is refusing to replace the old worker.")
        );
      } else {
        setPushTestResult(
          `This phone now subscribes through ${onWorker}.${removed ? ` ${removed} old subscription${removed === 1 ? "" : "s"} removed.` : ""} Press the test again.`
        );
      }
    } catch (error) {
      setPushTestResult(`Could not re-subscribe this phone: ${error.message || "unknown error"}.`);
    } finally {
      setPushBusy(false);
    }
  };

  const sendTestNotification = async () => {
    setPushTesting(true);
    setPushTestResult("");
    try {
      const result = await sendTestPush();
      const sent = Number(result.sent) || 0;
      const failed = Number(result.failed) || 0;
      const outcomes = Array.isArray(result.outcomes) ? result.outcomes : [];
      const refused = outcomes.filter((row) => !row.ok);
      const parts = [];
      parts.push(sent > 0 ? `Sent to ${sent} device${sent === 1 ? "" : "s"}.` : "No device accepted it.");
      if (failed > 0) {
        parts.push(`${failed} refused: ${refused.map((row) => `${row.host}${row.statusCode ? ` (${row.statusCode})` : ""}${row.reason ? ` ${row.reason}` : ""}`).join("; ")}.`);
      }
      if (result.pruned) parts.push(`${result.pruned} dead subscription${result.pruned === 1 ? "" : "s"} removed, so reload to subscribe this phone again.`);
      if (sent > 0) parts.push("If nothing appears, the phone is holding the notification back: check Chrome's notification settings for this site and battery optimisation.");
      setPushTestResult(parts.join(" "));
      // Refresh the server view, since the test may have pruned a dead device.
      fetchPushStatus().then((status) => setPushServer(status)).catch(() => {});
    } catch (error) {
      setPushTestResult(error.message || "The server did not accept the test.");
    } finally {
      setPushTesting(false);
    }
  };

  const allowNotifications = async () => {
    setPushBusy(true);
    try {
      await enablePushNotifications();
      setPushAvailable(false);
      setPushAsk("");
    } catch (error) {
      setPushAvailable(false);
      setPushAsk("");
    } finally {
      setPushBusy(false);
    }
  };

  // Which conversation has an unread count we have not seen yet. The first poll only records
  // the counts: opening the site with unread messages must not chime at you.
  const seenUnread = useRef(null);
  const announceNewMessage = (conversations) => {
    const counts = new Map();
    let fresh = null;
    for (const conversation of conversations) {
      const email = String(conversation.email || '').toLowerCase();
      const unread = Number(conversation.unread) || 0;
      counts.set(email, unread);
      if (!fresh && seenUnread.current && unread > (seenUnread.current.get(email) || 0)) {
        if (!conversation.lastMessage || !conversation.lastMessage.fromMe) {
          fresh = { email, name: conversation.name, body: conversation.lastMessage?.body || '' };
        }
      }
    }
    seenUnread.current = counts;
    if (fresh) alertIncomingMessage(fresh);
  };

  const fetchMessages = async () => {
    if (!localStorage.getItem('adminEmail') && !localStorage.getItem('userEmail')) return;
    try {
      setMessagesLoading(true);
      const res = await fetch(`${API_BASE}/api/messages/conversations`, { headers: withAuthHeader() });
      if (!res.ok) return;
      const data = await res.json();
      const conversations = Array.isArray(data.conversations) ? data.conversations : [];
      announceNewMessage(conversations);
      setMessageConversations(conversations);
      setMessageUnread(Number(data.unread) || 0);
    } catch (error) {
      // silently ignore: the panel just stays as it was
    } finally {
      setMessagesLoading(false);
    }
  };

  const handleMarkAllRead = async () => {
    const email = userEmail || localStorage.getItem('adminEmail') || localStorage.getItem('userEmail');
    if (!email) return;
    // Optimistic update
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    setTotalUnread(0);
    try {
      await fetch(`${API_BASE}/api/notifications/mark-read`, {
        method: 'POST',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({})
      });
    } catch (e) {}
  };

  const handleMarkSingleRead = async (id) => {
    setNotifications(prev => prev.map(n => n._id === id ? { ...n, read: true } : n));
    setTotalUnread(prev => Math.max(0, prev - 1));
    try {
      await fetch(`${API_BASE}/api/notifications/mark-one-read`, {
        method: 'POST',
        headers: withAuthHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id })
      });
    } catch (e) {}
  };

  const handleNotifClick = async (n) => {
    if (!n.read) await handleMarkSingleRead(n._id);
    if (n.type === 'winner' || (n.message && (n.message.includes('CHAMPION CROWNED') || n.message.includes('won the')))) {
      const winnerName = n.actorName || n.metadata?.winner?.name || n.message?.match(/CHAMPION CROWNED:\s*([^!]+?)\s*(?:has won|won)/i)?.[1] || "Champion";
      const titleMatch = n.message?.match(/won(?: the)? (.+?)(?:\s*\((.+?)\))?!/i);
      const tournamentTitle = n.metadata?.tournamentTitle || titleMatch?.[1]?.trim() || "ZC Chess Championship";
      const tournamentType = n.metadata?.tournamentType || titleMatch?.[2]?.trim() || "Tournament";

      let winner = n.metadata?.winner || { name: winnerName, points: "Champion", avatar: n.actorAvatar };
      let runnerUp = n.metadata?.runnerUp || null;
      let thirdPlace = n.metadata?.thirdPlace || null;
      let customAvatars = n.metadata?.customAvatars || {};

      // podiumPending holds the modal back until the fetch below has filled in the places the
      // notification did not carry, so no card appears after the others.
      setWinnerCelebrationData({
        tournamentTitle,
        tournamentType,
        winner,
        runnerUp,
        thirdPlace,
        customAvatars,
        link: n.link,
        podiumPending: Boolean((n.link?.match(/[?&]id=([a-f0-9]+)/i) || n.link?.match(/\/tournaments\/([a-f0-9]+)/i)) && (!runnerUp || !thirdPlace))
      });
      setShowNotifications(false);

      // Fetch full podium (2nd & 3rd place) if not in notification metadata
      const tourneyIdMatch = n.link?.match(/[?&]id=([a-f0-9]+)/i) || n.link?.match(/\/tournaments\/([a-f0-9]+)/i);
      if (tourneyIdMatch && (!runnerUp || !thirdPlace)) {
        try {
          const res = await fetch(`${API_BASE}/api/tournaments/${tourneyIdMatch[1]}`);
          if (res.ok) {
            const tData = await res.json();
            const tourney = tData?.data || tData;
            if (tourney) {
              // A knockout has no points table: its places come from the bracket, never from the
              // order players registered in.
              const derived = podiumFromTournament(tourney);
              const p1 = derived.winner || winner;
              const p2 = derived.runnerUp || runnerUp;
              const p3 = derived.thirdPlace || thirdPlace;

              setWinnerCelebrationData(prev => prev ? {
                ...prev,
                winner: p1 || prev.winner,
                runnerUp: p2 || prev.runnerUp,
                thirdPlace: p3 || prev.thirdPlace,
                customAvatars: { ...(prev.customAvatars || {}), ...(tourney.playerAvatars || {}) },
                podiumPending: false
              } : null);
            }
          }
        } catch (e) {}
        setWinnerCelebrationData(prev => (prev && prev.podiumPending ? { ...prev, podiumPending: false } : prev));
      }
      return;
    }
    setShowNotifications(false);
    handleNavigateToDestination(n.link);
  };

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
      setUseCompactNav(window.innerWidth < 1150);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const drawerIsOpen = isLoggedIn ? isMobile && userDrawerOpen : useCompactNav && sidebarOpen;
    if (!drawerIsOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        if (isLoggedIn) setUserDrawerOpen(false);
        else if (externalToggleSidebar) externalToggleSidebar();
        else setInternalSidebarOpen(false);
      }
    };

    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMobile, useCompactNav, isLoggedIn, userDrawerOpen, sidebarOpen, externalToggleSidebar]);

  useEffect(() => {
    // The presence widget (OnlinePresenceWidget) owns heartbeats and reports the page
    // the member is on. This effect only polls the community stats; a second bare
    // heartbeat from here overwrote the session's currentPage with 'Online', which is
    // why "where is everyone" collapsed to a blank location.
    let mounted = true;
    let pendingStats;
    const pollCommunityStats = () => {
      if (pendingStats) return;
      const controller = new AbortController();
      pendingStats = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      fetch(`${API_BASE}/api/community/stats`, { signal: controller.signal })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (!mounted) return;
          if (data && typeof data.activeNow === 'number') {
            setActiveTacticians(data.activeNow);
          }
        })
        .catch(() => {})
        .finally(() => {
          clearTimeout(timeout);
          pendingStats = undefined;
        });
    };

    pollCommunityStats();
    // A club-wide count does not need to move every half minute, and it must not keep
    // asking while the tab is in the background.
    const interval = setInterval(() => { if (!document.hidden) pollCommunityStats(); }, 120000);
    const onVisible = () => { if (!document.hidden) pollCommunityStats(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mounted = false;
      pendingStats?.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (!e.target.closest(".notification-wrapper") && !e.target.closest(".messages-wrapper")) {
        setShowNotifications(false);
      }
    };
    if (showNotifications) {
      document.addEventListener("click", handleOutsideClick);
    }
    return () => document.removeEventListener("click", handleOutsideClick);
  }, [showNotifications]);

  const syncUserData = async () => {
    const token = localStorage.getItem("adminToken");
    const email = localStorage.getItem("adminEmail") || "";
    const role = localStorage.getItem("userRole");
    const rawAvatar = localStorage.getItem("userAvatar");
    const cachedAvatar = (rawAvatar && rawAvatar !== "null" && rawAvatar !== "undefined") ? rawAvatar : "";
    const cachedName = localStorage.getItem("userName") || (email ? email.split("@")[0] : "");

    setIsLoggedIn(!!token);
    setUserRole(role);
    setUserEmail(email);
    setUserName(cachedName);
    setUserAvatar(cachedAvatar);

    if (email) {
      try {
        const data = await safeFetchJson(`${API_BASE}/api/profile?me=1`, { headers: withAuthHeader() });
        if (data) {
          if (data.profileImage && data.profileImage !== "null" && data.profileImage !== "undefined") {
            let imgToUse = data.profileImage;
            if (imgToUse.length > 25000 && imgToUse.startsWith("data:image")) {
              imgToUse = await compressBase64Image(imgToUse, 200, 200, 0.75);
            }
            setUserAvatar(imgToUse);
            safeSetLocalStorage("userAvatar", imgToUse);
          }
          if (data.name) {
            setUserName(data.name);
            safeSetLocalStorage("userName", data.name);
          }
          const effectiveRole = (Array.isArray(data.clubRoles) && data.clubRoles.length > 0)
            ? deriveAuthorityRoleFromClubRoles(data.clubRoles, data.role)
            : (data.role || "member");
          setUserRole(effectiveRole);
          safeSetLocalStorage("userRole", effectiveRole);
          if (Array.isArray(data.clubRoles)) {
            setUserClubRoles(data.clubRoles);
            safeSetLocalStorage("userClubRoles", JSON.stringify(data.clubRoles));
          }
        }
      } catch (err) {
        // Ignore background sync errors
      }
    }
  };

  useEffect(() => {
    syncUserData();

    const handleAvatarUpdate = () => {
      const rawAvatar = localStorage.getItem("userAvatar");
      const updatedAvatar = (rawAvatar && rawAvatar !== "null" && rawAvatar !== "undefined") ? rawAvatar : "";
      setUserAvatar(updatedAvatar);
      const updatedName = localStorage.getItem("userName");
      if (updatedName) setUserName(updatedName);
      const updatedRole = localStorage.getItem("userRole");
      if (updatedRole) setUserRole(updatedRole);
    };

    window.addEventListener("userAvatarUpdated", handleAvatarUpdate);
    window.addEventListener("userNameUpdated", handleAvatarUpdate);
    window.addEventListener("userRoleUpdated", handleAvatarUpdate);
    window.addEventListener("userClubRolesUpdated", handleAvatarUpdate);
    window.addEventListener("storage", handleAvatarUpdate);

    const params = new URLSearchParams(window.location.search);
    if (params.get("login") === "true") {
      setShowLoginModal(true);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // The first tap or key press anywhere unlocks the message chime for this visit.
    primeMessageSound();

    // Fetch notifications on mount and set up 60s polling
    const email = localStorage.getItem('adminEmail') || localStorage.getItem('userEmail');
    if (email) {
      fetchNotifications(email);
      fetchMessages();
      // Messages are polled even with the tab in the background, otherwise a hidden tab can
      // never know a message arrived. Notifications stay on the visible-tab cadence.
      const pollInterval = setInterval(() => {
        if (!document.hidden) fetchNotifications(email);
        fetchMessages();
      }, 60000);
      return () => {
        window.removeEventListener("userAvatarUpdated", handleAvatarUpdate);
        window.removeEventListener("userNameUpdated", handleAvatarUpdate);
        window.removeEventListener("userRoleUpdated", handleAvatarUpdate);
        window.removeEventListener("storage", handleAvatarUpdate);
        clearInterval(pollInterval);
      };
    }

    return () => {
      window.removeEventListener("userAvatarUpdated", handleAvatarUpdate);
      window.removeEventListener("userNameUpdated", handleAvatarUpdate);
      window.removeEventListener("userRoleUpdated", handleAvatarUpdate);
      window.removeEventListener("storage", handleAvatarUpdate);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const handleHeaderLogout = () => endSession({ reason: "logout" });

  const closeUserDrawer = () => setUserDrawerOpen(false);

  const getInitials = (nameStr) => {
    if (!nameStr) return "ZC";
    const parts = nameStr.trim().split(" ");
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return nameStr.substring(0, 2).toUpperCase();
  };

  return (
    <>
      <header className="header">
        <div className="logo-title">
          <div className="logo-icon">
            <img loading="eager" decoding="async" src="/Icons/chess-clublogo.png" alt="ZC Chess Club Logo" />
          </div>
          <Link to="/">
            <span className="logo-text">ZC Chess Club</span>
          </Link>
        </div>

        {/* LOGGED-IN INTERFACE */}
        {isLoggedIn ? (
          <div className="logged-in-menu">
            {/* The one destination worth a permanent slot on desktop: the signed-in header has
                no text navigation of its own, and the Hub was only reachable from the avatar
                drawer. */}
            {!useCompactNav && (
              <Link to="/chesshub" className="header-hub-link" title="Chess Nights">
                <span aria-hidden="true">♞</span>
                <span>Chess Nights</span>
              </Link>
            )}
            {/* Messages */}
            <div className="messages-wrapper" style={{ position: "relative" }}>
              <button
                className={`notification-bell-btn ${showMessages ? 'active' : ''}`}
                onClick={() => {
                  const next = !showMessages;
                  setShowMessages(next);
                  setShowNotifications(false);
                  if (next) fetchMessages();
                }}
                aria-label="Messages"
                title="Messages"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                </svg>
                {messageUnread > 0 && <span className="notification-badge">{messageUnread}</span>}
              </button>

              {showMessages && (
                <div className="notifications-dropdown">
                  <div className="notifications-header">
                    <h3>Messages</h3>
                  </div>
                  <div className="notifications-list">
                    {messagesLoading && messageConversations.length === 0 ? (
                      <div className="notifications-empty">Loading…</div>
                    ) : messageConversations.length === 0 ? (
                      <div className="notifications-empty">
                        No messages yet. Follow a member from their profile to start one.
                      </div>
                    ) : (
                      messageConversations.slice(0, 4).map((conversation) => (
                        <Link
                          key={conversation.email}
                          to={`/messages?with=${encodeURIComponent(conversation.email)}`}
                          className="notification-item"
                          onClick={() => setShowMessages(false)}
                        >
                          <div className="notification-icon">
                            {conversation.photoUrl ? (
                              <img
                                src={conversation.photoUrl}
                                alt=""
                                className="notification-emoji"
                                style={{ objectFit: "cover" }}
                                onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = "/Icons/unknown.png"; }}
                              />
                            ) : (
                              <span className="notification-emoji" style={{ color: "#f3c144", fontWeight: 800, fontSize: "0.85rem" }}>
                                {String(conversation.name || "?").trim().charAt(0).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div className="notification-content">
                            <div className="notification-title-row">
                              <span className="notification-title">{conversation.name}</span>
                              {conversation.unread > 0 && <span className="notification-dot" aria-label="Unread" />}
                            </div>
                            <p className="notification-body">
                              {conversation.lastMessage.fromMe ? "You: " : ""}{conversation.lastMessage.body}
                            </p>
                            <span className="notification-time">{relativeTime(conversation.lastMessage.sentAt)}</span>
                          </div>
                        </Link>
                      ))
                    )}
                  </div>
                  <Link to="/messages" className="notifications-see-all" onClick={() => setShowMessages(false)}>
                    See all messages
                    {messageUnread > 0 && <span className="notifications-see-all-count">{messageUnread}</span>}
                  </Link>
                </div>
              )}
            </div>

            {/* Notification Bell */}
            <div className="notification-wrapper">
              <button 
                className={`notification-bell-btn ${showNotifications ? 'active' : ''}`}
                onClick={() => {
                  const newState = !showNotifications;
                  setShowNotifications(newState);
                  // Refresh notifications each time bell is opened
                  if (newState) {
                    const em = localStorage.getItem('adminEmail');
                    if (em) fetchNotifications(em);
                  }
                }}
                aria-label="Notifications"
              >
                🔔
                {unreadCount > 0 && <span className="notification-badge">{unreadCount}</span>}
              </button>

              {showNotifications && (
                <div className="notifications-dropdown">
                  <div className="notifications-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <h3>Notifications</h3>
                      <button
                        type="button"
                        className="notif-sound-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          const next = chessAudio.toggleSound();
                          setSoundActive(next);
                          if (next) chessAudio.playNotification();
                        }}
                        title={soundActive ? "Sound alerts on (click to test / toggle)" : "Sound muted (click to unmute)"}
                      >
                        {soundActive ? "🔊" : "🔇"}
                      </button>
                    </div>
                    {unreadCount > 0 && (
                      <button className="mark-read-btn" onClick={handleMarkAllRead}>
                        Mark all read
                      </button>
                    )}
                  </div>
                  {(pushOn || (pushDevice && pushDevice.permission === "granted")) && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "8px 10px", marginBottom: "8px", borderRadius: "10px", border: "1px solid var(--border)", background: "var(--background)", fontSize: "0.78rem", color: "var(--muted-foreground)" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span style={{ flex: "1 1 150px", minWidth: 0, lineHeight: 1.45 }}>
                          {pushOn ? "Notifications are on for this device." : "Notifications are allowed on this device, but no working subscription is stored for it."}
                        </span>
                        <button
                          type="button"
                          onClick={sendTestNotification}
                          disabled={pushTesting}
                          style={{ background: "transparent", color: "var(--accent)", border: "1px solid var(--border-hover)", borderRadius: "6px", padding: "4px 10px", fontWeight: 700, fontSize: "0.74rem", cursor: pushTesting ? "wait" : "pointer" }}
                        >
                          {pushTesting ? "Sending…" : "Send me a test notification"}
                        </button>
                      </div>
                      {pushDevice && (() => {
                        const workerName = pushDevice.worker ? String(pushDevice.worker).split("/").pop() : "";
                        const wrongWorker = Boolean(workerName) && workerName !== "push-sw.js";
                        return (
                          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {wrongWorker ? (
                              <span style={{ fontSize: "0.72rem", lineHeight: 1.5, fontWeight: 700, color: "#f0b429" }}>
                                ⚠ This phone's notifications are attached to {workerName}, which never shows them. Nothing will appear on it until this is fixed.
                              </span>
                            ) : (
                              <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", lineHeight: 1.5 }}>
                                This phone: permission {pushDevice.permission}, worker {workerName || "not registered"}, {pushDevice.subscribed ? `subscribed via ${pushDevice.host}` : "no working subscription"}
                                {pushDevice.strays ? ` · ${pushDevice.strays} subscription on the app's own worker, which never shows anything` : ""}.
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={fixThisPhone}
                              disabled={pushBusy}
                              style={{ alignSelf: "flex-start", background: wrongWorker ? "linear-gradient(135deg,#f7ce68,#f3c144)" : "transparent", color: wrongWorker ? "#12100d" : "var(--accent)", border: wrongWorker ? "none" : "1px solid var(--border-hover)", borderRadius: "6px", padding: wrongWorker ? "4px 10px" : "3px 8px", fontWeight: 800, fontSize: wrongWorker ? "0.72rem" : "0.68rem", cursor: pushBusy ? "wait" : "pointer" }}
                            >
                              {pushBusy ? "…" : wrongWorker ? "Fix this phone" : "Re-subscribe this phone"}
                            </button>
                            {pushBuild && (
                              <span style={{ fontSize: "0.68rem", color: pushBuild.stale ? "#f0b429" : "var(--muted-foreground)", lineHeight: 1.5 }}>
                                Page build {pushBuild.running || "unknown"}
                                {pushBuild.stale
                                  ? `, but the site is serving ${pushBuild.live}. Reload to load it: the button runs the code this page already has, so it cannot fix anything until the page is reloaded.`
                                  : pushBuild.live
                                    ? " (the build being served now)."
                                    : ". Could not check whether a newer build is being served."}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                      {pushServer && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "2px", fontSize: "0.7rem", color: "var(--muted-foreground)", lineHeight: 1.5 }}>
                          <span>
                            Server: {pushServer.devices === 0
                              ? "no device is subscribed for this account"
                              : `${pushServer.devices} device${pushServer.devices === 1 ? "" : "s"} stored, signing with the ${pushServer.keySource} key`}
                          </span>
                          {(pushServer.subscriptions || []).map((row, index) => (
                            <span key={`push-device-${index}`}>
                              · {describeDevice(row.userAgent)}, added {shortDate(row.createdAt)}, via {row.host}
                              {row.keyMatches === false ? " · subscribed with an older key" : ""}
                            </span>
                          ))}
                        </div>
                      )}
                      {pushTestResult && <span style={{ fontSize: "0.72rem", color: "var(--muted-foreground)", lineHeight: 1.5 }}>{pushTestResult}</span>}
                    </div>
                  )}
                  {pushAvailable && (
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", padding: "8px 10px", marginBottom: "8px", borderRadius: "10px", border: "1px solid var(--border)", background: "var(--background)", fontSize: "0.78rem", color: "var(--muted-foreground)" }}>
                      <span style={{ flex: 1, minWidth: 0 }}>{pushAsk || "Get these on your desktop too."}</span>
                      <button
                        type="button"
                        onClick={allowNotifications}
                        disabled={pushBusy}
                        style={{ background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", border: "none", borderRadius: "6px", padding: "4px 10px", fontWeight: 800, fontSize: "0.74rem", cursor: pushBusy ? "wait" : "pointer" }}
                      >
                        {pushBusy ? "…" : "Allow"}
                      </button>
                    </div>
                  )}
                  <div className="notifications-list">
                    {notifLoading && notifications.length === 0 ? (
                      <div style={{ padding: '8px 4px' }}>
                        <ListRowsSkeleton rows={3} />
                      </div>
                    ) : notifications.length === 0 ? (
                      <div style={{ textAlign: 'center', color: 'var(--muted-foreground)', padding: '20px 0', fontSize: '0.82rem' }}>
                        No notifications yet. Follow players to see their activity here!
                      </div>
                    ) : (
                      notifications.slice(0, 6).map((n) => {
                        const isWinnerNotif = n.type === 'winner' || (n.message && (n.message.includes('CHAMPION CROWNED') || n.message.includes('won the')));
                        const body = notificationBody(n);
                        return (
                          <div
                            key={n._id}
                            className={`notification-item ${n.read ? 'read' : 'unread'} ${isWinnerNotif ? 'winner-notif-row' : ''}`}
                            onClick={() => handleNotifClick(n)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleNotifClick(n); } }}
                          >
                            <div className="notification-icon">
                              {n.actorAvatar ? (
                                <img loading="lazy" decoding="async" src={n.actorAvatar} alt={n.actorName || ''} className="notification-avatar" />
                              ) : (
                                <span className="notification-emoji" aria-hidden="true">{notificationIcon(n.type)}</span>
                              )}
                              {n.actorAvatar && <span className="notification-emoji-badge" aria-hidden="true">{notificationIcon(n.type)}</span>}
                            </div>
                            <div className="notification-content">
                              <div className="notification-title-row">
                                <span className="notification-title">{notificationTitle(n)}</span>
                                {!n.read && <span className="notification-dot" aria-label="Unread" />}
                              </div>
                              {body && <p className="notification-body">{body}</p>}
                              <span className="notification-time">{relativeTime(n.createdAt)}</span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {unreadCount === 0 && notifications.length > 0 && (
                    <div className="notifications-caught-up">✨ You're all caught up!</div>
                  )}
                  <Link to="/notifications" className="notifications-see-all" onClick={() => setShowNotifications(false)}>
                    See all updates
                    {notifTotal > 0 && <span className="notifications-see-all-count">{notifTotal}</span>}
                  </Link>
                </div>
              )}
            </div>

            {/* User menu button */}
            <button className="user-menu-btn" onClick={() => setUserDrawerOpen(true)}>
              {userAvatar && userAvatar !== "null" && userAvatar !== "undefined" ? (
                <img loading="lazy" decoding="async" 
                  src={userAvatar} 
                  alt="Avatar" 
                  className="user-menu-avatar-img" 
                  referrerPolicy="no-referrer" 
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <span className="user-menu-avatar-initials">{getInitials(userName || userEmail)}</span>
              )}
              <span className="user-menu-text">{userName || userEmail.split('@')[0]}</span>
              {userRole === 'president' ? (
                <span className="user-role-badge admin">👑 President</span>
              ) : userRole === 'vice_president' ? (
                <span className="user-role-badge" style={{ background: "rgba(168, 85, 247, 0.2)", color: "#c084fc", border: "1px solid rgba(168, 85, 247, 0.4)" }}>⭐ Vice President</span>
              ) : (userRole === 'admin' || userEmail?.toLowerCase() === 'chesszc@zewailcity.edu.eg') ? (
                <span className="user-role-badge admin">👑 Admin</span>
              ) : (
                userRole && <span className="user-role-badge">{({
                  vice_head_oc: "Vice Head of OC",
                  vice_head_hr: "Vice Head of HR",
                  vice_head_pr: "Vice Head of PR",
                  vice_head_media: "Vice Head of Multimedia",
                  vice_head_trainer: "Vice Head of Training",
                  member_trainer: "Trainer Member"
                })[userRole] || userRole}</span>
              )}
            </button>
          </div>
        ) : (
          /* GUEST VISITOR INTERFACE */
          <>
            {!useCompactNav && (
                <nav className="nav-links" aria-label="Primary navigation">
                  {NAV_ITEMS.map(({ to, label, end, badge }) => (
                    <NavLink
                      key={to}
                      to={to}
                      end={end}
                      className={({ isActive }) => isActive ? "nav-active" : ""}
                    >
                      <span>{label}</span>
                      {badge && <span className="nav-item-badge">{badge}</span>}
                    </NavLink>
                  ))}
                </nav>
            )}
            <div className="guest-header-controls">
              {!isMobile && (
                <div className="auth-buttons">
                  <Link to="/signup">
                    <button className="signup-btn">Sign Up</button>
                  </Link>
                  <button className="login-btn" onClick={() => setShowLoginModal(true)}>Log In</button>
                </div>
              )}
              {useCompactNav && (
              <button
                className="hamburger"
                onClick={toggleSidebar}
                aria-label="Open menu"
                aria-expanded={sidebarOpen}
              >
                <span className={`hamburger-line ${sidebarOpen ? "open" : ""}`} />
                <span className={`hamburger-line ${sidebarOpen ? "open" : ""}`} />
                <span className={`hamburger-line ${sidebarOpen ? "open" : ""}`} />
              </button>
              )}
            </div>
          </>
        )}

      </header>

      {isMobile && (
        <nav className="mobile-bottom-nav" aria-label="Primary navigation">
          <NavLink to="/" end className={({ isActive }) => `mobile-bottom-nav-item ${isActive ? "is-active" : ""}`}>
            <Home size={20} aria-hidden="true" />
            <span>Home</span>
          </NavLink>
          <NavLink to="/community" className={({ isActive }) => `mobile-bottom-nav-item ${isActive ? "is-active" : ""}`}>
            <Users size={20} aria-hidden="true" />
            <span>Community</span>
          </NavLink>
          <NavLink to="/tournaments" className={({ isActive }) => `mobile-bottom-nav-item ${isActive ? "is-active" : ""}`}>
            <Trophy size={20} aria-hidden="true" />
            <span>Tournaments</span>
          </NavLink>
          <NavLink to="/chesshub" className={({ isActive }) => `mobile-bottom-nav-item ${isActive ? "is-active" : ""}`}>
            <Swords size={20} aria-hidden="true" />
            <span>Chess Nights</span>
          </NavLink>
          <button
            type="button"
            className={`mobile-bottom-nav-item ${((isLoggedIn && userDrawerOpen) || (!isLoggedIn && sidebarOpen) || !["/", "/community", "/tournaments"].includes(location.pathname)) ? "is-active" : ""}`}
            onClick={() => isLoggedIn ? setUserDrawerOpen(true) : toggleSidebar()}
            aria-label="Open more navigation links"
            aria-expanded={isLoggedIn ? userDrawerOpen : sidebarOpen}
          >
            <MoreHorizontal size={21} aria-hidden="true" />
            <span>More</span>
          </button>
        </nav>
      )}

      {/* ==============================
          GUEST MOBILE SIDEBAR
      ============================== */}
      {!isLoggedIn && useCompactNav && sidebarOpen && (
        <>
          <div className="mobile-sidebar-overlay" onClick={toggleSidebar} />
          <aside className="mobile-sidebar">
            {/* Sidebar Header */}
            <div className="mobile-sidebar-head">
              <div className="mobile-sidebar-brand">
                <img loading="lazy" decoding="async" src="/Icons/chess-clublogo.png" alt="logo" className="mobile-sidebar-logo" />
                <span>ZC Chess Club</span>
              </div>
              <button className="mobile-sidebar-close" onClick={toggleSidebar} aria-label="Close menu">
                <X size={18} />
              </button>
            </div>

            {/* Nav Links */}
            <nav className="mobile-sidebar-nav">
              {!isMobile && NAV_ITEMS.filter(({ to }) => ["/", "/community", "/tournaments"].includes(to)).map(({ to, label, icon, end }) => (
                <NavLink key={to} to={to} end={end} onClick={toggleSidebar} className={({ isActive }) => `mobile-sidebar-link ${isActive ? "mobile-sidebar-link--active" : ""}`}>
                  <span className="mobile-sidebar-link-icon">{icon}</span><span>{label}</span>
                </NavLink>
              ))}
              <div className="mobile-menu-section-label">Account</div>
              <NavLink to="/profile" onClick={toggleSidebar} className={({ isActive }) => `mobile-sidebar-link ${isActive ? "mobile-sidebar-link--active" : ""}`}>
                <span className="mobile-sidebar-link-icon">👤</span><span>My Profile</span>
              </NavLink>
              <div className="mobile-menu-section-label">Chess Activities</div>
              <NavLink to="/ccl" onClick={toggleSidebar} className={({ isActive }) => `mobile-sidebar-link ${isActive ? "mobile-sidebar-link--active" : ""}`}>
                <span className="mobile-sidebar-link-icon">🎓</span><span>Collegiate League</span>
              </NavLink>
              {NAV_ITEMS.filter(({ to }) => ["/chesshub", "/puzzlechallenge", "/calendar", "/history"].includes(to)).map(({ to, label, icon }) => (
                <NavLink key={to} to={to} onClick={toggleSidebar} className={({ isActive }) => `mobile-sidebar-link ${isActive ? "mobile-sidebar-link--active" : ""}`}>
                  <span className="mobile-sidebar-link-icon">{icon}</span><span>{label === "History" ? "History & Archives" : label === "News" ? "Announcements" : label}</span>
                </NavLink>
              ))}
              <div className="mobile-menu-section-label">Club</div>
              {NAV_ITEMS.filter(({ to }) => ["/clubroles", "/about", "/contact"].includes(to)).map(({ to, label, icon, badge }) => (
                <NavLink key={to} to={to} onClick={toggleSidebar} className={({ isActive }) => `mobile-sidebar-link ${isActive ? "mobile-sidebar-link--active" : ""}`}>
                  <span className="mobile-sidebar-link-icon">{icon}</span><span style={{ flex: 1 }}>{label === "About" ? "About Us" : label === "Contact" ? "Contact Us" : label === "News" ? "Announcements" : label}</span>
                  {badge && <span className="mobile-nav-badge">{badge}</span>}
                </NavLink>
              ))}
            </nav>

            {/* Auth Buttons */}
            <div className="mobile-sidebar-auth">
              <Link to="/signup" onClick={toggleSidebar} className="mobile-auth-signup">
                Sign Up
              </Link>
              <button
                className="mobile-auth-login"
                onClick={() => { setShowLoginModal(true); toggleSidebar(); }}
              >
                Log In
              </button>
            </div>
          </aside>
        </>
      )}

      {/* ==============================
          LOGGED-IN USER DRAWER (right)
      ============================== */}
      {isLoggedIn && userDrawerOpen && (
        <>
          <div className="drawer-overlay" onClick={closeUserDrawer} />
          <aside className="user-drawer">
            {/* Close Button */}
            <button className="close-drawer-btn" onClick={closeUserDrawer} aria-label="Close menu">
              <X size={18} />
            </button>

            {/* User Header */}
            <div className="drawer-header">
              <div className="drawer-avatar-initials" style={userAvatar && userAvatar !== "null" && userAvatar !== "undefined" ? { padding: 0, overflow: 'hidden' } : {}}>
                {userAvatar && userAvatar !== "null" && userAvatar !== "undefined" ? (
                  <img loading="lazy" decoding="async" 
                    src={userAvatar} 
                    alt="Profile" 
                    referrerPolicy="no-referrer" 
                    style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} 
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                ) : (
                  getInitials(userName || userEmail)
                )}
              </div>
              <div className="drawer-user-info">
                <span className="drawer-user-name">{userName || userEmail.split('@')[0]}</span>
                <div className="drawer-sub-badges-row">
                  {(() => {
                    const labels = [];
                    if (Array.isArray(userClubRoles) && userClubRoles.length > 0) {
                      userClubRoles.forEach(cr => {
                        if (cr.position && cr.department) {
                          const deptShort = (cr.department || '')
                            .replace('Tournament Organizing Committee', 'OC')
                            .replace('Human Resources', 'HR')
                            .replace('Public Relations', 'PR')
                            .replace('Multimedia & Design', 'Media')
                            .replace('Training & Masterclasses', 'Training')
                            .replace('Executive High Board', 'High Board')
                            .replace('Trainee Development Pathway', 'Trainee');
                          labels.push(`✨ ${cr.position === 'Member' ? deptShort + ' Member' : cr.position === 'Head' || cr.position === 'Vice Head' ? deptShort + ' ' + cr.position : cr.position} `);
                        }
                      });
                    }
                    if (labels.length === 0 && userRole && userRole !== 'member') {
                      const roleMap = {
                        president: '👑 President',
                        vice_president: '⭐ Vice President',
                        oc: '⚡ Head of OC',
                        vice_head_oc: '⚡ Vice Head of OC',
                        member_oc: '✨ Member of OC',
                        hr: '👥 Head of HR',
                        vice_head_hr: '👥 Vice Head of HR',
                        member_hr: '👥 Member of HR',
                        pr: '📢 Head of PR',
                        vice_head_pr: '📢 Vice Head of PR',
                        member_pr: '📢 Member of PR',
                        media: '🎨 Head of Multimedia',
                        vice_head_media: '🎨 Vice Head of Multimedia',
                        member_media: '🎨 Member of Multimedia',
                        trainer: '🎓 Head of Training',
                        vice_head_trainer: '🎓 Vice Head of Training',
                        member_trainer: '🎓 Trainer Member',
                        trainee: '♟️ Trainee'
                      };
                      labels.push(roleMap[userRole] || userRole);
                    }
                    if (labels.length === 0) labels.push('🎓 ZC Student');
                    return labels.map((l, i) => <span key={i} className="drawer-role-tag">{l}</span>);
                  })()}
                  {activeTacticians > 0 && (
                    <span className="drawer-active-community-badge" title="Active tacticians in campus community">
                      <span className="live-dot-pulse" /> {activeTacticians} Online
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Navigation Links */}
            <nav className="drawer-links">
              <div className="drawer-section-label">Main Destinations</div>

              <Link to="/" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">🏠</span> Home
              </Link>
              <Link to="/community" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/community" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">👥</span>
                <span style={{ flex: 1 }}>Community Hub</span>
                <span className="drawer-live-pill">🟢 Live</span>
              </Link>
              <Link to="/tournaments" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/tournaments" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">🏆</span> Tournaments
              </Link>
              <div className="drawer-section-label">Account</div>
              <Link to="/profile" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/profile" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">👤</span> My Profile
              </Link>
              <Link to="/profile?tab=settings" onClick={closeUserDrawer} className="drawer-link">
                <span className="drawer-link-icon">⚙️</span> Account Settings
              </Link>
              <div className="drawer-section-label">Chess Activities</div>
              <Link to="/chesshub" onClick={closeUserDrawer} className={`drawer-link ${location.pathname.startsWith("/chesshub") ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">⚔️</span> Chess Nights
              </Link>
              <Link to="/puzzlechallenge" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/puzzlechallenge" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">🧩</span> Puzzles
              </Link>
              <Link to="/ccl" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/ccl" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">🎓</span> Collegiate League
              </Link>
              <Link to="/calendar" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/calendar" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">📅</span> Calendar
              </Link>
              <Link to="/history" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/history" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">📜</span> History & Archives
              </Link>
              <div className="drawer-section-label">Club</div>
              <Link to="/clubroles" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/clubroles" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">✨</span>
                <span style={{ flex: 1 }}>Club Roles</span>
                <span className="drawer-recruitment-pill">🔥 Hiring</span>
              </Link>
              <Link to="/about" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/about" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">ℹ️</span> About Us
              </Link>
              <Link to="/contact" onClick={closeUserDrawer} className={`drawer-link ${location.pathname === "/contact" ? "drawer-link--active" : ""}`}>
                <span className="drawer-link-icon">📬</span> Contact Us
              </Link>

              {/* Management section: every link below comes from the shared capability table
                  in utils/capabilities.js, so the drawer cannot offer a section the server
                  will refuse. */}
              {managementLinks.length > 0 && (
                <>
                  <div className="drawer-section-label" style={{ marginTop: "12px" }}>Management</div>
                  <Link to="/admin" className="drawer-link drawer-link--sub" onClick={closeUserDrawer}>
                    <span className="drawer-link-icon">📊</span> Admin Dashboard
                  </Link>
                  {managementLinks.map((section) => (
                    <Link
                      key={section.id}
                      to={section.to}
                      className="drawer-link drawer-link--sub"
                      onClick={closeUserDrawer}
                    >
                      <span className="drawer-link-icon">{section.icon}</span> {section.label}
                    </Link>
                  ))}
                </>
              )}
            </nav>

            {/* Footer: Logout */}
            <div className="drawer-footer">
              <div className="drawer-section-label">Account Actions</div>
              <button className="logout-btn-drawer" onClick={handleHeaderLogout}>
                <span>🚪</span> Log Out
              </button>
            </div>
          </aside>
        </>
      )}

      {idleWarning && isLoggedIn && (
        <div role="status" className="session-ended-banner">
          Still there? You will be signed out in a minute or two. Any click, key or scroll keeps you signed in.
        </div>
      )}

      {showLoginModal && (
        <>
          {sessionMessage && (
            <div role="status" className="session-ended-banner">{sessionMessage}</div>
          )}
          <LoginModal onClose={() => { setShowLoginModal(false); setSessionMessage(""); }} />
        </>
      )}

      {/* Global Floating Winner Announcement Banner */}
      <GlobalWinnerAlert notifications={notifications} />

      {/* Champion Celebration Modal triggered from notifications */}
      {winnerCelebrationData && !winnerCelebrationData.podiumPending && (
        <WinnerCelebrationModal
          isOpen={!!winnerCelebrationData}
          onClose={() => setWinnerCelebrationData(null)}
          tournamentTitle={winnerCelebrationData.tournamentTitle}
          tournamentType={winnerCelebrationData.tournamentType}
          winner={winnerCelebrationData.winner}
          runnerUp={winnerCelebrationData.runnerUp}
          thirdPlace={winnerCelebrationData.thirdPlace}
          customAvatars={winnerCelebrationData.customAvatars}
          onViewBracketOrStandings={() => {
            if (winnerCelebrationData.link) {
              handleNavigateToDestination(winnerCelebrationData.link);
            }
          }}
        />
      )}
    </>
  );
};

export default Header;
