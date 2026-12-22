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
const { CCL_DIVISION_REFERENCE, DIVISION_ESTIMATE_NOTE, estimateDivision } = require('../cclDivisions');

const seasonRules = () => ({
  season: CCL_SEASON,
  deadline: CCL_DEADLINE,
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

const buildBoard = async (User) => {
  const requests = await CclRequest.find({ season: CCL_SEASON }).sort({ submittedAt: 1 }).lean();
  const memberById = new Map();
  if (User && requests.length) {
    const members = await User.find({ _id: { $in: requests.map((request) => request.userId).filter(Boolean) } })
      .select('name profileImage photoUpdatedAt chessComAvatarFetchedAt')
      .lean();
    members.forEach((member) => memberById.set(String(member._id), member));
  }
  const withMember = (request) => publicMember(request, memberById.get(String(request.userId)) || null);
  const locks = await CclTeam.find({ season: CCL_SEASON }).lean();
  const lockByLabel = new Map(locks.map((lock) => [lock.label, lock]));

  const approvedAll = requests.filter((request) => request.status === 'Approved').map(withMember);
  // An ineligible player is never placed on a team: they sit in their own list with the reason,
  // so the split and the averages only ever see players who can actually play.
  const approved = rankMembers(approvedAll.filter(isEligible));
  const ineligible = rankMembers(approvedAll.filter((member) => !isEligible(member)));
  const teams = CCL_TEAM_LABELS.map((label) => {
    const members = rankMembers(approved.filter((member) => member.team === label));
    const lock = lockByLabel.get(label);
    return {
      label,
      members,
      topFour: topFourOf(members).map((member) => ({ name: member.name, value: member.blitz.value })),
      average: teamAverage(members),
      // An estimate only: where this average would have sat in the last season's ordered list.
      estimatedDivision: estimateDivision(teamAverage(members)),
      locked: Boolean(lock?.locked),
      lockedAt: lock?.lockedAt || null,
      lockedAverage: lock?.locked ? (lock.average ?? null) : null,
      lockedTopFour: lock?.locked ? (lock.topFour || []).map((member) => ({ name: member.name, value: member.value })) : []
    };
  });

  const warnings = buildTeamWarnings(teams);
  const setting = await CclSetting.findOne({ season: CCL_SEASON }).lean();
  return {
    ...seasonRules(),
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
      return res.json(await buildBoard(User));
    } catch (error) {
      return res.status(500).json({ error: 'Could not load the CCL teams.' });
    }
  });

  // My own request, so the player can see where it stands without seeing anyone else's.
  app.get('/api/ccl/me', async (req, res) => {
    try {
      const requestUser = await loadMember(req);
      if (!requestUser) return res.status(401).json({ error: 'Sign in to see your CCL request.' });
      const mine = await CclRequest.findOne({ season: CCL_SEASON, userId: requestUser._id }).lean();
      return res.json({
        request: mine ? publicMember(mine, requestUser) : null,
        // The request is made against the account on the member's profile, so the page has to
        // know whether there is one before it offers the button.
        chessComLinked: isChessComLinked(requestUser),
        chessComUsername: isChessComLinked(requestUser) ? String(requestUser.chessComUsername || '').trim() : '',
        ...seasonRules()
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

      const existing = await CclRequest.findOne({ season: CCL_SEASON, userId: requestUser._id });
      if (existing && existing.status === 'Approved') {
        return res.status(409).json({ error: 'Your request is already approved. Ask the admin to change your team.' });
      }

      const snapshot = await captureBlitzSnapshot(username);

      const clash = await CclRequest.findOne({
        season: CCL_SEASON,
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
        return res.json({ request: publicMember(adopted, requestUser), ...seasonRules() });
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
        : await CclRequest.create({ season: CCL_SEASON, userId: requestUser._id, ...payload });

      return res.json({ request: publicMember(saved), ...seasonRules() });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'That Chess.com account is already on a request.' });
      }
      return res.status(error.statusCode || 500).json({ error: error.message || 'Could not save your request.' });
    }
  });

  // The admin's queue: every request with the number it was measured at.
  app.get('/api/ccl/requests', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const requests = await CclRequest.find({ season: CCL_SEASON }).sort({ submittedAt: 1 }).lean();
      const members = requests.length
        ? await User.find({ _id: { $in: requests.map((row) => row.userId).filter(Boolean) } })
          .select('name profileImage photoUpdatedAt chessComAvatarFetchedAt').lean()
        : [];
      const memberById = new Map(members.map((member) => [String(member._id), member]));
      return res.json({
        ...seasonRules(),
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

      const request = await CclRequest.findOne({ _id: req.params.id, season: CCL_SEASON });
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

      return res.json({ request: publicMember(request.toObject ? request.toObject() : request), board: await buildBoard(User) });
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

      const request = await CclRequest.findOne({ _id: req.params.id, season: CCL_SEASON });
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
        const seasonRequests = await CclRequest.find({ season: CCL_SEASON }).lean();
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

      return res.json({ request: publicMember(request.toObject ? request.toObject() : request), board: await buildBoard(User) });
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

      const approvedAll = await CclRequest.find({ season: CCL_SEASON, status: 'Approved' }).lean();
      const eligible = approvedAll.map((request) => publicMember(request)).filter(isEligible);
      if (!eligible.length) {
        return res.status(409).json({ error: 'No approved player is eligible yet, so there is nobody to place.' });
      }

      await CclSetting.findOneAndUpdate(
        { season: CCL_SEASON },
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
          { _id: member.requestId, season: CCL_SEASON },
          { $set: { team: assignment.get(member.requestId) || '' } }
        )),
        ...ineligible.map((member) => CclRequest.updateOne(
          { _id: member.requestId, season: CCL_SEASON },
          { $set: { team: '' } }
        ))
      ]);

      return res.json({ rosterSize, assigned: ranked.length, ineligible: ineligible.length, board: await buildBoard(User) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not distribute the players.' });
    }
  });

  // Remove a player from the season: the request goes, so they are back to having none and can
  // send a fresh one. Taking someone off a team is the team endpoint with an empty label.
  app.delete('/api/ccl/requests/:id', requireCapability('ccl.manage'), async (req, res) => {
    try {
      const deleted = await CclRequest.findOneAndDelete({ _id: req.params.id, season: CCL_SEASON });
      if (!deleted) return res.status(404).json({ error: 'Request not found.' });
      return res.json({ removed: publicMember(deleted.toObject ? deleted.toObject() : deleted), board: await buildBoard(User) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not remove the player.' });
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

      const members = await CclRequest.find({ season: CCL_SEASON, status: 'Approved', team: label }).lean();
      if (members.length < MIN_ROSTER) {
        return res.status(409).json({ error: `Team ${label} needs at least ${MIN_ROSTER} approved players before it can be locked.` });
      }

      const board = await buildBoard(User);
      const teamWarnings = board.teams.find((team) => team.label === label)?.warnings || [];

      const top = topFourOf(members.map((member) => publicMember(member)));
      const average = teamAverage(members.map((member) => publicMember(member)));

      const locked = await CclTeam.findOneAndUpdate(
        { season: CCL_SEASON, label },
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

      return res.json({ team: locked, warnings: teamWarnings, board: await buildBoard(User) });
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
        { season: CCL_SEASON, label },
        { $set: { locked: false, lockedAt: null, lockedBy: '', topFour: [], average: null } },
        { upsert: true }
      );
      return res.json({ board: await buildBoard(User) });
    } catch (error) {
      return res.status(500).json({ error: 'Could not unlock the team.' });
    }
  });
}

module.exports = { registerCclRoutes, buildBoard };
