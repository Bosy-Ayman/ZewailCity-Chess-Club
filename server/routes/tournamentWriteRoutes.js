// Tournament writes: the round generation, the match reminders, and removing a round or a
// player, plus the result and schedule writes on a single match. Moved out of server.js
// unchanged: same paths, same capability gates, same response shapes, same notices. Models and
// server-local helpers are injected; the pairing and notice helpers come from their modules.

const mongoose = require('mongoose');
const { getPairingIdentity } = require('../tournamentPairings');
// The bracket maths lives in one module so the online knockout's automatic result
// advances a bracket exactly the way this route does.
const { getMatchWinner, getMatchLoser, advanceWinnerToNextRound } = require('../knockoutAdvance');
const {
  crownKnockoutChampion, championAnnouncement, championHistoryRecords
} = require('../knockoutChampion');
const { knockoutPodium, podiumCards } = require('../knockoutPodium');
const { planFixtureNotice } = require('../matchNotices');
const { tournamentCategory } = require('../hallOfFame');
const { normalizeBand, ratingBandDecision } = require('../ratingBand');
const {
  ONLINE_TYPE, buildBracket, entrantFromUser, isOnlineKnockout, describeMatch, resultForGame, playLink,
  resultNotificationText, organizerNotificationText, createSingleFlight
} = require('../onlineKnockout');
const { createGameLookup } = require('../clubGameLookup');
const { capabilitiesForUser, hasCapability } = require('../capabilities');
// Team Swiss: the pairing, the bye and the team standings rules live in their own module so
// the rules can be tested without a database. Individual Swiss is untouched.
const { isTeamSwiss, TEAM_TYPE, roundsForTeams, lockBoards, boardsFilled, groupTeamMatches, teamStandings, generateTeamRound } = require('../teamSwiss');

// Crowning a knockout, in one place for both paths that can finish one: the organizer typing
// the last result and a Chess.com game arriving on its own. The alert and the Hall of Fame cards
// are the ones the organizer's own completion has always sent, so a bracket that finishes itself
// looks finished to everyone. It sits at module scope because the two paths are registered by two
// different functions, and a helper inside one of them is invisible to the other.
const announceKnockoutChampion = async ({ tournament, crowning, broadcast, record }) => {
  if (!crowning || !crowning.crowned) return;
  if (crowning.announce && typeof broadcast === 'function') {
    broadcast(championAnnouncement(tournament, crowning))
      .catch((error) => console.warn('Knockout winner broadcast error:', error.message));
  }
  if (typeof record !== 'function') return;
  for (const card of championHistoryRecords(tournament, crowning)) {
    try {
      await record(card);
    } catch (error) {
      console.warn('Knockout champion history error:', error.message);
    }
  }
};

// One online-knockout check per tournament at a time, for every request this instance
// serves. Without it two people opening the bracket together can both read Chess.com and
// both notify the same players.
const runOnlineCheck = createSingleFlight();

