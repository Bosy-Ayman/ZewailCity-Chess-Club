import React, { useState, useEffect, useRef } from "react";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { safeFetchJson } from "../utils/api";
import { useSWRData } from "../utils/swrCache";
import { withAuthHeader } from "../utils/authHeaders";
import { createKnockoutAvailabilityWalkthroughUrl } from "../utils/availabilityGuidance";
import { isKnockoutTournament } from "../utils/tournamentRegistration";
import { TournamentCardGridSkeleton } from "../components/Skeleton";
import LazyImage from "../components/LazyImage";
import {
  Swords,
  Zap,
  Target,
  CalendarDays,
  Flag,
  Users,
  MapPin,
  Clock,
  Check,
  ArrowRight,
  ChevronUp,
  ChevronDown,
  TriangleAlert,
} from "lucide-react";
import DataErrorBanner from "../components/DataErrorBanner";
import "./Tournaments.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

export default function Tournaments() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  const [activeFilter, setActiveFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [notice, setNotice] = useState(null);
  const noticeTimerRef = useRef(null);
  const [expandedRow, setExpandedRow] = useState(null);
  const [avatarsReady, setAvatarsReady] = useState(false);

  const userEmail = localStorage.getItem("adminEmail") || localStorage.getItem("userEmail");
  const isLoggedIn = !!localStorage.getItem("adminToken") || !!userEmail;

  const showNotice = (message, tone) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice({ message, tone });
    noticeTimerRef.current = setTimeout(() => setNotice(null), 4500);
  };

  const dismissNotice = () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = null;
    setNotice(null);
  };

  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);

  const {
    data: tournamentsData,
    error: tournamentsError,
    isLoading,
    isValidating,
    retry: fetchTournaments,
  } = useSWRData(
    "tournaments_list",
    async () => {
      const data = await safeFetchJson(`${API_BASE}/api/tournaments`, {}, { retries: 2 });
      if (!Array.isArray(data)) throw new Error("The server returned an invalid tournament list.");
      return data;
    },
    { staleTimeMs: 30000 }
  );

  const tournaments = Array.isArray(tournamentsData) ? tournamentsData : [];
  const loadError = tournamentsError ? tournamentsError.message : "";

  // Load avatars after main tournament list has rendered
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
  const avatarMap = avatarPayload?.avatars || {};

  const handleJoinTournament = async (tId) => {
    if (!isLoggedIn || !userEmail) {
      window.location.href = "/?login=true";
      return;
    }

    try {
      const userData = await safeFetchJson(
        `${API_BASE}/api/profile?me=1`,
        { headers: withAuthHeader() },
        { retries: 1, retryDelayMs: 350 }
      );
      const name = userData.name || userEmail.split("@")[0];

      // Knockout registration requires saved availability.
      const targetTournament = tournaments.find(t => t._id === tId);
      const isKnockout = isKnockoutTournament(targetTournament?.type);

      if (isKnockout && (!Array.isArray(userData.availability) || userData.availability.length === 0)) {
        window.location.href = createKnockoutAvailabilityWalkthroughUrl(
          window.location.pathname + window.location.search + window.location.hash
        );
        return;
      }

      const res = await fetch(`${API_BASE}/api/tournaments/${tId}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: userEmail, name }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.requiresAvailability) {
          window.location.href = createKnockoutAvailabilityWalkthroughUrl(
            window.location.pathname + window.location.search + window.location.hash
          );
          return;
        }
        throw new Error(data.error || "Failed to register for tournament");
      }

      showNotice("Successfully registered for " + (data.data?.title || "the tournament") + ".", "success");
      fetchTournaments();
    } catch (err) {
      showNotice(err.message, "error");
    }
  };

  const getStatusClass = (status) => {
    switch (status.toLowerCase()) {
      case "ongoing": return "proceeding";
      case "upcoming": return "upcoming";
      case "completed": return "completed";
      default: return "";
    }
  };

  const toggleExpanded = (tId) => {
    setExpandedRow(prev => (prev === tId ? null : tId));
  };

  // Render registered players chips
  const renderRegistrantChips = (registrations) => {
    if (!registrations || registrations.length === 0) {
      return (
        <div className="reg-empty">
          No players registered yet. Be the first to join!
        </div>
      );
    }
    return (
      <div className="reg-chips-grid">
        {registrations.map((reg, i) => {
          const avatar = avatarMap[reg.name] || avatarMap[reg.email] || null;
          const initials = reg.name
            ? reg.name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase()
            : "?";
          return (
            <div className="reg-chip" key={i}>
              <div className="reg-chip-avatar">
                {avatar
                  ? <LazyImage src={avatar} alt={reg.name} width={28} height={28} circle className="reg-chip-img" />
                  : <span className="reg-chip-initials">{initials}</span>
                }
              </div>
              <span className="reg-chip-name">{reg.name}</span>
            </div>
          );
        })}
      </div>
    );
  };

  const liveCount = tournaments.filter(t => t.status === 'Ongoing').length;
  const upcomingCount = tournaments.filter(t => t.status === 'Upcoming').length;
  const completedCount = tournaments.filter(t => t.status === 'Completed').length;
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredTournaments = tournaments.filter((t) => {
    const statusMatches = activeFilter === "all" || t.status?.toLowerCase() === activeFilter;
    const queryMatches = !normalizedQuery || [t.title, t.type, t.location, t.description]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(normalizedQuery));
    return statusMatches && queryMatches;
  });

  return (
    <div className="app-container">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />

      <div className="layout-container">
        <div className="content-wrapper">
          <div className="layout-content-container">

            {/* Page Header */}
            <div className="page-header-section">
              <div className="header-text-group">
                <p className="page-title site-page-title">Tournaments</p>
                <p className="page-description">
                  Explore and join exciting chess tournaments happening now or soon.
                </p>
              </div>

              {notice && (
                <div className={`tournaments-notice tournaments-notice-${notice.tone}`} role="status" aria-live="polite">
                  <span className="tournaments-notice-icon" aria-hidden="true">{notice.tone === "success" ? "✓" : "!"}</span>
                  <span className="tournaments-notice-message">{notice.message}</span>
                  <button type="button" onClick={dismissNotice} aria-label="Dismiss notification">×</button>
                </div>
              )}

              <div className="tournaments-controls" aria-label="Tournament filters">
                <div className="tournament-filter-tabs" role="tablist" aria-label="Tournament status">
                  {[
                    ["all", "All"],
                    ["upcoming", "Open"],
                    ["ongoing", "Ongoing"],
                    ["completed", "Completed"]
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={activeFilter === value}
                      className={activeFilter === value ? "active" : ""}
                      onClick={() => setActiveFilter(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="tournament-search">
                  <span className="sr-only">Search tournaments</span>
                  <input
                    type="search"
                    placeholder="Search tournaments..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </label>
              </div>
              <div className="page-header-stats">
                {liveCount > 0 && (
                  <div className="header-stat-pill pill-live">
                    <span className="header-stat-dot" />
                    <span>{liveCount} Live Now</span>
                  </div>
                )}
                <div className="header-stat-pill pill-upcoming">
                  <span>{upcomingCount} Upcoming</span>
                </div>
                <div className="header-stat-pill pill-completed">
                  <span>{completedCount} Completed</span>
                </div>
              </div>
            </div>

            {/* Card Grid Section */}
            <div className="tournaments-table-section">
              {loadError && (
                <DataErrorBanner
                  message={loadError}
                  hasCachedData={tournaments.length > 0}
                  onRetry={fetchTournaments}
                  isRetrying={isValidating}
                />
              )}
              {isLoading && tournaments.length === 0 ? (
                <TournamentCardGridSkeleton count={3} />
              ) : loadError && tournaments.length === 0 ? (
                <div className="tournaments-empty-state" role="alert">
                  <div className="empty-icon"><TriangleAlert size={40} aria-hidden="true" /></div>
                  <p>{loadError}</p>
                  <button type="button" className="tournaments-retry-btn" onClick={fetchTournaments}>Retry</button>
                </div>
              ) : tournaments.length === 0 ? (
                <div className="tournaments-empty-state">
                  <div className="empty-icon">♟</div>
                  <p>No tournaments scheduled yet. Check back soon!</p>
                </div>
              ) : filteredTournaments.length === 0 ? (
                <div className="tournaments-empty-state">
                  <div className="empty-icon">♟</div>
                  <p>No tournaments match your current filters.</p>
                  <button type="button" className="tournaments-retry-btn" onClick={() => { setActiveFilter("all"); setSearchQuery(""); }}>Clear filters</button>
                </div>
              ) : (
                <div className="tournaments-card-grid">
                  {filteredTournaments.map((t) => {
                    const isRegistered = userEmail && t.registrations?.some(r => r.email === userEmail);
                    const isExpanded = expandedRow === t._id;
                    const regCount = t.registrations?.length || 0;
                    const showReg = t.status === "Upcoming";
                    const statusClass = getStatusClass(t.status);

                    // Color accent per format type
                    const accentColor = t.type?.includes('Swiss')
                      ? '#16a34a'
                      : t.type?.includes('Double')
                        ? '#ea580c'
                        : '#7c3aed';

                    const FormatIcon = t.type?.includes('Swiss') ? Swords : t.type?.includes('Double') ? Zap : Target;

                    return (
                      <div key={t._id} className={`t-card t-card--${statusClass}`} style={{ '--accent': accentColor }}>
                        {/* Card Top Banner */}
                        <div className="t-card-banner">
                          <div className="t-card-banner-left">
                            <span className={`t-status-pill t-status-pill--${statusClass}`}>
                              {t.status === 'Ongoing' ? (
                                <>
                                  <span className="t-live-dot" aria-hidden="true" />
                                  Live
                                </>
                              ) : t.status === 'Upcoming' ? (
                                <>
                                  <Clock size={12} aria-hidden="true" />
                                  Upcoming
                                </>
                              ) : (
                                <>
                                  <Check size={12} aria-hidden="true" />
                                  Completed
                                </>
                              )}
                            </span>
                            <span className="t-format-badge">
                              <FormatIcon size={12} aria-hidden="true" />
                              {t.type || 'Swiss'}
                            </span>
                          </div>
                        </div>

                        {/* Card Body */}
                        <div className="t-card-body">
                          <h3 className="t-card-title">{t.title}</h3>

                          <div className="t-card-meta-row">
                            <div className="t-meta-item">
                              <span className="t-meta-icon"><CalendarDays size={15} aria-hidden="true" /></span>
                              <div className="t-meta-texts">
                                <span className="t-meta-label">Start</span>
                                <span className="t-meta-val">{t.startDate || '—'}</span>
                              </div>
                            </div>
                            {t.endDate && t.endDate !== 'Unknown' && (
                              <div className="t-meta-item">
                                <span className="t-meta-icon"><Flag size={15} aria-hidden="true" /></span>
                                <div className="t-meta-texts">
                                  <span className="t-meta-label">End</span>
                                  <span className="t-meta-val">{t.endDate}</span>
                                </div>
                              </div>
                            )}
                            <div className="t-meta-item">
                              <span className="t-meta-icon"><Users size={15} aria-hidden="true" /></span>
                              <div className="t-meta-texts">
                                <span className="t-meta-label">Players</span>
                                <span className="t-meta-val">
                                  {showReg ? `${regCount} Registered` : (t.players || regCount || '—')}
                                </span>
                              </div>
                            </div>
                            {t.location && (
                              <div className="t-meta-item">
                                <span className="t-meta-icon"><MapPin size={15} aria-hidden="true" /></span>
                                <div className="t-meta-texts">
                                  <span className="t-meta-label">Venue</span>
                                  <span className="t-meta-val">{t.location}</span>
                                </div>
                              </div>
                            )}
                            {t.time && (
                              <div className="t-meta-item">
                                <span className="t-meta-icon"><Clock size={15} aria-hidden="true" /></span>
                                <div className="t-meta-texts">
                                  <span className="t-meta-label">Clock</span>
                                  <span className="t-meta-val">{t.time}</span>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Description snippet */}
                          {t.description && (
                            <p className="t-card-desc">{t.description.slice(0, 90)}{t.description.length > 90 ? '…' : ''}</p>
                          )}

                          {/* Registrant Avatar Stack */}
                          {showReg && regCount > 0 && (
                            <>
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                className="t-registrants-toggle"
                                onClick={() => toggleExpanded(t._id)}
                              >
                                <div className="t-avatar-stack">
                                  {(t.registrations || []).slice(0, 5).map((reg, i) => {
                                    const av = avatarMap[reg.name] || avatarMap[reg.email] || null;
                                    const ini = reg.name ? reg.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase() : '?';
                                    return (
                                      <div key={i} className="t-avatar-chip" style={{ zIndex: 10 - i }}>
                                        {av ? <img src={av} alt={reg.name} /> : <span>{ini}</span>}
                                      </div>
                                    );
                                  })}
                                  {regCount > 5 && <div className="t-avatar-chip t-avatar-more">+{regCount - 5}</div>}
                                </div>
                                <span className="t-reg-label">
                                  {regCount} Registered
                                  {isExpanded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="t-registrants-expanded">
                                  {renderRegistrantChips(t.registrations)}
                                </div>
                              )}
                            </>
                          )}
                        </div>

                        {/* Card Footer Actions */}
                        <div className="t-card-footer">
                          <a href={`/tournamentdetails?id=${t._id}`} className="t-btn-details">
                            View Details
                            <ArrowRight size={14} aria-hidden="true" />
                          </a>
                          {t.status === 'Upcoming' && (
                            isRegistered ? (
                              <span className="t-btn-joined">
                                <Check size={14} aria-hidden="true" />
                                Joined
                              </span>
                            ) : (
                              <button
                                onClick={() => handleJoinTournament(t._id)}
                                className="t-btn-join"
                              >
                                <Zap size={14} aria-hidden="true" />
                                Join
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}
