// The badges on a member's profile, each one earned by a record the site already keeps.
//
// Every badge here reads a fact that some other part of the site already shows, so a badge can
// never disagree with the page it came from: the tournament badges come from the same
// achievement builder as the hero, the game badges from the head-to-head totals the statistics
// block uses, and the prediction, puzzle and club-night counts from the member badges endpoint
// that reads the same records as their own pages.
//
// A badge is unlocked only when its record proves it. A member with no data keeps every badge
// on the shelf, locked, with the honest count - the shelf is a thing to fill, not a thing that
// disappears.
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// The stored award strings read like "AAST University Championship (1st Place (Girls
// Champion))" or "Puzzle Challenge III (3rd Place)". Stored that way on purpose, they are hard
// to read on a badge, so the caption is rewritten as a sentence: the event, then the placing,
// with at most one set of brackets. What is stored is not touched.
const readAward = (raw) => {
  const text = String(raw || '').trim();
  if (!text) return { event: '', place: '', note: '' };
  const open = text.indexOf(' (');
  if (open === -1) return { event: text, place: '', note: '' };
  const event = text.slice(0, open).trim();
  let rest = text.slice(open + 2).trim();
  if (rest.endsWith(')')) rest = rest.slice(0, -1);
  let note = '';
  const inner = rest.lastIndexOf(' (');
  if (inner !== -1 && rest.endsWith(')')) {
    note = rest.slice(inner + 2, -1).trim();
    rest = rest.slice(0, inner).trim();
  }
  // Drop the medal emoji some stored awards carry in front of the placing.
  const place = rest.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\bPlace\b/g, 'place').trim();
  return { event, place, note };
};

const withNote = (award) => (award.note ? `${award.event} (${award.note})` : award.event);

const monthsSince = (value) => {
  const then = new Date(value);
  if (Number.isNaN(then.getTime())) return 0;
  const now = new Date();
  return (now.getFullYear() - then.getFullYear()) * 12 + (now.getMonth() - then.getMonth()) - (now.getDate() < then.getDate() ? 1 : 0);
};

