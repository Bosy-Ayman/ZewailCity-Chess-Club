const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const readPage = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', name), 'utf8');

const mutatingCalls = (source) => {
  const calls = [];
  const re = /(fetch|safeFetchJson)\(\s*`([^`]+)`\s*(,\s*\{)?/g;
  let match;
  while ((match = re.exec(source))) {
    const tail = source.slice(match.index, match.index + 700);
    if (!/method:\s*["'](POST|PUT|PATCH|DELETE)["']/.test(tail)) continue;
    calls.push({ url: match[2], text: tail.split('\n').slice(0, 7).join('\n') });
  }
  return calls;
};

// Public endpoints (verified against the route guards in server.js).
const PUBLIC = [
  /\/register$/, /\/leave$/, /\/start-attempt$/, /\/submit-score$/, /\/users\/cheer$/,
  /\/feedback$/, /\/predictions$/, /\/predictions\//, /\/puzzle-tournaments\/\$\{[^}]+\}\/puzzles\/\$\{[^}]+\}\/attempts/,
  /\/applications$/, /\/api\/contact$/, /\/heartbeat$/, /\/training-assessments$/,
  /\/admin\/(signup|green)/, /\/signup\//, /\/login/, /\/puzzle-tournaments\/\$\{[^}]+\}\//,
];

// Routes guarded by requireAdmin / requireTournamentStaff.
const PROTECTED = [
  /\/api\/(admin|users\/registered-emails|certificates|staff)(\/|`|$)/,
  /\/api\/tournaments\/\$\{[^}]+\}`$/,
  /\/predictions\/settings$/,
  /\/players|\/matches|\/rounds|\/broadcast-winner|\/send-certificates|players-availability/,
];

test('a request without a token says so instead of a bare permission error', () => {
  assert.match(src, /if \(!header\) return res\.status\(401\)\.json\(\{ error: 'Authentication required: this request carried no sign-in token/);
  assert.equal((src.match(/error: 'Authentication required\.'/g) || []).length, 0, 'no bare Authentication required. remains');
});

test('every call to a protected route sends the sign-in token', () => {
  const offenders = [];
  let checked = 0;
  for (const page of ['Admin.jsx', 'CalendarEdit.jsx', 'TournamentDetails.jsx', 'Profile.jsx']) {
    for (const call of mutatingCalls(readPage(page))) {
      if (PUBLIC.some((r) => r.test(call.url))) continue;
      if (!PROTECTED.some((r) => r.test(call.url))) continue;
      checked++;
      if (!/withAuthHeader|Authorization/.test(call.text)) offenders.push(page + ' -> ' + call.url);
    }
  }
  assert.ok(checked >= 10, 'expected to inspect the protected calls, inspected ' + checked);
  assert.deepEqual(offenders, [], 'these protected calls omit the token: ' + offenders.join(', '));
});