const FULL_ACCESS_ROLES = new Set(['admin', 'president', 'vice_president']);
const PROTECTED_ROLES = new Set(['admin', 'president']);
const SCOPED_DEPARTMENTS = new Set([
  'Tournament Organizing Committee',
  'Public Relations',
  'Multimedia & Design',
  'Training & Masterclasses'
]);

const ROLE_TO_DEPARTMENT_FALLBACK = {
  president: [{ department: 'Executive High Board', position: 'President' }],
  vice_president: [{ department: 'Executive High Board', position: 'Vice President' }],
  oc: [{ department: 'Tournament Organizing Committee', position: 'Head' }],
  vice_head_oc: [{ department: 'Tournament Organizing Committee', position: 'Vice Head' }],
  member_oc: [{ department: 'Tournament Organizing Committee', position: 'Member' }],
  hr: [{ department: 'Human Resources', position: 'Head' }],
  vice_head_hr: [{ department: 'Human Resources', position: 'Vice Head' }],
  member_hr: [{ department: 'Human Resources', position: 'Member' }],
  pr: [{ department: 'Public Relations', position: 'Head' }],
  vice_head_pr: [{ department: 'Public Relations', position: 'Vice Head' }],
  member_pr: [{ department: 'Public Relations', position: 'Member' }],
  media: [{ department: 'Multimedia & Design', position: 'Head' }],
  vice_head_media: [{ department: 'Multimedia & Design', position: 'Vice Head' }],
  member_media: [{ department: 'Multimedia & Design', position: 'Member' }],
  trainer: [{ department: 'Training & Masterclasses', position: 'Head' }],
  vice_head_trainer: [{ department: 'Training & Masterclasses', position: 'Vice Head' }],
  member_trainer: [{ department: 'Training & Masterclasses', position: 'Member' }],
  trainee: [{ department: 'Trainee Development Pathway', position: 'Trainee' }]
};

const getNormalizedClubRoles = (user) => {
  if (Array.isArray(user?.clubRoles) && user.clubRoles.length > 0) {
    return user.clubRoles
      .filter((r) => r && r.department)
      .map((r) => ({
        department: String(r.department).trim(),
        position: String(r.position || '').trim()
      }));
  }
  const roleKey = String(user?.role || '').trim().toLowerCase();
  return ROLE_TO_DEPARTMENT_FALLBACK[roleKey] || [];
};

const isProtectedAccount = (user, isAdminEmailFn = () => false) => {
  if (!user) return false;
  const role = String(user.role || '').trim().toLowerCase();
  if (PROTECTED_ROLES.has(role)) return true;
  if (isAdminEmailFn(user.email)) return true;
  const roles = getNormalizedClubRoles(user);
  return roles.some(
    (r) => r.department === 'Executive High Board' && r.position === 'President'
  );
};

const isAdminOrPresident = (user, isAdminEmailFn = () => false) =>
  isProtectedAccount(user, isAdminEmailFn);

const isFullModerationStaff = (user, isAdminEmailFn = () => false) => {
  if (!user) return false;
  const role = String(user.role || '').trim().toLowerCase();
  if (FULL_ACCESS_ROLES.has(role) || isAdminEmailFn(user.email)) return true;
  if (['hr', 'vice_head_hr', 'member_hr'].includes(role)) return true;
  const roles = getNormalizedClubRoles(user);
  return roles.some(
    (r) =>
      (r.department === 'Executive High Board' &&
        (r.position === 'President' || r.position === 'Vice President')) ||
      r.department === 'Human Resources'
  );
};

const getScopedHeadDepartments = (user) => {
  const roles = getNormalizedClubRoles(user);
  const depts = new Set();
  for (const r of roles) {
    if (
      SCOPED_DEPARTMENTS.has(r.department) &&
      (r.position === 'Head' || r.position === 'Vice Head')
    ) {
      depts.add(r.department);
    }
  }
  return Array.from(depts);
};

