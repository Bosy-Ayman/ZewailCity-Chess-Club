// One place that ends a session.
//
// The app used to leave a half-signed-in page behind whenever the API said 401: the header
// still showed the member's name and the page showed a raw "Authentication required" error.
// Everything that ends a session now goes through here, so the stored session is cleared and
// the person is told, in one line, to sign in again.

const SESSION_KEYS = [
  "adminToken",
  "adminEmail",
  "userRole",
  "userName",
  "userAvatar",
  "userEmail",
  "userClubRoles",
  "email",
  "userId"
];

export const SESSION_ENDED_EVENT = "instinct:session-ended";
export const SESSION_ENDED_MESSAGE = "Your session ended. Please sign in again.";

// The token carries its own expiry; reading it is the only honest way to know how long a
// session actually lasts. A token that cannot be read is treated as expired.
export const tokenExpiry = (token) => {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return 0;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(
      typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("binary")
    );
    const exp = Number(payload?.exp);
    return Number.isFinite(exp) ? exp * 1000 : 0;
  } catch (err) {
    return 0;
  }
};

export const isTokenExpired = (token, now = Date.now()) => {
  const expiry = tokenExpiry(token);
  return expiry > 0 && now >= expiry;
};

// Clears every stored trace of the session. Returns true when there was one to clear.
export const clearSession = (storage = typeof localStorage !== "undefined" ? localStorage : null) => {
  if (!storage) return false;
  let hadSession = false;
  SESSION_KEYS.forEach((key) => {
    if (storage.getItem(key)) hadSession = true;
    storage.removeItem(key);
  });
  return hadSession;
};

// Ends the session once, clears it, and tells the app so the header can drop to signed out
// and offer the login again. Safe to call repeatedly: the second call finds nothing to clear.
export const endSession = ({ message = SESSION_ENDED_MESSAGE, reason = "expired" } = {}) => {
  const hadSession = clearSession();
  // Nothing was signed in, so nothing ended. Announcing an ended session to a visitor who never
  // had one is how a signed-out person was told their session had expired.
  if (hadSession && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { message, reason, hadSession } }));
  }
  return hadSession;
};

// Idle sign-out. The token lasts 7 days, but a tab left open on a shared laptop should not
// stay signed in all afternoon: after half an hour with no click, key, scroll or pointer
// movement the session ends through endSession, the same single exit the 401 path uses.
export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const IDLE_WARNING_MS = 2 * 60 * 1000;
const IDLE_ACTIVITY_EVENTS = ["mousemove", "mousedown", "pointerdown", "touchstart", "keydown", "scroll", "wheel"];

// Watches for idleness and calls onWarn(true) shortly before the deadline and onEnd() when it
// passes. Any interaction resets the clock and clears the warning. Returns a stop function.
export const startIdleWatcher = ({
  timeoutMs = IDLE_TIMEOUT_MS,
  warningMs = IDLE_WARNING_MS,
  checkEveryMs = 15000,
  onWarn = () => {},
  onEnd = () => endSession({ reason: "idle" }),
  now = () => Date.now(),
  target = typeof window !== "undefined" ? window : null,
  schedule = typeof setInterval === "function" ? setInterval : null,
  cancel = typeof clearInterval === "function" ? clearInterval : null
} = {}) => {
  let lastActivity = now();
  let warning = false;
  let stopped = false;
  let timer = null;

  const setWarning = (next) => {
    if (next === warning) return;
    warning = next;
    onWarn(next);
  };

  const detach = () => {
    IDLE_ACTIVITY_EVENTS.forEach((name) => {
      if (target && typeof target.removeEventListener === "function") target.removeEventListener(name, touch);
    });
  };

  const touch = () => {
    if (stopped) return;
    lastActivity = now();
    setWarning(false);
  };

  const check = () => {
    if (stopped) return;
    const idle = now() - lastActivity;
    if (idle >= timeoutMs) {
      stopped = true;
      setWarning(false);
      if (cancel && timer) cancel(timer);
      detach();
      onEnd();
      return;
    }
    setWarning(idle >= timeoutMs - warningMs);
  };

  IDLE_ACTIVITY_EVENTS.forEach((name) => {
    if (target && typeof target.addEventListener === "function") {
      target.addEventListener(name, touch, { passive: true });
    }
  });
  if (schedule) timer = schedule(check, checkEveryMs);

  return () => {
    stopped = true;
    if (cancel && timer) cancel(timer);
    detach();
  };
};

// A response that means "your session is no longer good": 401 anywhere, and the token codes
// the API sends when it could not read the token it was given.
export const isSessionRejection = (status, body) => {
  if (Number(status) === 401) return true;
  const code = String(body?.code || "");
  return code === "NO_AUTH_HEADER" || code === "BAD_AUTH_HEADER" || code === "TOKEN_EXPIRED" || code === "INVALID_TOKEN";
};

// Whether this browser holds a signed-in member.
//
// The site keeps the session in localStorage: the login modal writes adminToken, adminEmail and
// the member's role. A page guard and the header therefore agree on who is signed in.
export const hasStoredSession = () => {
  if (typeof window === "undefined") return false;
  try {
    const token = localStorage.getItem("adminToken");
    const email = localStorage.getItem("adminEmail") || localStorage.getItem("userEmail");
    return Boolean(token && email);
  } catch (error) {
    return false;
  }
};

// The address to come back to after signing in, kept as a path so the round trip stays on
// this site.
export const signInPathFor = (location) => {
  const path = `${location.pathname}${location.search || ""}`;
  return `/login?next=${encodeURIComponent(path)}`;
};
