const test = require('node:test');
const assert = require('node:assert/strict');
const {
  messagePermission, canReadConversation, cleanBody, buildConversations, unreadTotal, MAX_BODY_LENGTH
} = require('./directMessages');

const member = (email, extra = {}) => ({ email, name: email.split('@')[0], followers: [], following: [], blockedEmails: [], ...extra });

test('you can message someone you follow, and someone who follows you', () => {
  const me = member('me@x.edu', { following: ['friend@x.edu'] });
  const friend = member('friend@x.edu');
  assert.equal(messagePermission(me, friend).allowed, true);

  const follower = member('fan@x.edu', { following: ['me@x.edu'] });
  assert.equal(messagePermission(me, follower).allowed, true);
});

test('a stranger cannot message you, and you cannot message a stranger', () => {
  const me = member('me@x.edu');
  const stranger = member('stranger@x.edu');
  const result = messagePermission(me, stranger);
  assert.equal(result.allowed, false);
  assert.match(result.reason, /follow/i);
});

test('a block stops the other person even when the follow runs the other way', () => {
  const me = member('me@x.edu', { blockedEmails: ['them@x.edu'] });
  const them = member('them@x.edu', { following: ['me@x.edu'] });
  assert.equal(messagePermission(them, me).allowed, false);
  assert.equal(messagePermission(me, them).allowed, false);
});

test('you cannot message yourself, and both sides need an email', () => {
  const me = member('me@x.edu', { following: ['me@x.edu'] });
  assert.equal(messagePermission(me, member('me@x.edu')).allowed, false);
  assert.equal(messagePermission({ email: '' }, me).allowed, false);
});

test('a message needs text and has a length limit', () => {
  assert.equal(cleanBody('   ').ok, false);
  assert.equal(cleanBody('hello').body, 'hello');
  assert.equal(cleanBody('a'.repeat(MAX_BODY_LENGTH + 1)).ok, false);
  assert.equal(cleanBody('line one\r\nline two').body, 'line one\nline two');
});

test('a conversation is only readable by its two people', () => {
  assert.equal(canReadConversation('me@x.edu', 'you@x.edu'), true);
  assert.equal(canReadConversation('me@x.edu', 'me@x.edu'), false);
  assert.equal(canReadConversation('me@x.edu', ''), false);
});

test('the list holds one row per person, newest first, with unread counts, and hides blocked threads', () => {
  const messages = [
    { senderEmail: 'a@x.edu', recipientEmail: 'me@x.edu', body: 'first', createdAt: '2026-12-24T10:00:00Z', readAt: null },
    { senderEmail: 'b@x.edu', recipientEmail: 'me@x.edu', body: 'newer', createdAt: '2026-12-24T12:00:00Z', readAt: null },
    { senderEmail: 'a@x.edu', recipientEmail: 'me@x.edu', body: 'newest', createdAt: '2026-12-24T13:00:00Z', readAt: null },
    { senderEmail: 'me@x.edu', recipientEmail: 'c@x.edu', body: 'blocked one', createdAt: '2026-12-24T14:00:00Z', readAt: null }
  ];
  const peopleByEmail = new Map([
    ['a@x.edu', { name: 'A', email: 'a@x.edu' }],
    ['b@x.edu', { name: 'B', email: 'b@x.edu' }],
    ['c@x.edu', { name: 'C', email: 'c@x.edu' }]
  ]);
  const viewer = member('me@x.edu', { blockedEmails: ['c@x.edu'] });
  const conversations = buildConversations({ viewerEmail: 'me@x.edu', viewer, messages, peopleByEmail });
  assert.deepEqual(conversations.map((row) => row.email), ['a@x.edu', 'b@x.edu']);
  assert.equal(conversations[0].unread, 2);
  assert.equal(conversations[0].lastMessage.body, 'newest');
  assert.equal(conversations[1].unread, 1);
  assert.equal(unreadTotal({ viewerEmail: 'me@x.edu', messages }), 3);
});

test('contacts are the people you follow and the people who follow you, in both directions', () => {
  const { buildContacts } = require('./directMessages');
  const viewer = {
    email: 'bosy@x.edu',
    following: ['abdelwhab@x.edu'],
    followers: ['omar.hafez@x.edu'],
    blockedEmails: ['blocked@x.edu']
  };
  const people = [
    { email: 'abdelwhab@x.edu', name: 'abdelwhab hamdi' },
    { email: 'Omar.Hafez@x.edu', name: 'Omar Hafez' },
    { email: 'blocked@x.edu', name: 'Blocked Person' },
    { email: 'stranger@x.edu', name: 'Stranger' }
  ];
  const contacts = buildContacts({ viewer, people });
  assert.deepEqual(contacts.map((row) => row.email), ['abdelwhab@x.edu', 'omar.hafez@x.edu']);
});

test('a contact list is empty when the viewer document carries no follow lists', () => {
  const { buildContacts } = require('./directMessages');
  // This is the shape the verified request user has: email, role, clubRoles only. Reading the
  // follow lists from it would silently empty the list, which is the bug this guards.
  const bare = { email: 'bosy@x.edu', role: 'member', clubRoles: [] };
  assert.deepEqual(buildContacts({ viewer: bare, people: [{ email: 'abdelwhab@x.edu', name: 'A' }] }), []);
});
