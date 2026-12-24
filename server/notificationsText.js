// Every notification row stores a short title and a body. The message string is what the
// server has always written, so the same split runs in two places: when a row is created,
// and again when an older row that predates the fields is read.

const LEADING_SYMBOLS = /^[^\p{L}\p{N}]+/u;
const SENTENCE_BREAK = /^(.{1,120}?[.!?])\s+([\s\S]+)$/u;

function stripLeadingSymbols(text) {
  return String(text || '').replace(LEADING_SYMBOLS, '').trim();
}

// "CHAMPION CROWNED" reads as shouting in a bold title line; "Champion Crowned" does not.
function titleCaseIfShouting(text) {
  if (!text || text.length < 4) return text;
  if (text !== text.toUpperCase() || !/[A-Z]/.test(text)) return text;
  return text
    .toLowerCase()
    .replace(/(^|[\s/·-])([a-z])/g, (match, lead, letter) => lead + letter.toUpperCase());
}

function trimTitle(title) {
  return titleCaseIfShouting(stripLeadingSymbols(title)).replace(/[.!?]+$/u, '').trim();
}

/**
 * Split one notification message into { title, body }.
 * Three shapes cover everything the server writes:
 *   "Champion Crowned: Ahmed won the Blitz"   label before a colon
 *   "ZC Blitz · R1 · You vs Mazen · White"    middot separated details
 *   "Mazen registered for the Spring Rapid"   one sentence, so the title is the whole line
 */
function splitNotificationText(message) {
  const raw = String(message || '').replace(/\s+/g, ' ').trim();
  if (!raw) return { title: '', body: '' };

  const middot = raw.indexOf(' · ');
  if (middot > 2 && middot <= 60) {
    return { title: trimTitle(raw.slice(0, middot)), body: raw.slice(middot + 3).trim() };
  }

  const colon = raw.match(/^([^:]{2,60}):\s+([\s\S]+)$/u);
  if (colon && !/[.!?]$/u.test(colon[1])) {
    return { title: trimTitle(colon[1]), body: colon[2].trim() };
  }

  const sentence = raw.match(SENTENCE_BREAK);
  if (sentence) {
    return { title: trimTitle(sentence[1]), body: sentence[2].trim() };
  }

  return { title: trimTitle(raw), body: '' };
}

module.exports = { splitNotificationText, stripLeadingSymbols };
