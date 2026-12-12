const { serializeAnnouncement } = require('../announcementResponse');

function registerAnnouncementsReads(app, { Announcement, ensureAnnouncementSeed, ANNOUNCEMENT_IMAGE_TYPES }) {
  app.get('/api/announcements', async (req, res) => {
    try {
      await ensureAnnouncementSeed();
      const docs = await Announcement.find({ status: 'published' })
        .select('-image.data')
        .sort({ pinned: -1, publishedAt: -1 })
        .lean();
      res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
      return res.json(docs.map(serializeAnnouncement));
    } catch (error) {
      console.error('Announcements read failed:', error.message);
      return res.status(500).json({ error: 'Failed to load announcements.' });
    }
  });

  app.get('/api/announcements/:slug', async (req, res) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      if (!/^[a-z0-9-]{1,80}$/.test(slug)) return res.status(400).json({ error: 'Invalid announcement.' });
      const doc = await Announcement.findOne({ slug, status: 'published' }).select('-image.data').lean();
      if (!doc) return res.status(404).json({ error: 'Announcement not found.' });
      return res.json(serializeAnnouncement(doc));
    } catch (error) {
      return res.status(500).json({ error: 'Failed to load the announcement.' });
    }
  });

  // The picture route serves one thing only: the bytes stored on an announcement, with
  // the content type stored beside them. No path, no id lookup into another collection,
  // and nothing at all when the document has no image.
  app.get('/api/announcements/:slug/image', async (req, res) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      if (!/^[a-z0-9-]{1,80}$/.test(slug)) return res.status(400).end();
      const doc = await Announcement.findOne({ slug }).select('image imagePath').lean();
      if (!doc) return res.status(404).end();
      if (!doc?.image?.data || !doc.image.contentType) {
        // A seeded announcement whose picture already ships with the site.
        if (doc.imagePath) return res.redirect(302, doc.imagePath);
        return res.status(404).end();
      }
      if (!ANNOUNCEMENT_IMAGE_TYPES.includes(String(doc.image.contentType))) return res.status(404).end();
      res.set({
        'Content-Type': doc.image.contentType,
        'Content-Length': String(doc.image.data.length),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(doc.image.data);
    } catch (error) {
      return res.status(500).end();
    }
  });
}

module.exports = { registerAnnouncementsReads };
