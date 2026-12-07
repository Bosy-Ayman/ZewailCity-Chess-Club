// Renaming a member must reach every place that stores a copy of their name.
//
// Tournaments identify players by name string (playersList, matches.white/black, podium,
// winner), not by user id, so a rename that only touches `users` leaves the old name on
// every tournament page and detaches the member's own tournament history. Everything that
// also stores an email (registrations, puzzle participants, feedback, posts) is matched
// by email instead, which is exact.
const { namesMatch } = require('./playerNameMatch');

const escapeRegex = (value) => String(value || '').replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');

// Candidate query: every word of the old name must appear, in any punctuation, spacing or
// casing, so the precise namesMatch() check in planning sees every plausible document.
const looseNameRegex = (name) => {
  const words = String(name || '').split(/\s+/).map(escapeRegex).filter(Boolean);
  if (!words.length) return null;
  return new RegExp(words.map((word) => `(?=[\\s\\S]*${word})`).join(''), 'i');
};

const emailVariants = (email) => [...new Set([String(email || '').trim(), String(email || '').trim().toLowerCase()].filter(Boolean))];

// Pure: one tournament document -> the Mongo write that renames this player inside it, or
// null when the player is not in it. arrayFilters only accept operators such as $in, so
// the exact stored strings are collected here rather than matching with a JS predicate.
const planTournamentWrite = (tournament, { oldName, newName, email }) => {
  const storedNames = new Set();
  const isPlayer = (value) => namesMatch(value, oldName);
  for (const player of tournament.playersList || []) if (isPlayer(player?.name)) storedNames.add(player.name);
  for (const match of tournament.matches || []) {
    if (isPlayer(match?.white)) storedNames.add(match.white);
    if (isPlayer(match?.black)) storedNames.add(match.black);
  }
  for (const entry of tournament.podium || []) if (isPlayer(entry?.name)) storedNames.add(entry.name);
  const emails = new Set(emailVariants(email));
  const registrationEmails = new Set();
  for (const reg of tournament.registrations || []) {
    if (isPlayer(reg?.name) || emails.has(String(reg?.email || '').trim().toLowerCase())) registrationEmails.add(reg.email);
  }
  const winnerIsPlayer = isPlayer(tournament.winner);

  if (!storedNames.size && !registrationEmails.size && !winnerIsPlayer) return null;

  const update = {};
  const arrayFilters = [];
  if (storedNames.size) {
    const names = [...storedNames];
    Object.assign(update, {
      'playersList.$[player].name': newName,
      'matches.$[white].white': newName,
      'matches.$[black].black': newName,
      'podium.$[medal].name': newName,
    });
    arrayFilters.push(
      { 'player.name': { $in: names } },
      { 'white.white': { $in: names } },
      { 'black.black': { $in: names } },
      { 'medal.name': { $in: names } },
    );
  }
  if (registrationEmails.size) {
    update['registrations.$[registration].name'] = newName;
    arrayFilters.push({ 'registration.email': { $in: [...registrationEmails] } });
  }
  if (winnerIsPlayer) update.winner = newName;
  return { filter: { _id: tournament._id }, update, arrayFilters };
};

const TOURNAMENT_PROJECTION = '_id playersList.name registrations.name registrations.email matches.white matches.black winner podium.name';

// Runs the rename against the given models. Returns what changed so callers can log it.
const propagateRename = async ({ Tournament, PuzzleTournament, TournamentFeedback, CommunityPost }, { oldName, newName, email }) => {
  const summary = { tournaments: 0, puzzleTournaments: 0, feedback: 0, posts: 0 };
  if (!namesMatch(oldName, newName)) {
    const loose = looseNameRegex(oldName);
    const emails = emailVariants(email);
    const candidates = await Tournament.find({
      $or: [
        { 'playersList.name': loose }, { 'matches.white': loose }, { 'matches.black': loose },
        { 'registrations.name': loose }, { 'registrations.email': { $in: emails } },
        { winner: loose }, { 'podium.name': loose },
      ],
    }).select(TOURNAMENT_PROJECTION).lean();

    for (const tournament of candidates) {
      const plan = planTournamentWrite(tournament, { oldName, newName, email });
      if (!plan) continue;
      await Tournament.updateOne(plan.filter, { $set: plan.update }, { arrayFilters: plan.arrayFilters });
      summary.tournaments += 1;
    }
  }

  if (email) {
    const emails = emailVariants(email);
    const puzzleResult = await PuzzleTournament.updateMany(
      { $or: [{ 'participants.email': { $in: emails } }, { 'leaderboard.email': { $in: emails } }] },
      { $set: { 'participants.$[entrant].name': newName, 'leaderboard.$[row].name': newName } },
      { arrayFilters: [{ 'entrant.email': { $in: emails } }, { 'row.email': { $in: emails } }] },
    );
    summary.puzzleTournaments = puzzleResult.modifiedCount || 0;

    const feedbackResult = await TournamentFeedback.updateMany({ email: { $in: emails } }, { $set: { playerName: newName } });
    summary.feedback = feedbackResult.modifiedCount || 0;

    const postResult = await CommunityPost.updateMany({ authorEmail: { $in: emails } }, { $set: { authorName: newName } });
    summary.posts = postResult.modifiedCount || 0;
  }
  return summary;
};

module.exports = { propagateRename, planTournamentWrite, looseNameRegex, emailVariants };
