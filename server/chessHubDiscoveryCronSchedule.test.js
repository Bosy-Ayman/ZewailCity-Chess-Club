'use strict';

// Cron scheduling contract for the automatic discovery job.
//
// Two things are pinned here:
//   1. vercel.json stays within the Vercel Hobby allowance (one run per day)
//      and keeps only the Thursday/Friday/Saturday club nights.
//   2. The in-handler day guard resolves the weekday in Africa/Cairo, so a run
//      is never judged against the runtime's own UTC clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const club = require('./clubSchedule');

const CAIRO = 'Africa/Cairo';
const CRON_PATH = '/api/cron/chesshub-discovery';
const TEST_SECRET = 'integration-secret-value';

const readCrons = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8')).crons;

const discoveryCron = () => readCrons().find((entry) => entry.path === CRON_PATH);

const parseSchedule = (expression) => {
  const fields = String(expression).trim().split(/\s+/);
  assert.equal(fields.length, 5, 'a Vercel cron expression has exactly five fields');
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  return { minute, hour, dayOfMonth, month, dayOfWeek };
};

const cairoTime = (iso) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: CAIRO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

const utcWeekday = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date(iso));

// --- Schedule contract -----------------------------------------------------

test('vercel.json schedules discovery once a day on the club nights', () => {
  const cron = discoveryCron();
  assert.ok(cron, 'the discovery cron entry must exist');
  assert.equal(cron.path, CRON_PATH, 'the configured path must match the Express route');
  const { minute, hour, dayOfMonth, month, dayOfWeek } = parseSchedule(cron.schedule);
  assert.equal(minute, '0', 'fires on the hour');
  assert.equal(hour, '18', '18:00 UTC');
  assert.equal(dayOfMonth, '*', 'no day-of-month restriction');
  assert.equal(month, '*', 'every month');
  assert.equal(dayOfWeek, '4,5,6', 'Thursday, Friday and Saturday');
});

test('the discovery schedule is valid for the Vercel Hobby plan', () => {
  const { minute, hour, dayOfMonth, dayOfWeek } = parseSchedule(discoveryCron().schedule);
  // Hobby rejects anything that would run more than once per day, so neither the
  // minute nor the hour field may contain a wildcard, step or range.
  for (const field of [minute, hour]) {
    assert.ok(!/[*/-]/.test(field), 'field ' + field + ' must pin a single daily moment');
  }
  // Vercel forbids restricting day-of-month and day-of-week at the same time.
  assert.equal(dayOfMonth, '*');
  // Vercel rejects MON/TUE style names and accepts 0-6 only.
  assert.ok(/^[0-6](,[0-6])*$/.test(dayOfWeek), 'day-of-week must be numeric, got ' + dayOfWeek);
  assert.deepEqual(dayOfWeek.split(',').map(Number).sort(), [4, 5, 6]);
});

test('the unrelated email-queue cron is unchanged', () => {
  const cron = readCrons().find((entry) => entry.path === '/api/cron/email-queue');
  assert.ok(cron, 'the email queue cron must survive this change');
  assert.equal(cron.schedule, '0 6 * * *');
});

// --- Club calendar ---------------------------------------------------------

test('discovery is allowed on Thursday, Friday and Saturday', () => {
  const cases = ['2026-12-10T18:00:00Z', '2026-12-11T18:00:00Z', '2026-12-12T18:00:00Z'];
  for (const iso of cases) {
    assert.equal(club.isClubTournamentDay(new Date(iso)), true, iso + ' is a club night');
  }
});

test('discovery is skipped on Sunday, Monday, Tuesday and Wednesday', () => {
  const cases = ['2026-12-13T18:00:00Z', '2026-12-14T18:00:00Z', '2026-12-15T18:00:00Z', '2026-12-16T18:00:00Z'];
  for (const iso of cases) {
    assert.equal(club.isClubTournamentDay(new Date(iso)), false, iso + ' is not a club night');
  }
});

test('the guard reads Africa/Cairo, not the server timezone', () => {
  // Saturday 22:30 UTC is already Sunday 00:30 in Cairo. A UTC-based guard
  // would allow the run; the club-local guard must refuse it.
  const saturdayUtc = new Date('2026-12-12T22:30:00Z');
  assert.equal(utcWeekday(saturdayUtc), 'Sat', 'sanity: this instant is Saturday in UTC');
  assert.equal(club.getClubWeekdayName(saturdayUtc), 'Sunday');
  assert.equal(club.isClubTournamentDay(saturdayUtc), false, 'Cairo Sunday is not a club night');

  // Wednesday 22:30 UTC is Thursday 00:30 in Cairo. A UTC-based guard would
  // skip the run; the club-local guard must allow it.
  const wednesdayUtc = new Date('2026-12-09T22:30:00Z');
  assert.equal(utcWeekday(wednesdayUtc), 'Wed', 'sanity: this instant is Wednesday in UTC');
  assert.equal(club.getClubWeekdayName(wednesdayUtc), 'Thursday');
  assert.equal(club.isClubTournamentDay(wednesdayUtc), true, 'Cairo Thursday is a club night');
});

test('the club date key is rendered in Africa/Cairo', () => {
  // 22:30 UTC on 2026-12-12 is already the next calendar day in Cairo.
  assert.equal(club.getClubDateKey(new Date('2026-12-12T22:30:00Z')), '2026-12-13');
  assert.equal(club.getClubDateKey(new Date('2026-12-12T18:00:00Z')), '2026-12-12');
});