const getUserDepartments = (user, extraRoles = []) => {
  const roles = [...getNormalizedClubRoles(user), ...(Array.isArray(extraRoles) ? extraRoles : [])];
  return Array.from(new Set(roles.map((r) => String(r?.department || '').trim()).filter(Boolean)));
};

const isSameUser = (a, b) => Boolean(a && b && String(a._id) === String(b._id));

const canViewMemberHistory = (actor, target, isAdminEmailFn = () => false) => {
  if (!actor || !target) return { allowed: false, scope: 'none' };
  if (isFullModerationStaff(actor, isAdminEmailFn)) {
    return { allowed: true, scope: 'staff_full' };
  }
  const actorDepts = getScopedHeadDepartments(actor);
  if (actorDepts.length > 0) {
    const targetDepts = getUserDepartments(target);
    if (actorDepts.some((d) => targetDepts.includes(d))) {
      return { allowed: true, scope: 'staff_department' };
    }
  }
  if (isSameUser(actor, target)) {
    return { allowed: true, scope: 'self' };
  }
  return { allowed: false, scope: 'none' };
};

const hasClubDepartmentRole = (user) => getNormalizedClubRoles(user).length > 0;

const canReviewMember = (actor, target, isAdminEmailFn = () => false) => {
  if (!actor || !target) return { allowed: false, reason: 'User not found.' };
  if (isSameUser(actor, target)) {
    return { allowed: false, reason: 'You cannot rate or review yourself.' };
  }
  if (!hasClubDepartmentRole(target)) {
    return { allowed: false, reason: 'General ZC Students with no club role cannot receive reviews or warnings.' };
  }
  if (isFullModerationStaff(actor, isAdminEmailFn)) {
    return { allowed: true };
  }
  const actorDepts = getScopedHeadDepartments(actor);
  if (actorDepts.length > 0) {
    const targetDepts = getUserDepartments(target);
    if (actorDepts.some((d) => targetDepts.includes(d))) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Department Heads and Vice Heads can only review members of their own department.' };
  }
  return { allowed: false, reason: 'Staff permission required to submit feedback.' };
};

const canWarnMember = (actor, target, isAdminEmailFn = () => false) => {
  if (!actor || !target) return { allowed: false, reason: 'User not found.' };
  if (isSameUser(actor, target)) {
    return { allowed: false, reason: 'You cannot issue a warning to yourself.' };
  }
  if (isProtectedAccount(target, isAdminEmailFn)) {
    return { allowed: false, reason: 'Admin and President accounts cannot receive warnings or role removal.' };
  }
  return canReviewMember(actor, target, isAdminEmailFn);
};

const canRevokeWarning = (actor, target, warning, isAdminEmailFn = () => false) => {
  if (!actor || !target || !warning) return { allowed: false, reason: 'Warning or user not found.' };
  if (isSameUser(actor, target)) {
    return { allowed: false, reason: 'You cannot revoke your own warning.' };
  }
  if (isFullModerationStaff(actor, isAdminEmailFn)) {
    return { allowed: true };
  }
  const actorDepts = getScopedHeadDepartments(actor);
  if (actorDepts.length > 0) {
    const targetDepts = getUserDepartments(target, warning.removedRolesSnapshot?.clubRoles || []);
    if (actorDepts.some((d) => targetDepts.includes(d))) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Department Heads and Vice Heads can only revoke warnings for members of their own department.' };
  }
  return { allowed: false, reason: 'Staff permission required to revoke warnings.' };
};

const canRestoreRoles = (actor, isAdminEmailFn = () => false) => {
  if (!actor) return { allowed: false, reason: 'Authentication required.' };
  if (isAdminOrPresident(actor, isAdminEmailFn)) {
    return { allowed: true };
  }
  return { allowed: false, reason: 'Only Admin or President can restore removed department roles.' };
};

const RATING_KEYS = ['attendance', 'taskCommitment', 'teamwork', 'initiative', 'communication'];

