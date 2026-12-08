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

const getWeekdayFormatter = () => {
  if (!weekdayFormatter) {
    weekdayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: CLUB_TIME_ZONE, weekday: 'short' });
  }
  return weekdayFormatter;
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

module.exports = {
  CLUB_TIME_ZONE,
  CLUB_TOURNAMENT_DAYS,
  CLUB_TOURNAMENT_DAY_NAMES,
  clubNow,
  getClubDateKey,
  getClubWeekday,
  getClubWeekdayName,
  isClubTournamentDay,
  setNowProvider
};