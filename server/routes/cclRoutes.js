// CCL team registration routes.
//
// A player submits a request with their Chess.com username; the admin approves or rejects it,
// then assigns approved players to Team A, B, C or D. Nothing is scheduled: every number in
// here is produced when a person acts, because the Vercel plan has no room for another cron.

const {
  CCL_SEASON,
  CCL_DEADLINE,
  CCL_TEAM_LABELS,
  MIN_ROSTER,
  MAX_ROSTER,
  MIN_BLITZ_GAMES,
  MIN_ACCOUNT_DAYS,
  CclRequest,
  CclTeam,
  CclSetting,
  captureBlitzSnapshot,
  sliceIntoTeams,
  topFourOf,
  teamAverage,
  buildTeamWarnings,
  eligibilityProblems,
  isEligible,
  rankMembers,
  findDoubleMemberships
} = require('../cclTeams');
const { memberAvatarUrl } = require('../memberAvatar');
const { CCL_DIVISION_REFERENCE, DIVISION_ESTIMATE_NOTE, estimateDivision, estimateDivisionFromCaps } = require('../cclDivisions');
const {
  CclSeason,
  CCL_IMAGE_KINDS,
  FALL_2026_DIVISION_CAPS,
  currentSeason,
  seasonPayload,
  parseCclImage,
  CCL_SEASON_READ_PROJECTION
} = require('../cclSeasons');

// The season every read and every write follows: the record marked current, or the constants
// until the seed has run. Resolved once per request, so a new season takes effect on the next
// request rather than on the next deploy.
const seasonContext = async () => {
  const record = await currentSeason();
  return { name: record?.name || CCL_SEASON, deadline: record?.deadline || CCL_DEADLINE, record };
};

// The picture kinds the admin sends, and the field each one is stored in. The result picture has
// its own field because `result` already holds the division and the summary.
const CCL_IMAGE_FIELDS = { banner: 'banner', prizes: 'prizes', schedule: 'schedule', result: 'resultPicture' };

// Newest season first. A finished season usually carries its end date; when it does not, the name
// still orders correctly because Spring 2027 follows Fall 2026.
const seasonOrder = (record) => {
  if (record.endsOn) return record.endsOn;
  const year = String(record.name || '').match(/(\d{4})/)?.[1] || '0000';
  const half = /fall/i.test(record.name || '') ? '09' : '02';
  return `${year}-${half}`;
};

const seasonRules = (season) => ({
  season: season.name,
  deadline: season.deadline,
  minRoster: MIN_ROSTER,
  maxRoster: MAX_ROSTER,
  minBlitzGames: MIN_BLITZ_GAMES,
  minAccountDays: MIN_ACCOUNT_DAYS,
  ratingRule: "A team's division is set by the mean of its top four players' 30-day peak Chess.com blitz ratings, fixed when the team is locked."
});

const publicMember = (request, member = null) => ({
  requestId: String(request._id),
  userId: String(request.userId || ''),
  // The same picture URL the profile card and the community page use, including its fallback.
  avatarUrl: memberAvatarUrl(member) || '',
  name: request.name || '',
  chessComUsername: request.chessComUsername || '',
  status: request.status,
  team: request.team || '',
  blitz: {
    value: Number(request.blitz?.value) || 0,
    peakDate: request.blitz?.peakDate || null,
    source: request.blitz?.source || '',
    capturedAt: request.blitz?.capturedAt || null,
    gamesInWindow: Number(request.blitz?.gamesInWindow) || 0,
    totalBlitzGames: Number(request.blitz?.totalBlitzGames) || 0,
    accountAgeDays: request.blitz?.accountAgeDays ?? null
  },
  eligibility: {
    blitzGames: Boolean(request.eligibility?.blitzGames),
    accountAge: Boolean(request.eligibility?.accountAge)
  },
  problems: eligibilityProblems(request)
});

// A past season's roster names real people. A name is linked to a member only when exactly one
// member record matches it outright: the same letters, ignoring case and extra spaces. No match,
// or two members who could be the same person, stays plain text, because a wrong link on a public
// page is worse than no link at all.
const escapeForRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

// The league sometimes publishes a player under a name the app has never held - a different
// surname, a spelling that matches nobody. A name is never guessed at, so a player only appears
// here after the club has confirmed, by hand, which member the league's name belongs to. The
// league's name and rating stay on the row: this says who to link and whose face to show.
// Keys are read the way a roster name is read: case and stray spaces do not matter.
const CONFIRMED_ROSTER_MEMBERS = {
  'fall 2026': {
    // The league's RAPHAEL SAMY is the member the app calls Raphael Robeir.
    'raphael samy': '6aa948f2b015ccf82da1b682'
  }
};

// The member id the club confirmed for one roster name, or '' when nobody has said.
const confirmedMemberId = (seasonName, rosterName) => {
  const season = CONFIRMED_ROSTER_MEMBERS[nameKey(seasonName)];
  if (!season) return '';
  return season[nameKey(rosterName)] || '';
};

const rosterIndex = async (User, names) => {
  const keys = [...new Set(names.map(nameKey).filter(Boolean))];
  if (!keys.length || !User) return new Map();
  // Space at either end of a stored name is invisible but real: 'Omar Hafez ' is the same person
  // as 'Omar Hafez', and only that tolerance is allowed - the letters must still match. The name
  // the app keeps from an older record counts too: a member whose page name drifted still carries
  // the spelling the league used.
  const pattern = (key) => new RegExp(`^\\s*${escapeForRegex(key).replace(/ /g, '\\s+')}\\s*$`, 'i');
  const members = await User.find({
    $or: [
      ...keys.map((key) => ({ name: pattern(key) })),
      ...keys.map((key) => ({ linkedHistoricalName: pattern(key) }))
    ]
  }).select('name linkedHistoricalName profileImage photoUpdatedAt chessComAvatarFetchedAt').lean();
  const index = new Map();
  const add = (key, member) => {
    if (!key) return;
    const list = index.get(key) || [];
    if (!list.some((entry) => String(entry._id) === String(member._id))) list.push(member);
    index.set(key, list);
  };
  for (const member of members) {
    add(nameKey(member.name), member);
    add(nameKey(member.linkedHistoricalName), member);
  }
  return index;
};

