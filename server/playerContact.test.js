const test = require('node:test');
const assert = require('node:assert');
const { pickNameMatch } = require('./playerContact');

const ahmed = { _id: 'u1', name: 'Ahmed M. Hassan', email: 'ahmed@x.com' };
const mona = { _id: 'u2', name: 'Mona Adel', email: 'mona@x.com' };

test('a drifted roster spelling resolves to the single member it fits', () => {
  assert.strictEqual(pickNameMatch([ahmed, mona], 'Ahmed Hassan 20230123'), ahmed);
  assert.strictEqual(pickNameMatch([ahmed, mona], 'AHMED  HASSAN'), ahmed);
  // the other direction: the member saved the longer name, the roster dropped a word
  assert.strictEqual(pickNameMatch([ahmed, mona], 'Ahmed Hassan'), ahmed);
});

test('two members fitting the same roster name means no safe answer', () => {
  const twin = { _id: 'u3', name: 'Ahmed Hassan Mohamed', email: 'other@x.com' };
  assert.strictEqual(pickNameMatch([ahmed, twin], 'Ahmed Hassan'), null);
});

test('unknown names, empty candidates and junk produce null', () => {
  assert.strictEqual(pickNameMatch([ahmed, mona], 'Someone Else'), null);
  assert.strictEqual(pickNameMatch([], 'Ahmed Hassan'), null);
  assert.strictEqual(pickNameMatch([ahmed], 'TBD'), null);
  assert.strictEqual(pickNameMatch([ahmed], ''), null);
  assert.strictEqual(pickNameMatch([{ name: '', email: 'x@y.z' }], 'Ahmed Hassan'), null);
});

test('duplicate rows of the same member do not count as ambiguity', () => {
  const duplicate = { _id: 'u1b', name: 'Ahmed M. Hassan', email: 'ahmed@x.com' };
  assert.strictEqual(pickNameMatch([ahmed, duplicate, mona], 'Ahmed Hassan'), ahmed);
});
