// Which member picture belongs to which tournament player.
//
// A tournament stores the name a member registered with, and that is not always the name on their
// account: "John" on the bracket is "John Ossama" on the account, "Momen Mohamed Darwish" is
// "Momen Darwish [ION]". Reading only the account name loses those faces, so the page, the results
// table and the bracket picture all resolve them here, the same way, from the registration records
// the tournament already holds.

// The email and the registered names behind every registration in this tournament.
const collectRegistrationIndex = (registrations) => {
  const registrationEmails = new Set();
  const registrationNamesByEmail = new Map();
  (Array.isArray(registrations) ? registrations : []).forEach((registration) => {
    const email = String((registration && registration.email) || '').trim().toLowerCase();
    if (!email) return;
    registrationEmails.add(email);
    const name = String((registration && registration.name) || '').trim();
    if (name) {
      const names = registrationNamesByEmail.get(email) || [];
      names.push(name);
      registrationNamesByEmail.set(email, names);
    }
  });
  return { registrationEmails, registrationNamesByEmail };
};

// The map the page reads: every spelling a member answers to, pointing at their photo.
// `usersByName` is lowercased for lookups that only hold a display name (the bracket does).
const buildPlayerAvatarMap = ({
  users,
  nameArray,
  registrationEmails = new Set(),
  registrationNamesByEmail = new Map(),
  memberPhotoUrl,
  // When a name answers to two accounts and neither the registration nor the picture settles
  // which one it is, the caller may want no face at all rather than a coin toss. Posters keep
  // the older last-one-wins behaviour; the live avatar map sets this so an export can never
  // hand a player a stranger's photo.
  requireUniqueAccount = false
}) => {
  const avatars = {};
  const usersByName = new Map();
  // The member record that actually carries the picture for a name. A name can belong to more
  // than one account (an old and a new one), and the one without a photo must not answer for it.
  const photoUsers = new Map();
  const photoUsersByName = [];
  const wanted = new Set((nameArray || []).map((name) => String(name || '').trim().toLowerCase()).filter(Boolean));
  const isRegistered = (value) => Boolean(value) && registrationEmails.has(value);

  // A name can belong to more than one account. The one who actually registered for this
  // tournament owns it, so those records are processed last.
  // Which account claimed each spelling, so a name two members answer to can be spotted.
  const claimOwners = new Map();
  const ambiguousKeys = new Set();
  const recordClaim = (key, user, photo) => {
    if (!photo) return;
    const lowered = key.toLowerCase();
    const owner = String((user && user._id) || '');
    const existing = claimOwners.get(lowered);
    if (existing && existing.owner !== owner && existing.photo !== photo) {
      ambiguousKeys.add(lowered);
      return;
    }
    claimOwners.set(lowered, { owner, photo });
  };

  const ordered = (Array.isArray(users) ? users.slice() : []).sort((a, b) => {
    const aRegistered = isRegistered(String((a && a.email) || '').trim().toLowerCase()) ? 1 : 0;
    const bRegistered = isRegistered(String((b && b.email) || '').trim().toLowerCase()) ? 1 : 0;
    return aRegistered - bRegistered;
  });

  ordered.forEach((user) => {
    if (!user) return;
    const email = String(user.email || '').trim().toLowerCase();
    const photo = typeof memberPhotoUrl === 'function' ? memberPhotoUrl(user) : '';
    const keys = new Set();
    const ownName = String(user.name || '').trim();
    if (ownName) keys.add(ownName);
    if (email) keys.add(email);
    (registrationNamesByEmail.get(email) || []).forEach((name) => {
      const trimmed = String(name || '').trim();
      if (trimmed) keys.add(trimmed);
    });
    keys.forEach((key) => {
      const lowered = key.toLowerCase();
      recordClaim(key, user, photo);
      usersByName.set(lowered, user);
      if (photo) {
        photoUsers.set(lowered, user);
        photoUsersByName.push({ lowered, user });
      }
      if (photo) avatars[key] = photo;
      // The bracket may print the registered name, so answer to it even when the account
      // name differs.
      if (photo && wanted.has(lowered)) avatars[key] = photo;
    });
  });

  if (requireUniqueAccount) {
    ambiguousKeys.forEach((lowered) => {
      Object.keys(avatars).forEach((key) => {
        if (key.toLowerCase() === lowered) delete avatars[key];
      });
    });

    // A bracket name is only given a face when one account can be proven to answer to it: the
    // account that registered under it, or - with no registration record - the one account whose
    // own name matches it. A name two accounts answer to gets no face rather than a coin toss.
    const normalizeName = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const answersTo = (candidate, target) => candidate === target || candidate.startsWith(`${target} `);
    const accountList = Array.isArray(users) ? users : [];
    const ownerFor = (boardName) => {
      const target = normalizeName(boardName);
      if (!target) return null;
      const registered = accountList.filter((user) => {
        const email = String((user && user.email) || '').trim().toLowerCase();
        const registeredNames = (registrationNamesByEmail.get(email) || []).map(normalizeName).filter(Boolean);
        return registeredNames.some((name) => answersTo(name, target));
      });
      if (registered.length === 1) return registered[0];
      if (registered.length > 1) return null;
      const named = accountList.filter((user) => answersTo(normalizeName(user && user.name), target));
      return named.length === 1 ? named[0] : null;
    };
    (Array.isArray(nameArray) ? nameArray : []).forEach((boardName) => {
      const lowered = normalizeName(boardName);
      if (!lowered) return;
      const owner = ownerFor(boardName);
      const photo = owner && typeof memberPhotoUrl === 'function' ? memberPhotoUrl(owner) : '';
      if (photo) {
        avatars[String(boardName).trim()] = photo;
        return;
      }
      Object.keys(avatars).forEach((key) => {
        if (key.toLowerCase() === lowered) delete avatars[key];
      });
    });
  }

  // The record whose picture belongs to this name: an exact name first, then a name the member
  // stored with a suffix (a student id, a nickname) that starts with the bracket's spelling.
  const findPhotoUser = (name) => {
    const lowered = String(name || '').trim().toLowerCase();
    if (!lowered) return null;
    if (photoUsers.has(lowered)) return photoUsers.get(lowered);
    const prefixed = photoUsersByName.find((entry) => entry.lowered.startsWith(`${lowered} `));
    if (prefixed) return prefixed.user;
    // "Dr Ahmed El Deeb" on a bracket is "Ahmed El Deeb" on his account.
    const withoutTitle = lowered.replace(/^(?:dr|eng|mr|mrs|ms|prof|coach)\.?\s+/, '');
    if (withoutTitle && withoutTitle !== lowered) {
      if (photoUsers.has(withoutTitle)) return photoUsers.get(withoutTitle);
      const titled = photoUsersByName.find((entry) => entry.lowered.startsWith(`${withoutTitle} `));
      if (titled) return titled.user;
    }
    return null;
  };

  return { avatars, usersByName, photoUsers, findPhotoUser };
};

module.exports = { collectRegistrationIndex, buildPlayerAvatarMap };
