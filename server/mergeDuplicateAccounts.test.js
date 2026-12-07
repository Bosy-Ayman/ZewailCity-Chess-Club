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
const { repointEmailReferences, removeStalePreferenceRows } = require('./mergeDuplicateAccounts');

const fakeDb = () => {
  const calls = [];
  return {
    calls,
    collection: (name) => ({
      updateMany: async (filter, update) => {
        calls.push({ op: 'updateMany', name, filter, update });
        return { modifiedCount: name === 'tournaments' ? 2 : 0 };
      },
      deleteMany: async (filter) => {
        calls.push({ op: 'deleteMany', name, filter });
        return { deletedCount: name === 'email_preferences' ? 1 : 0 };
      },
    }),
  };
};

test('registrations and history move to the surviving address', async () => {
  const db = fakeDb();
  const report = await repointEmailReferences(db, ['old@gmail.com'], 'new@zewailcity.edu.eg');
  const tournaments = db.calls.find((c) => c.name === 'tournaments');
  assert.equal(tournaments.update.$set['registrations.$[].email'], 'new@zewailcity.edu.eg');
  assert.ok(report.some((line) => line.includes('tournaments.registrations.$[].email: 2')));
});

test('the retired address is matched case-insensitively, never as a substring', async () => {
  const db = fakeDb();
  await repointEmailReferences(db, ['old@gmail.com'], 'new@x.com');
  const filter = db.calls[0].filter['registrations.$[].email'];
  const pattern = filter.$in[0];
  assert.equal(pattern.test('OLD@Gmail.com'), true, 'different case must still match');
  assert.equal(pattern.test('  old@gmail.com '), true, 'padding must still match');
  assert.equal(pattern.test('my.old@gmail.com.uk'), false, 'similar addresses must not match');
});

test('stale preference rows are deleted but the survivor row is never touched', async () => {
  const db = fakeDb();
  await removeStalePreferenceRows(db, ['old@gmail.com'], 'new@zewailcity.edu.eg');
  const del = db.calls.find((c) => c.op === 'deleteMany');
  const guard = del.filter.$and[0].email;
  assert.equal(guard.$ne, 'new@zewailcity.edu.eg', 'the survivor row is protected');
});
const { validateMongoUri } = require('./mergeDuplicateAccounts');

test('every placeholder that was pasted is rejected with a usable reason', () => {
  const bad = [
    '',
    'PASTE HERE',
    '<Atlas connection string>',
    'mongodb+srv://<realuser>:<realpass>@<realhost>/<realdb>?retryWrites=true&w=majority',
    'mongodb+srv://...',
  ];
  for (const value of bad) {
    const result = validateMongoUri(value);
    assert.equal(result.ok, false, `${JSON.stringify(value)} must be rejected`);
    assert.ok(result.reason && result.reason.length > 10, 'the reason must explain the fix');
  }
});

test('a real connection string is accepted, quotes and padding included', () => {
  const real = 'mongodb+srv://ahmed:Kx9mQ2vT@cluster0.abc12.mongodb.net/zcchess?retryWrites=true&w=majority';
  assert.equal(validateMongoUri(real).ok, true);
  assert.equal(validateMongoUri(`  "${real}"  `).uri, real, 'shell quotes and spaces are stripped');
  assert.equal(validateMongoUri('mongodb://localhost:27017/zcchess').ok, true, 'plain mongodb:// is valid too');
});
