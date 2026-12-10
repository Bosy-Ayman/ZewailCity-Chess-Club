// The Chess Hub fills its empty "Upcoming" tab from the club's own schedule, so the
// next club night has to be resolved in Africa/Cairo, never in the runtime's zone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextClubTournamentNight, getClubHour } = require('./clubSchedule');

// 2026-12-10 is a Thursday.
test('returns tonight while the arena window is still open', () => {
  const next = nextClubTournamentNight(new Date('2026-12-10T18:30:00Z')); // 20:30 Cairo
  assert.deepEqual(next, { dateKey: '2026-12-10', dayName: 'Thursday', isToday: true });
});

test('rolls to Friday once the club night is over', () => {
  const next = nextClubTournamentNight(new Date('2026-12-10T21:30:00Z')); // 23:30 Cairo
  assert.deepEqual(next, { dateKey: '2026-12-11', dayName: 'Friday', isToday: false });
});

test('skips the quiet nights and lands on Thursday from a Sunday', () => {
  const next = nextClubTournamentNight(new Date('2026-12-13T10:00:00Z')); // Sunday 12:00 Cairo
  assert.deepEqual(next, { dateKey: '2026-12-17', dayName: 'Thursday', isToday: false });
});

test('reads the hour in club time, not UTC', () => {
  assert.equal(getClubHour(new Date('2026-12-10T21:30:00Z')), 23);
  assert.equal(getClubHour(new Date('2026-12-10T18:30:00Z')), 20);
});

test('an unusable date yields nothing rather than a guess', () => {
  assert.equal(nextClubTournamentNight('not-a-date'), null);
});
