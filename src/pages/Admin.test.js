import {
  canViewTrainingAnalytics,
  getAccessibleAdminTabs
} from "../utils/adminAccess";

describe("training analytics permissions", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test.each(["admin", "president", "vice_president", "hr", "trainer"])(
    "allows %s to view the training analytics tab",
    role => {
      expect(canViewTrainingAnalytics(role, [])).toBe(true);
      expect(getAccessibleAdminTabs(role)).toContain("training-tracks");
    }
  );

  test.each(["member", "oc", "member_oc", "pr", "media"])(
    "denies %s access to the training analytics tab",
    role => {
      expect(canViewTrainingAnalytics(role, [])).toBe(false);
      expect(getAccessibleAdminTabs(role)).not.toContain("training-tracks");
    }
  );

  test("allows training and HR heads assigned through club roles", () => {
    expect(canViewTrainingAnalytics("member_oc", [
      { department: "Training & Masterclasses", position: "Head" }
    ])).toBe(true);
    expect(canViewTrainingAnalytics("member_pr", [
      { department: "Human Resources", position: "Head" }
    ])).toBe(true);
  });

  test("does not grant access for unrelated club roles or malformed role data", () => {
    expect(canViewTrainingAnalytics("member_oc", [
      { department: "Tournament Organizing Committee", position: "Head" }
    ])).toBe(false);
    expect(canViewTrainingAnalytics("member_oc", {})).toBe(false);
  });
});
