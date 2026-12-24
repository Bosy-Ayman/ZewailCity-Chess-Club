'use strict';

// Tests for the shared "did these two play after this moment" lookup, and for the
// month window it reads.
const test = require('node:test');
const assert = require('node:assert');

const { pickGameBetween, monthsSince, createGameLookup } = require('./clubGameLookup');

const game = (overrides = {}) => ({
  uuid: 'g-1',
  url: 'https://www.chess.com/game/live/1',
  rules: 'chess',
  rated: true,
  time_class: 'blitz',
  end_time: Math.floor(Date.parse('2026-12-20T18:00:00Z') / 1000),
  white: { username: 'AhmedGamalil', result: 'win', rating: 1300 },
  black: { username: 'ghrabawy585', result: 'resigned', rating: 1200 },
  ...overrides
});

const since = new Date('2026-12-19T00:00:00Z');

test('the first game after the timestamp is the one returned', () => {
  const early = game({ uuid: 'early', end_time: Math.floor(Date.parse('2026-12-19T10:00:00Z') / 1000) });
  const late = game({ uuid: 'late', end_time: Math.floor(Date.parse('2026-12-21T10:00:00Z') / 1000) });
  const before = game({ uuid: 'before', end_time: Math.floor(Date.parse('2026-12-18T10:00:00Z') / 1000) });

  const found = pickGameBetween([late, early, before], { aUsername: 'ahmedgamalil', bUsername: 'ghrabawy585', since });
  assert.equal(found.uuid, 'early');
  assert.equal(found.winner, 'white');
});

test('the pair can be either colour', () => {
  const reversed = game({ white: { username: 'ghrabawy585', result: 'checkmated' }, black: { username: 'ahmedgamalil', result: 'win' } });
  const found = pickGameBetween([reversed], { aUsername: 'ahmedgamalil', bUsername: 'ghrabawy585', since });
  assert.equal(found.winner, 'black');
  assert.equal(found.black.outcome, 'win');
});

test('a game against somebody else, an abandoned game and a game before the timestamp are ignored', () => {
  const other = game({ uuid: 'other', black: { username: 'someone_else', result: 'resigned' } });
  const abandoned = game({ uuid: 'abandoned', black: { username: 'ghrabawy585', result: 'abandoned' } });
  const aborted = game({ uuid: 'aborted', black: { username: 'ghrabawy585', result: 'aborted' } });
  const old = game({ uuid: 'old', end_time: Math.floor(Date.parse('2026-12-01T10:00:00Z') / 1000) });

  assert.equal(pickGameBetween([other, abandoned, aborted, old], { aUsername: 'ahmedgamalil', bUsername: 'ghrabawy585', since }), null);
});

test('a draw is a draw', () => {
  const draw = game({ white: { username: 'ahmedgamalil', result: 'agreed' }, black: { username: 'ghrabawy585', result: 'agreed' } });
  const found = pickGameBetween([draw], { aUsername: 'ahmedgamalil', bUsername: 'ghrabawy585', since });
  assert.equal(found.winner, 'draw');
});

test('the month window runs from the timestamp to now, newest first', () => {
  const months = monthsSince(new Date('2026-11-15T00:00:00Z'), new Date('2026-12-24T15:00:00Z'));
  assert.deepEqual(months, ['2026-12', '2026-11']);
});

test('a timestamp older than the lookback still reads a bounded window', () => {
  const months = monthsSince(new Date('2025-01-01T00:00:00Z'), new Date('2026-12-24T15:00:00Z'));
  assert.ok(months.length <= 5);
  assert.equal(months[0], '2026-12');
});

// --- the lookup with in-memory members and a stubbed Chess.com ---

const users = [
  { _id: 'm-1', email: 'a@club.test', name: 'Ahmed Gamal', chessComUsername: 'ahmedgamalil', chessComProfileLinked: true },
  { _id: 'm-2', email: 'b@club.test', name: 'Mohamed Ghrabawy', chessComUsername: 'ghrabawy585', chessComProfileLinked: true },
  { _id: 'm-3', email: 'c@club.test', name: 'Unlinked Member', chessComUsername: '', chessComProfileLinked: false }
];

const makeLookup = (months, calls = []) => createGameLookup({
  User: { find: () => ({ select: () => ({ lean: async () => users }) }) },
  fetchMonth: async (username, month) => { calls.push(`${username}|${month}`); return months[`${username}|${month}`] || []; },
  now: () => new Date('2026-12-24T15:00:00Z'),
  logger: { warn: () => {} }
});

test('two linked members who played are found, and the member ids come back with the game', async () => {
  const calls = [];
  const lookup = makeLookup({ 'ahmedgamalil|2026-12': [game()] }, calls);
  const found = await lookup.findGameBetween('m-1', 'm-2', since);
  assert.ok(found);
  assert.equal(found.uuid, 'g-1');
  assert.equal(found.whiteMemberId, 'm-1');
  assert.equal(found.blackMemberId, 'm-2');
  assert.deepEqual(calls, ['ahmedgamalil|2026-12']);
});

test('the second read of the same month is served from the cache', async () => {
  const calls = [];
  const lookup = makeLookup({ 'ahmedgamalil|2026-12': [game()] }, calls);
  await lookup.findGameBetween('m-1', 'm-2', since);
  await lookup.findGameBetween('m-1', 'm-2', since);
  assert.deepEqual(calls, ['ahmedgamalil|2026-12']);
});

test('a member with no linked account cannot produce a game', async () => {
  const lookup = makeLookup({});
  assert.equal(await lookup.findGameBetween('m-1', 'm-3', since), null);
});

test('a pair that did not play returns null and falls back to the other player', async () => {
  const calls = [];
  const lookup = makeLookup({ 'ghrabawy585|2026-12': [game()] }, calls);
  const found = await lookup.findGameBetween('m-1', 'm-2', since);
  assert.ok(found);
  assert.ok(calls.includes('ahmedgamalil|2026-12'));
  assert.ok(calls.includes('ghrabawy585|2026-12'));
});
