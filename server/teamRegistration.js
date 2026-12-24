// Team registration: members create teams and join them, and the captain or the club admin
// decides. The rules are here so they can be tested without a database; the routes in
// ../routes/teamRegistrationRoutes.js own storage.
//
// The club's regulations (Art. 3, 5, 6):
//   - teams are created by members, and the creator is the captain;
//   - a player belongs to one team only, and plays for one team only in a tournament;
//   - a team needs three players on its roster when registration closes;
//   - substitutes are allowed only if the announcement says so, up to the number it states,
//     and the club default is none with a maximum of two per team;
//   - the field is 8 to 10 teams usually, and the maximum is 16 teams.

const MAX_TEAMS = 16;
const MAX_SUBSTITUTES = 2;
const STARTERS = 3;

const clean = (value) => String(value == null ? '' : value).trim();
const key = (value) => clean(value).toLowerCase();

const teamCapacity = (teamSettings = {}) => ({
  starters: Math.max(1, Number(teamSettings.boardsPerTeam) || STARTERS),
  substitutes: teamSettings.substitutesAllowed === true
    ? Math.min(MAX_SUBSTITUTES, Math.max(0, Number(teamSettings.maxSubstitutes) || 0) || MAX_SUBSTITUTES)
    : 0
});

const rosterOf = (team) => (Array.isArray(team?.members) ? team.members : []);
const startersOn = (team) => rosterOf(team).filter((member) => !member.substitute);
const substitutesOn = (team) => rosterOf(team).filter((member) => member.substitute);

// A member is in at most one team in the tournament.
const teamOfMember = (teams, email) => (teams || []).find((team) => (
  key(team.captainEmail) === key(email) || rosterOf(team).some((member) => key(member.email) === key(email))
)) || null;

const validateTeamName = (teams, name, ignoreTeamName = '') => {
  const value = clean(name);
  if (!value) return { ok: false, reason: 'A team needs a name.' };
  if (value.length > 40) return { ok: false, reason: 'A team name can be up to 40 characters.' };
  const taken = (teams || []).some((team) => key(team.name) === key(value) && key(team.name) !== key(ignoreTeamName));
  if (taken) return { ok: false, reason: 'That team name is already taken.' };
  return { ok: true, name: value };
};

const createTeam = ({ teams, name, captainEmail, captainName, teamSettings, registrationOpen = true }) => {
  const list = Array.isArray(teams) ? teams : [];
  if (!registrationOpen) return { ok: false, reason: 'Registration is closed for this tournament.' };
  if (list.length >= MAX_TEAMS) return { ok: false, reason: `This tournament is full: the maximum is ${MAX_TEAMS} teams.` };
  const email = key(captainEmail);
  if (!email) return { ok: false, reason: 'Sign in to create a team.' };
  const existing = teamOfMember(list, email);
  if (existing) return { ok: false, reason: `You are already in ${existing.name}. A player plays for one team only.` };
  const named = validateTeamName(list, name);
  if (!named.ok) return named;
  return {
    ok: true,
    team: {
      name: named.name,
      captainEmail: email,
      captainName: clean(captainName),
      members: [{ email, name: clean(captainName), memberId: '', rating: 0, board: 0, substitute: false }],
      requests: []
    }
  };
};

// Asking to join a team: the captain approves, and the admin may approve too.
const requestToJoin = ({ team, memberEmail, memberName, memberId = '', rating = 0, teamSettings, teams }) => {
  if (!team) return { ok: false, reason: 'That team was not found.' };
  const email = key(memberEmail);
  if (!email) return { ok: false, reason: 'Sign in to join a team.' };
  const alreadyIn = teamOfMember(teams || [team], email);
  if (alreadyIn) return { ok: false, reason: `You are already in ${alreadyIn.name}. A player plays for one team only.` };
  const capacity = teamCapacity(teamSettings);
  const starters = startersOn(team).length;
  const substitutes = substitutesOn(team).length;
  if (starters >= capacity.starters && substitutes >= capacity.substitutes) {
    return { ok: false, reason: `That team is full: ${capacity.starters} players${capacity.substitutes ? ` and ${capacity.substitutes} substitutes` : ""}.` };
  }
  const pending = Array.isArray(team.requests) ? team.requests : [];
  if (pending.some((request) => key(request.email) === email)) {
    return { ok: false, reason: 'You have already asked to join this team.' };
  }
  return {
    ok: true,
    request: { email, name: clean(memberName), memberId, rating: Number(rating) || 0, requestedAt: new Date().toISOString() }
  };
};

const canDecideRequest = ({ team, actorEmail, isAdmin = false }) => {
  if (!team) return false;
  if (isAdmin) return true;
  return key(team.captainEmail) === key(actorEmail);
};

// Approving a request puts the member on the roster: starters up to the board count, then
// substitutes if the announcement allows them.
const approveRequest = ({ team, request, teamSettings }) => {
  if (!team || !request) return { ok: false, reason: 'That request was not found.' };
  const capacity = teamCapacity(teamSettings);
  const starters = startersOn(team).length;
  const substitutes = substitutesOn(team).length;
  const asSubstitute = starters >= capacity.starters;
  if (asSubstitute && substitutes >= capacity.substitutes) {
    return { ok: false, reason: `That team is full: ${capacity.starters} players${capacity.substitutes ? ` and ${capacity.substitutes} substitutes` : ""}.` };
  }
  return {
    ok: true,
    member: {
      email: key(request.email),
      name: clean(request.name),
      memberId: clean(request.memberId),
      rating: Number(request.rating) || 0,
      board: 0,
      substitute: asSubstitute
    }
  };
};

const rosterReady = (team, teamSettings) => startersOn(team).length >= teamCapacity(teamSettings).starters;

module.exports = {
  MAX_TEAMS,
  MAX_SUBSTITUTES,
  teamCapacity,
  teamOfMember,
  validateTeamName,
  createTeam,
  requestToJoin,
  canDecideRequest,
  approveRequest,
  rosterReady
};
