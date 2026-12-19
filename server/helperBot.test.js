// The helper bot's "tomorrow" must be tomorrow in Africa/Cairo. A UTC boundary is wrong twice
// a day and for months of the year, and this test fails if anyone computes it in UTC.
const test = require('node:test');
const assert = require('node:assert');
const { cairoTomorrowKey, matchesOnDateKey, parseMatchInstant } = require('./routes/helperBot');

test('tomorrow is the Cairo calendar day, not the UTC one', () => {
  // 22:30 UTC on 19 December is already 00:30 on 20 December in Cairo (UTC+2 in winter).
  const lateNight = new Date('2026-12-19T22:30:00Z');
  const utcTomorrow = new Date(lateNight.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert.strictEqual(utcTomorrow, '2026-12-20');
  assert.strictEqual(cairoTomorrowKey(lateNight), '2026-12-21');
});

test('the boundary holds in summer time too', () => {
  // July is UTC+3 in Cairo: 21:30 UTC on the 4th is 00:30 on the 5th.
  const summerNight = new Date('2026-07-04T21:30:00Z');
  assert.strictEqual(cairoTomorrowKey(summerNight), '2026-07-06');
});

test('a match at 00:15 Cairo tomorrow is tomorrow, 22:30 tonight is not', () => {
  const tournaments = [{
    title: 'King Quest V',
    startDate: '2026-12-20',
    matches: [
      { round: 1, white: 'A', black: 'B', matchTime: '2026-12-20 23:30' },
      { round: 2, white: 'C', black: 'D', matchTime: '2026-12-20 22:30' },
      { round: 3, white: 'E', black: 'F', matchTime: '2026-12-21 00:15' }
    ]
  }];
  const tomorrow = cairoTomorrowKey(new Date('2026-12-19T22:30:00Z'));
  assert.strictEqual(tomorrow, '2026-12-21');
  assert.deepStrictEqual(matchesOnDateKey(tournaments, tomorrow).map((m) => m.round), [3]);
});

test('a bare clock time belongs to the tournament start date', () => {
  const instant = parseMatchInstant('19:00', '2026-12-21');
  assert.ok(instant);
  assert.strictEqual(instant.toISOString(), '2026-12-21T17:00:00.000Z');
});

test('TBD and empty times are skipped rather than guessed', () => {
  assert.strictEqual(parseMatchInstant('TBD', '2026-12-21'), null);
  assert.strictEqual(parseMatchInstant('', '2026-12-21'), null);
  assert.strictEqual(parseMatchInstant(null, '2026-12-21'), null);
});
