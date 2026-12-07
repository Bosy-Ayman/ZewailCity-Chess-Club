const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

const readPage = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', name), 'utf8');

// Extracts every request that mutates data, with the text of its options object.
const mutatingCalls = (source) => {
  const calls = [];
  const re = /(fetch|safeFetchJson)\(\s*`([^`]+)`\s*(,\s*\{)?/g;
  let match;
  while ((match = re.exec(source))) {
    const start = match.index;
    const tail = source.slice(start, start + 600);
    if (!/method:\s*["'](POST|PUT|PATCH|DELETE)["']/.test(tail)) continue;
    calls.push({ url: match[2], text: tail.split('\n').slice(0, 6).join('\n') });
  }
  return calls;
};

test('a request without a token says so instead of a bare permission error', () => {
  assert.match(src, /if \(!header\) return res\.status\(401\)\.json\(\{ error: 'Authentication required: this request carried no sign-in token/);
  assert.match(src, /code: 'NO_AUTH_HEADER'/);
  assert.equal((src.match(/error: 'Authentication required\.'/g) || []).length, 0, 'no bare Authentication required. remains');
});

test('every protected admin mutation sends the sign-in token', () => {
  // Public endpoints that legitimately need no token.
  const publicRoutes = [/\/register$/, /\/api\/tournaments\/\$\{[^}]+\}\/predictions$/];
  const offenders = [];
  for (const page of ['Admin.jsx', 'CalendarEdit.jsx']) {
    for (const call of mutatingCalls(readPage(page))) {
      if (publicRoutes.some((r) => r.test(call.url))) continue;
      if (!/withAuthHeader|Authorization/.test(call.text)) offenders.push(page + ' -> ' + call.url);
    }
  }
  assert.deepEqual(offenders, [], 'these admin mutations omit the token: ' + offenders.join(', '));
});