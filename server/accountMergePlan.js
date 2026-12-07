// Decides how to fold one member's duplicate accounts into a single surviving record.
//
// Pure and side-effect free so it can be reasoned about and tested without a database.
// The merge is additive only: an empty or zero value never overwrites real data, because
// the point is to recover the profile data that ended up on the wrong duplicate.
// Decides how to fold one member's duplicate accounts into a single surviving record.
//
// Pure and side-effect free so it can be reasoned about (and tested) without a database.
// The merge is additive only: an empty or zero value never overwrites real data, because
// the point is to recover data that ended up on the wrong duplicate.
const { canonicalizeEmail } = require('./emailIdentity');

const isFilled = (value) => {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return value > 0;
  if (value instanceof Date) return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return Boolean(value);
};

const PREFER_FILLED_FIELDS = [
  'name', 'idNumber', 'phone', 'major', 'batch', 'profileImage', 'role', 'playstyle',
  'bio', 'favOpening', 'chessTitle', 'linkedHistoricalName',
  'fideRating', 'fideId',
  'chessComRating', 'chessComRapidRating', 'chessComBlitzRating', 'chessComBulletRating',
  'chessComPlayerId', 'chessComUsername', 'chessComProfileLinked', 'chessComRatingType',
  'lichessRating', 'lichessRapidRating', 'lichessBlitzRating', 'lichessBulletRating',
  'lichessUsername', 'lichessUserId', 'lichessProfileLinkedAt', 'lichessRatingType',
  'ratingHistory'
];
const MAX_FIELD = ['verified', 'cheers', 'xpPoints'];
const slotKey = (slot) => [String(slot?.day || '').trim().toLowerCase(), slot?.from || '', slot?.to || ''].join('|');

const unionEmails = (primary, others) => {
  const retired = (others || []).map((u) => canonicalizeEmail(u?.email || '')).filter(Boolean);
  const primaryEmail = String(primary?.email || '').trim().toLowerCase();
  const collected = [primary, ...others].flatMap((u) => [u?.email, ...(u?.followers || []), ...(u?.following || [])]);
  const clean = collected.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim().toLowerCase());
  // A duplicate's own address must not linger once merged: it would keep the stale
  // identity alive inside followers/following lists.
  // A retired duplicate address is rewritten to the survivor. The survivor's own
  // address is NEVER rewritten: it must not decay into another identity.
  const rewritten = clean.map((v) => (retired.includes(canonicalizeEmail(v)) && v !== primaryEmail ? primaryEmail : v));
  return [...new Set(rewritten)];
};

const mergeAvailability = (primary, others) => {
  const merged = [];
  const seen = new Set();
  const sources = [primary, ...others].flatMap((u) => u?.availability || []);
  for (const slot of sources) {
    if (!slot || !slot.day || !slot.from || !slot.to) continue;
    const key = slotKey(slot);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ day: slot.day, from: slot.from, to: slot.to, note: slot.note || '' });
  }
  return merged;
};

const mergeClubRoles = (primary, others) => {
  const merged = [];
  const seen = new Set();
  const sources = [primary, ...others].flatMap((u) => u?.clubRoles || []);
  for (const role of sources) {
    if (!role || !role.department || !role.position) continue;
    const key = [role.department, role.position].join('|').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ department: role.department, position: role.position, assignedAt: role.assignedAt || new Date() });
  }
  return merged;
};

const buildMergePlan = (primary, duplicates) => {
  const others = duplicates || [];
  const fields = {};
  const tookFrom = [];

  for (const field of PREFER_FILLED_FIELDS) {
    if (isFilled(primary?.[field])) continue;
    const donor = others.find((u) => isFilled(u?.[field]));
    if (!donor) continue;
    fields[field] = donor[field];
    tookFrom.push({ field, from: donor.email });
  }

  for (const field of MAX_FIELD) {
    const best = Math.max(...[primary, ...others].map((u) => Number(u?.[field]) || 0));
    if (best > (Number(primary?.[field]) || 0)) {
      fields[field] = best;
      const donor = others.find((u) => (Number(u?.[field]) || 0) === best);
      tookFrom.push({ field, from: donor?.email || 'unknown' });
    }
  }

  const availability = mergeAvailability(primary, others);
  const followers = unionEmails(primary, others);
  const clubRoles = mergeClubRoles(primary, others);

  return {
    primaryEmail: primary?.email || '',
    duplicateEmails: others.map((u) => u?.email || ''),
    fields,
    availability,
    followers,
    clubRoles,
    availabilityGained: availability.length - ((primary?.availability || []).length),
    tookFrom
  };
};

module.exports = { buildMergePlan, isFilled, mergeAvailability, unionEmails, PREFER_FILLED_FIELDS, MAX_FIELD };