import { safeFetchJson } from "./api";
import { SESSION_ENDED_EVENT, SESSION_ENDED_MESSAGE } from "./session";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
});

describe("safeFetchJson session handling", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("adminToken", "stale-token");
    localStorage.setItem("userName", "Bosy");
    localStorage.setItem("userRole", "member");
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("ends the session and throws one plain line on a 401", async () => {
    const events = [];
    const listener = (event) => events.push(event.detail);
    window.addEventListener(SESSION_ENDED_EVENT, listener);
    global.fetch = jest.fn().mockResolvedValue(
      jsonResponse(401, { code: "NO_AUTH_HEADER", error: "Authentication required: this request carried no sign-in token." })
    );

    await expect(safeFetchJson("/api/private")).rejects.toThrow(SESSION_ENDED_MESSAGE);

    expect(localStorage.getItem("adminToken")).toBeNull();
    expect(localStorage.getItem("userName")).toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0].reason).toBe("rejected");
    window.removeEventListener(SESSION_ENDED_EVENT, listener);
  });

  it("ends the session on a token code even when the status is not 401", async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse(403, { code: "TOKEN_EXPIRED" }));
    await expect(safeFetchJson("/api/private")).rejects.toThrow(SESSION_ENDED_MESSAGE);
    expect(localStorage.getItem("adminToken")).toBeNull();
  });

  it("keeps the session and shows the server's message for an ordinary error", async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse(400, { error: "Bad request", details: "Missing field" }));
    await expect(safeFetchJson("/api/thing")).rejects.toThrow("Bad request: Missing field");
    expect(localStorage.getItem("adminToken")).toBe("stale-token");
  });
});
