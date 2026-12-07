// Canonical form used to decide whether two sign-ups are the same person.
//
// Stored accounts were created with whatever the validator produced (trim + lowercase),
// so 'john@x.com.', 'jo+1@gmail.com' and 'john@gmail.com' can all exist as separate
// users today. Before refusing a sign-up we compare this weaker canonical form, which
// covers the realistic ways one person re-uses their own address.
const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

const canonicalizeEmail = (value) => {
  const raw = String(value || '').trim().toLowerCase();
  const atIndex = raw.lastIndexOf('@');
  if (atIndex <= 0 || atIndex !== raw.indexOf('@')) return raw;

  let local = raw.slice(0, atIndex);
  let domain = raw.slice(atIndex + 1).replace(/\.+$/, ''); // trailing dots are equivalent
  if (!local || !domain) return raw;

  // Gmail ignores dots in the local part and treats +tag as a folder:
  // 's.youssef+x@googlemail.com' and 'syoussef@gmail.com' are one mailbox.
  if (GMAIL_DOMAINS.has(domain)) {
    domain = 'gmail.com';
    local = local.split('+')[0].replace(/\./g, '');
  }

  return `${local}@${domain}`;
};

// Candidate stored forms to look up for a submitted address. The exact normalized value
// is first and is what almost every account matches on.
const emailLookupCandidates = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  const canonical = canonicalizeEmail(normalized);
  const candidates = [normalized, canonical];
  const atIndex = canonical.lastIndexOf('@');
  if (atIndex > 0) {
    const local = canonical.slice(0, atIndex);
    const domain = canonical.slice(atIndex + 1);
    // Allow for accounts stored before normalization: whitespace, trailing dot, casing.
    candidates.push(`${local}@${domain}.`);
    if (domain === 'gmail.com') candidates.push(`${local}@googlemail.com`);
  }
  return [...new Set(candidates.filter(Boolean))];
};

module.exports = { canonicalizeEmail, emailLookupCandidates };