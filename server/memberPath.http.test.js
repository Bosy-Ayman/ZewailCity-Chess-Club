// A signed-in member and a signed-in organizer get past the gate and into the handler.
//
// The smoke net only proves a stranger is refused, so a handler that throws on a real
// session (a helper that was not injected when the route moved into its own module) still
// passes it. This file calls each moved write route with a member or staff session and
// requires the handler's own answer: a validation status, a refusal it owns, or success.
// A 500 means the handler broke, and a 401/403 on a route that should admit the session
// means a gate moved.
//
// The database is stubbed, so nothing is written anywhere.

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const app = require('./httpTestApp');

const User = mongoose.model('User');
const Tournament = mongoose.model('Tournament');
const Notification = mongoose.model('Notification');
const CommunityPost = mongoose.model('CommunityPost');
const Announcement = mongoose.model('Announcement');
const BroadcastLog = mongoose.model('BroadcastLog');
const TournamentPrediction = mongoose.model('TournamentPrediction');

const MEMBER_ID = '507f1f77bcf86cd799439011';
const OTHER_ID = '507f1f77bcf86cd799439012';
const TOURNAMENT_ID = '507f1f77bcf86cd799439013';
const MATCH_ID = '507f1f77bcf86cd799439014';
const ROW_ID = '507f1f77bcf86cd799439015';
const MEMBER_EMAIL = 'member@zc.test';

const memberRecord = () => ({
  _id: MEMBER_ID,
  email: MEMBER_EMAIL,
  name: 'Fixture Member',
  role: 'member',
  clubRoles: [],
  cheers: 0,
  xpPoints: 10,
  followers: [],
  following: [],
  availability: [],
  profileImage: '',
  fideRating: 0,
  chessComRating: 0,
  lichessRating: 0,
  chessComProfileLinked: true,
  bio: '',
  major: 'General',
  batch: '2026',
  favOpening: '',
  playstyle: '',
  verified: true
});

const staffRecord = () => ({
  _id: OTHER_ID,
  email: 'organizer@zc.test',
  name: 'Fixture Organizer',
  role: 'member_oc',
  clubRoles: [{ department: 'Tournament Organizing Committee', position: 'Member' }]
});

const EXEC_ID = '507f1f77bcf86cd799439016';
const execRecord = () => ({
  _id: EXEC_ID,
  email: 'president@zc.test',
  name: 'Fixture President',
  role: 'president',
  clubRoles: [{ department: 'Executive', position: 'President' }]
});

// A mongoose query is awaitable and carries the chainable helpers the handlers use.
const query = (value) => {
  const q = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    populate: () => q,
    lean: async () => value,
    then: (ok, bad) => Promise.resolve(value).then(ok, bad),
    catch: (bad) => Promise.resolve(value).catch(bad)
  };
  return q;
};

const doc = (data) => ({
  ...data,
  toObject() { return { ...data }; },
  async save() { return this; }
});

let server;
let base;
let tournamentDoc = null;

