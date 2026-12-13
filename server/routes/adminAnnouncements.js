// Admin announcements: the writes members end up seeing. Reads live in announcementsReads.js.
//
// Moved out of server.js unchanged: same paths, same capability gates, same cache clears, same
// response shape. The model, the gate helper and the announcement serializer are injected.

const express = require('express');
const mongoose = require('mongoose');
const { serializeAnnouncement } = require('../announcementResponse');

function registerAdminAnnouncementRoutes(app, {
  Announcement, requireCapability, clearCache, getVerifiedRequestUser, announcementSlug, parseAnnouncementImage
}) {
  app.get('/api/admin/announcements', requireCapability('announcements.manage'), async (req, res) => {
    try {
      const docs = await Announcement.find().select('-image.data').sort({ pinned: -1, updatedAt: -1 }).lean();
      return res.json(docs.map(serializeAnnouncement));
    } catch (error) {
      return res.status(500).json({ error: 'Failed to load announcements.' });
    }
  });

  const announcementWriteFields = (body, { forCreate }) => {
    const fields = {};
    if (forCreate || body.title !== undefined) {
      const title = String(body.title || '').trim();
      if (title.length < 3 || title.length > 140) {
        return { error: 'The title must be between 3 and 140 characters.' };
      }
      fields.title = title;
    }
    if (body.body !== undefined) fields.body = String(body.body || '').slice(0, 8000);
    if (body.category !== undefined) fields.category = String(body.category || 'club').slice(0, 40);
    if (body.categoryLabel !== undefined) fields.categoryLabel = String(body.categoryLabel || 'Club').slice(0, 40);
    if (body.link !== undefined) {
      const link = String(body.link || '').trim();
      if (link && !/^(\/[^\s]*|https?:\/\/[^\s]+)$/.test(link)) {
        return { error: 'The link must be a site path or a full https URL.' };
      }
      fields.link = link;
    }
    if (body.linkLabel !== undefined) fields.linkLabel = String(body.linkLabel || '').slice(0, 40);
    if (body.pinned !== undefined) fields.pinned = Boolean(body.pinned);
    return { fields };
  };

  app.post('/api/admin/announcements', requireCapability('announcements.manage'), express.json({ limit: '4mb' }), async (req, res) => {
    try {
      const { fields, error } = announcementWriteFields(req.body || {}, { forCreate: true });
      if (error) return res.status(400).json({ error });
      const slugBase = announcementSlug(fields.title);
      let slug = slugBase;
      for (let attempt = 2; attempt < 50; attempt += 1) {
        const clash = await Announcement.exists({ slug });
        if (!clash) break;
        slug = `${slugBase}-${attempt}`;
      }
      const created = await Announcement.create({
        ...fields,
        slug,
        status: 'draft',
        createdBy: String((await getVerifiedRequestUser(req))?.email || '')
      });
      if (fields.pinned) await Announcement.updateMany({ _id: { $ne: created._id } }, { $set: { pinned: false } });
      return res.status(201).json(serializeAnnouncement(created.toObject()));
    } catch (err) {
      console.error('Announcement create failed:', err.message);
      return res.status(500).json({ error: 'Failed to create the announcement.' });
    }
  });

  app.put('/api/admin/announcements/:id', requireCapability('announcements.manage'), express.json({ limit: '4mb' }), async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Invalid announcement id.' });
      }
      const { fields, error } = announcementWriteFields(req.body || {}, { forCreate: false });
      if (error) return res.status(400).json({ error });
      const updated = await Announcement.findByIdAndUpdate(req.params.id, { $set: fields }, { new: true, runValidators: true });
      if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
      if (fields.pinned === true) await Announcement.updateMany({ _id: { $ne: updated._id } }, { $set: { pinned: false } });
      return res.json(serializeAnnouncement(updated.toObject()));
    } catch (err) {
      return res.status(500).json({ error: 'Failed to save the announcement.' });
    }
  });

  app.post('/api/admin/announcements/:id/image', requireCapability('announcements.manage'), express.json({ limit: '4mb' }), async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Invalid announcement id.' });
      }
      const parsed = parseAnnouncementImage(req.body?.image);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      const updated = await Announcement.findByIdAndUpdate(
        req.params.id,
        { $set: { image: { data: parsed.buffer, contentType: parsed.contentType, version: parsed.version, byteSize: parsed.byteSize }, imagePath: '' } },
        { new: true }
      );
      if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
      return res.json(serializeAnnouncement(updated.toObject()));
    } catch (err) {
      return res.status(500).json({ error: 'Failed to save the picture.' });
    }
  });

  app.put('/api/admin/announcements/:id/publish', requireCapability('announcements.publish'), async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Invalid announcement id.' });
      }
      const publish = req.body?.publish !== false;
      const doc = await Announcement.findById(req.params.id);
      if (!doc) return res.status(404).json({ error: 'Announcement not found.' });
      doc.status = publish ? 'published' : 'draft';
      if (publish && !doc.publishedAt) doc.publishedAt = new Date();
      await doc.save();
      clearCache();
      return res.json(serializeAnnouncement(doc.toObject()));
    } catch (err) {
      return res.status(500).json({ error: 'Failed to change the announcement.' });
    }
  });

  app.delete('/api/admin/announcements/:id', requireCapability('announcements.publish'), async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Invalid announcement id.' });
      }
      const removed = await Announcement.findByIdAndDelete(req.params.id);
      if (!removed) return res.status(404).json({ error: 'Announcement not found.' });
      clearCache();
      return res.json({ deleted: true });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to delete the announcement.' });
    }
  });

}

module.exports = { registerAdminAnnouncementRoutes };
