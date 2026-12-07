const test = require('node:test');
const assert = require('node:assert');

const { applyMergePlan, parseArgs } = require('./mergeDuplicateAccounts');
const { buildMergePlan } = require('./accountMergePlan');

const makeUser = (data) => ({ ...data, saved: false, save: async function () { this.saved = true; } });

test('the merge writes the recovered free hours onto the surviving account', async () => {
  const primary = makeUser({ _id: 'p1', email: 'john@zewailcity.edu.eg', name: 'John Osama', availability: [], followers: [] });
  const duplicate = makeUser({ _id: 'd1', email: 'jo1358832@gmail.com', name: 'John', availability: [{ day: 'Sunday', from: '10:00', to: '12:00' }] });
  const plan = buildMergePlan(primary, [duplicate]);

  const deletedIds = [];
  const User = { deleteOne: async ({ _id }) => { deletedIds.push(_id); } };

  const result = await applyMergePlan(User, primary, [duplicate], plan);

  assert.equal(primary.saved, true, 'the survivor must be persisted');
  assert.equal(primary.availability.length, 1, 'the lost free hours must land on the survivor');
  assert.equal(primary.availability[0].day, 'Sunday');
  assert.deepEqual(deletedIds, ['d1'], 'the duplicate row is removed');
  assert.deepEqual(result.deleted, ['jo1358832@gmail.com']);
});

test('profile data missing from the survivor is taken from the duplicate', async () => {
  const primary = makeUser({ _id: 'p1', email: 'a@x.com', name: 'John Osama', major: '', availability: [] });
  const duplicate = makeUser({ _id: 'd1', email: 'b@x.com', major: 'DSAI', availability: [] });
  await applyMergePlan({ deleteOne: async () => {} }, primary, [duplicate], buildMergePlan(primary, [duplicate]));
  assert.equal(primary.major, 'DSAI');
  assert.equal(primary.name, 'John Osama', 'existing data is never overwritten');
});

test('parses the survivor first and refuses to default to a dry run', () => {
  assert.deepEqual(parseArgs([]), { emails: [], apply: false });
  const parsed = parseArgs(['--apply', 'alice@x.com,bob@x.com']);
  assert.equal(parsed.apply, true);
  assert.equal(parsed.emails[0], 'alice@x.com', 'survivor comes first');
  assert.equal(parsed.emails.length, 2);
});