import { useEffect, useState } from "react";
import { enablePushNotifications, notificationPermission, pushServerReady, pushSupport } from "../utils/pushNotifications";

// Where a member actually sees the ask. The bell panel only helps someone who already opened the
// bell, so the invitation belongs on the home page: once, dismissible for good, and never shown
// to a member whose notifications are already allowed or already refused.
const DISMISS_KEY = "zc.push.ask.dismissed";

export default function NotificationAsk() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!pushSupport().supported) return;
      // "default" is the only state worth asking about: granted already works, denied cannot be
      // asked again by the page, and a dismissal is permanent.
      if (notificationPermission() !== "default") return;
      try {
        if (localStorage.getItem(DISMISS_KEY) === "1") return;
      } catch (error) {
        return;
      }
      const ready = await pushServerReady();
      if (!cancelled && ready) setVisible(true);
    })();
    return () => { cancelled = true; };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch (error) { /* private mode */ }
    setVisible(false);
  };

  const allow = async () => {
    setBusy(true);
    setNote("");
    try {
      await enablePushNotifications();
      setVisible(false);
    } catch (error) {
      setNote(
        error.message === "permission-denied"
          ? "Your browser is set to block notifications for this site, so it cannot be asked again here. You can allow them in the browser's site settings."
          : "Notifications could not be turned on just now. You can try again from the bell."
      );
      setBusy(false);
    }
  };

  return (
    <div
      className="home-notification-ask"
      style={{
        maxWidth: "1240px",
        margin: "16px auto 0",
        padding: "0 16px",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
          padding: "12px 16px",
          borderRadius: "12px",
          border: "1px solid rgba(243, 193, 68, 0.35)",
          background: "rgba(24, 22, 17, 0.72)",
          color: "#e9e4d8",
        }}
      >
        <span style={{ fontSize: "1.1rem" }} aria-hidden="true">🔔</span>
        <span style={{ flex: "1 1 240px", minWidth: 0, fontSize: "0.86rem", lineHeight: 1.5 }}>
          Get a notification when someone messages you or a result is posted. One tap, and you can turn it off any time.
          {note && <span style={{ display: "block", marginTop: "4px", color: "#f0b429", fontSize: "0.78rem" }}>{note}</span>}
        </span>
        <button
          type="button"
          onClick={allow}
          disabled={busy}
          style={{ background: "linear-gradient(135deg, #f3c144, #e5a922)", color: "#12100d", border: 0, borderRadius: "8px", padding: "8px 14px", fontWeight: 800, fontSize: "0.82rem", cursor: busy ? "wait" : "pointer" }}
        >
          {busy ? "Turning on…" : "Turn on notifications"}
        </button>
        <button
          type="button"
          onClick={dismiss}
          disabled={busy}
          style={{ background: "transparent", color: "#bab19c", border: "1px solid rgba(186, 177, 156, 0.35)", borderRadius: "8px", padding: "8px 12px", fontWeight: 700, fontSize: "0.8rem", cursor: "pointer" }}
        >
          Not now
        </button>
      </div>
    </div>
  );
}
