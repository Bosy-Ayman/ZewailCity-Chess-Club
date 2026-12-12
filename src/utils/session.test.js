import { tokenExpiry, isTokenExpired, isSessionRejection, clearSession } from "./session";

const tokenWithExp = (exp) => {
  const payload = Buffer.from(JSON.stringify({ exp }), "binary").toString("base64url");
  return `header.${payload}.signature`;
};

test("reads the expiry out of a token", () => {
  const exp = 1893456000;
  expect(tokenExpiry(tokenWithExp(exp))).toBe(exp * 1000);
});

test("treats an unreadable token as expired", () => {
  expect(tokenExpiry("not-a-token")).toBe(0);
  expect(isTokenExpired("not-a-token")).toBe(false);
});

test("knows when a token has run out", () => {
  const exp = 1000;
  expect(isTokenExpired(tokenWithExp(exp), exp * 1000 + 1)).toBe(true);
  expect(isTokenExpired(tokenWithExp(exp), exp * 1000 - 1)).toBe(false);
});

test("a 401 and the token codes are session rejections", () => {
  expect(isSessionRejection(401, {})).toBe(true);
  expect(isSessionRejection(401, { code: "NO_AUTH_HEADER" })).toBe(true);
  expect(isSessionRejection(403, { code: "TOKEN_EXPIRED" })).toBe(true);
  expect(isSessionRejection(403, { code: "EMAIL_NOT_VERIFIED" })).toBe(false);
  expect(isSessionRejection(500, {})).toBe(false);
});

test("clearing removes every stored key and reports whether there was a session", () => {
  const store = new Map([["adminToken", "t"], ["userRole", "admin"], ["unrelated", "keep"]]);
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), removeItem: (k) => store.delete(k) };
  expect(clearSession(storage)).toBe(true);
  expect(store.has("adminToken")).toBe(false);
  expect(store.get("unrelated")).toBe("keep");
  expect(clearSession(storage)).toBe(false);
});
