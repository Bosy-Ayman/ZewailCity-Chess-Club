'use strict';

// Tests for the optional rating band on a tournament.
const test = require('node:test');
const assert = require('node:assert');

const { timeControlOf, bandOf, bandLabel, ratingForBand, ratingBandDecision, normalizeBand } = require('./ratingBand');

const member = (overrides = {}) => ({
  chessComProfileLinked: true,
  chessComUsername: 'someone',
  chessComRating: 1400,
  chessComRapidRating: 1500,
  chessComBlitzRating: 1300,
  chessComBulletRating: 1200,
  ...overrides
});

test('no band means no gate at all', () => {
  const decision = ratingBandDecision({ tournament: { title: 'Club night' }, user: member() });
  assert.equal(decision.band, null);
  assert.equal(decision.allowed, true);
});

test('the band reads as one line', () => {
  assert.equal(bandLabel({ min: null, max: 1200 }), '1200 and under');
  assert.equal(bandLabel({ min: 1500, max: null }), '1500 and over');
  assert.equal(bandLabel({ min: 1200, max: 1500 }), '1200 to 1500');
});

test('a member inside the band is allowed', () => {
  const decision = ratingBandDecision({ tournament: { ratingBand: { max: 1500 }, time: 'Blitz' }, user: member() });
  assert.equal(decision.allowed, true);
  assert.equal(decision.rating, 1300);
  assert.equal(decision.ratingLabel, '1300 blitz');
});

test('a member above the ceiling is blocked, with their own rating in the line', () => {
  const decision = ratingBandDecision({ tournament: { ratingBand: { max: 1200 }, time: 'Blitz' }, user: member() });
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'This event is for 1200 and under. Your Chess.com rating is 1300 blitz.');
});

test('the event time control picks which rating is judged', () => {
  const blitzEvent = { ratingBand: { max: 1200 }, time: '5+3 Blitz' };
  const rapidEvent = { ratingBand: { max: 1200 }, time: 'Rapid 15+10' };
  assert.equal(ratingForBand(member(), blitzEvent).rating, 1300);
  assert.equal(ratingForBand(member(), rapidEvent).rating, 1500);
});

test('with no time control named the highest rating is used', () => {
  assert.equal(ratingForBand(member(), { time: 'TBD' }).rating, 1500);
});

test('a member with no linked account is blocked and told why', () => {
  const decision = ratingBandDecision({ tournament: { ratingBand: { max: 1200 } }, user: member({ chessComProfileLinked: false }) });
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /Link your Chess.com account/);
});

test('a linked account with no rating is blocked and told why', () => {
  const decision = ratingBandDecision({
    tournament: { ratingBand: { max: 1200 }, time: 'Blitz' },
    user: member({ chessComBlitzRating: 0, chessComRapidRating: 0, chessComBulletRating: 0, chessComRating: 0 })
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /no rating yet/);
});

test('an empty band from the form is no band', () => {
  assert.deepEqual(normalizeBand({ min: '', max: '' }), { min: null, max: null });
  assert.deepEqual(normalizeBand({ min: '1200', max: '1500' }), { min: 1200, max: 1500 });
  assert.equal(bandOf({ ratingBand: { min: null, max: null } }), null);
});

test('the format is read off the words already on the event', () => {
  assert.equal(timeControlOf({ time: 'Bullet 1+0' }), 'bullet');
  assert.equal(timeControlOf({ title: 'Friday Rapid' }), 'rapid');
  assert.equal(timeControlOf({ time: 'TBD' }), '');
});
