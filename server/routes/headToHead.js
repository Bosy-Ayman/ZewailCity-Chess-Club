// Head-to-head records and player statistics, derived from results the app already stores.
//
// Nothing here is typed by anyone: every number comes from a tournament match whose result is a
// finished single game. Team events, series scores, armageddon tie-breaks and unfinished games
// are skipped rather than guessed at, and a draw counts as a draw.
//
// Colour is not inferred: the stored match names a white player and a black player, so a result
// is counted for the side that player actually had. If a future match type ever arrives without
// sides, it is skipped rather than assumed.
//
// Cost: the map is built from one projected query (a few fields per match, no document loaded
// whole) and kept for a minute per server instance, so opening a profile does not walk every
// tournament.

const RESULT_OUTCOMES = new Map([
  ['1-0', 'white'],
  ['0-1', 'black'],
  ['1/2-1/2', 'draw']
]);

const CACHE_TTL_MS = 60 * 1000;

const normaliseName = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

const pairKey = (player, opponent) => `${normaliseName(player)}|${normaliseName(opponent)}`;

const isRealPlayer = (name) => Boolean(name) && !/^(tbd|bye)$/i.test(String(name).trim());

// The finished single games in a tournament, as {white, black, outcome, at}.
const finishedGames = (tournament) => {
  const games = [];
  (tournament && Array.isArray(tournament.matches) ? tournament.matches : []).forEach((match) => {
    if (!match) return;
    const outcome = RESULT_OUTCOMES.get(String(match.result || '').trim());
    if (!outcome) return; // pending, TBD, a series score, armageddon: not a stored single result
    const white = String(match.white || '').trim();
    const black = String(match.black || '').trim();
    if (!isRealPlayer(white) || !isRealPlayer(black)) return;
    games.push({ white, black, outcome, at: match.matchTime || tournament.startDate || '' });
  });
  return games;
};

// Every player's record against every opponent they have actually finished a game with,
// including how it went with each colour.
const buildHeadToHead = (tournaments) => {
  const records = new Map();
  const touch = (player, opponent) => {
    const key = pairKey(player, opponent);
    if (!records.has(key)) {
      records.set(key, {
        player,
        opponent,
        wins: 0,
        losses: 0,
        draws: 0,
        games: 0,
        lastPlayed: '',
        asWhite: { wins: 0, losses: 0, draws: 0, games: 0 },
        asBlack: { wins: 0, losses: 0, draws: 0, games: 0 }
      });
    }
    return records.get(key);
  };

  (Array.isArray(tournaments) ? tournaments : []).forEach((tournament) => {
    finishedGames(tournament).forEach((game) => {
      const white = touch(game.white, game.black);
      const black = touch(game.black, game.white);
      [[white, game.outcome === 'draw' ? 'draw' : (game.outcome === 'white' ? 'win' : 'loss'), 'asWhite'],
        [black, game.outcome === 'draw' ? 'draw' : (game.outcome === 'black' ? 'win' : 'loss'), 'asBlack']]
        .forEach(([record, outcome, side]) => {
          record.games += 1;
          record[side].games += 1;
          if (outcome === 'draw') {
            record.draws += 1;
            record[side].draws += 1;
          } else if (outcome === 'win') {
            record.wins += 1;
            record[side].wins += 1;
          } else {
            record.losses += 1;
            record[side].losses += 1;
          }
          if (String(game.at) > String(record.lastPlayed)) record.lastPlayed = game.at;
        });
    });
  });

  return records;
};

// Name to member, including the name a member used to play under. Two members with the same
// name stay ambiguous on purpose: no link is better than the wrong profile.
const buildNameIndex = (users) => {
  const index = new Map();
  const add = (name, member) => {
    const key = normaliseName(name);
    if (!key) return;
    if (!index.has(key)) index.set(key, []);
    const bucket = index.get(key);
    if (!bucket.some((entry) => entry.email === member.email)) bucket.push(member);
  };
  (Array.isArray(users) ? users : []).forEach((user) => {
    if (!user) return;
    const member = { email: user.email || '', name: user.name || '' };
    add(user.name, member);
    // A member who played under an older name is still the same person.
    if (user.linkedHistoricalName) add(user.linkedHistoricalName, member);
  });
  return index;
};

const emailsForName = (nameIndex, name) => {
  const candidates = nameIndex.get(normaliseName(name)) || [];
  return candidates.map((entry) => String(entry.email || '').toLowerCase()).filter(Boolean);
};

