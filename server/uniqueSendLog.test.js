const test = require('node:test');
const assert = require('node:assert');
const { claimUniqueSendLog, releaseUniqueSendLog } = require('./emailDelivery');

const key = { playerId: 'p1', matchId: 'm1', emailType: 'match_alert' };

// A MemoryLog standing in for EmailSendLog: unique key, ObjectId-style timestamps.
let count = 0;
const makeModel = () => {
  const rows = [];
  const oid = () => {
    // Derive a real ObjectId whose timestamp is "now - ageMs"
    const ageMs = self.currentAgeMs || 0;
    const secs = Math.floor((Date.now() - ageMs) / 1000);
    return `${secs.toString(16).padStart(8, '0')}${'a'.repeat(16)}`;
  };
  const self = {
    rows,
    async create(doc) {
      const clash = rows.find(r => r.playerId === key.playerId && r.matchId === key.matchId && r.emailType === key.emailType);
      if (clash) { const e = new Error('dup'); e.code = 11000; throw e; }
      const row = { _id: oid(), ...doc };
      rows.push(row);
      return row;
    },
    // findOne must return synchronously like a Mongoose Query (the caller chains .select().lean())
    findOne(q) { const r = rows.find(x => x.playerId === q.playerId && x.matchId === q.matchId && x.emailType === q.emailType) || null; return { select: () => ({ lean: async () => r }) }; },
    async deleteOne(q) { const i = rows.findIndex(r => String(r._id) === String(q._id)); if (i >= 0) rows.splice(i, 1); },
    async updateOne(q, u) { const r = rows.find(x => String(x._id) === String(q._id)); if (r) Object.assign(r, u.$set); },
  };
  return self;
};


test('a fresh claim inserts the log and succeeds', async () => {
  const M = makeModel();
  assert.strictEqual(await claimUniqueSendLog(M, key, { recipient: 'fpr', subject: 's' }), true);
  assert.strictEqual(M.rows.length, 1);
});

test('a recent claim blocks the retry (normal dedupe still works)', async () => {
  const M = makeModel();
  M.currentAgeMs = 10_000; // existing row was created 10s ago
  await M.create({ ...key, recipient: 'fpr', status: 'sending' });
  M.currentAgeMs = 0;
  assert.strictEqual(await claimUniqueSendLog(M, key, { recipient: 'fpr', subject: 's' }), false);
  assert.strictEqual(M.rows.length, 1, 'the recent claim is untouched');
});

test('a stale failed claim is replaced so the email is not lost forever', async () => {
  const M = makeModel();
  M.currentAgeMs = 10 * 60 * 1000; // left by a long-gone attempt
  await M.create({ ...key, recipient: 'fpr', status: 'sending' });
  M.currentAgeMs = 0;
  assert.strictEqual(await claimUniqueSendLog(M, key, { recipient: 'fpr2', subject: 's' }), true);
  assert.strictEqual(M.rows.length, 1, 'old claim removed, new claim in place');
  assert.strictEqual(M.rows[0].recipient, 'fpr2');
});

test('a claim whose email was actually sent is never replaced', async () => {
  const M = makeModel();
  M.currentAgeMs = 60 * 60 * 1000;
  await M.create({ ...key, recipient: 'fpr', status: 'sent' });
  M.currentAgeMs = 0;
  assert.strictEqual(await claimUniqueSendLog(M, key, { recipient: 'fpr', subject: 's' }), false);
  assert.strictEqual(M.rows.length, 1);
});

test('release: transient failures free the claim, permanent ones keep it', async () => {
  const M = makeModel();
  await claimUniqueSendLog(M, key, { recipient: 'fpr', subject: 's' });
  assert.strictEqual(await releaseUniqueSendLog(M, M.rows[0]._id, { keep: false, error: 'timeout' }), 'released');
  assert.strictEqual(M.rows.length, 0, 'the next dispatch may retry');

  await claimUniqueSendLog(M, key, { recipient: 'fpr', subject: 's' });
  await releaseUniqueSendLog(M, M.rows[0]._id, { keep: true, error: '550 5.1.1 unknown user' });
  assert.strictEqual(M.rows.length, 1);
  assert.strictEqual(M.rows[0].status, 'failed', 'hard bounces stay marked');
  assert.strictEqual(await claimUniqueSendLog(M, key, { recipient: 'fpr', subject: 's' }), false, 'and are not retried');
});

test('release with no log id is a safe no-op', async () => {
  assert.strictEqual(await releaseUniqueSendLog(makeModel(), null), null);
});
