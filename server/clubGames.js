'use strict';

// Club games: a game two club members played against each other on Chess.com.
//
// Chess.com publishes every player's finished games by month
// (pub/player/{username}/games/{yyyy}/{mm}), so the same daily rating pass that
// already walks the linked members can also read their games and keep the ones
// where both sides are club members. Nothing here scrapes a page and nothing is
// fetched from a browser: it is the documented public API.
//
// Rules of the record (decided with the club, not guessed here):
//   * only standard chess is recorded; variants are skipped;
//   * rated and unrated games both count, because most of the club's real play is
//     unrated friendlies. The flag stays on the record so a later leaderboard can
//     weight the two differently without a migration;
//   * an abandoned game is not a game: either side abandoning drops the row;
//   * a game is identified by Chess.com's own game uuid, so re-reading a month can
//     never duplicate a row.
const { fetchChessComEndpoint } = require('./chessComApi');

// How many months back a first pass reaches. Four covers a term of club play, and
// older months are only fetched one at a time per run, so this is a ceiling on the
// backfill, not work done in one invocation.
const BACKFILL_MONTHS = 4;

// Requests per cron run: at most this many members, each for at most this many
// months. The pass is bounded because Vercel's Hobby plan caps function duration.
const MAX_MEMBERS_PER_RUN = 3;
const MONTHS_PER_MEMBER_PER_RUN = 2;

// A game older than this is history: it is recorded, but nobody is notified about
// it. This is what keeps a first backfill from firing dozens of notifications.
const NOTIFY_WITHIN_DAYS = 14;

const DRAW_RESULTS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient', 'draw']);
const LOSS_RESULTS = new Set(['checkmated', 'resigned', 'timeout', 'abandoned', 'lose', 'bughousepartnerlose', 'kingofthehill', 'threecheck']);

// What a Chess.com result word means for the player holding it.
const outcomeOf = (result) => {
  const value = String(result || '').trim().toLowerCase();
  if (!value) return '';
  if (value === 'win') return 'win';
  if (DRAW_RESULTS.has(value)) return 'draw';
  if (LOSS_RESULTS.has(value)) return 'loss';
  return '';
};

const monthKeyOf = (date) => {
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// The month `offset` months before `date`, in the same yyyy-mm shape.
const monthKeyBefore = (date, offset) => {
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return '';
  return monthKeyOf(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - offset, 1)));
};

const usernameOf = (side) => String((side && side.username) || '').trim().toLowerCase();

// One Chess.com game -> one club-game record, or null when the game is not a
// member-vs-member standard-chess game. `memberByUsername` is keyed lowercase.
const parseClubGame = (game, memberByUsername) => {
  if (!game || typeof game !== 'object') return null;
  if (String(game.rules || '').trim().toLowerCase() !== 'chess') return null;
  const uuid = String(game.uuid || '').trim();
  if (!uuid) return null;

  const whiteUsername = usernameOf(game.white);
  const blackUsername = usernameOf(game.black);
  if (!whiteUsername || !blackUsername || whiteUsername === blackUsername) return null;

  const whiteMember = memberByUsername.get(whiteUsername);
  const blackMember = memberByUsername.get(blackUsername);
  if (!whiteMember || !blackMember) return null;

  const whiteOutcome = outcomeOf(game.white && game.white.result);
  const blackOutcome = outcomeOf(game.black && game.black.result);
  // An abandoned game has no result to record for either side, and a game still in
  // play has none yet: both stay out until (unless) Chess.com finishes it.
  if (!whiteOutcome || !blackOutcome) return null;
  if (String((game.white && game.white.result) || '').trim().toLowerCase() === 'abandoned') return null;
  if (String((game.black && game.black.result) || '').trim().toLowerCase() === 'abandoned') return null;

  const endTime = Number(game.end_time);
  if (!Number.isFinite(endTime) || endTime <= 0) return null;

  const winner = whiteOutcome === 'win' ? 'white' : (blackOutcome === 'win' ? 'black' : 'draw');

  return {
    uuid,
    url: String(game.url || ''),
    playedAt: new Date(endTime * 1000),
    timeClass: String(game.time_class || '').trim().toLowerCase(),
    rated: Boolean(game.rated),
    winner,
    white: {
      username: whiteUsername,
      memberEmail: String(whiteMember.email || '').toLowerCase(),
      memberName: String(whiteMember.name || ''),
      memberProfileId: String(whiteMember._id || ''),
      rating: Number(game.white && game.white.rating) || 0,
      outcome: whiteOutcome
    },
    black: {
      username: blackUsername,
      memberEmail: String(blackMember.email || '').toLowerCase(),
      memberName: String(blackMember.name || ''),
      memberProfileId: String(blackMember._id || ''),
      rating: Number(game.black && game.black.rating) || 0,
      outcome: blackOutcome
    }
  };
};

