// The helper bot's one live answer: which matches are tomorrow.
//
// "Tomorrow" is the next calendar day in Africa/Cairo, never in the runtime's timezone. Vercel
// runs in UTC and Egypt shifts between +02:00 and +03:00, so a UTC day boundary is wrong for
// part of every year and wrong for two hours of every day: at 00:30 Cairo it is still 21:30 UTC
// the previous day. That exact bug bit the match reminders before.

const { getClubDateKey, clubWallClockToDate } = require('../clubSchedule');

const pad = (value) => String(value).padStart(2, '0');

// The calendar day after a YYYY-MM-DD key. Pure calendar arithmetic: adding 24 hours to an
// instant is not the same thing on a daylight-saving night.
const nextDateKey = (dateKey) => {
  const [year, month, day] = String(dateKey).split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
};

// Tomorrow's date key in the club's timezone, from a given instant.
const cairoTomorrowKey = (now) => nextDateKey(getClubDateKey(now));

// A match time is typed by the club in Cairo wall clock: either a full "YYYY-MM-DD HH:MM" or a
// bare "HH:MM" that belongs to the tournament's start date. Anything else is not guessed at.
const parseMatchInstant = (matchTime, fallbackDate) => {
  if (!matchTime || typeof matchTime !== 'string') return null;
  const value = matchTime.trim();
  if (!value || /^(tbd|pending)$/i.test(value)) return null;

  const full = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (full) {
    const instant = clubWallClockToDate(
      Number(full[1]), Number(full[2]) - 1, Number(full[3]),
      Number(full[4] || 0), Number(full[5] || 0)
    );
    return instant && Number.isFinite(instant.getTime()) ? instant : null;
  }

  const clock = value.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  const dateSource = String(fallbackDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (clock && dateSource) {
    let hour = Number(clock[1]);
    const meridiem = (clock[3] || '').toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    const instant = clubWallClockToDate(
      Number(dateSource[1]), Number(dateSource[2]) - 1, Number(dateSource[3]),
      hour, Number(clock[2])
    );
    return instant && Number.isFinite(instant.getTime()) ? instant : null;
  }
  return null;
};

const cairoTimeLabel = (instant) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false
}).format(instant);

// Every match whose Cairo calendar day is the given day, in time order. Pure, so a test can pin
// the day boundary without a database.
const matchesOnDateKey = (tournaments, dateKey) => {
  const found = [];
  (Array.isArray(tournaments) ? tournaments : []).forEach((tournament) => {
    (tournament && Array.isArray(tournament.matches) ? tournament.matches : []).forEach((match) => {
      const instant = parseMatchInstant(match && match.matchTime, tournament && tournament.startDate);
      if (!instant) return;
      if (getClubDateKey(instant) !== dateKey) return;
      found.push({
        tournament: tournament.title || 'Tournament',
        round: match.round || null,
        white: match.white || 'TBD',
        black: match.black || 'TBD',
        time: cairoTimeLabel(instant),
        location: match.location || '',
        sortKey: instant.getTime()
      });
    });
  });
  return found.sort((a, b) => a.sortKey - b.sortKey).map(({ sortKey, ...rest }) => rest);
};

function registerHelperBotRoutes(app, { Tournament }) {
  app.get('/api/helper/matches-tomorrow', async (req, res) => {
    try {
      const tomorrow = cairoTomorrowKey(new Date());
      const tournaments = await Tournament.find({})
        .select('title startDate matches')
        .limit(200)
        .lean();
      return res.json({ date: tomorrow, matches: matchesOnDateKey(tournaments, tomorrow) });
    } catch (error) {
      // A failed read says so. The bot never answers from an older copy.
      return res.status(500).json({ error: 'Could not read the schedule right now.' });
    }
  });
}

module.exports = { registerHelperBotRoutes, cairoTomorrowKey, nextDateKey, parseMatchInstant, matchesOnDateKey };