const buildBoard = async (User, season) => {
  const current = season || (await seasonContext());
  const requests = await CclRequest.find({ season: current.name }).sort({ submittedAt: 1 }).lean();
  const memberById = new Map();
  if (User && requests.length) {
    const members = await User.find({ _id: { $in: requests.map((request) => request.userId).filter(Boolean) } })
      .select('name profileImage photoUpdatedAt chessComAvatarFetchedAt')
      .lean();
    members.forEach((member) => memberById.set(String(member._id), member));
  }
  const withMember = (request) => publicMember(request, memberById.get(String(request.userId)) || null);
  const locks = await CclTeam.find({ season: current.name }).lean();
  const lockByLabel = new Map(locks.map((lock) => [lock.label, lock]));

  const approvedAll = requests.filter((request) => request.status === 'Approved').map(withMember);
  // An ineligible player is never placed on a team: they sit in their own list with the reason,
  // so the split and the averages only ever see players who can actually play.
  const approved = rankMembers(approvedAll.filter(isEligible));
  const ineligible = rankMembers(approvedAll.filter((member) => !isEligible(member)));
  const teams = CCL_TEAM_LABELS.map((label) => {
    // The record's team for this label is where the captain lives, so the board and the season
    // editor cannot disagree about who it is.
    const recordTeam = (current.record?.teams || []).find((entry) => (entry.boardLabel || entry.key) === label) || null;
    const captainEntry = (recordTeam?.squad || []).find((entry) => entry.captain) || null;
    const members = rankMembers(approved.filter((member) => member.team === label)).map((member) => ({
      ...member,
      isCaptain: Boolean(captainEntry && (
        (captainEntry.memberId && captainEntry.memberId === String(member.userId || ''))
        || nameKey(captainEntry.name) === nameKey(member.name)
      ))
    }));
    const lock = lockByLabel.get(label);
    return {
      label,
      members,
      topFour: topFourOf(members).map((member) => ({ name: member.name, value: member.blitz.value })),
      average: teamAverage(members),
      // An estimate only: where this average would have sat in the last season's ordered list.
      // The season's own table when it has one: the season before it is what its teams are
      // measured against, not a table written into the code.
      // The season's own cap list is the basis when it has one - it is the table she keeps per
      // season, copied from the season before. Without one, the older teams-and-divisions table.
      estimatedDivision: estimateDivisionFromCaps(teamAverage(members), current.record?.divisionCaps, current.record?.name || current.name)
        || estimateDivision(teamAverage(members), current.record?.divisionReference),
      locked: Boolean(lock?.locked),
      lockedAt: lock?.lockedAt || null,
      lockedAverage: lock?.locked ? (lock.average ?? null) : null,
      lockedTopFour: lock?.locked ? (lock.topFour || []).map((member) => ({ name: member.name, value: member.value })) : [],
      // Who captains this team, when the season record says. The record's team for this label is
      // the one the admin edits, so the card and the editor cannot disagree.
      captain: recordTeam?.captain || ''
    };
  });

  const warnings = buildTeamWarnings(teams);
  const setting = await CclSetting.findOne({ season: current.name }).lean();
  const pastSeasons = await CclSeason.find({ status: 'past' }).select(CCL_SEASON_READ_PROJECTION).lean();
  const linkedNames = await rosterIndex(User, pastSeasons.flatMap((record) => (record.roster || []).map((entry) => entry.name)));
  // The members the club has confirmed by hand, looked up once for every past season on the page.
  const confirmedIds = [...new Set(pastSeasons.flatMap((record) => (record.roster || [])
    .map((entry) => confirmedMemberId(record.name, entry.name))
    .filter(Boolean)))];
  const confirmedMembers = new Map();
  if (User && confirmedIds.length) {
    const found = await User.find({ _id: { $in: confirmedIds } })
      .select('name linkedHistoricalName profileImage photoUpdatedAt chessComAvatarFetchedAt')
      .lean();
    found.forEach((member) => confirmedMembers.set(String(member._id), member));
  }
  return {
    ...seasonRules(current),
    // What the page prints about the season it is showing, and the seasons already played.
    seasonInfo: seasonPayload(current.record),
    pastSeasons: pastSeasons
      .sort((a, b) => seasonOrder(b).localeCompare(seasonOrder(a)))
      .map((record) => {
        const payload = seasonPayload(record);
        return {
          name: record.name,
          // The dates the season ran, so a season can sit in the timeline by date like any event.
          dates: {
            deadline: record.deadline || '',
            startsOn: record.startsOn || '',
            playoffsOn: record.playoffsOn || '',
            endsOn: record.endsOn || ''
          },
          banner: payload.banner,
          resultPicture: payload.resultPicture,
          teamName: record.teamName || '',
          captain: record.captain || '',
          archiveUrl: record.archiveUrl || '',
          roster: (record.roster || []).map((entry) => {
            const hits = linkedNames.get(nameKey(entry.name)) || [];
            const member = confirmedMembers.get(confirmedMemberId(record.name, entry.name))
              || (hits.length === 1 ? hits[0] : null);
            // The stored name can carry a stray space; the link and the label use the trimmed one.
            const storedName = member ? String(member.name || '').trim() : '';
            const memberName = storedName && storedName === storedName.toLowerCase()
              ? storedName.replace(/(^|\s)(\p{L})/gu, (all, space, letter) => `${space}${letter.toUpperCase()}`)
              : storedName;
            return {
              name: entry.name,
              rating: entry.rating ?? null,
              memberName,
              memberHref: memberName ? `/profile?name=${encodeURIComponent(memberName)}` : '',
              // The same picture the profile card and the community page use.
              avatarUrl: member ? memberAvatarUrl(member) || '' : ''
            };
          }),
          // Kept in the record and shown as a plain list on a wide screen; never a replay.
          matches: (record.matches || []).map((match) => ({
            stage: match.stage || '',
            round: match.round || '',
            date: match.date || '',
            opponent: match.opponent || '',
            score: match.score || '',
            result: match.result || ''
          })),
          result: {
            division: record.result?.division ?? null,
            placement: record.result?.placement || '',
            won: Boolean(record.result?.won),
            summary: record.result?.summary || ''
          },
          // The teams the season played, so a card can name the team it is about - Team A for a
          // season the club entered one team in - beside that team's placement and division.
          // The match record stays in the record and out of the payload the page reads.
          teams: (record.teams || []).map((team) => ({
            key: team.key || '',
            name: team.name || '',
            placement: team.placement || '',
            division: team.division ?? null,
            captain: team.captain || '',
            archiveUrl: team.archiveUrl || ''
          }))
        };
      }),
    divisionEstimate: {
      season: CCL_DIVISION_REFERENCE.season,
      stage: CCL_DIVISION_REFERENCE.stage,
      note: DIVISION_ESTIMATE_NOTE
    },
    rosterSize: Number(setting?.rosterSize) || MIN_ROSTER,
    teams: teams.map((team) => ({ ...team, warnings: warnings[team.label] || [] })),
    pool: approved.filter((member) => !member.team),
    ineligible: ineligible.map((member) => ({ ...member, problems: eligibilityProblems(member) })),
    pendingCount: requests.filter((request) => request.status === 'Pending').length
  };
};

