// Joining stored member availability onto a tournament roster.
//
// Tournament rosters carry names written by humans at registration or admin entry time
// ("Ahmed Hassan 20230123", dropped middle names, odd casing), while a member's
// availability is stored on their user document under their canonical name. An exact
// string join misses every such variant, and the mutual free-hours feature then goes
// quiet for that player.
//
// The fallback below fills only the gaps. A roster name matches a member when every
// ID-stripped word of the roster name appears in the member's name ("Ahmed Hassan
// 20230123" matches "Ahmed M. Hassan"), which is how a human reads the roster. A match
// is used only when exactly one member fits: two members both fitting means the roster
// name cannot be resolved safely and stays empty rather than guessing.
const { nameMatchKey } = require('./playerNameMatch');
const { stripStudentIdFromName } = require('./emailDelivery');

// The tournament detail response ships the availability map so the scheduling panel can
// show mutual free hours. Availability windows are schedule data, not contact data, but
// the map's keys are raw player identifiers: student-ID suffixes are stripped and
// email-keyed entries are dropped, matching how the sanitizer already treats profiles.

const wordsOf = (value) => new Set(String(nameMatchKey(value) || '').split(/\s+/).filter(Boolean));

const rosterNameFits = (rosterName, userName) => {
  const rosterWords = wordsOf(rosterName);
  if (!rosterWords.size) return false;
  const userWords = wordsOf(userName);
  for (const word of rosterWords) if (!userWords.has(word)) return false;
  return true;
};

// missingNames: roster names (trimmed) that the exact join left without an entry.
// users: member documents with { name, email, availability }.
// Returns { [rosterName]: availability } for unambiguous matches only.
const resolveMissingAvailability = (users, missingNames, coveredNames = []) => {
  const coveredKeys = new Set((coveredNames || []).map((n) => String(nameMatchKey(n) || '')));
  const fallback = {};
  for (const rosterName of missingNames || []) {
    if (!rosterName) continue;
    let match = null;
    let ambiguous = false;
    for (const user of users || []) {
      // A member whose own name is already on the roster under its exact spelling has been
      // joined; a second slot must not inherit their availability.
      if (coveredKeys.has(String(nameMatchKey(user?.name) || ''))) continue;
      if (!rosterNameFits(rosterName, user?.name)) continue;
      if (match) {
        // Two rows of the same member are fine; two different members is not.
        if (String(match.email || '') === String(user.email || '')) continue;
        ambiguous = true;
        break;
      }
      match = user;
    }
    if (match && !ambiguous) fallback[rosterName] = match.availability || [];
  }
  return fallback;
};

const sanitizePlayersAvailability = (map) => {
  if (!map || typeof map !== 'object') return {};
  return Object.fromEntries(Object.entries(map).map(([key, value]) => {
    if (key.includes('@')) return null; // email-keyed entries never leave the server
    return [/\d{5,}/.test(key) ? stripStudentIdFromName(key) : key, value];
  }).filter(Boolean));
};

module.exports = { resolveMissingAvailability, rosterNameFits, sanitizePlayersAvailability };
