import React, { useState, useEffect, useMemo } from "react";
import { withAuthHeader } from "../utils/authHeaders";
import {
  BarChart3,
  Users,
  Target,
  BookOpen,
  GraduationCap,
  Sparkles,
  CheckCircle2,
  Calendar,
  Flame,
  ArrowRight
} from "lucide-react";
import "./TrainingTracksGraph.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

// Standardized skill tiers for trainer planning
const SKILL_TIERS = [
  {
    id: "new",
    name: "Brand New",
    tagline: "Novice & Foundations",
    ratingRange: "< 800",
    color: "#38bdf8", // Sky blue
    gradient: "linear-gradient(135deg, #38bdf8, #0284c7)",
    bgRgba: "rgba(56, 189, 248, 0.15)",
    borderRgba: "rgba(56, 189, 248, 0.4)",
    icon: "🌱",
    trackTitle: "Track 1: Chess Foundations",
    trackDuration: "6 Weeks",
    sessionsPerWeek: "2x 45 min",
    targetGoal: "Board Vision & Basic Mates",
    recommendedTrainerRatio: "1 Trainer : 6 Trainees",
    syllabus: [
      "Board geometry, legal moves, special rules (en passant, castling)",
      "Piece values, capturing priorities, and blunder avoidance",
      "Basic checkmate patterns (Ladder mate, Queen & King, Rook & King)",
      "Golden opening rules: control center, knights before bishops, castle early"
    ]
  },
  {
    id: "beginner",
    name: "Beginner",
    tagline: "Tactics & Fundamentals",
    ratingRange: "800 – 1199",
    color: "#22c55e", // Emerald green
    gradient: "linear-gradient(135deg, #22c55e, #16a34a)",
    bgRgba: "rgba(34, 197, 94, 0.15)",
    borderRgba: "rgba(34, 197, 94, 0.4)",
    icon: "♟️",
    trackTitle: "Track 2: Tactical Fundamentals",
    trackDuration: "8 Weeks",
    sessionsPerWeek: "2x 60 min",
    targetGoal: "Break 1200 Rating Barrier",
    recommendedTrainerRatio: "1 Trainer : 8 Trainees",
    syllabus: [
      "Tactical motifs: forks, pins, skewers, discovered attacks, and double checks",
      "Defensive awareness: escaping threats and active defense",
      "Key openings starter pack: Italian Game, London System, French basics",
      "Essential pawn endgames & King opposition mechanics"
    ]
  },
  {
    id: "intermediate",
    name: "Intermediate",
    tagline: "Strategy & Positional Play",
    ratingRange: "1200 – 1599",
    color: "#f59e0b", // Amber gold
    gradient: "linear-gradient(135deg, #f59e0b, #d97706)",
    bgRgba: "rgba(245, 158, 11, 0.15)",
    borderRgba: "rgba(245, 158, 11, 0.4)",
    icon: "♞",
    trackTitle: "Track 3: Positional Strategy",
    trackDuration: "10 Weeks",
    sessionsPerWeek: "2x 75 min",
    targetGoal: "Break 1600 Rating Barrier",
    recommendedTrainerRatio: "1 Trainer : 10 Trainees",
    syllabus: [
      "Positional elements: outposts, open files, weak pawns, good vs bad bishops",
      "Pawn structures: isolated queen's pawn, backward pawns, minority attack",
      "Rook endgames: Lucena and Philidor positions, active rook placement",
      "Time management, calculation discipline, and annotated Grandmaster game studies"
    ]
  },
  {
    id: "advanced",
    name: "Advanced",
    tagline: "Mastery & Championship",
    ratingRange: "1600+",
    color: "#a855f7", // Purple
    gradient: "linear-gradient(135deg, #a855f7, #7e22ce)",
    bgRgba: "rgba(168, 85, 247, 0.15)",
    borderRgba: "rgba(168, 85, 247, 0.4)",
    icon: "👑",
    trackTitle: "Track 4: Elite Masterclass",
    trackDuration: "Ongoing Cohort",
    sessionsPerWeek: "1x 90 min + Tournaments",
    targetGoal: "FIDE Title Prep & Varsity Selection",
    recommendedTrainerRatio: "1 Trainer : 12 Trainees",
    syllabus: [
      "Deep calculation trees, prophylactic thinking, dynamic piece sacrifices",
      "Grandmaster opening repertoire construction & engine preparation",
      "Complex piece endgames (Knight vs Bishop, Rook + Minor piece)",
      "Tournament psychology, blitz clock composure, and inter-university varsity prep"
    ]
  }
];

