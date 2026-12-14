const { stripStudentIdFromName } = require('./emailDelivery');
const { memberAvatarUrl } = require('./memberAvatar');

const TOP_PLAYER_BOARDS = [
  {
    key: 'chessComRapid',
    platform: 'chesscom',
    platformLabel: 'Chess.com',
    timeControl: 'rapid',
    timeControlLabel: 'Rapid',
    ratingField: 'chessComRapidRating',
    syncField: 'chessComLastSyncedAt',
  },
  {
    key: 'chessComBlitz',
    platform: 'chesscom',
    platformLabel: 'Chess.com',
    timeControl: 'blitz',
    timeControlLabel: 'Blitz',
    ratingField: 'chessComBlitzRating',
    syncField: 'chessComLastSyncedAt',
  },
  {
    key: 'chessComBullet',
    platform: 'chesscom',
    platformLabel: 'Chess.com',
    timeControl: 'bullet',
    timeControlLabel: 'Bullet',
    ratingField: 'chessComBulletRating',
    syncField: 'chessComLastSyncedAt',
  },
  {
    key: 'lichessRapid',
    platform: 'lichess',
    platformLabel: 'Lichess',
    timeControl: 'rapid',
    timeControlLabel: 'Rapid',
    ratingField: 'lichessRapidRating',
    syncField: 'lichessLastSyncedAt',
  },
  {
    key: 'lichessBlitz',
    platform: 'lichess',
    platformLabel: 'Lichess',
    timeControl: 'blitz',
    timeControlLabel: 'Blitz',
    ratingField: 'lichessBlitzRating',
    syncField: 'lichessLastSyncedAt',
  },
  {
    key: 'lichessBullet',
    platform: 'lichess',
    platformLabel: 'Lichess',
    timeControl: 'bullet',
    timeControlLabel: 'Bullet',
    ratingField: 'lichessBulletRating',
    syncField: 'lichessLastSyncedAt',
  },
];

const CLUB_SYSTEM_EMAIL = 'chesszc@zewailcity.edu.eg';

const isPublicMemberProfile = (user) => {
  if (!user || typeof user !== 'object') return false;
  if (String(user.email || '').trim().toLowerCase() === CLUB_SYSTEM_EMAIL) return false;
  if (user.isPublicProfile === false || user.publicProfile === false) return false;
  if (user.hideFromDirectory === true || user.hideFromLeaderboard === true) return false;
  if (String(user.profileVisibility || '').trim().toLowerCase() === 'private') return false;
  // A deactivated account is off the leaderboards. Its past tournament results are not.
  if (user.deactivatedAt) return false;
  return true;
};

const isPlatformConnected = (user, platform) => {
  if (!user) return false;
  if (platform === 'chesscom') {
    return Boolean(user.chessComProfileLinked && String(user.chessComUsername || '').trim());
  }
  if (platform === 'lichess') {
    return Boolean(
      user.lichessProfileLinked ||
      (user.lichessUserId && String(user.lichessUserId).trim())
    );
  }
  return false;
};

const resolveLastSyncedAt = (user, platform) => {
  if (!user) return null;
  const directSync = platform === 'chesscom' ? user.chessComLastSyncedAt : user.lichessLastSyncedAt;
  if (directSync) {
    const d = new Date(directSync);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  const history = Array.isArray(user.ratingHistory) ? user.ratingHistory : [];
  const prefix = platform === 'chesscom' ? 'chesscom' : 'lichess';
  let latestMs = 0;
  for (const entry of history) {
    const src = String(entry?.source || '').toLowerCase();
    if (!src.startsWith(prefix) || src.includes('disconnect')) continue;
    const ms = new Date(entry?.recordedAt || 0).getTime();
    if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
  }
  if (latestMs > 0) return new Date(latestMs).toISOString();

  if (platform === 'lichess' && user.lichessProfileLinkedAt) {
    const d = new Date(user.lichessProfileLinkedAt);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  return null;
};

const buildClubTopPlayers = (users = [], { limit = 3 } = {}) => {
  const safeUsers = Array.isArray(users) ? users.filter(isPublicMemberProfile) : [];
  const boards = {};

  for (const board of TOP_PLAYER_BOARDS) {
    const ranked = safeUsers
      .filter((user) => isPlatformConnected(user, board.platform))
      .map((user) => {
        const rating = Number(user[board.ratingField] || 0);
        if (!Number.isFinite(rating) || rating <= 0) return null;
        const cleanName = stripStudentIdFromName(user.name || '') || 'Club Member';
        return {
          _id: String(user._id || ''),
          name: cleanName,
          profileImage: memberAvatarUrl(user),
          avatarUrl: memberAvatarUrl(user),
          rating: Math.round(rating),
          lastSyncedAt: resolveLastSyncedAt(user, board.platform),
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (b.rating !== a.rating) return b.rating - a.rating;
        const aSync = a.lastSyncedAt ? new Date(a.lastSyncedAt).getTime() : 0;
        const bSync = b.lastSyncedAt ? new Date(b.lastSyncedAt).getTime() : 0;
        if (bSync !== aSync) return bSync - aSync;
        return a.name.localeCompare(b.name);
      })
      .slice(0, limit)
      .map((entry, idx) => ({
        rank: idx + 1,
        ...entry,
      }));

    boards[board.key] = ranked;
  }

  return boards;
};

module.exports = {
  TOP_PLAYER_BOARDS,
  isPublicMemberProfile,
  isPlatformConnected,
  resolveLastSyncedAt,
  buildClubTopPlayers,
};
