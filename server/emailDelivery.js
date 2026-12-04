const net = require('node:net');

const KNOWN_DOMAIN_TYPOS = new Map([
  ['zewailcitu.edu.eg', 'zewailcity.edu.eg'],
  ['zewail.edu.eg', 'zewailcity.edu.eg']
]);

const validateEmailAddress = (value) => {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > 254 || /\s/.test(email)) {
    return { valid: false, email, reason: 'Enter a valid email address.' };
  }

  const atIndex = email.lastIndexOf('@');
  if (atIndex <= 0 || atIndex !== email.indexOf('@') || atIndex === email.length - 1) {
    return { valid: false, email, reason: 'Enter a valid email address.' };
  }

  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  const localPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;
  const labels = domain.split('.');
  const domainPattern = labels.every(label =>
    label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
  );
  if (local.length > 64 || !localPattern.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..') || !domainPattern) {
    return { valid: false, email, reason: 'Enter a valid email address.' };
  }

  if (net.isIP(domain)) {
    return { valid: false, email, reason: 'Email addresses must use a domain name, not an IP address.' };
  }

  const suggestedDomain = KNOWN_DOMAIN_TYPOS.get(domain) || (domain.endsWith('.cpm') ? `${domain.slice(0, -4)}.com` : null);
  if (suggestedDomain) {
    return {
      valid: false,
      email,
      reason: `Check the email domain. Did you mean ${local}@${suggestedDomain}?`,
      suggestion: `${local}@${suggestedDomain}`
    };
  }

  if (labels.length < 2 || labels[labels.length - 1].length < 2) {
    return { valid: false, email, reason: 'Enter a valid email address.' };
  }

  return { valid: true, email };
};

