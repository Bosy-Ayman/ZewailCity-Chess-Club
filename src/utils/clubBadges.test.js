// The badge shelf: every badge must be earned by a record, and a member with no data must see
// the whole shelf, locked, with honest counts.
import { buildClubBadges } from './clubBadges';

const byKey = (badges) => Object.fromEntries(badges.map((badge) => [badge.key, badge]));

const emptyMember = {
  profile: { name: 'New Member', createdAt: new Date().toISOString(), cheers: 0, clubRoles: [] },
  tournamentAchievements: { isChampion: false, isPodium: false, wonTournaments: [], podiumTournaments: [], historicalList: [] },
  activeTournaments: [],
  tournaments: [],
  headToHead: null,
  memberBadges: null
};

describe('club badges', () => {
  test('keeps every badge on the shelf for a member with no records, all locked', () => {
    const badges = buildClubBadges(emptyMember);
    expect(badges).toHaveLength(16);
    const unlocked = badges.filter((badge) => badge.unlocked).map((badge) => badge.key);
    // Student is the one badge every account earns by existing.
    expect(unlocked).toEqual(['student']);
    expect(byKey(badges)['first-game'].detail).toMatch(/0 of 1/);
    expect(byKey(badges)['sharp-eye'].detail).toMatch(/0 of 1/);
  });

  test('unlocks the badges a real record proves', () => {
    const badges = byKey(buildClubBadges({
      profile: {
        name: 'Bosy Ayman',
        createdAt: '2026-08-26T19:09:01.754Z',
        cheers: 2,
        fideRating: 1520,
        chessComProfileLinked: true,
        chessComUsername: 'bosy',
        lichessUsername: 'Poussy147',
        clubRoles: [{ department: 'Executive High Board', position: 'President' }]
      },
      tournamentAchievements: {
        isChampion: true,
        isPodium: true,
        wonTournaments: ['Friday Puzzle Challenge'],
        podiumTournaments: ['Puzzle Challenge III'],
        historicalList: [{ title: 'Friday Puzzle Challenge' }]
      },
      activeTournaments: [{}],
      tournaments: [{}],
      headToHead: { totals: { games: 5, wins: 4, draws: 1, losses: 0 } },
      memberBadges: {
        predictions: { correct: 9 },
        puzzleChallenges: { played: 2 },
        clubNights: { played: 3, podiums: 1 }
      }
    }));

    expect(badges.fide.unlocked).toBe(true);
    expect(badges.fide.detail).toContain('1520');
    expect(badges.chesscom.unlocked).toBe(true);
    expect(badges.lichess.unlocked).toBe(true);
    expect(badges['first-game'].unlocked).toBe(true);
    expect(badges['first-game'].detail).toContain('5');
    expect(badges['first-win'].unlocked).toBe(true);
    expect(badges['sharp-eye'].unlocked).toBe(true);
    expect(badges['sharp-eye'].detail).toContain('9');
    expect(badges['puzzle-solver'].unlocked).toBe(true);
    expect(badges['club-night'].unlocked).toBe(true);
    expect(badges['club-night-podium'].unlocked).toBe(true);
    expect(badges.committee.unlocked).toBe(true);
    expect(badges.cheered.unlocked).toBe(true);
    // Joined Aug 2026: a year has not passed, so this one stays locked with the count.
    expect(badges['one-year'].unlocked).toBe(false);
    expect(badges['one-year'].detail).toMatch(/of 12 months/);
  });

  test('a zero count never unlocks a badge', () => {
    const badges = byKey(buildClubBadges({
      ...emptyMember,
      headToHead: { totals: { games: 0, wins: 0, draws: 0, losses: 0 } },
      memberBadges: { predictions: { correct: 0 }, puzzleChallenges: { played: 0 }, clubNights: { played: 0, podiums: 0 } }
    }));
    expect(badges['first-game'].unlocked).toBe(false);
    expect(badges['first-win'].unlocked).toBe(false);
    expect(badges['club-night-podium'].unlocked).toBe(false);
  });
});
