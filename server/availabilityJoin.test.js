const test = require('node:test');
const assert = require('node:assert');
const { resolveMissingAvailability, sanitizePlayersAvailability } = require('./availabilityJoin');
const { findCommonFreeSlots } = require('../src/utils/availabilityMatcher');

const ahmed = { name: 'Ahmed M. Hassan', email: 'a@x.com', availability: [{ day: 'Sunday', from: '10:00', to: '13:00' }] };
const mona = { name: 'Mona Adel', email: 'm@x.com', availability: [{ day: 'Sunday', from: '11:00', to: '14:00' }] };
const twin = { name: 'Mona Adel', email: 'other-mona@x.com', availability: [{ day: 'Monday', from: '8:00', to: '9:00' }] };

test('a roster variant gets the availability of the one member whose name it fuzzily matches', () => {
  const result = resolveMissingAvailability([ahmed, mona], ['Ahmed Hassan 20230123', 'ahmed  hassan'], []);
  assert.deepStrictEqual(result, {
    'Ahmed Hassan 20230123': ahmed.availability,
    'ahmed  hassan': ahmed.availability,
  });
});

test('an ambiguous roster name is left empty rather than guessing between two members', () => {
  const result = resolveMissingAvailability([mona, twin], ['Mona Adel'], []);
  assert.deepStrictEqual(result, {});
});

test('a member already joined under their exact roster name is never reused for another slot', () => {
  // Roster contains both the exact member and a sloppier look-alike row: the exact one is
  // covered, so the variant must go empty rather than inherit anyone's availability.
  assert.deepStrictEqual(
    resolveMissingAvailability([ahmed], ['Ahmed Hassan'], ['Ahmed M. Hassan']),
    {},
  );
  // But a roster that never carried the exact name still resolves to him.
  assert.deepStrictEqual(
    resolveMissingAvailability([ahmed], ['Ahmed Hassan'], []),
    { 'Ahmed Hassan': ahmed.availability },
  );
});

test('an unknown roster name gets nothing, and junk input is ignored', () => {
  assert.deepStrictEqual(resolveMissingAvailability([ahmed, mona], ['Someone Else', 'TBD', 'BYE', '', null]), {});
});

test('the shipped availability map is keyed by display names only', () => {
  const map = sanitizePlayersAvailability({
    'Ahmed M. Hassan': [{ day: 'Sunday', from: '10:00', to: '11:00' }],
    'Mona Adel 20230123': [{ day: 'Monday', from: '9:00', to: '10:00' }],
    'm@x.com': [{ day: 'Monday', from: '9:00', to: '10:00' }],
  });
  assert.deepStrictEqual(Object.keys(map).sort(), ['Ahmed M. Hassan', 'Mona Adel']);
  assert.deepStrictEqual(map['Mona Adel'], [{ day: 'Monday', from: '9:00', to: '10:00' }]);
  assert.deepStrictEqual(sanitizePlayersAvailability(null), {});
});

test('the sanitized map answers the exact lookups the client makes from sanitized match names', () => {
  // This reproduces the Round-2 path end to end: the server strips IDs from match.white,
  // the client looks the stripped name up in the shipped map.
  const shipped = sanitizePlayersAvailability({
    'Ahmed M. Hassan': [{ day: 'Tuesday', from: '14:00', to: '17:00' }],
    'Mona Adel 20230123': [{ day: 'Tuesday', from: '15:00', to: '18:00' }],
  });
  const whiteAvail = shipped['Ahmed M. Hassan'] || shipped['ahmed m. hassan'] || [];
  const blackAvail = shipped['Mona Adel'] || shipped['mona adel'] || [];
  const slots = findCommonFreeSlots(whiteAvail, blackAvail);
  assert.strictEqual(slots.length, 1);
  assert.match(slots[0].label, /Tuesday: 3:00 PM . 5:00 PM .2h mutual free window/);
});

test('names that already matched exactly are not part of the fallback; overlap endpoints flow into the real algorithm', () => {
  // This is the shape the server produces once the join succeeds:
  const pAvailMap = { 'Ahmed Hassan 20230123': ahmed.availability, 'Mona Adel': mona.availability };
  const slots = findCommonFreeSlots(pAvailMap['Ahmed Hassan 20230123'], pAvailMap['Mona Adel']);
  assert.strictEqual(slots.length, 1);
  assert.strictEqual(slots[0].day, 'Sunday');
  assert.strictEqual(slots[0].from, '11:00 AM');
  assert.strictEqual(slots[0].to, '1:00 PM');
  assert.strictEqual(slots[0].durationLabel, '2h');

  // And empty input on either side stays empty — the old symptom.
  assert.deepStrictEqual(findCommonFreeSlots([], pAvailMap['Mona Adel']), []);
  assert.deepStrictEqual(findCommonFreeSlots(pAvailMap[undefined], pAvailMap['Mona Adel']), []);
});
