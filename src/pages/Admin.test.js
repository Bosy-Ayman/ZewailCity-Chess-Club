import {
  canCreatePuzzleChallenge,
  canEditPuzzleContent,
  canManagePuzzleChallenges,
  canViewTrainingAnalytics,
  getAccessibleAdminTabs
} from "../utils/adminAccess";

describe("training analytics permissions", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test.each(["admin", "president", "vice_president", "hr", "vice_head_hr", "trainer", "vice_head_trainer"])(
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

  test.each([
    ["vice_head_oc", "Tournament Organizing Committee", "add-tournament"],
    ["vice_head_hr", "Human Resources", "applications"],
    ["vice_head_pr", "Public Relations", "broadcast"],
    ["vice_head_media", "Multimedia & Design", "broadcast"],
    ["vice_head_trainer", "Training & Masterclasses", "manage-puzzles"]
  ])("grants %s the corresponding department access", (role, department, tab) => {
    expect(getAccessibleAdminTabs(role)).toContain(tab);
    localStorage.setItem("userClubRoles", JSON.stringify([{ department, position: "Vice Head" }]));
    expect(getAccessibleAdminTabs("member")).toContain(tab);
  });

  test("trainer members can view analytics and edit puzzles without destructive controls", () => {
    const trainerMember = [{ department: "Training & Masterclasses", position: "Member" }];
    expect(canViewTrainingAnalytics("member_trainer", trainerMember)).toBe(true);
    expect(getAccessibleAdminTabs("member_trainer")).toEqual(["manage-puzzles", "training-tracks"]);
    expect(canEditPuzzleContent("member_trainer", trainerMember)).toBe(true);
    expect(canManagePuzzleChallenges("member_trainer", trainerMember)).toBe(false);
    localStorage.setItem("userClubRoles", JSON.stringify(trainerMember));
    expect(getAccessibleAdminTabs("member")).toEqual(["manage-puzzles", "training-tracks"]);
    expect(canEditPuzzleContent("member", trainerMember)).toBe(true);
    expect(canManagePuzzleChallenges("member", trainerMember)).toBe(false);
  });

  // Trainers build and edit puzzles; deleting a challenge, removing a participant,
  // announcing the podium and sending certificates stay with the OC and the executive.
  test("the destructive puzzle steps stay with the OC", () => {
    expect(canManagePuzzleChallenges("member_oc", [])).toBe(true);
    expect(canManagePuzzleChallenges("president", [])).toBe(true);
    expect(canManagePuzzleChallenges("trainer", [])).toBe(false);
    expect(canManagePuzzleChallenges("vice_head_trainer", [])).toBe(false);
    expect(canManagePuzzleChallenges("member_trainer", [])).toBe(false);
  });

  test("trainers create whole challenges, member trainers included", () => {
    ["trainer", "vice_head_trainer", "member_trainer"].forEach(role => {
      expect(canCreatePuzzleChallenge(role, [])).toBe(true);
      expect(canEditPuzzleContent(role, [])).toBe(true);
    });
    expect(canCreatePuzzleChallenge("member", [])).toBe(false);
    expect(canCreatePuzzleChallenge("member_pr", [])).toBe(false);
    expect(canCreatePuzzleChallenge("member_oc", [])).toBe(true);
  });

  test("does not grant access for unrelated club roles or malformed role data", () => {
    expect(canViewTrainingAnalytics("member_oc", [
      { department: "Tournament Organizing Committee", position: "Head" }
    ])).toBe(false);
    expect(canViewTrainingAnalytics("member_oc", {})).toBe(false);
    expect(canManagePuzzleChallenges("member", [null])).toBe(false);
  });
});
