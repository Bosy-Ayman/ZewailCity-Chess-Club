const normalizePlayerName = (name) => String(name || '').trim();
const normalizePublicPlayerName = (name) => normalizePlayerName(name)
  .replace(/\b(?:student\s*id|id(?:\s*(?:number|no\.?))?)\s*[:#-]?\s*\d{5,}\b/gi, ' ')
  .replace(/[[(]\s*#?\d{5,}\s*[)\]]/g, ' ')
  .replace(/\b\d{7,}\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const toPlainPredictionMatch = (match) =>
  typeof match?.toObject === 'function' ? match.toObject() : match;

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

const getPredictionMatchWinner = (match) => {
  const result = String(match?.result || '').trim().toLowerCase();
  if (!result || result === 'pending') return null;
  if (result.includes('armageddon: white') || result.includes('white wins') || result.includes('white won')) {
    return normalizePlayerName(match.white);
  }
  if (result.includes('armageddon: black') || result.includes('black wins') || result.includes('black won')) {
    return normalizePlayerName(match.black);
  }

  const score = result.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/);
  if (!score) return null;

  const whiteScore = Number(score[1]);
  const blackScore = Number(score[2]);
  if (whiteScore > blackScore) return normalizePlayerName(match.white);
  if (blackScore > whiteScore) return normalizePlayerName(match.black);
  return null;
};

// userNames: email -> display name. memberFaces: email -> { id, avatarUrl }, so a leader who is
// a member of the club can be shown with their face and linked to their profile, while a scorer
// whose account is gone gets neither.
const buildPredictionLeaderboard = (matches, predictions, userNames = new Map(), memberFaces = new Map()) => {
  const winnersByMatchId = new Map(
    getPredictionMatches(matches)
      .map((match) => [String(match._id), getPredictionMatchWinner(match)])
      .filter(([, winner]) => winner)
  );
  const scoresByEmail = new Map();
  const countedPredictions = new Set();

  (Array.isArray(predictions) ? predictions : []).forEach((prediction) => {
    const matchId = String(prediction.matchId || '');
    const email = String(prediction.voterEmail || '').trim().toLowerCase();
    const actualWinner = winnersByMatchId.get(matchId);
    const predictionKey = `${email}:${matchId}`;
    if (
      !email ||
      !actualWinner ||
      countedPredictions.has(predictionKey) ||
      String(prediction.winnerName || '').trim().toLowerCase() !== actualWinner.toLowerCase()
    ) return;

    countedPredictions.add(predictionKey);
    scoresByEmail.set(email, (scoresByEmail.get(email) || 0) + 1);
  });

  if (scoresByEmail.size === 0) return [];
  const leaderboard = Array.from(scoresByEmail, ([email, correctPredictions]) => ({
    privateSortKey: email,
    correctPredictions
  })).sort((left, right) =>
    right.correctPredictions - left.correctPredictions ||
    left.privateSortKey.localeCompare(right.privateSortKey)
  ).map((entry, index) => {
    const face = memberFaces instanceof Map ? memberFaces.get(entry.privateSortKey) : memberFaces?.[entry.privateSortKey];
    return {
      ...entry,
      // Real member names when known; 'Predictor N' only as a fallback for an
      // account that no longer exists.
      name: (userNames instanceof Map ? userNames.get(entry.privateSortKey) : userNames?.[entry.privateSortKey])
        || `Predictor ${index + 1}`,
      memberId: face && face.id ? String(face.id) : null,
      avatarUrl: face && face.avatarUrl ? String(face.avatarUrl) : ''
    };
  });
  let rank = 0;
  let previousScore = null;
  return leaderboard.reduce((topThree, entry, index) => {
    if (entry.correctPredictions !== previousScore) rank = index + 1;
    previousScore = entry.correctPredictions;
    if (rank <= 3) {
      topThree.push({
        name: entry.name,
        correctPredictions: entry.correctPredictions,
        rank,
        memberId: entry.memberId,
        avatarUrl: entry.avatarUrl
      });
    }
    return topThree;
  }, []);
};

const buildPredictionPersonalStats = (matches, predictions, voterEmail, userNames = new Map()) => {
  const normalizedEmail = String(voterEmail || '').trim().toLowerCase();
  if (!normalizedEmail) return null;

  const predictionMatches = getPredictionMatches(matches);
  const winnersByMatchId = new Map(
    predictionMatches
      .map((match) => [String(match._id), getPredictionMatchWinner(match)])
      .filter(([, winner]) => winner)
  );
  const predictionsByUserAndMatch = new Map();
  const participantEmails = new Set();

  (Array.isArray(predictions) ? predictions : []).forEach((prediction) => {
    const email = String(prediction.voterEmail || '').trim().toLowerCase();
    const matchId = String(prediction.matchId || '');
    if (!email || !winnersByMatchId.has(matchId)) return;
    participantEmails.add(email);
    predictionsByUserAndMatch.set(`${email}:${matchId}`, prediction);
  });

  if (!participantEmails.has(normalizedEmail)) {
    return { correctPredictions: 0, rank: null, participantCount: participantEmails.size, currentStreak: 0 };
  }

  // Count exactly the way the leaderboard does: one vote per voter per match, so a
  // legacy duplicate row (pre-unique-index) cannot make personal stats drift from the
  // leaderboard. The stored row is authoritative for which pick counted.
  const correctByEmail = new Map(Array.from(participantEmails, (email) => [email, 0]));
  const countedByVoterMatch = new Set();
  for (const prediction of predictions || []) {
    const email = String(prediction.voterEmail || '').trim().toLowerCase();
    const matchId = String(prediction.matchId || '');
    const predictionKey = `${email}:${matchId}`;
    const actualWinner = winnersByMatchId.get(matchId);
    if (
      countedByVoterMatch.has(predictionKey) ||
      !actualWinner ||
      String(prediction.winnerName || '').trim().toLowerCase() !== actualWinner.toLowerCase()
    ) continue;
    countedByVoterMatch.add(predictionKey);
    correctByEmail.set(email, (correctByEmail.get(email) || 0) + 1);
  }

  const standings = Array.from(participantEmails, (email) => ({
    email,
    correctPredictions: correctByEmail.get(email) || 0,
    name: normalizePublicPlayerName(userNames.get(email) || 'Club member') || 'Club member'
  })).sort((left, right) =>
    right.correctPredictions - left.correctPredictions ||
    left.name.localeCompare(right.name) ||
    left.email.localeCompare(right.email)
  );
  let rank = 0;
  let previousScore = null;
  const rankedStandings = standings.map((entry, index) => {
    if (entry.correctPredictions !== previousScore) rank = index + 1;
    previousScore = entry.correctPredictions;
    return { ...entry, rank };
  });

  let currentStreak = 0;
  for (const match of predictionMatches) {
    const matchId = String(match._id);
    const actualWinner = winnersByMatchId.get(matchId);
    if (!actualWinner) continue;
    const prediction = predictionsByUserAndMatch.get(`${normalizedEmail}:${matchId}`);
    if (!prediction || String(prediction.winnerName || '').trim().toLowerCase() !== actualWinner.toLowerCase()) {
      currentStreak = 0;
    } else {
      currentStreak += 1;
    }
  }

  const personalEntry = rankedStandings.find((entry) => entry.email === normalizedEmail);
  return {
    correctPredictions: personalEntry?.correctPredictions || 0,
    rank: personalEntry?.rank || null,
    participantCount: participantEmails.size,
    currentStreak
  };
};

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
    const whiteName = normalizePublicPlayerName(match.white);
    const blackName = normalizePublicPlayerName(match.black);
    const whiteKey = whiteName.toLowerCase();
    const blackKey = blackName.toLowerCase();
    const countVotesFor = (winnerKey) => matchVotes.reduce((total, vote) => {
      if (normalizePublicPlayerName(vote.winnerName).toLowerCase() !== winnerKey) return total;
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
      myVote: myVote ? normalizePublicPlayerName(myVote) : null,
      isOpen: match.isOpen !== false
    };
  });
};

// Full vote audit for tournament staff: every stored pick with the voter resolved to
// their member name. Emails are included — this is staff-only data.
const buildPredictionVoterAudit = (matches, predictions, userNames = new Map()) => {
  const matchesById = new Map(
    getPredictionMatches(matches).map((match) => [String(match._id), match])
  );
  return (Array.isArray(predictions) ? predictions : [])
    .map((prediction) => {
      const matchId = String(prediction.matchId || '');
      const match = matchesById.get(matchId);
      const voterEmail = String(prediction.voterEmail || '').trim().toLowerCase();
      if (!match || !voterEmail) return null;
      return {
        matchId,
        round: Number(match.round) || 1,
        white: normalizePlayerName(match.white),
        black: normalizePlayerName(match.black),
        voterName: String(userNames.get(voterEmail) || 'Club member').trim() || 'Club member',
        voterEmail,
        winnerName: normalizePlayerName(prediction.winnerName),
        updatedAt: prediction.updatedAt || prediction.createdAt || null
      };
    })
    .filter(Boolean)
    .sort((left, right) =>
      left.round - right.round ||
      left.matchId.localeCompare(right.matchId) ||
      left.voterName.localeCompare(right.voterName) ||
      left.voterEmail.localeCompare(right.voterEmail)
    );
};

const isPredictionAdminRole = (role) =>
  ['admin', 'president', 'vice_president'].includes(String(role || '').trim().toLowerCase());

module.exports = {
  buildPredictionVoterAudit,
  isPredictionAdminRole,
  buildPredictionSummaries,
  buildPredictionLeaderboard,
  buildPredictionPersonalStats,
  toPlainPredictionMatch,
  getOpenPredictionMatches,
  getPredictionMatchWinner,
  getPredictionMatches,
  isPredictionAnnouncementDue,
  isPredictionBeforeCutoff,
  isPredictionRoundReady,
};
