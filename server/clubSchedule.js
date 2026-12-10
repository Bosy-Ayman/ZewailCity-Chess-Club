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

/**
 * The next club tournament night, in club-local terms, so the Chess Hub can fill an
 * otherwise empty "Upcoming" tab with something true instead of nothing. A club
 * night stops counting as tonight once its arena window is over (23:00 club time),
 * so a late-night visitor is pointed at the next one.
 */
const nextClubTournamentNight = (at = undefined) => {
  const from = toDate(at);
  if (!Number.isFinite(from.getTime())) return null;
  const hour = getClubHour(from);
  for (let offset = 0; offset <= 7; offset += 1) {
    if (offset === 0 && hour !== null && hour >= 23) continue;
    const candidate = new Date(from.getTime() + offset * 86400000);
    const index = getClubWeekday(candidate);
    if (index === null || !CLUB_TOURNAMENT_DAYS.includes(index)) continue;
    return { dateKey: getClubDateKey(candidate), dayName: WEEKDAY_NAMES[index], isToday: offset === 0 };
  }
  return null;
};

module.exports = {
  CLUB_TIME_ZONE,
  CLUB_TOURNAMENT_DAYS,
  CLUB_TOURNAMENT_DAY_NAMES,
  clubNow,
  clubWallClockToDate,
  getClubDateKey,
  getClubHour,
  getClubWeekday,
  getClubWeekdayName,
  isClubTournamentDay,
  nextClubTournamentNight,
  setNowProvider
};
