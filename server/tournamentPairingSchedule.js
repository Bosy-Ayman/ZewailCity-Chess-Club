const { getOpenPredictionMatches } = require('./tournamentPredictions');
const { getMatchLoser } = require('./knockoutAdvance');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const CAIRO_TIME_ZONE = 'Africa/Cairo';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FONT_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSansArabic.ttf');

const toDateKey = (year, month, day) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const parseDateKey = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  if (
    date.getUTCFullYear() !== Number(yearText) ||
    date.getUTCMonth() !== Number(monthText) - 1 ||
    date.getUTCDate() !== Number(dayText)
  ) return null;
  return { year: Number(yearText), month: Number(monthText), day: Number(dayText) };
};

const getCairoDateKey = (date = new Date()) => {
  const value = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(value.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: CAIRO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(value);
  const part = (type) => parts.find((entry) => entry.type === type)?.value;
  return toDateKey(part('year'), part('month'), part('day'));
};

const getTomorrowCairoDateKey = (now = new Date()) => {
  const today = parseDateKey(getCairoDateKey(now));
  if (!today) return null;
  const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return toDateKey(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate());
};

const parseMatchDateKey = (matchTime, fallbackDate, now = new Date()) => {
  const value = String(matchTime || '').trim();
  if (!value || /^(tbd|pending)$/i.test(value)) return null;

  const isoDate = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) {
    if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(value)) {
      return getCairoDateKey(new Date(value));
    }
    const dateKey = toDateKey(Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3]));
    return parseDateKey(dateKey) ? dateKey : null;
  }

  const fallback = parseDateKey(fallbackDate);
  const reference = fallback || parseDateKey(getCairoDateKey(now));
  if (!reference) return null;

  const monthDay = value.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,?\s+.*)?$/);
  if (monthDay) {
    const month = MONTHS.findIndex((name) => name === monthDay[1].slice(0, 3).toLowerCase()) + 1;
    const day = Number(monthDay[2]);
    if (!month || day < 1 || day > 31) return null;
    let year = reference.year;
    if (month < reference.month || (month === reference.month && day < reference.day)) year += 1;
    const dateKey = toDateKey(year, month, day);
    return parseDateKey(dateKey) ? dateKey : null;
  }

  if (/^\d{1,2}:\d{2}\s*(?:AM|PM)?$/i.test(value) && fallbackDate) {
    return fallback ? fallbackDate : null;
  }
  return null;
};

const formatScheduleDate = (dateKey) => {
  const date = parseDateKey(dateKey);
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO_TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  }).format(new Date(Date.UTC(date.year, date.month - 1, date.day, 12)));
};

const parseScheduleTime = (matchTime) => {
  const value = String(matchTime || '');
  if (/^\d{4}-\d{2}-\d{2}T.*(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(value)) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: CAIRO_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(date);
    return {
      hour: Number(parts.find((part) => part.type === 'hour')?.value),
      minute: Number(parts.find((part) => part.type === 'minute')?.value)
    };
  }
  const match = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const period = String(match[3] || '').toUpperCase();
  if (minute > 59 || hour > 23 || (period && (hour < 1 || hour > 12))) return null;
  if (period === 'PM' && hour < 12) hour += 12;
  if (period === 'AM' && hour === 12) hour = 0;
  return { hour, minute };
};

const formatScheduleTime = (matchTime) => {
  const time = parseScheduleTime(matchTime);
  if (!time) return 'Time TBD';
  const period = time.hour >= 12 ? 'PM' : 'AM';
  const hour = time.hour % 12 || 12;
  return `${hour}:${String(time.minute).padStart(2, '0')} ${period}`;
};

const isKnockoutTournament = (tournament) => {
  const type = String(tournament?.type || '').toLowerCase();
  return !type.includes('swiss') && (
    type.includes('knockout') ||
    type.includes('elimination') ||
    type.includes('single') ||
    type.includes('double')
  );
};

// The third-place match is not a match document: it is the two beaten semi-finalists, and its
// time is kept on the tournament. Anything that reads only tournament.matches cannot see it, so
// this rebuilds the same pairing the bracket shows, from the same stored results.
const getThirdPlacePairing = (tournament) => {
  const matchTime = String(tournament?.thirdPlaceMatchTime || '').trim();
  if (!matchTime) return null;
  const matches = Array.isArray(tournament?.matches) ? tournament.matches : [];
  const upper = matches.filter((match) => !match.bracket || match.bracket === 'upper');
  const rounds = [...new Set(upper.map((match) => Number(match.round) || 1))].sort((left, right) => left - right);
  if (rounds.length < 2) return null;
  const semiRound = rounds[rounds.length - 2];
  const semis = upper.filter((match) => (Number(match.round) || 1) === semiRound);
  if (semis.length !== 2) return null;
  const losers = semis.map((match) => getMatchLoser(
    match.result,
    String(match.white || '').trim(),
    String(match.black || '').trim()
  ));
  if (losers.some((name) => !name || /^bye$/i.test(name))) return null;
  return { white: losers[0], black: losers[1], matchTime, round: rounds[rounds.length - 1] };
};

