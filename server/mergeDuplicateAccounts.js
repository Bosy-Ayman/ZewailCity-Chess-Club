// One-click migration: fold a member's duplicate accounts into the one they sign in with.
//
//   node server/mergeDuplicateAccounts.js                          # list candidates
//   node server/mergeDuplicateAccounts.js --apply mergebaba@gmail.com,mergebaba2@gmail.com
//
// The first address is always the survivor (normally the one the member signs in with).
// Data from the others is folded in additively - availability is unioned, never lost -
// then the duplicates are deleted. Nothing is written unless --apply is passed.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { buildMergePlan } = require('./accountMergePlan');
const { canonicalizeEmail } = require('./emailIdentity');

const MERGEABLE_FIELDS = ['name', 'idNumber', 'phone', 'major', 'batch', 'profileImage', 'playstyle', 'bio', 'favOpening',
  'fideRating', 'fideId', 'chessComRating', 'chessComUsername', 'lichessRating', 'lichessUsername', 'verified',
  'cheers', 'xpPoints', 'clubRoles', 'availability', 'followers', 'following', 'ratingHistory', 'createdAt'];

// Applies a plan. Kept separate from main() so the exact write path is testable against
// a stand-in model instead of a live database.
const applyMergePlan = async (User, primary, duplicates, plan) => {
  for (const field of Object.keys(plan.fields)) primary[field] = plan.fields[field];
  primary.availability = plan.availability;
  primary.followers = plan.followers;
  primary.clubRoles = plan.clubRoles;
  await primary.save();

  const deleted = [];
  for (const duplicate of duplicates) {
    await User.deleteOne({ _id: duplicate._id });
    deleted.push(duplicate.email);
  }
  return { deleted };
};

const parseArgs = (argv) => {
  const applyIndex = argv.indexOf('--apply');
  const emails = applyIndex >= 0 ? String(argv[applyIndex + 1] || '').split(',').map((e) => e.trim()).filter(Boolean) : [];
  return { emails, apply: applyIndex >= 0 };
};

const loadMergeModule = async () => {
  // server.js is not importable (it boots a web server), so the model is declared here.
  const { UserSchema } = await require('./userSchema');
  return mongoose.model('User', UserSchema, 'users');
};

const reportCandidates = (users) => {
  const groups = new Map();
  for (const user of users) {
    const key = canonicalizeEmail(user.email);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(user);
  }
  const duplicates = [...groups.entries()].filter(([, list]) => list.length > 1);
  if (!duplicates.length) {
    console.log('No duplicate accounts found.');
    return;
  }
  console.log(`${duplicates.length} duplicate group(s):`);
  for (const [key, list] of duplicates) {
    console.log(`\n  ${key}`);
    for (const user of list) {
      const slots = (user.availability || []).length;
      console.log(`    - ${user.email}  name=${user.name || '-'}  freeHours=${slots}  xp=${user.xpPoints || 0}  id=${user._id}`);
    }
  }
  console.log('\nMerge with: node server/mergeDuplicateAccounts.js --apply survivor@x.com,duplicate@x.com');
};

const main = async () => {
  const { emails, apply } = parseArgs(process.argv.slice(2));
  // Same variable the API reads (server.js getMongoUri).
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('Missing MONGO_URI in .env (this is the variable the server itself uses).');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const User = await loadMergeModule();

  if (!apply) {
    reportCandidates(await User.find({}).select('email name availability xpPoints').lean());
    await mongoose.disconnect();
    return;
  }

  if (emails.length < 2) {
    console.error('Pass at least two comma-separated emails: survivor first.');
    process.exit(1);
  }

  const [survivorEmail, ...rest] = emails;
  const primary = await User.findOne({ email: new RegExp('^' + survivorEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') });
  if (!primary) {
    console.error(`No account for the survivor address ${survivorEmail}.`);
    process.exit(1);
  }

  const duplicates = [];
  for (const email of rest) {
    const found = await User.findOne({ email: new RegExp('^' + email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') });
    if (!found) { console.warn(`Skipping ${email}: no such account.`); continue; }
    if (String(found._id) === String(primary._id)) continue;
    duplicates.push(found);
  }
  if (!duplicates.length) {
    console.error('Nothing to merge: no duplicate account matched.');
    process.exit(1);
  }

  const plan = buildMergePlan(primary, duplicates);
  console.log('Merge plan');
  console.log(`  survivor : ${plan.primaryEmail}`);
  console.log(`  absorbed : ${plan.duplicateEmails.join(', ')}`);
  console.log(`  free hours after merge: ${plan.availability.length} (gained ${plan.availabilityGained})`);
  console.log(`  fields recovered: ${plan.tookFrom.map((t) => `${t.field}<-${t.from}`).join(', ') || 'none'}`);

  const applied = await applyMergePlan(User, primary, duplicates, plan);
  for (const email of applied.deleted) console.log(`  deleted ${email}`);
  console.log('\nDone. Reload the member profile to confirm the free hours are listed.');
  await mongoose.disconnect();
};

module.exports = { applyMergePlan, parseArgs, reportCandidates };

if (require.main === module) {
  main().catch(async (error) => {
    console.error('Merge failed:', error.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}