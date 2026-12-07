// Resolving a roster/match player name to a member account.
//
// Match pairings and rosters carry names typed at registration or by staff ("Ahmed
// Hassan 20230123"), while accounts store a canonical name that drifts from that
// spelling. Exact matching silently drops one side of every such pairing: no schedule
// email, no reminder, nothing. The helper below picks the one member whose
// ID-stripped name words all appear in the roster name, and refuses to guess when two
// different members fit.
const { nameMatchKey } = require('./playerNameMatch');

// candidates: [{ _id?, name, email }]; rosterName: the string from the match/roster.
// Returns the single fitting candidate, or null when none or several fit.
const pickNameMatch = (candidates, rosterName) => {
  const rosterWords = String(nameMatchKey(rosterName) || '').split(' ').filter(Boolean);
  if (!rosterWords.length) return null;
  const rosterSet = new Set(rosterWords);
  const fitting = (candidates || []).filter((candidate) => {
    const userWords = String(nameMatchKey(candidate?.name) || '').split(' ').filter(Boolean);
    if (!userWords.length) return false;
    const userSet = new Set(userWords);
    // Names drift in both directions (a middle word dropped from either side):
    // accept when either word set contains the other.
    return rosterWords.every((word) => userSet.has(word)) || userWords.every((word) => rosterSet.has(word));
  });
  if (!fitting.length) return null;
  const distinctEmails = new Set(fitting.map((c) => String(c.email || '').trim().toLowerCase()));
  return distinctEmails.size === 1 ? fitting[0] : null;
};

module.exports = { pickNameMatch };
