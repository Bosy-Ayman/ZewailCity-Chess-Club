const { buildClubTopPlayers } = require('../topPlayers');

// How many rows the full list may ask for. The club has tens of linked members, not thousands.
const FULL_BOARD_LIMIT = 500;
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
      const requestedFromQuery = () => Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 3, 1), FULL_BOARD_LIMIT);
      const cached = getCached(cacheKey);
      if (cached && cached.boards) {
        const limit = requestedFromQuery();
        const boards = {};
        for (const [key, rows] of Object.entries(cached.boards)) {
          boards[key] = rows.slice(0, limit).map((entry, index) => ({ ...entry, rank: index + 1 }));
        }
        return res.json({ success: true, boards, counts: cached.counts || {}, total: cached.total || 0, cachedAt: cached.cachedAt });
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

      // The section shows three per board; the full list asks for more. Both come from the
      // same full ranking, so a "See all N" count can never disagree with the rows it opens.
      const fullBoards = buildClubTopPlayers(users, { limit: FULL_BOARD_LIMIT });
      const counts = {};
      for (const key of Object.keys(fullBoards)) counts[key] = fullBoards[key].length;

      const cachedFull = { boards: fullBoards, counts, total: users.length };
      setCached(cacheKey, cachedFull, 60 * 1000);

      const requested = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 3, 1), FULL_BOARD_LIMIT);
      const boards = {};
      for (const [key, rows] of Object.entries(fullBoards)) {
        boards[key] = rows.slice(0, requested).map((entry, index) => ({ ...entry, rank: index + 1 }));
      }

      return res.json({
        success: true,
        boards,
        counts,
        total: users.length,
        cachedAt: new Date().toISOString()
      });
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
