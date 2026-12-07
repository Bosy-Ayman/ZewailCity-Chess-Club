const test = require('node:test');
const assert = require('node:assert');
const { findCommonFreeSlots, findNearOverlapSlots, timeStringToMinutes, minutesToTimeString } = require('../src/utils/availabilityMatcher');

test('touching and overlapping blocks of one member count as one continuous window', () => {
  const a = [
    { day: 'Sunday', from: '10:00', to: '12:00' },
    { day: 'Sunday', from: '12:00', to: '14:00' },
  ];
  const b = [{ day: 'Sunday', from: '10:00', to: '14:00' }];
  const slots = findCommonFreeSlots(a, b);
  assert.strictEqual(slots.length, 1, 'one merged window, not two fragments');
  assert.strictEqual(slots[0].from, '10:00 AM');
  assert.strictEqual(slots[0].to, '2:00 PM');
  assert.strictEqual(slots[0].durationLabel, '4h');
});

test('an overlap spanning block boundaries is not chopped below the minimum duration', () => {
  const a = [{ day: 'Monday', from: '10:00', to: '12:00' }, { day: 'Monday', from: '12:00', to: '14:00' }];
  const b = [{ day: 'Monday', from: '11:30', to: '12:30' }];
  const slots = findCommonFreeSlots(a, b, 45);
  assert.strictEqual(slots.length, 1);
  assert.strictEqual(slots[0].durationMinutes, 60);
});

test('overlapping duplicate entries yield one slot, not duplicates', () => {
  const a = [{ day: 'Tuesday', from: '10:00', to: '13:00' }, { day: 'Tuesday', from: '10:00', to: '12:00' }];
  const b = [{ day: 'Tuesday', from: '10:00', to: '12:00' }];
  assert.strictEqual(findCommonFreeSlots(a, b).length, 1);
});

test('adjacent slots: touching blocks of one member are not a transition with themselves', () => {
  const a = [{ day: 'Wednesday', from: '10:00', to: '11:00' }, { day: 'Wednesday', from: '11:00', to: '12:00' }];
  const b = [{ day: 'Wednesday', from: '12:30', to: '14:00' }];
  const near = findNearOverlapSlots(a, b);
  assert.strictEqual(near.length, 1, 'one real gap, not fragments of the same person');
  assert.strictEqual(near[0].time, '12:00 PM');
  assert.strictEqual(near[0].gapMinutes, 30);
});

test('adjacent slots: exactly back-to-back schedules propose the boundary transition', () => {
  const a = [{ day: 'Thursday', from: '10:00', to: '11:00' }];
  const b = [{ day: 'Thursday', from: '11:00', to: '12:30' }];
  const near = findNearOverlapSlots(a, b);
  assert.strictEqual(near.length, 1);
  assert.strictEqual(near[0].gapLabel, 'Adjacent / Back-to-Back');
  assert.strictEqual(near[0].time, '11:00 AM');
});

test('a short direct overlap is surfaced instead of falling between both functions', () => {
  // 9-minute overlap: below the 30-minute tournament minimum so findCommonFreeSlots
  // reports nothing, and (before this fix) findNearOverlapSlots skipped it as "direct".
  const a = [{ day: 'Sunday', from: '10:00', to: '10:09' }];
  const b = [{ day: 'Sunday', from: '10:00', to: '11:00' }];
  assert.deepStrictEqual(findCommonFreeSlots(a, b), []);
  const near = findNearOverlapSlots(a, b);
  assert.strictEqual(near.length, 1);
  assert.match(near[0].label, /9m shared window/);
});

test('genuinely disjoint schedules still propose a gap within the limit', () => {
  const a = [{ day: 'Thursday', from: '9:00', to: '10:00' }];
  const b = [{ day: 'Thursday', from: '10:15', to: '11:00' }];
  assert.deepStrictEqual(findCommonFreeSlots(a, b), []);
  const near = findNearOverlapSlots(a, b);
  assert.strictEqual(near.length, 1);
  assert.strictEqual(near[0].gapLabel, '15m gap');
});

test('unusable entries (inverted or unreadable times) are ignored instead of poisoning the day', () => {
  const a = [{ day: 'Sunday', from: '14:00', to: '10:00' }, { day: 'Sunday', from: 'not-a-time', to: 'x' }, { day: 'Sunday', from: '16:00', to: '18:00' }];
  const b = [{ day: 'Sunday', from: '16:00', to: '19:00' }];
  const slots = findCommonFreeSlots(a, b);
  assert.strictEqual(slots.length, 1);
  assert.strictEqual(slots[0].from, '4:00 PM');
});

test('am/pm parsing and cross-format comparison still behave', () => {
  assert.strictEqual(timeStringToMinutes('2:30 PM'), 870);
  assert.strictEqual(timeStringToMinutes('12:00 AM'), 0);
  assert.strictEqual(minutesToTimeString(510), '8:30 AM');
});
