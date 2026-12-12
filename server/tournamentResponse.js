const { stripStudentIdFromName } = require('./emailDelivery');
const { sanitizePlayersAvailability } = require('./availabilityJoin');
const { sanitizePublicPersonalData } = require('./publicUser');

const sanitizeTournamentNames = (tournament) => {
  if (!tournament || typeof tournament !== 'object') return tournament;
  const data = sanitizePublicPersonalData(tournament);
  const withoutPersonalContact = (entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const safeEntry = { ...entry };
    for (const key of ['email', 'phone', 'idNumber', 'studentId', 'studentID', 'fideId']) delete safeEntry[key];
    return safeEntry;
  };
  if (Array.isArray(data.playersList)) data.playersList = data.playersList.map(player => ({
    ...withoutPersonalContact(player), name: stripStudentIdFromName(player?.name)
  }));
  if (Array.isArray(data.registrations)) data.registrations = data.registrations.map(registration => ({
    ...withoutPersonalContact(registration), name: stripStudentIdFromName(registration?.name)
  }));
  if (Array.isArray(data.matches)) data.matches = data.matches.map(match => ({
    ...match,
    white: ['BYE', 'TBD'].includes(String(match?.white || '').toUpperCase()) || /^Winner of\b/i.test(String(match?.white || '')) ? match.white : stripStudentIdFromName(match?.white),
    black: ['BYE', 'TBD'].includes(String(match?.black || '').toUpperCase()) || /^Winner of\b/i.test(String(match?.black || '')) ? match.black : stripStudentIdFromName(match?.black)
  }));
  if (Array.isArray(data.podium)) data.podium = data.podium.map(player => ({ ...withoutPersonalContact(player), name: stripStudentIdFromName(player?.name) }));
  if (data.winner) data.winner = stripStudentIdFromName(data.winner);
  // Availability windows are schedule data, not contact data: ship a key-sanitized copy
  // so the mutual free-hours panel keeps working (an earlier privacy pass dropped the
  // map entirely and silently disabled the feature).
  const safePlayersAvailability = sanitizePlayersAvailability(data.playersAvailability);
  delete data.playersAvailability;
  if (Object.keys(safePlayersAvailability).length > 0) data.playersAvailability = safePlayersAvailability;
  for (const mapName of ['playerProfiles', 'playerAvatars']) {
    if (!data[mapName] || typeof data[mapName] !== 'object') continue;
    data[mapName] = Object.fromEntries(Object.entries(data[mapName]).map(([key, value]) => {
      if (key.includes('@')) return null;
      const safeKey = /\d{5,}/.test(key) ? stripStudentIdFromName(key) : key;
      const safeValue = value && typeof value === 'object' && value.name
        ? { ...value, name: stripStudentIdFromName(value.name) }
        : value;
      return [safeKey, safeValue];
    }).filter(Boolean));
  }
  return data;
};

module.exports = { sanitizeTournamentNames };
