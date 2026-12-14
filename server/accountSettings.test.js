// The member's own account controls. What has to stay true: the email setting agrees with the
// unsubscribe link already sitting in members' inboxes, deactivating locks the sign-in and
// touches nothing else, and nothing in this path can delete a member or rewrite a result.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { registerAccountRoutes, scopeFromPreference, normaliseScope } = require('./routes/accountRoutes');

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
  return res;
};

// One member, one preference row, and a notification sink.
const makeWorld = ({ password = 'secret', stored = '$2a$10$abcdefghijklmnopqrstuv' } = {}) => {
  const saved = [];
  const notifications = [];
  const preferenceWrites = [];
  const user = {
    _id: 'u1',
    email: 'member@example.com',
    name: 'Member',
    password: stored,
    deactivatedAt: null,
    deletionRequestedAt: null,
    async save() { saved.push({ deactivatedAt: this.deactivatedAt, deletionRequestedAt: this.deletionRequestedAt }); return this; }
  };
  const deps = {
    User: {
      findById: async () => user,
      find: () => ({ select: () => ({ limit: () => ({ lean: async () => [{ email: 'admin@example.com', name: 'Admin' }] }) }) }),
      findOne: async () => user
    },
    EmailPreference: {
      findOne: () => ({ lean: async () => ({ email: user.email, notificationsEnabled: true, emailScope: 'all' }) }),
      findOneAndUpdate: async (filter, update) => { preferenceWrites.push({ filter, update }); return { ...filter, ...update.$set }; }
    },
    getVerifiedRequestUser: async () => ({ _id: 'u1', email: user.email }),
    createNotification: async (payload) => { notifications.push(payload); return payload; },
    requireCapability: () => (req, res, next) => next(),
    bcrypt: {
      compare: async (plain, hashed) => plain === password && hashed === stored
    }
  };
  const routes = {};
  const app = {
    get: (route, handler) => { routes[`GET ${route}`] = handler; },
    put: (route, ...handlers) => { routes[`PUT ${route}`] = handlers[handlers.length - 1]; },
    post: (route, ...handlers) => { routes[`POST ${route}`] = handlers[handlers.length - 1]; }
  };
  registerAccountRoutes(app, deps);
  return { routes, user, saved, notifications, preferenceWrites };
};

test('the unsubscribe link and the new setting agree', () => {
  // A row the unsubscribe link wrote: notifications off, no scope.
  assert.strictEqual(scopeFromPreference({ notificationsEnabled: false }), 'none');
  assert.strictEqual(scopeFromPreference({ notificationsEnabled: true, emailScope: 'matches' }), 'matches');
  assert.strictEqual(scopeFromPreference({ notificationsEnabled: true }), 'all');
  assert.strictEqual(scopeFromPreference(null), 'all');
  assert.strictEqual(normaliseScope('MATCHES'), 'matches');
  assert.strictEqual(normaliseScope('anything else'), 'all');
});