// Reads one month of a player's games. A month with no games is an empty list, not a
// failure; a network problem is reported to the caller so the month is retried later.
const fetchPlayerMonth = async (username, monthKey, fetchImpl = fetch) => {
  const [year, month] = String(monthKey || '').split('-');
  if (!username || !year || !month) return [];
  const response = await fetchChessComEndpoint(
    `player/${encodeURIComponent(username)}/games/${year}/${month}`,
    {},
    fetchImpl
  );
  if (response.status !== 200 || !response.data) return [];
  return Array.isArray(response.data.games) ? response.data.games : [];
};

// The sentence a player sees, in the voice of the person they played.
const notificationText = (record, forSide) => {
  const mine = forSide === 'white' ? record.white : record.black;
  const theirs = forSide === 'white' ? record.black : record.white;
  const opponent = theirs.memberName || theirs.username;
  const format = [record.timeClass, record.rated ? 'rated' : 'unrated'].filter(Boolean).join(' ');
  const label = format ? `${format} game` : 'game';
  if (mine.outcome === 'win') return `You beat ${opponent} in a ${label} on Chess.com.`;
  if (mine.outcome === 'loss') return `${opponent} beat you in a ${label} on Chess.com.`;
  return `You drew with ${opponent} in a ${label} on Chess.com.`;
};

