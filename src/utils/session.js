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
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { message, reason, hadSession } }));
  }
  return hadSession;
};

// A response that means "your session is no longer good": 401 anywhere, and the token codes
// the API sends when it could not read the token it was given.
export const isSessionRejection = (status, body) => {
  if (Number(status) === 401) return true;
  const code = String(body?.code || "");
  return code === "NO_AUTH_HEADER" || code === "BAD_AUTH_HEADER" || code === "TOKEN_EXPIRED" || code === "INVALID_TOKEN";
};
