const mongoose = require('mongoose');
const { sanitizeTournamentNames, applyTournamentImageUrl, decodeInlineImage } = require('../tournamentResponse');
const { resolveMissingAvailability } = require('../availabilityJoin');
const { buildPlayerAvatarMap } = require('../tournamentPlayerPhotos');
const { ratingBandDecision } = require('../ratingBand');
const { isOnlineKnockout, describeMatch, playLink } = require('../onlineKnockout');
const { standingsFor } = require('../tournamentStandings');

// A tournament page must load even when its standings cannot be worked out. The table is
// an addition to the page, so a document the engine cannot handle loses the table and keeps
// everything else, rather than turning the whole page into a 500. The page falls back to
// its own local standings when this returns nothing.
function safeStandings(doc, label, options) {
  try {
    return standingsFor(doc, options);
  } catch (error) {
    console.error(`[standings] ${label} could not be computed:`, error.message);
    return null;
  }
}

function registerTournamentDetailReads(app, { Tournament, User, isMockId, getMockTournament, getLinkedChessComRating, getLinkedLichessRating, memberPhotoUrl, namesMatch, getVerifiedRequestUser }) {
  app.get('/api/tournaments/:id', async (req, res) => {
    try {
      let tournament;
      if (isMockId(req.params.id)) {
        tournament = getMockTournament(req.params.id);
      } else if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(404).json({ error: "Tournament not found" });
      } else {
        tournament = await Tournament.findById(req.params.id);
      }
      if (!tournament) {
        return res.status(404).json({ error: "Tournament not found" });
      }
      const obj = typeof tournament.toObject === 'function' ? tournament.toObject() : { ...tournament };
      obj.players = obj.playersList ? obj.playersList.length : 0;

      // Keep the participant list in sync with registrations for older records
      // that contain a registration but missed the corresponding player row.
      if (Array.isArray(obj.registrations) && Array.isArray(obj.playersList)) {
        const registeredNames = new Set(
          obj.playersList.map(player => player.name?.trim().toLowerCase()).filter(Boolean)
        );
        // Never rebuild a row for someone staff removed: deleting the player and their
        // registration used to leave them visible again after the next reload.
        const removed = obj.removedPlayers || [];
        const isTombstoned = (name) => removed.some(entry => namesMatch(entry, name));
        obj.registrations.forEach(registration => {
          const name = registration.name?.trim();
          if (name && !registeredNames.has(name.toLowerCase()) && !isTombstoned(name)) {
            obj.playersList.push({
              name,
              rating: 0,
              major: 'N/A'
            });
            registeredNames.add(name.toLowerCase());
          }
        });
        obj.players = obj.playersList.length;
      }

      // Collect all player names in this tournament
      const playerNames = new Set();
      if (obj.playersList) {
        obj.playersList.forEach(p => { if (p.name) playerNames.add(p.name.trim()); });
      }
      if (obj.matches) {
        obj.matches.forEach(m => {
          if (m.white && m.white !== 'TBD' && m.white !== 'BYE') playerNames.add(m.white.trim());
          if (m.black && m.black !== 'TBD' && m.black !== 'BYE') playerNames.add(m.black.trim());
        });
      }

      const nameArray = Array.from(playerNames);
      const registrationEmails = new Set();
      const registrationNamesByEmail = new Map();
      (obj.registrations || []).forEach(registration => {
        const email = registration.email?.trim().toLowerCase();
        const name = registration.name?.trim();
        if (!email) return;
        registrationEmails.add(email);
        if (name) {
          const names = registrationNamesByEmail.get(email) || [];
          names.push(name);
          registrationNamesByEmail.set(email, names);
        }
      });
      (obj.playersList || []).forEach(player => {
        const email = player.email?.trim().toLowerCase();
        if (email) registrationEmails.add(email);
      });
      const users = await User.find({
        $or: [
          { name: { $in: nameArray } },
          { email: { $in: nameArray } },
          { email: { $in: Array.from(registrationEmails) } }
        ]
      }).select('name email profileImage photoUpdatedAt major batch fideRating fideId chessComRating chessComProfileLinked chessComUsername chessComAvatarUrl lichessRating lichessUserId rating chessTitle favOpening bio cheers availability').lean().catch(() => []);

      const playerAvatars = {};
      const playerProfiles = {};
      const playersAvailability = {};
      // Names are stored with the student ID stripped (see POST /register), so two members
      // can share one display name. Process the users who actually registered for THIS
      // tournament last, so they own the name-keyed profile/avatar/availability entries
      // instead of whichever document MongoDB happened to return last.
      const isRegisteredEmail = (value) => Boolean(value) && registrationEmails.has(value);
      users.sort((a, b) => {
        const aRegistered = isRegisteredEmail(a.email?.trim().toLowerCase()) ? 1 : 0;
        const bRegistered = isRegisteredEmail(b.email?.trim().toLowerCase()) ? 1 : 0;
        return aRegistered - bRegistered;
      });
      // One shared resolution for every face in the tournament, so the page, the results table
      // and the bracket picture cannot disagree about who has a photo.
      Object.assign(playerAvatars, buildPlayerAvatarMap({
        users,
        nameArray,
        registrationEmails,
        registrationNamesByEmail,
        memberPhotoUrl
      }).avatars);

      users.forEach(u => {
        const email = u.email?.trim().toLowerCase();
        const registrationAliases = email ? (registrationNamesByEmail.get(email) || []) : [];
        const effectiveRating = (getLinkedChessComRating(u) > 0 && getLinkedChessComRating(u)) ||
                                (u.fideRating > 0 && u.fideRating) ||
                                (getLinkedLichessRating(u) > 0 && getLinkedLichessRating(u)) ||
                                (u.rating > 0 && u.rating) ||
                                0;
        const profileData = {
          id: String(u._id),
          name: u.name,
          email: u.email,
          profileImage: u.profileImage || "",
          major: u.major || "",
          batch: u.batch || "",
          fideRating: u.fideRating || 0,
          chessComRating: getLinkedChessComRating(u),
          chessComRapidRating: u.chessComRapidRating || 0,
          chessComBlitzRating: u.chessComBlitzRating || 0,
          chessComBulletRating: u.chessComBulletRating || 0,
          lichessRating: getLinkedLichessRating(u),
          rating: u.rating || 0,
          effectiveRating: effectiveRating,
          fideId: u.fideId || "",
          chessTitle: u.chessTitle || "",
          favOpening: u.favOpening || "",
          bio: u.bio || "",
          cheers: u.cheers || 0
        };
        if (u.name) {
          playerProfiles[u.name.trim()] = profileData;
          playersAvailability[u.name.trim()] = u.availability || [];
          playersAvailability[u.name.trim().toLowerCase()] = u.availability || [];
        }
        registrationAliases.forEach(name => {
          playerProfiles[name] = profileData;
          playersAvailability[name] = u.availability || [];
          playersAvailability[name.toLowerCase()] = u.availability || [];
        });
        if (u.email) {
          playerProfiles[u.email.trim().toLowerCase()] = profileData;
          playersAvailability[u.email.trim().toLowerCase()] = u.availability || [];
        }
      });

      // Roster names are typed by humans and often differ slightly from the member's stored
      // name, which silently removes that player from mutual free-hours. For any name the
      // exact join missed, fall back to the unambiguous tolerant match.
      const missingNames = nameArray.filter((name) =>
        name && playersAvailability[name] === undefined && playersAvailability[name.toLowerCase()] === undefined);
      const coveredNames = nameArray.filter((name) => name && playersAvailability[name] !== undefined);
      for (const [name, avail] of Object.entries(resolveMissingAvailability(users, missingNames, coveredNames))) {
        playersAvailability[name] = avail;
        playersAvailability[name.toLowerCase()] = avail;
      }

      // Who to go to for help: the OC members on this tournament, resolved to a name, a face
      // and the role they hold here. Stored as emails so the member record stays the source.
      // Organisers are stored as a member reference plus the role held for this event. The
      // reference is the member id, with the email kept beside it for older rows and for
      // anything that reads the document directly; either one finds the person.
      const organiserEntries = (Array.isArray(obj.organisers) ? obj.organisers : [])
        .map((row) => ({
          email: String((row && row.email) || '').trim().toLowerCase(),
          memberId: String((row && row.memberId) || '').trim(),
          role: String((row && row.role) || '').trim()
        }))
        .filter((row) => row.email || row.memberId);
      if (organiserEntries.length > 0) {
        const wantedIds = organiserEntries.map((row) => row.memberId).filter((id) => /^[0-9a-fA-F]{24}$/.test(id));
        const wantedEmails = organiserEntries.map((row) => row.email).filter(Boolean);
        const organiserUsers = await User.find({
          $or: [
            ...(wantedIds.length ? [{ _id: { $in: wantedIds } }] : []),
            ...(wantedEmails.length ? [{ email: { $in: wantedEmails } }] : [])
          ]
        })
          .select('name email profileImage photoUpdatedAt')
          .lean()
          .catch(() => []);
        const organiserById = new Map(organiserUsers.map((u) => [String(u._id || ''), u]));
        const organiserByEmail = new Map(organiserUsers.map((u) => [String(u.email || '').trim().toLowerCase(), u]));
        obj.organisers = organiserEntries.map((row) => {
          const member = (row.memberId && organiserById.get(row.memberId)) || organiserByEmail.get(row.email);
          return {
            email: row.email || (member ? String(member.email || '').trim().toLowerCase() : ''),
            role: row.role,
            name: member ? String(member.name || '') : '',
            memberId: member ? String(member._id || '') : '',
            avatarUrl: member ? memberPhotoUrl(member) : ''
          };
        });
      } else {
        obj.organisers = [];
      }

      obj.playerAvatars = playerAvatars;
      obj.playerProfiles = playerProfiles;
      obj.playersAvailability = playersAvailability;

      // The standings are computed once, here, from the same tie-break engine the tests
      // check against the FIDE regulations. The page draws them; it does not recalculate
      // them, so the table, the CSV export and the poster cannot disagree.
      const sanitized = sanitizeTournamentNames(obj);
      const standings = safeStandings(obj, `tournament ${req.params.id}`, { profiles: obj.playerProfiles });
      if (standings) sanitized.standings = standings;
      res.json(applyTournamentImageUrl(sanitized));
    } catch (error) {
      console.error('[GET /api/tournaments/:id] Error:', error.message);
      res.status(500).json({ error: 'Failed to fetch tournament details' });
    }
  });

  // The image, once, with a year of cache. A record that still holds the base64 inline is
  // decoded here, so moving to a URL needed no data migration and nothing renders blank.
  // The one place a Join button's state comes from: whether this member is inside the
  // tournament's rating band, and the single line that says why not. With no band set
  // the answer is always allowed, so the button is untouched for every existing event.
  app.get('/api/tournaments/:id/join-gate', async (req, res) => {
    try {
      if (isMockId(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.json({ band: null, allowed: true, reason: '' });
      }
      const tournament = await Tournament.findById(req.params.id).select('ratingBand time type title');
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const requestUser = getVerifiedRequestUser ? await getVerifiedRequestUser(req) : null;
      const decision = ratingBandDecision({ tournament, user: requestUser });
      res.set('Cache-Control', 'no-store');
      return res.json({
        band: decision.band,
        bandLabel: decision.bandLabel,
        allowed: decision.allowed,
        reason: decision.reason,
        rating: decision.rating || null,
        ratingLabel: decision.ratingLabel || '',
        linked: Boolean(requestUser && requestUser.chessComProfileLinked)
      });
    } catch (error) {
      console.error('Tournament join gate error:', error.message);
      return res.status(500).json({ error: 'Could not check the rating band.' });
    }
  });

  // The online knockout bracket as the page needs it: every pairing with both people,
  // both Chess.com play links, the tournament's end date, and whether each pairing is
  // still open, decided, or left without a game past the end and so waiting on the
  // organizer. Public and read-only.
  app.get('/api/tournaments/:id/online', async (req, res) => {
    try {
      if (isMockId(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(404).json({ error: 'Tournament not found' });
      }
      const tournament = await Tournament.findById(req.params.id)
        .select('title type status startDate endDate time location rounds entrants matches ratingBand registrationClosesAt bracketBuiltAt');
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      if (!isOnlineKnockout(tournament)) {
        return res.status(400).json({ error: 'This tournament is not an online knockout.' });
      }

      const entrants = (tournament.entrants || []).map((entry) => ({
        name: entry.name,
        memberId: String(entry.memberId || ''),
        username: entry.chessComUsername,
        playLink: playLink(entry.chessComUsername),
        ratingAtEntry: Number(entry.ratingAtEntry) || 0
      }));
      const entrantsById = new Map((tournament.entrants || []).map((entry) => [String(entry.memberId || ''), entry]));
      const entrantsByEmail = new Map((tournament.entrants || []).map((entry) => [String(entry.name || '').trim().toLowerCase(), entry]));

      const matches = (tournament.matches || []).map((match) => describeMatch({
        match, tournament, entrantsById, entrantsByEmail
      }));

      res.set('Cache-Control', 'no-store');
      return res.json({
        id: String(tournament._id),
        title: tournament.title,
        type: tournament.type,
        status: tournament.status,
        startDate: tournament.startDate,
        // Rounds advance by themselves; this is the date that hands undecided pairings
        // to the organizer.
        endDate: tournament.endDate || '',
        time: tournament.time,
        location: tournament.location,
        rounds: Number(tournament.rounds) || 0,
        entrants,
        matches,
        ratingBand: tournament.ratingBand || null,
        registrationClosesAt: tournament.registrationClosesAt ? new Date(tournament.registrationClosesAt).toISOString() : null,
        bracketBuiltAt: tournament.bracketBuiltAt ? new Date(tournament.bracketBuiltAt).toISOString() : null,
        // The page decides what to show from these two: registration open, ready to draw,
        // or drawn. Nothing here writes.
        phase: (Array.isArray(tournament.matches) && tournament.matches.length)
          ? 'running'
          : (tournament.registrationClosesAt && new Date() > new Date(tournament.registrationClosesAt) ? 'closed' : 'registering')
      });
    } catch (error) {
      console.error('Online knockout read error:', error.message);
      return res.status(500).json({ error: 'Could not load the online knockout.' });
    }
  });

  app.get('/api/tournaments/:id/image', async (req, res) => {
    try {
      let tournament = null;
      if (isMockId(req.params.id)) {
        tournament = getMockTournament(req.params.id);
      } else if (mongoose.Types.ObjectId.isValid(req.params.id)) {
        tournament = await Tournament.findById(req.params.id).select('image').lean();
      }
      const image = tournament && typeof tournament.image === 'string' ? tournament.image : '';
      if (!image) return res.status(404).json({ error: 'No image for this tournament' });
      const decoded = decodeInlineImage(image);
      if (!decoded) return res.redirect(302, image);
      res.set('Content-Type', decoded.mime);
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(decoded.buffer);
    } catch (error) {
      console.error('[GET /api/tournaments/:id/image] Error:', error.message);
      return res.status(500).json({ error: 'Failed to load tournament image' });
    }
  });

  // The post-save refresh. An organizer scoring a board needs the pairings, the standings and
  // the round list to move, not the player profile map and the availability join, which are
  // most of the document and never change when a result does. The client merges this into the
  // page it already has, so every field not sent here keeps its loaded value.
  app.get('/api/tournaments/:id/board', async (req, res) => {
    try {
      let tournament;
      if (isMockId(req.params.id)) {
        tournament = getMockTournament(req.params.id);
      } else if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(404).json({ error: 'Tournament not found' });
      } else {
        tournament = await Tournament.findById(req.params.id);
      }
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      const full = typeof tournament.toObject === 'function' ? tournament.toObject() : { ...tournament };
      const board = {};
      const keys = ['_id', 'title', 'type', 'status', 'rounds', 'matches', 'playersList', 'registrations',
        'winner', 'podium', 'tieBreakOrder', 'removedPlayers', 'predictionsEnabled', 'updatedAt'];
      for (const key of keys) {
        if (full[key] !== undefined) board[key] = full[key];
      }
      board.players = Array.isArray(full.playersList) ? full.playersList.length : (full.players || 0);
      const sanitizedBoard = sanitizeTournamentNames(board);
      // The rating tie-breaks read the same source as the full read, so the refresh needs
      // The rating tie-breaks read the same source as the full read, so the refresh needs
      // the same numbers. It fetches only the rating fields for the players in this
      // tournament, which is one small query, not the whole profile join.
      let boardProfiles = null;
      if (Array.isArray(full.playersList) && full.playersList.length) {
        const names = full.playersList.map((player) => String(player && player.name || '').trim()).filter(Boolean);
        if (names.length) {
          const ratingUsers = await User.find({ name: { $in: names } })
            .select('name fideRating chessComRapidRating chessComBlitzRating chessComBulletRating rating')
            .lean()
            .catch(() => []);
          boardProfiles = {};
          ratingUsers.forEach((user) => {
            if (!user || !user.name) return;
            boardProfiles[user.name] = {
              fideRating: user.fideRating || 0,
              chessComRapidRating: user.chessComRapidRating || 0,
              chessComBlitzRating: user.chessComBlitzRating || 0,
              chessComBulletRating: user.chessComBulletRating || 0,
              rating: user.rating || 0
            };
          });
        }
      }
      const boardStandings = safeStandings(full, `board ${req.params.id}`, { profiles: boardProfiles });
      if (boardStandings) sanitizedBoard.standings = boardStandings;
      return res.json(sanitizedBoard);
    } catch (error) {
      console.error('[GET /api/tournaments/:id/board] Error:', error.message);
      return res.status(500).json({ error: 'Failed to fetch the tournament board' });
    }
  });
}

module.exports = { registerTournamentDetailReads };
