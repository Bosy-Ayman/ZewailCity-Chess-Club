const serializeClubHistoryRecord = (doc) => {
  const source = typeof doc?.toObject === 'function' ? doc.toObject() : (doc || {});
  const { _id, kind, stableId, order, createdAt, updatedAt, aliases, legacyDesc, legacyTrophies, supersededBy, placementOverride, ...rest } = source;
  // /api/club-history is public: the optional member email is an internal
  // account reference and must never be exposed in the payload.
  if (Array.isArray(rest.members)) {
    rest.members = rest.members.map(({ email, ...member }) => member);
  }
  return { _id, kind, stableId, order, ...rest };
};

module.exports = { serializeClubHistoryRecord };