// The bounded sync. Deps are injected so this runs the same way in a test, in a local
// harness against the real API, and inside the cron route.
const createClubGamesSync = (deps) => {
  const {
    ClubGame,
    ClubGameSyncState,
    User,
    fetchMonth = fetchPlayerMonth,
    createNotification = async () => {},
    now = () => new Date(),
    logger = console,
    maxMembersPerRun = MAX_MEMBERS_PER_RUN,
    monthsPerMemberPerRun = MONTHS_PER_MEMBER_PER_RUN,
    backfillMonths = BACKFILL_MONTHS,
    notifyWithinDays = NOTIFY_WITHIN_DAYS
  } = deps || {};
  if (!ClubGame || !ClubGameSyncState || !User) {
    throw new Error('createClubGamesSync requires the ClubGame, ClubGameSyncState and User models.');
  }

  return async function runClubGamesSync() {
    const summary = { members: 0, monthsFetched: 0, gamesSeen: 0, recorded: 0, notified: 0, failed: 0 };

    const members = await User.find({
      chessComProfileLinked: true,
      chessComUsername: { $nin: [null, ''] }
    }).select('email name chessComUsername').lean();

    const memberByUsername = new Map();
    for (const member of members) {
      const key = String(member.chessComUsername || '').trim().toLowerCase();
      if (key) memberByUsername.set(key, member);
    }
    if (!memberByUsername.size) return summary;

    const state = (await ClubGameSyncState.findOne({ key: 'club-games' }))
      || new (ClubGameSyncState)({ key: 'club-games', cursor: 0, months: {} });

    const handles = [...memberByUsername.keys()].sort();
    const start = Number(state.cursor) % handles.length || 0;
    // The pass walks a rotating window so every member is covered within a few days
    // without one run having to fetch for all of them.
    const window = [];
    for (let i = 0; i < Math.min(maxMembersPerRun, handles.length); i += 1) {
      window.push(handles[(start + i) % handles.length]);
    }

    const currentMonth = monthKeyOf(now());
    const doneMonths = state.months && typeof state.months === 'object' ? state.months : {};
    const notifyAfter = new Date(now().getTime() - notifyWithinDays * 24 * 60 * 60 * 1000);

    // Progress is saved after every member, not only at the end: a pass that runs out of
    // function time keeps the members it finished and resumes after them next run,
    // instead of retrying the same window forever.
    let processed = 0;
    const persist = async () => {
      state.months = doneMonths;
      state.cursor = (start + processed) % handles.length;
      state.lastRunAt = now();
      state.lastRunSummary = summary;
      try {
        await state.save();
      } catch (error) {
        logger.warn(`[Club games] progress could not be saved: ${error.message}`);
      }
    };

    for (const handle of window) {
      const member = memberByUsername.get(handle);
      if (!member) continue;
      summary.members += 1;
      const done = new Set(Array.isArray(doneMonths[handle]) ? doneMonths[handle] : []);

      // The current month is re-read every run (it is the live one); older months are
      // drained newest-first, one per run, until the backfill window is covered.
      const months = [currentMonth];
      for (let offset = 1; offset <= backfillMonths; offset += 1) {
        const older = monthKeyBefore(now(), offset);
        if (older && !done.has(older)) months.push(older);
      }

      for (const month of months.slice(0, monthsPerMemberPerRun)) {
        let games;
        try {
          games = await fetchMonth(handle, month);
          summary.monthsFetched += 1;
        } catch (error) {
          summary.failed += 1;
          logger.warn(`[Club games] ${handle} ${month} could not be read: ${error.message}`);
          continue;
        }

        for (const game of games) {
          const record = parseClubGame(game, memberByUsername);
          if (!record) continue;
          summary.gamesSeen += 1;

          let created = false;
          try {
            const result = await ClubGame.updateOne(
              { uuid: record.uuid },
              { $setOnInsert: record },
              { upsert: true }
            );
            created = Boolean(result && (result.upsertedCount || result.upserted));
          } catch (error) {
            logger.warn(`[Club games] ${record.uuid} could not be saved: ${error.message}`);
            summary.failed += 1;
            continue;
          }
          if (!created) continue;
          summary.recorded += 1;

          // Only live play is announced. A game that arrives with the backfill is
          // history: it belongs on the Hub, not in two people's notifications.
          const isLive = month === currentMonth && record.playedAt >= notifyAfter;
          if (!isLive) continue;
          for (const side of ['white', 'black']) {
            const mine = record[side];
            const theirs = record[side === 'white' ? 'black' : 'white'];
            if (!mine.memberEmail) continue;
            await createNotification({
              recipientEmail: mine.memberEmail,
              type: 'club_game',
              actorName: theirs.memberName || theirs.username,
              actorEmail: theirs.memberEmail,
              actorAvatar: '',
              message: notificationText(record, side),
              title: 'Club game recorded',
              body: notificationText(record, side),
              link: '/chesshub'
            });
            summary.notified += 1;
          }
        }

        if (month !== currentMonth) done.add(month);
      }

      doneMonths[handle] = [...done].sort().slice(-backfillMonths);
      processed += 1;
      await persist();
    }

    // Nothing was processed (no members in the window): still record that the pass ran.
    if (processed === 0) await persist();

    return summary;
  };
};

module.exports = {
  BACKFILL_MONTHS,
  MAX_MEMBERS_PER_RUN,
  MONTHS_PER_MEMBER_PER_RUN,
  NOTIFY_WITHIN_DAYS,
  outcomeOf,
  monthKeyOf,
  monthKeyBefore,
  parseClubGame,
  fetchPlayerMonth,
  notificationText,
  createClubGamesSync
};
