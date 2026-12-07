// Tolerant player-name matching for roster operations.
//
// Names arrive from several places (registration form, pairing import, admin edits) and
// only some of them are normalised, so a strict string compare randomly refuses to match
// the row an admin is looking at. Student IDs, punctuation, spacing, casing and a repeated
// word must not change which player is meant.
const stripStudentIds = (value) => String(value || '')
  .replace(/\b\d{3,}\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const normalizePlayerKey = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();

const nameMatchKey = (value) => {
  const words = stripStudentIds(String(value || '').toLowerCase())
    .replace(/[\u2010-\u2015-]/g, ' ')
    .replace(/[_.,@|/()\[\]{}']+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  // 'Hassan Rashwan Rashwan' and 'Hassan Rashwan' are the same person: a word repeated
  // inside one name carries no information.
  return [...new Set(words)].join(' ');
};

const namesMatch = (a, b) => {
  const keyA = nameMatchKey(a);
  const keyB = nameMatchKey(b);
  return Boolean(keyA) && Boolean(keyB) && keyA === keyB;
};

// Used only to explain a failure to the admin, never to delete.
const findClosestName = (names, target) => {
  const wanted = new Set(nameMatchKey(target).split(' ').filter(Boolean));
  let best = null;
  let bestScore = 0;
  for (const name of names || []) {
    if (!name) continue;
    if (namesMatch(name, target)) return name;
    const score = nameMatchKey(name).split(' ').filter((word) => wanted.has(word)).length;
    if (score > bestScore) { bestScore = score; best = name; }
  }
  return bestScore > 0 ? best : null;
};

module.exports = { namesMatch, nameMatchKey, normalizePlayerKey, findClosestName };