// The 15-minute reminder worker walks match documents, and the third-place game has none. This
// says whether that game is inside the same window a normal match reminder uses, so the worker
// can send it the same email without inventing a second timing rule.
const THIRD_PLACE_REMINDER_WINDOW_MINUTES = 18;
const isThirdPlaceReminderDue = (tournament, startsAt, now = new Date(), windowMinutes = THIRD_PLACE_REMINDER_WINDOW_MINUTES) => {
  if (!tournament) return false;
  // One reminder per game: the worker runs every minute while the window is open.
  if (tournament.thirdPlaceReminderSent15Min) return false;
  // Only a knockout has a third-place game at all; a Swiss tournament is untouched.
  const type = String(tournament.type || '').toLowerCase();
  if (!type.includes('knockout') && !type.includes('elimination')) return false;
  // A third place already recorded means the game has been played.
  if (tournament.podium && tournament.podium[2] && String(tournament.podium[2].name || '').trim()) return false;
  if (!(startsAt instanceof Date) || !Number.isFinite(startsAt.getTime())) return false;
  const minutesUntil = (startsAt.getTime() - now.getTime()) / 60000;
  return minutesUntil > 0 && minutesUntil <= windowMinutes;
};

const getTomorrowPairings = (tournament, now = new Date()) => {
  const isKnockout = isKnockoutTournament(tournament);
  const dateKey = getTomorrowCairoDateKey(now);
  if (!dateKey) return { dateKey: null, dateLabel: '', matches: [], isKnockout };

  const boardNumbers = new Map();
  const entries = getOpenPredictionMatches(tournament?.matches || [])
    .map((match, index) => {
      const round = Number(match.round) || 1;
      const board = isKnockout ? null : (boardNumbers.get(round) || 0) + 1;
      if (!isKnockout) boardNumbers.set(round, board);
      return {
        matchId: String(match._id),
        round,
        ...(isKnockout ? {} : { board }),
        white: String(match.white || '').trim(),
        black: String(match.black || '').trim(),
        matchTime: formatScheduleTime(match.matchTime),
        timeSort: parseScheduleTime(match.matchTime),
        originalIndex: index,
        dateKey: parseMatchDateKey(match.matchTime, tournament?.startDate, now)
      };
    });

  // A scheduled third-place game belongs on the same sheet as the rest of the draw.
  const thirdPlace = isKnockout ? getThirdPlacePairing(tournament) : null;
  if (thirdPlace) {
    entries.push({
      matchId: 'third-place',
      thirdPlace: true,
      round: thirdPlace.round,
      white: thirdPlace.white,
      black: thirdPlace.black,
      matchTime: formatScheduleTime(thirdPlace.matchTime),
      timeSort: parseScheduleTime(thirdPlace.matchTime),
      originalIndex: entries.length,
      dateKey: parseMatchDateKey(thirdPlace.matchTime, tournament?.startDate, now)
    });
  }

  const matches = entries
    .filter((match) => match.dateKey === dateKey)
    .sort((left, right) => {
      const leftMinutes = left.timeSort ? left.timeSort.hour * 60 + left.timeSort.minute : Number.MAX_SAFE_INTEGER;
      const rightMinutes = right.timeSort ? right.timeSort.hour * 60 + right.timeSort.minute : Number.MAX_SAFE_INTEGER;
      return leftMinutes - rightMinutes ||
        left.round - right.round ||
        (left.board || 0) - (right.board || 0) ||
        left.originalIndex - right.originalIndex;
    })
    .map(({ timeSort, originalIndex, dateKey: _dateKey, ...match }) => match);

  return { dateKey, dateLabel: formatScheduleDate(dateKey), matches, isKnockout };
};

const escapeXml = (value) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const fitText = (value, x, y, maxWidth) => {
  const rawText = String(value || '');
  const text = escapeXml(rawText);
  const estimatedWidth = Array.from(rawText).reduce(
    (width, character) => width + (/\s/.test(character) ? 4.5 : 9),
    0
  );
  const fit = estimatedWidth > maxWidth
    ? ` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"`
    : '';
  return `<text x="${x}" y="${y}" fill="#fff8e8" font-family="Noto Sans Arabic, sans-serif" font-size="17" font-weight="600"${fit}>${text}</text>`;
};

// Each player gets a round photo in front of their name, so a pairing reads like a versus card:
// white on the left, black on the right, the two faces looking across the row at each other.
const avatarCircle = (photo, placeholder, id, cx, cy, radius) => {
  const image = photo || placeholder;
  const inner = Math.max(4, radius - 1.5);
  if (!image) {
    return `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="#221d15" stroke="rgba(255,255,255,0.14)" stroke-width="1.2" />`;
  }
  return `
    <clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${inner}" /></clipPath>
    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="#221d15" stroke="rgba(243,193,68,0.45)" stroke-width="1.2" />
    <image href="${image}" x="${cx - radius}" y="${cy - radius}" width="${radius * 2}" height="${radius * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})" />`;
};

