'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeChessComUsername,
  usernameSource,
  planUsernameAttach,
  initialsOf,
  safeAvatarUrl
} = require('./chessHubMemberUsername');

test('a username must look like a chess.com username', () => {
  assert.equal(normalizeChessComUsername('  @BosyPlays ').username, 'BosyPlays');
  assert.equal(normalizeChessComUsername('@BosyPlays').key, 'bosyplays');
  assert.equal(normalizeChessComUsername('').valid, false);
  assert.equal(normalizeChessComUsername('has space').valid, false);
  assert.equal(normalizeChessComUsername('a'.repeat(31)).valid, false);
});

test('saving does not stop to ask about a username the member connected', () => {
  // The club knows its members. A member-linked username is replaced in one step and
  // the change is recorded as admin-set; there is no confirm gate in the way.
  const target = { _id: 'm1', chessComUsername: 'bosyplays', chessComUsernameSetBy: 'member' };
  assert.equal(planUsernameAttach({ target }).ok, true);
  assert.equal(usernameSource({ ...target, chessComUsernameSetBy: 'admin' }), 'admin');
});

test('a username another member already holds is refused and named', () => {
  const target = { _id: 'm1', chessComUsername: '' };
  const owner = { _id: 'm2', name: 'Ahmed Gamal', chessComUsername: 'ahmedgamalil' };
  const plan = planUsernameAttach({ target, owner });
  assert.equal(plan.ok, false);
  assert.equal(plan.conflict, true);
  assert.match(plan.error, /Ahmed Gamal already has this/);
});

test('an admin may set and change a username the club set itself', () => {
  const target = { _id: 'm1', chessComUsername: 'oldname', chessComUsernameSetBy: 'admin' };
  assert.equal(planUsernameAttach({ target }).ok, true);
  assert.equal(usernameSource(target), 'admin');
  assert.equal(usernameSource({ chessComUsername: 'x', chessComUsernameSetBy: 'member' }), 'member');
  assert.equal(usernameSource({ chessComUsername: '' }), 'none');
});

test('initials and avatars fall back rather than break', () => {
  assert.equal(initialsOf('Bosy Ayman'), 'BA');
  assert.equal(initialsOf('abdelwhab12'), 'AB');
  assert.equal(initialsOf(''), '?');
  assert.equal(safeAvatarUrl('https://images.chesscomfiles.com/x.png'), 'https://images.chesscomfiles.com/x.png');
  assert.equal(safeAvatarUrl('http://example.com/a.png'), '');
  assert.equal(safeAvatarUrl('javascript:alert(1)'), '');
  assert.equal(safeAvatarUrl(''), '');
});
