// Direct messages between members. Inbox, not live chat: the page polls its own reads while
// it is open, and nothing here holds a socket.
//
// Only the two people in a conversation can read it: every read is filtered by the signed-in
// member's own email, so no message is reachable through a public API. The rules live in
// ../directMessages and are tested there.

const {
  messagePermission, canReadConversation, cleanBody, buildConversations, buildContacts, unreadTotal, hasBlocked
} = require('../directMessages');

function registerMessageRoutes(app, deps) {
  const { User, DirectMessage, getVerifiedRequestUser, memberPhotoUrl, pushToMember } = deps;

  // The signed-in member, with the fields the rules actually read. The verified request user
  // carries only email, role and clubRoles, so following, followers and blockedEmails have to
  // be read from the document itself - otherwise nobody can message anybody.
  const requireMember = async (req, res) => {
    const user = await getVerifiedRequestUser(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in to use messages.' });
      return null;
    }
    const full = await User.findById(user._id)
      .select('name email following followers blockedEmails profileImage photoUpdatedAt')
      .lean();
    if (!full) {
      res.status(401).json({ error: 'Sign in to use messages.' });
      return null;
    }
    return full;
  };

  // Emails are stored with whatever case the member typed, so matching is case-insensitive.
  const emailMatchers = (addresses) => addresses.map((address) => ({
    email: new RegExp(`^${String(address).replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i')
  }));

  const findMember = async (email) => {
    const clean = String(email || '').trim();
    if (!clean) return null;
    const escaped = clean.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    return User.findOne({ email: new RegExp(`^${escaped}$`, 'i') });
  };

  const photoFor = (user) => {
    try {
      return user ? memberPhotoUrl(user) || '' : '';
    } catch (error) {
      return '';
    }
  };

  // The list of conversations, newest first, with unread counts.
  app.get('/api/messages/conversations', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const viewerEmail = String(viewer.email || '').toLowerCase();
      const messages = await DirectMessage.find({
        $or: [{ senderEmail: viewerEmail }, { recipientEmail: viewerEmail }]
      }).sort({ createdAt: -1 }).limit(2000).lean();

      const otherEmails = Array.from(new Set(messages.map((message) => (
        String(message.senderEmail).toLowerCase() === viewerEmail ? message.recipientEmail : message.senderEmail
      ))));
      const people = otherEmails.length
        ? await User.find({ $or: emailMatchers(otherEmails) }).select('name email profileImage photoUpdatedAt followers following blockedEmails').lean()
        : [];
      const peopleByEmail = new Map(people.map((person) => [String(person.email).toLowerCase(), {
        ...person,
        photoUrl: photoFor(person)
      }]));

      res.json({
        conversations: buildConversations({ viewerEmail, viewer, messages, peopleByEmail }),
        unread: unreadTotal({ viewerEmail, messages })
      });
    } catch (error) {
      console.error('Message list error:', error);
      res.status(500).json({ error: 'Could not load your messages.' });
    }
  });

  // The unread count on its own, for the nav entry.
  app.get('/api/messages/unread-count', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const viewerEmail = String(viewer.email || '').toLowerCase();
      const unread = await DirectMessage.countDocuments({ recipientEmail: viewerEmail, readAt: null });
      res.json({ unread });
    } catch (error) {
      console.error('Unread count error:', error);
      res.status(500).json({ error: 'Could not count your messages.' });
    }
  });

  // Who you may start a conversation with: the people you follow and the people who follow
  // you, which is exactly the rule the send endpoint enforces.
  app.get('/api/messages/contacts', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const viewerEmail = String(viewer.email || '').toLowerCase();
      const addresses = Array.from(new Set([
        ...(viewer.following || []),
        ...(viewer.followers || [])
      ].map((email) => String(email || '').toLowerCase()).filter((email) => email && email !== viewerEmail)));
      if (!addresses.length) return res.json({ contacts: [] });
      const people = await User.find({ $or: emailMatchers(addresses) })
        .select('name email profileImage photoUpdatedAt blockedEmails')
        .lean();
      const contacts = buildContacts({
        viewer,
        people: people.map((person) => ({ ...person, photoUrl: photoFor(person) }))
      });
      res.json({ contacts });
    } catch (error) {
      console.error('Message contacts error:', error);
      res.status(500).json({ error: 'Could not load who you can message.' });
    }
  });

  // One conversation, and marking the other person's messages as read.
  app.get('/api/messages/with/:email', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const viewerEmail = String(viewer.email || '').toLowerCase();
      const otherEmail = String(req.params.email || '').trim().toLowerCase();
      if (!canReadConversation(viewerEmail, otherEmail)) {
        return res.status(400).json({ error: 'That is not a conversation you can open.' });
      }
      const other = await findMember(otherEmail);
      if (!other) return res.status(404).json({ error: 'That member was not found.' });

      const messages = await DirectMessage.find({
        $or: [
          { senderEmail: viewerEmail, recipientEmail: otherEmail },
          { senderEmail: otherEmail, recipientEmail: viewerEmail }
        ]
      }).sort({ createdAt: 1 }).limit(500).lean();

      await DirectMessage.updateMany(
        { senderEmail: otherEmail, recipientEmail: viewerEmail, readAt: null },
        { $set: { readAt: new Date() } }
      );

      const permission = messagePermission(viewer, other);
      res.json({
        with: {
          email: String(other.email || '').toLowerCase(),
          name: other.name || other.email,
          photoUrl: photoFor(other)
        },
        messages: messages.map((message) => ({
          id: String(message._id),
          body: message.body,
          sentAt: message.createdAt,
          fromMe: String(message.senderEmail).toLowerCase() === viewerEmail,
          readAt: message.readAt
        })),
        canReply: permission.allowed,
        blockedByMe: hasBlocked(viewer, otherEmail),
        blockedMe: hasBlocked(other, viewerEmail)
      });
    } catch (error) {
      console.error('Conversation read error:', error);
      res.status(500).json({ error: 'Could not open that conversation.' });
    }
  });

  // Sending.
  app.post('/api/messages', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const recipient = await findMember(req.body?.to);
      if (!recipient) return res.status(404).json({ error: 'That member was not found.' });
      const permission = messagePermission(viewer, recipient);
      if (!permission.allowed) return res.status(403).json({ error: permission.reason });
      const cleaned = cleanBody(req.body?.body);
      if (!cleaned.ok) return res.status(400).json({ error: cleaned.reason });

      const message = await DirectMessage.create({
        senderEmail: String(viewer.email || '').toLowerCase(),
        senderName: viewer.name || '',
        recipientEmail: String(recipient.email || '').toLowerCase(),
        recipientName: recipient.name || '',
        body: cleaned.body,
        readAt: null,
        createdAt: new Date()
      });

      // A push to the person who received it, when their device asked for notifications.
      // Fire and forget: a push that fails must never fail the message.
      if (typeof pushToMember === 'function') {
        const { buildMessagePush } = require('../pushNotifications');
        pushToMember({
          email: recipient.email,
          payload: buildMessagePush({
            fromName: viewer.name || viewer.email,
            body: cleaned.body,
            url: `/messages?with=${encodeURIComponent(String(viewer.email || '').toLowerCase())}`
          })
        }).catch(() => {});
      }

      res.status(201).json({
        message: {
          id: String(message._id),
          body: message.body,
          sentAt: message.createdAt,
          fromMe: true,
          readAt: null
        }
      });
    } catch (error) {
      console.error('Message send error:', error);
      res.status(500).json({ error: 'Could not send that message.' });
    }
  });

  // Blocking stops the other person messaging again and hides the conversation.
  app.post('/api/messages/block/:email', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const otherEmail = String(req.params.email || '').trim().toLowerCase();
      if (!canReadConversation(String(viewer.email || '').toLowerCase(), otherEmail)) {
        return res.status(400).json({ error: 'That is not a member you can block.' });
      }
      await User.updateOne({ _id: viewer._id }, { $addToSet: { blockedEmails: otherEmail } });
      res.json({ blocked: true, email: otherEmail });
    } catch (error) {
      console.error('Block error:', error);
      res.status(500).json({ error: 'Could not block that member.' });
    }
  });

  app.delete('/api/messages/block/:email', async (req, res) => {
    try {
      const viewer = await requireMember(req, res);
      if (!viewer) return;
      const otherEmail = String(req.params.email || '').trim().toLowerCase();
      await User.updateOne({ _id: viewer._id }, { $pull: { blockedEmails: otherEmail } });
      res.json({ blocked: false, email: otherEmail });
    } catch (error) {
      console.error('Unblock error:', error);
      res.status(500).json({ error: 'Could not unblock that member.' });
    }
  });
}

module.exports = { registerMessageRoutes };
