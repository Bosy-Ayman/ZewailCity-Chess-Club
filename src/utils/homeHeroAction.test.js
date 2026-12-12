import { getHomeHeroAction } from './homeHeroAction';

const now = new Date('2026-12-12T12:00:00');
const liveTournament = { _id: 'fixture-knockout', status: 'Ongoing' };
const open = { startDate: '2026-12-12', startTime: '10:00', endDate: '2026-12-12', endTime: '15:00' };
const action = (overrides = {}) => getHomeHeroAction({ isSignedIn: true, now, liveTournament, ...overrides });

test('guests still go to signup even when a puzzle is open', () => {
  expect(action({ isSignedIn: false, puzzleTournaments: [open] }).href).toBe('/signup');
});

test('an open puzzle takes priority over the live board', () => {
  expect(action({ puzzleTournaments: [open] }).href).toBe('/puzzlechallenge');
});

test('future and expired puzzles fall back to the actual live tournament', () => {
  expect(action({ puzzleTournaments: [{ ...open, startTime: '13:00' }, { ...open, endTime: '11:59' }] }).href)
    .toBe('/tournamentdetails?id=fixture-knockout');
});

test('no live action is invented when both options are unavailable', () => {
  expect(action({ liveTournament: { ...liveTournament, status: 'Completed' } })).toBeNull();
});
