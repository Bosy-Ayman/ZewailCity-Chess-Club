const { stripStudentIdFromName } = require('./emailDelivery');
const { memberAvatarUrl } = require('./memberAvatar');

const PUBLIC_USER_FIELDS = [
  '_id', 'name', 'role', 'profileImage', 'fideRating', 'chessComRating',
  'chessComRapidRating', 'chessComBlitzRating', 'chessComBulletRating',
  'chessComProfileLinked', 'chessComUsername', 'lichessRating', 'lichessRapidRating',
  'lichessBlitzRating', 'lichessBulletRating', 'lichessUsername', 'lichessProfileLinked',
  'chessTitle', 'major', 'batch', 'bio', 'favOpening', 'playstyle', 'verified',
  'cheers', 'xpPoints', 'clubRoles',
  // Public archive link the member picks in Profile settings; the Hall of Fame
  // modal needs it to show the right account instead of guessing from the name.
  'linkedHistoricalName'
];

const PRIVATE_PUBLIC_KEYS = new Set([
  'email', 'phone', 'phonenumber', 'idnumber', 'studentid', 'studentidnumber', 'voteremail',
  'actoremail', 'recipientemail', 'fromemail', 'fideid', 'followers', 'following',
  'availability', 'challenges', 'password', 'googleid', 'lichessuserid'
]);

const sanitizePublicPersonalData = (value) => {
  if (Array.isArray(value)) return value.map(sanitizePublicPersonalData);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  if (typeof value.toHexString === 'function' || value._bsontype === 'ObjectId' || value._bsontype === 'ObjectID') {
    return value.toString();
  }
  return Object.entries(value).reduce((safe, [key, entry]) => {
    if (PRIVATE_PUBLIC_KEYS.has(key.toLowerCase())) return safe;
    safe[key] = key.toLowerCase() === 'name' && typeof entry === 'string'
      ? stripStudentIdFromName(entry)
      : sanitizePublicPersonalData(entry);
    return safe;
  }, {});
};

const toPublicUser = (user, { isOnline = false, isChampion = false, wonTournaments = [], isFollowing = false, followsViewer = false, isSelf = false } = {}) => {
  const source = typeof user?.toObject === 'function' ? user.toObject() : (user || {});
  const safe = Object.fromEntries(PUBLIC_USER_FIELDS
    .filter(field => source[field] !== undefined)
    .map(field => [field, source[field]]));
  // The face the browser should load, whatever the member's picture came from.
  safe.avatarUrl = memberAvatarUrl(source);
  // profileImage used to carry the picture itself. Anything still reading that field gets the
  // same URL instead of the bytes, so no face disappears and nothing has to change on the client.
  if (safe.profileImage !== undefined) safe.profileImage = safe.avatarUrl;
  safe.isOnline = Boolean(isOnline);
  safe.isChampion = Boolean(isChampion);
  safe.wonTournaments = Array.isArray(wonTournaments) ? wonTournaments : [];
  safe.isFollowing = Boolean(isFollowing);
  safe.followsViewer = Boolean(followsViewer);
  safe.isSelf = Boolean(isSelf);
  safe.followersCount = Number(user?.followersCount ?? source.followers?.length ?? 0);
  safe.followingCount = Number(user?.followingCount ?? source.following?.length ?? 0);
  return safe;
};

const toPublicNetworkUser = (user) => {
  const safe = toPublicUser(user);
  delete safe.major;
  delete safe.batch;
  delete safe.bio;
  delete safe.favOpening;
  delete safe.playstyle;
  delete safe.clubRoles;
  delete safe.lastSeen;
  return safe;
};

module.exports = { toPublicUser, toPublicNetworkUser, sanitizePublicPersonalData };
