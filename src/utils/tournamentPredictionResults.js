const getActualMatchOutcome = (result) => {
  const normalizedResult = String(result || '').trim().toLowerCase();
  if (!normalizedResult || normalizedResult === 'pending' || normalizedResult === 'tbd') {
    return { type: 'pending', label: 'Pending' };
  }

  if (normalizedResult.includes('armageddon: white') || normalizedResult.includes('white wins') || normalizedResult.includes('white won')) {
    return { type: 'white', label: 'White wins' };
  }
  if (normalizedResult.includes('armageddon: black') || normalizedResult.includes('black wins') || normalizedResult.includes('black won')) {
    return { type: 'black', label: 'Black wins' };
  }
  if (normalizedResult.includes('double forfeit') || normalizedResult === '0-0' || normalizedResult === '0 - 0') {
    return { type: 'no-winner', label: 'No winner' };
  }
  if (['1/2-1/2', '1/2 - 1/2', '½ - ½', '0.5-0.5', '0.5 - 0.5', 'draw'].includes(normalizedResult)) {
    return { type: 'draw', label: 'Draw' };
  }

  const score = normalizedResult.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/);
  if (score) {
    const whiteScore = Number(score[1]);
    const blackScore = Number(score[2]);
    if (whiteScore > blackScore) return { type: 'white', label: 'White wins' };
    if (blackScore > whiteScore) return { type: 'black', label: 'Black wins' };
    return { type: 'draw', label: 'Draw / tied score' };
  }

  return { type: 'unknown', label: String(result).trim() };
};

export const getCrowdPredictionComparison = (match, summary = {}) => {
  const whiteVotes = Math.max(0, Number(summary.whiteVotes) || 0);
  const blackVotes = Math.max(0, Number(summary.blackVotes) || 0);
  const actualOutcome = getActualMatchOutcome(match?.result);
  let crowdPick = '';

  if (whiteVotes > blackVotes) crowdPick = String(match?.white || '');
  if (blackVotes > whiteVotes) crowdPick = String(match?.black || '');

  let comparisonLabel = 'No crowd pick';
  let comparisonType = 'no-pick';
  let isScored = false;
  let isCorrect = null;
  if (actualOutcome.type === 'pending') {
    comparisonLabel = 'Awaiting result';
    comparisonType = 'pending';
  } else if (whiteVotes === blackVotes && whiteVotes > 0) {
    comparisonLabel = 'Crowd tied';
    comparisonType = 'tie';
  } else if (actualOutcome.type === 'draw') {
    comparisonLabel = 'Draw';
    comparisonType = 'draw';
  } else if (actualOutcome.type === 'no-winner' || actualOutcome.type === 'unknown') {
    comparisonLabel = 'Not scored';
    comparisonType = 'unscored';
  } else if (crowdPick) {
    const actualWinner = actualOutcome.type === 'white' ? match.white : match.black;
    isCorrect = crowdPick.trim().toLowerCase() === String(actualWinner || '').trim().toLowerCase();
    isScored = true;
    comparisonLabel = isCorrect ? 'Correct pick' : 'Missed';
    comparisonType = isCorrect ? 'correct' : 'incorrect';
  }

  return {
    crowdPick: crowdPick || (comparisonType === 'tie' ? 'Tie' : 'No votes'),
    actualResult: actualOutcome.type === 'white'
      ? String(match?.white || actualOutcome.label)
      : actualOutcome.type === 'black'
        ? String(match?.black || actualOutcome.label)
        : actualOutcome.label,
    comparisonLabel,
    comparisonType,
    isScored,
    isCorrect
  };
};

export const summarizeCrowdPredictionResults = (rows) => {
  const scoredRows = (Array.isArray(rows) ? rows : []).filter((row) => row.isScored);
  const correct = scoredRows.filter((row) => row.isCorrect).length;
  return {
    correct,
    scored: scoredRows.length,
    accuracy: scoredRows.length ? Math.round((correct / scoredRows.length) * 100) : null
  };
};

