const test = require('node:test');
const assert = require('node:assert');

const { canonicalizeEmail, emailLookupCandidates } = require('./emailIdentity');

test('canonicalizes case and surrounding whitespace', () => {
  assert.equal(canonicalizeEmail('  Jo1355832@Gmail.COM '), 'jo1355832@gmail.com');
});

test('ignores a trailing dot in the domain', () => {
  assert.equal(canonicalizeEmail('jo1355832@gmail.com.'), 'jo1355832@gmail.com');
});

test('treats gmail dots and plus tags as one mailbox', () => {
  assert.equal(canonicalizeEmail('jo.135.5832+chess@gmail.com'), 'jo1355832@gmail.com');
  assert.equal(canonicalizeEmail('jo1355832@googlemail.com'), 'jo1355832@gmail.com');
});

test('keeps dots significant outside gmail', () => {
  assert.equal(canonicalizeEmail('s-youssef.mawla@zewailcity.edu.eg'), 's-youssef.mawla@zewailcity.edu.eg');
  assert.notEqual(canonicalizeEmail('a.b@zewailcity.edu.eg'), canonicalizeEmail('ab@zewailcity.edu.eg'));
});

test('never merges two different campus addresses', () => {
  assert.notEqual(canonicalizeEmail('jo1355832@zewailcity.edu.eg'), canonicalizeEmail('jo1358832@zewailcity.edu.eg'));
});

test('leaves unparseable input alone so validation can reject it', () => {
  assert.equal(canonicalizeEmail('not-an-email'), 'not-an-email');
  assert.equal(canonicalizeEmail(''), '');
});

test('lookup candidates lead with the exact normalized address', () => {
  const candidates = emailLookupCandidates('Jo1355832@Gmail.com.');
  assert.equal(candidates[0], 'jo1355832@gmail.com.');
  assert.ok(candidates.includes('jo1355832@gmail.com'));
  assert.ok(candidates.includes('jo1355832@googlemail.com'));
});