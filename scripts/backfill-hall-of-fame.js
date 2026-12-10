#!/usr/bin/env node
'use strict';

// One-off backfill for the Hall of Fame & Winners cards behind /api/club-history.
//
// The automatic path writes a champion card at the moment a tournament is saved
// as Completed, and when the closed-arena check first sees a puzzle challenge
// past its deadline. Everything completed before that has no card. This script
// inserts the missing cards and nothing else.
//
// Safe by construction:
//   - dry run unless you pass --apply;
//   - it only changes club_history_records or adds a missing achievement to an existing card,
//     so a second run writes nothing at all;
//   - it never sends an email, notification or broadcast, and never edits the
//     tournament or puzzle-challenge documents themselves;
//   - a card an admin deleted on purpose (a club_history_deletions tombstone)
//     stays deleted.
//
// Usage, from the repo root, with server/.env in place:
//   node scripts/backfill-hall-of-fame.js           # dry run: prints, writes nothing
//   node scripts/backfill-hall-of-fame.js --apply   # insert the missing cards

const path = require('path');

// The server reads server/.env, so read the same file first and fall back to the
// repo-root .env. dotenv never overrides a variable that is already set, so
// `MONGO_URI=... node scripts/backfill-hall-of-fame.js` still wins.
for (const envFile of [path.join(__dirname, '..', 'server', '.env'), path.join(__dirname, '..', '.env')]) {
  try {
    require('dotenv').config({ path: envFile, quiet: true });
  } catch (err) {
    console.warn(`Could not read ${envFile}: ${err.message}`);
  }
}

const mongoose = require('mongoose');
const { clubWallClockToDate, CLUB_TIME_ZONE } = require('../server/clubSchedule');
const { stripStudentIdFromName } = require('../server/emailDelivery');
const { findCardForName, recordAchievement, tournamentCategory } = require('../server/hallOfFame');

// --- Connection: the same URI and options the server connects with ----------

// server/server.js reads MONGO_URI. MONGODB_URI is accepted as an alias because
// that is the name people usually type by hand.
const getMongoUri = () => {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGO_URI is not set. Put it in server/.env (the server reads the same variable).');
  }
  return uri;
};

// Copied from getMongoOptions() in server/server.js so the connection behaves
// exactly like the server's. The pool is smaller because this is one short CLI
// run, not a request-serving process.
const getMongoOptions = () => ({
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 15000,
  socketTimeoutMS: 30000,
  tls: true,
  maxPoolSize: 5,
  minPoolSize: 0,
  maxIdleTimeMS: 15000
});

// --- Models -----------------------------------------------------------------
// Reads go through loose schemas: this script never saves a tournament or a
// puzzle challenge, so there is no reason to keep a second copy of those large
// schemas here. The one model it writes with mirrors the winner-relevant fields
// of ClubHistoryRecordSchema in server/server.js.

const createModels = () => {
  const loose = () => new mongoose.Schema({}, { strict: false });

  const Tournament = mongoose.model('Tournament', loose(), 'tournaments');
  const PuzzleTournament = mongoose.model('PuzzleTournament', loose(), 'puzzle_tournaments');
  const User = mongoose.model('User', loose(), 'users');

  const ClubHistoryRecord = mongoose.model(
    'ClubHistoryRecord',
    new mongoose.Schema({
      kind: { type: String, enum: ['winner', 'podium', 'highboard_term'], required: true },
      stableId: { type: String, unique: true, sparse: true },
      order: { type: Number, default: 0 },
      name: String,
      role: String,
      desc: String,
      image: String,
      trophies: String,
      category: String,
      achievements: [{ eventKey: String, label: String, place: Number, category: String, _id: false }],
      aliases: [String],
      legacyDesc: String,
      legacyTrophies: String,
      supersededBy: String
    }, { timestamps: true }),
    'club_history_records'
  );

  const ClubHistoryDeletion = mongoose.model(
    'ClubHistoryDeletion',
    new mongoose.Schema({
      stableId: { type: String, unique: true },
      deletedAt: { type: Date, default: Date.now },
      deletedBy: String
    }, { timestamps: true }),
    'club_history_deletions'
  );

  return { Tournament, PuzzleTournament, User, ClubHistoryRecord, ClubHistoryDeletion };
};

// --- Card shapes: identical to the automatic path ---------------------------
// syncChampionClubHistoryRecord(), puzzleArenaChampionCard() and the Completed
// branch of PUT /api/tournaments/:id in server/server.js.

const isRealMatchPlayerName = (name) => {
  const normalizedName = String(name || '').trim();
  return Boolean(normalizedName &&
    !['BYE', 'TBD'].includes(normalizedName.toUpperCase()) &&
    !/^Winner of\b/i.test(normalizedName));
};

const escapeRegExp = (value) => String(value || '').replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');

