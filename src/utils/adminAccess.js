import capabilities from "./capabilities";

// Client-side access checks. Every one of these reads the shared capability table in
// ./capabilities.js, so a tab, a button and the server's own guard can never disagree again.

const getStoredUserClubRoles = () => {
  try {
    const storedRoles = JSON.parse(localStorage.getItem("userClubRoles") || "[]");
    return Array.isArray(storedRoles) ? storedRoles.filter(role => role && typeof role === "object") : [];
  } catch {
    return [];
  }
};

const getStoredUserRole = () => localStorage.getItem("userRole") || "member";

export const getUserCapabilities = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  capabilities.capabilitiesFor(userRole, userClubRoles)
);

export const can = (capability, userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  capabilities.hasCapability(getUserCapabilities(userRole, userClubRoles), capability)
);

export const canViewTrainingAnalytics = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  can("training.view", userRole, userClubRoles)
);

export const canManagePuzzleChallenges = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  can("puzzle.manage", userRole, userClubRoles)
);

export const canEditPuzzleContent = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  can("puzzle.edit", userRole, userClubRoles)
);

// Creating a whole challenge. Trainers hold this; deleting a challenge, removing a
// participant, announcing the podium and sending certificates stay with the OC (puzzle.manage).
export const canCreatePuzzleChallenge = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  can("puzzle.create", userRole, userClubRoles)
);

export const getAccessibleAdminTabs = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  capabilities.tabsForCapabilities(getUserCapabilities(userRole, userClubRoles))
);

export const getDefaultAdminTab = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  capabilities.defaultTabForCapabilities(getUserCapabilities(userRole, userClubRoles))
);

export const getAdminSectionLinks = (userRole = getStoredUserRole(), userClubRoles = getStoredUserClubRoles()) => (
  capabilities.managementLinksFor(getUserCapabilities(userRole, userClubRoles))
);
