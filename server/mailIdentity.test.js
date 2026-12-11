const test = require('node:test');
const assert = require('node:assert/strict');
const { clubFromAddress, clubReplyToAddress, DEFAULT_CLUB_REPLY_TO } = require('./mailIdentity');

test('a reply goes to the club account that actually operates the mail', () => {
  assert.equal(clubReplyToAddress({}), 'chesszc@zewailcity.edu.eg');
  assert.equal(DEFAULT_CLUB_REPLY_TO, 'chesszc@zewailcity.edu.eg');
});

test('the reply address can be overridden without touching code', () => {
  assert.equal(clubReplyToAddress({ MAIL_REPLY_TO: ' someone@example.org ' }), 'someone@example.org');
});

test('the From address still follows the provider that is configured', () => {
  assert.equal(clubFromAddress({ RESEND_API_KEY: 'k', RESEND_FROM: 'club@resend.example' }), 'club@resend.example');
  assert.equal(clubFromAddress({ SMTP_FROM: 'Club <club@example.org>', SMTP_USER: 'user@gmail.com' }), 'Club <club@example.org>');
  assert.equal(clubFromAddress({ SMTP_USER: 'user@gmail.com' }), '"Zewail City Chess Club" <user@gmail.com>');
  assert.equal(clubFromAddress({}), '');
});
