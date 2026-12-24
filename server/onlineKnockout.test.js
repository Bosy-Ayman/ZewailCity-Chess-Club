'use strict';

// Tests for the online knockout: seeding, the tree it builds, the play links, and where
// a pairing stands.
const test = require('node:test');
const assert = require('node:assert');

const {
  buildBracket, seedOrder, bracketSize, playLink, organizerAttentionFrom, pairingState,
  describeMatch, resultForGame, entrantFromUser, resultNotificationText, organizerNotificationText
} = require('./onlineKnockout');

const entrant = (name, rating, username, memberId) => ({
  name, ratingAtEntry: rating, chessComUsername: username || name.toLowerCase().replace(/\s+/g, ''), memberId: memberId || `id-${name}`
});

test('the bracket size is the next power of two', () => {
  assert.equal(bracketSize(2), 2);
  assert.equal(bracketSize(5), 8);
  assert.equal(bracketSize(8), 8);
  assert.equal(bracketSize(9), 16);
});

test('seeding keeps the top two apart until the final', () => {
  const order = seedOrder(8);
  assert.deepEqual(order, [1, 8, 4, 5, 2, 7, 3, 6]);
});

test('eight entrants make a three-round tree with every round pre-generated', () => {
  const entrants = Array.from({ length: 8 }, (_, i) => entrant(`Player ${i + 1}`, 1000 + i * 10));
  const { matches, rounds } = buildBracket(entrants);
  assert.equal(rounds, 3);
  assert.equal(matches.filter((m) => m.round === 1).length, 4);
  assert.equal(matches.filter((m) => m.round === 2).length, 2);
  assert.equal(matches.filter((m) => m.round === 3).length, 1);
  assert.equal(matches[0].matchCode, 'R1-M1');
  assert.equal(matches[matches.length - 1].white, 'Winner of R2-M1');
});

test('the highest rating is seed one and meets the lowest seed', () => {
  const entrants = [entrant('Low', 900), entrant('High', 1600), entrant('Mid', 1200), entrant('MidTwo', 1100)];
  const { matches } = buildBracket(entrants);
  assert.equal(matches[0].white, 'High');
  assert.equal(matches[0].black, 'Low');
});

test('an odd count gives the top seeds a bye, decided the way the existing bracket does', () => {
  const entrants = [entrant('A', 1600), entrant('B', 1500), entrant('C', 1400)];
  const { matches, size } = buildBracket(entrants);
  assert.equal(size, 4);
  const byeMatch = matches.find((m) => m.white === 'BYE' || m.black === 'BYE');
  assert.ok(byeMatch);
  assert.equal(byeMatch.result, byeMatch.white === 'BYE' ? '0-1' : '1-0');
  // The winner of the bye is already in the final.
  const final = matches.find((m) => m.round === 2);
  assert.ok(['A', 'B', 'C'].includes(final.white) || ['A', 'B', 'C'].includes(final.black));
});

test('a play link is the same deep link the profile button uses', () => {
  assert.equal(playLink('Elkho Dairy'), 'https://www.chess.com/play/online/new?opponent=Elkho%20Dairy');
  assert.equal(playLink(''), '');
});

test('a pairing left undecided past the tournament end is waiting on the organizer, not a loss', () => {
  // Rounds advance by themselves; the tournament's own end date is the only clock.
  const past = { endDate: '2026-12-20' };
  const now = new Date('2026-12-24T00:00:00Z');
  assert.equal(pairingState({ match: { result: 'Pending' }, deadline: organizerAttentionFrom(past), now }), 'waiting-organizer');
  assert.equal(pairingState({ match: { result: '1-0' }, deadline: organizerAttentionFrom(past), now }), 'decided');
  // Before the end date, and with no end date at all, a pending pairing is just open.
  assert.equal(pairingState({ match: { result: 'Pending' }, deadline: organizerAttentionFrom({ endDate: '2027-01-01' }), now }), 'open');
  assert.equal(pairingState({ match: { result: 'Pending' }, deadline: organizerAttentionFrom({ endDate: 'Unknown' }), now }), 'open');
  assert.equal(organizerAttentionFrom({}), null);
});

