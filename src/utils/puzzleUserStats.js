// The four numbers on a tactician's puzzle stats panel.
//
// They were counted by matching leaderboard and participant rows on their email address, but
// the public puzzle payload strips emails, so the match never succeeded and a member with
// 1065 points in the current challenge saw Total Score 0, Highest Score 0, Puzzles Cleared 0.
// The server marks the viewer's own rows with isSelf; that is the key to count by, and an
// email still works when a payload carries one.

export const isViewerPuzzleEntry = (entry, viewerEmail) => {
  if (!entry) return false;
  if (entry.isSelf === true) return true;
  const email = String(viewerEmail || "").trim().toLowerCase();
  const entryEmail = String(entry.email || "").trim().toLowerCase();
  return Boolean(email) && Boolean(entryEmail) && email === entryEmail;
};

export const computePuzzleUserStats = (tournaments = [], viewerEmail = "", { isLocallyMarked } = {}) => {
  const stats = { totalScore: 0, arenasPlayed: 0, highestScore: 0, solvedTotal: 0 };
  (Array.isArray(tournaments) ? tournaments : []).forEach((tournament) => {
    if (!tournament) return;
    const userEntry = (tournament.leaderboard || []).find((entry) => isViewerPuzzleEntry(entry, viewerEmail));
    const inParticipants = (tournament.participants || []).some((entry) => isViewerPuzzleEntry(entry, viewerEmail));
    const marked = typeof isLocallyMarked === "function" ? isLocallyMarked(tournament) : false;
    if (userEntry) {
      const score = Number(userEntry.score) || 0;
      stats.totalScore += score;
      stats.arenasPlayed += 1;
      stats.highestScore = Math.max(stats.highestScore, score);
      stats.solvedTotal += Number(userEntry.solvedCount) || 0;
    } else if (inParticipants || marked) {
      // Started the arena without a scored entry yet: it counts as played, not as cleared.
      stats.arenasPlayed += 1;
    }
  });
  return stats;
};
