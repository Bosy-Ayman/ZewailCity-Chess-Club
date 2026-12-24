// The field is capped at sixteen teams by the club's regulations. Team creation enforces it,
// and so must the one other write that can carry a teams array: the tournament edit. A
// seventeenth team must be refused with a plain 400, not stored and not crashed on.

const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const app = require('./httpTestApp');
const User = mongoose.model('User');

const ADMIN = {
  _id: '507f1f77bcf86cd799439021',
  email: 'admin@zc.test',
  name: 'Test Admin',
  role: 'admin',
  clubRoles: [{ department: 'Board', position: 'President' }]
};

const as = (record) => {
  User.findById = () => ({ select: () => ({ lean: () => Promise.resolve(record) }) });
  return jwt.sign({ userId: record._id, email: record.email, role: record.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
};

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.close().catch(() => {});
});

const put = async (token, body) => {
  const response = await fetch(`${base}/api/tournaments/507f1f77bcf86cd799439099`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  let payload = null;
  try { payload = await response.json(); } catch (error) { payload = null; }
  return { status: response.status, payload };
};

const teams = (count) => Array.from({ length: count }, (_, index) => ({
  name: `Team ${index + 1}`,
  captainEmail: `captain${index}@zc.test`,
  members: []
}));

test('a seventeenth team is refused on the tournament edit', async () => {
  const result = await put(as(ADMIN), { teams: teams(17) });
  assert.equal(result.status, 400);
  assert.match(String(result.payload?.error || ''), /16 teams/);
});

test('sixteen teams are not refused by the cap', async () => {
  const result = await put(as(ADMIN), { teams: teams(16) });
  assert.notEqual(result.status, 400, 'sixteen is the maximum, not one over it');
});
