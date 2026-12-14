const { buildClubTopPlayers } = require('../topPlayers');
const { stripStudentIdFromName } = require('../emailDelivery');

function registerCommunityReads(app, { User, CommunityPost, getCached, setCached, getVerifiedRequestUser }) {
  app.get('/api/community/stats', async (req, res) => {
    try {
      // Two collection counts per call, and the header asks on a timer for every visitor.
      const cachedStats = getCached('community_stats_v2');
      if (cachedStats) {
        res.set('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=15');
        return res.json(cachedStats);
      }
      const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000);
      const [total, realOnlineCount] = await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ lastSeen: { $gte: twoMinsAgo } }),
      ]);
      const stats = {
        success: true,
        totalTacticians: total,
        activeNow: realOnlineCount
      };
      setCached('community_stats_v2', stats, 10_000);
      res.set('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=15');
      res.json(stats);
    } catch (err) {
      res.set('Cache-Control', 'no-store').status(500).json({ error: 'Failed to fetch stats' });
    }
  });

  // GET: Club Top Players across 6 platform/time-control leaderboards (cached, DB-only, public fields only)
  app.get('/api/community/top-players', async (req, res) => {
    try {
      const cacheKey = 'community_top_players_v1';
      const cached = getCached(cacheKey);
      if (cached) {
        return res.json(cached);
      }

      const users = await User.find({
        email: { $ne: 'chesszc@zewailcity.edu.eg' },
        deactivatedAt: null,
        $or: [
          { chessComProfileLinked: true },
          { lichessUserId: { $exists: true, $nin: [null, ''] } }
        ]
      })
        .select(
          'name profileImage email chessComProfileLinked chessComUsername chessComRapidRating chessComBlitzRating chessComBulletRating chessComLastSyncedAt lichessUserId lichessProfileLinked lichessProfileLinkedAt lichessRapidRating lichessBlitzRating lichessBulletRating lichessLastSyncedAt ratingHistory deactivatedAt'
        )
        .lean();

      const payload = {
        success: true,
        boards: buildClubTopPlayers(users, { limit: 3 }),
        cachedAt: new Date().toISOString()
      };
      setCached(cacheKey, payload, 60 * 1000);
      return res.json(payload);
    } catch (err) {
      return res.status(500).json({ error: 'Failed to load club top players' });
    }
  });

  // Community posts: newest and most liked posts are ranked first.
  app.get('/api/community/posts', async (req, res) => {
    try {
      const viewer = await getVerifiedRequestUser(req);
      const viewerEmail = String(viewer?.email || '').trim().toLowerCase();
      const posts = await CommunityPost.find({}).sort({ createdAt: -1 }).limit(100).lean();
      posts.sort((a, b) => (b.likes?.length || 0) - (a.likes?.length || 0) || new Date(b.createdAt) - new Date(a.createdAt));
      res.json(posts.slice(0, 20).map(post => ({
        _id: post._id,
        authorName: stripStudentIdFromName(post.authorName),
        authorAvatar: post.authorAvatar,
        content: post.content,
        likes: post.likes?.length || 0,
        createdAt: post.createdAt,
        likedByViewer: !!viewerEmail && (post.likes || []).some(email => email.toLowerCase() === viewerEmail)
      })));
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch community posts' });
    }
  });
}

module.exports = { registerCommunityReads };