const validateFeedbackPayload = (body = {}) => {
  const period = String(body.period || '').trim();
  if (period.length < 3 || period.length > 60) {
    return { valid: false, error: 'Review period must be between 3 and 60 characters.' };
  }

  const rawRatings = body.ratings || {};
  const ratings = {};
  let sum = 0;
  for (const key of RATING_KEYS) {
    const num = Number(rawRatings[key]);
    if (!Number.isInteger(num) || num < 1 || num > 5) {
      return { valid: false, error: `Rating for ${key} must be an integer between 1 and 5.` };
    }
    ratings[key] = num;
    sum += num;
  }
  const averageRating = Math.round((sum / RATING_KEYS.length) * 100) / 100;

  const strength = String(body.strength || '').trim();
  if (strength.length < 10 || strength.length > 1200) {
    return { valid: false, error: 'Strength with specific example must be between 10 and 1200 characters.' };
  }

  const improvement = String(body.improvement || '').trim();
  if (improvement.length < 10 || improvement.length > 1200) {
    return { valid: false, error: 'Improvement point with specific example must be between 10 and 1200 characters.' };
  }

  const extraNotes = String(body.extraNotes || '').trim();
  if (extraNotes.length > 1200) {
    return { valid: false, error: 'Extra notes must not exceed 1200 characters.' };
  }

  const internalNote = String(body.internalNote || '').trim();
  if (internalNote.length > 1200) {
    return { valid: false, error: 'Internal staff note must not exceed 1200 characters.' };
  }

  return {
    valid: true,
    value: { period, ratings, averageRating, strength, improvement, extraNotes, internalNote }
  };
};

const validateWarningPayload = (body = {}) => {
  const reason = String(body.reason || '').trim();
  if (reason.length < 10 || reason.length > 1200) {
    return { valid: false, error: 'Warning reason must be between 10 and 1200 characters.' };
  }

  const eventDate = String(body.eventDate || '').trim();
  if (eventDate.length > 40) {
    return { valid: false, error: 'Event date is too long.' };
  }

  return { valid: true, value: { reason, eventDate } };
};

const validateReasonPayload = (body = {}, label = 'Reason') => {
  const reason = String(body.reason || '').trim();
  if (reason.length < 5 || reason.length > 600) {
    return { valid: false, error: `${label} must be between 5 and 600 characters.` };
  }
  return { valid: true, value: reason };
};

const sanitizeFeedbackForMember = (feedback) => {
  if (!feedback || typeof feedback !== 'object') return feedback;
  const plain = typeof feedback.toObject === 'function' ? feedback.toObject() : { ...feedback };
  delete plain.internalNote;
  return plain;
};

/**
 * Pure helper for 3rd-warning role removal and 1-click role restoration.
 * Returns updated role state and whether roles were stripped/restored.
 */
const computeThirdWarningTransition = ({ activeCountAfterIssue, targetUser }) => {
  if (activeCountAfterIssue < 3) {
    return { rolesRemoved: false, removedRolesSnapshot: null };
  }
  const previousClubRoles = Array.isArray(targetUser.clubRoles)
    ? targetUser.clubRoles.map((r) => ({
        department: r.department,
        position: r.position,
        assignedAt: r.assignedAt || new Date()
      }))
    : [];
  const previousRole = String(targetUser.role || 'member');
  return {
    rolesRemoved: true,
    removedRolesSnapshot: {
      role: previousRole,
      clubRoles: previousClubRoles
    }
  };
};

module.exports = {
  RATING_KEYS,
  SCOPED_DEPARTMENTS,
  canRestoreRoles,
  canReviewMember,
  canRevokeWarning,
  canViewMemberHistory,
  canWarnMember,
  computeThirdWarningTransition,
  getNormalizedClubRoles,
  getScopedHeadDepartments,
  getUserDepartments,
  isAdminOrPresident,
  isFullModerationStaff,
  isProtectedAccount,
  sanitizeFeedbackForMember,
  validateFeedbackPayload,
  validateReasonPayload,
  validateWarningPayload
};