const buildPairingScheduleSvg = ({ tournamentTitle, dateLabel, matches, isKnockout = false, photos = new Map(), placeholder = '' }) => {
  const width = 1400;
  const top = 330;
  const rowHeight = 88;
  const height = top + matches.length * rowHeight + 110;
  const rows = matches.map((match, index) => {
    const y = top + index * rowHeight;
    const fill = index % 2 === 0 ? '#24221b' : '#2d2a21';
    const roundLabel = match.thirdPlace
      ? '3rd place'
      : isKnockout ? `Round ${match.round}` : `Round ${match.round}  |  Board ${match.board}`;
    const whiteName = String(match.white || '').trim();
    const blackName = String(match.black || '').trim();
    const whitePhoto = photos.get(whiteName) || '';
    const blackPhoto = photos.get(blackName) || '';
    const cy = y + rowHeight / 2;
    // A knockout mini-match reverses colours, so those rows stay a neutral matchup: the two faces
    // sit together in front of "A vs B" instead of claiming a colour for either player.
    const matchup = [whiteName, blackName]
      .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base' }))
      .join('  vs  ');
    const playerColumns = isKnockout
      ? `
      ${avatarCircle(whitePhoto, placeholder, `av-w-${index}`, 348, cy, 19)}
      ${avatarCircle(blackPhoto, placeholder, `av-b-${index}`, 392, cy, 19)}
      ${fitText(matchup, 430, y + 51, 660)}`
      : `
      ${avatarCircle(whitePhoto, placeholder, `av-w-${index}`, 348, cy, 19)}
      ${fitText(whiteName, 380, y + 51, 300)}
      ${avatarCircle(blackPhoto, placeholder, `av-b-${index}`, 753, cy, 19)}
      ${fitText(blackName, 785, y + 51, 300)}`;
    return `
      <rect x="64" y="${y}" width="1272" height="${rowHeight}" rx="8" fill="${fill}" />
      ${fitText(roundLabel, 92, y + 51, 185)}
      ${playerColumns}
      ${fitText(match.matchTime, 1165, y + 51, 145)}
      <path d="M 88 ${y + rowHeight - 1} H 1312" stroke="#4a4436" />
    `;
  }).join('');
  const headers = isKnockout
    ? `
      <text x="92" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">ROUND</text>
      <text x="430" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">MATCHUP</text>
      <text x="1165" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">TIME</text>`
    : `
      <text x="92" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">ROUND / BOARD</text>
      <text x="380" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">WHITE</text>
      <text x="785" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">BLACK</text>
      <text x="1165" y="319" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700">TIME</text>`;

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="background" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#1b1913" />
          <stop offset="1" stop-color="#12110d" />
        </linearGradient>
        <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#f7ce68" />
          <stop offset="1" stop-color="#c99522" />
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#background)" />
      <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="24" fill="none" stroke="#8f6e20" stroke-width="2" />
      <text x="76" y="82" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="18" font-weight="700" letter-spacing="2">ZEWAIL CITY CHESS CLUB</text>
      <text x="76" y="143" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="42" font-weight="700">Tomorrow's Match Pairings</text>
      <text x="76" y="188" fill="#c5bca9" font-family="Noto Sans Arabic, sans-serif" font-size="24">${escapeXml(tournamentTitle)}</text>
      <rect x="76" y="218" width="1248" height="62" rx="12" fill="#242014" stroke="#80621d" />
      <text x="100" y="258" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="22" font-weight="700">${escapeXml(dateLabel)}</text>
      <text x="1298" y="258" fill="#b7af9f" font-family="Noto Sans Arabic, sans-serif" font-size="15" text-anchor="end">ALL TIMES CAIRO LOCAL TIME</text>
      <rect x="64" y="294" width="1272" height="36" rx="7" fill="url(#accent)" opacity="0.18" />
      ${headers}
      ${rows}
      <text x="76" y="${height - 64}" fill="#b6ad9c" font-family="Noto Sans Arabic, sans-serif" font-size="15">Pairings and match times are subject to tournament updates.</text>
      <text x="1324" y="${height - 64}" fill="#f3c144" font-family="Noto Sans Arabic, sans-serif" font-size="15" text-anchor="end">zc-chess-club.vercel.app</text>
    </svg>
  `;
};

const renderPairingSchedulePng = (options) => new Resvg(
  buildPairingScheduleSvg(options),
  {
    font: {
      fontFiles: [FONT_PATH],
      loadSystemFonts: false,
      defaultFontFamily: 'Noto Sans Arabic'
    }
  }
).render().asPng();

module.exports = {
  buildPairingScheduleSvg,
  formatScheduleDate,
  getCairoDateKey,
  getThirdPlacePairing,
  getTomorrowCairoDateKey,
  getTomorrowPairings,
  isThirdPlaceReminderDue,
  parseMatchDateKey,
  renderPairingSchedulePng
};
