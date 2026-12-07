const test = require('node:test');
const assert = require('node:assert');

const { buildMergePlan } = require('./accountMergePlan');

const slot = (day, from, to) => ({ day, from, to, note: '' });

test('the lost free hours move onto the surviving account', () => {
  const primary = { email: 'john@zewailcity.edu.eg', name: 'John Osama', availability: [] };
  const duplicate = { email: 'jo1358832@gmail.com', name: 'John', availability: [slot('Sunday', '10:00', '12:00'), slot('Tuesday', '09:00', '11:00')] };
  const plan = buildMergePlan(primary, [duplicate]);
  assert.equal(plan.availability.length, 2);
  assert.equal(plan.availabilityGained, 2);
  assert.deepEqual(plan.duplicateEmails, ['jo1358832@gmail.com']);
});

test('keeps both sides when each account had different slots', () => {
  const primary = { email: 'a@x.com', availability: [slot('Sunday', '08:00', '09:00')] };
  const duplicate = { email: 'b@x.com', availability: [slot('Sunday', '10:00', '11:00'), slot('Monday', '10:00', '11:00')] };
  const plan = buildMergePlan(primary, [duplicate]);
  assert.equal(plan.availability.length, 3);
});

test('deduplicates identical slots regardless of day casing', () => {
  const primary = { email: 'a@x.com', availability: [slot('Sunday', '08:00', '09:00')] };
  const duplicate = { email: 'b@x.com', availability: [slot('sunday', '08:00', '09:00')] };
  assert.equal(buildMergePlan(primary, [duplicate]).availability.length, 1);
});

test('never overwrites existing profile data with an empty duplicate', () => {
  const primary = { email: 'a@x.com', name: 'John Osama', major: 'DSAI', availability: [] };
  const duplicate = { email: 'b@x.com', name: '', major: 'Undeclared', phone: '01000000000' };
  const plan = buildMergePlan(primary, [duplicate]);
  assert.notEqual(plan.fields.name, '');
  assert.equal(plan.fields.major, undefined); // primary wins, duplicate has nothing to add
  assert.equal(plan.fields.phone, '01000000000'); // genuinely missing data is recovered
});

test('takes the higher counters and records where they came from', () => {
  const primary = { email: 'a@x.com', cheers: 3, xpPoints: 0 };
  const duplicate = { email: 'b@x.com', cheers: 9, xpPoints: 120 };
  const plan = buildMergePlan(primary, [duplicate]);
  assert.equal(plan.fields.cheers, 9);
  assert.equal(plan.fields.xpPoints, 120);
  assert.ok(plan.tookFrom.some((t) => t.field === 'xpPoints' && t.from === 'b@x.com'));
});

test('the surviving address is the only identity left after a merge', () => {
  const primary = { email: 'a@x.com', followers: ['b@x.com', 'c@x.com'], following: [] };
  const duplicate = { email: 'b@x.com', followers: ['a@x.com', 'b@x.com'], following: ['A@X.com'] };
  const plan = buildMergePlan(primary, [duplicate]);
  // b@x.com is the account being absorbed, so it must not survive as an identity;
  // c@x.com is an unrelated follower and stays.
  assert.deepEqual(plan.followers.sort(), ['a@x.com', 'c@x.com']);
});
const following = buildMergePlan(
  { email: 'a@x.com', following: [] },
  [{ email: 'b@x.com', following: ['b@x.com', 'd@x.com'] }]
).followers;
test('a duplicate following only itself leaves no stale identity', () => {
  assert.deepEqual(following.sort(), ['a@x.com', 'd@x.com']);
});

test('a gmail +tag duplicate is folded into the survivor, not kept', () => {
  const primary = { email: 'john@zewailcity.edu.eg', followers: [] };
  const duplicate = { email: 'john@googlemail.com', followers: ['x@x.com'] };
  const plan = buildMergePlan(primary, [duplicate]);
  assert.deepEqual(plan.followers.sort(), ['john@zewailcity.edu.eg', 'x@x.com']);
});

test('merges club roles without duplicating a department/position pair', () => {
  const primary = { email: 'a@x.com', clubRoles: [{ department: 'HR', position: 'Member' }] };
  const duplicate = { email: 'b@x.com', clubRoles: [{ department: 'hr', position: 'member' }, { department: 'PR', position: 'Head' }] };
  assert.equal(buildMergePlan(primary, [duplicate]).clubRoles.length, 2);
});

test('is a no-op when there is nothing to merge', () => {
  const primary = { email: 'a@x.com', availability: [slot('Sunday', '08:00', '09:00')] };
  const plan = buildMergePlan(primary, []);
  assert.equal(plan.availabilityGained, 0);
  assert.deepEqual(plan.fields, {});
});