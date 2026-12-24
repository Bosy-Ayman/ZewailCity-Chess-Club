// Team Swiss registration: members create teams, ask to join one, and the captain or the
// club admin decides. The rules live in ../teamRegistration and are tested there; this file
// owns storage on the tournament document.
//
// A team is a row inside the tournament (teams[]), never a separate collection, and nothing
// here runs for an individual event: every route refuses a tournament that is not a team
// event.

const {
  createTeam, requestToJoin, canDecideRequest, approveRequest, MAX_TEAMS
} = require('../teamRegistration');
const { isTeamSwiss } = require('../teamSwiss');
const { capabilitiesForUser, hasCapability } = require('../capabilities');

function registerTeamRegistrationRoutes(app, deps) {
  const { Tournament, User, getVerifiedRequestUser, isMockId, getMockTournament, clearCache } = deps;

  const loadTournament = async (id) => (isMockId(id) ? getMockTournament(id) : Tournament.findById(id));

  const requireMember = async (req, res) => {
    const user = await getVerifiedRequestUser(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in to take part in a team tournament.' });
      return null;
    }
    return user;
  };

  const isAdmin = (user) => hasCapability(capabilitiesForUser(user), 'tournament.manage');

  const registrationOpen = (tournament) => (
    String(tournament.status || '').toLowerCase() === 'upcoming'
    && !(Array.isArray(tournament.matches) && tournament.matches.length)
  );

  const findTeam = (tournament, name) => (tournament.teams || []).find((team) => (
    String(team.name || '').trim().toLowerCase() === String(name || '').trim().toLowerCase()
  ));

  const ratingFor = (user) => (
    Number(user?.chessComRating) || Number(user?.fideRating) || Number(user?.lichessRating) || Number(user?.rating) || 0
  );

  // Create a team. The member who creates it is its captain.
  app.post('/api/tournaments/:id/teams', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const tournament = await loadTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isTeamSwiss(tournament)) return res.status(400).json({ error: 'This is not a team event.' });

      const result = createTeam({
        teams: tournament.teams || [],
        name: req.body?.name,
        captainEmail: user.email,
        captainName: user.name,
        teamSettings: tournament.teamSettings,
        registrationOpen: registrationOpen(tournament)
      });
      if (!result.ok) return res.status(400).json({ error: result.reason });

      const team = { ...result.team, members: [{ ...result.team.members[0], rating: ratingFor(user) }] };
      const nextTeams = [...(tournament.teams || []), team];
      // Two members can press Create at the same moment; the second one must not make a 17th.
      if (nextTeams.length > MAX_TEAMS) {
        return res.status(400).json({ error: `This tournament is full: the maximum is ${MAX_TEAMS} teams.` });
      }
      tournament.teams = nextTeams;
      await tournament.save();
      clearCache('tournaments_all');
      res.status(201).json({ message: `${team.name} created. You are its captain.`, team });
    } catch (error) {
      console.error('Create team error:', error);
      res.status(500).json({ error: 'Could not create that team.' });
    }
  });

  // Ask to join a team.
  app.post('/api/tournaments/:id/teams/:teamName/join', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const tournament = await loadTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isTeamSwiss(tournament)) return res.status(400).json({ error: 'This is not a team event.' });
      if (!registrationOpen(tournament)) return res.status(400).json({ error: 'Registration is closed for this tournament.' });
      const team = findTeam(tournament, req.params.teamName);
      if (!team) return res.status(404).json({ error: 'That team was not found.' });

      const result = requestToJoin({
        team,
        memberEmail: user.email,
        memberName: user.name,
        memberId: String(user._id || ''),
        rating: ratingFor(user),
        teamSettings: tournament.teamSettings,
        teams: tournament.teams
      });
      if (!result.ok) return res.status(400).json({ error: result.reason });

      team.requests = [...(team.requests || []), result.request];
      await tournament.save();
      clearCache('tournaments_all');
      res.json({ message: `Asked to join ${team.name}. The captain decides.`, team });
    } catch (error) {
      console.error('Join team error:', error);
      res.status(500).json({ error: 'Could not ask to join that team.' });
    }
  });

  // The captain, or the club admin, approves or rejects a request.
  app.post('/api/tournaments/:id/teams/:teamName/requests/:email/:decision', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const decision = String(req.params.decision || '').toLowerCase();
      if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Decide with approve or reject.' });
      const tournament = await loadTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isTeamSwiss(tournament)) return res.status(400).json({ error: 'This is not a team event.' });
      const team = findTeam(tournament, req.params.teamName);
      if (!team) return res.status(404).json({ error: 'That team was not found.' });
      if (!canDecideRequest({ team, actorEmail: user.email, isAdmin: isAdmin(user) })) {
        return res.status(403).json({ error: 'Only the captain or the club admin can decide that.' });
      }
      const wanted = String(req.params.email || '').trim().toLowerCase();
      const request = (team.requests || []).find((entry) => String(entry.email || '').toLowerCase() === wanted);
      if (!request) return res.status(404).json({ error: 'That request was not found.' });

      if (decision === 'reject') {
        team.requests = (team.requests || []).filter((entry) => String(entry.email || '').toLowerCase() !== wanted);
        await tournament.save();
        clearCache('tournaments_all');
        return res.json({ message: `Request from ${request.name || wanted} rejected.`, team });
      }

      const approved = approveRequest({ team, request, teamSettings: tournament.teamSettings });
      if (!approved.ok) return res.status(400).json({ error: approved.reason });
      team.members = [...(team.members || []), approved.member];
      team.requests = (team.requests || []).filter((entry) => String(entry.email || '').toLowerCase() !== wanted);
      await tournament.save();
      clearCache('tournaments_all');
      res.json({ message: `${approved.member.name || wanted} joined ${team.name}.`, team });
    } catch (error) {
      console.error('Decide team request error:', error);
      res.status(500).json({ error: 'Could not record that decision.' });
    }
  });

  // A member leaves a team; the captain or the admin can remove someone.
  app.delete('/api/tournaments/:id/teams/:teamName/members/:email', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const tournament = await loadTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isTeamSwiss(tournament)) return res.status(400).json({ error: 'This is not a team event.' });
      const team = findTeam(tournament, req.params.teamName);
      if (!team) return res.status(404).json({ error: 'That team was not found.' });

      const target = String(req.params.email || '').trim().toLowerCase();
      const isSelf = String(user.email || '').toLowerCase() === target;
      const mayRemove = isSelf || canDecideRequest({ team, actorEmail: user.email, isAdmin: isAdmin(user) });
      if (!mayRemove) return res.status(403).json({ error: 'Only the captain or the club admin can remove that member.' });

      const remaining = (team.members || []).filter((member) => String(member.email || '').toLowerCase() !== target);
      if (remaining.length === (team.members || []).length) return res.status(404).json({ error: 'That member is not on the team.' });
      if (!remaining.length) {
        tournament.teams = (tournament.teams || []).filter((entry) => entry !== team);
        await tournament.save();
        clearCache('tournaments_all');
        return res.json({ message: `${team.name} is empty and has been removed.`, removedTeam: true });
      }
      team.members = remaining;
      if (String(team.captainEmail || '').toLowerCase() === target) {
        team.captainEmail = remaining[0].email;
        team.captainName = remaining[0].name;
      }
      await tournament.save();
      clearCache('tournaments_all');
      res.json({ message: 'Member removed from the team.', team });
    } catch (error) {
      console.error('Remove team member error:', error);
      res.status(500).json({ error: 'Could not remove that member.' });
    }
  });

  // Rename a team: the captain or the club admin.
  app.patch('/api/tournaments/:id/teams/:teamName', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const tournament = await loadTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isTeamSwiss(tournament)) return res.status(400).json({ error: 'This is not a team event.' });
      const team = findTeam(tournament, req.params.teamName);
      if (!team) return res.status(404).json({ error: 'That team was not found.' });
      if (!canDecideRequest({ team, actorEmail: user.email, isAdmin: isAdmin(user) })) {
        return res.status(403).json({ error: 'Only the captain or the club admin can rename that team.' });
      }
      const { validateTeamName } = require('../teamRegistration');
      const named = validateTeamName(tournament.teams || [], req.body?.name, team.name);
      if (!named.ok) return res.status(400).json({ error: named.reason });
      team.name = named.name;
      await tournament.save();
      clearCache('tournaments_all');
      res.json({ message: `Team renamed to ${team.name}.`, team });
    } catch (error) {
      console.error('Rename team error:', error);
      res.status(500).json({ error: 'Could not rename that team.' });
    }
  });
}

module.exports = { registerTeamRegistrationRoutes, MAX_TEAMS };