const sortLeaderboard = (leaderboard) => [...(Array.isArray(leaderboard) ? leaderboard : [])]
  .sort((a, b) => (b.score || 0) - (a.score || 0));

// Mirrors puzzleArenaChampionCard() in server/server.js.
const buildPuzzleCard = (arena, sortedLeaderboard) => {
  const [p1, p2, p3] = sortedLeaderboard;
  return {
    source: 'puzzle',
    label: String(arena.title || '(untitled challenge)'),
    stableId: `winner-puzzle-${arena._id}`,
    championName: p1.name,
    championEmail: p1.email,
    role: 'Puzzle Arena Champion',
    desc: `🥇 ${arena.title} • ${p1.score} pts (${p1.solvedCount || 0} solved)${p2 ? ` • 🥈 ${stripStudentIdFromName(p2.name)}` : ''}${p3 ? ` • 🥉 ${stripStudentIdFromName(p3.name)}` : ''}`,
    trophies: '1x 🥇'
  };
};

// Mirrors the Completed branch of PUT /api/tournaments/:id in server/server.js.
const buildTournamentCard = (tournament) => {
  const podium = Array.isArray(tournament.podium) ? tournament.podium : [];
  const podiumName = (place) => stripStudentIdFromName((podium.find((entry) => Number(entry && entry.place) === place) || {}).name || '');
  const runnerUp = podiumName(2);
  const thirdPlace = podiumName(3);
  return {
    source: 'tournament',
    category: tournamentCategory(tournament.type, tournament.title),
    label: String(tournament.title || '(untitled tournament)'),
    stableId: `winner-tournament-${tournament._id}`,
    championName: tournament.winner,
    championEmail: '',
    role: `${tournament.type || 'Tournament'} Champion`,
    desc: `🥇 ${tournament.title}${runnerUp ? ` • 🥈 ${runnerUp}` : ''}${thirdPlace ? ` • 🥉 ${thirdPlace}` : ''}`,
    trophies: '1x 🥇'
  };
};

// --- Puzzle challenges have no status field ---------------------------------
// The schema in server/server.js has no status column, so "closed" is read from
// the deadline the same way checkAndAutoBroadcastPuzzleTournaments() reads it:
// the end date/time is a club wall clock in Africa/Cairo, and a bare end date
// means the end of that day. A challenge with no end date cannot be shown to be
// closed, so it is left alone.

const PUZZLE_CLOSED_RULE = 'a puzzle challenge counts as closed when its leaderboard has entries and its end date/time (' +
  CLUB_TIME_ZONE + ') is in the past';

