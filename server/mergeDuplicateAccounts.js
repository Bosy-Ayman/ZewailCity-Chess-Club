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

// A mistyped connection string is the most common way this script fails, and the error is
// cryptic (querySrv EBADNAME for '<realhost>'). Validate it before connecting so the
// message says what to fix.
const validateMongoUri = (value) => {
  const uri = String(value || '').trim().replace(/^["']|["']$/g, '');
  if (!uri) return { ok: false, reason: 'Nothing was entered.' };
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) {
    return { ok: false, reason: 'The connection string must start with mongodb:// or mongodb+srv://. It currently starts with ' + JSON.stringify(uri.slice(0, 24)) + '.' };
  }
  if (/[<>]|PASTE|REALUSER|REALPASS|REALHOST|REALDB|EXAMPLE|\.\.\./i.test(uri)) {
    return { ok: false, reason: 'The connection string still contains placeholder text. Copy the real value from Vercel -> Settings -> Environment Variables -> MONGO_URI (or Atlas -> Connect -> Drivers).' };
  }
  const host = (uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?,]+)/i) || [])[1] || '';
  if (!host || host.includes('...')) {
    return { ok: false, reason: 'The connection string has no valid host. It should look like mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/dbname' };
  }
  return { ok: true, uri };
};

// Ask for the URI without echoing it, so a long credential never has to be retyped into
// the shell (a mistyped paste was the original cause of these failures).
const promptForUri = () => new Promise((resolve) => {
  if (!process.stdin.isTTY) return resolve('');
  process.stdout.write('Paste the MongoDB connection string (input is hidden): ');
  const stdin = process.stdin;
  const wasRaw = stdin.isRaw;
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  let typed = '';
  const finish = (value) => {
    stdin.setRawMode?.(wasRaw ?? false);
    stdin.pause();
    stdin.removeListener('data', onData);
    process.stdout.write('\n');
    resolve(value);
  };
  const onData = (chunk) => {
    for (const char of chunk) {
      if (char === '\r' || char === '\n') return finish(typed);
      if (char === '\u0003') { process.stdout.write('\n'); process.exit(130); }
      if (char === '\u007f' || char === '\b') { typed = typed.slice(0, -1); continue; }
      typed += char;
    }
  };
  stdin.on('data', onData);
});

const resolveUri = async (argv) => {
  const uriIndex = argv.indexOf('--uri');
  let candidate = uriIndex >= 0 ? argv[uriIndex + 1] : process.env.MONGO_URI;
  if (!candidate) candidate = await promptForUri();
  const { ok, uri, reason } = validateMongoUri(candidate);
  if (!ok) {
    console.error('Cannot use that connection string: ' + reason);
    return null;
  }
  return uri;
};

const main = async () => {
  const { emails, apply } = parseArgs(process.argv.slice(2));
  const uri = await resolveUri(process.argv);
  if (!uri) {
    console.error('Missing MONGO_URI. Set it in .env, or pass --uri <connection string>.');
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

  // Repoint references BEFORE deleting the duplicates: deleting first would orphan
  // registrations and history that the survivor should inherit.
  const retiredEmails = duplicates.map((u) => String(u.email || '')).filter(Boolean);
  const repointed = await repointEmailReferences(mongoose.connection.db, retiredEmails, primary.email);
  if (repointed.length) {
    console.log('References moved to the survivor:');
    repointed.forEach((line) => console.log(`  ${line}`));
  }

  const applied = await applyMergePlan(User, primary, duplicates, plan);
  for (const email of applied.deleted) console.log(`  deleted ${email}`);

  const cleaned = await removeStalePreferenceRows(mongoose.connection.db, retiredEmails, primary.email);
  if (cleaned.length) {
    console.log('Removed stale rows left by the old address:');
    cleaned.forEach((line) => console.log(`  ${line}`));
  }

  console.log('\nDone. Reload the member profile to confirm the free hours are listed.');
  await mongoose.disconnect();
};

// Email-keyed collections that must follow the survivor after a merge.
// Emails are stored lowercased by the schemas that declare them, so matching is done on
// lowercased values and rewritten to the survivor's exact stored address.
const EMAIL_INDEXED_COLLECTIONS = [
  { collection: 'email_preferences', field: 'email', onConflict: 'keep' },
  { collection: 'contact_messages', field: 'email', onConflict: 'keep' },
];

// Documents that reference a member by email alongside other data. Rewriting them keeps
// history (tournament entry, feedback, notifications) attached to the surviving account.
const EMAIL_REFERENCE_COLLECTIONS = [
  { collection: 'tournaments', field: 'registrations.$[].email' },
  { collection: 'tournament_feedback', field: 'email' },
  { collection: 'tournament_predictions', field: 'email' },
  { collection: 'chess_club', field: 'email' },
  { collection: 'training_assessments', field: 'email' },
  { collection: 'training_attendance', field: 'email' },
  { collection: 'communityposts', field: 'authorEmail' },
  { collection: 'notifications', field: 'userEmail' },
  { collection: 'notifications', field: 'targetEmail' },
  { collection: 'notifications', field: 'fromEmail' },
  { collection: 'puzzle_tournaments', field: 'participants.email' },
  { collection: 'online_sessions', field: 'email' },
];

// Repoint every reference to a merged-away address so no data is orphaned.
const repointEmailReferences = async (db, retiredEmails, survivorEmail) => {
  const results = [];
  const emailPatterns = retiredEmails.map((email) => {
    const escaped = String(email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('^\\s*' + escaped + '\\s*$', 'i');
  });

  for (const { collection, field } of EMAIL_REFERENCE_COLLECTIONS) {
    try {
      const filter = { [field]: { $in: emailPatterns } };
      const update = { $set: { [field]: survivorEmail } };
      const result = await db.collection(collection).updateMany(filter, update);
      if (result.modifiedCount > 0) {
        results.push(`${collection}.${field}: ${result.modifiedCount}`);
      }
    } catch (error) {
      // A collection or field that does not exist in this deployment is not an error.
      results.push(`${collection}.${field}: skipped (${error.code === 11000 ? 'duplicate key' : 'not applicable'})`);
    }
  }
  return results;
};

const removeStalePreferenceRows = async (db, retiredEmails, survivorEmail) => {
  const removed = [];
  for (const { collection, field } of EMAIL_INDEXED_COLLECTIONS) {
    try {
      const result = await db.collection(collection).deleteMany({
        [field]: { $in: retiredEmails.map((e) => e.toLowerCase()) },
        // Never delete the survivor's own row.
        $and: [{ [field]: { $ne: survivorEmail.toLowerCase() } }],
      });
      if (result.deletedCount > 0) removed.push(`${collection}: ${result.deletedCount}`);
    } catch (error) {
      // Collection may not exist; nothing to clean up.
    }
  }
  return removed;
};

module.exports = {
  applyMergePlan, parseArgs, reportCandidates, validateMongoUri, resolveUri,
  repointEmailReferences, removeStalePreferenceRows,
  EMAIL_REFERENCE_COLLECTIONS, EMAIL_INDEXED_COLLECTIONS
};

if (require.main === module) {
  main().catch(async (error) => {
    console.error('Merge failed:', error.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}