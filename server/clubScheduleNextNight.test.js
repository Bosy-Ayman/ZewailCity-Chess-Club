// The Chess Hub fills its empty "Upcoming" tab from the club's own schedule, so the
// next club night has to be resolved in Africa/Cairo, never in the runtime's zone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextClubTournamentNight, getClubHour, setNowProvider } = require('./clubSchedule');

const nextNightAt = (iso) => {
  setNowProvider(() => new Date(iso));
  try { return nextClubTournamentNight(); }
  finally { setNowProvider(null); }
};

const assertNextNight = (iso, expected) => {
  const { nights, ...firstNight } = nextNightAt(iso);
  assert.deepEqual(firstNight, { ...expected, startAt: null, startIsTypical: false });
  assert.equal(nights.length, 8);
  assert.deepEqual(nights[0], firstNight);
  assert.ok(nights.every((night, i) => i === 0 || night.dateKey > nights[i - 1].dateKey));
};

// 2026-12-10 is a Thursday.
test('returns tonight while the arena window is still open', () => {
  assertNextNight('2026-12-10T18:30:00Z', { dateKey: '2026-12-10', dayName: 'Thursday', isToday: true });
});

test('rolls to Friday once the club night is over', () => {
  assertNextNight('2026-12-10T21:30:00Z', { dateKey: '2026-12-11', dayName: 'Friday', isToday: false });
});

test('skips the quiet nights and lands on Thursday from a Sunday', () => {
  assertNextNight('2026-12-13T10:00:00Z', { dateKey: '2026-12-17', dayName: 'Thursday', isToday: false });
});

test('reads the hour in club time, not UTC', () => {
  assert.equal(getClubHour(new Date('2026-12-10T21:30:00Z')), 23);
  assert.equal(getClubHour(new Date('2026-12-10T18:30:00Z')), 20);
});

test('an unusable date yields nothing rather than a guess', () => {
  assert.equal(nextClubTournamentNight('not-a-date'), null);
});