const stripStudentIdFromName = (value) => String(value || '')
  .replace(/\b(?:student\s*id|id(?:\s*(?:number|no\.?))?)\s*[:#-]?\s*\d{5,}\b/gi, ' ')
  .replace(/[[(]\s*#?\d{5,}\s*[)\]]/g, ' ')
  .replace(/\b\d{7,}\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const isHardBounce = (error) => {
  const details = [error?.code, error?.responseCode, error?.response, error?.message]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return /(?:550\s*)?5\.1\.[12]\b/.test(details) ||
    (Number(error?.responseCode) === 550 && /(?:unknown user|user unknown|mailbox.*not found|invalid recipient|no such user|domain.*not found)/i.test(details)) ||
    ([400, 422].includes(Number(error?.statusCode || error?.responseCode)) && /(?:invalid recipient|invalid email|unknown recipient|domain.*(?:invalid|not found|does not exist))/i.test(details));
};

const getErrorMessage = (error) => String(error?.message || error || 'Email delivery failed');

const sendWithRetry = async (sendAttempt, {
  maxAttempts = 3,
  backoffMs = [1000, 4000],
  wait = (duration) => new Promise(resolve => setTimeout(resolve, duration))
} = {}) => {
  const errors = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const result = await sendAttempt(attempt);
      if (result?.success !== false) {
        return { ...result, success: true, attempts: attempt, errors };
      }
      const error = result.error || new Error('Email transport rejected the message');
      errors.push({ attempt, message: getErrorMessage(error) });
      if (isHardBounce(error) || attempt === maxAttempts || error.code === 'EMAIL_DAILY_CAP') {
        return {
          success: false,
          hardBounce: isHardBounce(error),
          dailyCapReached: error.code === 'EMAIL_DAILY_CAP',
          code: error.code || undefined,
          attempts: attempt,
          errors,
          error: getErrorMessage(error)
        };
      }
    } catch (error) {
      errors.push({ attempt, message: getErrorMessage(error) });
      if (isHardBounce(error) || attempt === maxAttempts || error.code === 'EMAIL_DAILY_CAP') {
        return {
          success: false,
          hardBounce: isHardBounce(error),
          dailyCapReached: error.code === 'EMAIL_DAILY_CAP',
          code: error.code || undefined,
          attempts: attempt,
          errors,
          error: getErrorMessage(error)
        };
      }
    }

    const delay = Number(backoffMs[attempt - 1]) || 0;
    if (delay > 0) await wait(delay);
  }
  return { success: false, attempts: maxAttempts, errors, error: errors.at(-1)?.message || 'Email delivery failed' };
};

const deliverOnce = async (key, claimUniqueKey, deliver) => {
  const claimed = await claimUniqueKey(key);
  if (!claimed) return { success: false, duplicate: true };
  return { ...(await deliver()), duplicate: false };
};

const getNextUtcDayStart = (now = new Date()) => new Date(
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 5)
);

const runEmailQueueBatch = async ({
  EmailQueueJob,
  deliver,
  limit = 5,
  delayMs = 600,
  wait = (duration) => new Promise(resolve => setTimeout(resolve, duration)),
  nowFn = () => new Date()
}) => {
  const now = nowFn();
  await EmailQueueJob.updateMany(
    { state: 'processing', lockedUntil: { $lte: now } },
    { $set: { state: 'queued', lockedUntil: null, runAt: now } }
  );
  const outcomes = [];
  for (let i = 0; i < limit; i += 1) {
    const attemptNow = nowFn();
    const job = await EmailQueueJob.findOneAndUpdate(
      { state: 'queued', runAt: { $lte: attemptNow } },
      { $set: { state: 'processing', lockedUntil: new Date(attemptNow.getTime() + 2 * 60 * 1000) } },
      { sort: { runAt: 1, createdAt: 1 }, new: true }
    );
    const leanJob = job && typeof job.toObject === 'function' ? job.toObject() : job;
    if (!leanJob) break;
    if (i > 0 && delayMs > 0) {
      await wait(delayMs);
    }

    const result = await deliver(leanJob);
    const success = Boolean(result?.success);
    const isDailyCap = Boolean(result?.dailyCapReached || result?.code === 'EMAIL_DAILY_CAP');

    if (success) {
      const nextAttempt = (leanJob.attempts || 0) + 1;
      await EmailQueueJob.updateOne(
        { _id: leanJob._id, state: 'processing' },
        { $set: { state: 'sent', attempts: nextAttempt, error: '', lockedUntil: null } }
      );
      outcomes.push({ id: String(leanJob._id), success: true, attempts: nextAttempt });
      continue;
    }

    if (isDailyCap) {
      const nextDayRunAt = getNextUtcDayStart(nowFn());
      await EmailQueueJob.updateOne(
        { _id: leanJob._id, state: 'processing' },
        {
          $set: {
            state: 'queued',
            runAt: nextDayRunAt,
            lockedUntil: null,
            error: 'Daily email cap reached; deferred until next UTC day reset.'
          }
        }
      );
      outcomes.push({ id: String(leanJob._id), success: false, deferredForDailyCap: true, attempts: leanJob.attempts || 0 });
      break;
    }

    const nextAttempt = (leanJob.attempts || 0) + 1;
    const maxAttempts = leanJob.maxAttempts || 3;
    const permanentFailure = Boolean(result?.hardBounce || result?.code === 'INVALID_EMAIL');

    if (!permanentFailure && nextAttempt < maxAttempts) {
      const backoffMs = nextAttempt * 5 * 60 * 1000;
      await EmailQueueJob.updateOne(
        { _id: leanJob._id, state: 'processing' },
        {
          $set: {
            state: 'queued',
            attempts: nextAttempt,
            runAt: new Date(nowFn().getTime() + backoffMs),
            error: String(result?.error || 'Delivery failed').slice(0, 1000),
            lockedUntil: null
          }
        }
      );
    } else {
      await EmailQueueJob.updateOne(
        { _id: leanJob._id, state: 'processing' },
        {
          $set: {
            state: 'failed',
            attempts: nextAttempt,
            error: String(result?.error || 'Delivery failed').slice(0, 1000),
            lockedUntil: null
          }
        }
      );
    }
    outcomes.push({ id: String(leanJob._id), success: false, attempts: nextAttempt });
  }
  return outcomes;
};

module.exports = {
  deliverOnce,
  getNextUtcDayStart,
  isHardBounce,
  runEmailQueueBatch,
  sendWithRetry,
  stripStudentIdFromName,
  validateEmailAddress
};
