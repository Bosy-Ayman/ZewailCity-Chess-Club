'use strict';

// The one permission table. This file is the source: the API requires it from here, so the
// serverless function bundle never needs a file outside its own directory. src/utils/capabilities.js
// is a byte-for-byte copy for the browser bundle (CRA will not import from outside src/), and
// src/utils/capabilitiesCopy.test.js fails if the two ever drift apart. Run
// `npm run sync-capabilities` after editing this file.
//
// Every role check in this app used to be written by hand, and the copies drifted apart:
// src/utils/adminAccess.js, Header.jsx, Admin.jsx and server/server.js each had their own
// list of who may do what. A trainer could open the Chess Puzzles tab and the server then
// refused every puzzle write, because the server's staff list never mentioned trainers at
// all. This file is now the only place where a role becomes a permission: the server
// requires it, the client imports it, and the admin tabs, buttons and fetch guards are all
// derived from the same table.
//
// To change who may do something, edit CAPABILITY_ROLES below. That is the whole change.

// Every role key the app understands. A member's clubRoles are turned into these keys.
const ROLE_KEYS = [
  'president', 'vice_president',
  'oc', 'vice_head_oc', 'member_oc',
  'hr', 'vice_head_hr', 'member_hr',
  'pr', 'vice_head_pr', 'member_pr',
  'media', 'vice_head_media', 'member_media',
  'trainer', 'vice_head_trainer', 'member_trainer',
  'trainee', 'member'
];

// Shorthand for the groups the matrix below is written in.
const GROUPS = {
  exec: ['president', 'vice_president'],
  oc: ['oc', 'vice_head_oc', 'member_oc'],
  ocLead: ['oc', 'vice_head_oc'],
  hrLead: ['hr', 'vice_head_hr'],
  pr: ['pr', 'vice_head_pr', 'member_pr'],
  mediaLead: ['media', 'vice_head_media'],
  trainerAll: ['trainer', 'vice_head_trainer', 'member_trainer'],
  trainerLead: ['trainer', 'vice_head_trainer']
};

// Which roles hold which capability. This is the table.
const CAPABILITY_ROLES = {
  // Tournaments belong to the Organizing Committee.
  'tournament.manage': [...GROUPS.exec, ...GROUPS.oc],
  'tournament.feedback.view': [...GROUPS.exec, ...GROUPS.oc],

  // Chess Hub: the OC registers club tournaments and verifies results. Only the executive
  // removes one, because the archive of results is not recoverable.
  'chesshub.manage': [...GROUPS.exec, ...GROUPS.oc],
  'chesshub.delete': [...GROUPS.exec],

  // Collegiate Chess League: the admin approves player requests and places them on a team.
  'ccl.manage': [...GROUPS.exec, ...GROUPS.oc],

  // Puzzles: the OC runs the arena, Training writes the puzzles. Trainers build challenges
  // from scratch and add, edit and delete the puzzles in them. The club-wide and destructive
  // steps stay with the OC and the executive: deleting a challenge, removing a participant
  // from a running one, announcing the podium, and sending certificates.
  'puzzle.view': [...GROUPS.exec, ...GROUPS.oc, ...GROUPS.trainerAll],
  'puzzle.edit': [...GROUPS.exec, ...GROUPS.oc, ...GROUPS.trainerAll],
  'puzzle.create': [...GROUPS.exec, ...GROUPS.oc, ...GROUPS.trainerAll],
  'puzzle.manage': [...GROUPS.exec, ...GROUPS.oc],

  // Announcements: the OC writes them, the executive publishes and deletes them.
  'announcements.manage': [...GROUPS.exec, ...GROUPS.oc],
  'announcements.publish': [...GROUPS.exec],

  // Member records: HR keeps the roster. Assigning roles and deleting an account stay with
  // the executive, so HR cannot hand itself a higher role.
  'users.view': [...GROUPS.exec, ...GROUPS.hrLead, ...GROUPS.oc, ...GROUPS.pr, ...GROUPS.mediaLead],
  'users.manage': [...GROUPS.exec, ...GROUPS.hrLead],
  'users.delete': [...GROUPS.exec],
  // Assigning club roles is how someone could promote themselves, so it stays with the
  // executive even though HR edits the rest of a member's record.
  'roles.manage': [...GROUPS.exec],
  'members.chesscom': [...GROUPS.exec, ...GROUPS.hrLead],
  // Executive-only member data: private contact details, another member's photo, the
  // puzzle progress history, and the admin view of the member list.
  'members.admin': [...GROUPS.exec],

  // Applications: HR reviews them, the executive signs off.
  'applications.review': [...GROUPS.exec, ...GROUPS.hrLead],

  // Broadcast and the contact inbox: the departments that speak for the club in public.
  'broadcast.send': [...GROUPS.exec, ...GROUPS.hrLead, ...GROUPS.pr, ...GROUPS.mediaLead],
  'broadcast.delete': [...GROUPS.exec],
  'inquiries.manage': [...GROUPS.exec, ...GROUPS.hrLead, ...GROUPS.ocLead, ...GROUPS.pr, ...GROUPS.mediaLead],

  // Club history is an executive record.
  'history.manage': [...GROUPS.exec],

  // Downloads, in two tiers. The working sheets are how the Organizing Committee runs a
  // tournament - tomorrow's pairings, the standings, the CSV, the board sheet they print - so
  // they keep them. The pictures that carry the club's name out into the world - the prediction
  // results, the social canvases, the bracket pictures - stay with the executive, because a
  // wrong one cannot be recalled once it has been posted.
  'exports.download': [...GROUPS.exec],
  'exports.sheets': [...GROUPS.exec, ...GROUPS.oc],

  // Training: trainers mark attendance and record assessments; HR and the executive read.
  'training.view': [...GROUPS.exec, ...GROUPS.trainerAll, ...GROUPS.hrLead],
  'training.manage': [...GROUPS.exec, ...GROUPS.trainerAll]
};

