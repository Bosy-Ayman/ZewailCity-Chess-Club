const announcementImageUrl = (doc) => {
  if (doc?.image?.data && doc.image.contentType) {
    return `/api/announcements/${encodeURIComponent(doc.slug)}/image?v=${doc.image.version || ''}`;
  }
  return doc?.imagePath || '';
};

const serializeAnnouncement = (doc) => ({
  id: String(doc._id),
  slug: doc.slug,
  title: doc.title,
  body: doc.body || '',
  category: doc.category || 'club',
  categoryLabel: doc.categoryLabel || 'Club',
  link: doc.link || '',
  linkLabel: doc.linkLabel || '',
  pinned: Boolean(doc.pinned),
  status: doc.status || 'draft',
  publishedAt: doc.publishedAt || null,
  date: doc.publishedAt
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date(doc.publishedAt))
    : '',
  image: announcementImageUrl(doc),
  hasImage: Boolean(doc?.image?.data || doc?.imagePath)
});

module.exports = { serializeAnnouncement };
