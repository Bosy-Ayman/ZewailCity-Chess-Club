const { stripStudentIdFromName } = require('./emailDelivery');

const isPairableName = (value) => {
  const name = String(value || '').trim();
  return Boolean(name && !['BYE', 'TBD'].includes(name.toUpperCase()) && !/^Winner of\b/i.test(name));
};

const normalizeName = (value) => stripStudentIdFromName(value).replace(/\s+/g, ' ').toLocaleLowerCase('en');

const getPairingIdentity = (match) => {
  if (!match || !isPairableName(match.white) || !isPairableName(match.black)) return null;
  const players = [normalizeName(match.white), normalizeName(match.black)].sort();
  return [Number(match.round) || 1, String(match.bracket || 'main').toLowerCase(), String(match.matchCode || '').toLowerCase(), ...players].join('|');
};

const getNewlyCreatedPairings = (existingMatches, candidateMatches) => {
  const seen = new Set((Array.isArray(existingMatches) ? existingMatches : []).map(getPairingIdentity).filter(Boolean));
  const fresh = [];
  for (const match of Array.isArray(candidateMatches) ? candidateMatches : []) {
    const identity = getPairingIdentity(match);
    if (!identity || seen.has(identity)) continue;
    seen.add(identity);
    fresh.push(match);
  }
  return fresh;
};

const getEntrantEligibilityRound = (tournament) => {
  const matches = Array.isArray(tournament?.matches) ? tournament.matches : [];
  if (!matches.length || !['ongoing', 'in progress', 'active'].includes(String(tournament?.status || '').toLowerCase())) return 1;
  const isKnockout = /knockout|elimination/i.test(String(tournament?.type || ''));
  if (isKnockout) return null;
  return Math.max(1, ...matches.map(match => Number(match.round) || 1)) + 1;
};

module.exports = { getEntrantEligibilityRound, getNewlyCreatedPairings, getPairingIdentity };