const CAPABILITY_LABELS = {
  'tournament.manage': 'tournament staff',
  'tournament.feedback.view': 'tournament staff',
  'chesshub.manage': 'Chess Nights admin',
  'chesshub.delete': 'executive',
  'puzzle.view': 'puzzle staff',
  'puzzle.edit': 'puzzle staff',
  'puzzle.create': 'puzzle staff',
  'puzzle.manage': 'puzzle admin',
  'announcements.manage': 'announcement editor',
  'announcements.publish': 'executive',
  'users.view': 'member directory',
  'users.manage': 'member records',
  'users.delete': 'executive',
  'roles.manage': 'executive',
  'members.chesscom': 'member records',
  'members.admin': 'executive',
  'applications.review': 'applications reviewer',
  'broadcast.send': 'broadcast',
  'broadcast.delete': 'executive',
  'inquiries.manage': 'inquiries',
  'history.manage': 'executive',
  'exports.download': 'admin',
  'exports.sheets': 'tournament staff',
  'training.view': 'training staff',
  'training.manage': 'training staff',
  'ccl.manage': 'CCL admin'
};

// The admin dashboard's sections, in the order they are listed, each behind one capability.
const ADMIN_TABS = [
  { id: 'chess-hub', capability: 'chesshub.manage', label: 'Chess Nights', icon: '⚔️' },
  { id: 'add-tournament', capability: 'tournament.manage', label: 'Add Tournament', icon: '➕' },
  { id: 'tournaments-list', capability: 'tournament.manage', label: 'Manage Tournaments', icon: '🏆' },
  { id: 'applications', capability: 'applications.review', label: 'Applications', icon: '📋' },
  { id: 'manage-users', capability: 'users.manage', label: 'Manage Users', icon: '👥' },
  { id: 'manage-puzzles', capability: 'puzzle.view', label: 'Chess Puzzles', icon: '🧩' },
  { id: 'announcements', capability: 'announcements.manage', label: 'Announcements', icon: '📰' },
  { id: 'broadcast', capability: 'broadcast.send', label: 'Broadcast & Email', icon: '📢' },
  { id: 'inquiries', capability: 'inquiries.manage', label: 'Inquiries & Messages', icon: '📬' },
  { id: 'tournament-feedback', capability: 'tournament.feedback.view', label: 'Tournament Feedback', icon: '💬' },
  { id: 'training-tracks', capability: 'training.view', label: 'Club Data & Training Analytics', icon: '🎓' }
];

// Which section a role lands on when it opens the dashboard and has not asked for one.
const DEFAULT_TAB_PREFERENCE = [
  'add-tournament',
  'applications',
  'broadcast',
  'training-tracks',
  'manage-puzzles',
  'chess-hub',
  'manage-users',
  'inquiries',
  'tournament-feedback',
  'tournaments-list',
  'announcements'
];

// A clubRoles entry is a {department, position} pair; this turns it into a role key.
const CLUB_ROLE_KEYS = [
  ['Executive High Board', 'President', 'president'],
  ['Executive High Board', 'Vice President', 'vice_president'],
  ['Tournament Organizing Committee', 'Head', 'oc'],
  ['Tournament Organizing Committee', 'Vice Head', 'vice_head_oc'],
  ['Tournament Organizing Committee', 'Member', 'member_oc'],
  ['Human Resources', 'Head', 'hr'],
  ['Human Resources', 'Vice Head', 'vice_head_hr'],
  ['Human Resources', 'Member', 'member_hr'],
  ['Public Relations', 'Head', 'pr'],
  ['Public Relations', 'Vice Head', 'vice_head_pr'],
  ['Public Relations', 'Member', 'member_pr'],
  ['Multimedia & Design', 'Head', 'media'],
  ['Multimedia & Design', 'Vice Head', 'vice_head_media'],
  ['Multimedia & Design', 'Member', 'member_media'],
  ['Training & Masterclasses', 'Head', 'trainer'],
  ['Training & Masterclasses', 'Vice Head', 'vice_head_trainer'],
  ['Training & Masterclasses', 'Member', 'member_trainer'],
  ['Trainee Development Pathway', 'Trainee', 'trainee']
];

