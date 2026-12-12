const capabilities = require("./capabilities");

const { capabilitiesFor, hasCapability, tabsFor, defaultTabFor } = capabilities;

describe("the shared capability table", () => {
  test("every capability is only given to role keys the app knows", () => {
    Object.entries(capabilities.CAPABILITY_ROLES).forEach(([capability, roles]) => {
      roles.forEach((role) => {
        expect(capabilities.ROLE_KEYS).toContain(role);
      });
      expect(Array.isArray(roles)).toBe(true);
      expect(roles.length).toBeGreaterThan(0);
      expect(capabilities.CAPABILITY_LABELS[capability]).toBeTruthy();
    });
  });

  test("every admin tab is behind a capability, and every capability label exists", () => {
    capabilities.ADMIN_TABS.forEach((tab) => {
      expect(capabilities.CAPABILITY_ROLES[tab.capability]).toBeDefined();
    });
  });

  test("the executive holds every capability", () => {
    ["president", "vice_president", "admin"].forEach((role) => {
      const held = capabilitiesFor(role, []);
      expect(held.sort()).toEqual(Object.keys(capabilities.CAPABILITY_ROLES).sort());
    });
  });

  test("a trainer runs puzzles end to end, apart from the destructive and club-wide steps", () => {
    ["trainer", "vice_head_trainer", "member_trainer"].forEach((role) => {
      const held = capabilitiesFor(role, []);
      expect(hasCapability(held, "puzzle.view")).toBe(true);
      expect(hasCapability(held, "puzzle.edit")).toBe(true);
      expect(hasCapability(held, "puzzle.create")).toBe(true);
      expect(hasCapability(held, "puzzle.manage")).toBe(false);
      expect(hasCapability(held, "training.view")).toBe(true);
      expect(hasCapability(held, "training.manage")).toBe(true);
    });
  });

  test("member_trainer carries the same rights as trainer", () => {
    expect(capabilitiesFor("member_trainer", []).sort()).toEqual(capabilitiesFor("trainer", []).sort());
    expect(capabilitiesFor("member_trainer", []).sort()).toEqual(capabilitiesFor("vice_head_trainer", []).sort());
  });

  test("the Organizing Committee keeps the destructive puzzle steps", () => {
    ["oc", "vice_head_oc", "member_oc"].forEach((role) => {
      const held = capabilitiesFor(role, []);
      expect(hasCapability(held, "puzzle.manage")).toBe(true);
      expect(hasCapability(held, "tournament.manage")).toBe(true);
      expect(hasCapability(held, "training.view")).toBe(false);
    });
  });

  test("HR reviews applications and members but cannot assign club roles", () => {
    ["hr", "vice_head_hr"].forEach((role) => {
      const held = capabilitiesFor(role, []);
      expect(hasCapability(held, "applications.review")).toBe(true);
      expect(hasCapability(held, "users.manage")).toBe(true);
      expect(hasCapability(held, "roles.manage")).toBe(false);
      expect(hasCapability(held, "users.delete")).toBe(false);
      expect(hasCapability(held, "puzzle.view")).toBe(false);
    });
  });

  test("PR and Multimedia speak for the club but do not run tournaments", () => {
    ["pr", "vice_head_pr", "member_pr", "media", "vice_head_media"].forEach((role) => {
      const held = capabilitiesFor(role, []);
      expect(hasCapability(held, "broadcast.send")).toBe(true);
      expect(hasCapability(held, "tournament.manage")).toBe(false);
      expect(hasCapability(held, "puzzle.view")).toBe(false);
    });
    // A multimedia member has no club-wide voice; the head and vice head do.
    expect(hasCapability(capabilitiesFor("member_media", []), "broadcast.send")).toBe(false);
  });

  test("a plain member and a trainee hold nothing", () => {
    ["member", "trainee", "someone-unknown"].forEach((role) => {
      expect(capabilitiesFor(role, [])).toEqual([]);
      expect(tabsFor(role, [])).toEqual([]);
      expect(defaultTabFor(role, [])).toBeNull();
    });
  });

  test("club roles are combined, not collapsed to the highest one", () => {
    const held = capabilitiesFor("member", [
      { department: "Training & Masterclasses", position: "Member" },
      { department: "Tournament Organizing Committee", position: "Member" }
    ]);
    expect(hasCapability(held, "puzzle.edit")).toBe(true);
    expect(hasCapability(held, "tournament.manage")).toBe(true);
    expect(hasCapability(held, "training.manage")).toBe(true);
  });

  test("a department without a recognised position still counts as that department", () => {
    const held = capabilitiesFor("member", [{ department: "Tournament Organizing Committee", position: "Deputy" }]);
    expect(hasCapability(held, "tournament.manage")).toBe(true);
  });

  test("malformed club role data is ignored instead of throwing", () => {
    expect(() => capabilitiesFor("member", {})).not.toThrow();
    expect(capabilitiesFor("member", [null, "trainer", 7])).toEqual([]);
    expect(() => capabilitiesFor(undefined, undefined)).not.toThrow();
  });

  test("tabs follow the table, in dashboard order", () => {
    expect(tabsFor("president", [])).toEqual(capabilities.ADMIN_TABS.map((tab) => tab.id));
    expect(tabsFor("member_trainer", [])).toEqual(["manage-puzzles", "training-tracks"]);
    expect(tabsFor("hr", [])).toEqual(["applications", "manage-users", "broadcast", "inquiries", "training-tracks"]);
    expect(tabsFor("member_pr", [])).toEqual(["broadcast", "inquiries"]);
  });

  test("the dashboard lands each role on a section it can actually open", () => {
    ["president", "hr", "oc", "member_oc", "pr", "media", "trainer", "member_trainer"].forEach((role) => {
      const landing = defaultTabFor(role, []);
      expect(tabsFor(role, [])).toContain(landing);
    });
    expect(defaultTabFor("president", [])).toBe("add-tournament");
    expect(defaultTabFor("hr", [])).toBe("applications");
    expect(defaultTabFor("member_pr", [])).toBe("broadcast");
    expect(defaultTabFor("trainer", [])).toBe("training-tracks");
  });

  test("the ADMIN_EMAILS accounts hold every capability", () => {
    const held = capabilities.capabilitiesForUser({ email: "boss@example.com", role: "member" }, {
      isAdminEmail: (email) => email === "boss@example.com"
    });
    expect(held.sort()).toEqual(Object.keys(capabilities.CAPABILITY_ROLES).sort());
  });
});
