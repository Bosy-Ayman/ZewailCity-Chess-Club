const LIVE_MATCH_WINDOW_MS = 2 * 60 * 60 * 1000;

const parseScheduledStart = (matchTime, tournamentStartDate, now) => {
  if (typeof matchTime !== "string") return null;

  const value = matchTime.trim();
  const timeMatch = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!timeMatch) return null;

  let hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const meridiem = (timeMatch[3] || "").toUpperCase();
  if (minute > 59) return null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "PM" && hour !== 12) hour += 12;
    if (meridiem === "AM" && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }

  const datePart = value
    .replace(timeMatch[0], "")
    .replace(/T\s*$/, "")
    .replace(/[,\s]+$/, "")
    .trim();
  const isoDate = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let year;
  let month;
  let day;

  if (isoDate) {
    year = Number(isoDate[1]);
    month = Number(isoDate[2]);
    day = Number(isoDate[3]);
  } else {
    const monthDate = datePart.match(/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?$/i);
    if (!monthDate) return null;

    const monthIndex = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
      .indexOf(monthDate[1].slice(0, 3).toLowerCase());
    if (monthIndex === -1) return null;

    const startYear = String(tournamentStartDate || "").match(/^(\d{4})/);
    year = Number(monthDate[3] || (startYear ? startYear[1] : now.getFullYear()));
    month = monthIndex + 1;
    day = Number(monthDate[2]);
  }

  const scheduledAt = new Date(year, month - 1, day, hour, minute);
  if (
    scheduledAt.getFullYear() !== year ||
    scheduledAt.getMonth() !== month - 1 ||
    scheduledAt.getDate() !== day
  ) {
    return null;
  }
  return scheduledAt;
};

const hasRealPlayers = (match) => [match.white, match.black].every((player) => {
  const name = String(player || "").trim();
  return name &&
    !["bye", "tbd"].includes(name.toLowerCase()) &&
    !/^winner\s+of\b/i.test(name);
});

export const getLiveTournamentMatches = (tournament, now = new Date()) => {
  const matches = (tournament?.matches || [])
    .filter((match) =>
      (!match.result || String(match.result).trim().toLowerCase() === "pending") &&
      hasRealPlayers(match)
    )
    .map((match) => ({
      match,
      scheduledAt: parseScheduledStart(match.matchTime, tournament.startDate, now)
    }))
    .filter((entry) => entry.scheduledAt)
    .sort((a, b) => a.scheduledAt - b.scheduledAt);

  const liveMatches = matches.filter(({ scheduledAt }) =>
    scheduledAt <= now && now - scheduledAt < LIVE_MATCH_WINDOW_MS
  );
  if (liveMatches.length) {
    return { matches: liveMatches, phase: "live" };
  }

  const nextMatch = matches.find(({ scheduledAt }) => scheduledAt > now);
  if (!nextMatch) {
    return { matches: [], phase: "none" };
  }

  return {
    matches: matches.filter(({ scheduledAt }) => scheduledAt.getTime() === nextMatch.scheduledAt.getTime()),
    phase: "upcoming"
  };
};

export const getCurrentTournamentRound = (tournament, now = new Date()) => {
  if (!tournament) return null;
  const scheduledMatches = getLiveTournamentMatches(tournament, now).matches;
  const scheduledRound = scheduledMatches.map(match => Number(match.round)).find(Number.isInteger);
  if (scheduledRound) return scheduledRound;

  const realMatches = (tournament.matches || []).filter(hasRealPlayers);
  const pendingRounds = realMatches
    .filter(match => !match.result || String(match.result).trim().toLowerCase() === 'pending')
    .map(match => Number(match.round))
    .filter(Number.isInteger)
    .sort((left, right) => left - right);
  if (pendingRounds.length) return pendingRounds[0];

  const completedRounds = realMatches.map(match => Number(match.round)).filter(Number.isInteger);
  if (completedRounds.length) return Math.max(...completedRounds) + 1;
  const configuredRound = Number(tournament.currentRound);
  return Number.isInteger(configuredRound) && configuredRound > 0 ? configuredRound : null;
};
