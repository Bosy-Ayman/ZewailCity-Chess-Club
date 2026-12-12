import React, { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import LazyImage from "./LazyImage";
import DataErrorBanner from "./DataErrorBanner";
import { ProfileSkeleton } from "./Skeleton";
import { getPlayerAvatarUrl, safeFetchJson } from "../utils/api";
import { resolveMemberAvatar } from "../utils/memberAvatar";
import { withAuthHeader } from "../utils/authHeaders";
import "../pages/MemberReviews.css";
import "./MemberReviewsModal.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const CRITERIA = [
  { key: "attendance", label: "Attendance" },
  { key: "taskCommitment", label: "Task commitment" },
  { key: "teamwork", label: "Teamwork" },
  { key: "initiative", label: "Initiative" },
  { key: "communication", label: "Communication" },
];

const getDefaultPeriod = () =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date());

export default function MemberReviewsModal({ userId, onClose, onUpdated }) {
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);

  const [period, setPeriod] = useState(getDefaultPeriod);
  const [ratings, setRatings] = useState({
    attendance: 5,
    taskCommitment: 5,
    teamwork: 5,
    initiative: 5,
    communication: 5,
  });
  const [strength, setStrength] = useState("");
  const [improvement, setImprovement] = useState("");
  const [extraNotes, setExtraNotes] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [savingFeedback, setSavingFeedback] = useState(false);

  const [warnReason, setWarnReason] = useState("");
  const [warnEventDate, setWarnEventDate] = useState("");
  const [issuingWarning, setIssuingWarning] = useState(false);

  const [revokeDrafts, setRevokeDrafts] = useState({});
  const [restoreReason, setRestoreReason] = useState("");
  const [restoring, setRestoring] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    setError("");
    try {
      const res = await safeFetchJson(`${API_BASE}/api/members/${userId}/feedback-warnings`, {
        headers: withAuthHeader(),
      });
      setData(res);
    } catch (err) {
      setError(err.message || "Failed to load member feedback & warnings.");
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && typeof onClose === "function") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!userId) return null;

  const liveAverage = (
    (Number(ratings.attendance) +
      Number(ratings.taskCommitment) +
      Number(ratings.teamwork) +
      Number(ratings.initiative) +
      Number(ratings.communication)) /
    5
  ).toFixed(2);

  const handleFeedbackSubmit = async (e) => {
    e.preventDefault();
    setSavingFeedback(true);
    setNotice(null);
    try {
      const res = await safeFetchJson(`${API_BASE}/api/members/${userId}/feedback`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ period, ratings, strength, improvement, extraNotes, internalNote }),
      });
      const emailNote = res.emailStatus?.sent
        ? "Email delivered."
        : res.emailStatus?.simulated
          ? "Email simulated (no mail provider configured in dev)."
          : res.emailStatus?.error
            ? `Saved, but email failed: ${res.emailStatus.error}`
            : "Notification created.";
      setNotice({
        tone: res.emailStatus?.error && !res.emailStatus?.deferred ? "error" : "success",
        message: `${res.updated ? `Updated feedback for ${period}` : `Submitted feedback for ${period}`}. ${emailNote}`,
      });
      setStrength("");
      setImprovement("");
      setExtraNotes("");
      setInternalNote("");
      await loadHistory();
      if (typeof onUpdated === "function") onUpdated();
    } catch (err) {
      setNotice({ tone: "error", message: err.message });
    } finally {
      setSavingFeedback(false);
    }
  };

  const handleIssueWarning = async (e) => {
    e.preventDefault();
    setIssuingWarning(true);
    setNotice(null);
    try {
      const res = await safeFetchJson(`${API_BASE}/api/members/${userId}/warnings`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ reason: warnReason, eventDate: warnEventDate }),
      });
      setNotice({
        tone: "success",
        message: res.rolesRemoved
          ? "Issued Warning #3: all department roles were automatically removed, member emailed, and Admin & President notified."
          : `Issued Warning #${res.activeWarningCount} and queued email notice.`,
      });
      setWarnReason("");
      setWarnEventDate("");
      await loadHistory();
      if (typeof onUpdated === "function") onUpdated();
    } catch (err) {
      setNotice({ tone: "error", message: err.message });
    } finally {
      setIssuingWarning(false);
    }
  };

  const handleRevokeWarning = async (warningId) => {
    const reason = (revokeDrafts[warningId] || "").trim();
    if (!reason) {
      setNotice({ tone: "error", message: "Please enter a reason to revoke this warning." });
      return;
    }
    setNotice(null);
    try {
      await safeFetchJson(`${API_BASE}/api/warnings/${warningId}/revoke`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ reason }),
      });
      setRevokeDrafts((prev) => ({ ...prev, [warningId]: "" }));
      setNotice({ tone: "success", message: "Warning revoked and logged." });
      await loadHistory();
      if (typeof onUpdated === "function") onUpdated();
    } catch (err) {
      setNotice({ tone: "error", message: err.message });
    }
  };

  const handleRestoreRoles = async () => {
    if (!restoreReason.trim()) {
      setNotice({ tone: "error", message: "Please enter a reason to restore department roles." });
      return;
    }
    setRestoring(true);
    setNotice(null);
    try {
      await safeFetchJson(`${API_BASE}/api/members/${userId}/restore-roles`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ reason: restoreReason }),
      });
      setRestoreReason("");
      setNotice({ tone: "success", message: "Department roles restored and 3rd warning marked revoked." });
      await loadHistory();
      if (typeof onUpdated === "function") onUpdated();
    } catch (err) {
      setNotice({ tone: "error", message: err.message });
    } finally {
      setRestoring(false);
    }
  };

  const member = data?.member;
  const perms = data?.permissions || {};
  const activeCount = data?.activeWarningCount || 0;

  return (
    <div className="mr-modal-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="Member Feedback and Warnings">
      <div className="mr-modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="mr-modal-topbar">
          <h2>Member Feedback &amp; Warnings</h2>
          <button type="button" className="mr-modal-close" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {error && (
          <DataErrorBanner
            message={error}
            hasCachedData={Boolean(data)}
            onRetry={loadHistory}
            isRetrying={isLoading}
          />
        )}

        {notice && (
          <div className={`mr-notice mr-notice--${notice.tone}`} role="status">
            {notice.message}
          </div>
        )}

        {isLoading && !data ? (
          <ProfileSkeleton />
        ) : member ? (
          <>
            <section className="mr-hero-card">
              <div className="mr-hero-identity">
                <LazyImage
                  src={resolveMemberAvatar(member, getPlayerAvatarUrl(member.name))}
                  alt={member.name}
                  width={64}
                  height={64}
                  circle
                />
                <div>
                  <h1>{member.name}</h1>
                  <p className="mr-hero-sub">
                    {member.major ? `${member.major}${member.batch ? ` • Class of ${member.batch}` : ""}` : "ZC Chess Club Member"}
                  </p>
                  <div className="mr-roles-row">
                    {Array.isArray(member.clubRoles) && member.clubRoles.length > 0 ? (
                      member.clubRoles.map((r, i) => (
                        <span key={i} className="mr-role-chip">
                          {r.position} • {r.department}
                        </span>
                      ))
                    ) : (
                      <span className="mr-role-chip mr-role-chip--student">🎓 ZC Student</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mr-hero-stats">
                <span className={`mr-warning-pill mr-warning-pill--${Math.min(activeCount, 3)}`}>
                  Active Warnings: {activeCount}
                </span>
              </div>
            </section>

            {perms.canRestore && (
              <section className="mr-panel">
                <h2>Restore Removed Department Roles (Admin / President)</h2>
                <div className="mr-inline-revoke">
                  <input
                    type="text"
                    placeholder="Reason for restoring all department roles..."
                    value={restoreReason}
                    onChange={(e) => setRestoreReason(e.target.value)}
                  />
                  <button
                    type="button"
                    className="mr-btn mr-btn--restore"
                    disabled={restoring}
                    onClick={handleRestoreRoles}
                  >
                    {restoring ? "Restoring..." : "Restore All Roles (1-Click)"}
                  </button>
                </div>
              </section>
            )}

            {(perms.canReview || perms.canWarn) && (
              <section className="mr-grid-two">
                {perms.canReview && (
                  <div className="mr-panel">
                    <h2>
                      <span>Submit / Edit Feedback</span>
                      <span>Avg: {liveAverage} / 5</span>
                    </h2>
                    <form className="mr-form" onSubmit={handleFeedbackSubmit}>
                      <div className="mr-field">
                        <label htmlFor="mrm-period">Review Period</label>
                        <input
                          id="mrm-period"
                          type="text"
                          required
                          value={period}
                          onChange={(e) => setPeriod(e.target.value)}
                          placeholder="e.g. December 2026"
                        />
                      </div>

                      <div className="mr-ratings-grid">
                        {CRITERIA.map((c) => (
                          <div key={c.key} className="mr-rating-item">
                            <label htmlFor={`mrm-rate-${c.key}`}>{c.label}</label>
                            <select
                              id={`mrm-rate-${c.key}`}
                              value={ratings[c.key]}
                              onChange={(e) =>
                                setRatings((prev) => ({ ...prev, [c.key]: Number(e.target.value) }))
                              }
                            >
                              {[5, 4, 3, 2, 1].map((v) => (
                                <option key={v} value={v}>{v} / 5</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>

                      <div className="mr-field">
                        <label htmlFor="mrm-strength">Strength (with specific example) *</label>
                        <textarea
                          id="mrm-strength"
                          rows={2}
                          required
                          minLength={10}
                          value={strength}
                          onChange={(e) => setStrength(e.target.value)}
                          placeholder="Give a concrete strength and example..."
                        />
                      </div>

                      <div className="mr-field">
                        <label htmlFor="mrm-improvement">Area to Improve (with specific example) *</label>
                        <textarea
                          id="mrm-improvement"
                          rows={2}
                          required
                          minLength={10}
                          value={improvement}
                          onChange={(e) => setImprovement(e.target.value)}
                          placeholder="Give a constructive improvement point and example..."
                        />
                      </div>

                      <div className="mr-field">
                        <label htmlFor="mrm-extra">Extra Notes (optional, visible to member)</label>
                        <textarea
                          id="mrm-extra"
                          rows={2}
                          value={extraNotes}
                          onChange={(e) => setExtraNotes(e.target.value)}
                        />
                      </div>

                      <div className="mr-field">
                        <label htmlFor="mrm-internal">Internal Staff Note (staff-only, never emailed)</label>
                        <textarea
                          id="mrm-internal"
                          rows={2}
                          value={internalNote}
                          onChange={(e) => setInternalNote(e.target.value)}
                        />
                      </div>

                      <button type="submit" className="mr-btn mr-btn--primary" disabled={savingFeedback}>
                        {savingFeedback ? "Saving..." : "Save & Queue Feedback Email"}
                      </button>
                    </form>
                  </div>
                )}

                {perms.canWarn && (
                  <div className="mr-panel">
                    <h2>Issue Official Warning</h2>
                    <form className="mr-form" onSubmit={handleIssueWarning}>
                      <p className="mr-hero-sub" style={{ margin: 0 }}>
                        {activeCount >= 2
                          ? "Warning: This will be the 3rd active warning and will automatically remove all department roles."
                          : "Warnings require a written reason tied to a specific event."}
                      </p>
                      <div className="mr-field">
                        <label htmlFor="mrm-warn-reason">Reason (specific event) *</label>
                        <textarea
                          id="mrm-warn-reason"
                          rows={3}
                          required
                          minLength={10}
                          value={warnReason}
                          onChange={(e) => setWarnReason(e.target.value)}
                          placeholder="Describe the specific incident..."
                        />
                      </div>
                      <div className="mr-field">
                        <label htmlFor="mrm-warn-date">Event Date (optional)</label>
                        <input
                          id="mrm-warn-date"
                          type="date"
                          value={warnEventDate}
                          onChange={(e) => setWarnEventDate(e.target.value)}
                        />
                      </div>
                      <button type="submit" className="mr-btn mr-btn--danger" disabled={issuingWarning}>
                        {issuingWarning ? "Issuing..." : `Issue Warning #${activeCount + 1}`}
                      </button>
                    </form>
                  </div>
                )}
              </section>
            )}

            <section className="mr-grid-two">
              <div className="mr-panel">
                <h2>Feedback History ({(data?.feedbacks || []).length})</h2>
                {(data?.feedbacks || []).length === 0 ? (
                  <p className="mr-hero-sub">No feedback recorded yet.</p>
                ) : (
                  <div className="mr-history-list">
                    {data.feedbacks.map((fb) => (
                      <article key={fb._id} className="mr-item-card">
                        <div className="mr-item-head">
                          <strong>{fb.period} — Avg {fb.averageRating}/5</strong>
                          <span className="mr-item-meta">
                            By {fb.authorName} • {new Date(fb.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div className="mr-item-meta">
                          Attendance {fb.ratings?.attendance}/5 • Commitment {fb.ratings?.taskCommitment}/5 • Teamwork {fb.ratings?.teamwork}/5 • Initiative {fb.ratings?.initiative}/5 • Comm {fb.ratings?.communication}/5
                        </div>
                        <div><strong>Strength:</strong> {fb.strength}</div>
                        <div><strong>To Improve:</strong> {fb.improvement}</div>
                        {fb.extraNotes && <div><strong>Notes:</strong> {fb.extraNotes}</div>}
                        {fb.internalNote && data.scope !== "self" && (
                          <div className="mr-internal-box">
                            <strong>Internal Staff Note:</strong> {fb.internalNote}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>

              <div className="mr-panel">
                <h2>Warnings ({(data?.warnings || []).length})</h2>
                {(data?.warnings || []).length === 0 ? (
                  <p className="mr-hero-sub">No warnings on record.</p>
                ) : (
                  <div className="mr-history-list">
                    {data.warnings.map((w) => (
                      <article
                        key={w._id}
                        className={`mr-item-card ${w.status === "revoked" ? "mr-item-card--revoked" : ""}`}
                      >
                        <div className="mr-item-head">
                          <strong>
                            Warning #{w.warningNumber} ({w.status === "revoked" ? "Revoked" : "Active"})
                          </strong>
                          <span className="mr-item-meta">
                            By {w.issuedByName} • {new Date(w.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div><strong>Reason:</strong> {w.reason}</div>
                        {w.eventDate && <div className="mr-item-meta">Event Date: {w.eventDate}</div>}
                        {w.status === "revoked" && (
                          <div className="mr-item-meta">
                            Revoked by {w.revokedByName}: {w.revokeReason}
                          </div>
                        )}
                        {w.status === "active" && perms.canRevokeById?.[w._id] && (
                          <div className="mr-inline-revoke">
                            <input
                              type="text"
                              placeholder="Reason to revoke..."
                              value={revokeDrafts[w._id] || ""}
                              onChange={(e) =>
                                setRevokeDrafts((prev) => ({ ...prev, [w._id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className="mr-btn mr-btn--restore"
                              onClick={() => handleRevokeWarning(w._id)}
                            >
                              Revoke
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {data?.scope !== "self" && (
              <section className="mr-panel">
                <h2>Moderation Audit Log ({(data?.auditLogs || []).length})</h2>
                {(data?.auditLogs || []).length === 0 ? (
                  <p className="mr-hero-sub">No audit log entries yet.</p>
                ) : (
                  <div className="mr-history-list">
                    {data.auditLogs.map((log) => (
                      <div key={log._id} className="mr-item-card">
                        <div className="mr-item-head">
                          <strong>{log.actorName}</strong>
                          <span className="mr-item-meta">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <div>{log.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
