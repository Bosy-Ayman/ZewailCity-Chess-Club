const test = require('node:test');
const assert = require('node:assert');
const { generateOtp, hashOtp, evaluateOtp, otpExpiry, canResendOtp, MAX_ATTEMPTS } = require('./signupOtp');

const PEPPER = 'test-secret';

test('codes are six digits and hashed without the plaintext or timing leaks', () => {
  const code = generateOtp();
  assert.match(code, /^\d{6}$/);
  const hash = hashOtp(code, PEPPER);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.ok(!hash.includes(code));
  assert.strictEqual(evaluateOtp({ storedHash: hash, code, expiresAt: otpExpiry() }, { pepper: PEPPER }).verdict, 'ok');
  assert.strictEqual(evaluateOtp({ storedHash: hash, code, expiresAt: otpExpiry() }, { pepper: 'wrong' }).verdict, 'mismatch');
});

test('an expired code is expired even when correct', () => {
  const code = generateOtp();
  const verdict = evaluateOtp({ storedHash: hashOtp(code, PEPPER), code, expiresAt: Date.now() - 1 }, { pepper: PEPPER }).verdict;
  assert.strictEqual(verdict, 'expired');
});

test('verification is refused before and after exhausting the attempts', () => {
  const code = generateOtp();
  const ctx = { storedHash: hashOtp(code, PEPPER), code, expiresAt: otpExpiry(), attempts: MAX_ATTEMPTS - 1 };
  assert.strictEqual(evaluateOtp(ctx, { pepper: PEPPER }).verdict, 'ok', 'the last remaining attempt still verifies a correct code');
  ctx.attempts = MAX_ATTEMPTS;
  assert.strictEqual(evaluateOtp(ctx, { pepper: PEPPER }).verdict, 'locked', 'no verification once exhausted, correct or not');
});

test('malformed input never reaches a comparison', () => {
  const ctx = { storedHash: hashOtp('123456', PEPPER), code: '123456', expiresAt: otpExpiry() };
  for (const bad of ['', '12345', '1234567', '12a456', '1 234 6', null, undefined]) {
    assert.strictEqual(evaluateOtp({ ...ctx, code: bad }, { pepper: PEPPER }).verdict, 'malformed', JSON.stringify(bad));
  }
});

test('missing or wiped code state reads as expired, not as an error boom', () => {
  assert.strictEqual(evaluateOtp({ storedHash: '', code: '123456', expiresAt: otpExpiry() }, { pepper: PEPPER }).verdict, 'expired');
  assert.strictEqual(evaluateOtp({ code: '123456' }, { pepper: PEPPER }).verdict, 'expired');
});

test('resend cooldown gates on the last send time', () => {
  const now = 1_700_000_000_000;
  assert.strictEqual(canResendOtp(null, { nowMs: now }), true, 'first send');
  assert.strictEqual(canResendOtp(new Date(now - 30 * 1000), { nowMs: now }), false, 'too soon');
  assert.strictEqual(canResendOtp(new Date(now - 61 * 1000), { nowMs: now }), true, 'cooldown passed');
});