export const buildClubBadges = ({
  profile,
  tournamentAchievements,
  activeTournaments = [],
  tournaments = [],
  headToHead = null,
  memberBadges = null
} = {}) => {
  const achievements = tournamentAchievements || {};
  const totals = (headToHead && headToHead.totals) || { games: 0, wins: 0, draws: 0, losses: 0 };
  const extra = memberBadges || {};
  const correctPicks = Number(extra?.predictions?.correct) || 0;
  const puzzleWeeks = Number(extra?.puzzleChallenges?.played) || 0;
  const clubNights = Number(extra?.clubNights?.played) || 0;
  const clubNightPodiums = Number(extra?.clubNights?.podiums) || 0;
  const cheers = Number(profile?.cheers) || 0;
  const roles = Array.isArray(profile?.clubRoles) ? profile.clubRoles.filter((role) => role && (role.position || role.department)) : [];
  const competitionCount = (Array.isArray(activeTournaments) ? activeTournaments.length : 0)
    + (Array.isArray(achievements.historicalList) ? achievements.historicalList.length : 0);
  const tenureMonths = monthsSince(profile?.createdAt);

  return [
    {
      key: 'student',
      emoji: '👑',
      name: 'Student',
      detail: 'Active Zewail City chess participant',
      unlocked: Boolean(profile)
    },
    {
      key: 'champion',
      emoji: '🏆',
      name: 'Tournament Champion',
      detail: achievements.isChampion
        ? (() => {
          const titles = (achievements.wonTournaments || []).map(readAward);
          if (titles.length === 1) return `1st place at ${withNote(titles[0])}`;
          return `Won ${plural(titles.length, 'championship', 'championships')}: ${titles.map(withNote).join(', ')}`;
        })()
        : 'Win first place in a club tournament to unlock',
      unlocked: Boolean(achievements.isChampion)
    },
    {
      key: 'podium',
      emoji: '🥈',
      name: 'Podium Finisher',
      detail: achievements.isPodium
        ? (() => {
          const finishes = (achievements.podiumTournaments || []).map(readAward);
          const described = finishes.map((award) => (award.place ? `${award.place} at ${award.event}` : award.event));
          return `${plural(described.length, 'top-3 finish', 'top-3 finishes')}: ${described.join(', ')}`;
        })()
        : 'Place in the top 3 of a club tournament to unlock',
      unlocked: Boolean(achievements.isPodium)
    },
    {
      key: 'competitor',
      emoji: '⚔️',
      name: 'Tournament Competitor',
      detail: competitionCount > 0
        ? `Competed in ${plural(competitionCount, 'championship', 'championships')}`
        : 'Enter one club tournament to unlock',
      unlocked: competitionCount > 0
    },
    {
      key: 'fide',
      emoji: '📊',
      name: 'FIDE rated',
      detail: Number(profile?.fideRating) > 0
        ? `FIDE rating ${profile.fideRating} on record`
        : 'Add a FIDE rating in your profile to unlock',
      unlocked: Number(profile?.fideRating) > 0
    },
    {
      key: 'chesscom',
      emoji: '♟️',
      name: 'Chess.com linked',
      detail: profile?.chessComProfileLinked
        ? `Linked as ${profile.chessComUsername || 'a Chess.com account'}`
        : 'Link your Chess.com account to unlock',
      unlocked: Boolean(profile?.chessComProfileLinked)
    },
    {
      key: 'lichess',
      emoji: '🐴',
      name: 'Lichess linked',
      detail: profile?.lichessUsername
        ? `Linked as @${profile.lichessUsername}`
        : 'Link your Lichess account to unlock',
      unlocked: Boolean(profile?.lichessUsername)
    },
    {
      key: 'first-game',
      emoji: '♜',
      name: 'First game',
      detail: Number(totals.games) > 0
        ? `${plural(Number(totals.games), 'recorded club game', 'recorded club games')}`
        : '0 of 1 played - finish one recorded club game',
      unlocked: Number(totals.games) > 0
    },
    {
      key: 'first-win',
      emoji: '🎯',
      name: 'First win',
      detail: Number(totals.wins) > 0
        ? `${plural(Number(totals.wins), 'win', 'wins')} on record`
        : '0 of 1 - win one recorded club game',
      unlocked: Number(totals.wins) > 0
    },
    {
      key: 'sharp-eye',
      emoji: '🧠',
      name: 'Sharp eye',
      detail: correctPicks > 0
        ? `${plural(correctPicks, 'correct pick', 'correct picks')} on match predictions`
        : '0 of 1 - predict a match winner correctly',
      unlocked: correctPicks > 0
    },
    {
      key: 'puzzle-solver',
      emoji: '🧩',
      name: 'Puzzle solver',
      detail: puzzleWeeks > 0
        ? `${plural(puzzleWeeks, 'weekly puzzle challenge', 'weekly puzzle challenges')} played`
        : '0 of 1 - take part in a weekly puzzle challenge',
      unlocked: puzzleWeeks > 0
    },
    {
      key: 'club-night',
      emoji: '🌙',
      name: 'Club night player',
      detail: clubNights > 0
        ? `${plural(clubNights, 'Chess Hub night', 'Chess Hub nights')} played`
        : '0 of 1 - play a Chess Hub club night',
      unlocked: clubNights > 0
    },
    {
      key: 'club-night-podium',
      emoji: '🥉',
      name: 'Club night podium',
      detail: clubNightPodiums > 0
        ? `Top 3 in ${plural(clubNightPodiums, 'club night', 'club nights')}`
        : '0 of 1 - finish top 3 in a Chess Hub night',
      unlocked: clubNightPodiums > 0
    },
    {
      key: 'committee',
      emoji: '🛡️',
      name: 'Club committee',
      detail: roles.length > 0
        ? `${roles[0].position || 'Committee'}${roles[0].department ? `, ${roles[0].department}` : ''}`
        : 'Serve on the club committee to unlock',
      unlocked: roles.length > 0
    },
    {
      key: 'cheered',
      emoji: '📣',
      name: 'Cheered by the club',
      detail: cheers > 0
        ? `${plural(cheers, 'cheer', 'cheers')} from other members`
        : '0 of 1 - earn a cheer from another member',
      unlocked: cheers > 0
    },
    {
      key: 'one-year',
      emoji: '🎂',
      name: 'One year at the club',
      detail: tenureMonths >= 12
        ? 'A full year as a member'
        : `${Math.min(Math.max(tenureMonths, 0), 11)} of 12 months as a member`,
      unlocked: tenureMonths >= 12
    }
  ];
};

export default buildClubBadges;
