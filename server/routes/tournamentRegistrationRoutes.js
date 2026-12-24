// Tournament registration: a member joining or leaving an open tournament.
//
// Moved out of server.js unchanged: same paths, same validation, same notification, same
// response shape. The models and the server-local helpers are injected.

const { validateEmailAddress, stripStudentIdFromName } = require('../emailDelivery');
const { namesMatch } = require('../playerNameMatch');
const { sanitizeTournamentNames } = require('../tournamentResponse');
const { ratingBandDecision } = require('../ratingBand');
const { isOnlineKnockout, entrantFromUser } = require('../onlineKnockout');

function registerTournamentRegistrationRoutes(app, deps) {
  const { Tournament, User, createNotification, getLinkedChessComRating, getLinkedLichessRating } = deps;
  app.post('/api/tournaments/:id/register', async (req, res) => {
    try {
      const { email } = req.body;
      const name = stripStudentIdFromName(req.body.name);
      if (!email || !name) return res.status(400).json({ error: 'Email and name required' });
      const emailCheck = validateEmailAddress(email);
      if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });

      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      if (tournament.status !== 'Upcoming') {
        return res.status(400).json({ error: 'Registration is closed for this tournament.' });
      }

      const normalizedEmail = emailCheck.email;
      // Re-registering is a deliberate action: lift any removal marker so the person can join
      // again and is not silently filtered out of the roster.
      if ((tournament.removedPlayers || []).length) {
        tournament.removedPlayers = tournament.removedPlayers.filter((entry) => !namesMatch(entry, name));
      }
      const existingRegistration = (tournament.registrations || []).find(
        reg => reg.email?.trim().toLowerCase() === normalizedEmail
      );

      const emailRegex = new RegExp(`^${email.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i');
      const joiningUser = await User.findOne({ email: emailRegex });
      const isKnockout = tournament.type && (
        tournament.type.toLowerCase().includes('knockout') ||
        tournament.type.toLowerCase().includes('elimination')
      );

      // Repair older records where registration succeeded but the player row
      // was not persisted, so standings and participant tables stay in sync.
      if (existingRegistration) {
        const registeredName = existingRegistration.name || name.trim();
        const hasPlayerRow = (tournament.playersList || []).some(
          player => player.name?.trim().toLowerCase() === registeredName.trim().toLowerCase()
        );

        if (!hasPlayerRow) {
          const userRating = (getLinkedChessComRating(joiningUser) > 0 && getLinkedChessComRating(joiningUser)) ||
                             (joiningUser?.fideRating > 0 && joiningUser.fideRating) ||
                             (getLinkedLichessRating(joiningUser) > 0 && getLinkedLichessRating(joiningUser)) ||
                             (joiningUser?.rating > 0 && joiningUser.rating) ||
                             0;
          tournament.playersList.push({
            name: registeredName,
            rating: userRating,
            major: joiningUser?.major || 'N/A'
          });
          tournament.players = tournament.playersList.length;
          const repaired = await tournament.save();
          return res.json({ message: 'Tournament registration restored!', data: repaired });
        }

        return res.status(400).json({ error: 'Already registered for this tournament' });
      }

      // An online knockout is joined by the members themselves, so the door closes at a
      // known moment and never after the bracket has been drawn.
      const onlineKnockout = isOnlineKnockout(tournament);
      if (onlineKnockout) {
        const closesAt = tournament.registrationClosesAt ? new Date(tournament.registrationClosesAt) : null;
        if (Array.isArray(tournament.matches) && tournament.matches.length) {
          return res.status(400).json({ error: 'The bracket has already been drawn for this knockout.' });
        }
        if (closesAt && Number.isFinite(closesAt.getTime()) && new Date() > closesAt) {
          return res.status(400).json({ error: 'Registration has closed for this knockout.' });
        }
        if (!joiningUser || !joiningUser.chessComProfileLinked || !String(joiningUser.chessComUsername || '').trim()) {
          return res.status(400).json({
            error: 'Connect your Chess.com account to join: the games are played there and the results are read from it.',
            requiresChessIdentity: true
          });
        }
      }

      // Require profile availability for campus Knockout tournaments. An online knockout
      // is played from wherever the players are, so free hours on campus are not needed.
      if (isKnockout && !onlineKnockout) {
        if (!joiningUser || !Array.isArray(joiningUser.availability) || joiningUser.availability.length === 0) {
          return res.status(400).json({
            error: "Campus Free Time & Match Schedule Required: Knockout tournaments require players to register their weekly free hours (Sunday–Thursday) in their Profile before joining.",
            requiresAvailability: true
          });
        }
        const hasChessIdentity = (joiningUser.chessComProfileLinked && String(joiningUser.chessComUsername || '').trim())
          || (joiningUser.lichessUserId && String(joiningUser.lichessUsername || '').trim());
        if (!hasChessIdentity) {
          return res.status(400).json({
            error: 'Connect a Chess.com or Lichess account before joining this Knockout tournament.',
            requiresChessIdentity: true
          });
        }
      }

      // An optional rating band is the condition for joining. With no band set this is a
      // no-op, so every tournament that has none behaves exactly as before.
      const bandDecision = ratingBandDecision({ tournament, user: joiningUser });
      if (bandDecision.band && !bandDecision.allowed) {
        return res.status(400).json({
          error: bandDecision.reason,
          ratingBand: bandDecision.bandLabel,
          memberRating: bandDecision.rating || null,
          memberRatingLabel: bandDecision.ratingLabel || ''
        });
      }

      // Auto-approve and add to players list immediately
      tournament.registrations.push({ email, name, status: 'Approved' });
      // An online knockout keeps its own entrant row, with the rating the band was judged
      // on recorded at the moment they joined.
      if (onlineKnockout && joiningUser) {
        const entry = entrantFromUser(joiningUser, tournament);
        const existingEntrant = (tournament.entrants || []).some(
          (item) => String(item.memberId || '') === entry.memberId || String(item.email || '').toLowerCase() === entry.email
        );
        if (!existingEntrant) tournament.entrants.push(entry);
      }
    
      // Check if user is already in playersList (just in case)
      if (!tournament.playersList.some(p => stripStudentIdFromName(p.name).trim().toLowerCase() === name.toLowerCase())) {
        const userRating = isKnockout
          ? (getLinkedChessComRating(joiningUser) > 0 && getLinkedChessComRating(joiningUser)) ||
            (getLinkedLichessRating(joiningUser) > 0 && getLinkedLichessRating(joiningUser)) ||
            (joiningUser?.fideRating > 0 && joiningUser.fideRating) ||
            (joiningUser?.rating > 0 && joiningUser.rating) ||
            0
          : (getLinkedChessComRating(joiningUser) > 0 && getLinkedChessComRating(joiningUser)) ||
            (joiningUser?.fideRating > 0 && joiningUser.fideRating) ||
            (getLinkedLichessRating(joiningUser) > 0 && getLinkedLichessRating(joiningUser)) ||
            (joiningUser?.rating > 0 && joiningUser.rating) ||
            0;
        tournament.playersList.push({ 
          name, 
          rating: userRating, 
          major: joiningUser?.major || 'N/A' 
        });
        tournament.players = tournament.playersList.length;
      }

      const saved = await tournament.save();

      // 🔔 Notify all followers of the person who just joined
      if (joiningUser) {
        const followerEmails = (joiningUser.followers || []).map(e => e.toLowerCase());
        if (followerEmails.length > 0) {
          const notifPromises = followerEmails.map(followerEmail =>
            createNotification({
              recipientEmail: followerEmail,
              type: 'tournament_join',
              actorName: joiningUser.name || name,
              actorEmail: email.toLowerCase(),
              actorAvatar: joiningUser.profileImage || '',
              message: `${joiningUser.name || name} joined ${tournament.title}`,
              link: `/tournamentdetails?id=${tournament._id}`
            })
          );
          await Promise.all(notifPromises);
        }
      }

      res.json({ message: 'Successfully joined tournament!', data: sanitizeTournamentNames(saved.toObject()) });
    } catch (error) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  // POST: leave a tournament
  app.post('/api/tournaments/:id/leave', async (req, res) => {
    try {
      const { email, name } = req.body;
      if (!email || !name) return res.status(400).json({ error: 'Email and name required' });

      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      if (tournament.status !== 'Upcoming') {
        return res.status(400).json({ error: 'Cannot leave an ongoing or completed tournament.' });
      }

      // Remove from registrations
      const normalizedEmail = email.trim().toLowerCase();
      const normalizedName = name.trim().toLowerCase();
      tournament.registrations = tournament.registrations.filter(
        reg => reg.email?.trim().toLowerCase() !== normalizedEmail
      );
    
      // Remove from players list
      tournament.playersList = tournament.playersList.filter(
        p => p.name?.trim().toLowerCase() !== normalizedName
      );
      tournament.players = tournament.playersList.length;

      const saved = await tournament.save();
      res.json({ message: 'Successfully left tournament!', data: sanitizeTournamentNames(saved.toObject()) });
    } catch (error) {
      res.status(500).json({ error: 'Server error' });
    }
  });
}

module.exports = { registerTournamentRegistrationRoutes };
