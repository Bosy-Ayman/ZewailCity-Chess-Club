// What a member hears and sees when a message arrives.
//
// Three rules the browser sets for us:
//   * a sound cannot play before the page has been interacted with, so the audio context is
//     unlocked on the first tap or key press and a blocked chime is simply skipped, never an
//     error and never a silent "success";
//   * a tab in the background gets a desktop notification only where permission is already
//     granted, and the notification carries the same tag as the server's push, so the two
//     collapse into one instead of stacking;
//   * a message you are already reading in the open thread, with the tab in front, does not ping.
import { chessAudio } from "./chessAudio";

const COOLDOWN_MS = 4000;
let lastAlertAt = 0;

// The thread on screen, if the member is on the messages page with one open.
const openThread = () => {
  if (typeof window === "undefined") return "";
  if (!/^\/messages/.test(window.location.pathname)) return "";
  const params = new URLSearchParams(window.location.search);
  return String(params.get("with") || "").trim().toLowerCase();
};

const isVisible = () => typeof document !== "undefined" && document.visibilityState === "visible";

// The chime itself. A context that is not running yet (autoplay policy, or one Chrome
// suspended while the tab sat idle) is resumed and then played, so the first message after a
// resume still makes a sound instead of being swallowed. Nothing here can throw: a browser
// that refuses audio simply stays silent.
export const playMessageChime = () => {
  try {
    const ctx = chessAudio.getAudioContext();
    if (!ctx) return false;
    if (ctx.state === "running") {
      chessAudio.playNotification();
      return true;
    }
    ctx.resume()
      .then(() => {
        try {
          chessAudio.playNotification();
        } catch (error) {
          /* silent */
        }
      })
      .catch(() => {});
    return false;
  } catch (error) {
    return false;
  }
};

// The first tap or key press anywhere unlocks audio for the rest of the visit.
let primed = false;
export const primeMessageSound = () => {
  if (primed || typeof document === "undefined") return;
  primed = true;
  const unlock = () => {
    try {
      const ctx = chessAudio.getAudioContext();
      if (ctx && ctx.state !== "running") ctx.resume().catch(() => {});
    } catch (error) {
      /* nothing to unlock */
    }
    document.removeEventListener("pointerdown", unlock);
    document.removeEventListener("keydown", unlock);
  };
  document.addEventListener("pointerdown", unlock, { once: true, passive: true });
  document.addEventListener("keydown", unlock, { once: true });
};

const showDesktopNotification = ({ name, body, email }) => {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;
  const title = `${name || "New message"} · ZC Chess Club`;
  const options = {
    body: String(body || "").slice(0, 160),
    tag: "zc-message",
    icon: "/Icons/pwa-192.png",
    data: { url: `/messages?with=${encodeURIComponent(email)}` }
  };
  try {
    const notification = new Notification(title, options);
    notification.onclick = () => {
      try {
        window.focus();
        window.location.assign(options.data.url);
      } catch (error) {
        /* the tab is already as close as we can get */
      }
    };
    return true;
  } catch (error) {
    // Some browsers forbid the constructor outside a service worker; use the worker instead.
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
      navigator.serviceWorker.getRegistration()
        .then((registration) => (registration ? registration.showNotification(title, options) : null))
        .catch(() => {});
    }
    return false;
  }
};

// One incoming message: chime, and a desktop notification when the tab is not in front.
export const alertIncomingMessage = ({ email, name, body }) => {
  const key = String(email || "").trim().toLowerCase();
  if (!key) return false;

  // Reading that very thread with the tab in front: the message is already on screen.
  if (isVisible() && openThread() === key) return false;

  const now = Date.now();
  if (now - lastAlertAt < COOLDOWN_MS) return false;
  lastAlertAt = now;

  playMessageChime();
  if (!isVisible()) showDesktopNotification({ name, body, email: key });
  return true;
};
