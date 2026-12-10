'use strict';

// Club-local calendar helpers for the discovery cron.
//
// Everything here is resolved in Africa/Cairo, never in the runtime's own
// timezone: Vercel runs functions in UTC, and Egypt observes daylight-saving
// time (+02:00 in winter, +03:00 in summer), so UTC arithmetic would drift by
// an hour for roughly half the year.
const CLUB_TIME_ZONE = 'Africa/Cairo';

// The club only organises tournaments on these nights.
// Indices match the cron day-of-week field: 0 = Sunday ... 6 = Saturday.
const CLUB_TOURNAMENT_DAYS = Object.freeze([4, 5, 6]);
const CLUB_TOURNAMENT_DAY_NAMES = Object.freeze(['Thursday', 'Friday', 'Saturday']);

const WEEKDAY_INDEX = Object.freeze({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 });
const WEEKDAY_NAMES = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);

let weekdayFormatter = null;
let dateFormatter = null;
let offsetFormatter = null;

const getWeekdayFormatter = () => {
  if (!weekdayFormatter) {
    weekdayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: CLUB_TIME_ZONE, weekday: 'short' });
  }
  return weekdayFormatter;
};

const getOffsetFormatter = () => {
  if (!offsetFormatter) {
    offsetFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: CLUB_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  }
  return offsetFormatter;
};

const getDateFormatter = () => {
  if (!dateFormatter) {
    dateFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: CLUB_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
  }
  return dateFormatter;
};

// Injectable clock so tests can pin the calendar without touching system time.
// Production always uses the real clock.
let nowProvider = () => new Date();

const setNowProvider = (provider) => {
  nowProvider = typeof provider === 'function' ? provider : () => new Date();
};

const clubNow = () => nowProvider();

const toDate = (value) => {
  if (value instanceof Date) return value;
  if (value === undefined || value === null) return new Date(nowProvider());
  return new Date(value);
};

/** Weekday in Africa/Cairo, 0 (Sunday) through 6 (Saturday); null if invalid. */
const getClubWeekday = (at = undefined) => {
  const date = toDate(at);
  if (!Number.isFinite(date.getTime())) return null;
  const label = getWeekdayFormatter().format(date);
  const index = WEEKDAY_INDEX[label];
  return index === undefined ? null : index;
};

const getClubWeekdayName = (at = undefined) => {
  const index = getClubWeekday(at);
  return index === null ? null : WEEKDAY_NAMES[index];
};

/** Calendar date in Africa/Cairo as YYYY-MM-DD. */
const getClubDateKey = (at = undefined) => {
  const date = toDate(at);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = getDateFormatter().formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
};

/** True only on the club's tournament nights, judged in Africa/Cairo. */
const isClubTournamentDay = (at = undefined) => {
  const index = getClubWeekday(at);
  return index !== null && CLUB_TOURNAMENT_DAYS.includes(index);
};

// Milliseconds Africa/Cairo is ahead of UTC at the given instant.
const getClubOffsetMs = (instant) => {
  const parts = getOffsetFormatter().formatToParts(instant);
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value);
  const wallClockAsUtc = Date.UTC(
    pick('year'),
    pick('month') - 1,
    pick('day'),
    pick('hour') % 24,
    pick('minute'),
    pick('second')
  );
  return wallClockAsUtc - instant.getTime();
};

/**
 * The real instant for a wall-clock time the club wrote down in Africa/Cairo.
 * `monthIndex` is 0-based, like Date.UTC. Returns null when the parts are unusable.
 */
const clubWallClockToDate = (year, monthIndex, day, hour = 0, minute = 0, second = 0) => {
  const asIfUtc = Date.UTC(year, monthIndex, day, hour, minute, second);
  if (!Number.isFinite(asIfUtc)) return null;
  const guess = new Date(asIfUtc);
  return new Date(asIfUtc - getClubOffsetMs(guess));
};

/** Hour of the day in Africa/Cairo, 0-23; null if the value is unusable. */
const getClubHour = (at = undefined) => {
  const date = toDate(at);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = getOffsetFormatter().formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  return Number.isFinite(hour) ? hour % 24 : null;
};

