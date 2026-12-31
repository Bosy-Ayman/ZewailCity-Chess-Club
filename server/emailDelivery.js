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

// Unique-send claiming for match emails. The claim row must not outlive a failed
// delivery: an inserted 'sending' log followed by a send error previously trapped the
// email forever, every retry answering 'duplicate'. Claims are released by the caller
// on transient failure; this claimer also recovers a stale claim (older than
// staleAfterMs, judged by the ObjectId timestamp so no timestamps option is needed)
// that a crashed or frozen attempt left behind.
const claimUniqueSendLog = async (EmailSendLog, key, { recipient, subject, nowMs = Date.now(), staleAfterMs = 60000 } = {}) => {
  try {
    await EmailSendLog.create({ ...key, recipient, subject, status: 'sending' });
    return true;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const stale = await EmailSendLog.findOne({
      playerId: key.playerId, matchId: key.matchId, emailType: key.emailType
    }).select('_id status').lean();
    if (!stale || stale.status === 'sent') return false;
    const claimedAt = new (require('mongoose').Types.ObjectId)(stale._id).getTimestamp().getTime();
    if (nowMs - claimedAt < staleAfterMs) return false;
    await EmailSendLog.deleteOne({ _id: stale._id });
    await EmailSendLog.create({ ...key, recipient, subject, status: 'sending' });
    return true;
  }
};

// Releases a claimed send. keepClaim marks genuine dead ends (hard bounce,
// unsubscribe, malformed address) so they are not retried; everything else deletes the
// claim so the next pairing dispatch can try again.
const releaseUniqueSendLog = async (EmailSendLog, logId, { keep = false, error = '' } = {}) => {
  if (!logId) return null;
  if (keep) {
    await EmailSendLog.updateOne({ _id: logId }, { $set: { status: 'failed', lastError: String(error).slice(0, 1000) } });
    return 'kept';
  }
  await EmailSendLog.deleteOne({ _id: logId });
  return 'released';
};

const getNextUtcDayStart = (now = new Date()) => new Date(
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 5)
);

// How old a queued email may be before it is no longer worth sending. A backlog built up while
// the drain was starved would otherwise go out weeks late, so anything past the window is moved
// out of 'queued' into 'failed' with a reason - never deleted, so it can be put back.
const EMAIL_QUEUE_MAX_AGE_HOURS = 24;
const emailQueueWindowMs = (env = process.env) => {
  const hours = Number(env && env.EMAIL_QUEUE_MAX_AGE_HOURS);
  const value = Number.isFinite(hours) && hours > 0 ? hours : EMAIL_QUEUE_MAX_AGE_HOURS;
  return value * 60 * 60 * 1000;
};

const expireStaleQueueJobs = async ({ EmailQueueJob, now = new Date(), maxAgeMs = emailQueueWindowMs() }) => {
  const cutoff = new Date(now.getTime() - maxAgeMs);
  const result = await EmailQueueJob.updateMany(
    { state: 'queued', createdAt: { $lt: cutoff } },
    { $set: { state: 'failed', error: 'expired: older than the send window', lockedUntil: null } }
  );
  const expired = Number(result && (result.modifiedCount ?? result.nModified)) || 0;
  return { expired, cutoff };
};

// The one-time cleanup of tonight's backlog, as she approved it: the champion mail from earlier
// in the day never lands next to a New Year message, and nobody gets the same subject twice.
// It runs before every drain, so it does not matter whether a button was pressed; it is
// idempotent, and it only touches jobs created before the cutoff so future champion alerts and
// future broadcasts behave normally.
const LEGACY_CLEANUP_BEFORE = new Date('2026-12-31T20:40:00.000Z');
const CHAMPION_MAIL_SUBJECT = /champion crowned/i;

const applyLegacyQueueCleanup = async ({ EmailQueueJob, before = LEGACY_CLEANUP_BEFORE }) => {
  const queued = await EmailQueueJob.find({ state: 'queued', createdAt: { $lt: before } })
    .select('payload subject createdAt').lean();
  const championIds = [];
  const rest = [];
  queued.forEach((job) => {
    const subject = String((job.payload && job.payload.subject) || '');
    if (CHAMPION_MAIL_SUBJECT.test(subject)) championIds.push(job._id);
    else rest.push(job);
  });
  const newestByKey = new Map();
  rest.forEach((job) => {
    const key = `${String((job.payload && job.payload.to) || '').toLowerCase()}|${String((job.payload && job.payload.subject) || '')}`;
    const held = newestByKey.get(key);
    if (!held || new Date(job.createdAt) > new Date(held.createdAt)) newestByKey.set(key, job);
  });
  const keep = new Set(Array.from(newestByKey.values()).map((job) => String(job._id)));
  const duplicateIds = rest.filter((job) => !keep.has(String(job._id))).map((job) => job._id);
  let expiredChampion = 0;
  let expiredDuplicates = 0;
  if (championIds.length) {
    const result = await EmailQueueJob.updateMany(
      { _id: { $in: championIds }, state: 'queued' },
      { $set: { state: 'failed', error: 'expired: champion mail from earlier today', lockedUntil: null } }
    );
    expiredChampion = Number(result && (result.modifiedCount ?? result.nModified)) || 0;
  }
  if (duplicateIds.length) {
    const result = await EmailQueueJob.updateMany(
      { _id: { $in: duplicateIds }, state: 'queued' },
      { $set: { state: 'failed', error: 'expired: duplicate of a newer job for the same recipient and subject', lockedUntil: null } }
    );
    expiredDuplicates = Number(result && (result.modifiedCount ?? result.nModified)) || 0;
  }
  return { expiredChampion, expiredDuplicates };
};

const runEmailQueueBatch = async ({
  EmailQueueJob,
  deliver,
  limit = 5,
  delayMs = 600,
  // How long this invocation may spend sending. Zero means no limit (the tests' default).
  budgetMs = 0,
  wait = (duration) => new Promise(resolve => setTimeout(resolve, duration)),
  nowFn = () => new Date()
}) => {
  const now = nowFn();
  const startedAt = now.getTime();
  await EmailQueueJob.updateMany(
    { state: 'processing', lockedUntil: { $lte: now } },
    { $set: { state: 'queued', lockedUntil: null, runAt: now } }
  );
  const outcomes = [];
  for (let i = 0; i < limit; i += 1) {
    const attemptNow = nowFn();
    // Out of time: stop here. Everything unclaimed stays queued for the next run.
    if (budgetMs > 0 && attemptNow.getTime() - startedAt >= budgetMs) break;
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
  claimUniqueSendLog,
  emailQueueWindowMs,
  expireStaleQueueJobs,
  applyLegacyQueueCleanup,
  deliverOnce,
  getNextUtcDayStart,
  releaseUniqueSendLog,
  isHardBounce,
  runEmailQueueBatch,
  sendWithRetry,
  stripStudentIdFromName,
  validateEmailAddress
};