test('choosing "no email" turns the master switch off, so old unsubscribe links still work', async () => {
  const world = makeWorld();
  const res = makeRes();
  await world.routes['PUT /api/account/email-preferences']({ body: { scope: 'none' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(world.preferenceWrites.length, 1);
  assert.strictEqual(world.preferenceWrites[0].update.$set.notificationsEnabled, false);
  assert.strictEqual(world.preferenceWrites[0].update.$set.emailScope, 'none');

  const res2 = makeRes();
  await world.routes['PUT /api/account/email-preferences']({ body: { scope: 'matches' } }, res2);
  assert.strictEqual(world.preferenceWrites[1].update.$set.notificationsEnabled, true);
});

test('deactivating needs the password, and a wrong one changes nothing', async () => {
  const world = makeWorld();
  const res = makeRes();
  await world.routes['POST /api/account/deactivate']({ body: { password: 'wrong' } }, res);
  assert.strictEqual(res.statusCode, 401);
  assert.deepStrictEqual(world.saved, []);
  assert.strictEqual(world.user.deactivatedAt, null);
});

test('deactivating sets the flag and nothing else', async () => {
  const world = makeWorld();
  const res = makeRes();
  await world.routes['POST /api/account/deactivate']({ body: { password: 'secret' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(world.saved.length, 1);
  assert.ok(world.user.deactivatedAt instanceof Date);
  assert.strictEqual(world.user.deletionRequestedAt, null, 'deactivating is not a deletion');
});

test('a deletion request records the ask and notifies the staff, and deletes nothing', async () => {
  const world = makeWorld();
  const res = makeRes();
  await world.routes['POST /api/account/deletion-request']({ body: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(world.user.deletionRequestedAt instanceof Date);
  assert.strictEqual(world.notifications.length, 1);
  assert.strictEqual(world.notifications[0].recipientEmail, 'admin@example.com');
  assert.strictEqual(world.user.deactivatedAt, null, 'asking for deletion does not deactivate either');
});

test('this module cannot touch a tournament or a leaderboard row', () => {
  const source = fs.readFileSync(path.join(__dirname, 'routes', 'accountRoutes.js'), 'utf8');
  for (const forbidden of ['Tournament', 'Leaderboard', 'deleteOne', 'deleteMany', 'findByIdAndDelete', 'remove(']) {
    assert.ok(!source.includes(forbidden), `account controls must not reach ${forbidden}`);
  }
});

test('a deactivated member is out of the directory, the leaderboards and the sign-in', () => {
  const server = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const directory = server.slice(server.indexOf("app.get('/api/users'"), server.indexOf("// DELETE: remove a user"));
  assert.match(directory, /deactivatedAt: null/, 'the member directory must skip deactivated accounts');
  assert.match(server, /code: 'ACCOUNT_DEACTIVATED'/, 'sign-in must refuse a deactivated account');

  const community = fs.readFileSync(path.join(__dirname, 'routes', 'communityReads.js'), 'utf8');
  assert.match(community, /deactivatedAt: null/, 'the top players query must skip deactivated accounts');
  const topPlayers = fs.readFileSync(path.join(__dirname, 'topPlayers.js'), 'utf8');
  assert.match(topPlayers, /if \(user\.deactivatedAt\) return false;/, 'the leaderboard filter must skip them too');
});

test('the email scope is enforced on the way out, and never on a sign-in code', () => {
  const server = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  assert.match(server, /const TRANSACTIONAL_TYPES = new Set\(\['signup_otp'/, 'a sign-in code must never be suppressed');
  assert.match(server, /scope === 'matches' && !MATCH_TYPES\.has/, 'the matches-only scope must skip other mail');
});

// The request has to reach the people who can act on it. The old query matched the legacy role
// string 'admin' or 'president', which only ever matched one account, so the Vice President and
// the rest of the executive were never told about a request they are expected to handle.
test('a deletion request reaches everyone who holds members.admin, not one role string', async () => {
  // The server's own predicate: the capability table, not the legacy role string.
  const { capabilitiesForUser } = require('./capabilities');
  const userHasCapability = (user, capability) => capabilitiesForUser(user).includes(capability);
  const people = [
    { email: 'president@example.com', name: 'President', role: 'admin', clubRoles: [{ department: 'Executive High Board', position: 'President' }] },
    { email: 'vp@example.com', name: 'Vice President', role: 'vice_president', clubRoles: [{ department: 'Executive High Board', position: 'Vice President' }] },
    { email: 'member@example.com', name: 'Member', role: 'member', clubRoles: [] }
  ];
  const notifications = [];
  const applicant = {
    _id: 'u9', email: 'applicant@example.com', name: 'Applicant', password: 'secret',
    deactivatedAt: null, deletionRequestedAt: null,
    async save() { return this; }
  };
  const routes = {};
  const record = (method) => (route, ...handlers) => { routes[`${method} ${route}`] = handlers[handlers.length - 1]; };
  const app = { get: record('GET'), put: record('PUT'), post: record('POST') };
  registerAccountRoutes(app, {
    User: {
      findById: async () => applicant,
      find: () => ({ select: () => ({ limit: () => ({ lean: async () => people }) }) }),
      findOne: async () => applicant
    },
    EmailPreference: { findOne: () => ({ lean: async () => null }), findOneAndUpdate: async () => ({}) },
    getVerifiedRequestUser: async () => ({ _id: applicant._id, email: applicant.email }),
    createNotification: async (payload) => { notifications.push(payload); return payload; },
    requireCapability: () => (req, res, next) => next(),
    bcrypt: { compare: async () => true },
    userHasCapability
  });
  const res = makeRes();
  await routes['POST /api/account/deletion-request']({ body: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  const recipients = notifications.map((n) => n.recipientEmail).sort();
  assert.deepStrictEqual(recipients, ['president@example.com', 'vp@example.com']);
});

// The deletion-request list is staff-only, and "handled" only clears the ask.
const makeGateWorld = ({ allowed }) => {
  const applicant = {
    _id: 'u7', email: 'asker@example.com', name: 'Asker', password: 'secret',
    deactivatedAt: null, deletionRequestedAt: new Date('2026-12-14T10:00:00Z'), deletionRequestReason: 'moving abroad',
    async save() { return this; }
  };
  const routes = {};
  const record = (method) => (route, ...handlers) => { routes[`${method} ${route}`] = handlers; };
  const app = { get: record('GET'), put: record('PUT'), post: record('POST') };
  registerAccountRoutes(app, {
    User: {
      findById: async () => applicant,
      find: () => ({ select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [applicant] }) }) }) }),
      findOne: async () => applicant
    },
    EmailPreference: { findOne: () => ({ lean: async () => null }), findOneAndUpdate: async () => ({}) },
    getVerifiedRequestUser: async () => ({ _id: applicant._id, email: applicant.email }),
    createNotification: async () => null,
    requireCapability: () => (req, res, next) => (allowed ? next() : res.status(403).json({ error: 'Forbidden' })),
    bcrypt: { compare: async () => true }
  });
  // Run the middleware chain the way Express would, gate included.
  const run = async (key, req, res) => {
    for (const handler of routes[key]) {
      let passed = false;
      await handler(req, res, () => { passed = true; });
      if (!passed) return res;
    }
    return res;
  };
  return { routes, run, applicant };
};

test('a member who is not staff cannot read the deletion-request list', async () => {
  const { run } = makeGateWorld({ allowed: false });
  const res = await run('GET /api/admin/deletion-requests', {}, makeRes());
  assert.strictEqual(res.statusCode, 403);
  assert.deepStrictEqual(res.body, { error: 'Forbidden' });
});

test('handling a request clears the ask and deletes nothing', async () => {
  const { run, applicant } = makeGateWorld({ allowed: true });
  const res = await run('POST /api/admin/deletion-requests/handle', { body: { email: 'asker@example.com' } }, makeRes());
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(applicant.deletionRequestedAt, null);
  assert.strictEqual(applicant.deletionRequestReason, '');
  assert.strictEqual(applicant.email, 'asker@example.com');
  assert.strictEqual(applicant.deactivatedAt, null);
});

test('staff see who asked, when and why', async () => {
  const { run } = makeGateWorld({ allowed: true });
  const res = await run('GET /api/admin/deletion-requests', {}, makeRes());
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.length, 1);
  assert.strictEqual(res.body[0].email, 'asker@example.com');
  assert.strictEqual(res.body[0].reason, 'moving abroad');
  assert.ok(res.body[0].requestedAt);
});
