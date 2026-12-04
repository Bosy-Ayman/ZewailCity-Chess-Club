import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { 
  Users, Search, Swords, UserPlus, UserCheck, ExternalLink, 
  Crown, Heart, Send, X, CheckCircle2, Copy, Check, 
  Mail, Sparkles, User
} from "lucide-react";
import { safeFetchJson } from "../utils/api";
import { useSWRData } from "../utils/swrCache";
import { withAuthHeader } from "../utils/authHeaders";
import { CommunityMemberGridSkeleton } from "../components/Skeleton";
import LazyImage from "../components/LazyImage";
import DataErrorBanner from "../components/DataErrorBanner";
import "./Community.css";
import "./HomePage.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const DEFAULT_AVATARS = {
  "Bosy Ayman": "/Icons/bosy.png",
  "Omar Ezz": "/Icons/omar.png",
  "Youssef Tarek": "/Icons/youssef.png",
  "ZC Chess Club Admin": "/Icons/unknown.png"
};

const getPlayerAvatarUrl = (name, customAvatars = {}) => {
  if (customAvatars[name]) return customAvatars[name];
  if (DEFAULT_AVATARS[name]) return DEFAULT_AVATARS[name];
  return "/Icons/unknown.png";
};

const Community = () => {
  const [users, setUsers] = useState([]);
  const [filteredUsers, setFilteredUsers] = useState([]);
  const [customAvatars, setCustomAvatars] = useState({});
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("all"); // 'all' | 'champions' | 'officers' | 'following' | 'active'
  const [sortBy, setSortBy] = useState("rating"); // 'rating' | 'cheers' | 'name'
  const [avatarsReady, setAvatarsReady] = useState(false);

  // Social & Auth State
  const loggedInEmail = localStorage.getItem("adminEmail") || localStorage.getItem("userEmail") || "";
  const isSignedIn = Boolean(localStorage.getItem("adminToken") && loggedInEmail);
  const userRole = localStorage.getItem("userRole") || "member";
  const isAdmin = userRole === "admin" || (loggedInEmail && loggedInEmail.toLowerCase() === "chesszc@zewailcity.edu.eg");

  useEffect(() => {
    if (!isSignedIn) {
      window.location.replace("/?login=true");
    }
  }, [isSignedIn]);
  
  const [myProfile, setMyProfile] = useState(null);
  const [followingMap, setFollowingMap] = useState({});
  const [cheersMap, setCheersMap] = useState({});
  const [cheerBursts, setCheerBursts] = useState({});
  const [copiedEmail, setCopiedEmail] = useState(null);
  const [warningSummary, setWarningSummary] = useState({ isStaff: false, warningCounts: {}, canModerateIds: [] });

  // Challenge Modal State
  const [challengeModalOpen, setChallengeModalOpen] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [challengeTimeControl, setChallengeTimeControl] = useState("3+2 Blitz");
  const [challengeLocation, setChallengeLocation] = useState("Academic Building Lounge");
  const [challengeMessage, setChallengeMessage] = useState("");
  const [challengeSuccess, setChallengeSuccess] = useState("");
  const [isDispatching, setIsDispatching] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Profile Preview Modal
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileModalUser, setProfileModalUser] = useState(null);
  const [modalCheered, setModalCheered] = useState(false);


  // Fetch registered users & my profile in parallel with SWR caching
  const communityCacheKey = `community:${loggedInEmail ? loggedInEmail.toLowerCase() : "guest"}`;
  const {
    data: communityData,
    error: communityError,
    isLoading,
    isValidating: communityValidating,
    retry: retryCommunity,
  } = useSWRData(
    communityCacheKey,
    async () => {
      const [uList, myData] = await Promise.all([
        safeFetchJson(`${API_BASE}/api/users`, { headers: withAuthHeader() }),
        loggedInEmail
          ? safeFetchJson(`${API_BASE}/api/profile?me=1`, { headers: withAuthHeader() }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!Array.isArray(uList)) {
        throw new Error("Unable to load the community directory.");
      }
      return { users: uList, myProfile: myData };
    },
    { staleTimeMs: 30000, enabled: isSignedIn }
  );

  useEffect(() => {
    if (!communityData) return;
    const validUsers = (communityData.users || []).filter((u) => u._id);
    setUsers(validUsers);
    const cMap = {};
    validUsers.forEach((u) => {
      const count = u.cheers || 0;
      if (u.name) {
        cMap[u.name] = count;
        cMap[u.name.trim()] = count;
      }
    });
    setCheersMap(cMap);

    if (communityData.myProfile) {
      setMyProfile(communityData.myProfile);
    }
    if (loggedInEmail) {
      const fMap = {};
      validUsers.forEach((user) => {
        if (user.isFollowing) fMap[user._id] = true;
      });
      setFollowingMap(fMap);
    }
  }, [communityData, loggedInEmail]);

  // Load avatars after main community roster has rendered
  useEffect(() => {
    if (isLoading) return undefined;
    const timer = window.setTimeout(() => setAvatarsReady(true), 60);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  const { data: avatarPayload } = useSWRData(
    avatarsReady ? "players_avatars" : null,
    () => safeFetchJson(`${API_BASE}/api/players/avatars`),
    { staleTimeMs: 60000, enabled: avatarsReady }
  );

  useEffect(() => {
    if (avatarPayload?.avatars) {
      setCustomAvatars(avatarPayload.avatars);
    }
  }, [avatarPayload]);

  useEffect(() => {
    if (!isSignedIn) return;
    safeFetchJson(`${API_BASE}/api/staff/warnings-summary`, { headers: withAuthHeader() })
      .then((res) => {
        if (res && res.isStaff) {
          setWarningSummary({
            isStaff: true,
            warningCounts: res.warningCounts || {},
            canModerateIds: res.canModerateIds || [],
          });
        }
      })
      .catch(() => {});
  }, [isSignedIn]);

  // Filter & Search Logic
  useEffect(() => {
    let result = [...users];

    // Search query filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(u => 
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.major && u.major.toLowerCase().includes(q)) ||
        (u.chessTitle && u.chessTitle.toLowerCase().includes(q)) ||
        (u.favOpening && u.favOpening.toLowerCase().includes(q))
      );
    }

    // Category filter
    if (activeFilter === "champions") {
      result = result.filter(u => {
        const top = Math.max(u.fideRating || 0, u.chessComRating || 0, u.lichessRating || 0);
        const isHistorical = ["abdelrahman mohamed", "abdelwahab hamdi", "mohamed eslam", "omar tarek", "youssef ghanem", "ahmed hassan", "bosy ayman", "poussy ayman", "omar ezz"].some(champ => (u.name || "").toLowerCase().includes(champ));
        return (
          u.isChampion ||
          (u.chessTitle && u.chessTitle.trim().length > 0) ||
          (u.bio && (u.bio.toLowerCase().includes("champion") || u.bio.toLowerCase().includes("1st place") || u.bio.toLowerCase().includes("gold"))) ||
          top >= 1500 ||
          u.role === "president" ||
          u.role === "vice_president" ||
          isHistorical
        );
      });
    } else if (activeFilter === "officers") {
      result = result.filter(u => ["president", "vice_president", "admin", "oc", "hr", "pr", "media", "trainer"].includes(u.role) || (Array.isArray(u.clubRoles) && u.clubRoles.length > 0));
    } else if (activeFilter === "following") {
      result = result.filter(u => followingMap[u._id]);
    } else if (activeFilter === "followers") {
      result = result.filter(u => u.followsViewer);
    } else if (activeFilter === "active") {
      result = result.filter(u => (u.fideRating || 0) > 0 || (u.chessComRating || 0) > 0 || (u.lichessRating || 0) > 0);
    }

    // Sort
    if (sortBy === "rating") {
      result = result.sort((a, b) => {
        const ra = Math.max(a.fideRating || 0, a.chessComRating || 0, a.lichessRating || 0);
        const rb = Math.max(b.fideRating || 0, b.chessComRating || 0, b.lichessRating || 0);
        return rb - ra;
      });
    } else if (sortBy === "cheers") {
      result = result.sort((a, b) => (b.cheers || 0) - (a.cheers || 0));
    } else if (sortBy === "name") {
      result = result.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    }

    setFilteredUsers(result);
  }, [users, searchQuery, activeFilter, followingMap, myProfile, loggedInEmail, sortBy]);

  // Social Actions
  const handleFollowToggle = async (targetUser, e) => {
    e.stopPropagation();
    if (!loggedInEmail) {
      alert("Please log in with your Zewail City Google account to follow members!");
      window.location.href = "/?login=true";
      return;
    }

    const cleanTarget = String(targetUser?._id || '');
    if (!cleanTarget) return;
    const isCurrentlyFollowing = !!followingMap[cleanTarget];

    // Optimistic UI update
    setFollowingMap(prev => ({
      ...prev,
      [cleanTarget]: !isCurrentlyFollowing
    }));

    try {
      const res = await safeFetchJson(`${API_BASE}/api/users/follow`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ targetUserId: cleanTarget })
      });

      if (res.success) {
        setFollowingMap(prev => ({ ...prev, [cleanTarget]: res.isFollowing }));
        // Update user followers count in local state
        setUsers(prev => prev.map(u => {
          if (u._id === cleanTarget) {
            return { ...u, followersCount: res.followersCount, isFollowing: res.isFollowing };
          }
          return u;
        }));
      }
    } catch (err) {
      // Revert optimistic update
      setFollowingMap(prev => ({ ...prev, [cleanTarget]: isCurrentlyFollowing }));
      alert("Follow update failed: " + err.message);
    }
  };

  const handleQuickCheer = async (member, e) => {
    if (e) e.stopPropagation();
    const name = member.name;
    const email = member.email;
    const cleanEmail = email ? email.toLowerCase() : "";
    // Optimistic update
    setCheersMap(prev => ({
      ...prev,
      ...(name ? { [name]: (prev[name] || 0) + 1, [name.trim()]: (prev[name.trim()] || 0) + 1 } : {}),
      ...(cleanEmail ? { [cleanEmail]: (prev[cleanEmail] || 0) + 1 } : {})
    }));
    if (name) {
      setCheerBursts(prev => ({ ...prev, [name]: true }));
      setTimeout(() => { setCheerBursts(prev => ({ ...prev, [name]: false })); }, 1200);
    }
    // Persist to server
    if (email || name) {
      try {
        const res = await fetch(`${API_BASE}/api/users/cheer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUserId: member._id,
            targetName: name || '',
            cheererName: localStorage.getItem('userName') || ''
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.cheers === 'number') {
            setCheersMap(prev => ({
              ...prev,
              ...(name ? { [name]: data.cheers, [name.trim()]: data.cheers } : {}),
              ...(cleanEmail ? { [cleanEmail]: data.cheers } : {})
            }));
          }
        }
      } catch (err) {
        console.warn('Cheer sync failed:', err.message);
      }
    }
  };

  const [modalChallengeSent, setModalChallengeSent] = useState(false);

  const handleOpenProfileModal = (member, e) => {
    if (e) e.stopPropagation();
    setProfileModalUser(member);
    setProfileModalOpen(true);
    setModalCheered(false);
    setModalChallengeSent(false);
  };

  const handleCloseProfileModal = () => {
    setProfileModalOpen(false);
    setProfileModalUser(null);
    setModalChallengeSent(false);
  };

  const handleModalCheer = async () => {
    if (!profileModalUser) return;
    await handleQuickCheer(profileModalUser, null);
    setModalCheered(true);
    setTimeout(() => setModalCheered(false), 2000);
  };

  const handleSendModalChallenge = async (e) => {
    e.preventDefault();
    if (!profileModalUser?._id) return;
    if (!loggedInEmail) {
      alert("Please log in with your Zewail City Google account to challenge members!");
      window.location.href = "/?login=true";
      return;
    }
    setModalChallengeSent(true);
    try {
      await safeFetchJson(`${API_BASE}/api/challenges`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          fromName: localStorage.getItem("userName") || (loggedInEmail ? loggedInEmail.split("@")[0] : "Campus Member"),
          targetUserId: profileModalUser._id,
          timeControl: challengeTimeControl,
          location: challengeLocation,
          message: `Challenge dispatched from Community Directory for a ${challengeTimeControl} match at ${challengeLocation}.`
        })
      });
    } catch (err) {
      console.warn("Could not record modal challenge:", err.message);
    }
  };

  const handleCopyEmail = (email, e) => {
    e.stopPropagation();
    navigator.clipboard.writeText(email);
    setCopiedEmail(email);
    setTimeout(() => setCopiedEmail(null), 2500);
  };

  const handleOpenChallengeModal = (player, e) => {
    if (e) e.stopPropagation();
    if (!loggedInEmail) {
      alert("Please log in with your Zewail City Google account to challenge members!");
      window.location.href = "/?login=true";
      return;
    }
    setSelectedPlayer(player);
    setChallengeSuccess("");
    setChallengeMessage("");
    setChallengeModalOpen(true);
  };

  const handleSendChallenge = async (e) => {
    e.preventDefault();
    if (!selectedPlayer || !loggedInEmail) return;

    setIsDispatching(true);
    try {
      const res = await safeFetchJson(`${API_BASE}/api/challenges`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          fromName: localStorage.getItem("userName") || loggedInEmail.split("@")[0],
          targetUserId: selectedPlayer._id,
          timeControl: challengeTimeControl,
          location: challengeLocation,
          message: challengeMessage || `Challenge for a ${challengeTimeControl} match at ${challengeLocation}.`
        })
      });

      setChallengeSuccess(res.message || "Duel challenge dispatched successfully!");
      setTimeout(() => {
        setChallengeModalOpen(false);
        setChallengeSuccess("");
      }, 2000);
    } catch (err) {
      alert("Error sending challenge: " + err.message);
    } finally {
      setIsDispatching(false);
    }
  };

  const handleCopyInviteText = (targetPlayer) => {
    const sender = localStorage.getItem("userName") || (loggedInEmail ? loggedInEmail.split("@")[0] : "A member");
    const target = targetPlayer ? targetPlayer.name : "tactician";
    const inviteText = `⚔️ Hey ${target}! I challenge you to a ${challengeTimeControl} chess match at ${challengeLocation}. Ready to play? — ${sender} (ZC Chess Club)`;
    navigator.clipboard.writeText(inviteText);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2500);
  };

  if (!isSignedIn) {
    return null;
  }

  return (
    <div className="community-page">
      <Header />

      <main className="community-main">
        {/* Page Hero Header */}
        <section className="community-hero-section">
          <div className="community-hero-badge">
            <Users size={15} />
            <span>ZC Chess Club Network</span>
          </div>
          <h1 className="community-hero-title site-page-title">ZC Chess Club Community</h1>
          <p className="community-hero-subtitle">
            Connect with your fellow campus chess players, follow peers, challenge members to 1-on-1 matches, and celebrate our university champions!
          </p>
        </section>

        {/* Logged-In User Social Bar */}
        {loggedInEmail && myProfile && (
          <section className="user-social-bar glass-panel">
            <div className="user-social-left">
              <div 
                className="user-social-avatar" 
                style={{ backgroundImage: `url("${myProfile.profileImage || '/Icons/unknown.png'}")` }}
              />
              <div className="user-social-info">
                <div className="user-social-name-row">
                  <h3>{myProfile.name || loggedInEmail.split('@')[0]}</h3>
                  <span className="user-self-pill">You</span>
                  {myProfile.chessTitle && (
                    <span className="user-title-pill"><Crown size={12} /> {myProfile.chessTitle}</span>
                  )}
                </div>
                <span className="user-social-email">{loggedInEmail}</span>
              </div>
            </div>

            <div className="user-social-stats">
              <button 
                type="button"
                className={`social-stat-item interactive ${activeFilter === 'followers' ? 'active' : ''}`}
                onClick={() => setActiveFilter(activeFilter === 'followers' ? 'all' : 'followers')}
                title="Filter directory to members who followed you"
              >
                <span className="stat-num">{myProfile.followers?.length || 0}</span>
                <span className="stat-lbl">Followers</span>
              </button>
              <div className="social-stat-divider" />
              <button 
                type="button"
                className={`social-stat-item interactive ${activeFilter === 'following' ? 'active' : ''}`}
                onClick={() => setActiveFilter(activeFilter === 'following' ? 'all' : 'following')}
                title="Filter directory to members you follow"
              >
                <span className="stat-num">{myProfile.followingCount || 0}</span>
                <span className="stat-lbl">Following</span>
              </button>
              <div className="social-stat-divider" />
              <div className="social-stat-item">
                <span className="stat-num gold">{myProfile.fideRating || myProfile.chessComRating || "1500"}</span>
                <span className="stat-lbl">Peak Elo</span>
              </div>
            </div>

            <div className="user-social-actions">
              <Link to="/profile" className="btn-social-profile">
                <User size={15} />
                <span>My Profile &amp; Challenges</span>
              </Link>
            </div>
          </section>
        )}

        {/* Search & Filter Controls */}
        <section className="community-controls-section">
          <div className="search-input-wrapper">
            <Search size={18} className="search-icon" />
            <input 
              type="text"
              placeholder="Search members by name, major, title, opening, or rating..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="community-search-input"
            />
            {searchQuery && (
              <button className="search-clear-btn" onClick={() => setSearchQuery("")}>
                <X size={16} />
              </button>
            )}
          </div>

          {/* Desktop Filter Tabs */}
          <div className="community-filter-tabs community-filter-tabs-desktop">
            <button 
              className={`filter-tab-btn ${activeFilter === "all" ? "active" : ""}`}
              onClick={() => setActiveFilter("all")}
            >
              All Members ({users.length})
            </button>
            <button 
              className={`filter-tab-btn ${activeFilter === "champions" ? "active" : ""}`}
              onClick={() => setActiveFilter("champions")}
            >
              🏆 Campus Champions ({users.filter(u => {
                const top = Math.max(u.fideRating || 0, u.chessComRating || 0, u.lichessRating || 0);
                const isHist = ["abdelrahman mohamed", "abdelwahab hamdi", "mohamed eslam", "omar tarek", "youssef ghanem", "ahmed hassan", "bosy ayman", "poussy ayman", "omar ezz"].some(c => (u.name || "").toLowerCase().includes(c));
                return u.isChampion || (u.chessTitle && u.chessTitle.trim().length > 0) || (u.bio && (u.bio.toLowerCase().includes("champion") || u.bio.toLowerCase().includes("1st place") || u.bio.toLowerCase().includes("gold"))) || top >= 1500 || u.role === "president" || u.role === "vice_president" || isHist;
              }).length})
            </button>
            <button 
              className={`filter-tab-btn ${activeFilter === "officers" ? "active" : ""}`}
              onClick={() => setActiveFilter("officers")}
            >
              👑 Club Leadership ({users.filter(u => ["president", "vice_president", "admin", "oc", "hr", "pr", "media", "trainer"].includes(u.role) || (Array.isArray(u.clubRoles) && u.clubRoles.length > 0)).length})
            </button>
            {loggedInEmail && (
              <>
                <button 
                  className={`filter-tab-btn ${activeFilter === "followers" ? "active" : ""}`}
                  onClick={() => setActiveFilter("followers")}
                  title="Show members who followed you"
                >
                  🌟 Followed Me ({myProfile?.followersCount || 0})
                </button>
                <button 
                  className={`filter-tab-btn ${activeFilter === "following" ? "active" : ""}`}
                  onClick={() => setActiveFilter("following")}
                  title="Show members you follow"
                >
                  👥 Following ({Object.values(followingMap).filter(Boolean).length})
                </button>
              </>
            )}
            <button 
              className={`filter-tab-btn ${activeFilter === "active" ? "active" : ""}`}
              onClick={() => setActiveFilter("active")}
            >
              ⚡ Rated Contenders ({users.filter(u => (u.fideRating || 0) > 0 || (u.chessComRating || 0) > 0 || (u.lichessRating || 0) > 0).length})
            </button>
          </div>

          {/* Mobile Filter Select */}
          <div className="community-filter-mobile-select">
            <select
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value)}
              aria-label="Filter community members"
            >
              <option value="all">All Members ({users.length})</option>
              <option value="champions">🏆 Campus Champions ({users.filter(u => {
                const top = Math.max(u.fideRating || 0, u.chessComRating || 0, u.lichessRating || 0);
                const isHist = ["abdelrahman mohamed", "abdelwahab hamdi", "mohamed eslam", "omar tarek", "youssef ghanem", "ahmed hassan", "bosy ayman", "poussy ayman", "omar ezz"].some(c => (u.name || "").toLowerCase().includes(c));
                return u.isChampion || (u.chessTitle && u.chessTitle.trim().length > 0) || (u.bio && (u.bio.toLowerCase().includes("champion") || u.bio.toLowerCase().includes("1st place") || u.bio.toLowerCase().includes("gold"))) || top >= 1500 || u.role === "president" || u.role === "vice_president" || isHist;
              }).length})</option>
              <option value="officers">👑 Club Leadership ({users.filter(u => ["president", "vice_president", "admin", "oc", "hr", "pr", "media", "trainer"].includes(u.role) || (Array.isArray(u.clubRoles) && u.clubRoles.length > 0)).length})</option>
              {loggedInEmail && (
                <>
                  <option value="followers">🌟 Followed Me ({myProfile?.followersCount || 0})</option>
                  <option value="following">👥 Following ({Object.values(followingMap).filter(Boolean).length})</option>
                </>
              )}
              <option value="active">⚡ Rated Contenders ({users.filter(u => (u.fideRating || 0) > 0 || (u.chessComRating || 0) > 0 || (u.lichessRating || 0) > 0).length})</option>
            </select>
          </div>
        </section>

        {/* 👑 Club Leadership & Roles Recruitment Callout */}
        <div className="community-recruitment-strip">
          <div className="community-recruitment-pill glass-panel">
            <div className="recruitment-pill-left">
              <span className="pill-star-badge">✨</span>
              <div className="pill-text-wrap">
                <span className="pill-title">Aspiring to join Club Leadership or the Organizing Committee?</span>
                <span className="pill-sub">Applications are open for OC Arbiters, PR, Media, HR, &amp; Trainers. Earn certified leadership credentials.</span>
              </div>
            </div>
            <a href="/clubroles" className="btn-recruitment-pill">
              <span>Explore Roles &amp; Apply</span>
              <span className="btn-arrow">➔</span>
            </a>
          </div>
        </div>

        {/* Spotlight Leaders & Cheered Banner (Podium Bar) */}
        <section className="community-spotlight-section">
          <div className="community-spotlight-container">
            {/* Top Rated Spotlight */}
            <div className="community-spotlight-card spotlight-gold">
              <div className="spotlight-card-header">
                <div className="spotlight-header-title">
                  <span className="spotlight-icon">🏅</span>
                  <div>
                    <h3 className="spotlight-title">Top Rated Contenders</h3>
                    <span className="spotlight-sub">Highest Elo on campus</span>
                  </div>
                </div>
              </div>
              <div className="spotlight-entries-row">
                {[...users]
                  .filter(u => Math.max(u.fideRating || 0, u.chessComRating || 0, u.lichessRating || 0) > 0)
                  .sort((a, b) => {
                    const ra = Math.max(a.fideRating || 0, a.chessComRating || 0, a.lichessRating || 0);
                    const rb = Math.max(b.fideRating || 0, b.chessComRating || 0, b.lichessRating || 0);
                    return rb - ra;
                  })
                  .slice(0, 4)
                  .map((member, idx) => {
                    const rating = Math.max(member.fideRating || 0, member.chessComRating || 0, member.lichessRating || 0);
                    const avatar = member.profileImage || getPlayerAvatarUrl(member.name, customAvatars);
                    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
                    return (
                      <div 
                        key={member.email || idx} 
                        className="spotlight-entry-pill"
                        onClick={(e) => handleOpenProfileModal(member, e)}
                        title={`View ${member.name}'s profile`}
                      >
                        <span className="spotlight-rank">{medal}</span>
                        <img
                          src={avatar}
                          alt={member.name}
                          className="spotlight-avatar"
                          onError={e => { e.target.src = '/Icons/unknown.png'; }}
                        />
                        <div className="spotlight-entry-text">
                          <span className="spotlight-name">{member.name || 'Member'}</span>
                          <span className="spotlight-stat gold">{rating} Elo</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Most Cheered Spotlight */}
            <div className="community-spotlight-card spotlight-rose">
              <div className="spotlight-card-header">
                <div className="spotlight-header-title">
                  <span className="spotlight-icon">❤️</span>
                  <div>
                    <h3 className="spotlight-title">Most Cheered Tacticians</h3>
                    <span className="spotlight-sub">Fan favorites & peers</span>
                  </div>
                </div>
              </div>
              <div className="spotlight-entries-row">
                {[...users]
                  .sort((a, b) => (b.cheers || 0) - (a.cheers || 0))
                  .slice(0, 4)
                  .map((member, idx) => {
                    const avatar = member.profileImage || getPlayerAvatarUrl(member.name, customAvatars);
                    return (
                      <div 
                        key={(member.email || idx) + '-cheer'} 
                        className="spotlight-entry-pill"
                        onClick={(e) => handleOpenProfileModal(member, e)}
                        title={`View ${member.name}'s profile`}
                      >
                        <span className="spotlight-rank rank-rose">#{idx + 1}</span>
                        <img
                          src={avatar}
                          alt={member.name}
                          className="spotlight-avatar"
                          onError={e => { e.target.src = '/Icons/unknown.png'; }}
                        />
                        <div className="spotlight-entry-text">
                          <span className="spotlight-name">{member.name || 'Member'}</span>
                          <span className="spotlight-stat rose">❤️ {member.cheers || 0}</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        </section>

        {/* Member Grid Section */}
        <section className="community-grid-section">
          <div className="community-grid-main">

              {/* Sort Controls */}
              <div className="community-sort-bar">
                <span className="sort-label">Sort by:</span>
                {[
                  { key: 'rating', label: '📊 Rating' },
                  { key: 'cheers', label: '❤️ Cheers' },
                  { key: 'name', label: '🔤 Name' },
                ].map(opt => (
                  <button
                    key={opt.key}
                    className={`sort-btn ${sortBy === opt.key ? 'active' : ''}`}
                    onClick={() => setSortBy(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
                <span className="sort-count">{filteredUsers.length} member{filteredUsers.length !== 1 ? 's' : ''}</span>
              </div>

              {communityError && (
                <DataErrorBanner
                  message={communityError.message}
                  hasCachedData={users.length > 0}
                  onRetry={retryCommunity}
                  isRetrying={communityValidating}
                />
              )}

              {(isLoading || (communityData?.users?.length > 0 && users.length === 0) || (users.length > 0 && filteredUsers.length === 0 && !searchQuery.trim() && activeFilter === "all")) ? (
                <CommunityMemberGridSkeleton count={6} />
              ) : filteredUsers.length > 0 ? (
                <div className="community-members-grid">
              {filteredUsers.map((member, idx) => {
                const isSelf = Boolean(member.isSelf);
                const isFollowing = followingMap[member._id] ?? member.isFollowing;
                const fideRating = member.fideRating || 0;
                const chessComRating = member.chessComRating || 0;
                const lichessRating = member.lichessRating || 0;
                const avatar = member.profileImage || getPlayerAvatarUrl(member.name, customAvatars);

                // Check mutual and follows-me relationships
                const memberFollowsMe = Boolean(loggedInEmail && !isSelf && member.followsViewer);
                const meFollowsMember = isFollowing;
                const isMutual = memberFollowsMe && meFollowsMember;

                return (
                  <div 
                    key={member._id || idx}
                    className={`community-member-card glass-panel ${isSelf ? "is-self-card" : ""}`}
                    onClick={() => !isSelf && handleOpenProfileModal(member, null)}
                    style={{ cursor: isSelf ? "default" : "pointer" }}
                  >
                    {/* Top Identity Row */}
                    <div className="member-card-header">
                      <div className="member-avatar-box">
                        <LazyImage 
                          src={avatar} 
                          alt={member.name}
                          width={64}
                          height={64}
                          circle
                          className="member-avatar-img"
                        />
                      </div>

                      <div className="member-header-meta">
                        {isSelf ? (
                          <span className="member-badge-self">
                            <Sparkles size={11} /> You
                          </span>
                        ) : isMutual ? (
                          <span className="member-badge-mutual" title="You both follow each other">
                            🤝 Mutual
                          </span>
                        ) : memberFollowsMe ? (
                          <span className="member-badge-follows-you" title="This tactician follows you">
                            Follows You
                          </span>
                        ) : null}

                        {member.role === "president" ? (
                          <span className="member-badge-president" title="Club President">
                            👑 President
                          </span>
                        ) : member.role === "vice_president" ? (
                          <span className="member-badge-vp" title="Vice President">
                            ⭐ Vice President
                          </span>
                        ) : member.role === "admin" ? (
                          <span className="member-badge-admin" title="High Board Executive">
                            👑 High Board
                          </span>
                        ) : member.role === "oc" ? (
                          <span className="member-badge-oc" title="Organizing Committee Head">
                            🏆 OC Head
                          </span>
                        ) : member.role === "vice_head_oc" ? (
                          <span className="member-badge-oc" title="Organizing Committee Vice Head">
                            ⭐ OC Vice Head
                          </span>
                        ) : member.role === "hr" ? (
                          <span className="member-badge-hr" title="Human Resources Head">
                            🤝 HR Head
                          </span>
                        ) : member.role === "vice_head_hr" ? (
                          <span className="member-badge-hr" title="Human Resources Vice Head">
                            ⭐ HR Vice Head
                          </span>
                        ) : member.role === "pr" ? (
                          <span className="member-badge-pr" title="Public Relations Head">
                            📢 PR Head
                          </span>
                        ) : member.role === "vice_head_pr" ? (
                          <span className="member-badge-pr" title="Public Relations Vice Head">
                            ⭐ PR Vice Head
                          </span>
                        ) : member.role === "media" ? (
                          <span className="member-badge-media" title="Multimedia & Design Head">
                            🎨 Media Head
                          </span>
                        ) : member.role === "vice_head_media" ? (
                          <span className="member-badge-media" title="Multimedia & Design Vice Head">
                            ⭐ Media Vice Head
                          </span>
                        ) : member.role === "trainer" ? (
                          <span className="member-badge-trainer" title="Head Trainer">
                            ♟️ Trainer
                          </span>
                        ) : member.role === "vice_head_trainer" || member.role === "member_trainer" ? (
                          <span className="member-badge-trainer" title={member.role === "vice_head_trainer" ? "Training & Masterclasses Vice Head" : "Trainer Member"}>
                            🎓 {member.role === "vice_head_trainer" ? "Training Vice Head" : "Trainer Member"}
                          </span>
                        ) : member.role === "trainee" ? (
                          <span className="member-badge-trainee" title="Dedicated Trainee">
                            🎯 Trainee
                          </span>
                        ) : member.role === "officer" ? (
                          <span className="member-badge-officer" title="Club Officer">
                            ⚡ Officer
                          </span>
                        ) : member.chessTitle ? (
                          <span className="member-badge-title">
                            <Crown size={11} /> {member.chessTitle}
                          </span>
                        ) : (
                          <span className="member-badge-standard">
                            🎓 ZC Student
                          </span>
                        )}

                        {member.isChampion && (
                          <span 
                            className="member-badge-champion" 
                            title={`Official Tournament Champion: ${Array.isArray(member.wonTournaments) && member.wonTournaments.length > 0 ? member.wonTournaments.join(', ') : 'Club Tournament Winner'}`}
                          >
                            🏆 Champion
                          </span>
                        )}

                        {member.email && (
                          <span 
                            className="member-email-copy-chip" 
                            onClick={(e) => handleCopyEmail(member.email, e)}
                            title={`Click to copy ${member.email}`}
                          >
                            <Mail size={11} />
                            <span>{member.email.split('@')[0]}</span>
                            {copiedEmail === member.email ? <Check size={10} className="copy-ok" /> : <Copy size={10} />}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Member Details */}
                    <div className="member-card-body">
                      <div className="member-name-row">
                        <h3 className="member-name">
                          {member.name || 'Tactician'}
                        </h3>
                        {warningSummary.isStaff && !isSelf && (warningSummary.canModerateIds || []).includes(String(member._id)) && (
                          <Link
                            to={`/member-reviews/${member._id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="member-admin-chip"
                            style={{
                              background: (warningSummary.warningCounts[String(member._id)] || 0) > 0
                                ? "rgba(239, 68, 68, 0.16)"
                                : "rgba(243, 193, 68, 0.14)",
                              color: (warningSummary.warningCounts[String(member._id)] || 0) > 0 ? "#fca5a5" : "#f3c144",
                              borderColor: (warningSummary.warningCounts[String(member._id)] || 0) > 0
                                ? "rgba(239, 68, 68, 0.35)"
                                : "rgba(243, 193, 68, 0.3)"
                            }}
                            title="Open Member Feedback & Warnings"
                          >
                            ⚠ Warnings: {warningSummary.warningCounts[String(member._id)] || 0}
                          </Link>
                        )}
                        {isAdmin && !isSelf && (
                          <Link 
                            to={`/profile?name=${encodeURIComponent(member.name || '')}`}
                            className="member-admin-chip"
                            title="Administrator Dossier View"
                          >
                            <Crown size={11} /> Admin
                          </Link>
                        )}
                      </div>

                      <p className="member-subtitle">
                        {member.major 
                          ? `${member.major}${member.batch ? ` • Class of ${member.batch}` : ''}` 
                          : (member.bio ? member.bio : "Zewailian Chess Tactician")}
                      </p>

                      {Array.isArray(member.clubRoles) && member.clubRoles.length > 0 && (
                        <div className="member-club-roles-row">
                          {member.clubRoles.map((cr, cIdx) => (
                            <span key={cIdx} className="member-club-role-chip" title={`${cr.position} of ${cr.department}`}>
                              {cr.position === "President" || cr.position === "Head" ? "👑" : cr.position === "Vice Head" || cr.position === "Vice President" ? "⭐" : "✨"} {cr.position} ({cr.department.replace("Executive High Board", "High Board").replace("Tournament Organizing Committee", "OC").replace("Human Resources", "HR").replace("Public Relations", "PR").replace("Multimedia & Design", "Media").replace("Training & Masterclasses", "Trainer").replace("Trainee Development Pathway", "Trainee")})
                            </span>
                          ))}
                        </div>
                      )}

                      {(fideRating > 0 || chessComRating > 0 || lichessRating > 0) && (
                        <div className="member-ratings-row" style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', margin: '4px 0 2px' }}>
                          {fideRating > 0 && <span className="admin-rating-chip fide" style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', border: '1px solid rgba(59, 130, 246, 0.3)' }}>FIDE {fideRating}</span>}
                          {chessComRating > 0 && <span className="admin-rating-chip chesscom" style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: 'rgba(34, 197, 94, 0.15)', color: '#4ade80', border: '1px solid rgba(34, 197, 94, 0.3)' }}>C.com {chessComRating}</span>}
                          {lichessRating > 0 && <span className="admin-rating-chip lichess" style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', border: '1px solid rgba(245, 158, 11, 0.3)' }}>Lichess {lichessRating}</span>}
                        </div>
                      )}

                      <div className="member-opening-box">
                        <span className="op-label">Fav. Opening:</span>
                        <span className="op-val">{member.favOpening || "Flexible"}</span>
                      </div>
                    </div>

                    {/* Member Card Footer Actions */}
                    <div className="member-card-footer">
                      {isSelf ? (
                        /* Self Actions: No follow or duel yourself! */
                        <div className="self-actions-container">
                          <Link to="/profile" className="btn-member-self-profile">
                            <User size={14} />
                            <span>Manage My Profile</span>
                          </Link>
                        </div>
                      ) : (
                        /* Peer Actions: Cheer, Follow, Duel, Profile */
                        <>
                          <button 
                            className={`btn-member-cheer ${cheerBursts[member.name] ? "bursting" : ""}`}
                            onClick={(e) => handleQuickCheer(member, e)}
                            title="Send cheer"
                          >
                            <Heart size={14} />
                            <span>{(member.email && cheersMap[member.email.toLowerCase()] !== undefined) ? cheersMap[member.email.toLowerCase()] : (cheersMap[member.name] ?? member.cheers ?? 0)}</span>
                          </button>

                          <button 
                            className={`btn-member-follow ${isFollowing ? "following" : "primary"}`}
                            onClick={(e) => handleFollowToggle(member, e)}
                            title={isFollowing ? "Unfollow" : (memberFollowsMe ? "Follow back" : "Follow")}
                          >
                            {isFollowing ? (
                              <>
                                <UserCheck size={14} />
                                <span>Following</span>
                              </>
                            ) : (
                              <>
                                <UserPlus size={14} />
                                <span>{memberFollowsMe ? "Follow Back" : "Follow"}</span>
                              </>
                            )}
                          </button>

                          <button 
                            className="btn-member-duel"
                            onClick={(e) => handleOpenChallengeModal(member, e)}
                            title={`Challenge ${member.name} to a 1-on-1 match`}
                          >
                            <Swords size={13} />
                            <span>Duel</span>
                          </button>

                          <Link 
                            to={`/profile?name=${encodeURIComponent(member.name || '')}`}
                            className="btn-member-profile"
                            title="View Full Profile"
                          >
                            <span>Profile</span>
                            <ExternalLink size={12} />
                          </Link>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty-community-box glass-panel">
              <Users size={36} className="empty-icon" />
              <h3>{activeFilter === 'followers' ? "No Followers Yet" : (activeFilter === 'following' ? "Not Following Anyone" : "No Members Found")}</h3>
              <p>
                {activeFilter === 'followers' 
                  ? "No one has followed your profile yet. Connect with fellow members and challenge them to friendly matches to build your campus network!" 
                  : activeFilter === 'following'
                    ? "You haven't followed any club members yet. Browse the directory below to find peers, officers, and champions to follow."
                    : "No club members match your search or filter criteria. Try clearing filters or searching for another student."}
              </p>
              <button className="btn-reset-filters" onClick={() => { setSearchQuery(""); setActiveFilter("all"); }}>
                View All Club Members
              </button>
            </div>
          )}
        </div>
      </section>


        {/* Direct Challenge Modal Popup */}
        {challengeModalOpen && selectedPlayer && (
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
                <h3>Challenge {selectedPlayer.name}</h3>
                <p>Send an official 1-on-1 campus chess challenge</p>
              </div>

              {challengeSuccess ? (
                <div className="modal-success-state">
                  <CheckCircle2 size={40} className="success-icon" />
                  <h4>Challenge Dispatched!</h4>
                  <p>{challengeSuccess}</p>
                </div>
              ) : (
                <form onSubmit={handleSendChallenge} className="challenge-modal-form">
                  <div className="form-group">
                    <label>⚡ Time Control</label>
                    <select 
                      value={challengeTimeControl}
                      onChange={(e) => setChallengeTimeControl(e.target.value)}
                      className="modal-select"
                    >
                      <option value="3+2 Blitz">3+2 Blitz (Campus Standard)</option>
                      <option value="5+3 Blitz">5+3 Blitz (Tactical Precision)</option>
                      <option value="10+0 Rapid">10+0 Rapid (Strategic Combat)</option>
                      <option value="15+10 Rapid">15+10 Rapid (Championship Clock)</option>
                      <option value="Casual Over-the-Board">Casual Over-the-Board (Campus Meet)</option>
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
                      <option value="Zone E Chess Corner">Zone E Chess Corner</option>
                      <option value="Student Union Hall">Student Union Hall</option>
                      <option value="ZC Library Study Area">ZC Library Study Area</option>
                      <option value="Online (Chess.com / Lichess)">Online (Chess.com / Lichess)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>💬 Custom Note (Optional)</label>
                    <input 
                      type="text" 
                      value={challengeMessage}
                      onChange={(e) => setChallengeMessage(e.target.value)}
                      placeholder="e.g. Ready for blitz after physics lecture? White or Black?"
                      className="modal-input"
                    />
                  </div>

                  <div className="modal-actions-row">
                    <button 
                      type="button" 
                      className="btn-modal-cancel"
                      onClick={() => handleCopyInviteText(selectedPlayer)}
                      title="Copy invite text for WhatsApp or chat"
                      style={{ display: "flex", alignItems: "center", gap: "6px" }}
                    >
                      {copiedInvite ? <Check size={15} style={{ color: "#2ecc71" }} /> : <Copy size={15} />}
                      <span>{copiedInvite ? "Copied Invite! 📋" : "Copy Invite Text"}</span>
                    </button>
                    <button type="button" className="btn-modal-cancel" onClick={() => setChallengeModalOpen(false)}>
                      Cancel
                    </button>
                    <button type="submit" className="btn-modal-submit" disabled={isDispatching}>
                      <Send size={16} />
                      <span>{isDispatching ? "Dispatching..." : "Dispatch Challenge ⚔️"}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* ===================== PROFILE PREVIEW MODAL (Synced with HomePage) ===================== */}
        {profileModalOpen && profileModalUser && (() => {
          const m = profileModalUser;
          const isSelf = Boolean(m.isSelf);
          const isFollowing = followingMap[m._id] ?? m.isFollowing;
          const memberFollowsMe = Boolean(loggedInEmail && !isSelf && m.followsViewer);
          const isMutual = isFollowing && memberFollowsMe;
          const avatar = m.profileImage || getPlayerAvatarUrl(m.name, customAvatars);
          const cheerCount = (m.email && cheersMap[m.email.toLowerCase()] !== undefined) ? cheersMap[m.email.toLowerCase()] : (cheersMap[m.name] ?? m.cheers ?? 0);

          return (
            <div className="tactician-modal-overlay" onClick={handleCloseProfileModal}>
              <div className="tactician-modal-content" onClick={e => e.stopPropagation()}>
                <button 
                  className="tactician-modal-close" 
                  onClick={handleCloseProfileModal}
                  aria-label="Close Profile"
                >
                  <X size={18} />
                </button>

                <div className="tactician-modal-header">
                  <div className="tactician-modal-avatar-frame">
                    <img 
                      src={avatar} 
                      alt={m.name} 
                      className="tactician-modal-avatar"
                      onError={(e) => { e.target.src = "/Icons/unknown.png"; }}
                    />
                    <span className="tactician-modal-glow"></span>
                  </div>
                  <div className="tactician-modal-hero-info">
                    <div className="tactician-modal-badge">
                      {m.role === 'president' ? '👑 Club President' : m.role === 'vice_president' ? '⭐ Vice President' : m.role === 'admin' ? '👑 High Board Executive' : m.chessTitle ? `${m.chessTitle} Titled` : (m.role === 'oc' ? '🏆 OC Head' : m.role === 'vice_head_oc' ? '⭐ OC Vice Head' : m.role === 'hr' ? '🤝 HR Head' : m.role === 'vice_head_hr' ? '⭐ HR Vice Head' : m.role === 'pr' ? '📢 PR Head' : m.role === 'vice_head_pr' ? '⭐ PR Vice Head' : m.role === 'media' ? '🎨 Media Head' : m.role === 'vice_head_media' ? '⭐ Media Vice Head' : m.role === 'trainer' ? '🎓 Head of Training' : m.role === 'vice_head_trainer' ? '⭐ Training Vice Head' : m.role === 'member_trainer' ? '🎓 Trainer Member' : (Array.isArray(m.clubRoles) && m.clubRoles.length > 0 ? `✨ ${m.clubRoles[0].position}` : '🎓 ZC Student'))}
                    </div>
                    <h2 className="tactician-modal-name">{m.name || m.email?.split('@')[0]}</h2>
                    <p className="tactician-modal-title">
                      {m.bio ? m.bio : 'Zewail City Chess Club Tactician'}
                    </p>

                    {/* Email Display with Copy */}
                    {m.email && (
                      <div 
                        className="modal-email-chip" 
                        onClick={() => handleCopyEmail(m.email, { stopPropagation: () => {} })}
                        title="Click to copy student email"
                      >
                        <Mail size={13} />
                        <span>{m.email}</span>
                        {copiedEmail === m.email ? (
                          <span className="copy-tag ok"><Check size={11} /> Copied!</span>
                        ) : (
                          <span className="copy-tag"><Copy size={11} /> Copy</span>
                        )}
                      </div>
                    )}

                    <div className="tactician-modal-chips-row">
                      {m.major && <span className="modal-chip">🎓 {m.major}</span>}
                      {m.batch && <span className="modal-chip">Class of {m.batch}</span>}
                      {isMutual && <span className="modal-chip" style={{background: 'rgba(16,185,129,0.15)', color: '#34d399'}}>🤝 Mutual</span>}
                      {!isMutual && memberFollowsMe && <span className="modal-chip" style={{background: 'rgba(56,189,248,0.15)', color: '#38bdf8'}}>Follows You</span>}
                    </div>
                  </div>
                </div>

                {/* Direct Profile Link Row */}
                <div className="tactician-modal-links-bar">
                  <a 
                    href={`/profile?name=${encodeURIComponent(m.name || '')}`}
                    className="btn-modal-full-profile"
                  >
                    <span>View Full Profile, Tournaments &amp; Accolades ➔</span>
                  </a>

                  {isAdmin && (
                    <a 
                      href={`/profile?name=${encodeURIComponent(m.name || '')}`}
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
                    <span className="modal-stat-num">{m.fideRating > 0 ? m.fideRating : "—"}</span>
                    <span className="modal-stat-label">FIDE Elo</span>
                  </div>
                  <div className="modal-stat-box">
                    <span className="modal-stat-num">{m.chessComRating > 0 ? m.chessComRating : "—"}</span>
                    <span className="modal-stat-label">Chess.com</span>
                  </div>
                  <div className="modal-stat-box">
                    <span className="modal-stat-num">{m.lichessRating > 0 ? m.lichessRating : "—"}</span>
                    <span className="modal-stat-label">Lichess</span>
                  </div>
                  <div className="modal-stat-box">
                    <span className="modal-stat-num">{(m.followers || []).length}</span>
                    <span className="modal-stat-label">Followers</span>
                  </div>
                </div>

                {/* Bio & Tactical Details */}
                <div className="tactician-modal-section">
                  <h4>Tactical Attributes &amp; Preferences</h4>
                  
                  <div className="tactician-attributes-row">
                    <div className="attribute-item">
                      <span className="attr-label">Signature Opening:</span>
                      <span className="attr-val">{m.favOpening || "Flexible Openings"}</span>
                    </div>
                    <div className="attribute-item">
                      <span className="attr-label">Campus Role:</span>
                      <span className="attr-val">
                        {m.role === 'president' ? '👑 Club President' :
                         m.role === 'vice_president' ? '⭐ Vice President' :
                         m.role === 'admin' ? '👑 High Board Executive' :
                         m.role === 'oc' ? '⚡ Head of OC' :
                         m.role === 'hr' ? '👥 Head of HR' :
                         m.role === 'pr' ? '📢 Head of PR' :
                         m.role === 'media' ? '🎨 Head of Media' :
                         m.role === 'trainer' ? '🎓 Head Trainer' :
                         m.role === 'trainee' ? '♟️ Club Trainee' :
                         (Array.isArray(m.clubRoles) && m.clubRoles.length > 0) ? `✨ ${m.clubRoles[0].position || 'Staff'} (${m.clubRoles[0].department || ''})` :
                         m.chessTitle ? `🎖️ ${m.chessTitle} Titleholder` :
                         '🎓 ZC Student'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cheer & Challenge Actions */}
                {!isSelf && (
                  <div className="tactician-modal-actions-box">
                    <div className="tactician-cheer-action-row">
                      <button 
                        className={`modal-cheer-cta ${modalCheered ? "active" : ""}`}
                        onClick={handleModalCheer}
                      >
                        <Heart size={16} className={modalCheered ? "fill-heart" : ""} />
                        <span>Cheer for {(m.name || '').split(' ')[0]} ({cheerCount})</span>
                      </button>
                      {loggedInEmail && m.email && m.email.trim().toLowerCase() !== loggedInEmail.trim().toLowerCase() && (
                        <button
                          className={`tactician-follow-btn ${isFollowing ? "active" : ""}`}
                          style={{ padding: "8px 16px", borderRadius: "10px", fontSize: "0.85rem", fontWeight: 700 }}
                          onClick={(e) => handleFollowToggle(m, e)}
                        >
                          {isFollowing ? (
                            <>
                              <UserCheck size={14} />
                              <span>Following</span>
                            </>
                          ) : (
                            <>
                              <UserPlus size={14} />
                              <span>{memberFollowsMe ? "Follow Back" : "Follow"}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {/* Challenge Form */}
                    <div className="tactician-challenge-form-wrapper">
                      <h4 className="challenge-form-title">
                        <Swords size={16} />
                        <span>Send a Friendly Campus Challenge</span>
                      </h4>

                      {modalChallengeSent ? (
                        <div className="challenge-sent-alert">
                          <CheckCircle2 size={24} className="challenge-check-icon" />
                          <div>
                            <h5>Challenge Invitation Recorded!</h5>
                            <p>An in-app invitation for a {challengeTimeControl} match at {challengeLocation} has been delivered to {m.name}'s account.</p>
                          </div>
                        </div>
                      ) : (
                        <form onSubmit={handleSendModalChallenge} className="campus-challenge-form">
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
                              onClick={() => handleCopyInviteText(m)}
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
                )}
              </div>
            </div>
          );
        })()}
      </main>

      <Footer />
    </div>
  );
};

export default Community;
