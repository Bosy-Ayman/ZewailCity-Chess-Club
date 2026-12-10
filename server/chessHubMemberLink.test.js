// Linking automatic (username-only) standings rows to member accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { linkStandingsToMembers } = require('./chessHub');

const member = {
  _id: 'p1',
  email: 'bosy@example.com',
  name: 'Bosy Ayman 2023001',
  chessComUsername: 'BosyPlays'
};

test('matches a Chess.com username case-insensitively and links the profile', () => {
  const [row] = linkStandingsToMembers([{ place: 1, username: 'bosyplays', points: 8 }], [member]);
  assert.equal(row.memberProfileId, 'p1');
  assert.equal(row.memberName, 'Bosy Ayman');
});

test('never adds a member email to a public row', () => {
  const [row] = linkStandingsToMembers([{ place: 1, username: 'bosyplays' }], [member]);
  assert.equal('memberEmail' in row, false);
});

test('keeps the admin-only email a manual row already carries', () => {
  const [row] = linkStandingsToMembers([{ place: 1, username: 'bosyplays', memberEmail: '' }], [member]);
  assert.equal(row.memberEmail, 'bosy@example.com');
});

test('leaves a row with no linked account untouched', () => {
  const row = { place: 2, username: 'stranger' };
  assert.deepEqual(linkStandingsToMembers([row], [member])[0], row);
});

test('ignores members with no username and duplicate accounts', () => {
  const rows = linkStandingsToMembers(
    [{ place: 1, username: 'bosyplays' }],
    [{ _id: 'x', chessComUsername: '' }, { ...member, _id: 'p1' }, { ...member, _id: 'p2' }]
  );
  assert.equal(rows[0].memberProfileId, 'p1');
});
