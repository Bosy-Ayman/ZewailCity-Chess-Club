// Direct messages between members: the rules, kept apart from the routes so they can be
// tested on their own.
//
// Who may message whom:
//   - you may start or continue a conversation with someone you follow;
//   - anyone who follows you may start or continue one with you;
//   - someone you neither follow nor who follows you cannot message you.
// A block stops the other person messaging you again, whichever way the follow runs, and
// hides their messages from your list. Blocks are one-way: blocking does not unfollow, and
// unblocking restores whatever the follow relationship already allowed.

const clean = (value) => String(value == null ? '' : value).trim();
const key = (value) => clean(value).toLowerCase();

const MAX_BODY_LENGTH = 2000;

// Follower lists are stored as emails on the user document.
const follows = (user, otherEmail) => (user?.following || []).some((email) => key(email) === key(otherEmail));
const followedBy = (user, otherEmail) => (user?.followers || []).some((email) => key(email) === key(otherEmail));
const hasBlocked = (user, otherEmail) => (user?.blockedEmails || []).some((email) => key(email) === key(otherEmail));

// Whether `sender` may send to `recipient` right now, with the reason when not.
const messagePermission = (sender, recipient) => {
  if (!sender || !recipient) return { allowed: false, reason: 'Both members are required.' };
  const senderEmail = key(sender.email);
  const recipientEmail = key(recipient.email);
  if (!senderEmail || !recipientEmail) return { allowed: false, reason: 'Both members need an account email.' };
  if (senderEmail === recipientEmail) return { allowed: false, reason: 'You cannot message yourself.' };
  if (hasBlocked(recipient, senderEmail)) return { allowed: false, reason: 'This member is not accepting messages from you.' };
  if (hasBlocked(sender, recipientEmail)) return { allowed: false, reason: 'You blocked this member. Unblock them to message again.' };
  const senderFollows = follows(sender, recipientEmail);
  const recipientFollows = follows(recipient, senderEmail);
  if (senderFollows || recipientFollows) return { allowed: true, reason: '' };
  return { allowed: false, reason: 'You can only message someone you follow, or someone who follows you.' };
};

// Whether the two members may read their conversation: both sides of a thread, always.
const canReadConversation = (viewerEmail, otherEmail) => {
  const viewer = key(viewerEmail);
  const other = key(otherEmail);
  return Boolean(viewer && other && viewer !== other);
};

const cleanBody = (value) => {
  const body = String(value == null ? '' : value).replace(/\r\n/g, '\n').trim();
  if (!body) return { ok: false, reason: 'A message needs some text.' };
  if (body.length > MAX_BODY_LENGTH) return { ok: false, reason: `A message can be up to ${MAX_BODY_LENGTH} characters.` };
  return { ok: true, body };
};

// One conversation per other member: the newest message, how many of theirs are unread, and
// whether either side has blocked the other.
const buildConversations = ({ viewerEmail, viewer, messages, peopleByEmail }) => {
  const viewerKey = key(viewerEmail);
  const byOther = new Map();

  (messages || []).forEach((message) => {
    const sender = key(message.senderEmail);
    const recipient = key(message.recipientEmail);
    const other = sender === viewerKey ? recipient : sender;
    if (!other) return;
    if (!byOther.has(other)) {
      byOther.set(other, { otherEmail: other, lastMessage: message, unread: 0, messageCount: 0 });
    }
    const entry = byOther.get(other);
    entry.messageCount += 1;
    if (!entry.lastMessage || new Date(message.createdAt) > new Date(entry.lastMessage.createdAt)) {
      entry.lastMessage = message;
    }
    if (recipient === viewerKey && sender === other && !message.readAt) entry.unread += 1;
  });

  const conversations = Array.from(byOther.values()).map((entry) => {
    const person = peopleByEmail.get(entry.otherEmail) || {};
    const blockedByMe = hasBlocked(viewer, entry.otherEmail);
    const blockedMe = Boolean(person.blockedEmails && person.blockedEmails.some((email) => key(email) === viewerKey));
    return {
      email: entry.otherEmail,
      name: clean(person.name) || entry.otherEmail,
      photoUrl: person.photoUrl || '',
      lastMessage: {
        body: cleanBody(entry.lastMessage.body).body || clean(entry.lastMessage.body),
        sentAt: entry.lastMessage.createdAt,
        fromMe: key(entry.lastMessage.senderEmail) === viewerKey
      },
      unread: entry.unread,
      messageCount: entry.messageCount,
      blocked: blockedByMe || blockedMe,
      blockedByMe
    };
  });

  // Blocked conversations are hidden from the list entirely, per the agreed shape.
  return conversations
    .filter((conversation) => !conversation.blocked)
    .sort((a, b) => new Date(b.lastMessage.sentAt) - new Date(a.lastMessage.sentAt));
};

// Who the viewer may start a conversation with: the people they follow and the people who
// follow them, minus anyone blocked in either direction. The relationship is one-way in the
// data, so both lists are read and neither needs the other to be reciprocal.
const buildContacts = ({ viewer, people }) => {
  const viewerEmail = key(viewer?.email);
  const addresses = Array.from(new Set([
    ...(viewer?.following || []),
    ...(viewer?.followers || [])
  ].map((email) => key(email)).filter((email) => email && email !== viewerEmail)));
  const byEmail = new Map((people || []).map((person) => [key(person.email), person]));
  return addresses
    .map((email) => byEmail.get(email))
    .filter(Boolean)
    .filter((person) => !hasBlocked(viewer, person.email) && !hasBlocked(person, viewerEmail))
    .map((person) => ({ email: key(person.email), name: clean(person.name) || key(person.email), photoUrl: person.photoUrl || '' }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

const unreadTotal = ({ viewerEmail, messages }) => {
  const viewerKey = key(viewerEmail);
  return (messages || []).filter((message) => key(message.recipientEmail) === viewerKey && !message.readAt).length;
};

module.exports = {
  MAX_BODY_LENGTH,
  messagePermission,
  canReadConversation,
  cleanBody,
  buildConversations,
  buildContacts,
  unreadTotal,
  follows,
  followedBy,
  hasBlocked
};
