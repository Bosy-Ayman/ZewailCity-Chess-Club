import React, { useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { hasStoredSession } from "../utils/session";
import { enablePushNotifications, pushSupport, notificationPermission } from "../utils/pushNotifications";

// A quiet banner offering desktop notifications. It never fires the browser's permission popup
// on its own: the member reads the line and chooses Allow or Not now. Once they choose, the
// banner stays away unless they turn notifications off again from their browser.
const DISMISS_KEY = "pushPromptDismissedAt";
const DISMISS_DAYS = 30;

const MessagesPushBanner = () => {
  const [visible, setVisible] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!hasStoredSession()) return;
    const support = pushSupport();
    if (!support.supported) {
      // On an iPhone the honest line is that it works once the site is on the home screen.
      if (support.reason === "ios-needs-home-screen") {
        const dismissed = Number(localStorage.getItem(DISMISS_KEY) || 0);
        if (Date.now() - dismissed < DISMISS_DAYS * 24 * 60 * 60 * 1000) return;
        setNote("On iPhone, add this site to your home screen first, then notifications work.");
        setVisible(true);
      }
      return;
    }
    if (notificationPermission() === "granted") return;
    if (notificationPermission() === "denied") return;
    const dismissed = Number(localStorage.getItem(DISMISS_KEY) || 0);
    if (Date.now() - dismissed < DISMISS_DAYS * 24 * 60 * 60 * 1000) return;
    setVisible(true);
  }, []);

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setVisible(false);
  };

  const allow = async () => {
    setBusy(true);
    try {
      await enablePushNotifications();
      setNote("Notifications are on. New messages will show up on this device.");
      setVisible(false);
    } catch (error) {
      if (String(error.message) === "permission-denied") {
        setNote("Your browser kept notifications off. You can allow them in the site settings.");
      } else if (String(error.message) === "ios-needs-home-screen") {
        setNote("On iPhone, add this site to your home screen first, then notifications work.");
      } else {
        setNote("Notifications could not be turned on here. You can still read messages in the app.");
      }
      setBusy(false);
      return;
    }
    setBusy(false);
  };

  if (!visible) return null;

  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        gap: "12px",
        flexWrap: "wrap",
        margin: "12px auto 0",
        maxWidth: "1120px",
        padding: "10px 14px",
        borderRadius: "10px",
        border: "1px solid rgba(243,193,68,0.35)",
        background: "rgba(243,193,68,0.08)",
        color: "#e8e2d6",
        fontSize: "0.85rem"
      }}
    >
      <Bell size={16} style={{ color: "#f3c144", flex: "0 0 auto" }} />
      <span style={{ flex: 1, minWidth: "220px" }}>
        {note || "Get a desktop notification when someone messages you, even with the site closed."}
      </span>
      {!note && (
        <button
          type="button"
          onClick={allow}
          disabled={busy}
          style={{ background: "linear-gradient(135deg,#f7ce68,#f3c144)", color: "#12100d", border: "none", borderRadius: "8px", padding: "6px 14px", fontWeight: 800, fontSize: "0.8rem", cursor: busy ? "wait" : "pointer" }}
        >
          {busy ? "Turning on…" : "Allow notifications"}
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        style={{ background: "transparent", border: "none", color: "#a89f91", cursor: "pointer", display: "flex", alignItems: "center", gap: "4px", fontSize: "0.8rem" }}
      >
        <X size={14} /> Not now
      </button>
    </div>
  );
};

export default MessagesPushBanner;
