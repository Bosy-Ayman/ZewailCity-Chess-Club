const DEADLINE_REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

const buildPuzzleAccuracyHistory = (tournaments, email) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !Array.isArray(tournaments)) return [];

  return tournaments.flatMap((tournament) => {
    const entry = (tournament.leaderboard || []).find(
      (player) => String(player.email || '').trim().toLowerCase() === normalizedEmail
    );
    if (!entry) return [];

    const puzzleCount = (tournament.puzzles || []).length;
    const solved = Math.max(0, Number(entry.solvedCount) || 0);
    const hasProgress = entry.progress !== null &&
      entry.progress !== undefined &&
      Number.isFinite(Number(entry.progress));
    const attempted = hasProgress
      ? Math.min(puzzleCount, Math.max(0, Number(entry.progress)))
      : entry.completed !== false
        ? puzzleCount
        : Math.min(solved, puzzleCount);
    if (attempted === 0) return [];

    const solvedCount = Math.min(solved, attempted);
    return [{
      tournamentId: String(tournament._id),
      title: tournament.title,
      week: tournament.startDate,
      solved: solvedCount,
      attempted,
      accuracy: Math.round((solvedCount / attempted) * 100)
    }];
  }).sort((a, b) => String(a.week || '').localeCompare(String(b.week || '')));
};

const getUtcWeekStart = (value = new Date()) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
};

const isWithinPuzzleReminderWindow = (endAt, now = new Date()) => {
  const timeToDeadline = new Date(endAt).getTime() - new Date(now).getTime();
  return timeToDeadline > 0 && timeToDeadline <= DEADLINE_REMINDER_WINDOW_MS;
};

module.exports = {
  buildPuzzleAccuracyHistory,
  getUtcWeekStart,
  isWithinPuzzleReminderWindow
};
