const test = require('node:test');
const assert = require('node:assert/strict');
const { toPublicUser, toPublicNetworkUser, sanitizePublicPersonalData } = require('./publicUser');

test('public user response excludes contact, student, auth, and private activity fields', () => {
  const result = toPublicUser({
    _id: 'u1', name: 'Player', email: 'player@example.com', idNumber: '202400001',
    phone: '+20123456789', password: 'hash', googleId: 'oauth', followers: ['x@example.com'],
    following: ['y@example.com'], availability: [{ day: 'Sunday' }],
    challenges: [{ fromEmail: 'x@example.com' }], fideRating: 1500
  });
  assert.equal(result.name, 'Player');
  assert.equal(result.fideRating, 1500);
  for (const key of ['email', 'idNumber', 'phone', 'password', 'googleId', 'followers', 'following', 'availability', 'challenges']) {
    assert.equal(Object.hasOwn(result, key), false, `${key} must not be public`);
  }
});

test('public network response contains only profile essentials', () => {
  const result = toPublicNetworkUser({ _id: 'u2', name: 'Player', email: 'private@example.com', major: 'CS', clubRoles: [{}], lastSeen: new Date() });
  for (const key of ['email', 'major', 'clubRoles', 'lastSeen']) assert.equal(Object.hasOwn(result, key), false);
  assert.equal(result.name, 'Player');
});

test('recursive public payload sanitizer removes nested contact fields and student IDs', () => {
  const safe = sanitizePublicPersonalData({
    registrations: [{ name: 'Player 202400001', email: 'player@example.com', phone: '555' }],
    leaderboard: [{ name: 'Solver (202400002)', voterEmail: 'voter@example.com', score: 20 }]
  });
  assert.deepEqual(safe, {
    registrations: [{ name: 'Player' }],
    leaderboard: [{ name: 'Solver', score: 20 }]
  });
});
