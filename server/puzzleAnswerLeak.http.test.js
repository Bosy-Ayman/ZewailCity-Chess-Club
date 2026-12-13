// No puzzle answer leaves the server before the attempt that ends it.
//
// The leak this covers is not one route: a stranger could read the line from the puzzle list,
// from one arena, from the register reply, from the attempt reply, or from the score reply.
// The board plays against the server, so a player never needs the line to make a move, and a
// member's replay gets it back in the response that ends the attempt. Everything here goes
// through the real middleware and the real handlers; only the database is stubbed.

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const app = require('./httpTestApp');

const PuzzleTournament = mongoose.model('PuzzleTournament');
const User = mongoose.model('User');

const TOURNAMENT_ID = '507f1f77bcf86cd799439021';
const PUZZLE_ID = '507f1f77bcf86cd799439022';
const PLAYER = 'bosy@zc.test';
const LINE = ['h5f7'];
const FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';

let server;
let base;

test.before(async () => {
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

// A stored arena as the routes see it: a lean read for the GETs, and a document with save()
// for the handlers that write.
const arena = ({ endDate = '2026-12-20', startDate = '2026-12-13', completed = false } = {}) => {
  const plain = {
    _id: TOURNAMENT_ID,
    title: 'Weekly Puzzle',
    startDate,
    startTime: '00:00',
    endDate,
    endTime: '23:59',
    timeLimit: 60,
    puzzles: [{ _id: PUZZLE_ID, initialFen: FEN, mateIn: 1, correctMoves: LINE, description: 'Find the mate', timeLimit: 60 }],
    participants: [{ name: 'Bosy', email: PLAYER }],
    leaderboard: [{ name: 'Bosy', email: PLAYER, score: 130, solvedCount: 1, progress: 1, completed }]
  };
  return {
    ...plain,
    lean: () => Promise.resolve(plain),
    toObject() {
      return { ...plain };
    },
    async save() {
      return this;
    }
  };
};

const stubArena = (t, options) => {
  const fixture = arena(options);
  // A mongoose query is both awaitable and carries .lean(); the GET routes lean, the writing
  // handlers await the document.
  t.mock.method(PuzzleTournament, 'findById', () => ({
    lean: async () => fixture.lean(),
    then: (resolve, reject) => Promise.resolve(fixture).then(resolve, reject)
  }));
  t.mock.method(PuzzleTournament, 'find', () => ({
    sort: () => ({ lean: async () => [fixture.lean ? await fixture.lean() : fixture] })
  }));
  t.mock.method(User, 'findOne', async () => null);
  return fixture;
};

const get = (path, headers = {}) => fetch(base + path, { headers });
const post = (path, body, headers = {}) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body)
});

const bodyOf = async (response) => ({ status: response.status, text: await response.text() });

test('a stranger reading the arena list or one arena gets no answers', async (t) => {
  stubArena(t);
  for (const path of ['/api/puzzle-tournaments', `/api/puzzle-tournaments/${TOURNAMENT_ID}`]) {
    const { status, text } = await bodyOf(await get(path));
    assert.equal(status, 200);
    assert.equal(text.includes(LINE[0]), false, `${path} leaked the line`);
    const parsed = JSON.parse(text);
    const view = Array.isArray(parsed) ? parsed[0] : parsed;
    assert.equal(view.puzzles[0].correctMoves, undefined);
    assert.equal(view.puzzles[0].initialFen, FEN);
  }
});

test('a signed-in member reading the arena list gets no answers', async (t) => {
  stubArena(t);
  t.mock.method(User, 'findById', () => ({
    select: () => ({ lean: async () => ({ _id: '507f1f77bcf86cd799439031', email: PLAYER, name: 'Bosy', role: 'member', clubRoles: [] }) })
  }));
  const token = jwt.sign({ userId: '507f1f77bcf86cd799439031', email: PLAYER, role: 'member' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const { status, text } = await bodyOf(await get('/api/puzzle-tournaments', { Authorization: `Bearer ${token}` }));
  assert.equal(status, 200);
  assert.equal(text.includes(LINE[0]), false);
  assert.equal(JSON.parse(text)[0].viewerHasJoined, true);
});

test('registering and starting an attempt never hand back the line', async (t) => {
  stubArena(t, { startDate: '2027-01-10' });
  for (const path of [`/api/puzzle-tournaments/${TOURNAMENT_ID}/register`, `/api/puzzle-tournaments/${TOURNAMENT_ID}/start-attempt`]) {
    const { status, text } = await bodyOf(await post(path, { name: 'Bosy', email: PLAYER }));
    assert.equal(status, 200);
    assert.equal(text.includes(LINE[0]), false, `${path} leaked the line`);
    assert.equal(JSON.parse(text).data.puzzles[0].correctMoves, undefined);
  }
});

test('a live progress sync carries no answers, and the reply that ends the attempt does', async (t) => {
  stubArena(t, { completed: false });
  const live = await bodyOf(await post(`/api/puzzle-tournaments/${TOURNAMENT_ID}/submit-score`, {
    name: 'Bosy', email: PLAYER, score: 0, solvedCount: 0, progress: 0, completed: false
  }));
  assert.equal(live.status, 200);
  assert.equal(live.text.includes(LINE[0]), false, 'a progress sync leaked the line');
  assert.equal(JSON.parse(live.text).solutions, undefined);

  const finished = await bodyOf(await post(`/api/puzzle-tournaments/${TOURNAMENT_ID}/submit-score`, {
    name: 'Bosy', email: PLAYER, score: 0, solvedCount: 0, progress: 1, completed: true
  }));
  assert.equal(finished.status, 200);
  const payload = JSON.parse(finished.text);
  assert.equal(payload.data.puzzles[0].correctMoves, undefined, 'the tournament payload leaked the line');
  assert.deepEqual(payload.solutions, [{ puzzleId: PUZZLE_ID, correctMoves: LINE }]);
});

test('a closed arena refuses the score without handing back the line', async (t) => {
  stubArena(t, { endDate: '2026-01-01', completed: false });
  const { status, text } = await bodyOf(await post(`/api/puzzle-tournaments/${TOURNAMENT_ID}/submit-score`, {
    name: 'Bosy', email: PLAYER, score: 0, solvedCount: 0, progress: 0, completed: true
  }));
  assert.equal(status, 200);
  assert.equal(JSON.parse(text).message, 'This challenge is closed.');
  assert.equal(text.includes(LINE[0]), false);
});
