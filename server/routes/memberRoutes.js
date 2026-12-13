// Member routes: a signed-in member's own notifications, and the community posts they write.
//
// Lifted out of server.js without changing a line of behaviour: same paths, same order, same
// status codes, same cache headers. The models and helpers are injected, so this module owns no
// schema and no connection state.

const express = require('express');
const { stripStudentIdFromName } = require('../emailDelivery');

function registerCommunityWriteRoutes(app, { User, CommunityPost, getVerifiedRequestUser }) {
  app.post('/api/community/posts', async (req, res) => {
    try {
      const signedInUser = await getVerifiedRequestUser(req);
      const authorEmail = String(signedInUser?.email || '').trim().toLowerCase();
      const content = (req.body.content || '').trim();
      if (!authorEmail) return res.status(401).json({ error: 'Sign in before posting.' });
      if (!content) return res.status(400).json({ error: 'Write a post first.' });
      if (content.length > 500) return res.status(400).json({ error: 'Posts must be 500 characters or fewer.' });
      const author = await User.findOne({ email: new RegExp(`^${authorEmail.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') });
      if (!author) return res.status(404).json({ error: 'Club member not found.' });
      const post = await CommunityPost.create({ authorEmail, authorName: author.name || authorEmail, authorAvatar: author.profileImage || '', content });
      const updatedAuthor = await User.findByIdAndUpdate(author._id, { $inc: { xpPoints: 5 } }, { new: true });
      res.status(201).json({
        _id: post._id,
        authorName: stripStudentIdFromName(post.authorName),
        authorAvatar: post.authorAvatar,
        content: post.content,
        likes: 0,
        createdAt: post.createdAt,
        likedByViewer: false,
        xpPoints: updatedAuthor?.xpPoints || 5
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to publish post' });
    }
  });

  app.post('/api/community/posts/:id/like', async (req, res) => {
    try {
      const signedInUser = await getVerifiedRequestUser(req);
      const email = String(signedInUser?.email || '').trim().toLowerCase();
      if (!email) return res.status(400).json({ error: 'Sign in to react to a post.' });
      const post = await CommunityPost.findById(req.params.id);
      if (!post) return res.status(404).json({ error: 'Post not found.' });
      const actor = await User.findOne({ email: new RegExp(`^${email.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') });
      if (!actor) return res.status(404).json({ error: 'Club member not found.' });
      const alreadyLiked = (post.likes || []).some(like => like.toLowerCase() === email);
      if (alreadyLiked) {
        post.likes = post.likes.filter(like => like.toLowerCase() !== email);
        await post.save();
        return res.json({ liked: false, likes: post.likes.length, xpPoints: actor.xpPoints || 0 });
      }
      post.likes.addToSet(email);
      await post.save();
      const updatedActor = await User.findByIdAndUpdate(actor._id, { $inc: { xpPoints: 1 } }, { new: true });
      res.json({ liked: true, likes: post.likes.length, xpPoints: updatedActor?.xpPoints || 1 });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update reaction' });
    }
  });

}

function registerNotificationRoutes(app, { Notification, getVerifiedRequestUser }) {
  app.get('/api/notifications', async (req, res) => {
    try {
      const user = await getVerifiedRequestUser(req);
      if (!user) return res.status(401).json({ error: 'Sign in to view notifications.' });
      const email = user.email;
      const notifications = await Notification.find({ recipientEmail: email.toLowerCase() })
        .select('type actorName actorAvatar message link read createdAt metadata')
        .sort({ createdAt: -1 })
        .limit(30);
      res.json(notifications);
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch notifications' });
    }
  });

  // POST: Mark all notifications as read for a user
  app.post('/api/notifications/mark-read', express.json(), async (req, res) => {
    try {
      const user = await getVerifiedRequestUser(req);
      if (!user) return res.status(401).json({ error: 'Sign in to update notifications.' });
      await Notification.updateMany({ recipientEmail: user.email.toLowerCase(), read: false }, { $set: { read: true } });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to mark notifications read' });
    }
  });

  // POST: Mark a single notification as read
  app.post('/api/notifications/mark-one-read', express.json(), async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'id required' });
      const user = await getVerifiedRequestUser(req);
      if (!user) return res.status(401).json({ error: 'Sign in to update notifications.' });
      await Notification.updateOne({ _id: id, recipientEmail: user.email.toLowerCase() }, { $set: { read: true } });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to mark notification read' });
    }
  });

  // DELETE: Delete a single notification
  app.delete('/api/notifications/:id', async (req, res) => {
    try {
      const { id } = req.params;
      if (!id) return res.status(400).json({ error: 'id required' });
      const user = await getVerifiedRequestUser(req);
      if (!user) return res.status(401).json({ error: 'Sign in to update notifications.' });
      await Notification.deleteOne({ _id: id, recipientEmail: user.email.toLowerCase() });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete notification' });
    }
  });

}

module.exports = { registerCommunityWriteRoutes, registerNotificationRoutes };
