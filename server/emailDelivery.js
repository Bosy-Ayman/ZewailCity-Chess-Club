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
        return { success: false, hardBounce: isHardBounce(error), attempts: attempt, errors, error: getErrorMessage(error) };
      }
    } catch (error) {
      errors.push({ attempt, message: getErrorMessage(error) });
      if (isHardBounce(error) || attempt === maxAttempts || error.code === 'EMAIL_DAILY_CAP') {
        return { success: false, hardBounce: isHardBounce(error), attempts: attempt, errors, error: getErrorMessage(error) };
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

module.exports = {
  deliverOnce,
  isHardBounce,
  sendWithRetry,
  stripStudentIdFromName,
  validateEmailAddress
};
