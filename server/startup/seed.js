// The first-run seeds. They run once, inside the connection block, and each is a no-op on a
// database that already holds data, so a restart never duplicates anything.
//
// Lifted out of server.js unchanged. The models and the club-history seed helpers are passed
// in, so this module owns no schema.

const { CLUB_HISTORY_SEED, validateClubHistorySeed, filterSeedAgainstTombstones } = require('../clubHistorySeed');

function createSeeds({ User, bcrypt, PuzzleTournament, ClubHistoryRecord, ClubHistoryDeletion }) {
  async function seedAdminUser() {
    try {
      const userCount = await User.countDocuments();
      if (userCount === 0) {
        console.log('No users found in database. Seeding default admin user...');
        const hashedPassword = await bcrypt.hash('chessadmin123', 10);
        const defaultAdmin = new User({
          email: process.env.SMTP_USER || 'chesszc@zewailcity.edu.eg',
          password: hashedPassword,
          role: 'admin'
        });
        await defaultAdmin.save();
        console.log('Default admin user successfully seeded:', process.env.SMTP_USER, '/ chessadmin123');
      } else {
        console.log('Users collection is not empty. Seeding skipped.');
      }
    } catch (err) {
      console.error('Error seeding default admin user:', err.message);
    }
  }

  async function seedPuzzleTournament() {
    try {
      const count = await PuzzleTournament.countDocuments();
      if (count === 0) {
        console.log('No puzzle tournaments found in database. Seeding default tournaments...');
        const defaultTournament = new PuzzleTournament({
          title: 'Weekly Tactics Arena',
          startDate: new Date().toISOString().split('T')[0],
          timeLimit: 60,
          puzzles: [
            {
              initialFen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
              mateIn: 1,
              correctMoves: ['h5f7'],
              description: 'Find the classic Scholar\'s Mate in 1 move!'
            },
            {
              initialFen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
              mateIn: 1,
              correctMoves: ['a1a8'],
              description: 'Exploit the weak back rank to deliver mate in 1!'
            }
          ],
          leaderboard: []
        });
        await defaultTournament.save();
        console.log('Default puzzle tournament successfully seeded!');
      } else {
        console.log('Puzzle tournaments collection is not empty. Seeding skipped.');
      }
    } catch (err) {
      console.error('Error seeding puzzle tournament:', err.message);
    }
  }



  async function seedDatabase() {
    await seedAdminUser();
    await seedPuzzleTournament();
    await seedClubHistory();
  }

  // Hall of Fame & High Board migration: one-time historical content moved from
  // the static History page into the database. Idempotent by construction — each
  // seed record is only $setOnInsert for its stableId, so re-running never
  // duplicates records and never overwrites later admin edits.
  async function seedClubHistory() {
    try {
      const problems = validateClubHistorySeed(CLUB_HISTORY_SEED);
      if (problems.length > 0) {
        console.error('Club history seed validation failed; seeding skipped:', problems.join('; '));
        return;
      }
      // Admin deletions win: tombstoned stableIds are never re-inserted, and
      // $setOnInsert never overwrites records an admin edited after migration.
      const tombstonedIds = (await ClubHistoryDeletion.find({}).select('stableId').lean()).map((d) => d.stableId);
      const seed = filterSeedAgainstTombstones(CLUB_HISTORY_SEED, tombstonedIds);
      const operations = seed.map((record) => ({
        updateOne: {
          filter: { stableId: record.stableId },
          update: { $setOnInsert: { ...record, supersededAt: null } },
          upsert: true
        }
      }));
      const result = await ClubHistoryRecord.bulkWrite(operations);
      const inserted = result.upsertedCount || 0;
      if (inserted > 0) console.log(`Club history seeding: migrated ${inserted} historical record(s).`);
    } catch (err) {
      console.error('Error seeding club history:', err.message);
    }
  }

  return { seedAdminUser, seedPuzzleTournament, seedDatabase, seedClubHistory };
}

module.exports = { createSeeds };