function registerCclRoutes(app, deps) {
  const { requireCapability, getVerifiedRequestUser, User } = deps;

  // Every CCL route works on the season in progress. Resolving it once here keeps it out of
  // twenty call sites and means a new season is picked up on the next request.
  app.use('/api/ccl', async (req, res, next) => {
    try {
      req.cclSeason = await seasonContext();
    } catch (error) {
      req.cclSeason = { name: CCL_SEASON, deadline: CCL_DEADLINE, record: null };
    }
    next();
  });

  // getVerifiedRequestUser returns a thin identity (email, role, clubRoles) by design, so the
  // link has to be read from the member record itself - the same chessComProfileLinked flag the
  // profile card and tournament registration read.
  const loadMember = async (req) => {
    const identity = await getVerifiedRequestUser(req);
    if (!identity?._id) return null;
    const member = await User.findById(identity._id)
      .select('name email role clubRoles chessComProfileLinked chessComUsername profileImage photoUpdatedAt chessComAvatarFetchedAt')
      .lean();
    return member || null;
  };
  // The site's own idea of a connected account: the linked flag, or a stored handle that the
  // club put there. Either one means the member has an account to read, and refusing them the
  // form when they can see the account on their own profile is the bug this replaces.
  const isChessComLinked = (member) => Boolean(String(member?.chessComUsername || '').trim() || member?.chessComProfileLinked);

  // The page itself: public, because the roster is meant to be read by the club.
  app.get('/api/ccl/board', async (req, res) => {
    try {
      return res.json(await buildBoard(User, req.cclSeason));
    } catch (error) {
      return res.status(500).json({ error: 'Could not load the CCL teams.' });
    }
  });

  // My own request, so the player can see where it stands without seeing anyone else's.
  app.get('/api/ccl/me', async (req, res) => {
    try {
      const requestUser = await loadMember(req);
      if (!requestUser) return res.status(401).json({ error: 'Sign in to see your CCL request.' });
      const mine = await CclRequest.findOne({ season: req.cclSeason.name, userId: requestUser._id }).lean();
      return res.json({
        request: mine ? publicMember(mine, requestUser) : null,
        // The request is made against the account on the member's profile, so the page has to
        // know whether there is one before it offers the button.
        chessComLinked: isChessComLinked(requestUser),
        chessComUsername: isChessComLinked(requestUser) ? String(requestUser.chessComUsername || '').trim() : '',
        ...seasonRules(req.cclSeason)
      });
    } catch (error) {
      return res.status(500).json({ error: 'Could not load your CCL request.' });
    }
  });

  // A request, not a join: it sits Pending until the admin acts on it.
  app.post('/api/ccl/requests', async (req, res) => {
    try {
      const requestUser = await loadMember(req);
      if (!requestUser) return res.status(401).json({ error: 'Sign in to request a place on a CCL team.' });

      // Same rule as tournament registration: the Chess.com account has to be on the profile
      // already. A typed handle is not accepted, because the number the division is set from has
      // to belong to the person who owns the account.
      const linkedUsername = String(requestUser.chessComUsername || '').trim();
      if (!isChessComLinked(requestUser)) {
        return res.status(400).json({
          error: 'Connect a Chess.com account to your profile before requesting a CCL place.',
          requiresChessIdentity: true
        });
      }
      const username = linkedUsername;

      const existing = await CclRequest.findOne({ season: req.cclSeason.name, userId: requestUser._id });
      if (existing && existing.status === 'Approved') {
        return res.status(409).json({ error: 'Your request is already approved. Ask the admin to change your team.' });
      }

      const snapshot = await captureBlitzSnapshot(username);

      const clash = await CclRequest.findOne({
        season: req.cclSeason.name,
        chessComUsername: snapshot.chessComUsername,
        userId: { $ne: requestUser._id }
      }).lean();
      if (clash) {
        // The same person can end up with two accounts (email one day, Google the next). When the
        // request is theirs - same email - hand it back to the account they are using now instead
        // of dead-ending them on a refusal they cannot act on.
        const samePerson = String(clash.email || '').toLowerCase() === String(requestUser.email || '').toLowerCase();
        if (!samePerson) {
          return res.status(409).json({
            error: `That Chess.com account is already on ${clash.name || 'another member'}'s request.`,
            code: 'chessAccountTaken'
          });
        }
        await CclRequest.updateOne(
          { _id: clash._id },
          { $set: { userId: requestUser._id, name: requestUser.name || clash.name || '' } }
        );
        const adopted = await CclRequest.findById(clash._id).lean();
        return res.json({ request: publicMember(adopted, requestUser), ...seasonRules(req.cclSeason) });
      }

      const payload = {
        name: requestUser.name || '',
        email: String(requestUser.email || '').toLowerCase(),
        chessComUsername: snapshot.chessComUsername,
        status: 'Pending',
        submittedAt: new Date(),
        reviewedAt: null,
        reviewedBy: '',
        blitz: {
          value: snapshot.value,
          peakDate: snapshot.peakDate,
          source: snapshot.source,
          capturedAt: snapshot.capturedAt,
          gamesInWindow: snapshot.gamesInWindow,
          totalBlitzGames: snapshot.totalBlitzGames,
          accountAgeDays: snapshot.accountAgeDays
        },
        eligibility: snapshot.eligibility
      };

      const saved = existing
        ? await CclRequest.findOneAndUpdate(
          { _id: existing._id },
          { $set: { ...payload, team: existing.team || '' } },
          { new: true }
        )
        : await CclRequest.create({ season: req.cclSeason.name, userId: requestUser._id, ...payload });

      return res.json({ request: publicMember(saved), ...seasonRules(req.cclSeason) });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'That Chess.com account is already on a request.' });
      }
      return res.status(error.statusCode || 500).json({ error: error.message || 'Could not save your request.' });
    }
  });

  // The admin's queue: every request with the number it was measured at.
  // The admin adding a player by hand, before anyone has requested a place and before the season
  // has any teams. The player is always an account the app already knows - never a name typed into
  // a box - because the season's list is a list of people and the rating the division is set from
  // has to belong to one of them. Their eligibility is read and shown, never used to refuse.
  app.post('/api/ccl/requests/by-member', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const userId = String(req.body?.userId || '').trim();
      if (!userId) return res.status(400).json({ error: 'Choose a member to add.' });

      const member = await User.findById(userId)
        .select('name email chessComUsername chessComProfileLinked profileImage photoUpdatedAt chessComAvatarFetchedAt')
        .lean();
      if (!member) return res.status(404).json({ error: 'That member no longer exists.' });

      const existing = await CclRequest.findOne({ season: req.cclSeason.name, userId: member._id });
      if (existing && existing.status === 'Approved') {
        return res.status(409).json({ error: `${member.name || 'That member'} is already on this season's list.` });
      }

      // The rating is a reading, not a condition. A member with no Chess.com account on their
      // profile, or one whose account cannot be read right now, is added with no reading.
      const username = String(member.chessComUsername || '').trim();
      let snapshot = null;
      if (username) {
        try {
          snapshot = await captureBlitzSnapshot(username);
        } catch (error) {
          snapshot = null;
        }
      }

      const payload = {
        name: member.name || '',
        email: String(member.email || '').toLowerCase(),
        chessComUsername: snapshot?.chessComUsername || username,
        status: 'Approved',
        submittedAt: existing?.submittedAt || new Date(),
        reviewedAt: new Date(),
        reviewedBy: 'added by the admin',
        blitz: snapshot
          ? {
            value: snapshot.value,
            peakDate: snapshot.peakDate,
            source: snapshot.source,
            capturedAt: snapshot.capturedAt,
            gamesInWindow: snapshot.gamesInWindow,
            totalBlitzGames: snapshot.totalBlitzGames,
            accountAgeDays: snapshot.accountAgeDays
          }
          : {},
        eligibility: snapshot?.eligibility || { blitzGames: false, accountAge: false },
        // Marked so the eligibility lines stay information: the admin chose this player.
        addedByAdmin: true
      };

      const saved = existing
        ? await CclRequest.findOneAndUpdate({ _id: existing._id }, { $set: payload }, { new: true })
        : await CclRequest.create({ season: req.cclSeason.name, userId: member._id, team: '', ...payload });

      // The board comes back with the new player, so the page can show them without asking again.
      return res.json({ request: publicMember(saved, member), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'That member is already on this season.' });
      }
      return res.status(error.statusCode || 500).json({ error: error.message || 'Could not add that member.' });
    }
  });

  app.get('/api/ccl/requests', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const requests = await CclRequest.find({ season: req.cclSeason.name }).sort({ submittedAt: 1 }).lean();
      const members = requests.length
        ? await User.find({ _id: { $in: requests.map((row) => row.userId).filter(Boolean) } })
          .select('name profileImage photoUpdatedAt chessComAvatarFetchedAt').lean()
        : [];
      const memberById = new Map(members.map((member) => [String(member._id), member]));
      return res.json({
        ...seasonRules(req.cclSeason),
        // Highest value first, the same number printed beside the name: the queue and the
        // ranking then read the same way, and a player cannot appear below a weaker one.
        requests: rankMembers(requests.map((request) => ({
          ...publicMember(request, memberById.get(String(request.userId)) || null),
          email: request.email || '',
          submittedAt: request.submittedAt || null,
          reviewedAt: request.reviewedAt || null,
          reviewedBy: request.reviewedBy || ''
        })))
      });
    } catch (error) {
      return res.status(500).json({ error: 'Could not load CCL requests.' });
    }
  });

  // Approve or reject. Approval takes a fresh reading, because the division number is meant to
  // be the one the player carries into registration, not the one from an old submission.
  app.post('/api/ccl/requests/:id/review', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const requestUser = await getVerifiedRequestUser(req);
      const status = String(req.body?.status || '');
      if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({ error: 'Send status Approved or Rejected.' });
      }

      const request = await CclRequest.findOne({ _id: req.params.id, season: req.cclSeason.name });
      if (!request) return res.status(404).json({ error: 'Request not found.' });

      if (status === 'Approved') {
        const snapshot = await captureBlitzSnapshot(request.chessComUsername);
        request.blitz = {
          value: snapshot.value,
          peakDate: snapshot.peakDate,
          source: snapshot.source,
          capturedAt: snapshot.capturedAt,
          gamesInWindow: snapshot.gamesInWindow,
          totalBlitzGames: snapshot.totalBlitzGames,
          accountAgeDays: snapshot.accountAgeDays
        };
        request.eligibility = snapshot.eligibility;
      } else {
        request.team = '';
      }

      request.status = status;
      request.reviewedAt = new Date();
      request.reviewedBy = requestUser?.email || '';
      await request.save();

      return res.json({ request: publicMember(request.toObject ? request.toObject() : request), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message || 'Could not update the request.' });
    }
  });

  // Team A, B, C or D, or an empty string to put the player back in the pool.
  app.post('/api/ccl/requests/:id/team', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const label = String(req.body?.team || '').trim().toUpperCase();
      if (label && !CCL_TEAM_LABELS.includes(label)) {
        return res.status(400).json({ error: `Team must be one of ${CCL_TEAM_LABELS.join(', ')}.` });
      }

      const request = await CclRequest.findOne({ _id: req.params.id, season: req.cclSeason.name });
      if (!request) return res.status(404).json({ error: 'Request not found.' });
      if (request.status !== 'Approved') {
        return res.status(409).json({ error: 'Approve the player before assigning a team.' });
      }
      if (label && !isEligible(publicMember(request.toObject ? request.toObject() : request))) {
        return res.status(409).json({ error: 'This player is not eligible yet, so they cannot go on a team.' });
      }

      // One player, one team, per season, enforced here and not only by the chips: a direct call
      // that would give this player a second team is refused.
      if (label) {
        const seasonRequests = await CclRequest.find({ season: req.cclSeason.name }).lean();
        const clashes = findDoubleMemberships([
          ...seasonRequests.filter((row) => String(row._id) !== String(request._id)),
          { ...request.toObject(), team: label }
        ]);
        if (clashes.length) {
          const held = clashes[0].first;
          return res.status(409).json({ error: `That player is already on Team ${held}. A player belongs to one team per season.` });
        }
      }

      request.team = label;
      await request.save();

      return res.json({ request: publicMember(request.toObject ? request.toObject() : request), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not move the player.' });
    }
  });

  // Split the approved pool by strength, at the roster size the admin picks. A manual move
  // afterwards still wins: this only writes the starting shape.
  app.post('/api/ccl/teams/auto-assign', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const rosterSize = Number(req.body?.rosterSize);
      if (!Number.isFinite(rosterSize) || rosterSize < MIN_ROSTER || rosterSize > MAX_ROSTER) {
        return res.status(400).json({ error: `Roster size must be between ${MIN_ROSTER} and ${MAX_ROSTER}.` });
      }

      const approvedAll = await CclRequest.find({ season: req.cclSeason.name, status: 'Approved' }).lean();
      const eligible = approvedAll.map((request) => publicMember(request)).filter(isEligible);
      if (!eligible.length) {
        return res.status(409).json({ error: 'No approved player is eligible yet, so there is nobody to place.' });
      }

      await CclSetting.findOneAndUpdate(
        { season: req.cclSeason.name },
        { $set: { rosterSize } },
        { upsert: true }
      );

      const ranked = rankMembers(eligible);
      const assignment = sliceIntoTeams(ranked, rosterSize);
      // Ineligible players are cleared out of any team they were put in by hand: they cannot play,
      // so they must not sit in a roster or count toward a division.
      const ineligible = approvedAll
        .map((request) => publicMember(request))
        .filter((member) => !isEligible(member));
      await Promise.all([
        ...ranked.map((member) => CclRequest.updateOne(
          { _id: member.requestId, season: req.cclSeason.name },
          { $set: { team: assignment.get(member.requestId) || '' } }
        )),
        ...ineligible.map((member) => CclRequest.updateOne(
          { _id: member.requestId, season: req.cclSeason.name },
          { $set: { team: '' } }
        ))
      ]);

      return res.json({ rosterSize, assigned: ranked.length, ineligible: ineligible.length, board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not distribute the players.' });
    }
  });

  // Remove a player from the season: the request goes, so they are back to having none and can
  // send a fresh one. Taking someone off a team is the team endpoint with an empty label.
  app.delete('/api/ccl/requests/:id', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const deleted = await CclRequest.findOneAndDelete({ _id: req.params.id, season: req.cclSeason.name });
      if (!deleted) return res.status(404).json({ error: 'Request not found.' });
      return res.json({ removed: publicMember(deleted.toObject ? deleted.toObject() : deleted), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not remove the player.' });
    }
  });

  // Who captains a team on the board. The pick is stored on the season record's team for that
  // label, as a flag on the player's squad entry - the same place the season editor writes it - so
  // there is one record of the captain and two ways to set it. An empty pick clears it, and the
  // player has to be on that team to captain it.
  app.post('/api/ccl/teams/:label/captain', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const label = String(req.params.label || '').trim().toUpperCase();
      if (!CCL_TEAM_LABELS.includes(label)) {
        return res.status(400).json({ error: 'Unknown team.' });
      }
      const record = await findSeason(req.cclSeason.name);
      if (!record) return res.status(404).json({ error: 'Season not found.' });

      const userId = String(req.body?.userId || '').trim();
      const clear = !userId;
      const member = userId
        ? await CclRequest.findOne({ season: req.cclSeason.name, userId, status: 'Approved', team: label }).lean()
        : null;
      if (!clear && !member) {
        return res.status(409).json({ error: `That player is not on Team ${label}.` });
      }

      record.teams = record.teams || [];
      let team = record.teams.find((entry) => (entry.boardLabel || entry.key) === label);
      if (!team) {
        record.teams.push({
          key: label,
          name: `Team ${label}`,
          boardLabel: label,
          placement: '',
          division: null,
          captain: '',
          archiveUrl: '',
          squad: [],
          matches: [],
          result: { division: null, placement: '', won: false, summary: '' }
        });
        team = record.teams[record.teams.length - 1];
      }
      team.squad = team.squad || [];

      if (clear) {
        team.squad.forEach((entry) => { entry.captain = false; });
        team.captain = '';
      } else {
        const name = String(member.name || member.chessComUsername || '').trim();
        let entry = team.squad.find((row) => (
          (row.memberId && row.memberId === String(member.userId))
          || nameKey(row.name) === nameKey(name)
        ));
        if (!entry) {
          team.squad.push({ name, rating: member.blitz?.value ?? null, memberId: String(member.userId || ''), captain: true });
          entry = team.squad[team.squad.length - 1];
        }
        team.squad.forEach((row) => { row.captain = row === entry; });
        team.captain = entry.name;
      }

      mirrorSingleTeam(record);
      await record.save();
      return res.json({ board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not set the captain.' });
    }
  });

  // Lock freezes the four players and the mean the division is set from.
  app.post('/api/ccl/teams/:label/lock', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const requestUser = await getVerifiedRequestUser(req);
      const label = String(req.params.label || '').trim().toUpperCase();
      if (!CCL_TEAM_LABELS.includes(label)) {
        return res.status(400).json({ error: 'Unknown team.' });
      }

      const members = await CclRequest.find({ season: req.cclSeason.name, status: 'Approved', team: label }).lean();
      if (members.length < MIN_ROSTER) {
        return res.status(409).json({ error: `Team ${label} needs at least ${MIN_ROSTER} approved players before it can be locked.` });
      }

      const board = await buildBoard(User, req.cclSeason);
      const teamWarnings = board.teams.find((team) => team.label === label)?.warnings || [];

      const top = topFourOf(members.map((member) => publicMember(member)));
      const average = teamAverage(members.map((member) => publicMember(member)));

      const locked = await CclTeam.findOneAndUpdate(
        { season: req.cclSeason.name, label },
        {
          $set: {
            locked: true,
            lockedAt: new Date(),
            lockedBy: requestUser?.email || '',
            topFour: top.map((member) => ({
              requestId: member.requestId,
              name: member.name,
              chessComUsername: member.chessComUsername,
              value: member.blitz.value
            })),
            average
          }
        },
        { new: true, upsert: true }
      );

      return res.json({ team: locked, warnings: teamWarnings, board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not lock the team.' });
    }
  });

  app.post('/api/ccl/teams/:label/unlock', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const label = String(req.params.label || '').trim().toUpperCase();
      if (!CCL_TEAM_LABELS.includes(label)) {
        return res.status(400).json({ error: 'Unknown team.' });
      }
      await CclTeam.findOneAndUpdate(
        { season: req.cclSeason.name, label },
        { $set: { locked: false, lockedAt: null, lockedBy: '', topFour: [], average: null } },
        { upsert: true }
      );
      return res.json({ board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not unlock the team.' });
    }
  });

  // --- Seasons ------------------------------------------------------------------------------
  // A season is the unit the club works in: its dates, its pictures and its result. The page
  // follows the record marked current; a finished season keeps its players and teams and turns
  // into a line in the past-seasons strip. Nothing here is scheduled.

  const seasonView = (record) => {
    const payload = seasonPayload(record);
    return {
      name: record.name,
      status: record.status,
      announcementUrl: record.announcementUrl || '',
      dates: {
        deadline: record.deadline || '',
        startsOn: record.startsOn || '',
        playoffsOn: record.playoffsOn || '',
        endsOn: record.endsOn || ''
      },
      banner: payload.banner,
      prizes: payload.prizes,
      schedule: payload.schedule,
      resultPicture: payload.resultPicture,
      result: {
        division: record.result?.division ?? null,
        placement: record.result?.placement || '',
        won: Boolean(record.result?.won),
        summary: record.result?.summary || ''
      },
      teamName: record.teamName || '',
      captain: record.captain || '',
      archiveUrl: record.archiveUrl || '',
      // The division table: the season's own caps, the season they were copied from, and whether
      // she has changed the copy. An estimate, never a published list.
      divisionCaps: (record.divisionCaps || []).map((row) => ({ label: row.label || '', cap: row.cap ?? null })),
      divisionCapsFrom: record.divisionCapsFrom || '',
      divisionCapsEdited: Boolean(record.divisionCapsEdited),
      divisionReference: {
        season: record.divisionReference?.season || '',
        stage: record.divisionReference?.stage || '',
        source: record.divisionReference?.source || '',
        teams: (record.divisionReference?.teams || []).map((entry) => ({
          division: entry.division ?? null,
          rating: entry.rating ?? null,
          team: entry.team || ''
        }))
      },
      roster: (record.roster || []).map((entry) => ({ name: entry.name || '', rating: entry.rating ?? null })),
      // The teams this season played. A season that predates teams is migrated to one team, so
      // this is always the record of what was played.
      teams: (record.teams || []).map((team) => {
        // A team written before the squad could carry the flag keeps its captain as a name beside
        // the squad. That name flags its entry here, so the editor shows the captain already
        // picked and the next save writes the flag to the record.
        const captainName = String(team.captain || '').trim().toLowerCase();
        const alreadyFlagged = (team.squad || []).some((entry) => entry.captain);
        return {
        key: team.key || '',
        name: team.name || '',
        boardLabel: team.boardLabel || '',
        placement: team.placement || '',
        division: team.division ?? null,
        captain: team.captain || '',
        archiveUrl: team.archiveUrl || '',
        // The captain flag travels with the entry: the editor shows the captain already picked,
        // and the team's captain name is read from this flag rather than stored beside it.
        squad: (team.squad || []).map((entry) => ({
          name: entry.name || '',
          rating: entry.rating ?? null,
          captain: Boolean(entry.captain)
            || (!alreadyFlagged && Boolean(captainName)
              && String(entry.name || '').trim().toLowerCase() === captainName)
        })),
        matches: (team.matches || []).map((match) => ({
          stage: match.stage || '',
          round: match.round || '',
          date: match.date || '',
          opponent: match.opponent || '',
          score: match.score || '',
          result: match.result || ''
        })),
        result: {
          division: team.result?.division ?? null,
          placement: team.result?.placement || '',
          won: Boolean(team.result?.won),
          summary: team.result?.summary || ''
        }
        };
      })
    };
  };

  // A result, written the same way whether the season is finished in one go or edited later.
  const resultFields = (value) => {
    const result = value || {};
    const division = result.division === null || result.division === undefined || result.division === ''
      ? null
      : Number(result.division);
    return {
      division: Number.isFinite(division) ? division : null,
      placement: String(result.placement || '').slice(0, 60),
      won: Boolean(result.won),
      summary: String(result.summary || '').slice(0, 300)
    };
  };

  // The seasons the club has: the one in progress and the ones already played, newest first.
  // Every season has a division table: Fall 2026's is the list she gave, and each later season
  // starts with a copy of the most recent earlier one. This runs on the read because it is where
  // the tables are first needed, and it writes only for a season that has none.
  const ensureDivisionTables = async () => {
    const fall = await CclSeason.findOne({ name: 'Fall 2026' });
    if (fall && !(fall.divisionCaps || []).length) {
      fall.divisionCaps = FALL_2026_DIVISION_CAPS.map((row) => ({ label: row.label, cap: row.cap }));
      fall.divisionCapsFrom = 'Chess.com Fall 2026 Collegiate Chess League';
      fall.divisionCapsEdited = false;
      await fall.save();
    }
    const empty = await CclSeason.find({ 'divisionCaps.0': { $exists: false } }).select('name').lean();
    for (const record of empty) {
      const doc = await CclSeason.findById(record._id);
      if (doc) await copyDivisionTable(doc);
    }
  };

  app.get('/api/ccl/seasons', async (req, res) => {
    try {
      await ensureDivisionTables();
      const records = await CclSeason.find().select(CCL_SEASON_READ_PROJECTION).lean();
      const current = records.find((row) => row.status === 'current') || null;
      const past = records
        .filter((row) => row.status === 'past')
        .sort((a, b) => seasonOrder(b).localeCompare(seasonOrder(a)));
      const upcoming = records
        .filter((row) => row.status === 'upcoming')
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
      return res.json({
        current: current ? seasonView(current) : null,
        upcoming: upcoming.map(seasonView),
        past: past.map(seasonView)
      });
    } catch (error) {
      return res.status(500).json({ error: 'Could not load the CCL seasons.' });
    }
  });

  // Create a season without finishing the current one. It is created as upcoming: it exists so the
  // next term can be set up in advance - its teams, its matches, its pictures - and it becomes the
  // season the page shows when the current one is finished, or when it is made current here.
  app.post('/api/ccl/seasons', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ');
      if (name.length < 3 || name.length > 60) {
        return res.status(400).json({ error: 'Name the season, for example Fall 2027.' });
      }
      if (await CclSeason.exists({ name })) {
        return res.status(409).json({ error: `A season called ${name} already exists.` });
      }
      // Only one season can be in progress, so a new one never takes that place by surprise.
      const record = await CclSeason.create({ name, status: 'upcoming' });
      // The division table starts as a copy of the most recent season that has one: the last
      // published caps are the best basis for the coming season, and she edits them from there.
      await copyDivisionTable(record);
      return res.status(201).json({ season: seasonView(record.toObject()) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not create the season.' });
    }
  });

  // A season's table is copied from the season before it, marked with where it came from and that
  // it has not been edited. Nothing assumes how many rows there are.
  const copyDivisionTable = async (record) => {
    if (!record || (record.divisionCaps || []).length) return false;
    const order = seasonOrder(record);
    const earlier = (await CclSeason.find({ 'divisionCaps.0': { $exists: true } }).lean())
      .filter((candidate) => String(candidate.name) !== String(record.name) && seasonOrder(candidate) < order)
      .sort((a, b) => seasonOrder(b).localeCompare(seasonOrder(a)))[0];
    if (!earlier) return false;
    record.divisionCaps = (earlier.divisionCaps || []).map((row) => ({ label: row.label || '', cap: row.cap ?? null }));
    record.divisionCapsFrom = earlier.name;
    record.divisionCapsEdited = false;
    await record.save();
    return true;
  };

  // The division table of one season, as she edits it. Saving it marks it as edited from the copy,
  // so the page can say plainly that this is her own table and not the season before's.
  app.put('/api/ccl/seasons/:name/division-caps', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const record = await findSeason(req.params.name);
      if (!record) return res.status(404).json({ error: 'Season not found.' });
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
      if (!rows) return res.status(400).json({ error: 'Send the table as a list of rows.' });
      if (rows.length > 60) return res.status(400).json({ error: 'That is more rows than a division table has.' });

      record.divisionCaps = rows.slice(0, 60).map((row, index) => {
        const label = String(row?.label || '').trim().slice(0, 20);
        const raw = row?.cap;
        const cap = raw === '' || raw === null || raw === undefined ? null : Number(raw);
        if (cap !== null && (!Number.isFinite(cap) || cap < 0 || cap > 5000)) {
          throw Object.assign(new Error(`Row ${index + 1}: the cap is a rating, for example 2100.`), { statusCode: 400 });
        }
        return { label, cap };
      });
      record.divisionCapsEdited = true;
      await record.save();
      return res.json({ season: seasonView(record.toObject()), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message || 'Could not save the division table.' });
    }
  });

  // One team inside a season. The key is what the admin panel edits it by: the registration team
  // label (A, B, C, D) when the team is that one, otherwise a name of the club's choosing.
  const findSeason = async (name) => {
    const record = await CclSeason.findOne({ name: String(name || '') });
    return record;
  };

  // A team with one team in the season keeps the season's own fields in step, so the card that
  // reads those fields shows what the admin just typed.
  const mirrorSingleTeam = (record) => {
    if ((record.teams || []).length !== 1) return;
    const team = record.teams[0];
    record.teamName = team.key || team.name || record.teamName;
    record.captain = team.captain || '';
    if (team.archiveUrl) record.archiveUrl = team.archiveUrl;
    record.roster = (team.squad || []).map((entry) => ({ name: entry.name, rating: entry.rating ?? null }));
    record.matches = (team.matches || []).map((match) => ({
      stage: match.stage, round: match.round, date: match.date,
      opponent: match.opponent, score: match.score, result: match.result
    }));
    record.result = {
      division: team.result?.division ?? team.division ?? null,
      placement: team.result?.placement || team.placement || '',
      won: Boolean(team.result?.won),
      summary: team.result?.summary || ''
    };
  };

  const teamFields = (body) => {
    const squad = Array.isArray(body?.squad) ? body.squad : null;
    const matches = Array.isArray(body?.matches) ? body.matches : null;
    const fields = {};
    if (body?.name !== undefined) fields.name = String(body.name || '').slice(0, 60);
    if (body?.placement !== undefined) fields.placement = String(body.placement || '').slice(0, 60);
    if (body?.division !== undefined) {
      const division = body.division === '' || body.division === null ? null : Number(body.division);
      if (division !== null && (!Number.isFinite(division) || division < 1 || division > 999)) {
        return { error: 'The division is a number, for example 16.' };
      }
      fields.division = division;
      fields.result = { ...(fields.result || {}), division };
    }
    if (body?.captain !== undefined) fields.captain = String(body.captain || '').slice(0, 60);
    if (body?.archiveUrl !== undefined) fields.archiveUrl = String(body.archiveUrl || '').slice(0, 300);
    if (squad) {
      fields.squad = squad
        .filter((entry) => entry && String(entry.name || '').trim())
        .slice(0, 20)
        .map((entry) => ({
          name: String(entry.name).trim().slice(0, 60),
          rating: entry.rating === '' || entry.rating === null || entry.rating === undefined ? null : Number(entry.rating),
          memberId: String(entry.memberId || '').slice(0, 40)
        }));
    }
    if (matches) {
      fields.matches = matches
        .filter((match) => match && (String(match.opponent || '').trim() || String(match.round || '').trim()))
        .slice(0, 60)
        .map((match) => ({
          stage: String(match.stage || '').slice(0, 60),
          round: String(match.round || '').slice(0, 60),
          date: String(match.date || '').slice(0, 40),
          opponent: String(match.opponent || '').slice(0, 40),
          score: String(match.score || '').slice(0, 20),
          result: ['Won', 'Lost', 'Draw'].includes(match.result) ? match.result : ''
        }));
    }
    return { fields };
  };

  app.post('/api/ccl/seasons/:name/teams', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const record = await findSeason(req.params.name);
      if (!record) return res.status(404).json({ error: 'Season not found.' });
      const { fields, error } = teamFields(req.body);
      if (error) return res.status(400).json({ error });
      const boardLabel = String(req.body?.boardLabel || '').trim().toUpperCase();
      if (boardLabel && !CCL_TEAM_LABELS.includes(boardLabel)) {
        return res.status(400).json({ error: 'A registration team is one of A, B, C or D.' });
      }
      const name = String(fields.name || '').trim() || (boardLabel ? `Team ${boardLabel}` : 'Team');
      const key = boardLabel || name.replace(/\s+/g, '-').toLowerCase();
      if ((record.teams || []).some((team) => team.key === key)) {
        return res.status(409).json({ error: `This season already has a team called ${key}.` });
      }
      record.teams = [...(record.teams || []), {
        key, name, boardLabel,
        placement: fields.placement || '',
        division: fields.division ?? null,
        captain: fields.captain || '',
        archiveUrl: fields.archiveUrl || '',
        squad: fields.squad || [],
        matches: fields.matches || [],
        result: { division: fields.division ?? null, placement: fields.placement || '', won: false, summary: '' }
      }];
      mirrorSingleTeam(record);
      await record.save();
      return res.status(201).json({ season: seasonView(record.toObject()) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not add the team.' });
    }
  });

  app.put('/api/ccl/seasons/:name/teams/:key', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const record = await findSeason(req.params.name);
      if (!record) return res.status(404).json({ error: 'Season not found.' });
      const team = (record.teams || []).find((entry) => entry.key === String(req.params.key || ''));
      if (!team) return res.status(404).json({ error: 'That team is not in this season.' });
      const { fields, error } = teamFields(req.body);
      if (error) return res.status(400).json({ error });
      Object.assign(team, fields);
      if (fields.division !== undefined || fields.placement !== undefined) {
        team.result = {
          division: team.division ?? null,
          placement: team.placement || '',
          won: Boolean(team.result?.won),
          summary: team.result?.summary || ''
        };
      }
      if (req.body?.won !== undefined) {
        team.result = { ...(team.result || {}), won: Boolean(req.body.won) };
      }
      if (req.body?.summary !== undefined) {
        team.result = { ...(team.result || {}), summary: String(req.body.summary || '').slice(0, 300) };
      }
      mirrorSingleTeam(record);
      await record.save();
      return res.json({ season: seasonView(record.toObject()) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not save the team.' });
    }
  });

  app.delete('/api/ccl/seasons/:name/teams/:key', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const record = await findSeason(req.params.name);
      if (!record) return res.status(404).json({ error: 'Season not found.' });
      const before = (record.teams || []).length;
      record.teams = (record.teams || []).filter((team) => team.key !== String(req.params.key || ''));
      if (record.teams.length === before) {
        return res.status(404).json({ error: 'That team is not in this season.' });
      }
      await record.save();
      return res.json({ season: seasonView(record.toObject()) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not remove the team.' });
    }
  });

  // The dates and the result of one season. The name never changes: it is how the requests and
  // teams of that season are found.
  app.put('/api/ccl/seasons/:name', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const record = await CclSeason.findOne({ name: String(req.params.name || '') });
      if (!record) return res.status(404).json({ error: 'Season not found.' });

      if (req.body?.announcementUrl !== undefined) {
        const link = String(req.body.announcementUrl || '').trim();
        if (link && !/^https?:\/\/[^\s]+$/i.test(link)) {
          return res.status(400).json({ error: 'The announcement link has to be a web address, starting with https://' });
        }
        record.announcementUrl = link.slice(0, 300);
      }
      // The season's archive: the league's own page for it, filled in when the season ends. The
      // card's "Season archive" link is this field and nothing else.
      if (req.body?.archiveUrl !== undefined) {
        const link = String(req.body.archiveUrl || '').trim();
        if (link && !/^https?:\/\/[^\s]+$/i.test(link)) {
          return res.status(400).json({ error: 'The archive link has to be a web address, starting with https://' });
        }
        record.archiveUrl = link.slice(0, 300);
      }
      for (const key of ['deadline', 'startsOn', 'playoffsOn', 'endsOn']) {
        if (req.body?.[key] === undefined) continue;
        const text = String(req.body[key] || '').trim();
        if (text && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
          return res.status(400).json({ error: 'Dates go in as YYYY-MM-DD.' });
        }
        record[key] = text;
      }
      if (req.body?.result !== undefined) record.result = resultFields(req.body.result);
      await record.save();

      return res.json({ season: seasonView(record.toObject()), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not save the season.' });
    }
  });

  // One picture on a season: the banner, the prize table, the calendar, or the winning squad.
  app.post('/api/ccl/seasons/:name/image', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const kind = String(req.body?.kind || '');
      if (!CCL_IMAGE_KINDS.includes(kind)) {
        return res.status(400).json({ error: 'Choose banner, prizes, schedule or result.' });
      }
      const parsed = parseCclImage(req.body?.image);
      if (parsed.error) return res.status(400).json({ error: parsed.error });

      const record = await CclSeason.findOne({ name: String(req.params.name || '') });
      if (!record) return res.status(404).json({ error: 'Season not found.' });

      const field = CCL_IMAGE_FIELDS[kind];
      record[field] = {
        path: '',
        data: parsed.buffer,
        contentType: parsed.contentType,
        version: parsed.version,
        alt: String(req.body?.alt || '').slice(0, 300) || record[field]?.alt || ''
      };
      await record.save();

      return res.json({ season: seasonView(record.toObject()), board: await buildBoard(User, req.cclSeason) });
    } catch (error) {
      console.error('CCL season picture save failed:', error.message);
      return res.status(500).json({ error: 'Could not save the picture.' });
    }
  });

  // Finish a season: its result is recorded, it becomes history, and the next season becomes the
  // one the page shows. The next season starts with no pictures on purpose - the artwork changes
  // every season - and the response says so, because an empty page is otherwise a surprise.
  app.post('/api/ccl/seasons/:name/finish', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const record = await CclSeason.findOne({ name: String(req.params.name || '') });
      if (!record) return res.status(404).json({ error: 'Season not found.' });
      if (record.status !== 'current') {
        return res.status(409).json({ error: 'Only the season in progress can be finished.' });
      }

      const nextName = String(req.body?.nextName || '').trim();
      if (nextName.length < 3 || nextName.length > 60) {
        return res.status(400).json({ error: 'Name the next season, for example Fall 2027.' });
      }
      // A season set up in advance is waiting under that name: it takes over rather than clashing.
      const upcoming = await CclSeason.findOne({ name: nextName });
      if (upcoming && upcoming.status !== 'upcoming') {
        return res.status(409).json({ error: `A season called ${nextName} already exists.` });
      }

      record.status = 'past';
      // The result recorded is the one already on the season, carried by its teams. An explicit
      // result in the request still wins, but nothing is required and nothing is asked twice.
      if (req.body?.result !== undefined) record.result = resultFields(req.body.result);
      await record.save();
      if (upcoming) {
        upcoming.status = 'current';
        await upcoming.save();
      } else {
        await CclSeason.create({ name: nextName, status: 'current' });
      }

      // The season that just ended is the basis for the next one's table: it starts as a copy.
      const nextRecord = await CclSeason.findOne({ name: nextName });
      if (nextRecord) await copyDivisionTable(nextRecord);

      const nextSeason = await seasonContext();
      return res.json({
        season: seasonView(record.toObject()),
        next: seasonView((await CclSeason.findOne({ name: nextName })).toObject()),
        note: `${nextName} is now the season the page shows. It has no banner, prize table or calendar yet, and no dates: upload the pictures and set the dates in Seasons, or the page shows the season with no artwork.`,
        board: await buildBoard(User, nextSeason)
      });
    } catch (error) {
      return res.status(500).json({ error: 'Could not finish the season.' });
    }
  });

  // A season picture, served from the database when it was uploaded there.
  app.get('/api/ccl/seasons/:name/:kind', async (req, res) => {
    try {
      const kind = String(req.params.kind || '');
      if (!CCL_IMAGE_KINDS.includes(kind)) return res.status(404).json({ error: 'Unknown picture.' });
      const field = CCL_IMAGE_FIELDS[kind];
      const record = await CclSeason.findOne({ name: String(req.params.name || '') })
        .select(`${field}.data ${field}.contentType`)
        .lean();
      const image = record?.[field];
      if (!image?.data) return res.status(404).json({ error: 'No picture for that season.' });
      // The bytes come back from Mongo as a Binary, not always as a Node Buffer. Reading it the
      // wrong way sends an empty body with the right content type, which is worse than an error.
      const bytes = Buffer.isBuffer(image.data)
        ? image.data
        : Buffer.from(image.data?.buffer || image.data?.value?.() || image.data);
      if (!bytes.length) return res.status(404).json({ error: 'No picture for that season.' });
      res.type(String(image.contentType || 'image/jpeg').split(';')[0] || 'image/jpeg');
      // The url carries the picture's version, so a new picture is a new url.
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(bytes);
    } catch (error) {
      return res.status(500).json({ error: 'Could not load the picture.' });
    }
  });
}

module.exports = { registerCclRoutes, buildBoard };