const memberToken = () => jwt.sign(
  { userId: MEMBER_ID, email: MEMBER_EMAIL, role: 'member' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);
const staffToken = () => jwt.sign(
  { userId: OTHER_ID, email: 'organizer@zc.test', role: 'member_oc' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);
const execToken = () => jwt.sign(
  { userId: EXEC_ID, email: 'president@zc.test', role: 'president' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

test.before(async () => {
  // Every model the moved routes touch, answered from memory.
  const member = memberRecord();
  const staff = staffRecord();
  const exec = execRecord();
  const tournament = doc({
    _id: TOURNAMENT_ID,
    title: 'Fixture Swiss',
    type: 'Swiss',
    status: 'Ongoing',
    startDate: '2026-12-01',
    endDate: '2026-12-30',
    registrations: [],
    playersList: [{ name: 'Fixture Member', rating: 1200 }],
    players: 1,
    matches: [{ _id: MATCH_ID, round: 1, white: 'Fixture Member', black: 'Other Member', result: 'Pending' }]
  });
  tournamentDoc = tournament;
  const announcement = doc({
    _id: ROW_ID,
    slug: 'fixture',
    title: 'Fixture announcement',
    body: 'Body text',
    status: 'draft',
    published: false
  });

  // A post whose likes behave like the mongoose array the handler calls addToSet on.
  const likes = [];
  likes.addToSet = (value) => { if (!likes.includes(value)) likes.push(value); };
  const post = doc({ _id: ROW_ID, likes, authorEmail: MEMBER_EMAIL, authorName: 'Fixture Member', content: 'hi' });

  for (const [model, findOne] of [[User, member], [Tournament, tournament], [CommunityPost, post], [Announcement, announcement], [BroadcastLog, doc({ _id: ROW_ID, title: 'Fixture' })], [Notification, doc({ _id: ROW_ID })], [TournamentPrediction, doc({ _id: ROW_ID })], [mongoose.model('EmailSendLog'), null]]) {
    test.mock.method(model, 'findById', () => query(findOne || null));
    test.mock.method(model, 'findOne', () => query(findOne || null));
    test.mock.method(model, 'find', () => query(findOne ? [findOne] : []));
    test.mock.method(model, 'findByIdAndUpdate', () => query(findOne || null));
    test.mock.method(model, 'findOneAndUpdate', () => query(findOne || null));
    test.mock.method(model, 'findByIdAndDelete', async () => findOne || null);
    test.mock.method(model, 'create', async (body) => doc({ _id: ROW_ID, ...body }));
    test.mock.method(model, 'updateOne', async () => ({ acknowledged: true, modifiedCount: 1 }));
    test.mock.method(model, 'updateMany', async () => ({ acknowledged: true, modifiedCount: 1 }));
    test.mock.method(model, 'deleteOne', async () => ({ acknowledged: true, deletedCount: 1 }));
    test.mock.method(model, 'deleteMany', async () => ({ acknowledged: true, deletedCount: 0 }));
    test.mock.method(model, 'countDocuments', async () => 1);
    test.mock.method(model, 'exists', async () => null);
    test.mock.method(model, 'insertMany', async (rows) => (rows || []).map((row) => doc({ _id: ROW_ID, ...row })));
  }
  // The signed-in record has to match the token's email, or the route's own verification
  // refuses the request before the handler runs.
  test.mock.method(User, 'findById', (id) => {
    if (String(id) === OTHER_ID) return query(staff);
    if (String(id) === EXEC_ID) return query(exec);
    return query(member);
  });
  test.mock.method(User, 'find', () => query([member, staff, exec]));

  // new Tournament(...).save() on a document the create route builds itself.
  test.mock.method(Tournament.prototype, 'save', async function saveDoc() { return this; });

  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.close().catch(() => {});
});

// The routes share one fixture, and some of them clear the boards. Put the arena back before
// every route so each test starts from the same state.
test.beforeEach(() => {
  if (!tournamentDoc) return;
  const matches = [{ _id: MATCH_ID, round: 1, white: 'Fixture Member', black: 'Other Member', result: 'Pending' }];
  // mongoose DocumentArrays expose .id(); the match handlers call it directly.
  matches.id = (id) => matches.find((m) => String(m._id) === String(id));
  tournamentDoc.matches = matches;
  tournamentDoc.winner = null;
  tournamentDoc.status = 'Ongoing';
});

const send = async (method, path, token, body) => {
  const response = await fetch(base + path, {
    method,
    headers: Object.assign({ Authorization: `Bearer ${token}` }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  let payload = null;
  try { payload = await response.json(); } catch (error) { payload = null; }
  return { status: response.status, payload };
};

// Reached the handler: anything but a crash. A capability gate answers 403 with a code;
// a session gate answers 401 with an error. Those are not handler answers, and on these
// routes they would mean a gate moved onto a route that should admit the session.
const reachedHandler = (result) => result.status !== 500 && result.status !== 401 &&
  !(result.status === 403 && result.payload && result.payload.code === 'CAPABILITY_REQUIRED');

const MEMBER_ROUTES = [
  ['POST', '/api/notifications/mark-read', {}],
  ['POST', '/api/notifications/mark-one-read', { id: ROW_ID }],
  ['DELETE', `/api/notifications/${ROW_ID}`, null],
  ['POST', '/api/community/posts', { content: 'A fixture post' }],
  ['POST', `/api/community/posts/${ROW_ID}/like`, {}],
  ['PUT', '/api/profile', { name: 'Fixture Member', bio: 'hello' }],
  ['POST', '/api/users/availability', { availability: [] }],
  ['PUT', '/api/users/availability', { availability: [] }],
  ['POST', '/api/profile/image', { email: MEMBER_EMAIL, profileImage: 'https://example.com/a.png' }],
  ['POST', '/api/users/follow', { targetUserId: OTHER_ID }],
  ['POST', '/api/users/cheer', { targetEmail: 'other@zc.test' }],
  ['POST', `/api/tournaments/${TOURNAMENT_ID}/register`, { email: MEMBER_EMAIL, name: 'Fixture Member' }],
  ['POST', `/api/tournaments/${TOURNAMENT_ID}/leave`, { email: MEMBER_EMAIL, name: 'Fixture Member' }]
];

// The organizer holds announcements.manage; publishing, deleting an announcement and
// broadcasting are executive actions, so those routes get the president.
const STAFF_ROUTES = [
  ['POST', '/api/admin/announcements', { title: 'Fixture announcement', body: 'Body text' }],
  ['PUT', `/api/admin/announcements/${ROW_ID}`, { title: 'Fixture announcement edited' }],
  ['POST', `/api/admin/announcements/${ROW_ID}/image`, { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }],
  // The tournament writes the organizer's screen calls while a round is running.
  ['POST', `/api/tournaments/${TOURNAMENT_ID}/matches/${MATCH_ID}/send-15min-reminder`, {}],
  ['POST', `/api/tournaments/${TOURNAMENT_ID}/generate-swiss-round`, {}],
  ['POST', `/api/tournaments/${TOURNAMENT_ID}/generate-knockout-round`, { shuffle: false }],
  ['DELETE', `/api/tournaments/${TOURNAMENT_ID}/matches`, null],
  ['DELETE', `/api/tournaments/${TOURNAMENT_ID}/rounds/last`, null],
  ['DELETE', `/api/tournaments/${TOURNAMENT_ID}/players/Fixture%20Member`, null],
  // The result-entry writes: the save the organizer's screen sends, adding a board, and the
  // schedule notice.
  ['PUT', `/api/tournaments/${TOURNAMENT_ID}/matches/${MATCH_ID}`, { result: '1-0' }],
  ['PUT', `/api/tournaments/${TOURNAMENT_ID}/matches`, { round: 1, white: 'Fixture Member', black: 'Other Member', result: '0-1' }],
  ['POST', `/api/tournaments/${TOURNAMENT_ID}/matches/${MATCH_ID}/schedule-notice`, { matchTime: '18:00' }],
  // Creating, editing and deleting a tournament.
  ['POST', '/api/tournaments', { title: 'Fixture Cup', type: 'Swiss', startDate: '2027-02-01' }],
  ['PUT', `/api/tournaments/${TOURNAMENT_ID}`, { title: 'Fixture Swiss edited' }],
  ['DELETE', `/api/tournaments/${TOURNAMENT_ID}`, null],
  // The in-memory mock arena branch: no database, no schema.
  ['DELETE', '/api/tournaments/mock-fixture-1', null]
];

const EXEC_ROUTES = [
  ['PUT', `/api/admin/announcements/${ROW_ID}/publish`, { published: true }],
  ['DELETE', `/api/admin/announcements/${ROW_ID}`, null],
  ['POST', '/api/admin/broadcast-notification', { title: 'Fixture notice', message: 'Hello members' }],
  ['GET', '/api/admin/broadcast-logs', null],
  ['DELETE', `/api/admin/broadcast-logs/${ROW_ID}`, null],
  // The email branch of the broadcast: it builds the club email and queues delivery.
  ['POST', '/api/admin/broadcast-notification', { title: 'Email notice', message: 'Hello members', sendEmailNotification: true }]
];

// The public reads moved in phase 2 still answer a signed-in member.
const READ_ROUTES = [
  ['GET', '/api/tournaments', null],
  ['GET', `/api/tournaments/${TOURNAMENT_ID}`, null],
  ['GET', '/api/community/stats', null],
  ['GET', '/api/community/top-players', null],
  ['GET', '/api/announcements', null]
];

for (const [method, path, body] of MEMBER_ROUTES) {
  test(`a member session reaches the handler: ${method} ${path}`, async () => {
    const result = await send(method, path, memberToken(), body);
    assert.ok(
      reachedHandler(result),
      `${method} ${path} answered ${result.status} ${JSON.stringify(result.payload)} for a signed-in member`
    );
  });
}

for (const [method, path, body] of STAFF_ROUTES) {
  test(`an organizer session reaches the handler: ${method} ${path}`, async () => {
    const result = await send(method, path, staffToken(), body);
    assert.ok(
      reachedHandler(result),
      `${method} ${path} answered ${result.status} ${JSON.stringify(result.payload)} for a signed-in organizer`
    );
  });
}

for (const [method, path, body] of EXEC_ROUTES) {
  test(`an executive session reaches the handler: ${method} ${path}`, async () => {
    const result = await send(method, path, execToken(), body);
    assert.ok(
      reachedHandler(result),
      `${method} ${path} answered ${result.status} ${JSON.stringify(result.payload)} for a signed-in executive`
    );
  });
}

for (const [method, path, body] of READ_ROUTES) {
  test(`a member session reaches the handler: ${method} ${path}`, async () => {
    const result = await send(method, path, memberToken(), body);
    assert.ok(
      reachedHandler(result),
      `${method} ${path} answered ${result.status} ${JSON.stringify(result.payload)} for a signed-in member`
    );
  });
}

test('every moved route has a session check here', () => {
  assert.equal(MEMBER_ROUTES.length + STAFF_ROUTES.length + EXEC_ROUTES.length + READ_ROUTES.length, 40);
});
