const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canRestoreRoles,
  canReviewMember,
  canRevokeWarning,
  canViewMemberHistory,
  canWarnMember,
  computeThirdWarningTransition,
  sanitizeFeedbackForMember,
  validateFeedbackPayload,
  validateWarningPayload
} = require('./feedbackWarnings');

const admin = { _id: 'u-admin', email: 'chesszc@zewailcity.edu.eg', role: 'admin', clubRoles: [] };
const president = {
  _id: 'u-pres',
  email: 'pres@zewailcity.edu.eg',
  role: 'president',
  clubRoles: [{ department: 'Executive High Board', position: 'President' }]
};
const vp = {
  _id: 'u-vp',
  email: 'vp@zewailcity.edu.eg',
  role: 'vice_president',
  clubRoles: [{ department: 'Executive High Board', position: 'Vice President' }]
};
const hrMember = {
  _id: 'u-hr',
  email: 'hr@zewailcity.edu.eg',
  role: 'member',
  clubRoles: [{ department: 'Human Resources', position: 'Member' }]
};
const ocHead = {
  _id: 'u-oc-head',
  email: 'oc@zewailcity.edu.eg',
  role: 'oc',
  clubRoles: [{ department: 'Tournament Organizing Committee', position: 'Head' }]
};
const prViceHead = {
  _id: 'u-pr-vh',
  email: 'prvh@zewailcity.edu.eg',
  role: 'vice_head_pr',
  clubRoles: [{ department: 'Public Relations', position: 'Vice Head' }]
};
const ocMember = {
  _id: 'u-oc-mem',
  email: 'ocmem@zewailcity.edu.eg',
  role: 'member',
  clubRoles: [{ department: 'Tournament Organizing Committee', position: 'Member' }]
};
const prMember = {
  _id: 'u-pr-mem',
  email: 'prmem@zewailcity.edu.eg',
  role: 'member',
  clubRoles: [{ department: 'Public Relations', position: 'Member' }]
};
const student = { _id: 'u-student', email: 's@zewailcity.edu.eg', role: 'member', clubRoles: [] };

test('HR, Admin, President, and Vice President can review and warn any non-protected member', () => {
  for (const actor of [admin, president, vp, hrMember]) {
    assert.equal(canReviewMember(actor, ocMember).allowed, true);
    assert.equal(canWarnMember(actor, ocMember).allowed, true);
    assert.equal(canWarnMember(actor, prMember).allowed, true);
  }
});

test('Nobody can rate or warn themselves', () => {
  for (const actor of [admin, president, hrMember, ocHead]) {
    assert.equal(canReviewMember(actor, actor).allowed, false);
    assert.equal(canWarnMember(actor, actor).allowed, false);
  }
});

test('Admin and President accounts can never receive warnings', () => {
  assert.equal(canWarnMember(hrMember, admin).allowed, false);
  assert.equal(canWarnMember(hrMember, president).allowed, false);
  assert.equal(canWarnMember(vp, president).allowed, false);
  assert.equal(canWarnMember(president, admin).allowed, false);
});

test('Department Heads and Vice Heads are strictly scoped to their own department', () => {
  assert.equal(canReviewMember(ocHead, ocMember).allowed, true);
  assert.equal(canWarnMember(ocHead, ocMember).allowed, true);
  assert.equal(canReviewMember(ocHead, prMember).allowed, false);
  assert.equal(canWarnMember(ocHead, prMember).allowed, false);

  assert.equal(canReviewMember(prViceHead, prMember).allowed, true);
  assert.equal(canWarnMember(prViceHead, ocMember).allowed, false);
});

test('Regular members can only view their own history and cannot review or warn others', () => {
  assert.equal(canViewMemberHistory(ocMember, ocMember).scope, 'self');
  assert.equal(canViewMemberHistory(ocMember, prMember).allowed, false);
  assert.equal(canViewMemberHistory(student, ocMember).allowed, false);
  assert.equal(canReviewMember(ocMember, prMember).allowed, false);
  assert.equal(canWarnMember(student, ocMember).allowed, false);
});

test('General ZC Students with no club role cannot be reviewed or warned', () => {
  assert.equal(canReviewMember(admin, student).allowed, false);
  assert.equal(canReviewMember(hrMember, student).allowed, false);
  assert.equal(canWarnMember(president, student).allowed, false);
});

test('Revoke permissions follow HR/Exec global vs Head/Vice Head department rules', () => {
  const ocWarning = { _id: 'w1', removedRolesSnapshot: null };
  assert.equal(canRevokeWarning(hrMember, ocMember, ocWarning).allowed, true);
  assert.equal(canRevokeWarning(ocHead, ocMember, ocWarning).allowed, true);
  assert.equal(canRevokeWarning(prViceHead, ocMember, ocWarning).allowed, false);
  assert.equal(canRevokeWarning(ocHead, ocHead, ocWarning).allowed, false);
});

test('Only Admin or President can restore removed department roles', () => {
  assert.equal(canRestoreRoles(admin).allowed, true);
  assert.equal(canRestoreRoles(president).allowed, true);
  assert.equal(canRestoreRoles(vp).allowed, false);
  assert.equal(canRestoreRoles(hrMember).allowed, false);
  assert.equal(canRestoreRoles(ocHead).allowed, false);
});

test('3rd active warning captures all department roles for removal and restoration', () => {
  const multiRoleUser = {
    _id: 'u-multi',
    role: 'oc',
    clubRoles: [
      { department: 'Tournament Organizing Committee', position: 'Member' },
      { department: 'Training & Masterclasses', position: 'Member' }
    ]
  };

  const w1 = computeThirdWarningTransition({ activeCountAfterIssue: 1, targetUser: multiRoleUser });
  assert.equal(w1.rolesRemoved, false);

  const w2 = computeThirdWarningTransition({ activeCountAfterIssue: 2, targetUser: multiRoleUser });
  assert.equal(w2.rolesRemoved, false);

  const w3 = computeThirdWarningTransition({ activeCountAfterIssue: 3, targetUser: multiRoleUser });
  assert.equal(w3.rolesRemoved, true);
  assert.equal(w3.removedRolesSnapshot.role, 'oc');
  assert.equal(w3.removedRolesSnapshot.clubRoles.length, 2);
});

test('Feedback validation computes average rating and strips internalNote for members', () => {
  const validation = validateFeedbackPayload({
    period: 'December 2026',
    ratings: { attendance: 5, taskCommitment: 4, teamwork: 5, initiative: 4, communication: 5 },
    strength: 'Always arrived 15 minutes early to set up chess boards.',
    improvement: 'Send pairing updates earlier before the round starts.',
    internalNote: 'Private HR context only'
  });
  assert.equal(validation.valid, true);
  assert.equal(validation.value.averageRating, 4.6);

  const memberView = sanitizeFeedbackForMember({ ...validation.value, _id: 'f1' });
  assert.equal('internalNote' in memberView, false);

  assert.equal(validateWarningPayload({ reason: 'short' }).valid, false);
});
