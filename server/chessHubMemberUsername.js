'use strict';

// Attaching a Chess.com username to a club member.
//
// Most members never link their own account, so the club needs to be able to do it
// for them. That is a trust-sensitive write: a mistyped username puts someone else's
// results on a member's record. Everything that decides whether a write is allowed
// lives here as pure functions so it can be tested without a database.

const USERNAME_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;

// Chess.com usernames are case-insensitive and displayed with the case the player
// chose, so we keep the case for display but compare lowercase.
const normalizeChessComUsername = (value) => {
  const raw = String(value || '').trim().replace(/^@/, '');
  if (!raw) return { valid: false, username: '', reason: 'Enter a Chess.com username.' };
  if (!USERNAME_PATTERN.test(raw)) {
    return { valid: false, username: raw, reason: 'A Chess.com username is 1 to 30 letters, numbers, hyphens or underscores.' };
  }
  return { valid: true, username: raw, key: raw.toLowerCase() };
};

// How the stored username got there. 'member' means the member connected it
// themselves through their profile; 'admin' means the club set it for them.
const usernameSource = (member) => {
  if (!member || !String(member.chessComUsername || '').trim()) return 'none';
  return String(member.chessComUsernameSetBy || '') === 'admin' ? 'admin' : 'member';
};

// Decides whether this attach is allowed. Returns a reason the admin can act on.
//
// The only refusal is the one that matters: a Chess.com account can belong to one
// member. Anything else saves straight away, because the club knows its members and
// a confirmation step between typing a username and it taking effect is friction
// with nothing behind it.
const planUsernameAttach = ({ target, owner = null }) => {
  if (!target) return { ok: false, error: 'Pick the member first.' };
  if (owner && String(owner._id) !== String(target._id)) {
    return {
      ok: false,
      conflict: true,
      error: `${owner.name || owner.email || 'Another member'} already has this Chess.com username. Clear it there first if it is wrong.`
    };
  }
  return { ok: true };
};

const initialsOf = (name) => {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

// Only absolute https URLs are accepted as an avatar; anything else falls back to
// initials rather than rendering a broken image or an unexpected host.
const safeAvatarUrl = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return '';
    return url.toString();
  } catch (_) {
    return '';
  }
};

module.exports = {
  USERNAME_PATTERN,
  normalizeChessComUsername,
  usernameSource,
  planUsernameAttach,
  initialsOf,
  safeAvatarUrl
};
