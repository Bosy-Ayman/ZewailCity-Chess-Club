export const getHomeHeroAction = ({ isSignedIn, puzzleTournaments = [], liveTournament, now }) => {
  if (!isSignedIn) return { label: 'Join the club', href: '/signup', icon: '♟' };
  const hasOpenPuzzle = puzzleTournaments.some((puzzle) => {
    if (!puzzle?.startDate) return false;
    const start = new Date(`${puzzle.startDate}T${puzzle.startTime || '00:00'}:00`);
    const end = puzzle.endDate ? new Date(`${puzzle.endDate}T${puzzle.endTime || '23:59'}:59`) : null;
    return start <= now && (!end || end >= now);
  });
  if (hasOpenPuzzle) return { label: "Play this week's puzzle", href: '/puzzlechallenge', icon: '🧩' };
  if (liveTournament?._id && ['Ongoing', 'In Progress'].includes(liveTournament.status)) {
    return { label: 'Watch the live board', href: `/tournamentdetails?id=${encodeURIComponent(liveTournament._id)}`, icon: '♟' };
  }
  return null;
};
