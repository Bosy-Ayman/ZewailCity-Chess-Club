const getStoredUserClubRoles = () => {
  try {
    const storedRoles = JSON.parse(localStorage.getItem("userClubRoles") || "[]");
    return Array.isArray(storedRoles) ? storedRoles.filter(role => role && typeof role === "object") : [];
  } catch {
    return [];
  }
};

export const canViewTrainingAnalytics = (userRole, userClubRoles = getStoredUserClubRoles()) => (
  ['admin', 'president', 'vice_president', 'trainer', 'vice_head_trainer', 'member_trainer', 'hr', 'vice_head_hr'].includes(userRole) ||
  (Array.isArray(userClubRoles) && userClubRoles.some(role =>
    role &&
    (
      (role.department === 'Training & Masterclasses' && ['Head', 'Vice Head', 'Member'].includes(role.position)) ||
      (role.department === 'Human Resources' && ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position))
    )
  ))
);

export const getAccessibleAdminTabs = (userRole) => {
  const userClubRoles = getStoredUserClubRoles();

  const isExec = ['admin', 'president', 'vice_president'].includes(userRole);
  const isHeadHR = ['hr', 'vice_head_hr'].includes(userRole) || userClubRoles.some(role =>
    role.department === 'Human Resources' &&
    ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadOC = ['oc', 'vice_head_oc'].includes(userRole) || userClubRoles.some(role =>
    role.department === 'Tournament Organizing Committee' &&
    ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadPR = ['pr', 'vice_head_pr'].includes(userRole) || userClubRoles.some(role =>
    role.department === 'Public Relations' &&
    ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadMedia = ['media', 'vice_head_media'].includes(userRole) || userClubRoles.some(role =>
    role.department === 'Multimedia & Design' &&
    ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position)
  );
  const isHeadTrainer = ['trainer', 'vice_head_trainer'].includes(userRole) || userClubRoles.some(role =>
    role.department === 'Training & Masterclasses' &&
    ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position)
  );
  const isTrainer = userRole === 'member_trainer' || userClubRoles.some(role =>
    role.department === 'Training & Masterclasses' &&
    role.position === 'Member'
  );
  const isOCMember = userRole === 'member_oc' || userClubRoles.some(role =>
    role.department === 'Tournament Organizing Committee'
  );
  const isPRMember = userRole === 'member_pr' || userClubRoles.some(role =>
    role.department === 'Public Relations'
  );

  if (isExec) {
    // Every tab an executive can open. A tab missing from this list is not merely hidden:
    // the dashboard validates ?tab= against this list, so a link to a missing tab bounced
    // the viewer back to the default tab, which is why the Announcements tab appeared to
    // need several clicks. Keep this list in step with the nav items in Admin.jsx.
    return ["chess-hub", "add-tournament", "tournaments-list", "applications", "manage-users", "manage-puzzles", "announcements", "broadcast", "inquiries", "tournament-feedback", "training-tracks"];
  }

  const tabIds = [];
  if (isHeadHR) tabIds.push("manage-users", "applications", "broadcast", "inquiries");
  if (isHeadOC) tabIds.push("chess-hub", "add-tournament", "tournaments-list", "manage-puzzles", "announcements", "inquiries", "tournament-feedback");
  else if (isOCMember) tabIds.push("add-tournament", "tournaments-list", "manage-puzzles", "tournament-feedback");
  if (isHeadPR || isPRMember) tabIds.push("broadcast", "inquiries");
  if (isHeadMedia) tabIds.push("broadcast", "inquiries");
  if (isHeadTrainer || isTrainer) tabIds.push("manage-puzzles");
  if (canViewTrainingAnalytics(userRole, userClubRoles)) tabIds.push("training-tracks");

  return Array.from(new Set(tabIds));
};

export const canManagePuzzleChallenges = (userRole, userClubRoles = getStoredUserClubRoles()) => (
  ['admin', 'president', 'vice_president', 'oc', 'vice_head_oc', 'member_oc', 'trainer', 'vice_head_trainer'].includes(userRole) ||
  (Array.isArray(userClubRoles) && (
    userClubRoles.some(role => role && role.department === 'Tournament Organizing Committee') ||
    userClubRoles.some(role =>
      role &&
      role.department === 'Training & Masterclasses' &&
      ['Head', 'Vice Head', 'President', 'Vice President'].includes(role.position)
    )
  ))
);

export const canEditPuzzleContent = (userRole, userClubRoles = getStoredUserClubRoles()) => (
  canManagePuzzleChallenges(userRole, userClubRoles) ||
  userRole === 'member_trainer' ||
  (Array.isArray(userClubRoles) && userClubRoles.some(role =>
    role &&
    role.department === 'Training & Masterclasses' &&
    role.position === 'Member'
  ))
);
