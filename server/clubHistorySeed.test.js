// Club-history seed integrity: the migration must be lossless (every static
// record represented) and idempotent (unique stableIds, no duplicates).
const test = require('node:test');
const assert = require('node:assert/strict');
const { CLUB_HISTORY_SEED, validateClubHistorySeed, slug } = require('./clubHistorySeed');

test('club history seed is structurally valid and unique', () => {
  assert.deepEqual(validateClubHistorySeed(CLUB_HISTORY_SEED), [], 'seed validation problems');
  const ids = CLUB_HISTORY_SEED.map((r) => r.stableId);
  assert.equal(new Set(ids).size, ids.length, 'stableIds must be unique');
});

test('club history seed preserves every historical record', () => {
  const winners = CLUB_HISTORY_SEED.filter((r) => r.kind === 'winner');
  const podiums = CLUB_HISTORY_SEED.filter((r) => r.kind === 'podium');
  const terms = CLUB_HISTORY_SEED.filter((r) => r.kind === 'highboard_term');

  // 19 champions gallery cards from the original static page
  assert.equal(winners.length, 19);
  assert.ok(winners.some((w) => w.name === 'Bosy Ayman' && w.trophies.includes('2x 🥇')));
  assert.ok(winners.every((w) => ['boys', 'girls'].includes(w.category)));

  // 6 curated podium slots (3 boys, 3 girls) with the tied-2nd structure intact
  assert.equal(podiums.length, 6);
  const boysSilver = podiums.find((p) => p.podium === 'boys' && p.place === 'silver');
  assert.equal(boysSilver.tied.length, 3);
  assert.ok(boysSilver.firstName);

  // 10 high board terms, 2017/2018 → 2026/2027, exactly one current term
  assert.equal(terms.length, 10);
  assert.equal(terms.filter((t) => t.isCurrent).length, 1);
  assert.ok(terms.some((t) => t.year === '2017/2018'));
  const current = terms.find((t) => t.isCurrent);
  assert.ok(current.members.some((m) => m.name === 'Ahmed Elkodariy' && m.role === 'President'));
});

test('slug helper produces stable lowercase ids', () => {
  assert.equal(slug('Bosy Ayman'), 'bosy-ayman');
  assert.equal(slug('2026/2027'), '2026-2027');
  assert.equal(slug('  Weird  Name!! '), 'weird-name');
});

// Tombstone filtering: admin deletions must survive server restarts.
const { filterSeedAgainstTombstones } = require('./clubHistorySeed');

test('filterSeedAgainstTombstones skips deleted stableIds and keeps the rest', () => {
  const seed = [
    { stableId: 'winner-a', kind: 'winner', name: 'A' },
    { stableId: 'winner-b', kind: 'winner', name: 'B' },
    { stableId: 'highboard-2026-2027', kind: 'highboard_term', year: '2026/2027' }
  ];
  const filtered = filterSeedAgainstTombstones(seed, ['winner-b']);
  assert.equal(filtered.length, 2);
  assert.deepEqual(filtered.map((r) => r.stableId), ['winner-a', 'highboard-2026-2027']);
  assert.equal(filterSeedAgainstTombstones(seed, []).length, 3);
  assert.equal(filterSeedAgainstTombstones(seed, null).length, 3);
  assert.deepEqual(filterSeedAgainstTombstones(null, []), []);
});
