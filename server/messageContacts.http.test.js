// The New message list must hold the people the signed-in member follows, and the people who
// follow them. This route once read the follow lists off the verified request user, which only
// carries email, role and clubRoles, so the list came back empty for everyone.
const test = require('node:test');
const assert = require('node:assert');

const { registerMessageRoutes } = require('/home/sandbox/zc/server/routes/messageRoutes.js');

const routes = [];
const app = {
  get: (p, ...h) => routes.push({ method: 'get', path: p, handlers: h }),
  post: (p, ...h) => routes.push({ method: 'post', path: p, handlers: h }),
  delete: (p, ...h) => routes.push({ method: 'delete', path: p, handlers: h }),
  patch: () => {}, put: () => {}
};

const viewerDoc = {
  _id: 'u1',
  email: 'Bosy@x.edu',
  name: 'Bosy Mohamed',
  following: ['abdelwhab@x.edu'],
  followers: ['omar.hafez@x.edu'],
  blockedEmails: []
};
const people = [
  { email: 'abdelwhab@x.edu', name: 'abdelwhab hamdi' },
  { email: 'Omar.Hafez@x.edu', name: 'Omar Hafez' },
  { email: 'stranger@x.edu', name: 'A Stranger' }
];

const chain = (value) => ({ select: () => ({ lean: async () => value }) });

registerMessageRoutes(app, {
  User: {
    findById: () => chain(viewerDoc),
    find: () => chain(people)
  },
  DirectMessage: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }), countDocuments: async () => 0 },
  // The verified request user, exactly as the server builds it: no follow lists.
  getVerifiedRequestUser: async () => ({ _id: 'u1', email: 'bosy@x.edu', role: 'member', clubRoles: [] }),
  memberPhotoUrl: () => ''
});

const route = routes.find((r) => r.path === '/api/messages/contacts');
assert.ok(route, 'the contacts route is registered');

const call = () => new Promise((resolve) => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { resolve({ status: this.statusCode, body }); return this; }
  };
  route.handlers[route.handlers.length - 1]({ params: {}, query: {}, headers: {} }, res);
});

test('the New message list holds the people followed and the people following, nobody else', async () => {
  const { status, body } = await call();
  assert.equal(status, 200);
  assert.deepEqual(body.contacts.map((contact) => contact.email).sort(), ['abdelwhab@x.edu', 'omar.hafez@x.edu']);
});