export const inferTraineeSkillAssessment = (data = {}) => {
  const inner = data?.roleSpecificData && typeof data.roleSpecificData === "object"
    ? (data.roleSpecificData.roleSpecificData || data.roleSpecificData)
    : (data.roleSpecificData || data || {});

  const assessmentValues = [
    inner["trainee-self-level"],
    inner["trainee-skill-level"],
    inner.skillLevel,
    inner["trainee-chess-knowledge"],
    inner["trainee-concepts"],
    inner["trainee-playing-duration"],
    inner["trainee-frequency"],
    inner["trainee-tournament-experience"],
    inner["trainee-online-rating"]
  ];
  if (!assessmentValues.some(value => String(value || "").trim())) return null;

  const selfLevel = String(inner["trainee-self-level"] || inner["trainee-skill-level"] || inner.skillLevel || "").toLowerCase();
  if (selfLevel.includes("advanced")) return "advanced";
  if (selfLevel.includes("intermediate")) return "intermediate";
  if (selfLevel.includes("beginner")) return "beginner";

  let score = 0;

  const knowledge = String(inner["trainee-chess-knowledge"] || "").toLowerCase();
  if (knowledge.includes("never")) score += 0;
  else if (knowledge.includes("some") || knowledge.includes("pieces")) score += 1;
  else if (knowledge.includes("complete")) score += 3;
  else if (knowledge.includes("regular")) score += 5;

  const concepts = String(inner["trainee-concepts"] || "");
  const conceptCount = concepts.split(",").map(v => v.trim()).filter(v => v && !v.toLowerCase().includes("none")).length;
  score += Math.min(conceptCount, 8);

  const duration = String(inner["trainee-playing-duration"] || "").toLowerCase();
  if (duration.includes("3-12") || duration.includes("3–12")) score += 1;
  else if (duration.includes("1-3") || duration.includes("1–3")) score += 3;
  else if (duration.includes("more than 3") || duration.includes("more-3")) score += 4;

  const frequency = String(inner["trainee-frequency"] || "").toLowerCase();
  if (frequency.includes("1-2") || frequency.includes("1–2")) score += 2;
  else if (frequency.includes("3") || frequency.includes("more")) score += 3;
  else if (frequency.includes("few")) score += 1;

  const tournament = String(inner["trainee-tournament-experience"] || "").toLowerCase();
  if (tournament.includes("friendly") || tournament.includes("school")) score += 2;
  else if (tournament.includes("university") || tournament.includes("local")) score += 4;
  else if (tournament.includes("rated") || tournament.includes("official")) score += 6;

  const ratingText = String(inner["trainee-online-rating"] || "");
  const ratingMatches = ratingText.match(/\d{2,4}/g);
  const onlineRating = ratingMatches?.length ? Math.max(...ratingMatches.map(Number).filter(n => n >= 300)) : 0;
  if (onlineRating >= 1600) score += 6;
  else if (onlineRating >= 1200) score += 4;
  else if (onlineRating >= 800) score += 2;

  if (score >= 18 || onlineRating >= 1600) return "advanced";
  if (score >= 11 || onlineRating >= 1200) return "intermediate";
  if (score >= 5 || knowledge.includes("complete")) return "beginner";
  return "new";
};

const getApplicationRoleData = (application) => {
  let data = application?.roleSpecificData;
  for (let depth = 0; depth < 3 && data?.roleSpecificData && typeof data.roleSpecificData === "object"; depth += 1) {
    data = data.roleSpecificData;
  }
  return data && typeof data === "object" ? data : {};
};

const isTraineeApplication = (application) => {
  const title = String(application?.roleTitle || "").toLowerCase();
  const department = String(application?.department || "").toLowerCase();
  return title.includes("trainee") || department.includes("trainee");
};

const isTrainerApplication = (application) => {
  const title = String(application?.roleTitle || "").toLowerCase();
  const department = String(application?.department || "").toLowerCase();
  return title.includes("trainer") || department.includes("training") || department.includes("masterclass");
};

