// One rule for every face on the site: the member's own uploaded picture, then the picture
// the server built for them (a linked Chess.com face, served from our own origin), then
// whatever that surface used before, which is usually a name map or the placeholder.
export const resolveMemberAvatar = (member, fallback = "") => {
  if (!member) return fallback || "/Icons/unknown.png";
  return member.profileImage || member.avatarUrl || fallback || "/Icons/unknown.png";
};
