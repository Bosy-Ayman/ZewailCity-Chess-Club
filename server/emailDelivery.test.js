const test = require('node:test');
const assert = require('node:assert/strict');
const {
  deliverOnce,
  isHardBounce,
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
