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
  // A team carries the same contact details a player row does, so it goes through the same
  // strip: the team name, captain name and member names stay, the emails do not.
  if (Array.isArray(data.teams)) data.teams = data.teams.map(team => ({
    ...withoutPersonalContact(team),
    name: stripStudentIdFromName(team?.name),
    captainName: stripStudentIdFromName(team?.captainName),
    members: Array.isArray(team?.members) ? team.members.map(member => ({
      ...withoutPersonalContact(member),
      name: stripStudentIdFromName(member?.name)
    })) : []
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


const crypto = require('crypto');

// Tournament images are stored as base64 data URLs. Shipping one inside the document made
// every tournament response about 130 KB bigger than it needed to be, and the browser could
// not cache it: it came again with every read. The document now carries imageUrl instead,
// and the bytes are fetched once and cached for a year.
//
// Nothing is migrated. A record that still holds an inline image keeps working exactly as
// before: the URL decodes the stored value on the fly, so no document ever renders blank.
const INLINE_IMAGE = /^data:([^;,]*)(;base64)?,/i;

const tournamentImageVersion = (image) =>
  crypto.createHash('sha1').update(image).digest('hex').slice(0, 12);

const applyTournamentImageUrl = (tournament) => {
  if (!tournament || typeof tournament !== 'object') return tournament;
  const image = typeof tournament.image === 'string' ? tournament.image.trim() : '';
  if (!image) return tournament;
  if (INLINE_IMAGE.test(image)) {
    tournament.imageUrl = `/api/tournaments/${tournament._id}/image?v=${tournamentImageVersion(image)}`;
    delete tournament.image;
    return tournament;
  }
  // Already a plain URL: hand it over in the one field the client reads.
  tournament.imageUrl = image;
  delete tournament.image;
  return tournament;
};

// Puzzle tournaments carry their own image field, so they need their own route. Same rule:
// the document ships imageUrl, the bytes come once from a URL that never changes.
const applyPuzzleImageUrl = (tournament) => {
  if (!tournament || typeof tournament !== 'object') return tournament;
  const image = typeof tournament.image === 'string' ? tournament.image.trim() : '';
  if (!image) return tournament;
  if (INLINE_IMAGE.test(image)) {
    tournament.imageUrl = `/api/puzzle-tournaments/${tournament._id}/image?v=${tournamentImageVersion(image)}`;
    delete tournament.image;
    return tournament;
  }
  tournament.imageUrl = image;
  delete tournament.image;
  return tournament;
};

const decodeInlineImage = (image) => {
  const match = typeof image === 'string' ? image.match(/^data:([^;,]*)(;base64)?,([\s\S]*)$/i) : null;
  if (!match) return null;
  const [, mime, base64, payload] = match;
  try {
    const buffer = base64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
    if (!buffer.length) return null;
    return { mime: mime || 'image/png', buffer };
  } catch (err) {
    return null;
  }
};

module.exports = { sanitizeTournamentNames, applyTournamentImageUrl, applyPuzzleImageUrl, decodeInlineImage, tournamentImageVersion };
