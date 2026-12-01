const normalizePlayerName = (name) => String(name || '').trim();

const isRealTournamentPlayer = (name) => {
  const normalizedName = normalizePlayerName(name);
  return Boolean(
    normalizedName &&
    !['BYE', 'TBD'].includes(normalizedName.toUpperCase()) &&
    !/^Winner of\b/i.test(normalizedName)
  );
};

const hasRealPlayers = (match) =>
  isRealTournamentPlayer(match?.white) && isRealTournamentPlayer(match?.black);

const isOpenPredictionMatch = (match) =>
  Boolean(
    match?._id &&
    hasRealPlayers(match) &&
    (!match.result || String(match.result).trim().toLowerCase() === 'pending')
  );

const isPredictionBeforeCutoff = (matchStartTime, now = new Date()) => {
  if (!matchStartTime) return true;

  const startTime = new Date(matchStartTime).getTime();
  const currentTime = new Date(now).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(currentTime)) return false;

  return currentTime < startTime - 15 * 60 * 1000;
};

const isPredictionAnnouncementDue = (matchStartTime, now = new Date(), maxLeadTimeMs = 24 * 60 * 60 * 1000) => {
  if (!matchStartTime) return true;

  const startTime = new Date(matchStartTime).getTime();
  const currentTime = new Date(now).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(currentTime)) return false;

  const leadTime = startTime - currentTime;
  return leadTime > 0 && leadTime <= maxLeadTimeMs;
};

const getPredictionMatches = (matches) =>
  (Array.isArray(matches) ? matches : []).filter((match) =>
    Boolean(match?._id && hasRealPlayers(match))
  );

const getOpenPredictionMatches = (matches) =>
  (Array.isArray(matches) ? matches : []).filter(isOpenPredictionMatch);

const isPredictionRoundReady = (matches) => {
  if (!Array.isArray(matches) || matches.length === 0) return false;

  const allPairingsResolved = matches.every((match) => {
    if (hasRealPlayers(match)) return true;

    const white = normalizePlayerName(match.white).toUpperCase();
    const black = normalizePlayerName(match.black).toUpperCase();
    return (white === 'BYE' && isRealTournamentPlayer(match.black)) ||
      (black === 'BYE' && isRealTournamentPlayer(match.white));
  });

  return allPairingsResolved && matches.some(hasRealPlayers);
};

const buildPredictionSummaries = (matches, votes, voterEmail) => {
  const normalizedEmail = String(voterEmail || '').trim().toLowerCase();
  return getPredictionMatches(matches).map((match) => {
    const matchId = String(match._id);
    const matchVotes = (votes || []).filter((vote) => String(vote.matchId) === matchId);
    const whiteName = normalizePlayerName(match.white);
    const blackName = normalizePlayerName(match.black);
    const whiteKey = whiteName.toLowerCase();
    const blackKey = blackName.toLowerCase();
    const countVotesFor = (winnerKey) => matchVotes.reduce((total, vote) => {
      if (String(vote.winnerName || '').trim().toLowerCase() !== winnerKey) return total;
      const count = Number(vote.count);
      return total + (Number.isFinite(count) ? count : 1);
    }, 0);
    const whiteVotes = countVotesFor(whiteKey);
    const blackVotes = countVotesFor(blackKey);
    const totalVotes = whiteVotes + blackVotes;
    const whitePercent = totalVotes ? Math.round((whiteVotes / totalVotes) * 100) : 0;
    const myVote = normalizedEmail
      ? matchVotes.find((vote) => String(vote.voterEmail || '').trim().toLowerCase() === normalizedEmail)?.winnerName || null
      : null;

    return {
      matchId,
      round: Number(match.round) || 1,
      white: whiteName,
      black: blackName,
      totalVotes,
      whiteVotes,
      blackVotes,
      whitePercent,
      blackPercent: totalVotes ? 100 - whitePercent : 0,
      myVote,
      isOpen: match.isOpen !== false
    };
  });
};

module.exports = {
  buildPredictionSummaries,
  getOpenPredictionMatches,
  getPredictionMatches,
  isPredictionAnnouncementDue,
  isPredictionBeforeCutoff,
  isPredictionRoundReady
};
