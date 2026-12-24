const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_TEAMS, teamCapacity, teamOfMember, createTeam, requestToJoin, canDecideRequest, approveRequest, rosterReady
} = require('./teamRegistration');

const settings = { boardsPerTeam: 3, substitutesAllowed: false, maxSubstitutes: 2 };

test('capacity is three starters and no substitutes by default, at most two when allowed', () => {
  assert.deepEqual(teamCapacity(settings), { starters: 3, substitutes: 0 });
  assert.deepEqual(teamCapacity({ ...settings, substitutesAllowed: true }), { starters: 3, substitutes: 2 });
  assert.deepEqual(teamCapacity({ ...settings, substitutesAllowed: true, maxSubstitutes: 9 }), { starters: 3, substitutes: 2 });
});

test('a member creates a team and becomes its captain, and cannot join a second team', () => {
  const created = createTeam({ teams: [], name: 'Giza Gambiteers', captainEmail: 'omar@x.edu', captainName: 'Omar', teamSettings: settings });
  assert.equal(created.ok, true);
  assert.equal(created.team.captainEmail, 'omar@x.edu');
  assert.equal(created.team.members.length, 1);

  const teams = [created.team];
  const again = createTeam({ teams, name: 'Another Team', captainEmail: 'omar@x.edu', captainName: 'Omar', teamSettings: settings });
  assert.equal(again.ok, false);
  assert.match(again.reason, /one team only/i);
  assert.equal(teamOfMember(teams, 'omar@x.edu').name, 'Giza Gambiteers');
});

test('team names are required, unique and short', () => {
  const teams = [{ name: 'Giza Gambiteers', captainEmail: 'a@x.edu', members: [] }];
  assert.equal(createTeam({ teams, name: '  ', captainEmail: 'b@x.edu', teamSettings: settings }).ok, false);
  assert.equal(createTeam({ teams, name: 'giza gambiteers', captainEmail: 'b@x.edu', teamSettings: settings }).ok, false);
  assert.equal(createTeam({ teams, name: 'x'.repeat(41), captainEmail: 'b@x.edu', teamSettings: settings }).ok, false);
  assert.equal(createTeam({ teams, name: 'Nile Knights', captainEmail: 'b@x.edu', teamSettings: settings }).ok, true);
});

test('the tournament is capped at sixteen teams, and closed registration stops new ones', () => {
  const full = Array.from({ length: MAX_TEAMS }, (_, index) => ({ name: `Team ${index + 1}`, captainEmail: `c${index}@x.edu`, members: [] }));
  assert.equal(createTeam({ teams: full, name: 'Late Team', captainEmail: 'late@x.edu', teamSettings: settings }).ok, false);
  assert.equal(createTeam({ teams: [], name: 'Early Team', captainEmail: 'e@x.edu', teamSettings: settings, registrationOpen: false }).ok, false);
});

test('joining a team is a request the captain decides, and a full team refuses it', () => {
  const team = {
    name: 'Giza Gambiteers', captainEmail: 'omar@x.edu',
    members: [{ email: 'omar@x.edu', name: 'Omar', substitute: false }, { email: 'a@x.edu', name: 'A', substitute: false }, { email: 'b@x.edu', name: 'B', substitute: false }],
    requests: []
  };
  const refused = requestToJoin({ team, memberEmail: 'c@x.edu', memberName: 'C', teamSettings: settings, teams: [team] });
  assert.equal(refused.ok, false);

  const withSubs = requestToJoin({ team, memberEmail: 'c@x.edu', memberName: 'C', teamSettings: { ...settings, substitutesAllowed: true }, teams: [team] });
  assert.equal(withSubs.ok, true);

  const twice = requestToJoin({ team: { ...team, requests: [withSubs.request] }, memberEmail: 'c@x.edu', memberName: 'C', teamSettings: { ...settings, substitutesAllowed: true }, teams: [team] });
  assert.equal(twice.ok, false);

  assert.equal(canDecideRequest({ team, actorEmail: 'omar@x.edu' }), true);
  assert.equal(canDecideRequest({ team, actorEmail: 'c@x.edu' }), false);
  assert.equal(canDecideRequest({ team, actorEmail: 'admin@x.edu', isAdmin: true }), true);
});

test('an approved request fills the starters first, then a substitute place', () => {
  const team = { name: 'T', captainEmail: 'a@x.edu', members: [{ email: 'a@x.edu', name: 'A', substitute: false }, { email: 'b@x.edu', name: 'B', substitute: false }], requests: [] };
  const asStarter = approveRequest({ team, request: { email: 'c@x.edu', name: 'C' }, teamSettings: settings });
  assert.equal(asStarter.ok, true);
  assert.equal(asStarter.member.substitute, false);

  const full = { ...team, members: [...team.members, { email: 'c@x.edu', name: 'C', substitute: false }] };
  const noRoom = approveRequest({ team: full, request: { email: 'd@x.edu', name: 'D' }, teamSettings: settings });
  assert.equal(noRoom.ok, false);
  const asSub = approveRequest({ team: full, request: { email: 'd@x.edu', name: 'D' }, teamSettings: { ...settings, substitutesAllowed: true } });
  assert.equal(asSub.ok, true);
  assert.equal(asSub.member.substitute, true);
});

test('a roster is ready when the starters are filled', () => {
  assert.equal(rosterReady({ members: [{ substitute: false }, { substitute: false }] }, settings), false);
  assert.equal(rosterReady({ members: [{ substitute: false }, { substitute: false }, { substitute: false }] }, settings), true);
});