/** Wall-clock hour and minute in Africa/Cairo, or null when the value is unusable. */
const getClubClock = (at = undefined) => {
  const date = toDate(at);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = getOffsetFormatter().formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value) % 24;
  const minute = Number(parts.find((part) => part.type === 'minute')?.value);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { hour, minute };
};

const dateKeyToClubDate = (dateKey, hour, minute) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!match) return null;
  return clubWallClockToDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, minute);
};

// The hour and minute the club usually starts at, taken from the tournaments that
// are already stored rather than from a number typed in here. Null when there is
// nothing to learn from yet.
const usualClubStart = (tournaments = []) => {
  const counts = new Map();
  for (const tournament of tournaments || []) {
    const startsAt = tournament && tournament.startsAt;
    if (!startsAt) continue;
    const instant = toDate(startsAt);
    if (!Number.isFinite(instant.getTime())) continue;
    const clock = getClubClock(instant);
    if (!clock) continue;
    const key = `${clock.hour}:${clock.minute}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let best = null;
  for (const [key, count] of counts.entries()) {
    if (!best || count > best.count) {
      const [hour, minute] = key.split(':').map(Number);
      best = { hour, minute, count };
    }
  }
  return best ? { hour: best.hour, minute: best.minute } : null;
};

/** One club night: its club-local date, its real start, and whether that start is the usual slot. */
const describeClubNight = (candidate, tournaments = []) => {
  const index = getClubWeekday(candidate);
  if (index === null || !CLUB_TOURNAMENT_DAYS.includes(index)) return null;
  const dateKey = getClubDateKey(candidate);

  let startAt = null;
  let startIsTypical = false;
  for (const tournament of tournaments || []) {
    const startsAt = tournament && tournament.startsAt;
    if (!startsAt) continue;
    const instant = toDate(startsAt);
    if (!Number.isFinite(instant.getTime())) continue;
    if (getClubDateKey(instant) !== dateKey) continue;
    if (!startAt || instant.getTime() < new Date(startAt).getTime()) startAt = instant.toISOString();
  }
  if (!startAt) {
    const usual = usualClubStart(tournaments);
    if (usual) {
      const onNight = dateKeyToClubDate(dateKey, usual.hour, usual.minute);
      if (onNight) {
        startAt = onNight.toISOString();
        startIsTypical = true;
      }
    }
  }

  return { dateKey, dayName: WEEKDAY_NAMES[index], startAt, startIsTypical };
};

/**
 * The next `count` club tournament nights, in club-local terms, so the Chess Hub and
 * the Calendar page can show the club's own schedule instead of an empty stretch. A
 * club night stops counting as tonight once its arena window is over (23:00 club
 * time), so a late-night visitor is pointed at the next one.
 *
 * `startAt` is that night's real start: the earliest tournament already scheduled on
 * the date when there is one, otherwise the club's usual slot taken from the stored
 * tournaments, flagged with `startIsTypical` so a page can say which it is.
 */
const clubNightsAhead = (at = undefined, count = 8, tournaments = []) => {
  const from = toDate(at);
  if (!Number.isFinite(from.getTime())) return [];
  const hour = getClubHour(from);
  const nights = [];
  for (let offset = 0; offset <= 40 && nights.length < count; offset += 1) {
    if (offset === 0 && hour !== null && hour >= 23) continue;
    const candidate = new Date(from.getTime() + offset * 86400000);
    const night = describeClubNight(candidate, tournaments);
    if (night) nights.push({ ...night, isToday: offset === 0 });
  }
  return nights;
};

/**
 * The next club tournament night plus the nights after it, so one call answers both
 * "when is the next one" and "what is coming up".
 */
const nextClubTournamentNight = (at = undefined, tournaments = []) => {
  const nights = clubNightsAhead(at, 8, tournaments);
  if (!nights.length) return null;
  return { ...nights[0], nights };
};

module.exports = {
  CLUB_TIME_ZONE,
  CLUB_TOURNAMENT_DAYS,
  CLUB_TOURNAMENT_DAY_NAMES,
  clubNightsAhead,
  clubNow,
  clubWallClockToDate,
  getClubDateKey,
  getClubClock,
  getClubHour,
  getClubWeekday,
  getClubWeekdayName,
  isClubTournamentDay,
  nextClubTournamentNight,
  setNowProvider
};
