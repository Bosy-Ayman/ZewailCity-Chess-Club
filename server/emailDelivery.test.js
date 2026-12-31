const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyLegacyQueueCleanup,
  deliverOnce,
  emailQueueWindowMs,
  expireStaleQueueJobs,
  getNextUtcDayStart,
  isHardBounce,
  runEmailQueueBatch,
  sendWithRetry,
  stripStudentIdFromName,
  validateEmailAddress
} = require('./emailDelivery');

test('deduplicates concurrent delivery claims for one player, match, and email type', async () => {
  const reservations = new Set();
  let delivered = 0;
  const claim = async (key) => {
    const serializedKey = `${key.playerId}:${key.matchId}:${key.emailType}`;
    if (reservations.has(serializedKey)) return false;
    reservations.add(serializedKey);
    return true;
  };
  const key = { playerId: 'player-1', matchId: 'match-1', emailType: 'match_alert' };

  const results = await Promise.all(Array.from({ length: 7 }, () =>
    deliverOnce(key, claim, async () => {
      delivered += 1;
      return { success: true };
    })
  ));

  assert.equal(delivered, 1);
  assert.equal(results.filter(result => result.duplicate).length, 6);
});

test('hard bounces stop retries immediately', async () => {
  let attempts = 0;
  const result = await sendWithRetry(async () => {
    attempts += 1;
    const error = new Error('550 5.1.1 The email account does not exist');
    error.responseCode = 550;
    throw error;
  }, { wait: async () => {} });

  assert.equal(result.success, false);
  assert.equal(result.hardBounce, true);
  assert.equal(attempts, 1);
  assert.equal(isHardBounce({ response: '550 5.1.2 domain does not accept mail' }), true);
  assert.equal(isHardBounce({ code: 'ETIMEDOUT', message: 'Connection timed out' }), false);
});

test('transient delivery failures retry at most three times with backoff', async () => {
  let attempts = 0;
  const delays = [];
  const result = await sendWithRetry(async () => {
    attempts += 1;
    throw Object.assign(new Error('Connection timed out'), { code: 'ETIMEDOUT' });
  }, { wait: async (duration) => delays.push(duration) });

  assert.equal(result.success, false);
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [1000, 4000]);
});

test('email validation catches known domain typos and IP-address domains', () => {
  assert.equal(validateEmailAddress('player@zewailcitu.edu.eg').suggestion, 'player@zewailcity.edu.eg');
  assert.equal(validateEmailAddress('player@zewail.edu.eg').valid, false);
  assert.equal(validateEmailAddress('player@example.cpm').suggestion, 'player@example.com');
  assert.equal(validateEmailAddress('player@3.76.136.151').valid, false);
  assert.equal(validateEmailAddress('player@zewailcity.edu.eg').valid, true);
});

test('student ID digits are removed from display names', () => {
  assert.equal(stripStudentIdFromName('Ayman Fouda (202301234)'), 'Ayman Fouda');
  assert.equal(stripStudentIdFromName('Mona Student ID: 202309876'), 'Mona');
});

test('daily cap defers job to next UTC day without incrementing attempts and stops batch', async () => {
  const fixedNow = new Date('2026-12-04T15:30:00.000Z');
  const jobs = [
    { _id: 'job-1', state: 'queued', attempts: 0, maxAttempts: 3, runAt: new Date('2026-12-04T15:00:00.000Z') },
    { _id: 'job-2', state: 'queued', attempts: 0, maxAttempts: 3, runAt: new Date('2026-12-04T15:01:00.000Z') },
    { _id: 'job-3', state: 'queued', attempts: 0, maxAttempts: 3, runAt: new Date('2026-12-04T15:02:00.000Z') }
  ];

  const MockEmailQueueJob = {
    updateMany: async () => {},
    findOneAndUpdate: async (query, update) => {
      const candidate = jobs.find((j) => j.state === query.state && j.runAt <= query.runAt.$lte);
      if (!candidate) return null;
      Object.assign(candidate, update.$set);
      return { ...candidate };
    },
    updateOne: async (query, update) => {
      const target = jobs.find((j) => j._id === query._id && j.state === query.state);
      if (target) Object.assign(target, update.$set);
    }
  };

  let deliverCalls = 0;
  const outcomes = await runEmailQueueBatch({
    EmailQueueJob: MockEmailQueueJob,
    limit: 5,
    delayMs: 0,
    nowFn: () => fixedNow,
    deliver: async (job) => {
      deliverCalls += 1;
      if (job._id === 'job-1') return { success: true };
      return { success: false, dailyCapReached: true, code: 'EMAIL_DAILY_CAP', error: 'Daily email send cap reached.' };
    }
  });

  assert.equal(deliverCalls, 2);
  assert.equal(outcomes.length, 2);
  assert.equal(jobs[0].state, 'sent');
  assert.equal(jobs[0].attempts, 1);
  assert.equal(jobs[1].state, 'queued');
  assert.equal(jobs[1].attempts, 0);
  assert.equal(jobs[1].runAt.getTime(), getNextUtcDayStart(fixedNow).getTime());
  assert.equal(jobs[2].state, 'queued');
  assert.equal(jobs[2].attempts, 0);
});

