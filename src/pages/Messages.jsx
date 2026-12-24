import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { API_BASE } from "../utils/notifications";
import { withAuthHeader } from "../utils/authHeaders";
import { hasStoredSession, signInPathFor } from "../utils/session";

// Direct messages between members. An inbox, not live chat: the page reads its own
// conversation while it is open and again when it is reopened, and nothing here holds a
// socket. Only the two people in a conversation can read it - every read on the server is
// filtered by the signed-in member's email.

const POLL_MS = 20000;

const relativeTime = (value) => {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return "";
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(value).toLocaleDateString();
};

const avatar = (name) => (String(name || "?").trim()[0] || "?").toUpperCase();

// The member avatar the rest of the app uses: the photo when there is one, otherwise the
// site's own initial tile - gold on the dark background, gold ring. No other colour.
const MemberAvatar = ({ name, photoUrl, size = 28 }) => (
  photoUrl ? (
    <img
      src={photoUrl}
      alt=""
      style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", flex: "0 0 auto", border: "1px solid rgba(243,193,68,0.35)" }}
      onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = "/Icons/unknown.png"; }}
    />
  ) : (
    <span
      aria-hidden="true"
      style={{
        width: size, height: size, borderRadius: "50%", flex: "0 0 auto",
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "linear-gradient(135deg,#3a3220,#2a2416)",
        border: "1px solid rgba(243,193,68,0.28)",
        color: "#f3c144", fontWeight: 800, fontSize: `${Math.round(size * 0.4)}px`
      }}
    >
      {avatar(name)}
    </span>
  )
);

