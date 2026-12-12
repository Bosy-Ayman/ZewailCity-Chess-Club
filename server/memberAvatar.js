// One place that turns a member record into a picture URL the browser can load.
//
// The member payloads used to carry only profileImage, which is empty for anyone who never
// uploaded a photo, so every list fell back to a placeholder even when the member had a
// Chess.com face waiting at /api/members/:id/photo. The profile page built that URL itself;
// this is the same rule, in one place, so every list agrees.

const photoVersion = (member) => {
  const stamp = member && (member.chessComAvatarFetchedAt || member.photoUpdatedAt);
  const ms = stamp ? new Date(stamp).getTime() : 0;
  return Number.isFinite(ms) && ms > 0 ? String(ms) : '';
};

const memberAvatarUrl = (member) => {
  if (!member) return '';
  const own = String(member.profileImage || '').trim();
  if (own) return own;
  const id = member._id ? String(member._id) : '';
  if (!id) return '';
  // Only promise a URL when there is something behind it: the photo route serves the
  // linked Chess.com face, and otherwise redirects to the placeholder, which would cost a
  // request per member for nothing.
  const hasFace = Boolean(member.chessComAvatarUrl) ||
    (Boolean(member.chessComUsername) && member.chessComProfileLinked !== false);
  if (!hasFace) return '';
  const version = photoVersion(member);
  return `/api/members/${id}/photo${version ? `?v=${version}` : ''}`;
};

module.exports = { memberAvatarUrl };