test('a run stops when its time budget is spent and leaves the rest queued', async () => {
  const start = new Date('2026-12-04T15:30:00.000Z');
  let clock = start.getTime();
  const jobs = Array.from({ length: 6 }, (_, index) => ({
    _id: `job-${index + 1}`, state: 'queued', attempts: 0, maxAttempts: 3, runAt: new Date(start)
  }));

  const MockEmailQueueJob = {
    updateMany: async () => {},
    findOneAndUpdate: async (query) => {
      const candidate = jobs.find((job) => job.state === query.state && job.runAt <= query.runAt.$lte);
      if (!candidate) return null;
      candidate.state = 'processing';
      return { ...candidate };
    },
    updateOne: async (query, update) => {
      const target = jobs.find((job) => job._id === query._id && job.state === query.state);
      if (target) Object.assign(target, update.$set);
    }
  };

  let delivered = 0;
  const outcomes = await runEmailQueueBatch({
    EmailQueueJob: MockEmailQueueJob,
    limit: 400,
    delayMs: 0,
    budgetMs: 45000,
    nowFn: () => new Date(clock),
    deliver: async () => {
      delivered += 1;
      // One slow Gmail send.
      clock += 20000;
      return { success: true };
    }
  });

  // Three sends fit in 45 seconds; the fourth would start past the budget.
  assert.equal(delivered, 3);
  assert.equal(outcomes.length, 3);
  assert.deepEqual(jobs.map((job) => job.state), ['sent', 'sent', 'sent', 'queued', 'queued', 'queued']);
});

test('a queued job past the send window is expired, never sent, and never deleted', async () => {
  const now = new Date('2026-12-31T20:00:00.000Z');
  const calls = [];
  const MockEmailQueueJob = {
    updateMany: async (query, update) => {
      calls.push({ query, update });
      return { modifiedCount: 1754 };
    }
  };
  const { expired, cutoff } = await expireStaleQueueJobs({ EmailQueueJob: MockEmailQueueJob, now, maxAgeMs: 24 * 3600 * 1000 });
  assert.equal(expired, 1754);
  assert.equal(cutoff.toISOString(), '2026-12-30T20:00:00.000Z');
  assert.deepEqual(calls[0].query, { state: 'queued', createdAt: { $lt: cutoff } });
  assert.equal(calls[0].update.$set.state, 'failed');
  assert.match(calls[0].update.$set.error, /older than the send window/);
  // Nothing is removed: the record survives, so it can be put back.
  assert.equal('$unset' in calls[0].update, false);
});

test('the send window is 24 hours unless the environment sets one', () => {
  assert.equal(emailQueueWindowMs({}), 24 * 3600 * 1000);
  assert.equal(emailQueueWindowMs({ EMAIL_QUEUE_MAX_AGE_HOURS: '6' }), 6 * 3600 * 1000);
  assert.equal(emailQueueWindowMs({ EMAIL_QUEUE_MAX_AGE_HOURS: 'nonsense' }), 24 * 3600 * 1000);
  assert.equal(emailQueueWindowMs({ EMAIL_QUEUE_MAX_AGE_HOURS: '0' }), 24 * 3600 * 1000);
});

test('the legacy cleanup expires champion mail and keeps one copy per recipient and subject', async () => {
  const before = new Date('2026-12-31T20:40:00.000Z');
  const jobs = [
    { _id: 'c1', createdAt: new Date('2026-12-31T13:06:00.000Z'), payload: { to: 'a@x.com', subject: '🏆 [ZC Chess Club] Champion Crowned: Farah Ahmed won Crown Elimination II!' } },
    { _id: 'c2', createdAt: new Date('2026-12-31T19:00:00.000Z'), payload: { to: 'b@x.com', subject: '🏆 [ZC Chess Club] Champion Crowned: Farah Ahmed won Crown Elimination II!' } },
    { _id: 'n1', createdAt: new Date('2026-12-31T19:37:00.000Z'), payload: { to: 'a@x.com', subject: '[ZC Chess Club] 🎉 Happy New Year from ZC Chess Club' } },
    { _id: 'n2', createdAt: new Date('2026-12-31T19:38:00.000Z'), payload: { to: 'a@x.com', subject: '[ZC Chess Club] 🎉 Happy New Year from ZC Chess Club' } },
    { _id: 'n3', createdAt: new Date('2026-12-31T19:30:00.000Z'), payload: { to: 'c@x.com', subject: '📜 CERTIFICATE OF PARTICIPATION: Crown Elimination II' } }
  ];
  const updates = [];
  const MockEmailQueueJob = {
    find: () => ({ select: () => ({ lean: async () => jobs }) }),
    updateMany: async (query, update) => {
      updates.push({ ids: query._id.$in, error: update.$set.error });
      return { modifiedCount: query._id.$in.length };
    }
  };
  const result = await applyLegacyQueueCleanup({ EmailQueueJob: MockEmailQueueJob, before });
  assert.equal(result.expiredChampion, 2);
  // Two New Year jobs for the same recipient and subject: the older one goes.
  assert.equal(result.expiredDuplicates, 1);
  assert.deepEqual(updates[0].ids, ['c1', 'c2']);
  // n1 is the older of the two identical New Year jobs, so n1 is the one that goes.
  assert.deepEqual(updates[1].ids, ['n1']);
  assert.match(updates[1].error, /duplicate/);
});
