// Signup email verification codes.
//
// A new password signup may only sign in after proving ownership of the email address.
// A six-digit code is generated, only its SHA-256 hash (salted with the JWT secret) is
// stored with a short expiry, and a small number of verification attempts is allowed
// before the code is useless. All comparisons are constant-time.
const crypto = require('crypto');

const generateOtp = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

const hashOtp = (code, pepper) =>
  crypto.createHash('sha256').update(`${String(pepper || '')}:${String(code || '')}`).digest('hex');

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;

// verdict is one of: ok, mismatch, locked, expired, malformed
const evaluateOtp = ({ storedHash, code, expiresAt, attempts = 0 }, { pepper, nowMs = Date.now() } = {}) => {
  if (!/^\d{6}$/.test(String(code || '').trim())) return { verdict: 'malformed' };
  if (Number(attempts) >= MAX_ATTEMPTS) return { verdict: 'locked' };
  if (!storedHash || Number(expiresAt || 0) <= nowMs) return { verdict: 'expired' };
  const given = Buffer.from(hashOtp(String(code).trim(), pepper), 'hex');
  const stored = Buffer.from(String(storedHash), 'hex');
  const ok = given.length === stored.length && crypto.timingSafeEqual(given, stored);
  return { verdict: ok ? 'ok' : 'mismatch' };
};

const otpExpiry = (nowMs = Date.now()) => nowMs + OTP_TTL_MS;

const canResendOtp = (lastSentAt, { nowMs = Date.now() } = {}) =>
  !lastSentAt || nowMs - new Date(lastSentAt).getTime() >= RESEND_COOLDOWN_MS;

module.exports = { generateOtp, hashOtp, evaluateOtp, otpExpiry, canResendOtp, OTP_TTL_MS, MAX_ATTEMPTS, RESEND_COOLDOWN_MS };