test('a described match carries both play links and the date the organizer takes over', () => {
  const tournament = {
    type: 'Online Knockout',
    endDate: '2026-12-26'
  };
  const entrants = [entrant('Ahmed Gamal', 1300, 'ahmedgamalil', 'm-1'), entrant('Omar Hafez', 1400, 'blackknight123xx', 'm-2')];
  const byId = new Map(entrants.map((e) => [e.memberId, e]));
  const byName = new Map(entrants.map((e) => [e.name.toLowerCase(), e]));
  const view = describeMatch({
    match: { _id: 'r1m1', round: 1, matchCode: 'R1-M1', white: 'Ahmed Gamal', black: 'Omar Hafez', whiteMemberId: 'm-1', blackMemberId: 'm-2', result: 'Pending' },
    tournament, entrantsById: byId, entrantsByEmail: byName, now: new Date('2026-12-24T00:00:00Z')
  });
  assert.equal(view.state, 'open');
  assert.equal(view.white.playLink, 'https://www.chess.com/play/online/new?opponent=ahmedgamalil');
  assert.equal(view.black.playLink, 'https://www.chess.com/play/online/new?opponent=blackknight123xx');
  assert.equal(view.deadline, '2026-12-26T23:59:59.000Z');
});

test('a found game becomes the right score for the pairing', () => {
  const found = { winner: 'black', white: { username: 'ahmedgamalil' }, black: { username: 'blackknight123xx' } };
  assert.equal(resultForGame(found, 'ahmedgamalil'), '0-1');
  assert.equal(resultForGame(found, 'blackknight123xx'), '1-0');
  assert.equal(resultForGame({ winner: 'draw' }, 'ahmedgamalil'), '1/2-1/2');
});

test('an entrant records the rating the band will judge, for the event format', () => {
  const user = { _id: 'm-1', email: 'A@Club.test', name: 'Ahmed', chessComUsername: 'ahmedgamalil', chessComProfileLinked: true, chessComBlitzRating: 1300, chessComRapidRating: 1500 };
  const entry = entrantFromUser(user, { time: '5+3 Blitz' });
  assert.equal(entry.email, 'a@club.test');
  assert.equal(entry.ratingAtEntry, 1300);
  assert.equal(entry.memberId, 'm-1');
});

test('the result notification is written from the recipient\'s side', () => {
  assert.equal(resultNotificationText({ side: 'black', result: '0-1', opponent: 'Ahmed' }), 'You beat Ahmed in your online knockout game. The bracket has moved on.');
  assert.equal(resultNotificationText({ side: 'white', result: '0-1', opponent: 'Ahmed' }), 'Ahmed beat you in your online knockout game. The bracket has moved on.');
  assert.equal(resultNotificationText({ side: 'white', result: '1-0', opponent: 'Ahmed' }), 'You beat Ahmed in your online knockout game. The bracket has moved on.');
  assert.equal(resultNotificationText({ side: 'black', result: '1-0', opponent: 'Ahmed' }), 'Ahmed beat you in your online knockout game. The bracket has moved on.');
  assert.match(resultNotificationText({ side: 'white', result: '1/2-1/2', opponent: 'Ahmed' }), /drew with Ahmed/);
  assert.match(organizerNotificationText({ white: 'A', black: 'B', result: '0-1' }), /A vs B came back from Chess.com as 0-1/);
});

// One check per tournament at a time: the second caller is skipped, not queued, and the
// key is free again as soon as the first one finishes (or throws).
test('a second check for the same tournament is skipped while the first runs', async () => {
  const { createSingleFlight } = require('./onlineKnockout');
  const run = createSingleFlight();
  let release;
  const first = run('t-1', () => new Promise((resolve) => { release = () => resolve('first'); }));
  const second = await run('t-1', async () => 'second');
  assert.equal(second.skipped, true);
  assert.equal(second.value, null);
  release();
  assert.equal((await first).value, 'first');
  const third = await run('t-1', async () => 'third');
  assert.equal(third.skipped, false);
  assert.equal(third.value, 'third');
});

test('different tournaments do not block each other, and a throw frees the key', async () => {
  const { createSingleFlight } = require('./onlineKnockout');
  const run = createSingleFlight();
  const a = await run('a', async () => 'a');
  assert.equal(a.value, 'a');
  await assert.rejects(run('b', async () => { throw new Error('boom'); }));
  const again = await run('b', async () => 'b2');
  assert.equal(again.value, 'b2');
});
