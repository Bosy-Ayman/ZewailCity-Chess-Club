const test = require('node:test');
const assert = require('node:assert');

// A trainer's request, all the way through the real middleware.
//
// The other server tests read the source and check that each route names a capability. This
// one boots the express app, signs a token for a trainer and calls the puzzle routes, so the
// thing that broke in production (a trainer refused with "Tournament staff access required")
// is covered by a test that would have failed. The database is bypassed, so a request that
// gets past the gate fails later in the handler with a 500; that 500 is the pass signal.

process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'capability-test-secret';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/none';
process.env.ZC_SKIP_DB = '1';
process.env.ADMIN_EMAILS = '';

const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const app = require('./server.js');
const User = mongoose.model('User');

const TRAINER = {
  _id: '507f1f77bcf86cd799439011',
  email: 'trainer@zc.test',
  name: 'Test Trainer',
  role: 'member_trainer',
  clubRoles: [{ department: 'Training & Masterclasses', position: 'Member' }]
};
const MEMBER = {
  _id: '507f1f77bcf86cd799439012',
  email: 'member@zc.test',
  name: 'Plain Member',
  role: 'member',
  clubRoles: []
};
const ORGANIZER = {
  _id: '507f1f77bcf86cd799439013',
  email: 'oc@zc.test',
  name: 'OC Member',
  role: 'member_oc',
  clubRoles: [{ department: 'Tournament Organizing Committee', position: 'Member' }]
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

const call = async (method, path, token, body) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: Object.assign({ Authorization: `Bearer ${token}` }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  let payload = null;
  try { payload = await response.json(); } catch (error) { payload = null; }
  return { status: response.status, payload };
};

const refusedForCapability = (result) => (
  result.status === 403 && result.payload && result.payload.code === 'CAPABILITY_REQUIRED'
);

test('a trainer gets through the gate to create a whole puzzle challenge', async () => {
  const token = as(TRAINER);
  const result = await call('POST', '/api/puzzle-tournaments', token, {
    title: 'Gate test', startDate: '2026-12-20', puzzles: [{ initialFen: '8/8/8/8/8/8/8/K6k w - - 0 1', correctMoves: ['a1a2'] }]
  });
  assert.equal(refusedForCapability(result), false, 'the gate must not refuse a trainer');
  assert.notEqual(result.status, 200, 'without a database the handler cannot succeed; that is the expected outcome here');
});

test('a trainer gets through the gate to add a puzzle to an existing challenge', async () => {
  const token = as(TRAINER);
  const result = await call('POST', '/api/puzzle-tournaments/507f1f77bcf86cd799439099/puzzles', token, {
    initialFen: '8/8/8/8/8/8/8/K6k w - - 0 1',
    correctMoves: ['a1a2']
  });
  assert.equal(refusedForCapability(result), false, 'the gate must not refuse a trainer');
});

test('a trainer is still refused the destructive puzzle steps', async () => {
  const token = as(TRAINER);
  const result = await call('DELETE', '/api/puzzle-tournaments/507f1f77bcf86cd799439099', token);
  assert.equal(result.status, 403);
  assert.equal(result.payload.code, 'CAPABILITY_REQUIRED');
  assert.equal(result.payload.capability, 'puzzle.manage');
});

test('an organizer keeps the destructive puzzle steps', async () => {
  const token = as(ORGANIZER);
  const result = await call('DELETE', '/api/puzzle-tournaments/507f1f77bcf86cd799439099', token);
  assert.equal(refusedForCapability(result), false, 'the OC holds puzzle.manage');
});

test('a plain member is refused puzzle creation', async () => {
  const token = as(MEMBER);
  const result = await call('POST', '/api/puzzle-tournaments', token, { title: 'nope', startDate: '2026-12-20', puzzles: [] });
  assert.equal(result.status, 403);
  assert.equal(result.payload.capability, 'puzzle.create');
});

test('a trainer is still refused tournament management', async () => {
  const token = as(TRAINER);
  const result = await call('POST', '/api/tournaments', token, { title: 'nope' });
  assert.equal(result.status, 403);
  assert.equal(result.payload.capability, 'tournament.manage');
});

test('a plain member cannot trigger the Chess Hub repairs', async () => {
  const token = as(MEMBER);
  for (const path of ['/api/chesshub/identity-repair', '/api/chesshub/ratings-backfill']) {
    const result = await call('GET', path, token);
    assert.equal(result.status, 403, `${path} must refuse a plain member`);
    assert.equal(result.payload.capability, 'chesshub.manage');
  }
});

test('an organizer gets through the gate to the Chess Hub repairs', async () => {
  const token = as(ORGANIZER);
  for (const path of ['/api/chesshub/identity-repair', '/api/chesshub/ratings-backfill']) {
    const result = await call('GET', path, token);
    assert.equal(refusedForCapability(result), false, `${path} must not refuse the OC`);
    // These handlers report their own failures in a 200 body, so the gate passing is the whole
    // assertion: a refusal is what must not happen here.
    assert.ok(result.payload, `${path} must answer the organizer with a body`);
  }
});
