// The promise, end to end through the real route: a three-round online knockout where nobody
// types a result. Each page open asks Chess.com for the round's games; every pairing is filled,
// the winner moves up with their member id, and the last one crowns a champion.
//
// The Chess.com lookup is replaced before the app loads, so the route runs its real code against
// a game it is handed instead of the network.

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const lookup = require('./clubGameLookup');
const usernameOf = (memberId) => `handle${String(memberId).replace(/[^a-z0-9]/gi, '')}`;
// Chess.com reports handles, not member ids, so the fake game is named the way the entrants are.
const handleByMemberId = new Map();
const gameBetween = async (a, b) => ({
  uuid: `game-${a}-${b}`,
  url: `https://www.chess.com/game/live/${a}-${b}`,
  playedAt: new Date(),
  timeClass: 'rapid',
  rated: true,
  // White is whoever the route asked about first, which is the pairing's white side.
  winner: 'white',
  white: { username: handleByMemberId.get(String(a)) || usernameOf(a), memberProfileId: String(a) },
  black: { username: handleByMemberId.get(String(b)) || usernameOf(b), memberProfileId: String(b) }
});
lookup.createGameLookup = () => ({ findGameBetween: gameBetween });

const app = require('./httpTestApp');
const { buildBracket } = require('./onlineKnockout');
const User = mongoose.model('User');
const Tournament = mongoose.model('Tournament');
const TournamentPrediction = mongoose.model('TournamentPrediction');
const ClubGame = mongoose.model('ClubGame');
const Notification = mongoose.model('Notification');

const tournamentId = '507f1f77bcf86cd799439021';
const viewerId = '507f1f77bcf86cd799439011';
const viewerEmail = 'player1@example.com';

const entrants = Array.from({ length: 8 }, (_, index) => {
  const entry = {
    name: `Player ${index + 1}`,
    memberId: new mongoose.Types.ObjectId().toString(),
    email: index === 0 ? viewerEmail : `player${index + 1}@example.com`,
    chessComUsername: usernameOf(`m${index + 1}`),
    ratingAtEntry: 2000 - index
  };
  handleByMemberId.set(entry.memberId, entry.chessComUsername);
  return entry;
});

const makeTournamentDoc = () => {
  const { matches, rounds } = buildBracket(entrants);
  // Stored matches carry ids, and the advancement finds a round's matches by them.
  for (const match of matches) match._id = new mongoose.Types.ObjectId();
  const doc = {
    _id: tournamentId,
    title: 'Online Knockout Test',
    type: 'Online Knockout',
    status: 'Ongoing',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    entrants,
    matches,
    rounds,
    playersList: entrants.map((entry) => entry.name),
    podium: [],
    saves: 0,
    async save() { this.saves += 1; return this; }
  };
  return doc;
};

let server;
let base;
let doc;
let predictionsCleared = 0;

test.before(async () => {
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const check = () => fetch(`${base}/api/tournaments/${tournamentId}/online/check`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ userId: viewerId, email: viewerEmail }, process.env.JWT_SECRET)}`
  }
});

test('three rounds resolve themselves, and the last one crowns the champion', async (t) => {
  doc = makeTournamentDoc();
  predictionsCleared = 0;

  t.mock.method(User, 'findById', () => ({
    select: () => ({ lean: async () => ({ email: viewerEmail, role: 'member', clubRoles: [] }) })
  }));
  t.mock.method(User, 'findOne', async () => null);
  t.mock.method(User, 'find', async () => []);
  t.mock.method(Tournament, 'findById', async () => doc);
  t.mock.method(TournamentPrediction, 'deleteMany', async () => { predictionsCleared += 1; return { deletedCount: 1 }; });
  t.mock.method(ClubGame, 'updateOne', async () => ({ acknowledged: true }));
  t.mock.method(Notification, 'create', async () => ({}));
  t.mock.method(Notification, 'insertMany', async () => []);

  // Round one: four pairings, four games waiting on Chess.com.
  const first = await check();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).resolved.length, 4, 'every first-round pairing came back');
  const roundTwo = doc.matches.filter((match) => Number(match.round) === 2);
  assert.ok(roundTwo.every((match) => match.whiteMemberId && match.blackMemberId),
    'the second round knows which members play, which is what the lookup needs');

  // Round two: two pairings, still nobody typing anything.
  const second = await check();
  assert.equal((await second.json()).resolved.length, 2);
  const final = doc.matches.filter((match) => Number(match.round) === 3);
  assert.ok(final.every((match) => match.whiteMemberId && match.blackMemberId), 'the final is playable by the same rule');

  // The final: the game comes back, and with it the tournament is finished and crowned.
  const third = await check();
  const thirdBody = await third.json();
  assert.equal(thirdBody.resolved.length, 1);
  assert.equal(doc.winner, 'Player 1');
  assert.equal(doc.status, 'Completed');
  assert.equal(thirdBody.matches.filter((match) => String(match.result).toLowerCase() === 'pending').length, 0);
  assert.ok(predictionsCleared >= 3, 'the pairings the check filled had their old predictions cleared');
  assert.ok(doc.saves >= 3, 'each round was saved');
});

test('a second open after the bracket is finished changes nothing and crowns nothing twice', async (t) => {
  assert.equal(doc.status, 'Completed');
  const winner = doc.winner;
  t.mock.method(User, 'findById', () => ({
    select: () => ({ lean: async () => ({ email: viewerEmail, role: 'member', clubRoles: [] }) })
  }));
  t.mock.method(Tournament, 'findById', async () => doc);
  const response = await check();
  const body = await response.json();
  assert.equal(body.resolved.length, 0);
  assert.equal(doc.winner, winner);
  assert.equal(doc.status, 'Completed');
});