export const calculateApplicationAnalytics = (applications = []) => {
  const allApplications = Array.isArray(applications) ? applications : [];
  const traineeApplications = allApplications.filter(isTraineeApplication);
  const trainerApplications = allApplications.filter(isTrainerApplication);
  const statusCounts = { Pending: 0, Accepted: 0, Rejected: 0 };

  allApplications.forEach(application => {
    const normalizedStatus = String(application?.status || "Pending").trim().toLowerCase();
    const status = normalizedStatus === "accepted"
      ? "Accepted"
      : normalizedStatus === "rejected"
        ? "Rejected"
        : "Pending";
    statusCounts[status] += 1;
  });

  const goalCounts = {};
  const knowledgeCounts = {};
  const frequencyCounts = {};
  const departmentCounts = {};
  const majorCounts = {};
  const trainerRatings = [];
  let sessionDemand = 0;
  let sessionResponseCount = 0;
  let universityInterest = 0;
  let universityResponseCount = 0;
  let tournamentInterested = 0;
  let tournamentResponseCount = 0;

  traineeApplications.forEach(application => {
    const data = getApplicationRoleData(application);
    const goal = String(data["trainee-goals"] || "").trim();
    if (goal) goalCounts[goal] = (goalCounts[goal] || 0) + 1;

    const sessions = String(data["trainee-sessions"] || "").trim().toLowerCase();
    if (sessions) {
      const normalizedSessions = sessions.replace(/[_\s]+/g, "-");
      const sessionMatch = normalizedSessions.match(/^(0|1|2)(?:\b|-|$)/);
      const requestedSessions = normalizedSessions === "3-plus" || normalizedSessions.startsWith("3+") || normalizedSessions.startsWith("3-or-more")
        ? 3
        : sessionMatch
          ? Number(sessionMatch[1])
          : null;
      if (requestedSessions !== null) {
        sessionResponseCount += 1;
        sessionDemand += requestedSessions;
      }
    }

    const representation = String(data["trainee-university-representation"] || "").trim().toLowerCase();
    if (representation) {
      universityResponseCount += 1;
      if (/^(yes\b|after-training\b)/.test(representation)) universityInterest += 1;
    }

    const tournamentExperience = String(data["trainee-tournament-experience"] || "").trim().toLowerCase();
    if (tournamentExperience) {
      tournamentResponseCount += 1;
      if (!/^(never\b|no\b|none\b)/.test(tournamentExperience)) tournamentInterested += 1;
    }

    const knowledge = String(data["trainee-chess-knowledge"] || "").trim();
    if (knowledge) knowledgeCounts[knowledge] = (knowledgeCounts[knowledge] || 0) + 1;

    const frequency = String(data["trainee-frequency"] || "").trim();
    if (frequency) frequencyCounts[frequency] = (frequencyCounts[frequency] || 0) + 1;
  });

  allApplications.forEach(application => {
    const department = String(application?.department || "Other").trim();
    departmentCounts[department] = (departmentCounts[department] || 0) + 1;
    const major = String(application?.major || "General / Undecided").trim();
    majorCounts[major] = (majorCounts[major] || 0) + 1;
  });

  trainerApplications.forEach(application => {
    const rating = Number(getApplicationRoleData(application)["chess-score"]);
    if (Number.isFinite(rating) && rating > 0) trainerRatings.push(rating);
  });

  const topEntries = (counts) => Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const topGoals = Object.entries(goalCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  return {
    totalApplications: allApplications.length,
    traineeApplications: traineeApplications.length,
    trainerApplications: trainerApplications.length,
    statusCounts,
    topGoals,
    sessionDemand: sessionResponseCount ? sessionDemand : null,
    sessionResponseCount,
    universityInterest: universityResponseCount ? universityInterest : null,
    universityResponseCount,
    tournamentInterested: tournamentResponseCount ? tournamentInterested : null,
    tournamentResponseCount,
    averageTrainerRating: trainerRatings.length
      ? Math.round(trainerRatings.reduce((sum, rating) => sum + rating, 0) / trainerRatings.length)
      : 0,
    maxTrainerRating: trainerRatings.length ? Math.max(...trainerRatings) : 0,
    topDepartments: topEntries(departmentCounts),
    topMajors: topEntries(majorCounts),
    topKnowledge: topEntries(knowledgeCounts),
    topFrequency: topEntries(frequencyCounts)
  };
};

export const deduplicateApplicationsByEmail = (applications = []) => {
  const anonymousApplications = [];
  const applicationsByEmail = new Map();
  const statusPriority = (application) => {
    const status = String(application.status || "").trim().toLowerCase();
    return status === "accepted" ? 3 : status === "pending" ? 2 : 1;
  };

  (Array.isArray(applications) ? applications : []).forEach(application => {
    const email = String(application.email || "").trim().toLowerCase();
    if (!email) {
      anonymousApplications.push(application);
      return;
    }

    const existing = applicationsByEmail.get(email);
    if (!existing) {
      applicationsByEmail.set(email, application);
      return;
    }

    const isMoreRelevant = statusPriority(application) > statusPriority(existing) ||
      (statusPriority(application) === statusPriority(existing) &&
        new Date(application.submissionDate || 0) > new Date(existing.submissionDate || 0));
    if (isMoreRelevant) applicationsByEmail.set(email, application);
  });

  return [...applicationsByEmail.values(), ...anonymousApplications];
};

export default function TrainingTracksGraph({ defaultSelectedTrack = "all" }) {
  const [dataFilter, setDataFilter] = useState("trainees"); // 'trainees' | 'trainers'
  const [activeTierId, setActiveTierId] = useState("beginner");
  const [loading, setLoading] = useState(true);
  const [rawData, setRawData] = useState({
    applications: [],
    users: []
  });

  // Fetch applications and users to calculate real-world skill level distribution
  useEffect(() => {
    let isMounted = true;
    const fetchData = async () => {
      try {
        setLoading(true);
        // Parallel fetch for applications and users
        const [appsRes, usersRes] = await Promise.allSettled([
          fetch(`${API_BASE}/api/applications`, { headers: withAuthHeader() }).then(r => r.ok ? r.json() : []),
          fetch(`${API_BASE}/api/users`, { headers: withAuthHeader() }).then(r => r.ok ? r.json() : [])
        ]);

        const applications = appsRes.status === "fulfilled" && Array.isArray(appsRes.value) ? appsRes.value : [];
        const users = usersRes.status === "fulfilled" && Array.isArray(usersRes.value) ? usersRes.value : [];

        if (isMounted) {
          setRawData({ applications, users });
        }
      } catch (err) {
        console.warn("Error fetching data for training tracks:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchData();
    return () => { isMounted = false; };
  }, []);

  // Compute distribution numbers strictly based on real database data
  const distribution = useMemo(() => {
    const counts = { new: 0, beginner: 0, intermediate: 0, advanced: 0 };
    let totalTracked = 0;

    const inferUserSkill = (user) => {
      const ratings = [
        Number(user?.fideRating) || 0,
        Number(user?.chessComRating) || 0,
        Number(user?.lichessRating) || 0
      ];
      const rating = Math.max(...ratings);
      if (!rating) return null;
      if (rating >= 1600) return "advanced";
      if (rating >= 1200) return "intermediate";
      if (rating >= 800) return "beginner";
      return "new";
    };

    const trackedEmails = new Set();
    let unassessed = 0;

    // Helper to safely extract trainee skill level from an application document
    const getAppSkill = (app) => {
      const inner = getApplicationRoleData(app);
      if (dataFilter === "trainers") {
        const platformRating = Number(inner?.["chess-score"]) || 0;
        if (!platformRating) return null;
        if (platformRating >= 1600) return "advanced";
        if (platformRating >= 1200) return "intermediate";
        if (platformRating >= 800) return "beginner";
        return "new";
      }
      const assessmentSkill = inferTraineeSkillAssessment({ roleSpecificData: inner });
      if (assessmentSkill) return assessmentSkill;
      const raw = String(
        inner?.["trainee-self-level"] ||
        inner?.["trainee-skill-level"] ||
        inner?.skillLevel ||
        ""
      ).toLowerCase().trim();
      if (raw.includes("new") || raw.includes("brand")) return "new";
      if (raw.includes("intermediate")) return "intermediate";
      if (raw.includes("advanced") || raw.includes("expert")) return "advanced";
      if (raw.includes("beginner")) return "beginner";
      return null;
    };

    const apps = Array.isArray(rawData.applications) ? rawData.applications : [];

    // Skill analytics are intentionally limited to trainee and trainer applications.
    const targetApps = deduplicateApplicationsByEmail(
      apps.filter(app => dataFilter === "trainers" ? isTrainerApplication(app) : isTraineeApplication(app))
    );

    targetApps.forEach(app => {
      const skill = getAppSkill(app);
      if (skill) {
        counts[skill] += 1;
      } else {
        unassessed += 1;
      }
      totalTracked += 1;
      if (app.email) trackedEmails.add(app.email.trim().toLowerCase());
    });

    const users = Array.isArray(rawData.users) ? rawData.users : [];
    users.forEach(user => {
      const email = String(user.email || "").trim().toLowerCase();
      if (!email || trackedEmails.has(email)) return;

      const clubRoles = Array.isArray(user.clubRoles) ? user.clubRoles : [];
      const role = (user.role || "").toLowerCase();
      const isTrainee = role === "trainee" ||
        clubRoles.some(r => (r.department || "").toLowerCase().includes("trainee"));
      const isTrainer = role === "trainer" ||
        clubRoles.some(r =>
          (r.department || "").toLowerCase().includes("training") ||
          (r.department || "").toLowerCase().includes("masterclass")
        );

      if ((dataFilter === "trainees" && isTrainee) || (dataFilter === "trainers" && isTrainer)) {
        const skill = inferUserSkill(user);
        totalTracked += 1;
        if (skill) counts[skill] += 1;
        else unassessed += 1;
        trackedEmails.add(email);
      }
    });

    const total = totalTracked;
    const assessedTotal = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const maxCount = Math.max(counts.new, counts.beginner, counts.intermediate, counts.advanced, 1);

    return {
      counts,
      total,
      assessedTotal,
      unassessed,
      maxCount,
      percentages: {
        new: assessedTotal > 0 ? Math.round((counts.new / assessedTotal) * 100) : 0,
        beginner: assessedTotal > 0 ? Math.round((counts.beginner / assessedTotal) * 100) : 0,
        intermediate: assessedTotal > 0 ? Math.round((counts.intermediate / assessedTotal) * 100) : 0,
        advanced: assessedTotal > 0 ? Math.round((counts.advanced / assessedTotal) * 100) : 0,
      }
    };
  }, [rawData, dataFilter]);

  const applicationAnalytics = useMemo(() => {
    return calculateApplicationAnalytics(rawData.applications);
  }, [rawData.applications]);

  const activeTier = useMemo(() => {
    return SKILL_TIERS.find(t => t.id === activeTierId) || SKILL_TIERS[1];
  }, [activeTierId]);

  return (
    <section className="training-tracks-section glass-panel" id="training-tracks-analytics">
      {/* 🌟 Header Section */}
      <div className="tracks-header">
        <div className="tracks-badge">
          <GraduationCap size={16} />
          <span>Trainer Curriculum &amp; Cohort Track Planner</span>
        </div>
        <div className="tracks-title-row">
          <div>
            <h2 className="tracks-title">Club Data &amp; Training Analytics</h2>
            <p className="tracks-subtitle">
              Assessment-based distribution across registered users and member applications. Trainee cohorts combine familiarity, experience, play frequency, tournaments, and ratings; accepted applicants are counted once. A dash means no responses were recorded for that field.
            </p>
          </div>

          {/* Dataset View Filter */}
          <div className="dataset-filter-toggle">
            <button
              className={`filter-pill-btn ${dataFilter === "trainees" ? "active" : ""}`}
              onClick={() => setDataFilter("trainees")}
              title="Show all trainee applicants from the recruitment form"
            >
              <Users size={14} />
              <span>🌱 Trainee Pool</span>
            </button>
            <button
              className={`filter-pill-btn ${dataFilter === "trainers" ? "active" : ""}`}
              onClick={() => setDataFilter("trainers")}
              title="Show trainer and training-track applicants"
            >
              <Users size={14} />
              <span>🎓 Trainer Pool</span>
            </button>
          </div>
        </div>
      </div>

      {/* Application analytics summary */}
      <div className="application-analytics-grid" aria-label="Club application analytics">
        <div className="application-analytic-card">
          <span className="analytic-icon">📋</span>
          <div>
            <strong>{applicationAnalytics.totalApplications}</strong>
            <span>Received Applications</span>
          </div>
        </div>
        <div className="application-analytic-card">
          <span className="analytic-icon">🌱</span>
          <div>
            <strong>{applicationAnalytics.traineeApplications}</strong>
            <span>Trainee Applicants</span>
          </div>
        </div>
        <div className="application-analytic-card">
          <span className="analytic-icon">🎓</span>
          <div>
            <strong>{applicationAnalytics.trainerApplications}</strong>
            <span>Trainer Applicants</span>
          </div>
        </div>
        <div className="application-analytic-card">
          <span className="analytic-icon">⏱️</span>
          <div>
            <strong>{applicationAnalytics.sessionDemand ?? "—"}</strong>
            <span>{applicationAnalytics.sessionResponseCount
              ? `Requested Training Sessions / Week · ${applicationAnalytics.sessionResponseCount} responses`
              : "Training Sessions / Week · Not collected"}</span>
          </div>
        </div>
        <div className="application-analytic-card">
          <span className="analytic-icon">🏆</span>
          <div>
            <strong>{applicationAnalytics.tournamentInterested ?? "—"}</strong>
            <span>{applicationAnalytics.tournamentResponseCount
              ? `Trainees With Tournament Experience · ${applicationAnalytics.tournamentResponseCount} responses`
              : "Tournament Experience · Not collected"}</span>
          </div>
        </div>
        <div className="application-analytic-card">
          <span className="analytic-icon">♟️</span>
          <div>
            <strong>{applicationAnalytics.universityInterest ?? "—"}</strong>
            <span>{applicationAnalytics.universityResponseCount
              ? `Interested in University Representation · ${applicationAnalytics.universityResponseCount} responses`
              : "University Representation · Not collected"}</span>
          </div>
        </div>
      </div>

      <div className="application-insights-row">
        <div className="application-status-panel">
          <span className="application-panel-title">Application Status</span>
          <div className="application-status-bars">
            {["Accepted", "Pending", "Rejected"].map(status => {
              const count = applicationAnalytics.statusCounts[status];
              const pct = applicationAnalytics.totalApplications
                ? Math.round((count / applicationAnalytics.totalApplications) * 100)
                : 0;
              return (
                <div className="application-status-row" key={status}>
                  <div>
                    <span>{status}</span>
                    <strong>{count}</strong>
                  </div>
                  <div className="application-status-track">
                    <span className={`application-status-fill ${status.toLowerCase()}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="application-status-panel">
          <span className="application-panel-title">Trainee Goal Insights</span>
          {applicationAnalytics.topGoals.length ? (
            <div className="application-goal-list">
              {applicationAnalytics.topGoals.map(([goal, count]) => (
                <div key={goal}>
                  <span>{goal}</span>
                  <strong>{count}</strong>
                </div>
              ))}
            </div>
          ) : (
            <p className="application-empty-insight">No trainee goals submitted yet.</p>
          )}
        </div>

        <div className="application-status-panel">
          <span className="application-panel-title">Trainer Application Ratings</span>
          <div className="trainer-rating-insights">
            <div>
              <strong>{applicationAnalytics.averageTrainerRating || "—"}</strong>
              <span>Average Rating</span>
            </div>
            <div>
              <strong>{applicationAnalytics.maxTrainerRating || "—"}</strong>
              <span>Highest Rating</span>
            </div>
          </div>
        </div>
      </div>

      <div className="application-insights-row recruitment-insights-row">
        <div className="application-status-panel">
          <span className="application-panel-title">Applications by Department</span>
          <div className="application-goal-list">
            {(applicationAnalytics.topDepartments || []).map(([department, count]) => (
              <div key={department}>
                <span>{department}</span>
                <strong>{count}</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="application-status-panel">
          <span className="application-panel-title">Top Applicant Majors</span>
          <div className="application-goal-list">
            {(applicationAnalytics.topMajors || []).map(([major, count]) => (
              <div key={major}>
                <span>{major}</span>
                <strong>{count}</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="application-status-panel">
          <span className="application-panel-title">Trainee Knowledge &amp; Frequency</span>
          {applicationAnalytics.topKnowledge.length || applicationAnalytics.topFrequency.length ? (
            <div className="application-goal-list">
              {(applicationAnalytics.topKnowledge || []).slice(0, 3).map(([knowledge, count]) => (
                <div key={knowledge}>
                  <span>{knowledge}</span>
                  <strong>{count}</strong>
                </div>
              ))}
              {(applicationAnalytics.topFrequency || []).slice(0, 2).map(([frequency, count]) => (
                <div key={frequency}>
                  <span>Plays: {frequency}</span>
                  <strong>{count}</strong>
                </div>
              ))}
            </div>
          ) : (
            <p className="application-empty-insight">No knowledge or play-frequency responses recorded yet.</p>
          )}
        </div>
      </div>

      {/* 📊 The Visual Graph Grid */}
      <div className="tracks-visual-container">
        {/* Left Column: Interactive Bar & Distribution Chart */}
        <div className="chart-card">
          <div className="chart-card-header">
            <div className="chart-indicator">
              <BarChart3 size={18} className="gold-icon" />
              <span className="chart-heading">Skill Level Breakdown</span>
              {loading && <span style={{ fontSize: "0.75rem", color: "#f3c144", opacity: 0.8, marginLeft: "8px" }}>• Syncing...</span>}
            </div>
            <span className="chart-total-pill">
              Unique cohort: <strong>{loading
                ? "..."
                : `${distribution.total} people · ${distribution.assessedTotal} assessed${distribution.unassessed ? ` · ${distribution.unassessed} unassessed` : ""}`}</strong>
            </span>
          </div>

          {/* Graph Bars */}
          <div className="bars-wrapper">
            {SKILL_TIERS.map(tier => {
              const count = distribution.counts[tier.id] || 0;
              const pct = distribution.percentages[tier.id] || 0;
              const heightPct = count > 0 ? Math.max(Math.round((count / distribution.maxCount) * 100), 14) : 4;
              const isSelected = activeTierId === tier.id;

              return (
                <div
                  key={tier.id}
                  className={`bar-column ${isSelected ? "selected" : ""} ${count === 0 ? "bar-empty" : ""}`}
                  onClick={() => setActiveTierId(tier.id)}
                  role="button"
                  tabIndex={0}
                  title={`Click to view ${tier.name} training track syllabus`}
                >
                  {/* Top value indicator */}
                  <div className="bar-count-badge">
                    <span className="count-num">{count}</span>
                    <span className="count-pct">{pct}%</span>
                  </div>

                  {/* The Vertical Bar */}
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{
                        height: `${heightPct}%`,
                        background: count > 0 ? tier.gradient : "rgba(255, 255, 255, 0.08)",
                        opacity: count > 0 ? 1 : 0.4,
                        boxShadow: isSelected && count > 0 ? `0 0 18px ${tier.color}88` : count > 0 ? `0 4px 12px ${tier.color}33` : "none"
                      }}
                    >
                      {count > 0 && <div className="bar-shine" />}
                    </div>
                  </div>

                  {/* Level Details Beneath Bar */}
                  <div className="bar-label-group">
                    <span className="bar-icon">{tier.icon}</span>
                    <span className="bar-name">{tier.name}</span>
                    <span className="bar-rating-badge">{tier.ratingRange}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Horizontal Proportional Distribution Strip */}
          <div className="proportional-meter-wrapper">
            <div className="meter-label-row">
              <span className="meter-title">Cohort Proportions</span>
              <span className="meter-sub">Click any slice to reveal syllabus</span>
            </div>
            <div className="proportional-meter-bar">
              {SKILL_TIERS.map(tier => {
                const pct = distribution.percentages[tier.id] || 0;
                if (pct === 0) return null;
                return (
                  <div
                    key={tier.id}
                    className={`meter-slice ${activeTierId === tier.id ? "active-slice" : ""}`}
                    style={{
                      width: `${pct}%`,
                      backgroundColor: tier.color
                    }}
                    onClick={() => setActiveTierId(tier.id)}
                    title={`${tier.name}: ${distribution.counts[tier.id]} players (${pct}%)`}
                  />
                );
              })}
            </div>
            <div className="meter-legend">
              {SKILL_TIERS.map(tier => (
                <button
                  key={tier.id}
                  className={`legend-item-btn ${activeTierId === tier.id ? "legend-active" : ""}`}
                  onClick={() => setActiveTierId(tier.id)}
                >
                  <span className="legend-dot" style={{ backgroundColor: tier.color }} />
                  <span className="legend-text">{tier.name}</span>
                  <span className="legend-val">({distribution.counts[tier.id]})</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Selected Track Detailed Roadmap for Trainers */}
        <div className="track-roadmap-card" style={{ borderColor: activeTier.borderRgba }}>
          <div className="roadmap-header" style={{ background: activeTier.bgRgba }}>
            <div className="roadmap-title-area">
              <span className="roadmap-icon">{activeTier.icon}</span>
              <div>
                <span className="roadmap-tier-tag" style={{ color: activeTier.color }}>
                  {activeTier.name} Level Track
                </span>
                <h3 className="roadmap-track-name">{activeTier.trackTitle}</h3>
              </div>
            </div>
            <div className="roadmap-stat-pill">
              <span className="stat-num" style={{ color: activeTier.color }}>
                {distribution.counts[activeTier.id]}
              </span>
              <span className="stat-label">Players Enrolled</span>
            </div>
          </div>

          <div className="roadmap-body">
            {/* Quick Metrics */}
            <div className="track-metrics-grid">
              <div className="track-metric-item">
                <Target size={15} style={{ color: activeTier.color }} />
                <div>
                  <span className="metric-lbl">Target Goal</span>
                  <strong>{activeTier.targetGoal}</strong>
                </div>
              </div>
              <div className="track-metric-item">
                <Calendar size={15} style={{ color: activeTier.color }} />
                <div>
                  <span className="metric-lbl">Pacing &amp; Sessions</span>
                  <strong>{activeTier.sessionsPerWeek} ({activeTier.trackDuration})</strong>
                </div>
              </div>
              <div className="track-metric-item">
                <Users size={15} style={{ color: activeTier.color }} />
                <div>
                  <span className="metric-lbl">Trainer Allocation</span>
                  <strong>{activeTier.recommendedTrainerRatio}</strong>
                </div>
              </div>
            </div>

            {/* Curriculum Modules */}
            <div className="syllabus-section">
              <h4 className="syllabus-heading">
                <BookOpen size={16} className="gold-icon" />
                <span>Established Curriculum &amp; Session Topics</span>
              </h4>
              <ul className="syllabus-list">
                {activeTier.syllabus.map((topic, idx) => (
                  <li key={idx} className="syllabus-item">
                    <CheckCircle2 size={15} className="syllabus-check" style={{ color: activeTier.color }} />
                    <span>{topic}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Trainer Recommendation Insight */}
            <div className="trainer-action-box" style={{ borderColor: activeTier.borderRgba, background: activeTier.bgRgba }}>
              <div className="action-box-header">
                <Sparkles size={16} style={{ color: activeTier.color }} />
                <strong>Trainer Recommendation for this Cohort:</strong>
              </div>
              <p className="action-box-p">
                {activeTier.id === "new" && (
                  <>Assign <strong>{Math.max(1, Math.ceil(distribution.counts.new / 6))} trainer(s)</strong>. Focus on physical board sessions to build confidence before introducing chess notation or clocks.</>
                )}
                {activeTier.id === "beginner" && (
                  <>Largest segment (<strong>{distribution.percentages.beginner}%</strong> of club)! Form <strong>{Math.max(1, Math.ceil(distribution.counts.beginner / 8))} groups</strong>. Run weekly puzzle scrambles and rapid scrims to test tactical awareness.</>
                )}
                {activeTier.id === "intermediate" && (
                  <>Assign <strong>{Math.max(1, Math.ceil(distribution.counts.intermediate / 10))} trainer(s)</strong>. Introduce master game analysis and endgame drills (Lucena/Philidor) to convert winning positions into full points.</>
                )}
                {activeTier.id === "advanced" && (
                  <>Fast-track for university varsity team. Organize competitive masterclasses, clock management training, and prepare opening repertoires for external championships.</>
                )}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 🧭 Trainer Action Banner at the Bottom */}
      <div className="tracks-footer-bar">
        <div className="footer-bar-left">
          <Flame size={20} className="flame-icon" />
          <div>
            <strong>Are you passionate about coaching?</strong>
            <p>Help lead one of these 4 tracks! Apply as a Trainer Member to mentor next-generation grandmasters.</p>
          </div>
        </div>
        <a href="#role-card-trainer" className="tracks-apply-cta-btn" onClick={(e) => {
          e.preventDefault();
          const el = document.getElementById("role-card-trainer");
          if (el) el.scrollIntoView({ behavior: "smooth" });
        }}>
          <span>Apply as Trainer Member</span>
          <ArrowRight size={15} />
        </a>
      </div>
    </section>
  );
}