test('18:00 UTC stays inside the 20:00-23:59 Cairo tournament window across DST', () => {
  // Egypt runs +02:00 in winter and +03:00 while daylight saving is active.
  assert.equal(cairoTime('2026-01-15T18:00:00Z'), '20:00', 'winter: +02:00');
  assert.equal(cairoTime('2026-07-15T18:00:00Z'), '21:00', 'summer: +03:00');
  // DST starts around the last Friday of April and ends around the last Thursday of October.
  assert.equal(cairoTime('2026-04-23T18:00:00Z'), '20:00', 'day before the switch');
  assert.equal(cairoTime('2026-04-24T18:00:00Z'), '21:00', 'day of the switch');
  assert.equal(cairoTime('2026-10-29T18:00:00Z'), '21:00', 'last day of DST');
  assert.equal(cairoTime('2026-10-30T18:00:00Z'), '20:00', 'after the switch');
});

test('the guard never depends on the process timezone', () => {
  const reference = new Date('2026-12-10T18:00:00Z');
  const previous = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      assert.equal(club.getClubWeekdayName(reference), 'Thursday', 'TZ=' + zone);
      assert.equal(club.isClubTournamentDay(reference), true, 'TZ=' + zone);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});

// --- Route behaviour -------------------------------------------------------

process.env.ZC_SKIP_DOTENV = '1';
process.env.NODE_ENV = 'production';
process.env.ZC_SKIP_DB = '1';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-for-requests';
process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/zc_test_never_connected';

const app = require('./server');

const withServer = async (fn) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn('http://127.0.0.1:' + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

const pinClock = (iso) => club.setNowProvider(() => new Date(iso));
const resetClock = () => club.setNowProvider(null);

const withSecret = async (fn) => {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = TEST_SECRET;
  try { return await fn(); } finally {
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
};

const callCron = (base, headers) => fetch(base + CRON_PATH, { headers: headers || {} });

test('cron authentication is unchanged by the schedule guard', async () => {
  const previous = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  resetClock();
  try {
    await withServer(async (base) => {
      assert.equal((await callCron(base)).status, 503, 'no configured secret fails closed');
      process.env.CRON_SECRET = TEST_SECRET;
      assert.equal((await callCron(base)).status, 401, 'missing header');
      assert.equal((await callCron(base, { authorization: 'Bearer wrong' })).status, 401, 'wrong bearer');
      assert.equal((await callCron(base, { authorization: 'Bearer ' + TEST_SECRET.slice(0, -1) })).status, 401, 'truncated secret');
      assert.equal((await fetch(base + CRON_PATH + '?secret=wrong')).status, 401, 'wrong query secret');
    });
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
});

test('an authenticated run on a non-club day is skipped, not executed', async () => {
  pinClock('2026-12-13T18:00:00Z'); // Sunday in Cairo
  try {
    await withSecret(async () => {
      await withServer(async (base) => {
        const response = await callCron(base, { authorization: 'Bearer ' + TEST_SECRET });
        assert.equal(response.status, 200, 'a skipped day is still a successful cron response');
        const body = await response.json();
        assert.equal(body.success, true);
        assert.equal(body.skipped, 'outside_club_schedule');
        assert.equal(body.timezone, 'Africa/Cairo');
        assert.equal(body.clubWeekday, 'Sunday');
        assert.deepEqual(body.clubDays, ['Thursday', 'Friday', 'Saturday']);
      });
    });
  } finally { resetClock(); }
});

test('an authenticated run on each club night passes the guard into the worker', async () => {
  for (const iso of ['2026-12-10T18:00:00Z', '2026-12-11T18:00:00Z', '2026-12-12T18:00:00Z']) {
    pinClock(iso);
    try {
      await withSecret(async () => {
        await withServer(async (base) => {
          const response = await callCron(base, { authorization: 'Bearer ' + TEST_SECRET });
          // This suite has no database, so the worker fails only after the day
          // guard has let the run through - which is exactly what is asserted.
          assert.equal(response.status, 500, iso + ' must pass the day guard');
          assert.equal((await response.json()).error, 'Discovery pass failed.');
        });
      });
    } finally { resetClock(); }
  }
});

// The lock itself is exercised deterministically in chessHubDiscoverySchedule.test.js
// (an overlapping run resolves to skipped: 'already_running'). Racing two HTTP
// requests here only proved the database timeout, so the route is pinned at the
// wiring level instead: auth, then the day guard, then the single-flight wrapper.
test('the cron route keeps its safety chain: auth -> day guard -> single-flighted pass', () => {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const start = source.indexOf("app.get('/api/cron/chesshub-discovery'");
  assert.ok(start > -1, 'the discovery cron route must exist');
  const end = source.indexOf('\n});', start);
  const route = source.slice(start, end === -1 ? source.length : end);

  const unsetAt = route.indexOf('CRON_SECRET is not configured');
  const authAt = route.indexOf('isValidCronSecret');
  const guardAt = route.indexOf('isClubTournamentDay');
  const passAt = route.indexOf('discoveryWorker.runScheduledPass()');

  assert.ok(unsetAt > -1, 'a missing secret must fail closed');
  assert.ok(authAt > unsetAt, 'the secret check must come before authentication');
  assert.ok(guardAt > authAt, 'the day guard must not run before authentication');
  assert.ok(passAt > guardAt, 'the day guard must run before any discovery work');
  assert.ok(!route.includes('runScheduledPassUnlocked'), 'the cron must not bypass the single-flight wrapper');
});

// server.js keeps background timers alive, so report and exit deterministically.
let failures = 0;
let passed = 0;
test.afterEach((t) => { if (t.error) failures += 1; else passed += 1; });
test.after(() => {
  console.log('# pass ' + passed);
  console.log('# fail ' + failures);
  setTimeout(() => process.exit(failures > 0 ? 1 : 0), 50).unref();
});