const test = require('node:test');
const assert = require('node:assert');
const { propagateRename, planTournamentWrite, looseNameRegex, emailVariants } = require('./namePropagation');

const target = { oldName: 'Ahmed Hassan', newName: 'Ahmed M. Hassan', email: 'Ahmed@Gmail.com' };

// A tournament document as the server projects it, with the messy real-world variants
// a roster accumulates: student ids, doubled words, odd spacing, casing.
const rosterDoc = {
  _id: 't1',
  playersList: [
    { name: 'Ahmed Hassan' },
    { name: 'ahmed  hassan 20230123' },
    { name: 'Ahmed Hassan Hassan' },
    { name: 'Mona Adel' },
  ],
  registrations: [
    { name: 'Ahmed Hassan', email: 'ahmed@gmail.com', status: 'Pending' },
    { name: 'Mona Adel', email: 'mona@gmail.com', status: 'Approved' },
  ],
  matches: [
    { white: 'Ahmed Hassan', black: 'Mona Adel' },
    { white: 'Mona Adel', black: 'AHMED HASSAN (20230123)' },
    { white: 'TBD', black: 'BYE' },
  ],
  winner: 'Ahmed Hassan',
  podium: [{ place: 1, name: 'Ahmed Hassan', points: 5 }, { place: 2, name: 'Mona Adel', points: 4 }],
};

test('a roster entry is renamed with tolerant matching and exact stored values for $in', () => {
  const plan = planTournamentWrite(rosterDoc, target);
  assert.ok(plan, 'the player is in this tournament');
  assert.deepStrictEqual(plan.filter, { _id: 't1' });

  const byFilter = Object.fromEntries(plan.arrayFilters.map((f) => [Object.keys(f)[0], Object.values(f)[0].$in]));
  // every stored variant of this player, so the $in arrayFilters cannot miss one;
  // the non-dotted filter branches simply never match rows that aren't there
  const variants = ['Ahmed Hassan', 'ahmed  hassan 20230123', 'Ahmed Hassan Hassan', 'AHMED HASSAN (20230123)'];
  for (const filter of ['player.name', 'white.white', 'black.black', 'medal.name']) {
    assert.deepStrictEqual(byFilter[filter].sort(), [...variants].sort(), filter);
  }
  assert.deepStrictEqual(byFilter['registration.email'], ['ahmed@gmail.com']);
  for (const values of Object.values(byFilter)) assert.ok(!values.includes('Mona Adel') && !values.includes('TBD') && !values.includes('BYE'));

  assert.strictEqual(plan.update.winner, target.newName);
  assert.strictEqual(plan.update['playersList.$[player].name'], target.newName);
  assert.strictEqual(plan.update['matches.$[black].black'], target.newName);
  assert.strictEqual(plan.update['registrations.$[registration].name'], target.newName);
  // every arrayFilter identifier is used in the update, and vice versa
  const used = Object.keys(plan.update).filter((k) => k.includes('$[')).map((k) => k.match(/\[\w+\]/)[0]);
  const defined = plan.arrayFilters.map((f) => `[${Object.keys(f)[0].split('.')[0]}]`);
  assert.deepStrictEqual(used.sort(), defined.sort());
});

test('a tournament without the player produces no write', () => {
  const other = { _id: 't2', playersList: [{ name: 'Mona Adel' }], registrations: [{ name: 'Mona Adel', email: 'mona@gmail.com' }], matches: [{ white: 'Mona Adel', black: 'TBD' }], winner: 'Mona Adel', podium: [{ name: 'Mona Adel' }] };
  assert.strictEqual(planTournamentWrite(other, target), null);
});

test('registrations are matched by email even when the stored name is unrecognisable', () => {
  const pending = { _id: 't3', registrations: [{ name: 'A.H.', email: 'AHMED@gmail.com' }], matches: [] };
  const plan = planTournamentWrite(pending, target);
  assert.deepStrictEqual(plan.update, { 'registrations.$[registration].name': 'Ahmed M. Hassan' });
  assert.deepStrictEqual(plan.arrayFilters, [{ 'registration.email': { $in: ['AHMED@gmail.com'] } }], 'the email stored on the row itself is used, exactly');
});

test('looseNameRegex finds every variant the precise matcher would accept, and rejects other people', () => {
  const re = looseNameRegex('Ahmed Hassan');
  for (const s of ['Ahmed Hassan', 'ahmed  hassan 20230123', 'Ahmed Hassan Hassan', 'AHMED HASSAN (20230123)', 'Hassan Ahmed']) assert.match(s, re);
  for (const s of ['Ahmed', 'Mona Adel', 'Ahmed Ibrahim', '']) assert.doesNotMatch(s, re);
  assert.strictEqual(looseNameRegex('   '), null);
  assert.deepStrictEqual(emailVariants('  Ahmed@Gmail.com '), ['Ahmed@Gmail.com', 'ahmed@gmail.com']);
});

test('propagateRename writes only the tournaments that hold the player and the email-keyed collections', async () => {
  const calls = [];
  const recording = (name) => ({
    find: (q) => ({ select: () => ({ lean: async () => { calls.push([name, 'find', q]); return [rosterDoc, { _id: 't2', playersList: [{ name: 'Mona Adel' }], matches: [] }]; } }) }),
    updateOne: async (...a) => { calls.push([name, 'updateOne', ...a]); },
    updateMany: async (...a) => { calls.push([name, 'updateMany', ...a]); return { modifiedCount: 1 }; },
  });
  const models = { Tournament: recording('Tournament'), PuzzleTournament: recording('Puzzle'), TournamentFeedback: recording('Feedback'), CommunityPost: recording('Posts') };

  const summary = await propagateRename(models, target);

  const writes = calls.filter((c) => c[1] !== 'find');
  assert.deepStrictEqual(writes.map((w) => `${w[0]}:${w[1]}`), ['Tournament:updateOne', 'Puzzle:updateMany', 'Feedback:updateMany', 'Posts:updateMany']);
  assert.deepStrictEqual(writes[0][2], { _id: 't1' }, 'the unrelated tournament is not written');
  assert.deepStrictEqual(summary, { tournaments: 1, puzzleTournaments: 1, feedback: 1, posts: 1 });

  const query = calls.find((c) => c[1] === 'find')[2].$or.map((k) => Object.keys(k)[0]);
  assert.deepStrictEqual(query.sort(), ['matches.black', 'matches.white', 'playersList.name', 'podium.name', 'registrations.email', 'registrations.name', 'winner']);

  for (const w of writes.slice(1)) {
    const [query, update] = [w[2], w[3]];
    const nested = query.$or && Object.values(query.$or[0])[0].$in;
    const flat = Object.values(query)[0] && Object.values(query)[0].$in;
    const firstFilter = nested || flat;
    assert.deepStrictEqual(firstFilter, ['Ahmed@Gmail.com', 'ahmed@gmail.com'], `${w[0]} is matched by both email casings`);
    assert.ok(Object.keys(update.$set).every(k => k.toLowerCase().includes("name")), `${w[0]} renames a name field`);
  }
});

test('a no-op rename (same name, different spacing) touches nothing', async () => {
  let touched = 0;
  const model = new Proxy({}, { get: () => (...a) => { touched += 1; return { select: () => ({ lean: async () => [] }), modifiedCount: 0 }; } });
  const summary = await propagateRename({ Tournament: model, PuzzleTournament: model, TournamentFeedback: model, CommunityPost: model }, { ...target, newName: 'ahmed hassan' });
  assert.deepStrictEqual(summary, { tournaments: 0, puzzleTournaments: 0, feedback: 0, posts: 0 });
});