// A department with no recognised position still belongs to the department: someone listed
// as "Member of OC" is OC staff even if the position string is spelled differently.
const DEPARTMENT_FALLBACK_KEYS = [
  ['Executive High Board', 'president'],
  ['Tournament Organizing Committee', 'member_oc'],
  ['Human Resources', 'member_hr'],
  ['Public Relations', 'member_pr'],
  ['Multimedia & Design', 'member_media'],
  ['Training & Masterclasses', 'member_trainer'],
  ['Trainee Development Pathway', 'trainee']
];

const normalise = (value) => String(value === undefined || value === null ? '' : value).trim().toLowerCase();

const asClubRoleList = (clubRoles) => (
  Array.isArray(clubRoles) ? clubRoles.filter((role) => role && typeof role === 'object') : []
);

// Every role key a member holds, not just the highest one. Someone who is both a trainer and
// an OC member keeps both jobs.
const roleKeysFromClubRoles = (clubRoles) => {
  const keys = new Set();
  asClubRoleList(clubRoles).forEach((role) => {
    const department = normalise(role.department);
    const position = normalise(role.position);
    const exact = CLUB_ROLE_KEYS.find(([dept, pos]) => normalise(dept) === department && normalise(pos) === position);
    if (exact) {
      keys.add(exact[2]);
      return;
    }
    const fallback = DEPARTMENT_FALLBACK_KEYS.find(([dept]) => normalise(dept) === department);
    if (fallback) keys.add(fallback[1]);
  });
  return [...keys];
};

// The role keys for a signed-in member: their club roles plus the legacy single role string
// the account still carries. 'admin' is the old high-board flag and counts as the president.
const roleKeysFor = ({ role, clubRoles } = {}) => {
  const keys = new Set(roleKeysFromClubRoles(clubRoles));
  const legacy = normalise(role);
  if (legacy === 'admin') keys.add('president');
  else if (ROLE_KEYS.includes(legacy)) keys.add(legacy);
  if (keys.size === 0) keys.add('member');
  return [...keys];
};

const capabilitiesForRoleKeys = (roleKeys) => {
  const held = new Set(roleKeys || []);
  return Object.keys(CAPABILITY_ROLES).filter((capability) => (
    CAPABILITY_ROLES[capability].some((roleKey) => held.has(roleKey))
  ));
};

const capabilitiesFor = (role, clubRoles) => capabilitiesForRoleKeys(roleKeysFor({ role, clubRoles }));

const hasCapability = (capabilities, capability) => (
  Array.isArray(capabilities) && capabilities.includes(capability)
);

// A server-side user record, plus the ADMIN_EMAILS escape hatch that already existed.
const capabilitiesForUser = (user, { isAdminEmail = () => false } = {}) => {
  if (isAdminEmail(user && user.email)) return Object.keys(CAPABILITY_ROLES);
  return capabilitiesFor(user && user.role, user && user.clubRoles);
};

const tabsForCapabilities = (capabilities) => (
  ADMIN_TABS.filter((tab) => hasCapability(capabilities, tab.capability)).map((tab) => tab.id)
);

const tabsFor = (role, clubRoles) => tabsForCapabilities(capabilitiesFor(role, clubRoles));

const defaultTabForCapabilities = (capabilities) => {
  const tabs = tabsForCapabilities(capabilities);
  const preferred = DEFAULT_TAB_PREFERENCE.find((tabId) => tabs.includes(tabId));
  return preferred || tabs[0] || null;
};

const defaultTabFor = (role, clubRoles) => defaultTabForCapabilities(capabilitiesFor(role, clubRoles));

// The admin sections a member can open, ready for the navigation drawer.
const managementLinksFor = (capabilities) => (
  ADMIN_TABS
    .filter((tab) => hasCapability(capabilities, tab.capability))
    .map((tab) => ({ id: tab.id, label: tab.label, icon: tab.icon, to: `/admin?tab=${tab.id}` }))
);

const labelForCapability = (capability) => CAPABILITY_LABELS[capability] || 'staff';

module.exports = {
  ROLE_KEYS,
  CAPABILITY_ROLES,
  CAPABILITY_LABELS,
  ADMIN_TABS,
  DEFAULT_TAB_PREFERENCE,
  CLUB_ROLE_KEYS,
  roleKeysFromClubRoles,
  roleKeysFor,
  capabilitiesForRoleKeys,
  capabilitiesFor,
  capabilitiesForUser,
  hasCapability,
  tabsForCapabilities,
  tabsFor,
  defaultTabForCapabilities,
  defaultTabFor,
  managementLinksFor,
  labelForCapability
};