const namesForMember = (nameIndex, memberName) => {
  const wanted = normaliseName(memberName);
  const emails = new Set(emailsForName(nameIndex, memberName));
  const names = new Set([wanted]);
  nameIndex.forEach((candidates, key) => {
    if (candidates.some((entry) => emails.has(String(entry.email || '').toLowerCase()))) names.add(key);
  });
  return names;
};

const emptyTally = () => ({ games: 0, wins: 0, draws: 0, losses: 0, asWhite: { games: 0, wins: 0, draws: 0, losses: 0 }, asBlack: { games: 0, wins: 0, draws: 0, losses: 0 } });

const addTally = (target, source) => {
  target.games += source.games;
  target.wins += source.wins;
  target.draws += source.draws;
  target.losses += source.losses;
  ['asWhite', 'asBlack'].forEach((side) => {
    target[side].games += source[side].games;
    target[side].wins += source[side].wins;
    target[side].draws += source[side].draws;
    target[side].losses += source[side].losses;
  });
  return target;
};

// The whole statistics block for one member: totals, the colour split, and one row per opponent.
const statsFor = (records, nameIndex, memberName) => {
  const names = namesForMember(nameIndex, memberName);
  const totals = emptyTally();
  const byOpponent = new Map();

  records.forEach((record) => {
    if (!names.has(normaliseName(record.player))) return;
    if (record.games === 0) return;
    addTally(totals, record);

    const opponentKey = normaliseName(record.opponent);
    const opponentEmails = emailsForName(nameIndex, record.opponent);
    // Opponents who share a name, or who appear under an old name, collapse into one row.
    const key = opponentEmails.length === 1 ? `member:${opponentEmails[0]}` : `name:${opponentKey}`;
    if (!byOpponent.has(key)) {
      byOpponent.set(key, {
        name: record.opponent,
        email: opponentEmails.length === 1 ? opponentEmails[0] : null,
        ...emptyTally(),
        lastPlayed: ''
      });
    }
    const row = byOpponent.get(key);
    addTally(row, record);
    if (String(record.lastPlayed) > String(row.lastPlayed)) row.lastPlayed = record.lastPlayed;
  });

  const winPercentage = totals.games > 0 ? Math.round((totals.wins / totals.games) * 1000) / 10 : null;
  const opponents = Array.from(byOpponent.values())
    .sort((a, b) => (b.games - a.games) || a.name.localeCompare(b.name));

  return { name: memberName, totals, winPercentage, opponents };
};

function registerHeadToHeadRoutes(app, { Tournament, User }) {
  let cache = { at: 0, records: null, nameIndex: null, tournaments: 0, users: 0 };

  const load = async () => {
    if (cache.records && Date.now() - cache.at < CACHE_TTL_MS) return cache;
    const [tournaments, users] = await Promise.all([
      Tournament.find({ 'matches.result': { $in: ['1-0', '0-1', '1/2-1/2'] } })
        .select('title startDate matches.white matches.black matches.result matches.matchTime')
        .lean(),
      User.find({}).select('name email linkedHistoricalName').lean()
    ]);
    cache = {
      at: Date.now(),
      records: buildHeadToHead(tournaments),
      nameIndex: buildNameIndex(users),
      tournaments: tournaments.length,
      users: users.length
    };
    return cache;
  };

  app.get('/api/members/head-to-head', async (req, res) => {
    try {
      const name = String((req.query && req.query.name) || '').trim();
      if (!name) return res.status(400).json({ error: 'A member name is required.' });
      const started = Date.now();
      const { records, nameIndex } = await load();
      const stats = statsFor(records, nameIndex, name);
      return res.json({
        name,
        games: stats.totals.games,
        totals: stats.totals,
        winPercentage: stats.winPercentage,
        opponents: stats.opponents,
        tookMs: Date.now() - started
      });
    } catch (error) {
      return res.status(500).json({ error: 'Could not read the head-to-head records.' });
    }
  });

  // The cost, in numbers, for anyone measuring it.
  app.get('/api/members/head-to-head/stats', async (req, res) => {
    try {
      const { records, tournaments, users, at } = await load();
      return res.json({ pairs: records.size, tournamentsScanned: tournaments, membersIndexed: users, builtAt: new Date(at).toISOString() });
    } catch (error) {
      return res.status(500).json({ error: 'Could not read the head-to-head stats.' });
    }
  });
}

module.exports = { registerHeadToHeadRoutes, buildHeadToHead, buildNameIndex, statsFor, normaliseName, RESULT_OUTCOMES };