const Messages = () => {
  const navigate = useNavigate();
  const [conversations, setConversations] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [activeEmail, setActiveEmail] = useState("");
  const [thread, setThread] = useState(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const endRef = useRef(null);

  const signedIn = hasStoredSession();

  // Arriving from the top-bar panel with ?with=someone opens that conversation straight away.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const withEmail = (params.get("with") || "").trim().toLowerCase();
    if (withEmail) setActiveEmail(withEmail);
  }, []);

  useEffect(() => {
    if (!signedIn) navigate(signInPathFor({ pathname: "/messages", search: "" }), { replace: true });
  }, [signedIn, navigate]);

  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/messages/conversations`, { headers: withAuthHeader() });
      if (!res.ok) throw new Error("Could not load your messages.");
      const data = await res.json();
      setConversations(data.conversations || []);
      setStatus("ready");
      setError("");
    } catch (err) {
      setStatus("error");
      setError(err.message);
    }
  }, []);

  const loadContacts = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/messages/contacts`, { headers: withAuthHeader() });
      if (!res.ok) return;
      const data = await res.json();
      setContacts(data.contacts || []);
    } catch (err) {
      setContacts([]);
    }
  }, []);

  const loadThread = useCallback(async (email) => {
    if (!email) { setThread(null); return; }
    try {
      const res = await fetch(`${API_BASE}/api/messages/with/${encodeURIComponent(email)}`, { headers: withAuthHeader() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not open that conversation.");
      }
      setThread(await res.json());
      setError("");
    } catch (err) {
      setError(err.message);
      setThread(null);
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return undefined;
    loadConversations();
    loadContacts();
    const timer = setInterval(() => {
      loadConversations();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [signedIn, loadConversations, loadContacts]);

  useEffect(() => {
    if (!activeEmail) return undefined;
    loadThread(activeEmail);
    const timer = setInterval(() => loadThread(activeEmail), POLL_MS);
    return () => clearInterval(timer);
  }, [activeEmail, loadThread]);

  useEffect(() => {
    if (endRef.current) endRef.current.scrollIntoView({ block: "end" });
  }, [thread?.messages?.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || !activeEmail || sending) return;
    setSending(true);
    try {
      const res = await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: withAuthHeader({ "Content-Type": "application/json" }),
        body: JSON.stringify({ to: activeEmail, body })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not send that message.");
      setDraft("");
      await loadThread(activeEmail);
      await loadConversations();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const block = async () => {
    if (!activeEmail) return;
    try {
      const res = await fetch(`${API_BASE}/api/messages/block/${encodeURIComponent(activeEmail)}`, {
        method: "POST",
        headers: withAuthHeader()
      });
      if (!res.ok) throw new Error("Could not block that member.");
      setActiveEmail("");
      setThread(null);
      await loadConversations();
    } catch (err) {
      setError(err.message);
    }
  };

  const startConversation = (email) => {
    setShowPicker(false);
    setActiveEmail(email);
  };

  const totalUnread = useMemo(() => conversations.reduce((sum, row) => sum + (row.unread || 0), 0), [conversations]);

  return (
    <div className="messages-page" style={{ minHeight: "100vh", background: "var(--background)", color: "var(--foreground)" }}>
      <Header />
      <main style={{ maxWidth: "1120px", margin: "0 auto", padding: "22px 16px 60px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: "1.5rem", fontFamily: "'Space Grotesk',sans-serif" }}>Messages</h1>
            <p style={{ margin: "4px 0 0", color: "#a89f91", fontSize: "0.82rem" }}>
              {totalUnread > 0 ? `${totalUnread} unread` : "You are up to date"} — you can message people you follow, and people who follow you.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPicker((value) => !value)}
            style={{ background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", border: "none", borderRadius: "8px", padding: "8px 16px", fontWeight: 800, fontSize: "0.82rem", cursor: "pointer" }}
          >
            New message
          </button>
        </div>

        {showPicker && (
          <div style={{ border: "1px solid rgba(243,193,68,0.35)", borderRadius: "10px", padding: "12px", marginBottom: "14px", background: "rgba(20,18,13,0.7)" }}>
            <p style={{ margin: "0 0 8px", color: "#a89f91", fontSize: "0.78rem" }}>Choose someone you follow, or someone who follows you.</p>
            {contacts.length === 0 ? (
              <p style={{ margin: 0, color: "#6b6358", fontSize: "0.82rem" }}>Nobody yet. Follow a member from their profile, and they can follow you back.</p>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                {contacts.map((contact) => (
                  <button
                    key={contact.email}
                    type="button"
                    onClick={() => startConversation(contact.email)}
                    style={{ display: "flex", alignItems: "center", gap: "8px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", color: "var(--foreground)", borderRadius: "999px", padding: "5px 12px 5px 5px", cursor: "pointer", fontSize: "0.8rem" }}
                  >
                    <MemberAvatar name={contact.name} photoUrl={contact.photoUrl} size={24} />
                    {contact.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <p style={{ border: "1px solid rgba(217,83,79,0.5)", background: "rgba(217,83,79,0.1)", color: "#f0b3b1", borderRadius: "8px", padding: "9px 12px", fontSize: "0.82rem" }}>{error}</p>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 320px) 1fr", gap: "14px", alignItems: "start" }}>
          <div style={{ border: "1px solid rgba(57,52,40,0.9)", borderRadius: "10px", overflow: "hidden" }}>
            <div style={{ padding: "10px 12px", borderBottom: "1px solid rgba(57,52,40,0.9)", color: "#a89f91", fontSize: "0.72rem", letterSpacing: "0.08em", textTransform: "uppercase" }}>Conversations</div>
            {status === "loading" && <p style={{ padding: "14px", color: "#6b6358", fontSize: "0.82rem", margin: 0 }}>Loading…</p>}
            {status !== "loading" && conversations.length === 0 && (
              <p style={{ padding: "14px", color: "#6b6358", fontSize: "0.82rem", margin: 0 }}>No conversations yet.</p>
            )}
            {conversations.map((conversation) => (
              <button
                key={conversation.email}
                type="button"
                onClick={() => setActiveEmail(conversation.email)}
                style={{
                  display: "block", width: "100%", textAlign: "left", padding: "10px 12px", background: activeEmail === conversation.email ? "rgba(243,193,68,0.08)" : "transparent",
                  border: "none", borderBottom: "1px solid rgba(255,255,255,0.05)", color: "inherit", cursor: "pointer", font: "inherit"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" }}>
                  <span style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                    <MemberAvatar name={conversation.name} photoUrl={conversation.photoUrl} />
                    <span style={{ fontWeight: 700, fontSize: "0.86rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{conversation.name}</span>
                  </span>
                  {conversation.unread > 0 && (
                    <span style={{ background: "#f3c144", color: "#12100d", borderRadius: "999px", fontSize: "0.66rem", fontWeight: 900, padding: "1px 7px" }}>{conversation.unread}</span>
                  )}
                </div>
                <div style={{ color: "#a89f91", fontSize: "0.76rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: "2px" }}>
                  {conversation.lastMessage.fromMe ? "You: " : ""}{conversation.lastMessage.body}
                </div>
                <div style={{ color: "#6b6358", fontSize: "0.68rem", marginTop: "2px" }}>{relativeTime(conversation.lastMessage.sentAt)}</div>
              </button>
            ))}
          </div>

          <div style={{ border: "1px solid rgba(57,52,40,0.9)", borderRadius: "10px", minHeight: "320px", display: "flex", flexDirection: "column" }}>
            {!activeEmail ? (
              <div style={{ padding: "40px 18px", textAlign: "center", color: "#6b6358", fontSize: "0.85rem" }}>
                Pick a conversation, or start one with someone you follow.
              </div>
            ) : (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", padding: "10px 12px", borderBottom: "1px solid rgba(57,52,40,0.9)" }}>
                  <span style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 800, fontSize: "0.9rem" }}>
                    <MemberAvatar name={thread?.with?.name || activeEmail} photoUrl={thread?.with?.photoUrl} size={26} />
                    {thread?.with?.name || activeEmail}
                  </span>
                  <div style={{ display: "flex", gap: "8px" }}>
                    {thread?.with?.email && (
                      <Link to={`/profile?email=${encodeURIComponent(thread.with.email)}`} style={{ color: "#f3c144", fontSize: "0.76rem", textDecoration: "none", alignSelf: "center" }}>Profile</Link>
                    )}
                    <button type="button" onClick={block} style={{ background: "transparent", border: "1px solid rgba(217,83,79,0.6)", color: "#d9534f", borderRadius: "8px", padding: "4px 10px", fontSize: "0.74rem", cursor: "pointer" }}>Block</button>
                  </div>
                </div>

                <div style={{ padding: "12px", display: "flex", flexDirection: "column", gap: "8px", flex: 1, maxHeight: "52vh", overflowY: "auto" }}>
                  {(thread?.messages || []).map((message) => (
                    <div
                      key={message.id}
                      style={{
                        alignSelf: message.fromMe ? "flex-end" : "flex-start",
                        maxWidth: "78%",
                        background: message.fromMe ? "rgba(243,193,68,0.16)" : "rgba(255,255,255,0.05)",
                        border: message.fromMe ? "1px solid rgba(243,193,68,0.4)" : "1px solid rgba(255,255,255,0.08)",
                        borderRadius: "10px",
                        padding: "8px 10px",
                        fontSize: "0.85rem",
                        whiteSpace: "pre-wrap"
                      }}
                    >
                      <div>{message.body}</div>
                      <div style={{ color: "#8e8677", fontSize: "0.66rem", marginTop: "4px" }}>{relativeTime(message.sentAt)}</div>
                    </div>
                  ))}
                  <div ref={endRef} />
                </div>

                {thread && !thread.canReply && (
                  <p style={{ margin: 0, padding: "8px 12px", color: "#a89f91", fontSize: "0.76rem", borderTop: "1px solid rgba(57,52,40,0.9)" }}>
                    {thread.blockedByMe ? "You blocked this member." : "You can only reply while the follow still runs between you."}
                  </p>
                )}

                <div style={{ display: "flex", gap: "8px", padding: "10px 12px", borderTop: "1px solid rgba(57,52,40,0.9)" }}>
                  <textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        send();
                      }
                    }}
                    placeholder="Write a message"
                    rows={2}
                    maxLength={2000}
                    style={{ flex: 1, background: "var(--background-alt)", color: "var(--foreground)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "8px", padding: "8px 10px", font: "inherit", fontSize: "0.85rem", resize: "vertical" }}
                  />
                  <button
                    type="button"
                    onClick={send}
                    disabled={sending || !draft.trim() || Boolean(thread && !thread.canReply)}
                    style={{ background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", border: "none", borderRadius: "8px", padding: "0 18px", fontWeight: 800, fontSize: "0.82rem", cursor: sending ? "wait" : "pointer", opacity: (!draft.trim() || (thread && !thread.canReply)) ? 0.5 : 1 }}
                  >
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Messages;
