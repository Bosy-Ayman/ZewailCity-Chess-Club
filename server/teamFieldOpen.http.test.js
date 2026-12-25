// There is no maximum on the field: the club runs whatever number turns up. The tournament
// edit is the write that carries a whole teams array, so it is the one that used to refuse a
// seventeenth team; it now stores any number.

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

test('a seventeenth team is accepted on the tournament edit', async () => {
  const result = await put(as(ADMIN), { teams: teams(17) });
  assert.notEqual(result.status, 400, 'the field is open: seventeen teams must not be refused');
});

test('a large field is accepted too', async () => {
  const result = await put(as(ADMIN), { teams: teams(24) });
  assert.notEqual(result.status, 400, 'twenty-four teams must not be refused either');
});