const puzzleEndsAt = (arena) => {
  const dateKey = String((arena && arena.endDate) || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const [year, month, day] = dateKey.split('-').map(Number);
  let hour = 23;
  let minute = 59;
  let second = 59;
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(String((arena && arena.endTime) || '').trim());
  if (timeMatch) {
    hour = Number(timeMatch[1]);
    minute = Number(timeMatch[2]);
  }
  return clubWallClockToDate(year, month - 1, day, hour, minute, second);
};

// --- Planning: pure, no database access -------------------------------------

const planBackfill = ({ tournaments = [], arenas = [], existingStableIds = [], tombstonedStableIds = [], now = new Date() } = {}) => {
  const existing = new Set(existingStableIds.map(String));
  const tombstoned = new Set(tombstonedStableIds.map(String));
  const cards = [];
  const alreadyPresent = [];
  const skipped = [];
  const notes = [];

  const settle = (card, note) => {
    if (existing.has(card.stableId)) {
      alreadyPresent.push(card);
      return;
    }
    if (tombstoned.has(card.stableId)) {
      skipped.push({ ...card, reason: 'an admin deleted this card on purpose (deletion tombstone)' });
      return;
    }
    cards.push(card);
    if (note) notes.push(`${card.label}: ${note}`);
  };

  for (const tournament of tournaments) {
    const label = String((tournament && tournament.title) || '(untitled tournament)');
    if (String((tournament && tournament.status) || '') !== 'Completed') {
      skipped.push({ source: 'tournament', label, stableId: `winner-tournament-${tournament && tournament._id}`, reason: 'status is not exactly "Completed"' });
      continue;
    }
    const winner = tournament.winner;
    if (!String(winner || '').trim()) {
      skipped.push({ source: 'tournament', label, stableId: `winner-tournament-${tournament._id}`, reason: 'no winner recorded' });
      continue;
    }
    if (!isRealMatchPlayerName(winner)) {
      skipped.push({ source: 'tournament', label, stableId: `winner-tournament-${tournament._id}`, reason: `winner "${winner}" is a bracket placeholder` });
      continue;
    }
    settle(buildTournamentCard(tournament));
  }

  for (const arena of arenas) {
    const label = String((arena && arena.title) || '(untitled challenge)');
    const stableId = `winner-puzzle-${arena && arena._id}`;
    const leaderboard = Array.isArray(arena.leaderboard) ? arena.leaderboard : [];
    if (leaderboard.length === 0) {
      skipped.push({ source: 'puzzle', label, stableId, reason: 'no leaderboard entries' });
      continue;
    }
    const endsAt = puzzleEndsAt(arena);
    if (!endsAt) {
      skipped.push({ source: 'puzzle', label, stableId, reason: 'no end date, so it cannot be counted as closed' });
      continue;
    }
    if (endsAt.getTime() > now.getTime()) {
      skipped.push({ source: 'puzzle', label, stableId, reason: `still open (ends ${endsAt.toISOString()})` });
      continue;
    }
    const sorted = sortLeaderboard(leaderboard);
    if (!isRealMatchPlayerName(sorted[0].name)) {
      skipped.push({ source: 'puzzle', label, stableId, reason: `top of the leaderboard ("${sorted[0].name}") is not a player name` });
      continue;
    }
    // The card is written either way; this only tells the operator that the
    // normal schedule may still post this arena's (pre-existing) announcement.
    const notAnnouncedNote = arena.winnersBroadcasted !== true
      ? 'the automatic path has not announced this challenge yet, and the backfill does not mark it announced, ' +
        'so the normal schedule may still post its champion announcement once'
      : '';
    settle(buildPuzzleCard(arena, sorted), notAnnouncedNote);
  }

  return { cards, alreadyPresent, skipped, notes };
};

// --- Image: same lookup syncChampionClubHistoryRecord() does ---------------

const resolveCardImage = async ({ card, User }) => {
  let member = null;
  try {
    if (card.championEmail) {
      member = await User.findOne({ email: String(card.championEmail).trim().toLowerCase() }).select('profileImage').lean();
    }
    if (!member) {
      member = await User.findOne({ name: new RegExp(`^\\s*${escapeRegExp(String(card.championName).trim())}\\s*$`, 'i') }).select('profileImage').lean();
    }
  } catch (err) {
    console.warn(`Could not look up a member photo for ${card.stableId}: ${err.message}`);
  }
  const image = (member && member.profileImage) || '/Icons/unknown.png';
  return { ...card, image, imageFromMember: Boolean(member && member.profileImage) };
};

// --- Output -----------------------------------------------------------------

const formatCard = (card, index) => [
  `${index}. [${card.source}] ${card.stableId}  "${card.label}"`,
  `   name:     ${card.name}`,
  `   role:     ${card.role}`,
  `   desc:     ${card.desc}`,
  `   trophies: ${card.trophies}`,
  `   image:    ${card.image}${card.imageFromMember ? ' (from the member account)' : ' (default: no member photo found)'}`
].join('\n');

// --- Database work ----------------------------------------------------------

const fetchBackfillInputs = async ({ Tournament, PuzzleTournament, ClubHistoryRecord, ClubHistoryDeletion }) => {
  // status is compared exactly, like the automatic path does, so a card is never
  // created for a tournament the app does not treat as finished.
  const tournaments = await Tournament.find({ status: 'Completed' })
    .select('title type status winner podium')
    .lean();
  const arenas = await PuzzleTournament.find({ 'leaderboard.0': { $exists: true } })
    .select('title endDate endTime leaderboard winnersBroadcasted')
    .lean();
  const existingCards = await ClubHistoryRecord.find({ stableId: { $regex: '^winner-(tournament|puzzle)-' } })
    .select('stableId')
    .lean();
  const tombstones = await ClubHistoryDeletion.find({}).select('stableId').lean();
  return {
    tournaments,
    arenas,
    existingStableIds: existingCards.map((card) => card.stableId),
    tombstonedStableIds: tombstones.map((row) => row.stableId)
  };
};

// $setOnInsert with upsert: the card is written only when the stableId is new, so
// an existing card (including one an admin edited) is never overwritten, and two
// runs of this script cannot produce two cards for the same champion.
const insertCard = async ({ card, ClubHistoryRecord }) => ClubHistoryRecord.findOneAndUpdate(
  { stableId: card.stableId },
  {
    $setOnInsert: {
      kind: 'winner',
      stableId: card.stableId,
      name: card.name,
      role: card.role,
      desc: card.desc,
      trophies: card.trophies,
      achievements: [card.achievement],
      image: card.image
    }
  },
  { upsert: true, new: true, setDefaultsOnInsert: true }
);

const main = async () => {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node scripts/backfill-hall-of-fame.js [--apply]');
    console.log('  (no flags)  dry run: print the cards that are missing, write nothing');
    console.log('  --apply     insert the missing club-history records');
    return;
  }
  const unknown = args.filter((arg) => arg !== '--apply');
  if (unknown.length > 0) {
    console.error(`Unknown argument: ${unknown.join(' ')}`);
    console.error('Usage: node scripts/backfill-hall-of-fame.js [--apply]');
    process.exitCode = 1;
    return;
  }
  const apply = args.includes('--apply');

  let uri;
  try {
    uri = getMongoUri();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
    return;
  }

  await mongoose.connect(uri, { ...getMongoOptions(), autoIndex: false, autoCreate: false });
  try {
    const models = createModels();
    const databaseName = mongoose.connection.name;

    console.log(`Hall of Fame backfill — ${apply ? 'APPLY (writing)' : 'dry run (nothing will be written)'}`);
    console.log(`Database: ${databaseName}`);
    console.log(`Puzzle rule applied: ${PUZZLE_CLOSED_RULE}.`);
    console.log('');

    const inputs = await fetchBackfillInputs(models);
    const plan = planBackfill(inputs);

    // One card per person: a missing win for someone who already has a card is
    // added to that card as an achievement instead of becoming a second card.
    const personCards = await models.ClubHistoryRecord.find({ kind: 'winner', supersededBy: { $exists: false } }).select('-image').lean();
    const foldInto = [];
    plan.cards = plan.cards.filter((card) => {
      const category = card.source === 'puzzle' ? 'puzzle' : card.category;
      card.achievement = { eventKey: card.stableId, label: card.label, place: 1, category };
      const person = findCardForName(personCards, card.championName);
      if (!person) {
        personCards.push({ kind: 'winner', name: card.championName, stableId: card.stableId, achievements: [card.achievement] });
        return true;
      }
      foldInto.push({ person, achievement: card.achievement });
      return false;
    });

    const cards = [];
    for (const card of plan.cards) {
      const withImage = await resolveCardImage({ card, User: models.User });
      cards.push({ ...withImage, name: stripStudentIdFromName(withImage.championName) });
    }

    const foldPending = foldInto.filter(({ person, achievement }) => !(person.achievements || []).some((a) => a.eventKey === achievement.eventKey));
    if (foldPending.length > 0) {
      console.log(`${foldPending.length} win${foldPending.length === 1 ? '' : 's'} to add to an existing person card:`);
      foldPending.forEach(({ person, achievement }) => console.log(`  - ${person.name}: 🥇 ${achievement.label}`));
      console.log('');
    }
    if (cards.length === 0 && foldPending.length === 0) {
      console.log('Nothing to backfill: every completed tournament and closed puzzle challenge already has its card.');
    } else if (cards.length === 0) {
      console.log('No new cards needed.');
    } else {
      console.log(`${cards.length} missing card${cards.length === 1 ? '' : 's'}:`);
      console.log('');
      console.log(cards.map((card, index) => formatCard(card, index + 1)).join('\n\n'));
    }

    if (plan.alreadyPresent.length > 0) {
      console.log('');
      console.log(`Already had a card, left untouched (${plan.alreadyPresent.length}):`);
      plan.alreadyPresent.forEach((card) => console.log(`  - ${card.stableId}  "${card.label}"`));
    }

    if (plan.skipped.length > 0) {
      console.log('');
      console.log(`Skipped (${plan.skipped.length}):`);
      plan.skipped.forEach((entry) => console.log(`  - ${entry.source}: "${entry.label}" — ${entry.reason}`));
    }

    if (plan.notes.length > 0) {
      console.log('');
      console.log('Notes:');
      plan.notes.forEach((note) => console.log(`  - ${note}`));
    }

    console.log('');
    if (!apply) {
      if (cards.length === 0 && foldPending.length === 0) {
        console.log('Dry run: nothing to do, 0 records written.');
      } else {
        console.log(`Dry run: 0 records written. Re-run with --apply to insert ${cards.length} record${cards.length === 1 ? '' : 's'} and add ${foldPending.length} win${foldPending.length === 1 ? '' : 's'} to existing cards.`);
      }
      return;
    }

    let written = 0;
    for (const card of cards) {
      await insertCard({ card, ClubHistoryRecord: models.ClubHistoryRecord });
      written += 1;
    }
    for (const { person, achievement } of foldPending) {
      const target = await models.ClubHistoryRecord.findOne({ stableId: person.stableId }).lean();
      if (!target || !await recordAchievement(models.ClubHistoryRecord, target, achievement)) {
        throw new Error(`Could not add achievement to ${person.stableId}`);
      }
      written += 1;
    }
    console.log(`Applied ${written} club-history updates. No notifications or emails were sent.`);
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch((err) => {
    console.error('Backfill failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
  planBackfill,
  buildPuzzleCard,
  buildTournamentCard,
  puzzleEndsAt,
  sortLeaderboard,
  isRealMatchPlayerName,
  resolveCardImage,
  insertCard,
  PUZZLE_CLOSED_RULE
};
