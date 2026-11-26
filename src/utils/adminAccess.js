const getStoredUserClubRoles = () => {
  try {
    const storedRoles = JSON.parse(localStorage.getItem("userClubRoles") || "[]");
    return Array.isArray(storedRoles) ? storedRoles.filter(role => role && typeof role === "object") : [];
  } catch {
    return [];
  }
};

export const canViewTrainingAnalytics = (userRole, userClubRoles = getStoredUserClubRoles()) => (
  ['admin', 'president', 'vice_president', 'trainer', 'hr'].includes(userRole) ||
  (Array.isArray(userClubRoles) && userClubRoles.some(role =>
    role &&
    ['Training & Masterclasses', 'Human Resources'].includes(role.department) &&
    ['Head', 'President', 'Vice President'].includes(role.position)
  ))
);

export const getAccessibleAdminTabs = (userRole) => {
  const userClubRoles = getStoredUserClubRoles();

  const isExec = ['admin', 'president', 'vice_president'].includes(userRole);
  const isHeadHR = userRole === 'hr' || userClubRoles.some(role =>
    role.department === 'Human Resources' &&
    ['Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadOC = userRole === 'oc' || userClubRoles.some(role =>
    role.department === 'Tournament Organizing Committee' &&
    ['Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadPR = userRole === 'pr' || userClubRoles.some(role =>
    role.department === 'Public Relations' &&
    ['Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadMedia = userRole === 'media' || userClubRoles.some(role =>
    role.department === 'Multimedia & Design' &&
    ['Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadTrainer = userRole === 'trainer' || userClubRoles.some(role =>
    role.department === 'Training & Masterclasses' &&
    ['Head', 'President', 'Vice President'].includes(role.position)
  );
  const isOCMember = userRole === 'member_oc' || userClubRoles.some(role =>
    role.department === 'Tournament Organizing Committee'
  );
  const isPRMember = userRole === 'member_pr' || userClubRoles.some(role =>
    role.department === 'Public Relations'
  );

  if (isExec) {
    return ["add-tournament", "tournaments-list", "applications", "manage-users", "manage-puzzles", "broadcast", "inquiries", "tournament-feedback", "training-tracks"];
  }

  const tabIds = [];
  if (isHeadHR) tabIds.push("manage-users", "applications", "broadcast", "inquiries");
  if (isHeadOC) tabIds.push("add-tournament", "tournaments-list", "manage-puzzles", "inquiries", "tournament-feedback");
  else if (isOCMember) tabIds.push("add-tournament", "tournaments-list", "manage-puzzles", "tournament-feedback");
  if (isHeadPR || isPRMember) tabIds.push("broadcast", "inquiries");
  if (isHeadMedia) tabIds.push("broadcast", "inquiries");
  if (isHeadTrainer) tabIds.push("manage-puzzles");
  if (canViewTrainingAnalytics(userRole, userClubRoles)) tabIds.push("training-tracks");

  return Array.from(new Set(tabIds));
};