function registerTournamentAdminRoutes(app, deps) {
  // Where a tournament's ratings come from, as published before the start. Anything the
  // form did not send keeps the stored value; anything unusable falls back to the default.
  const RATING_SOURCE_VALUES = ['fide', 'chesscom', 'club', 'fixed'];
  const TIME_CONTROL_VALUES = ['rapid', 'blitz', 'bullet'];
  const normalizeRatingSource = (value, previous) => {
    if (value === undefined) return undefined;
    const source = String(value && value.source || '').trim().toLowerCase();
    const timeControl = String(value && value.timeControl || '').trim().toLowerCase();
    const fallbackNumber = Number(value && value.fallback);
    return {
      source: RATING_SOURCE_VALUES.includes(source) ? source : (previous?.source || 'chesscom'),
      timeControl: TIME_CONTROL_VALUES.includes(timeControl) ? timeControl : (previous?.timeControl || 'blitz'),
      fallback: Number.isFinite(fallbackNumber) && fallbackNumber > 0
        ? Math.round(fallbackNumber)
        : (previous?.fallback != null ? previous.fallback : 1400)
    };
  };

  const {
  Tournament, User, ClubGame, getVerifiedRequestUser, requireCapability, clearCache, isMockId, getMockTournament,
  MockTournamentDoc, mockTournaments,
  isRealMatchPlayerName, broadcastWinnerNotification, syncChampionClubHistoryRecord, stripStudentIdFromName,
  // The online knockout's automatic result writes the pairing, clears its predictions and tells
  // both players and the organizer, so these three belong here as much as in the other handlers.
  TournamentPrediction, createNotification
  } = deps;
  // POST: create a new tournament
  app.post('/api/tournaments', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { title, type, status, startDate, endDate, time, location, description, image, players, detailsUrl, rounds, tieBreakOrder, ratingSource, isMock, _id, ratingBand, teamSettings, organisers, finalBestOf } = req.body;
      // A team event is a Swiss event whose entrants are teams. Everything else about the
      // document is the same, so the only extra is the flag and the board count.
      const teamsMode = String(type || '').trim().toLowerCase() === TEAM_TYPE.toLowerCase();
      const teamSettingsFor = () => ({
        boardsPerTeam: Math.max(1, Number(teamSettings?.boardsPerTeam) || 3),
        substitutesAllowed: Boolean(teamSettings?.substitutesAllowed),
        maxSubstitutes: Math.max(0, Number(teamSettings?.maxSubstitutes) || 0),
        // FIDE: the initial colour is drawn by lot before round 1, and the pairing-allocated
        // bye scores as a draw unless the competition states otherwise.
        initialColour: String(teamSettings?.initialColour || '').toLowerCase() === 'black' ? 'black' : 'white',
        byeScoresWin: Boolean(teamSettings?.byeScoresWin)
      });
    
      if (isMock || isMockId(_id)) {
        const mockDoc = new MockTournamentDoc({
          _id: _id || `mock-${Date.now()}`,
          title: title || 'Mock Test Tournament',
          type: type || 'Swiss',
          status: status || 'Upcoming',
          startDate: startDate || new Date().toISOString().split('T')[0],
          endDate: endDate || 'Unknown',
          time: time || 'TBD',
          location: location || 'Local Sandbox (Memory Only)',
          description: description || '',
          image: image || '',
          players: players || 0,
          detailsUrl: detailsUrl || '',
          rounds: rounds ? Number(rounds) : 0,
          tieBreakOrder,
          organisers: Array.isArray(organisers) ? organisers : [],
          ratingSource: normalizeRatingSource(ratingSource),
          teamsMode,
          teamSettings: teamSettingsFor()
        });
        await mockDoc.save();
        return res.status(201).json({ message: 'In-Memory Mock Tournament created successfully! (Zero MongoDB touch)', data: mockDoc });
      }

      const newTournament = new Tournament({
        title: title || 'Untitled Tournament',
        type: type || 'Swiss',
        status: status || 'Upcoming',
        startDate: startDate || new Date().toISOString().split('T')[0],
        endDate: endDate || 'Unknown',
        time: time || 'TBD',
        location: location || 'Zewail Chess Club',
        description: description || '',
        image: image || '',
        players: players || 0,
        detailsUrl: detailsUrl || '',
        rounds: rounds ? Number(rounds) : 0,
        tieBreakOrder,
        organisers: Array.isArray(organisers) ? organisers : [],
        ratingSource: normalizeRatingSource(ratingSource),
        ratingBand: normalizeBand(ratingBand),
        // How long the final is: two games unless the organiser chose a longer series, which
        // only a knockout has. Clamped here so a stray form value cannot make it nonsense.
        finalBestOf: Number.isFinite(Number(finalBestOf)) && Number(finalBestOf) > 0
          ? Math.max(2, Math.min(9, Math.round(Number(finalBestOf))))
          : 0,
        teamsMode,
        teamSettings: teamSettingsFor()
      });

      const savedTournament = await newTournament.save();
      clearCache('tournaments_all');
      res.status(201).json({ message: 'Tournament created successfully!', data: savedTournament });
    } catch (error) {
      if (error.name === 'ValidationError') {
        return res.status(400).json({ error: 'Validation failed' });
      }
      res.status(500).json({ error: 'Server error' });
    }
  });

  // DELETE: delete a tournament by ID
  app.delete('/api/tournaments/:id', requireCapability('tournament.manage'), async (req, res) => {
    try {
      if (isMockId(req.params.id)) {
        const existed = mockTournaments.delete(String(req.params.id));
        if (!existed) return res.status(404).json({ error: 'Mock Tournament not found' });
        return res.json({ message: 'Mock Tournament removed from memory!', data: { _id: req.params.id } });
      }
      const deletedTournament = await Tournament.findByIdAndDelete(req.params.id);
      if (!deletedTournament) {
        return res.status(404).json({ error: 'Tournament not found' });
      }
      clearCache('tournaments_all');
      res.json({ message: 'Tournament deleted successfully!', data: deletedTournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  // The knockout bracket stores a series score, not a single game: 2-0, 1.5-0.5, 0.5-1.5,
  // 0-2, a longer final (3-1) and the two Armageddon outcomes. The winner is read by the
  // same function the bracket itself uses, so a score means one thing everywhere.
  const getBracketMatchWinner = (match) =>
    getMatchWinner(match?.result, match?.white || '', match?.black || '') || '';

  // The final is the bracket reset when one was played, otherwise the grand final,
  // otherwise the last decided match of the highest round in a single knockout.
  const getKnockoutFinalMatch = (tournament) => {
    const matches = Array.isArray(tournament?.matches) ? tournament.matches : [];
    const bracketReset = matches.find((match) => match.bracket === 'grand_finals_reset');
    if (bracketReset) return bracketReset;
    const grandFinal = matches.find((match) => match.bracket === 'grand_finals');
    if (grandFinal) return grandFinal;
    const decided = matches.filter(getBracketMatchWinner);
    if (decided.length === 0) return null;
    const maxRound = Math.max(...decided.map((match) => Number(match.round) || 1));
    return decided.filter((match) => (Number(match.round) || 1) === maxRound).pop();
  };

  // Completing a knockout used to leave the winner empty, because only 1-0 and 0-1
  // were understood. Settle champion and podium from the bracket, whatever screen
  // the admin completed the tournament from.
  const settleKnockoutChampion = async (tournament) => {
    if (!tournament || String(tournament.status || '') !== 'Completed') return null;
    if (tournament.winner || (Array.isArray(tournament.podium) && tournament.podium[0]?.name)) return null;
    const typeStr = String(tournament.type || '').toLowerCase();
    const isKnockout = typeStr.includes('knockout') || typeStr.includes('elimination') ||
      typeStr.includes('single') || typeStr.includes('double');
    if (!isKnockout) return null;

    const finalMatch = getKnockoutFinalMatch(tournament);
    if (!finalMatch) return null;
    const winner = getBracketMatchWinner(finalMatch);
    if (!isRealMatchPlayerName(winner)) return null;
    const runnerUp = winner === finalMatch.white ? finalMatch.black : finalMatch.white;

    const podium = [{ place: 1, name: winner }];
    if (isRealMatchPlayerName(runnerUp)) podium.push({ place: 2, name: runnerUp });
    tournament.winner = winner;
    tournament.podium = podium;
    await tournament.save();
    return tournament;
  };

  // PUT: update tournament status or details by ID
  // Create an online knockout. It is created empty on purpose: members join themselves
  // through the normal Join button, and the bracket is drawn from whoever joined when
  // registration closes. Nobody is hand-picked.
  app.post('/api/tournaments/online-knockout', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const {
        title, time, location, description, startDate, endDate, registrationClosesAt,
        ratingBand, organisers, finalBestOf
      } = req.body || {};

      const closesAt = registrationClosesAt ? new Date(registrationClosesAt) : null;
      if (!closesAt || !Number.isFinite(closesAt.getTime())) {
        return res.status(400).json({ error: 'Set when registration closes: that is when the bracket is drawn.' });
      }

      // Rounds advance as games finish, so there are no per-round deadlines. The
      // tournament's own end date is what turns a still-undecided pairing into the
      // organizer's to settle, so it is required here.
      const end = String(endDate || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) {
        return res.status(400).json({ error: 'Set the end date: after it, a pairing with no game is yours to settle.' });
      }

      // The organizer is whoever is signed in, not a field the client can set.
      const creator = typeof getVerifiedRequestUser === 'function' ? await getVerifiedRequestUser(req) : null;
      const organizerEmail = String((creator && creator.email) || '').toLowerCase();

      const tournament = new Tournament({
        title: title || 'Online Knockout',
        type: ONLINE_TYPE,
        status: 'Upcoming',
        startDate: startDate || closesAt.toISOString().split('T')[0],
        endDate: end,
        time: time || 'TBD',
        location: location || 'Chess.com',
        description: description || '',
        players: 0,
        rounds: 0,
        ratingBand: normalizeBand(ratingBand),
        finalBestOf: Number.isFinite(Number(finalBestOf)) && Number(finalBestOf) > 0
          ? Math.max(2, Math.min(9, Math.round(Number(finalBestOf))))
          : 0,
        organizerEmail,
        organisers: Array.isArray(organisers) ? organisers : [],
        registrationClosesAt: closesAt,
        entrants: [],
        matches: []
      });

      const saved = await tournament.save();
      clearCache('tournaments_all');
      return res.status(201).json({
        message: 'Online knockout created. Members can join until registration closes.',
        data: saved,
        registrationClosesAt: closesAt.toISOString()
      });
    } catch (error) {
      console.error('Online knockout create error:', error.message);
      if (error.name === 'ValidationError') return res.status(400).json({ error: 'Validation failed' });
      return res.status(500).json({ error: 'Server error' });
    }
  });

  // Draw the bracket from whoever joined. Anyone signed in may trigger it once the close
  // time has passed (that is the page-open trigger), staff may start early.
  app.post('/api/tournaments/:id/online/start', async (req, res) => {
    try {
      if (isMockId(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(404).json({ error: 'Tournament not found' });
      }
      const viewer = typeof getVerifiedRequestUser === 'function' ? await getVerifiedRequestUser(req) : null;
      if (!viewer) return res.status(401).json({ error: 'Sign in to start the bracket.' });

      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      if (!isOnlineKnockout(tournament)) {
        return res.status(400).json({ error: 'This tournament is not an online knockout.' });
      }
      if (Array.isArray(tournament.matches) && tournament.matches.length) {
        return res.json({ started: false, alreadyStarted: true, entrants: (tournament.entrants || []).length });
      }

      const now = new Date();
      const closesAt = tournament.registrationClosesAt ? new Date(tournament.registrationClosesAt) : null;
      const viewerCanManage = hasCapability(capabilitiesForUser(viewer), 'tournament.manage');
      if (!viewerCanManage && (!closesAt || now < closesAt)) {
        return res.status(403).json({
          error: 'Registration is still open. The bracket is drawn when it closes.',
          registrationClosesAt: closesAt ? closesAt.toISOString() : null
        });
      }

      const entrants = (tournament.entrants || []).filter((entry) => entry && String(entry.memberId || ''));
      if (entrants.length < 2) {
        return res.status(400).json({
          error: `Only ${entrants.length} member${entrants.length === 1 ? '' : 's'} joined. A bracket needs at least two.`,
          needsMorePlayers: true,
          joined: entrants.length
        });
      }

      const { matches, rounds } = buildBracket(entrants);
      tournament.matches = matches;
      tournament.rounds = rounds;
      tournament.status = 'Live';
      tournament.bracketBuiltAt = now;
      await tournament.save();
      clearCache('tournaments_all');
      return res.json({
        started: true,
        entrants: entrants.length,
        rounds,
        byes: matches.filter((m) => m.round === 1 && (m.white === 'BYE' || m.black === 'BYE')).length
      });
    } catch (error) {
      console.error('Online knockout start error:', error.message);
      return res.status(500).json({ error: 'Could not start the bracket.' });
    }
  });

  // The page-open check for an online knockout. A participant or the organizer opening
  // the bracket is the trigger: for each pairing still undecided we ask Chess.com whether
  // those two played since the tournament started, and if they did the game decides the
  // pairing, the bracket advances, and both players hear about it.
  //
  // Two people opening the bracket at the same moment must not both read Chess.com and
  // both notify the same players, so one check per tournament runs at a time on this
  // instance and the second caller is told a check is already running.
  async function runOnlineKnockoutCheck(req) {
    if (isMockId(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.id)) {
      return { status: 404, body: { error: 'Tournament not found' } };
    }
    const viewer = typeof getVerifiedRequestUser === 'function' ? await getVerifiedRequestUser(req) : null;
    if (!viewer) return { status: 401, body: { error: 'Sign in to check results.' } };

    const tournament = await Tournament.findById(req.params.id);
    if (!tournament) return { status: 404, body: { error: 'Tournament not found' } };
    if (!isOnlineKnockout(tournament)) {
      return { status: 400, body: { error: 'This tournament is not an online knockout.' } };
    }

    const viewerEmail = String(viewer.email || '').toLowerCase();
    const viewerIsEntrant = (tournament.entrants || []).some((entry) => String(entry.email || '').toLowerCase() === viewerEmail);
    const viewerIsOrganizer = String(tournament.organizerEmail || '').toLowerCase() === viewerEmail;
    // Staff who run tournaments can also open the page; anyone else has no business
    // asking Chess.com about other people's games.
    const viewerCanManage = hasCapability(capabilitiesForUser(viewer), 'tournament.manage');
    if (!viewerIsEntrant && !viewerIsOrganizer && !viewerCanManage) {
      return { status: 403, body: { error: 'Only the players in this knockout can check its results.' } };
    }

    const matches = Array.isArray(tournament.matches) ? tournament.matches : [];
    const entrantsById = new Map((tournament.entrants || []).map((entry) => [String(entry.memberId || ''), entry]));
    const findGameBetween = createGameLookup({ User }).findGameBetween;

    // Rounds advance as games finish, so there is no per-round clock: a game counts if it
    // was played after the tournament began.
    const startedAt = tournament.startDate
      ? new Date(`${tournament.startDate}T00:00:00Z`)
      : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const now = new Date();
    const pendingPairings = matches.filter((match) => {
      const result = String(match.result || 'Pending');
      return (result === 'Pending' || result.toLowerCase() === 'pending')
        && match.whiteMemberId && match.blackMemberId;
    });

    const resolved = [];
    // A pairing this check fills is a new pairing, so any prediction made for the old one no
    // longer applies - the same cleanup the organizer's path does when it advances a winner.
    const filledPairings = [];
    // Bounded on purpose: one page open checks at most this many pairings.
    for (const match of pendingPairings.slice(0, 8)) {
      const found = await findGameBetween(match.whiteMemberId, match.blackMemberId, startedAt);
      if (!found) continue;

      const whiteUsername = String((entrantsById.get(String(match.whiteMemberId)) || {}).chessComUsername || '');
      match.result = resultForGame(found, whiteUsername);
      match.resultSource = 'auto';
      match.resolvedGameUrl = found.url || '';
      match.resolvedAt = now;

      // The same bracket maths the manual route uses, so the two cannot disagree.
      const advancement = advanceWinnerToNextRound({ tournament, match, isBye: false });
      if (advancement.targetMatch && advancement.pairingChanged) filledPairings.push(advancement.targetMatch);

      if (ClubGame && found.uuid) {
        try {
          await ClubGame.updateOne({ uuid: found.uuid }, {
            $setOnInsert: {
              uuid: found.uuid,
              url: found.url,
              playedAt: found.playedAt,
              timeClass: found.timeClass,
              rated: found.rated,
              winner: found.winner,
              white: { ...found.white, memberProfileId: found.whiteMemberId, memberEmail: '', memberName: match.white },
              black: { ...found.black, memberProfileId: found.blackMemberId, memberEmail: '', memberName: match.black }
            }
          }, { upsert: true });
        } catch (error) {
          console.warn('Online knockout could not record the club game:', error.message);
        }
      }

      resolved.push({ matchCode: match.matchCode, result: match.result, url: found.url });
    }

    // A final that arrives from Chess.com finishes the tournament, so the champion is crowned
    // here by the same rule the organizer's own path uses: the winner, the status Completed,
    // the alert, and the Hall of Fame cards. Without this a bracket could be played to the end
    // and still read Ongoing with nobody crowned.
    const crowning = resolved.length ? crownKnockoutChampion(tournament) : { crowned: false };

    if (resolved.length) {
      await tournament.save();
      for (const target of filledPairings) {
        if (!isMockId(req.params.id)) {
          await TournamentPrediction.deleteMany({
            tournamentId: tournament._id,
            matchId: String(target._id)
          });
        }
      }
      await announceKnockoutChampion({
        tournament,
        crowning,
        broadcast: broadcastWinnerNotification,
        record: syncChampionClubHistoryRecord
      });
      for (const entry of resolved) {
        const match = matches.find((m) => m.matchCode === entry.matchCode);
        if (!match) continue;
        for (const [side, other] of [['white', 'black'], ['black', 'white']]) {
          const me = entrantsById.get(String(match[`${side}MemberId`] || ''));
          if (!me || !me.email) continue;
          await createNotification({
            recipientEmail: String(me.email).toLowerCase(),
            type: 'tournament',
            actorName: match[other] || 'Your opponent',
            actorEmail: '',
            message: resultNotificationText({ side, result: entry.result, opponent: match[other] }),
            title: 'Knockout result recorded',
            link: `/tournamentdetails?id=${tournament._id}`
          });
        }
        if (tournament.organizerEmail) {
          await createNotification({
            recipientEmail: String(tournament.organizerEmail).toLowerCase(),
            type: 'tournament',
            actorName: match.white || 'A player',
            message: organizerNotificationText({ white: match.white, black: match.black, result: entry.result }),
            title: 'Knockout game found',
            link: `/tournamentdetails?id=${tournament._id}`
          });
        }
      }
    }

    const entrantsByEmail = new Map((tournament.entrants || []).map((entry) => [String(entry.name || '').trim().toLowerCase(), entry]));
    return {
      status: 200,
      body: {
        checked: pendingPairings.length,
        resolved,
        matches: matches.map((match) => describeMatch({ match, tournament, entrantsById, entrantsByEmail, now }))
      }
    };
  }

  app.post('/api/tournaments/:id/online/check', async (req, res) => {
    try {
      const flight = await runOnlineCheck(req.params.id, () => runOnlineKnockoutCheck(req));
      if (flight.skipped) {
        return res.json({ checked: 0, resolved: [], skipped: 'already_running' });
      }
      const { status, body } = flight.value || { status: 500, body: { error: 'Could not check for results.' } };
      return res.status(status).json(body);
    } catch (error) {
      console.error('Online knockout check error:', error.message);
      return res.status(500).json({ error: 'Could not check for results.' });
    }
  });

  // A result the organizer types in. The bracket must never stall because Chess.com has
  // nothing to show, so this is the fallback for every pairing.
  app.post('/api/tournaments/:id/online/result', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { matchCode, result } = req.body || {};
      const allowed = ['1-0', '0-1', '1/2-1/2'];
      if (!allowed.includes(String(result || ''))) {
        return res.status(400).json({ error: 'A result must be 1-0, 0-1 or 1/2-1/2.' });
      }
      if (isMockId(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(404).json({ error: 'Tournament not found' });
      }
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      if (!isOnlineKnockout(tournament)) {
        return res.status(400).json({ error: 'This tournament is not an online knockout.' });
      }
      const match = (tournament.matches || []).find((entry) => String(entry.matchCode) === String(matchCode));
      if (!match) return res.status(404).json({ error: 'That pairing is not in this bracket.' });

      match.result = String(result);
      match.resultSource = 'manual';
      match.resolvedAt = new Date();
      advanceWinnerToNextRound({ tournament, match, isBye: false });
      await tournament.save();
      clearCache('tournaments_all');
      return res.json({ message: 'Result saved.', matchCode, result: match.result });
    } catch (error) {
      console.error('Online knockout manual result error:', error.message);
      return res.status(500).json({ error: 'Server error' });
    }
  });

  app.put('/api/tournaments/:id', requireCapability('tournament.manage'), async (req, res) => {
    try {
      if (isMockId(req.params.id)) {
        const mockDoc = getMockTournament(req.params.id);
        if (!mockDoc) return res.status(404).json({ error: 'Mock Tournament not found' });
        Object.assign(mockDoc, req.body);
        if (req.body.playersList && Array.isArray(req.body.playersList)) {
          mockDoc.playersList = req.body.playersList;
          mockDoc.players = req.body.playersList.length;
        }
        await mockDoc.save();
        return res.json({ message: 'Mock Tournament updated in memory!', data: mockDoc });
      }

      // A rating band is stored as numbers or as nothing at all, never as the empty
      // strings a cleared form field sends.
      const update = { ...req.body };
      // The state the document was in before this save, so a guard can tell a change from a
      // save that leaves the same value alone.
      const previousState = await Tournament.findById(req.params.id)
        .select('matches ratingSource status winner')
        .lean();
      if (update.ratingBand !== undefined) update.ratingBand = normalizeBand(update.ratingBand);
      // Where the ratings come from is published before the start (C.07 Article 10), so it
      // is fixed once Round 1 has been drawn: changing it afterwards would rewrite standings
      // that were already published. A save that leaves it alone is unaffected.
      if (update.ratingSource !== undefined) {
        const existing = previousState;
        const previous = existing && existing.ratingSource ? {
          source: existing.ratingSource.source,
          timeControl: existing.ratingSource.timeControl,
          fallback: existing.ratingSource.fallback
        } : undefined;
        const incoming = normalizeRatingSource(update.ratingSource, previous);
        const roundOneDrawn = Boolean(existing && Array.isArray(existing.matches) && existing.matches.length);
        const changed = !previous
          || previous.source !== incoming.source
          || previous.timeControl !== incoming.timeControl
          || Number(previous.fallback) !== Number(incoming.fallback);
        // A tournament that never recorded a source has published nothing for this rule to
        // protect, so its first save may set one. Every later change is still refused.
        const neverPublished = !previous || !String(previous.source || '').trim();
        if (roundOneDrawn && changed && !neverPublished) {
          return res.status(400).json({
            error: 'Where the ratings come from is published before the start, so it cannot change once Round 1 has been drawn.'
          });
        }
        update.ratingSource = incoming;
      }
      // How long the final is. Two is the club's standard two-game match, which is what every
      // tournament recorded before this field existed behaves as; above two the final is a
      // series and only the final reads it. A value outside 2..9 is clamped rather than
      // refused, so a stray form value can never silently shorten a final back to two games.
      if (update.finalBestOf !== undefined) {
        const games = Number(update.finalBestOf);
        // 0 is the schema's own "nobody has chosen", and a save may put it back there; any
        // real choice is held to a length the final can actually be played to.
        const chosen = Number.isFinite(games) && games >= 2;
        update.finalBestOf = chosen ? Math.max(2, Math.min(9, Math.round(games))) : 0;
        update.finalBestOfChosen = chosen;
      }
      // The third-place result takes the same seven values a match result takes, and
      // nothing else. Anything outside the list is refused rather than stored, because the
      // card reads this string directly to decide who won.
      if (update.thirdPlaceResult !== undefined) {
        const value = String(update.thirdPlaceResult || '').trim();
        const allowed = ['', 'Pending', '2-0', '1.5-0.5', '0.5-1.5', '0-2', '1-1 (Armageddon: White Wins)', '1-1 (Armageddon: Black Wins)'];
        if (!allowed.includes(value)) {
          return res.status(400).json({ error: 'That is not a result a third-place match can take.' });
        }
        update.thirdPlaceResult = value;
      }
      // A third-place time that actually moves is a new game to warn people about, so the
      // reminder flag is cleared - the same way a moved match time clears its own reminder.
      if (update.thirdPlaceMatchTime !== undefined) {
        const current = await Tournament.findById(req.params.id).select('thirdPlaceMatchTime');
        const before = String((current && current.thirdPlaceMatchTime) || '').trim();
        const after = String(update.thirdPlaceMatchTime || '').trim();
        if (before !== after) update.thirdPlaceReminderSent15Min = false;
      }
      let updatedTournament = await Tournament.findByIdAndUpdate(
        req.params.id,
        { $set: update },
        { returnDocument: 'after' }
      );
      if (!updatedTournament) {
        return res.status(404).json({ error: 'Tournament not found' });
      }
      clearCache('tournaments_all');

      // The bracket stores a series score, so the champion is read from it here
      // before anything downstream asks the tournament who won.
      const settledTournament = await settleKnockoutChampion(updatedTournament);
      if (settledTournament) updatedTournament = settledTournament;

      // 🏆 If tournament was marked Completed or winner was set, dispatch champion alert & emails.
      // Only when it becomes completed: an edit to a tournament that was already completed -
      // a moved date, a longer final, a corrected description - must not tell the whole club
      // the champion was crowned a second time.
      // A tournament that already had a champion has already told the club about it, whatever
      // its status says now: reopening it to correct a detail and completing it again must not
      // send the alert a second time.
      const alreadyHadChampion = Boolean(previousState && String(previousState.winner || '').trim());
      if (
        !alreadyHadChampion &&
        (req.body.status === 'Completed' || req.body.winner) &&
        (updatedTournament.winner || (updatedTournament.podium && updatedTournament.podium[0]?.name))
      ) {
        const p1 = (updatedTournament.podium && updatedTournament.podium[0]?.name) || updatedTournament.winner;
        const p1Pts = updatedTournament.podium?.[0]?.points != null ? `${updatedTournament.podium[0].points} pts` : "1st Place (Champion)";
        const p2 = (updatedTournament.podium && updatedTournament.podium[1]?.name) || "";
        const p2Pts = updatedTournament.podium?.[1]?.points != null ? `${updatedTournament.podium[1].points} pts` : "Runner-Up";
        const p3 = (updatedTournament.podium && updatedTournament.podium[2]?.name) || "";
        const p3Pts = updatedTournament.podium?.[2]?.points != null ? `${updatedTournament.podium[2].points} pts` : "3rd Place";

        if (p1 && p1 !== 'BYE' && p1 !== 'TBD') {
          broadcastWinnerNotification({
            tournamentTitle: updatedTournament.title,
            tournamentType: updatedTournament.type || "Swiss Tournament",
            winnerName: p1,
            winnerScoreOrPoints: p1Pts,
            runnerUpName: p2,
            runnerUpScoreOrPoints: p2Pts,
            thirdPlaceName: p3,
            thirdPlaceScoreOrPoints: p3Pts,
            link: `/tournamentdetails?id=${updatedTournament._id}`
          }).catch(e => console.warn('Tournament status winner broadcast error:', e.message));
        }
      }

      // Hall of Fame & Winners fills itself: one card per completed champion.
      if (String(updatedTournament.status || '') === 'Completed' && updatedTournament.winner) {
        const podium = Array.isArray(updatedTournament.podium) ? updatedTournament.podium : [];
        const podiumName = (place) => stripStudentIdFromName((podium.find((entry) => Number(entry.place) === place) || {}).name || '');
        const runnerUp = podiumName(2);
        const thirdPlace = podiumName(3);
        const category = tournamentCategory(updatedTournament.type, updatedTournament.title);
        await syncChampionClubHistoryRecord({
          stableId: `winner-tournament-${updatedTournament._id}`,
          championName: updatedTournament.winner,
          role: `${updatedTournament.type || 'Tournament'} Champion`,
          desc: `🥇 ${updatedTournament.title}${runnerUp ? ` • 🥈 ${runnerUp}` : ''}${thirdPlace ? ` • 🥉 ${thirdPlace}` : ''}`,
          trophies: '1x 🥇',
          eventLabel: updatedTournament.title,
          category
        });
        for (const [place, name, suffix, medal] of [[2, runnerUp, 'silver', '🥈'], [3, thirdPlace, 'bronze', '🥉']]) {
          if (!name) continue;
          const label = `${updatedTournament.title} ${place === 2 ? 'Runner-up' : '3rd Place'}`;
          await syncChampionClubHistoryRecord({
            stableId: `winner-tournament-${updatedTournament._id}-${suffix}`,
            championName: name, role: place === 2 ? 'Runner-up' : '3rd Place',
            desc: `${medal} ${label}`, trophies: `1x ${medal}`,
            eventLabel: label, place, category
          });
        }
      }

      res.json({ message: 'Tournament updated successfully!', data: updatedTournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error updating tournament' });
    }
  });
}

function registerTournamentMatchRoutes(app, deps) {
  const {
  Tournament, TournamentPrediction, User, requireCapability, clearCache, isMockId, getMockTournament,
  namesMatch, findClosestName, notifyTournamentPairings,
  send15MinuteMatchReminder, broadcastWinnerNotification, createNotification, findPlayerContact,
  formatKnockoutSeriesDetails, generateClubEmailHtml, isRealMatchPlayerName, isValidEmail,
  matchAlertAlreadySent, sendMatchTimeCorrection, sendUniqueMatchEmail, stripStudentIdFromName,
  syncChampionClubHistoryRecord
  } = deps;
  app.put('/api/tournaments/:id/matches', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { round, white, black, result, matchTime, location } = req.body;
      if (!round || !white || !black || !result) {
        return res.status(400).json({ error: "Round, white, black, and result are required" });
      }
    
      const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
      if (!tournament) {
        return res.status(404).json({ error: "Tournament not found" });
      }
    
      const newMatch = { 
        _id: isMockId(req.params.id) ? new mongoose.Types.ObjectId().toString() : undefined,
        round: Number(round), 
        white: stripStudentIdFromName(white),
        black: stripStudentIdFromName(black),
        result,
        matchTime: matchTime || "",
        location: location || ""
      };
      tournament.matches.push(newMatch);
      await tournament.save();

      // 🔔 Automated pairing alert
      if (!tournament.isMock) {
        notifyTournamentPairings(tournament, [newMatch]).catch(e => console.warn('Pairing alert error:', e.message));
      }

      res.json({ message: "Match result added successfully!" });
    } catch (error) {
      res.status(500).json({ error: 'Server error adding match result' });
    }
  });

  // PUT: update an existing match result or pairing details
  app.put('/api/tournaments/:id/matches/:matchId', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { result, white, black, matchTime, location } = req.body;
      if (result === undefined && white === undefined && black === undefined && matchTime === undefined && location === undefined) {
        return res.status(400).json({ error: "At least one update field (result, white, black, matchTime, or location) is required" });
      }

      const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const match = tournament.matches.id ? tournament.matches.id(req.params.matchId) : tournament.matches.find(m => String(m._id) === String(req.params.matchId));
      if (!match) return res.status(404).json({ error: "Match not found" });
      const originalPairing = { white: match.white, black: match.black };
      const originalAlertFields = { white: match.white, black: match.black, matchTime: match.matchTime, location: match.location };
      const newlyResolvedPairings = [];

      const isByePlayer = player => String(player || '').trim().toUpperCase() === 'BYE';
      const byeSide = isByePlayer(match.white) ? 'white' : isByePlayer(match.black) ? 'black' : null;
      const isSwissTournament = String(tournament.type || '').toLowerCase().includes('swiss');
      const isKnockoutBye = Boolean(byeSide && !isSwissTournament);
      if (byeSide) {
        const updateSide = white !== undefined ? 'white' : black !== undefined ? 'black' : null;
        const replacementValue = updateSide === 'white' ? white : black;
        const hasOnlyOneSideReplacement = updateSide !== null &&
          !(white !== undefined && black !== undefined) &&
          result === undefined &&
          matchTime === undefined &&
          location === undefined;
        if (!hasOnlyOneSideReplacement) {
          return res.status(400).json({ error: "A BYE match can only update one player at a time" });
        }

        const isCompleted = String(tournament.status || '').toLowerCase() === 'completed';
        if (isCompleted) {
          return res.status(400).json({ error: "A completed tournament's BYE matches cannot be replaced" });
        }
        if (isSwissTournament && updateSide !== byeSide) {
          return res.status(400).json({ error: "Only the BYE slot can be replaced in a Swiss pairing" });
        }

        const expectedByeResult = byeSide === 'black' ? '1-0' : '0-1';
        const normalizedResult = String(match.result || '').replace(/\s/g, '');
        const normalizedResultLower = normalizedResult.toLowerCase();
        if (normalizedResultLower && normalizedResultLower !== 'pending' && normalizedResult !== expectedByeResult) {
          return res.status(400).json({ error: "Only an automatic BYE advance can be replaced" });
        }

        const normalizeNameKey = (val) => String(val || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\s\u00A0]+/g, ' ').trim().toLowerCase();
        const requestedName = String(replacementValue || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\s\u00A0]+/g, ' ').trim();
        const requestedKey = normalizeNameKey(requestedName);
        if (!requestedName || isByePlayer(requestedName) || requestedKey === 'tbd') {
          return res.status(400).json({ error: `Choose a valid player name (received: "${requestedName || 'empty'}")` });
        }
        let replacement =
          (tournament.playersList || []).find(player =>
            normalizeNameKey(typeof player === 'string' ? player : player?.name) === requestedKey
          ) ||
          (tournament.registrations || []).find(reg =>
            normalizeNameKey(reg?.name) === requestedKey
          );
        if (!replacement) {
          if (!Array.isArray(tournament.playersList)) tournament.playersList = [];
          replacement = {
            name: requestedName,
            rating: 1200,
            major: 'General',
            eligibleFromRound: Number(match.round) || 1
          };
          tournament.playersList.push(replacement);
          tournament.players = tournament.playersList.length;
        }

        const replacementName = typeof replacement === 'string'
          ? replacement.trim()
          : String(replacement.name || requestedName).trim();
        const normalizedReplacement = replacementName.toLowerCase();
        const byeOpponent = updateSide === 'white' ? match.black : match.white;
        const normalizedByeOpponent = String(byeOpponent || '').trim().toLowerCase();
        if (normalizedReplacement === normalizedByeOpponent) {
          return res.status(400).json({ error: "A player cannot be paired against themselves" });
        }

        const otherMatches = (tournament.matches || []).filter(existingMatch =>
          String(existingMatch._id) !== String(match._id)
        );
        const isPlayerNameInMatch = (existingMatch, normalizedPlayerName) =>
          [existingMatch.white, existingMatch.black].some(player =>
            String(player || '').trim().toLowerCase() === normalizedPlayerName
          );
        const isPlayerInMatch = existingMatch => isPlayerNameInMatch(existingMatch, normalizedReplacement);
        if (otherMatches.some(existingMatch => Number(existingMatch.round) === Number(match.round) && isPlayerInMatch(existingMatch))) {
          return res.status(400).json({ error: "That player already has a pairing in this round" });
        }

        if (isSwissTournament) {
          const maxRound = (tournament.matches || []).reduce((max, existingMatch) => Math.max(max, Number(existingMatch.round) || 1), 0);
          if (Number(match.round) !== maxRound || byeSide !== 'black') {
            return res.status(400).json({ error: "Only a BYE in the current Swiss round can be replaced" });
          }

          const normalizedByePlayer = String(match.white || '').trim().toLowerCase();
          const hasPlayedBefore = otherMatches.some(existingMatch => {
            if (Number(existingMatch.round) >= Number(match.round)) return false;
            const existingWhite = String(existingMatch.white || '').trim().toLowerCase();
            const existingBlack = String(existingMatch.black || '').trim().toLowerCase();
            return (existingWhite === normalizedByePlayer && existingBlack === normalizedReplacement) ||
              (existingBlack === normalizedByePlayer && existingWhite === normalizedReplacement);
          });
          if (hasPlayedBefore) {
            return res.status(400).json({ error: "Those players have already played each other" });
          }
        } else {
          let feederSlot = null;
          if (tournament.type !== "Double Elimination" && match.round) {
            const currentRoundMatches = (tournament.matches || []).filter(existingMatch =>
              (!existingMatch.bracket || existingMatch.bracket === "upper") &&
              Number(existingMatch.round) === Number(match.round)
            );
            const matchNumber = Number(String(match.matchCode || '').match(/-M(\d+)$/)?.[1]);
            const matchIndex = Number.isInteger(matchNumber) && matchNumber > 0
              ? matchNumber - 1
              : currentRoundMatches.findIndex(existingMatch => String(existingMatch._id) === String(match._id));
            if (matchIndex !== -1) {
              const nextRoundMatches = (tournament.matches || []).filter(existingMatch =>
                (!existingMatch.bracket || existingMatch.bracket === "upper") &&
                Number(existingMatch.round) === Number(match.round) + 1
              );
              const expectedFeederCode = `R${Number(match.round) + 1}-M${Math.floor(matchIndex / 2) + 1}`;
              const targetMatch = nextRoundMatches.find(existingMatch => existingMatch.matchCode === expectedFeederCode) ||
                nextRoundMatches[Math.floor(matchIndex / 2)];
              if (targetMatch && String(targetMatch.result || 'Pending').toLowerCase() === 'pending') {
                feederSlot = {
                  matchId: String(targetMatch._id),
                  side: matchIndex % 2 === 0 ? 'white' : 'black'
                };
              }
            }
          }

          const replacementAlreadyInBracket = otherMatches.some(existingMatch =>
            ['white', 'black'].some(side =>
              String(existingMatch[side] || '').trim().toLowerCase() === normalizedReplacement &&
              !(feederSlot && String(existingMatch._id) === feederSlot.matchId && side === feederSlot.side)
            )
          );
          if (replacementAlreadyInBracket) {
            return res.status(400).json({ error: "That player already has a match in this knockout tournament" });
          }

          const normalizedByeAdvancePlayer = String((byeSide === 'white' ? match.black : match.white) || '').trim().toLowerCase();
          const byePlayerHasPlayedLater = otherMatches.some(existingMatch =>
            Number(existingMatch.round) > Number(match.round) &&
            isPlayerNameInMatch(existingMatch, normalizedByeAdvancePlayer) &&
            String(existingMatch.result || 'Pending').toLowerCase() !== 'pending'
          );
          if (byePlayerHasPlayedLater) {
            return res.status(400).json({ error: "This BYE has already advanced into a completed match" });
          }
        }

        match[updateSide] = replacementName;
        if (updateSide === byeSide) {
          match.result = "Pending";
        }
      } else {
        if (result !== undefined) match.result = result;
        if (white !== undefined) match.white = stripStudentIdFromName(white);
        if (black !== undefined) match.black = stripStudentIdFromName(black);
        if (matchTime !== undefined) match.matchTime = matchTime;
        if (location !== undefined) match.location = location;
      }

      // Automatically advance the winner to the next round in the knockout bracket tree.
      // The bracket maths is shared with the online knockout's automatic result, so both
      // move a winner the same way.
      const advancement = advanceWinnerToNextRound({ tournament, match, isBye: isKnockoutBye });
      if (advancement.targetMatch && advancement.pairingChanged) {
        if (!isMockId(req.params.id)) {
          await TournamentPrediction.deleteMany({
            tournamentId: tournament._id,
            matchId: String(advancement.targetMatch._id)
          });
        }
        if (isRealMatchPlayerName(advancement.targetMatch.white) && isRealMatchPlayerName(advancement.targetMatch.black)) {
          newlyResolvedPairings.push(advancement.targetMatch);
        }
      }

      // Does this result finish the tournament? The decision, the winner, the Completed status
      // and the announcement all come from knockoutChampion, so this path and the automatic one
      // cannot crown a bracket differently.
      const crowning = crownKnockoutChampion(tournament);

      if (match.white !== originalPairing.white || match.black !== originalPairing.black) {
        if (!isMockId(req.params.id)) {
          await TournamentPrediction.deleteMany({
            tournamentId: tournament._id,
            matchId: String(match._id)
          });
        }
      }

      // One notice per fixture. A save only announces a board that has never been
      // announced; if the time moves after the notice went out, the players get one
      // correction naming the new time. Either way the pending 15-minute reminder for the
      // old time is dropped, so it cannot fire for a time that no longer exists.
      const pairingIdentity = getPairingIdentity(match);
      const alreadyNotified = await matchAlertAlreadySent(pairingIdentity);
      const noticePlan = planFixtureNotice({
        alreadyNotified,
        previousTime: originalAlertFields.matchTime,
        nextTime: match.matchTime,
        white: match.white,
        black: match.black,
        result: match.result
      });
      if (noticePlan.resetReminder) match.reminderSent15Min = false;

      await tournament.save();

      // Announced once the document is saved, so the alert and the Hall of Fame cards never
      // describe a crowning that did not persist.
      if (crowning.crowned) {
        await announceKnockoutChampion({
          tournament,
          crowning,
          broadcast: broadcastWinnerNotification,
          record: syncChampionClubHistoryRecord
        });
      }

      const pairingNotifications = new Map();
      for (const resolvedMatch of newlyResolvedPairings) pairingNotifications.set(String(resolvedMatch._id), resolvedMatch);
      if (noticePlan.notice === 'alert' && pairingIdentity) {
        pairingNotifications.set(String(match._id), match);
      }
      if (pairingNotifications.size > 0) {
        notifyTournamentPairings(tournament, [...pairingNotifications.values()])
          .catch(e => console.warn('Pairing alert error:', e.message));
      }
      if (noticePlan.notice === 'correction') {
        sendMatchTimeCorrection(tournament, match, originalAlertFields.matchTime)
          .catch(e => console.warn('Match time correction error:', e.message));
      }

      res.json({ message: "Match updated successfully!" });
    } catch (error) {
      res.status(500).json({ error: 'Server error updating match' });
    }
  });

  // POST: Propose or Arbiter-set match schedule and dispatch alerts
  app.post('/api/tournaments/:id/matches/:matchId/schedule-notice', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { 
        senderName, 
        senderEmail, 
        matchTime, 
        isArbiterOverride, 
        arbiterNote, 
        targetPlayerEmail 
      } = req.body;

      if (!matchTime) {
        return res.status(400).json({ error: "matchTime is required" });
      }

      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const match = tournament.matches.id(req.params.matchId);
      if (!match) return res.status(404).json({ error: "Match not found" });

      const typeStr = String(tournament.type || '').toLowerCase();
      const isKnockout = typeStr.includes('knockout') || typeStr.includes('elimination');
      if (isKnockout && (!isRealMatchPlayerName(match.white) || !isRealMatchPlayerName(match.black))) {
        return res.status(400).json({ error: "Cannot schedule an unresolved knockout pairing" });
      }

      match.matchTime = matchTime;
      await tournament.save();

      const p1 = match.white;
      const p2 = match.black;
      const seriesDetails = isKnockout ? formatKnockoutSeriesDetails(p1, p2) : '';
      const appUrl = `/tournaments?id=${tournament._id}`;

      // Resolve both players through the shared contact lookup (registrations, exact
      // users, then the tolerant unique-name fallback) instead of recomputing it here.

      const titlePrefix = isArbiterOverride 
        ? `👑 Arbiter Match Order: Round ${match.round}` 
        : `⚔️ Match Schedule Proposed: Round ${match.round}`;

      const messageBody = isArbiterOverride
        ? `👑 Official Tournament Arbiter Notice:\n\nYour Round ${match.round} match (${p1} vs ${p2}) has been officially scheduled by the Tournament Arbiter for:\n📅 ${matchTime}\nLocation: Zewail Chess Club Lounge\n${arbiterNote ? `Arbiter Note: "${arbiterNote}"\n\n` : '\n'}Both competitors must be present at the board on time.`
        : `⚔️ Match Schedule Proposal:\n\n${senderName || 'Your opponent'} proposed playing your Round ${match.round} match on:\n📅 ${matchTime}\nLocation: Zewail Chess Club Lounge\n\nPlease check the tournament page to view or confirm.`;
      const scheduleMessage = `${messageBody}${seriesDetails}`;

      const whiteContact = await findPlayerContact(p1, tournament);
      const blackContact = await findPlayerContact(p2, tournament);
      const whiteEmail = (whiteContact && whiteContact.email) || (p1.includes('@') ? p1.toLowerCase() : null);
      const blackEmail = (blackContact && blackContact.email) || (p2.includes('@') ? p2.toLowerCase() : null);
      const unresolvedPlayers = [
        (isRealMatchPlayerName(p1) && !whiteEmail) ? p1 : null,
        (isRealMatchPlayerName(p2) && !blackEmail) ? p2 : null,
      ].filter(Boolean);

      const recipients = Array.from(new Set([whiteEmail, blackEmail, targetPlayerEmail].filter(Boolean)));

      for (const recipientEmail of recipients) {
        if (!isValidEmail(recipientEmail)) continue;
        await createNotification({
          recipientEmail,
          type: 'tournament_start',
          actorName: isArbiterOverride ? 'Tournament Arbiter' : (senderName || 'Opponent'),
          message: `${titlePrefix}: ${p1} vs ${p2} scheduled for ${matchTime}${seriesDetails}`,
          link: appUrl
        });

        const emailHtml = generateClubEmailHtml({
          title: titlePrefix,
          recipientName: recipientEmail.split('@')[0],
          message: scheduleMessage,
          actionLabel: 'View Match in Tournament Bracket →',
          actionUrl: appUrl,
          senderName: isArbiterOverride ? 'ZC Tournament Arbiter' : (senderName || 'ZC Chess Club'),
          preferenceEmail: recipientEmail
        });

        const recipientUser = await User.findOne({ email: new RegExp(`^${recipientEmail.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') }).select('_id').lean();
        sendUniqueMatchEmail({
          playerId: recipientUser?._id || `email:${recipientEmail.toLowerCase()}`,
          matchId: getPairingIdentity(match),
          emailType: 'schedule_notice',
          to: recipientEmail,
          subject: `[ZC Chess Club] ${titlePrefix}: ${p1} vs ${p2}`,
          html: emailHtml,
          text: scheduleMessage,
          preferenceEmail: recipientEmail
        }).catch(e => console.warn('Match schedule email error:', e.message));
      }

      res.json({
        message: (isArbiterOverride ? "Official schedule set & players notified" : "Schedule proposed & opponent notified")
          + (unresolvedPlayers.length ? ` — but no account could be matched for: ${unresolvedPlayers.map(n => stripStudentIdFromName(n)).join(', ')}. Check their profile name.` : ''),
        matchTime: match.matchTime
      });
    } catch (err) {
      res.status(500).json({ error: "Failed to dispatch match schedule notice" });
    }
  });
}

function registerTournamentWriteRoutes(app, deps) {
  const {
  Tournament, TournamentPrediction, User, requireCapability, clearCache, isMockId, getMockTournament,
  namesMatch, findClosestName, notifyTournamentPairings,
  send15MinuteMatchReminder, broadcastWinnerNotification, createNotification, findPlayerContact,
  formatKnockoutSeriesDetails, generateClubEmailHtml, isRealMatchPlayerName, isValidEmail,
  matchAlertAlreadySent, sendMatchTimeCorrection, sendUniqueMatchEmail, stripStudentIdFromName,
  ClubHistoryRecord, syncChampionClubHistoryRecord
  } = deps;
  // POST: Manually dispatch 15-minute match reminder for a specific match
  app.post('/api/tournaments/:id/matches/:matchId/send-15min-reminder', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const matchIndex = tournament.matches.findIndex(m => String(m._id) === String(req.params.matchId));
      if (matchIndex === -1) return res.status(404).json({ error: "Match not found" });

      const match = tournament.matches[matchIndex];
      const success = await send15MinuteMatchReminder(tournament, match, matchIndex + 1);
      if (!success) {
        return res.status(400).json({ error: "Cannot send reminder for an unresolved or BYE match" });
      }

      match.reminderSent15Min = true;
      await tournament.save();

      res.json({ message: "⏰ 15-minute game reminder dispatched successfully via Email and In-App notification!", data: match });
    } catch (error) {
      res.status(500).json({ error: "Failed to dispatch reminder" });
    }
  });

  // DELETE: clear/reset all matches for a tournament (allows restarting bracket)
  app.delete('/api/tournaments/:id/matches', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      // The boards are gone, so their pending reminders go with them: nothing is left to
      // remind anybody about, and a re-drawn board is announced as a new board.
      tournament.matches = [];
      tournament.winner = null;
      tournament.status = "Upcoming";
      tournament.predictionEmailNoticeKeys = [];
      tournament.dailyPairingPngNoticeKeys = [];
      await tournament.save();
      await TournamentPrediction.deleteMany({ tournamentId: tournament._id });
      res.json({ message: "Tournament matches reset successfully!", data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error resetting tournament matches' });
    }
  });

  // POST: generate next round Swiss pairings automatically (FIDE-compliant)
  app.post('/api/tournaments/:id/generate-swiss-round', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const allPlayers = tournament.playersList || [];
      const existingMatches = tournament.matches || [];

      // Block if any existing matches are still Pending
      const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
      if (pendingMatches.length > 0) {
        const maxR = Math.max(...existingMatches.map(m => m.round || 1));
        const pendingBoards = pendingMatches.map(m => `${m.white} vs ${m.black}`).slice(0, 3).join(", ");
        const moreCount = pendingMatches.length > 3 ? ` (+ ${pendingMatches.length - 3} more)` : "";
        return res.status(400).json({ 
          error: `Cannot generate next round. There are still ${pendingMatches.length} pending match(es) in Round ${maxR} [${pendingBoards}${moreCount}]. Please record all match results first!` 
        });
      }

      const maxRound = existingMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
      const nextRound = maxRound + 1;
      const players = allPlayers.filter(player => Number(player.eligibleFromRound || 1) <= nextRound);
      const minPlayersRequired = 2;
      if (players.length < minPlayersRequired) {
        return res.status(400).json({ error: `Not enough eligible players for Round ${nextRound}. Currently eligible: ${players.length}` });
      }

      // ---- Enforce planned rounds cap (Swiss only) ----
      if (tournament.rounds && tournament.rounds > 0 && nextRound > tournament.rounds) {
        return res.status(400).json({
          error: `Tournament is complete! All ${tournament.rounds} planned rounds have been played.`
        });
      }

      // ---- Build player stats map (FIDE-style) ----
      const statsMap = {};
      players.forEach(p => {
        statsMap[p.name] = {
          name: p.name,
          rating: p.rating || 1500,
          points: 0,
          colorsPlayed: [],   // 'w' or 'b' per round
          opponents: [],      // names of past opponents
          byeReceived: false  // FIDE: only one bye per player
        };
      });

      // Parse all historical match results (only update active players in statsMap)
      existingMatches.forEach(m => {
        const isWhiteBye = m.black === "BYE";
        const whiteName = (m.white || "").trim().toLowerCase();
        const blackName = (m.black || "").trim().toLowerCase();

        // Find active player keys in statsMap (case-insensitive)
        const whiteKey = Object.keys(statsMap).find(k => k.trim().toLowerCase() === whiteName);
        const blackKey = !isWhiteBye ? Object.keys(statsMap).find(k => k.trim().toLowerCase() === blackName) : null;

        if (isWhiteBye) {
          if (whiteKey) {
            statsMap[whiteKey].points += 1;
            statsMap[whiteKey].byeReceived = true;
          }
          return; // Don't record color or opponent for BYE
        }

        const result = String(m.result || '').trim().toLowerCase();
        const whiteForfeitWin = result === '1-0f' || result === '1 - 0f';
        const blackForfeitWin = result === '0-1f' || result === '0 - 1f';
        const doubleForfeit = result === '0-0' || result === '0 - 0';
        const playedOverTheBoard = !whiteForfeitWin && !blackForfeitWin && !doubleForfeit && result !== 'pending' && result !== '';

        // FIDE treats unplayed rounds as having no opponent or colour history.
        if (playedOverTheBoard) {
          if (whiteKey) {
            statsMap[whiteKey].opponents.push(m.black);
            statsMap[whiteKey].colorsPlayed.push('w');
          }
          if (blackKey) {
            statsMap[blackKey].opponents.push(m.white);
            statsMap[blackKey].colorsPlayed.push('b');
          }
        }

        if (m.result === "1-0" || m.result === "1 - 0" || whiteForfeitWin) {
          if (whiteKey) statsMap[whiteKey].points += 1;
          if (whiteKey && whiteForfeitWin) statsMap[whiteKey].byeReceived = true;
        } else if (m.result === "0-1" || m.result === "0 - 1" || blackForfeitWin) {
          if (blackKey) statsMap[blackKey].points += 1;
          if (blackKey && blackForfeitWin) statsMap[blackKey].byeReceived = true;
        } else if (m.result === "1/2-1/2" || m.result === "½ - ½" || m.result === "Draw") {
          if (whiteKey) statsMap[whiteKey].points += 0.5;
          if (blackKey) statsMap[blackKey].points += 0.5;
        }
      });

      // ---- Helper: determine preferred color for a player ----
      const preferredColor = (player) => {
        const w = player.colorsPlayed.filter(c => c === 'w').length;
        const b = player.colorsPlayed.filter(c => c === 'b').length;
        // If last two colors are the same, must switch
        const last2 = player.colorsPlayed.slice(-2);
        if (last2.length === 2 && last2[0] === last2[1]) {
          return last2[0] === 'w' ? 'b' : 'w'; // Must switch
        }
        if (w > b) return 'b';
        if (b > w) return 'w';
        // Equal: prefer alternating from last color
        const lastColor = player.colorsPlayed[player.colorsPlayed.length - 1];
        return lastColor === 'w' ? 'b' : 'w';
      };

      // ---- Helper: detect if assigning a color would violate three-color-streak rule ----
      const wouldViolateColorStreak = (player, assignedColor) => {
        const last2 = player.colorsPlayed.slice(-2);
        if (last2.length === 2 && last2[0] === last2[1] && last2[0] === assignedColor) {
          return true; // Would create three in a row
        }
        return false;
      };

      // ---- Helper: check if two players can be paired ----
      const canPair = (p1, p2) => {
        if (p1.name === p2.name) return false;
        if (p1.opponents.includes(p2.name)) return false; // Rematch not allowed
        return true;
      };

      // ---- Sort players by points desc, then rating desc ----
      let available = Object.values(statsMap).sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        return b.rating - a.rating;
      });

      // ---- FIDE BYE Rule: give BYE to lowest-ranked eligible player if odd count ----
      const newMatches = [];
      let byePlayer = null;

      if (available.length % 2 !== 0) {
        // Find the lowest-ranked player who has NOT yet received a BYE
        for (let i = available.length - 1; i >= 0; i--) {
          if (!available[i].byeReceived) {
            byePlayer = available[i];
            available.splice(i, 1);
            break;
          }
        }
        // If all have had a BYE, give to lowest-ranked regardless
        if (!byePlayer) {
          byePlayer = available[available.length - 1];
          available.pop();
        }
      }

      // ---- Dutch System-inspired pairing: pair within score groups ----
      // Group players by points
      const groups = {};
      available.forEach(p => {
        const key = p.points;
        if (!groups[key]) groups[key] = [];
        groups[key].push(p);
      });

      const scoreGroupsSorted = Object.keys(groups).map(Number).sort((a, b) => b - a);
    
      const paired = new Set();
      const unpaired = [];

      for (const score of scoreGroupsSorted) {
        const group = groups[score];
        const toProcess = [...unpaired, ...group];
        unpaired.length = 0;

        // Try to pair within group (floaters from higher group pair with top of this group)
        for (let i = 0; i < toProcess.length; i++) {
          if (paired.has(toProcess[i].name)) continue;
          let partnered = false;
          for (let j = i + 1; j < toProcess.length; j++) {
            if (paired.has(toProcess[j].name)) continue;
            if (canPair(toProcess[i], toProcess[j])) {
              // Helper: assign colors with strict FIDE streak constraint enforcement
              const assignColorsStrict = (playerA, playerB) => {
                const aCannotWhite = wouldViolateColorStreak(playerA, 'w');
                const aCannotBlack = wouldViolateColorStreak(playerA, 'b');
                const bCannotWhite = wouldViolateColorStreak(playerB, 'w');
                const bCannotBlack = wouldViolateColorStreak(playerB, 'b');

                // Hard constraint checks first:
                if (aCannotWhite && !bCannotWhite && !aCannotBlack) {
                  return { white: playerB.name, black: playerA.name };
                }
                if (bCannotWhite && !aCannotWhite && !bCannotBlack) {
                  return { white: playerA.name, black: playerB.name };
                }
                if (aCannotBlack && !bCannotBlack && !aCannotWhite) {
                  return { white: playerA.name, black: playerB.name };
                }
                if (bCannotBlack && !aCannotBlack && !bCannotWhite) {
                  return { white: playerB.name, black: playerA.name };
                }

                // Standard preference logic
                const prefA = preferredColor(playerA);
                const prefB = preferredColor(playerB);

                if (prefA === 'w' && prefB !== 'w') {
                  return { white: playerA.name, black: playerB.name };
                }
                if (prefB === 'w' && prefA !== 'w') {
                  return { white: playerB.name, black: playerA.name };
                }
                if (prefA === 'w' && prefB === 'w') {
                  // Both want white: higher rated gets white if no violation
                  const aHigher = playerA.rating >= playerB.rating;
                  return aHigher
                    ? { white: playerA.name, black: playerB.name }
                    : { white: playerB.name, black: playerA.name };
                }
                // Both want black: lower rated gets black; higher rated gets white
                const aHigher = playerA.rating >= playerB.rating;
                return aHigher
                  ? { white: playerA.name, black: playerB.name }
                  : { white: playerB.name, black: playerA.name };
              };

              const assigned = assignColorsStrict(toProcess[i], toProcess[j]);
              let white = assigned.white;
              let black = assigned.black;

              newMatches.push({ round: nextRound, white, black, result: "Pending" });
              paired.add(toProcess[i].name);
              paired.add(toProcess[j].name);
              partnered = true;
              break;
            }
          }
          if (!partnered) {
            // Float down to next score group
            unpaired.push(toProcess[i]);
          }
        }
      }

      // Handle any remaining unpaired players (last resort: ignore rematch restriction)
      // FIDE: color streak constraint is still a hard rule even in last-resort pairings
      const remainingPlayers = unpaired.filter(p => !paired.has(p.name));
      for (let i = 0; i + 1 < remainingPlayers.length; i += 2) {
        const p1 = remainingPlayers[i];
        const p2 = remainingPlayers[i + 1];
        const p1Pref = preferredColor(p1);
        const p2Pref = preferredColor(p2);

        let white, black;
        // Initial assignment based on color preference
        if (p1Pref === 'w') {
          white = p1.name; black = p2.name;
        } else {
          white = p2.name; black = p1.name;
        }

        // Override if hard FIDE streak constraint is violated
        const whitePlayer = white === p1.name ? p1 : p2;
        const blackPlayer = black === p1.name ? p1 : p2;
        if (wouldViolateColorStreak(whitePlayer, 'w') || wouldViolateColorStreak(blackPlayer, 'b')) {
          // Reverse colors to fix the violation
          const temp = white;
          white = black;
          black = temp;
        }

        newMatches.push({ round: nextRound, white, black, result: "Pending" });
      }

      // ---- Add BYE match (BYE player gets 1 point automatically) ----
      if (byePlayer) {
        newMatches.push({
          round: nextRound,
          white: byePlayer.name,
          black: "BYE",
          result: "1-0" // FIDE: BYE counts as a full-point win
        });
      }

      tournament.matches.push(...newMatches);
      await tournament.save();

      // 🔔 Automated tournament match pairing alert dispatch
      if (!tournament.isMock) {
        notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Pairing alert error:', e.message));
      }

      const byeMsg = byePlayer ? ` Player "${byePlayer.name}" receives a BYE (+1 pt).` : '';
      res.json({ message: `Round ${nextRound} FIDE Swiss pairings generated successfully!${byeMsg}` });
    } catch (error) {
      res.status(500).json({ error: 'Server error generating Swiss pairings' });
    }
  });


  // POST: generate the next round of a team event. One team match is three board rows
  // sharing a teamMatchId, paired team against team on the existing Swiss engine. An odd
  // number of teams gives one team the bye: +2 match points, no boards, nobody absent.
  app.post('/api/tournaments/:id/generate-team-swiss-round', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = isMockId(req.params.id) ? getMockTournament(req.params.id) : await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      if (!isTeamSwiss(tournament)) {
        return res.status(400).json({ error: 'This is not a team event.' });
      }

      const teams = Array.isArray(tournament.teams) ? tournament.teams : [];
      if (teams.length < 2) {
        return res.status(400).json({ error: 'A team event needs at least two teams before a round can be drawn.' });
      }

      const boardsPerTeam = Number(tournament.teamSettings?.boardsPerTeam) || 3;
      const existingMatches = tournament.matches || [];

      // A round is not finished until every board of every team match has a result. A team
      // on a bye has one row and it is already scored, so it never blocks.
      const pendingGroups = groupTeamMatches(existingMatches)
        .filter((group) => group.teamBlack !== 'BYE')
        .filter((group) => group.rows.some((row) => !row.result || String(row.result).trim().toLowerCase() === 'pending'));
      if (pendingGroups.length > 0) {
        const round = pendingGroups[0].round;
        const listed = pendingGroups.slice(0, 3).map((group) => `${group.teamWhite} vs ${group.teamBlack}`).join(', ');
        const more = pendingGroups.length > 3 ? ` (+ ${pendingGroups.length - 3} more)` : '';
        return res.status(400).json({
          error: `Cannot draw the next round. ${pendingGroups.length} team match(es) in Round ${round} still have boards without a result: ${listed}${more}. Record every board first.`
        });
      }

      const maxRound = existingMatches.reduce((max, match) => Math.max(max, Number(match.round) || 1), 0);
      const nextRound = maxRound + 1;
      const plannedRounds = Number(tournament.rounds) > 0 ? Number(tournament.rounds) : roundsForTeams(teams.length);
      if (nextRound > plannedRounds) {
        return res.status(400).json({ error: `Tournament is complete! All ${plannedRounds} planned rounds have been played.` });
      }

      // Board order is fixed by rating when the first round is drawn, and kept from then on.
      const teamsToPair = nextRound === 1 ? lockBoards(teams, boardsPerTeam) : teams;
      const shortTeams = teamsToPair.filter((team) => boardsFilled(team, boardsPerTeam) < boardsPerTeam);
      if (shortTeams.length > 0) {
        const names = shortTeams.slice(0, 3).map((team) => `${team.name} (${boardsFilled(team, boardsPerTeam)}/${boardsPerTeam})`).join(', ');
        return res.status(400).json({ error: `Every team needs ${boardsPerTeam} players before the first round. Still short: ${names}.` });
      }

      const settings = {
        boardsPerTeam,
        substitutesAllowed: Boolean(tournament.teamSettings?.substitutesAllowed),
        maxSubstitutes: Number(tournament.teamSettings?.maxSubstitutes) || 0,
        initialColour: tournament.teamSettings?.initialColour === 'black' ? 'black' : 'white',
        byeScoresWin: tournament.teamSettings?.byeScoresWin === true,
        // The published tie-break order also ranks the teams (Article 13).
        tieBreakOrder: tournament.tieBreakOrder
      };
      const { rows, byeTeam } = generateTeamRound({
        teams: teamsToPair,
        matches: existingMatches,
        round: nextRound,
        boardsPerTeam,
        teamSettings: settings
      });

      if (nextRound === 1) {
        tournament.teams = teamsToPair;
        tournament.rounds = plannedRounds;
      }
      tournament.matches.push(...rows);
      await tournament.save();
      clearCache('tournaments_all');

      if (!tournament.isMock) {
        notifyTournamentPairings(tournament, rows).catch((e) => console.warn('Pairing alert error:', e.message));
      }

      const teamMatches = groupTeamMatches(rows).filter((group) => group.teamBlack !== 'BYE');
      const byePoints = settings.byeScoresWin ? 2 : 1;
      const byeMsg = byeTeam
        ? ` ${byeTeam} takes the bye: +${byePoints} match point${byePoints === 1 ? '' : 's'} (${settings.byeScoresWin ? 'a win, as this competition scores it' : 'scored as a draw, per FIDE'}), no boards, nobody marked absent.`
        : '';
      res.json({
        message: `Round ${nextRound} of ${plannedRounds} drawn: ${teamMatches.length} team match(es) on ${boardsPerTeam} boards.${byeMsg}`,
        round: nextRound,
        rounds: plannedRounds,
        teamMatches: teamMatches.length,
        byeTeam: byeTeam || null,
        standings: teamStandings(tournament.teams, tournament.matches, settings)
      });
    } catch (error) {
      console.error('Team Swiss round error:', error);
      res.status(500).json({ error: 'Server error generating team Swiss pairings' });
    }
  });

  // Helper to determine match winner across single-game, 2-game match, and Armageddon results
  const getKnockoutSeedOrder = (size) => {
    let roundsCount = Math.log2(size) - 1;
    let order = [1, 2];
    for (let r = 0; r < roundsCount; r++) {
      const nextOrder = [];
      const sum = (order.length * 2) + 1;
      for (let j = 0; j < order.length; j++) {
        nextOrder.push(order[j]);
        nextOrder.push(sum - order[j]);
      }
      order = nextOrder;
    }
    return order;
  };

  // POST: generate initial or subsequent Knockout round pairings automatically
  app.post('/api/tournaments/:id/generate-knockout-round', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const { shuffle } = req.body;
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const existingMatches = tournament.matches || [];
    
      // CASE 1: Initialize Round 1 Bracket
      if (existingMatches.length === 0) {
        const players = tournament.playersList || [];
        if (players.length < 2) {
          return res.status(400).json({ error: "At least 2 players are required to generate a bracket." });
        }

        let list = [...players];
        if (shuffle) {
          // Fisher-Yates Shuffle
          for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
          }
        } else {
          // Seeded by Rating
          list.sort((a, b) => (b.rating || 1500) - (a.rating || 1500));
        }

        // Bracket size is next power of 2 >= n (minimum 2)
        const n = list.length;
        let bracketSize = 2;
        while (bracketSize < n) {
          bracketSize *= 2;
        }

        const isDoubleElim = tournament.type === "Double Elimination";
        const totalRounds = Math.log2(bracketSize);
        const bracketOrder = getKnockoutSeedOrder(bracketSize);
        const newMatches = [];
        const matchCount = bracketSize / 2;

        // 1. Generate Round 1 matches
        const round1Matches = [];
        for (let i = 0; i < matchCount; i++) {
          const seedA = bracketOrder[i * 2];
          const seedB = bracketOrder[i * 2 + 1];
          const playerA = seedA <= n ? list[seedA - 1].name : "BYE";
          const playerB = seedB <= n ? list[seedB - 1].name : "BYE";

          let result = "Pending";
          if (playerA === "BYE" && playerB !== "BYE") {
            result = "0-1"; // Automatic bye win for Black
          } else if (playerB === "BYE" && playerA !== "BYE") {
            result = "1-0"; // Automatic bye win for White
          }

          const mObj = {
            round: 1,
            white: playerA,
            black: playerB,
            bracket: isDoubleElim ? "upper" : undefined,
            result: result
          };
          round1Matches.push(mObj);
        }
        newMatches.push(...round1Matches);

        // 2. Pre-generate all subsequent rounds (Round 2 through Finals) for Single Elimination
        // so the complete Challonge elimination tree is immediately visible from the start!
        if (!isDoubleElim && totalRounds > 1) {
          let prevMatches = round1Matches;
          for (let r = 2; r <= totalRounds; r++) {
            const currCount = prevMatches.length / 2;
            const currMatches = [];
            for (let i = 0; i < currCount; i++) {
              const feeder1 = prevMatches[i * 2];
              const feeder2 = prevMatches[i * 2 + 1];

              const feeder1Winner = getMatchWinner(feeder1.result, feeder1.white, feeder1.black);
              const feeder2Winner = getMatchWinner(feeder2.result, feeder2.white, feeder2.black);

              const whiteName = (feeder1Winner && feeder1Winner !== "BYE") 
                ? feeder1Winner 
                : `Winner of R${r - 1}-M${i * 2 + 1}`;
            
              const blackName = (feeder2Winner && feeder2Winner !== "BYE") 
                ? feeder2Winner 
                : `Winner of R${r - 1}-M${i * 2 + 2}`;

              currMatches.push({
                round: r,
                white: whiteName,
                black: blackName,
                bracket: "upper",
                result: "Pending"
              });
            }
            newMatches.push(...currMatches);
            prevMatches = currMatches;
          }
        }

        tournament.matches.push(...newMatches);
        await tournament.save();

        // 🔔 Automated knockout pairing alerts
        notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Knockout pairing alert error:', e.message));

        return res.json({ message: "Knockout tournament tree generated successfully!" });
      }

      // CASE 2: Advance to Next Round (Round 2, 3, etc.)
      // For single elimination, if the tree was already pre-generated, verify feeder progression
      if (tournament.type !== "Double Elimination") {
        const allM = tournament.matches || [];
        const uMax = allM.reduce((max, m) => Math.max(max, m.round || 1), 0);
        const uLast = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === uMax);
      
        if (uLast.length === 1 && uLast[0].result && uLast[0].result !== "Pending") {
          const finalWinner = getMatchWinner(uLast[0].result, uLast[0].white, uLast[0].black);
          if (finalWinner && tournament.winner !== finalWinner) {
            tournament.winner = finalWinner;
            tournament.status = "Completed";
            await tournament.save();
          }
          return res.status(400).json({ error: "The tournament is already completed! The Grand Finals match is finished.", winner: finalWinner });
        }

        // If matches exist across multiple rounds, check if all pending feeder slots can be refreshed
        let updatedCount = 0;
        for (let r = 1; r < uMax; r++) {
          const currRMatches = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === r);
          const nextRMatches = allM.filter(m => (!m.bracket || m.bracket === "upper") && m.round === r + 1);

          currRMatches.forEach((m, mIdx) => {
            if (m.result && m.result !== "Pending") {
              const winner = getMatchWinner(m.result, m.white, m.black);
              const targetIdx = Math.floor(mIdx / 2);
              const targetMatch = nextRMatches[targetIdx];
              if (targetMatch && winner && winner !== "BYE") {
                if (mIdx % 2 === 0 && targetMatch.white !== winner) {
                  targetMatch.white = winner;
                  updatedCount++;
                } else if (mIdx % 2 === 1 && targetMatch.black !== winner) {
                  targetMatch.black = winner;
                  updatedCount++;
                }
              }
            }
          });
        }

        if (updatedCount > 0) {
          await tournament.save();
          return res.json({ message: "Tournament bracket matchups updated successfully!" });
        }

        const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
        if (pendingMatches.length > 0) {
          return res.status(400).json({ 
            error: `Cannot advance further. There are still ${pendingMatches.length} pending match(es) waiting to be scored.` 
          });
        }
        return res.json({ message: "Tournament bracket tree is fully generated and up to date!" });
      }

      // Check if any existing matches are still Pending
      const pendingMatches = existingMatches.filter(m => !m.result || m.result === "Pending");
      if (pendingMatches.length > 0) {
        return res.status(400).json({ 
          error: `Cannot generate next round. There are still ${pendingMatches.length} pending match(es) in the current round.` 
        });
      }

      const isDoubleElim = tournament.type === "Double Elimination";
      const newMatches = [];

      const upperMatches = existingMatches.filter(m => !m.bracket || m.bracket === "upper");
      const lowerMatches = existingMatches.filter(m => m.bracket === "lower");
      const gfMatches = existingMatches.filter(m => m.bracket === "grand_finals");
      const gfrMatches = existingMatches.filter(m => m.bracket === "grand_finals_reset");

      const uMax = upperMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);
      const lMax = lowerMatches.reduce((max, m) => Math.max(max, m.round || 1), 0);

      const uLast = upperMatches.filter(m => m.round === uMax);
      const lLast = lowerMatches.filter(m => m.round === lMax);

      const getWinners = (matches) => matches.map(m => getMatchWinner(m.result, m.white, m.black) || m.white);
      const getLosers = (matches) => matches.map(m => getMatchLoser(m.result, m.white, m.black) || m.black);

      // Handle Grand Finals completion
      if (isDoubleElim && gfMatches.length > 0) {
         if (gfrMatches.length > 0) {
           return res.status(400).json({ error: "The tournament is fully completed! Grand Finals Reset is finished." });
         }
         const gf = gfMatches[0];
         // Did the lower bracket winner (black) win?
         if (getMatchWinner(gf.result, gf.white, gf.black) === gf.black) {
           newMatches.push({ round: 1, white: gf.white, black: gf.black, bracket: "grand_finals_reset", result: "Pending" });
           tournament.matches.push(...newMatches);
           await tournament.save();
           return res.json({ message: "Grand Finals Reset generated!" });
         } else {
           return res.status(400).json({ error: "The tournament is fully completed! Upper Bracket Champion won the Grand Finals." });
         }
      }

      if (!isDoubleElim && uLast.length === 1) {
         const finalWinner = getWinners(uLast)[0];
         if (finalWinner && tournament.winner !== finalWinner) {
           tournament.winner = finalWinner;
           tournament.status = "Completed";
           await tournament.save();
         }
         return res.status(400).json({ error: "The tournament is already completed! The Grand Finals match is finished.", winner: finalWinner });
      }

      // Double Elim: Are we ready for Grand Finals?
      // Upper must have 1 winner. Lower must have 1 winner AND have played the max possible rounds.
      const expectedMaxLowerRounds = Math.max(1, 2 * uMax - 2);
      if (isDoubleElim && uLast.length === 1 && lMax === expectedMaxLowerRounds && lLast.length === 1) {
         const upperWinner = getWinners(uLast)[0];
         const lowerWinner = getWinners(lLast)[0];
         newMatches.push({ round: 1, white: upperWinner, black: lowerWinner, bracket: "grand_finals", result: "Pending" });
         tournament.matches.push(...newMatches);
         await tournament.save();
         return res.json({ message: "Grand Finals generated!" });
      }

      // Otherwise, advance brackets
      let generatedSomething = false;

      // Advance Upper Bracket
      if (uLast.length > 1) {
        const uWinners = getWinners(uLast);
        const nextU = uMax + 1;
        const wCount = uWinners.length;
        const halfW = Math.floor(wCount / 2);
        for (let i = 0; i < halfW; i++) {
          newMatches.push({ 
            round: nextU, 
            white: uWinners[i * 2], 
            black: uWinners[i * 2 + 1], 
            bracket: isDoubleElim ? "upper" : undefined, 
            result: "Pending" 
          });
        }
        if (wCount % 2 !== 0) {
          newMatches.push({ 
            round: nextU, 
            white: uWinners[wCount - 1], 
            black: "BYE", 
            bracket: isDoubleElim ? "upper" : undefined, 
            result: "1-0" 
          });
        }
        generatedSomething = true;
      }

      // Advance Lower Bracket (Double Elim only)
      if (isDoubleElim) {
        const nextL = lMax + 1;
      
        // Determine if nextL requires upper bracket losers
        let dropInUpperRound = null;
        if (nextL === 1) {
          dropInUpperRound = 1;
        } else if (nextL % 2 === 0) {
          dropInUpperRound = (nextL + 2) / 2;
        }

        if (dropInUpperRound) {
          // Drop-in round: Lower bracket survivors vs Upper bracket losers
          // Make sure Upper round `dropInUpperRound` is completed!
          if (uMax >= dropInUpperRound) {
             const dropMatches = upperMatches.filter(m => m.round === dropInUpperRound);
             const drops = getLosers(dropMatches).filter(p => p !== "BYE"); // ignore byes
             const survivors = lMax > 0 ? getWinners(lLast) : [];
           
             let pool = nextL === 1 ? drops : [...survivors, ...drops];
           
             if (pool.length > 0) {
               const half = Math.floor(pool.length / 2);
               for (let i = 0; i < half; i++) {
                 newMatches.push({ round: nextL, white: pool[i], black: pool[pool.length - 1 - i], bracket: "lower", result: "Pending" });
               }
               if (pool.length % 2 !== 0) {
                 newMatches.push({ round: nextL, white: pool[half], black: "BYE", bracket: "lower", result: "1-0" });
               }
               generatedSomething = true;
             }
          }
        } else {
          // Normal lower round: survivors play each other
          if (lMax > 0 && lLast.length > 1) { 
             const survivors = getWinners(lLast);
             const half = Math.floor(survivors.length / 2);
             for (let i = 0; i < half; i++) {
               newMatches.push({ round: nextL, white: survivors[i * 2], black: survivors[i * 2 + 1], bracket: "lower", result: "Pending" });
             }
             if (survivors.length % 2 !== 0) {
               newMatches.push({ round: nextL, white: survivors[survivors.length - 1], black: "BYE", bracket: "lower", result: "1-0" });
             }
             generatedSomething = true;
          }
        }
      }

      if (!generatedSomething) {
         return res.status(400).json({ error: "Cannot generate matches at this time. Wait for more matches to finish." });
      }

      tournament.matches.push(...newMatches);
      await tournament.save();

      // 🔔 Automated knockout pairing alerts
      notifyTournamentPairings(tournament, newMatches).catch(e => console.warn('Knockout pairing alert error:', e.message));

      return res.json({ message: "Next Knockout round(s) generated successfully!" });
    } catch (error) {
      res.status(500).json({ error: 'Server error generating next Knockout round' });
    }
  });

  // DELETE: rollback the last generated round of matches (Swiss or Knockout)
  app.delete('/api/tournaments/:id/rounds/last', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const matches = tournament.matches || [];
      if (matches.length === 0) {
        return res.status(400).json({ error: "No rounds to rollback." });
      }

      // Find highest round number
      const maxRound = matches.reduce((max, m) => Math.max(max, m.round || 1), 0);

      // Remove all matches belonging to the highest round
      const removedMatchIds = matches
        .filter(match => Number(match.round) === maxRound)
        .map(match => String(match._id));
      tournament.matches = matches.filter(m => m.round !== maxRound);
      tournament.predictionEmailNoticeKeys = (tournament.predictionEmailNoticeKeys || [])
        .filter(key => !String(key).startsWith(`${maxRound}:`));
      await tournament.save();
      if (removedMatchIds.length > 0) {
        await TournamentPrediction.deleteMany({
          tournamentId: tournament._id,
          matchId: { $in: removedMatchIds }
        });
      }

      res.json({ message: `Successfully rolled back Round ${maxRound}!` });
    } catch (error) {
      res.status(500).json({ error: 'Server error rolling back round' });
    }
  });

  // DELETE: remove a player from the tournament
  app.delete('/api/tournaments/:id/players/:playerName', requireCapability('tournament.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });

      const normalizePlayerKey = (val) => String(val || "").replace(/\s+/g, " ").trim().toLowerCase();
      // Express already decodes path params, but accept the raw form too so a still-encoded
      // name (or one containing a literal %) can never silently mismatch.
      const targetNames = new Set();
      [req.params.playerName || "", req.query.name || ""].forEach((raw) => {
        targetNames.add(normalizePlayerKey(raw));
        try {
          targetNames.add(normalizePlayerKey(decodeURIComponent(raw)));
        } catch (e) {
          // Malformed percent-encoding: the raw form is already registered above.
        }
      });
      const target = req.params.playerName || "";
      const isTargetName = (val) => targetNames.has(normalizePlayerKey(val)) || namesMatch(val, target);

      // 1. Remove from playersList (case-insensitive, whitespace-normalized)
      const initialPlayersList = tournament.playersList || [];
      const initialPlayersListLen = initialPlayersList.length;
      tournament.playersList = initialPlayersList.filter(
        p => !isTargetName(typeof p === 'string' ? p : p?.name)
      );
      const removedPlayerRows = initialPlayersListLen - tournament.playersList.length;

      // 2. Remove from registrations (case-insensitive by name or email)
      const initialRegistrationsLen = (tournament.registrations || []).length;
      tournament.registrations = (tournament.registrations || []).filter(
        r => !isTargetName(r?.name) && !isTargetName(r?.email)
      );
      const removedRegistrationRows = initialRegistrationsLen - tournament.registrations.length;

      // Never report a removal that did not happen: this used to answer "Successfully
      // removed player ..." even when the filters above matched nothing.
      if (removedPlayerRows === 0 && removedRegistrationRows === 0) {
        // Report the stored name instead of leaving the admin to guess why nothing matched.
        // Staff-only: this route already requires tournament staff.
        const roster = (initialPlayersList || []).map((p) => (typeof p === 'string' ? p : p?.name));
        const closest = findClosestName(roster, req.params.playerName);
        return res.status(404).json({
          error: 'No player matching "' + req.params.playerName + '" is registered in this tournament.'
            + (closest ? ' The saved name is "' + closest + '". Reload and try again.' : ' The list may be out of date — reload and try again.'),
          closestMatch: closest,
          requestedName: req.params.playerName,
          rosterNames: roster
        });
      }

      // Remember who was removed. The GET below rebuilds roster rows from registrations, so
      // this is what stops a removed player reappearing with a different name spelling.
      const removedDisplayNames = initialPlayersList
        .map(p => (typeof p === 'string' ? p : p?.name))
        .filter(name => name && isTargetName(name));
      const tombstones = [...new Set([...(tournament.removedPlayers || []), ...removedDisplayNames])];
      tournament.removedPlayers = tombstones;

      // 3. Keep player count in sync
      tournament.players = tournament.playersList.length;
    
    
      // 4. Clean up pending matches involving the removed player in the current round
      const matches = tournament.matches || [];
      const maxRound = matches.reduce((max, m) => Math.max(max, m.round || 1), 0);
      tournament.matches = matches.filter(m => {
        const isTargetWhite = isTargetName(m.white);
        const isTargetBlack = isTargetName(m.black);

        if (!isTargetWhite && !isTargetBlack) return true;

        // Keep past finished matches intact for tournament history and tiebreaks
        if (m.round < maxRound && m.result && m.result !== "Pending") {
          return true;
        }

        // If removed player had a BYE, discard that match
        if (isTargetWhite && m.black === "BYE") {
          return false;
        }

        // If it is a pending match in the current round, award forfeit win to attending opponent
        if (!m.result || m.result === "Pending") {
          if (isTargetWhite) {
            m.result = "0-1";
            return true;
          } else if (isTargetBlack) {
            m.result = "1-0";
            return true;
          }
        }

        return true;
      });

      // Clear server cache so frontend updates immediately. 'tournaments' was a dead key:
      // the tournaments list is cached as 'tournaments_all', so removals stayed on screen.
      clearCache('tournaments_all');
      clearCache('tournament_live');

      await tournament.save();
      res.json({ message: `Successfully removed player ${req.params.playerName}!`, data: tournament });
    } catch (error) {
      res.status(500).json({ error: 'Server error removing player' });
    }
  });

  // The Hall of Fame cards a finished knockout should have. The celebration card reads the
  // bracket live, but the Hall of Fame only holds what crowning wrote, and crowning never wrote
  // a knockout's third place. This plans the cards without writing anything, so an admin sees
  // exactly what is missing before pressing anything.
  const planPodiumCards = async (tournament) => {
    const podium = knockoutPodium(tournament);
    const cards = podiumCards(tournament, podium);
    const eventKey = `winner-tournament-${tournament._id}`;
    const planned = [];
    for (const card of cards) {
      // A place is recorded either as its own card or as an achievement on the person's card,
      // which is where the crowning path puts it when the person already has one.
      const existing = await ClubHistoryRecord.findOne({
        $or: [
          { stableId: card.stableId },
          { achievements: { $elemMatch: { eventKey, place: card.place } } }
        ]
      }).select('_id').lean();
      planned.push({ ...card, exists: Boolean(existing) });
    }
    return { podium, cards: planned };
  };

  app.get('/api/tournaments/:id/podium-cards', requireCapability('history.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      const plan = await planPodiumCards(tournament);
      return res.json({
        tournamentId: String(tournament._id),
        title: tournament.title,
        type: tournament.type,
        status: tournament.status,
        podium: plan.podium,
        cards: plan.cards,
        missing: plan.cards.filter((card) => !card.exists).length
      });
    } catch (error) {
      console.error('[Podium cards] Preview failed:', error.message);
      return res.status(500).json({ error: 'Could not read the podium cards.' });
    }
  });

  app.post('/api/tournaments/:id/podium-cards', requireCapability('history.manage'), async (req, res) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      const plan = await planPodiumCards(tournament);
      const written = [];
      for (const card of plan.cards) {
        if (card.exists) continue;
        // Same writer the crowning path uses: it upserts on the stableId, honours a card an
        // admin deleted on purpose, and merges into the person's own card when they have one.
        const saved = await syncChampionClubHistoryRecord({
          stableId: card.stableId,
          championName: card.name,
          role: card.role,
          desc: card.desc,
          trophies: card.trophies,
          eventLabel: card.eventLabel,
          category: card.category,
          place: card.place
        });
        if (saved) written.push({ stableId: card.stableId, name: card.name, place: card.place, role: card.role });
      }
      return res.json({
        tournamentId: String(tournament._id),
        written,
        alreadyRecorded: plan.cards.filter((card) => card.exists).length
      });
    } catch (error) {
      console.error('[Podium cards] Write failed:', error.message);
      return res.status(500).json({ error: 'Could not write the podium cards.' });
    }
  });
}




module.exports = { registerTournamentAdminRoutes, registerTournamentMatchRoutes, registerTournamentWriteRoutes };
