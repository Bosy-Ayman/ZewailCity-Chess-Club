import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ListRowsSkeleton } from "./Skeleton";
import "./TraineeAttendanceTable.css";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

const toDateKey = (date) => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0")
].join("-");

const getTodayDateKey = () => toDateKey(new Date());

const formatDate = (dateKey) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric"
  });
};

const readResponse = async (response) => {
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("The server returned an unreadable attendance response.");
  }
  if (!response.ok) throw new Error(data.error || "Could not load trainee attendance.");
  return data;
};

export default function TraineeAttendanceTable() {
  const authToken = localStorage.getItem("adminToken") || "";
  const authHeaders = useMemo(
    () => authToken ? { Authorization: `Bearer ${authToken}` } : {},
    [authToken]
  );
  const [sessionDate, setSessionDate] = useState(getTodayDateKey);
  const [trainees, setTrainees] = useState([]);
  const [attendeeEmails, setAttendeeEmails] = useState([]);
  const [hasSavedAttendance, setHasSavedAttendance] = useState(false);
  const [canMarkAttendance, setCanMarkAttendance] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadAttendance = useCallback(async (date) => {
    setLoading(true);
    setError("");
    setLoadFailed(false);
    setDirty(false);
    setTrainees([]);
    setAttendeeEmails([]);
    setHasSavedAttendance(false);
    setCanMarkAttendance(false);
    try {
      const response = await fetch(
        `${API_BASE}/api/training/attendance?date=${encodeURIComponent(date)}`,
        { headers: authHeaders }
      );
      const data = await readResponse(response);
      if (!Array.isArray(data.trainees) || !Array.isArray(data.attendance)) {
        throw new Error("The server returned an invalid trainee attendance list.");
      }
      setTrainees(data.trainees);
      setAttendeeEmails(
        data.attendance
          .filter((entry) => entry.present)
          .map((entry) => entry.traineeEmail.toLowerCase())
      );
      setHasSavedAttendance(data.trainees.length > 0 && data.attendance.length === data.trainees.length);
      setCanMarkAttendance(!!data.canMarkAttendance);
      setDirty(false);
    } catch (loadError) {
      setLoadFailed(true);
      setError(loadError.message || "Could not load trainee attendance.");
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    loadAttendance(sessionDate);
  }, [loadAttendance, sessionDate]);

  const attendanceCounts = useMemo(() => ({
    present: attendeeEmails.length,
    absent: hasSavedAttendance ? Math.max(0, trainees.length - attendeeEmails.length) : 0,
    unmarked: hasSavedAttendance ? 0 : trainees.length
  }), [attendeeEmails, hasSavedAttendance, trainees.length]);

  const setTraineeAttendance = (email, attended) => {
    const normalizedEmail = email.toLowerCase();
    setAttendeeEmails((current) => attended
      ? [...new Set([...current, normalizedEmail])]
      : current.filter((value) => value !== normalizedEmail)
    );
    setDirty(true);
    setNotice("");
  };

  const markAllPresent = () => {
    setAttendeeEmails(trainees.map((trainee) => trainee.email.toLowerCase()));
    setDirty(true);
    setNotice("");
  };

  const clearAttendees = () => {
    setAttendeeEmails([]);
    setDirty(true);
    setNotice("");
  };

  const saveAttendance = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_BASE}/api/training/attendance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          sessionDate,
          attendance: trainees.map((trainee) => ({
            email: trainee.email,
            present: attendeeEmails.includes(trainee.email.toLowerCase())
          }))
        })
      });
      await readResponse(response);
      setNotice(`Attendance saved for ${formatDate(sessionDate)}.`);
      await loadAttendance(sessionDate);
    } catch (saveError) {
      setError(saveError.message || "Could not save trainee attendance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="trainee-attendance-panel" aria-labelledby="trainee-attendance-title">
      <div className="trainee-attendance-heading">
        <div>
          <span className="trainee-attendance-eyebrow">Trainee development</span>
          <h2 id="trainee-attendance-title">Trainee Group Attendance</h2>
          <p>Select the session date, then choose who attended. Unselected trainees are marked absent when saved.</p>
        </div>
        <label className="trainee-attendance-date">
          Session date
          <input
            type="date"
            value={sessionDate}
            onChange={(event) => {
              if (!event.target.value) return;
              setSessionDate(event.target.value);
              setDirty(false);
              setNotice("");
            }}
          />
        </label>
      </div>

      {notice && <p className="trainee-attendance-notice" role="status">{notice}</p>}
      {error && <p className="trainee-attendance-error" role="alert">{error}</p>}

      {!loadFailed && (
        <div className="trainee-attendance-summary" aria-label="Attendance summary">
          <div><strong>{trainees.length}</strong><span>Trainees</span></div>
          <div><strong>{attendanceCounts.present}</strong><span>Present</span></div>
          <div><strong>{attendanceCounts.absent}</strong><span>Absent</span></div>
          <div><strong>{attendanceCounts.unmarked}</strong><span>Not marked</span></div>
        </div>
      )}

      {canMarkAttendance && trainees.length > 0 && (
        <div className="trainee-attendance-actions">
          <div>
            <details className="trainee-attendee-picker">
              <summary>
                Select attendees
                <span>{attendeeEmails.length} selected</span>
              </summary>
              <div className="trainee-attendee-options">
                {trainees.map((trainee) => {
                  const email = trainee.email.toLowerCase();
                  return (
                    <label key={email}>
                      <input
                        type="checkbox"
                        aria-label={`Mark ${trainee.name} as attended`}
                        checked={attendeeEmails.includes(email)}
                        onChange={(event) => setTraineeAttendance(email, event.target.checked)}
                      />
                      <span>
                        <strong>{trainee.name}</strong>
                        <small>{trainee.email}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </details>
            <button type="button" onClick={markAllPresent}>Mark all present</button>
            <button type="button" onClick={clearAttendees}>Clear attendees</button>
          </div>
          <button
            type="button"
            className="trainee-attendance-save"
            disabled={!dirty || saving || loading}
            onClick={saveAttendance}
          >
            {saving ? "Saving…" : "Save attendance"}
          </button>
        </div>
      )}

      {loading ? (
        <div style={{ padding: "8px 0" }}>
          <ListRowsSkeleton rows={4} showAvatar={false} />
        </div>
      ) : loadFailed ? (
        <div className="trainee-attendance-empty">
          <strong>Attendance roster unavailable</strong>
          <span>Sign in with training staff access and check the server connection, then try again.</span>
          <button type="button" onClick={() => loadAttendance(sessionDate)}>Try again</button>
        </div>
      ) : trainees.length === 0 ? (
        <div className="trainee-attendance-empty">
          <strong>No trainee applicants or accounts found</strong>
          <span>Accepted trainee applications and accounts with the Trainee role appear in this group.</span>
        </div>
      ) : (
        <div className="trainee-attendance-table-wrap">
          <table className="trainee-attendance-table">
            <thead>
              <tr>
                <th scope="col">Trainee</th>
                <th scope="col">Attendance · {formatDate(sessionDate)}</th>
              </tr>
            </thead>
            <tbody>
              {trainees.map((trainee) => {
                const isAttending = attendeeEmails.includes(trainee.email.toLowerCase());
                const status = isAttending ? "present" : hasSavedAttendance ? "absent" : "unmarked";
                return (
                  <tr key={trainee.email}>
                    <td>
                      <strong>{trainee.name}</strong>
                      <span>{trainee.email}</span>
                    </td>
                    <td>
                      <span className={`trainee-attendance-status trainee-attendance-status--${status}`}>
                        {status === "unmarked" ? "Not marked" : status === "present" ? "Present" : "Absent"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
