import { defaultHistoricalEvents } from './historyArchive';
import { mergeCompletedTournamentHistory } from './completedTournamentHistory';

const completed = { _id: 'event-db', title: 'Kings Quest II Tournament', startDate: '2025-04-10', status: 'Completed' };
const count = (records) => records.filter((record) => record.category === 'tournament').length;

test('matches the archive by title and date, without double counting a copy in the feed', () => {
  const merged = mergeCompletedTournamentHistory(defaultHistoricalEvents, [completed, completed]);
  expect(count(merged)).toBe(count(defaultHistoricalEvents));
  expect(merged.filter((record) => record._id === completed._id)).toHaveLength(1);
  expect(merged.some((record) => record._id === 'hist-2025-kq2')).toBe(false);
});

test('matches a stable ID, preserves other event categories, and ignores an ongoing tournament', () => {
  const old = defaultHistoricalEvents.find((record) => record._id === 'hist-2025-kq2');
  const active = { _id: 'active', title: 'Current Tournament', status: 'Ongoing' };
  const changed = { ...completed, _id: old._id, title: 'Revised archive title' };
  const merged = mergeCompletedTournamentHistory(defaultHistoricalEvents, [changed, active], (record, archiveMatch) => ({ ...archiveMatch, ...record, category: 'tournament' }));
  expect(count(merged)).toBe(count(defaultHistoricalEvents));
  expect(merged.find((record) => record._id === old._id).image).toBe(old.image);
  expect(merged.filter((record) => record.category !== 'tournament')).toEqual(defaultHistoricalEvents.filter((record) => record.category !== 'tournament'));
  expect(merged.some((record) => record._id === active._id)).toBe(false);
});

test('keeps recurring tournaments on different dates and classifies live-only completions in History', () => {
  const nextEdition = { ...completed, _id: 'other-edition', startDate: '2026-04-10' };
  const merged = mergeCompletedTournamentHistory(defaultHistoricalEvents, [nextEdition]);
  expect(count(merged)).toBe(count(defaultHistoricalEvents) + 1);
  expect(merged.find((record) => record._id === nextEdition._id).category).toBe('tournament');
});

test('May King’s Quest IIII and October King Quest IV are different events', () => {
  const october = { _id: 'october-db', title: 'King Quest IV', startDate: '2026-10-12', status: 'Completed' };
  const records = mergeCompletedTournamentHistory(defaultHistoricalEvents, [october]);
  expect(count(records)).toBe(count(defaultHistoricalEvents) + 1);
  expect(records.find((record) => record._id === 'hist-2026-spring')).toMatchObject({ title: "King's Quest IIII Championship 2026", startDate: '2026-05-15' });
  expect(records.find((record) => record._id === october._id)).toMatchObject(october);
});
