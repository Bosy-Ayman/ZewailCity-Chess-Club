// The mirrored championship graphic: two halves facing each other, converging on a central finals
// column. Left half runs left to right, right half runs right to left, both meet in the middle.
//
// Same visual language as the reference she sent, built from this club's own data: black and gold
// instead of teal, no emoji glyphs (only Noto Sans Arabic is bundled), and nothing invented - an
// undecided slot says so, and a round that was never played is shown as not played.
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { buildRounds, readResult, displayName, ownScore, placeholderDataUri } = require('./tournamentBracketImage');

const FONT_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSansArabic.ttf');
const PLACEHOLDER_PATH = path.join(__dirname, 'assets', 'placeholder.png');
const CLUB_MARK_PATH = path.join(__dirname, 'assets', 'club-mark.png');
let clubMarkUri = null;
const clubMark = () => {
  if (!clubMarkUri) clubMarkUri = `data:image/png;base64,${fs.readFileSync(CLUB_MARK_PATH).toString('base64')}`;
  return clubMarkUri;
};
const GOLD = '#f3c144';
const GOLD_DEEP = '#c8942a';
const INK = '#f7f3ea';
const MUTED = '#a89e88';
const CARD = '#241d13';
const CARD_EDGE = 'rgba(243,193,68,0.34)';
// The connectors are part of the drawing, not a hairline: warm gold, thick enough to hold at post
// size, and a lit dot where each one lands on the match it feeds.
const WIRE = '#eec26c';
const WIRE_OPACITY = 0.90;

const escapeXml = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

// Advance widths in em, close enough to Noto Sans to keep a name inside its card. Guessing one
// average width per character overflows on names like "Mahmoud Mos." and over-truncates short ones.
const ADVANCE = {
  ' ': 0.26, '!': 0.26, '"': 0.36, "'": 0.20, '(': 0.30, ')': 0.30, ',': 0.26, '-': 0.34, '.': 0.26, '/': 0.36,
  ':': 0.26, ';': 0.26, '?': 0.46, '_': 0.50, '–': 0.50,
  '0': 0.56, '1': 0.56, '2': 0.56, '3': 0.56, '4': 0.56, '5': 0.56, '6': 0.56, '7': 0.56, '8': 0.56, '9': 0.56,
  A: 0.68, B: 0.66, C: 0.70, D: 0.72, E: 0.60, F: 0.58, G: 0.74, H: 0.74, I: 0.30, J: 0.52, K: 0.66, L: 0.56,
  M: 0.88, N: 0.74, O: 0.76, P: 0.64, Q: 0.76, R: 0.66, S: 0.62, T: 0.62, U: 0.72, V: 0.66, W: 0.96, X: 0.64,
  Y: 0.62, Z: 0.60,
  a: 0.56, b: 0.58, c: 0.52, d: 0.58, e: 0.54, f: 0.34, g: 0.58, h: 0.58, i: 0.26, j: 0.26, k: 0.54, l: 0.26,
  m: 0.88, n: 0.58, o: 0.56, p: 0.58, q: 0.58, r: 0.40, s: 0.50, t: 0.36, u: 0.58, v: 0.52, w: 0.80, x: 0.52,
  y: 0.52, z: 0.48
};

// The table runs about 4% narrow against the real Noto advance widths, so every estimate is padded
// by that factor: a name that measures as fitting must actually fit, not sit flush on the chip.
const WIDTH_CALIBRATION = 1.031;
const textWidth = (text, size, weight = 500) => {
  const value = String(text || '');
  let em = 0;
  for (const char of value) em += ADVANCE[char] === undefined ? 0.56 : ADVANCE[char];
  return em * size * WIDTH_CALIBRATION * (weight >= 700 ? 1.05 : 1);
};

// Full name, then first name plus surname initial, then first name. Shortening a name is honest;
// a name that runs under the score box is not.
const fitLabel = (label, maxWidth, sizes, weight = 600, shortForm = '') => {
  const value = String(label || '').trim();
  if (!value) return { text: '', size: sizes[0] };
  const words = value.split(/\s+/).filter(Boolean);
  const candidates = [value];
  const winnerSlot = /^Winner (R\d+-M\d+)$/i.exec(value);
  if (winnerSlot) {
    candidates.push(`W. ${winnerSlot[1]}`);
  } else if (words.length > 1) {
    const title = /^(dr|dr\.|eng|eng\.|mr|mr\.|mrs|ms)$/i;
    const named = words.filter((word) => !title.test(word));
    const pool = named.length ? named : words;
    const first = pool[0];
    const lastInitial = String(words[words.length - 1][0] || '').toUpperCase();
    const prefix = named.length && named.length < words.length ? `${words.find((word) => title.test(word))} ` : '';
    if (shortForm) candidates.push(shortForm);
    candidates.push(`${prefix}${first} ${lastInitial}.`);
    candidates.push(`${prefix}${first}`);
  }
  for (const candidate of candidates) {
    const size = sizes.find((value) => textWidth(candidate, value, weight) <= maxWidth);
    if (size) return { text: candidate, size };
  }
  const last = candidates[candidates.length - 1];
  const size = sizes[sizes.length - 1];
  let text = last;
  while (text.length > 2 && textWidth(`${text}…`, size, weight) > maxWidth) text = text.slice(0, -1);
  return { text: `${text}…`, size };
};

// A name that will not fit on one line can keep its whole spelling stacked on two lines inside
// the row, rather than dropping the surname.
const fitTwoLine = (label, maxWidth, sizes, weight = 700) => {
  const words = String(label || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  for (const size of sizes) {
    let best = null;
    for (let cut = 1; cut < words.length; cut += 1) {
      const first = words.slice(0, cut).join(' ');
      const second = words.slice(cut).join(' ');
      const widest = Math.max(textWidth(first, size, weight), textWidth(second, size, weight));
      if (widest <= maxWidth && (!best || widest < best.widest)) best = { first, second, widest };
    }
    if (best) return { text: [best.first, best.second], size, lines: 2 };
  }
  return null;
};

// Two players in one half can shorten to the same "First L.". When they do, the surname keeps one
// more letter until the two read apart.
const shortFormsFor = (names) => {
  const words = (value) => String(value || '').trim().split(/\s+/).filter(Boolean);
  const title = /^(dr|dr\.|eng|eng\.|mr|mr\.|mrs|ms)$/i;
  const parts = new Map();
  (names || []).forEach((raw) => {
    const value = String(raw || '').trim();
    if (!value || parts.has(value)) return;
    const all = words(value);
    const named = all.filter((word) => !title.test(word));
    const pool = named.length ? named : all;
    const honorific = all.length > named.length ? all.find((word) => title.test(word)) : '';
    parts.set(value, { first: pool[0] || value, last: all[all.length - 1] || value, all, honorific });
  });

  const groups = new Map();
  parts.forEach((info, raw) => {
    const base = `${info.first} ${String(info.last[0] || '').toUpperCase()}.`;
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push(raw);
  });

  const overrides = new Map();
  groups.forEach((raws, base) => {
    if (raws.length < 2) return;
    // Extend the surname letter by letter until each player in the group reads apart.
    const lengths = new Map(raws.map((raw) => [raw, 1]));
    for (let step = 2; step <= 12; step += 1) {
      const seen = new Map();
      raws.forEach((raw) => {
        const info = parts.get(raw);
        const short = `${info.honorific ? `${info.honorific} ` : ''}${info.first} ${info.last.slice(0, lengths.get(raw))}.`;
        seen.set(short, (seen.get(short) || 0) + 1);
      });
      const clash = raws.filter((raw) => {
        const info = parts.get(raw);
        const short = `${info.honorific ? `${info.honorific} ` : ''}${info.first} ${info.last.slice(0, lengths.get(raw))}.`;
        return seen.get(short) > 1;
      });
      if (clash.length === 0) break;
      clash.forEach((raw) => lengths.set(raw, Math.min(12, lengths.get(raw) + 1)));
    }
    raws.forEach((raw) => {
      const info = parts.get(raw);
      const short = `${info.honorific ? `${info.honorific} ` : ''}${info.first} ${info.last.slice(0, lengths.get(raw))}.`;
      overrides.set(raw, short);
    });
  });
  return overrides;
};

// Every size the name may take: the full size down to two thirds of it, two pixels at a time, so a
// long name can keep its whole spelling instead of dropping straight to an initial.
const nameSizes = (nameFont) => {
  const floor = Math.max(16, Math.round(nameFont * 0.85));
  // The ladder shrinks in proportional steps, so a canvas half the size still has as many sizes to
  // try when a long name needs to stack instead of being cut. A fixed 2px step is 5% of the type on
  // a small canvas and barely 2% on a large one, which made the same draw label names differently.
  const step = Math.max(1, Math.round(nameFont * 0.017));
  const sizes = [];
  for (let size = nameFont; size >= floor; size -= step) sizes.push(size);
  return sizes.length ? sizes : [nameFont];
};

// The face-to-name gap and the card's own padding are fractions of the card width, not fixed pixel
// counts, so the same draw gives the same labels whether it is rendered at 4320 or 12800 wide.
// Fixed pixels here would eat a bigger share of a narrow column and silently shorten names.
const avatarGapFor = (avatar) => Math.max(8, Math.round(avatar * 0.18));
const cardInsetFor = (cardWidth) => Math.max(2, Math.round(cardWidth * 0.0045));
const nameMarginFor = (cardWidth) => Math.max(4, Math.round(cardWidth * 0.0107));
const nameMaxFor = (cardWidth, pill, avatar) => Math.floor(cardWidth - pill - nameMarginFor(cardWidth) - (cardInsetFor(cardWidth) + avatar + avatarGapFor(avatar)));

const fitPlayerLabels = (names, cardWidth, pill, avatar, nameFont, shortForms, twoLine = false) => {
  const nameMax = nameMaxFor(cardWidth, pill, avatar);
  const sizes = nameSizes(nameFont);
  const ladder = sizes.length ? sizes : [11];
  const labels = new Map();
  (names || []).forEach((raw) => {
    const value = String(raw || '').trim();
    if (!value || labels.has(value)) return;
    const full = displayName(value);
    const single = fitLabel(full, nameMax, ladder, 700, (shortForms && shortForms.get(value)) || '');
    if (twoLine && single.text !== full) {
      const stacked = fitTwoLine(full, nameMax, ladder, 700);
      if (stacked) { labels.set(value, stacked); return; }
    }
    labels.set(value, single);
  });
  return labels;
};

const watermark = (width, height) => {
  const markH = Math.round(height * 0.62);
  const markW = Math.round(markH * 1.146);          // the keyed mark is 1104 x 963
  const x = Math.round((width - markW) / 2);
  const y = Math.round(height * 0.115);
  return `<image href="${clubMark()}" x="${x}" y="${y}" width="${markW}" height="${markH}" opacity="0.13"/>`;
};

const background = (width, height) => `<defs>
    <linearGradient id="mbg" x1="0" y1="0" x2="0.85" y2="1">
      <stop offset="0%" stop-color="#15100a"/>
      <stop offset="45%" stop-color="#080605"/>
      <stop offset="100%" stop-color="#120d08"/>
    </linearGradient>
    <radialGradient id="mglow" cx="0.5" cy="0.44" r="0.60">
      <stop offset="0%" stop-color="rgba(243,193,68,0.16)"/>
      <stop offset="100%" stop-color="rgba(243,193,68,0)"/>
    </radialGradient>
    <radialGradient id="tglow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0%" stop-color="rgba(243,193,68,0.34)"/>
      <stop offset="55%" stop-color="rgba(243,193,68,0.10)"/>
      <stop offset="100%" stop-color="rgba(243,193,68,0)"/>
    </radialGradient>
    <linearGradient id="winlight" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="rgba(243,193,68,0.20)"/>
      <stop offset="55%" stop-color="rgba(243,193,68,0.07)"/>
      <stop offset="100%" stop-color="rgba(243,193,68,0)"/>
    </linearGradient>
    <linearGradient id="cfade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="rgba(8,6,5,0)"/>
      <stop offset="22%" stop-color="rgba(8,6,5,0.80)"/>
      <stop offset="78%" stop-color="rgba(8,6,5,0.80)"/>
      <stop offset="100%" stop-color="rgba(8,6,5,0)"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#mbg)"/>
  <rect width="${width}" height="${height}" fill="url(#mglow)"/>
  ${watermark(width, height)}`;

// One row of a match: avatar, name, and a score box flush to the card's right edge.
const row = ({
  match, sideKey, x, y, width, rowHeight, photos, placeholder, nameFont, avatarSize, pillWidth, align = 'left', shortForms, labels
}) => {
  const rawName = String((sideKey === 'white' ? match.white : match.black) || '').trim();
  const label = rawName ? displayName(rawName) : 'TBD';
  const result = readResult(match.result);
  const isWinner = result.winner === sideKey;
  const weight = isWinner ? 700 : 500;
  const cy = y + rowHeight / 2;
  const pill = pillWidth;
  const parts = [];

  const inset = cardInsetFor(width);
  const avatarX = align === 'right' ? x + width - pill - avatarSize - inset : x + inset;
  // The face and the name are two elements, not one, so the gap between them scales with the face
  // instead of staying a hairline that vanishes at post size.
  const avatarGap = avatarGapFor(avatarSize);
  const nameX = align === 'right' ? avatarX - avatarGap : avatarX + avatarSize + avatarGap;
  const nameMax = Math.floor((align === 'right'
    ? nameX - x - nameMarginFor(width)
    : x + width - pill - nameMarginFor(width) - nameX));

  parts.push(`<circle cx="${avatarX + avatarSize / 2}" cy="${cy}" r="${avatarSize / 2}" fill="#2b2317" stroke="${isWinner ? GOLD : 'rgba(255,255,255,0.22)'}" stroke-width="${isWinner ? 2.4 : 1.4}"/>`);
  const photo = (rawName && photos.get(rawName)) || placeholder;
  if (photo) {
    const clipId = `mc-${String(match._id || 'm').replace(/[^a-zA-Z0-9]/g, '')}-${sideKey}-${Math.round(y)}`;
    parts.push(`<clipPath id="${clipId}"><circle cx="${avatarX + avatarSize / 2}" cy="${cy}" r="${Math.max(4, avatarSize / 2 - 1.5)}"/></clipPath>`);
    parts.push(`<image href="${photo}" x="${avatarX}" y="${cy - avatarSize / 2}" width="${avatarSize}" height="${avatarSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`);
  }

  const sizes = nameSizes(nameFont);
  const shortForm = shortForms && rawName ? (shortForms.get(rawName) || '') : '';
  const shared = labels && rawName ? labels.get(rawName) : null;
  const fitted = shared || fitLabel(label, nameMax, sizes.length ? sizes : [11], weight, shortForm);
  const anchorEnd = align === 'right' ? 'end' : 'start';
  const ink = rawName ? INK : '#8b8472';
  if (fitted.lines === 2 && Array.isArray(fitted.text)) {
    const lineHeight = fitted.size * 1.12;
    parts.push(`<text x="${nameX}" y="${cy - lineHeight / 2 + fitted.size * 0.35}" text-anchor="${anchorEnd}" fill="${ink}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="${weight}">${escapeXml(fitted.text[0])}</text>`);
    parts.push(`<text x="${nameX}" y="${cy + lineHeight / 2 + fitted.size * 0.35}" text-anchor="${anchorEnd}" fill="${ink}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="${weight}">${escapeXml(fitted.text[1])}</text>`);
  } else {
    parts.push(`<text x="${nameX}" y="${cy + fitted.size * 0.35}" text-anchor="${anchorEnd}" fill="${ink}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="${weight}">${escapeXml(fitted.text)}</text>`);
  }

  // The score box: solid gold when a real score exists, a quiet empty box when the game is unplayed.
  const chipX = align === 'right' ? x + 2 : x + width - pill - 2;
  const chipW = pill;
  const chipY = y + 3;
  const chipH = rowHeight - 6;
  const decided = result.decided;
  const chipLabel = decided ? ownScore(result, sideKey) : '';
  parts.push(`<rect x="${chipX}" y="${chipY}" width="${chipW}" height="${chipH}" rx="${Math.round(chipH * 0.16)}" fill="${decided ? GOLD : '#241e14'}" stroke="${decided ? GOLD : 'rgba(243,193,68,0.28)'}" stroke-width="1"/>`);
  if (decided) {
    const chipFont = Math.max(11, Math.min(Math.round(chipH * 0.46), Math.round((chipW * 1.6) / Math.max(2, chipLabel.length))));
    parts.push(`<text x="${chipX + chipW / 2}" y="${cy + chipFont * 0.35}" text-anchor="middle" fill="#191307" font-family="Noto Sans Arabic, sans-serif" font-size="${chipFont}" font-weight="700">${escapeXml(chipLabel)}</text>`);
  } else {
    parts.push(`<text x="${chipX + chipW / 2}" y="${cy + chipH * 0.18}" text-anchor="middle" fill="rgba(243,193,68,0.5)" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(chipH * 0.42)}" font-weight="600">–</text>`);
  }
  return parts.join('');
};

const matchCard = ({ match, x, y, width, height, photos, placeholder, nameFont, avatarSize, pillWidth, highlight = false, shortForms, labels }) => {
  const rowHeight = height / 2;
  const result = readResult(match.result);
  const winnerRow = result.winner === 'white' ? 0 : result.winner === 'black' ? 1 : -1;
  const litRow = winnerRow >= 0 ? `<rect x="${x + 1}" y="${y + winnerRow * rowHeight + 1}" width="${width - 2}" height="${rowHeight - 2}" fill="rgba(243,193,68,0.075)"/>`
    + `<rect x="${x + 1}" y="${y + winnerRow * rowHeight + 1}" width="6" height="${rowHeight - 2}" fill="${GOLD}" opacity="0.92"/>` : '';
  return `<g>
    <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="4" fill="${highlight ? '#221b11' : CARD}" stroke="${highlight ? 'rgba(243,193,68,0.6)' : CARD_EDGE}" stroke-width="${highlight ? 2 : 1.2}"/>
    <line x1="${x + 2}" y1="${y + rowHeight}" x2="${x + width - 2}" y2="${y + rowHeight}" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>
    ${litRow}
    ${row({ match, sideKey: 'white', x, y, width, rowHeight, photos, placeholder, nameFont, avatarSize, pillWidth, shortForms, labels })}
    ${row({ match, sideKey: 'black', x, y: y + rowHeight, width, rowHeight, photos, placeholder, nameFont, avatarSize, pillWidth, shortForms, labels })}
  </g>`;
};

// A thin light elbow from a child card to the match it feeds, mirrored for the right half.
const elbow = (fromX, fromY, toX, toY, towards, thickness) => {
  const midX = (fromX + toX) / 2;
  const weight = Math.max(2, Math.round(thickness));
  return `<path d="M ${fromX} ${fromY} H ${midX} V ${toY} H ${toX}" fill="none" stroke="${WIRE}" stroke-opacity="${WIRE_OPACITY}" stroke-width="${weight}" stroke-linecap="square"/>`
    + `<circle cx="${toX}" cy="${toY}" r="${Math.round(weight * 0.85)}" fill="${WIRE}" fill-opacity="${WIRE_OPACITY}"/>`;
};

const roundLabel = (roundNumber, totalRounds, playersInRound) => {
  const remaining = totalRounds - roundNumber + 1;
  if (remaining === 1) return 'FINAL';
  if (remaining === 2) return 'SEMI-FINALS';
  if (remaining === 3) return 'QUARTER-FINALS';
  return `ROUND OF ${playersInRound}`;
};

const monthName = (value) => {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }).toUpperCase();
};

const dateLine = (tournament) => {
  const start = String((tournament && tournament.startDate) || '');
  const end = String((tournament && tournament.endDate) || '');
  if (!start) return '';
  const startMonth = monthName(start);
  const endMonth = monthName(end);
  const startDay = Number(start.slice(8, 10)) || 0;
  const endDay = Number(end.slice(8, 10)) || 0;
  const startYear = start.slice(0, 4);
  if (!startMonth) return '';
  if (start === end) return `${startDay} ${startMonth} ${startYear}`;
  if (startMonth === endMonth) return `${startDay}–${endDay} ${startMonth} ${startYear}`;
  return `${startDay} ${startMonth} - ${endDay} ${endMonth} ${startYear}`;
};

// Every size in the picture is worked out here and nowhere else, so the rule that decides how
// many rounds to show can measure the layout it would get before anything is drawn.
const layoutFor = ({ rounds, width, height, showStartedLine }) => {
  const padX = Math.round(width * 0.018);
  const centreW = Math.round(width * 0.150);
  const innerGap = Math.round(width * 0.019);
  const colGap = Math.round(width * 0.013);
  const columnCount = 2 * Math.max(1, rounds.length - 1);
  const columnW = Math.floor((width - padX * 2 - centreW - innerGap * 2 - colGap * Math.max(0, columnCount - 2)) / columnCount);
  // When the picture starts mid-tournament a line under the title says so. That line needs its own
  // band, so the columns start lower and the round headers keep clear of it.
  const regionY0 = Math.round(height * (showStartedLine ? 0.166 : 0.150));
  const regionY1 = Math.round(height * 0.912);
  const outerMatches = rounds[0] ? Math.ceil(rounds[0].matches.length / 2) : 8;
  const halfGap = (regionY1 - regionY0) / Math.max(1, outerMatches);
  // Every card is the same height and every row inside it is the same height, tall enough for a
  // name stacked on two lines. A fixed grid is what keeps the columns from drifting and the
  // connectors landing on the row midpoints.
  const columnNameFont = Math.max(12, Math.round(columnW * 0.105));
  const twoLineRow = Math.ceil(2 * columnNameFont * 1.12) + 16;
  const cardBudget = Math.min(halfGap * 0.86, height * 0.16);
  const rowH = Math.round(Math.min(Math.max(cardBudget / 2, twoLineRow), halfGap * 0.47));
  const cardH = rowH * 2;
  const nameFont = Math.max(12, Math.min(Math.round(rowH * 0.44), columnNameFont));
  // The face grows with the row, but stops where it would start eating the name box: past that
  // point a longer surname has to abbreviate, and a full name matters more than another 20px.
  const avatarSize = Math.min(Math.round(rowH * 0.74), Math.round(columnW * 0.195));
  const pillW = Math.round(columnW * 0.10);
  const headerFont = Math.max(11, Math.round(nameFont * 0.86));
  return { padX, centreW, innerGap, colGap, columnCount, columnW, regionY0, regionY1, halfGap, rowH, cardH, nameFont, avatarSize, pillW, headerFont };
};

// The one rule the layout follows: show every round while a name and a face stay readable at the
// size the picture is posted; when they would not, drop the earliest rounds until they do, and say
// so in the line under the title. Both limits are measured at 1080 px wide, which is the size a
// phone shows it.
const READABLE_NAME_AT_1080 = 9;
const READABLE_AVATAR_AT_1080 = 14;

const chooseRounds = ({ allRounds, width, height }) => {
  if (!allRounds.length) return { rounds: allRounds, dropped: false, layout: layoutFor({ rounds: allRounds, width, height, showStartedLine: false }) };
  let candidate = null;
  for (let count = allRounds.length; count >= 1; count -= 1) {
    const rounds = allRounds.slice(allRounds.length - count);
    const dropped = count < allRounds.length;
    const layout = layoutFor({ rounds, width, height, showStartedLine: dropped });
    candidate = {
      rounds,
      dropped,
      layout,
      nameAt1080: (layout.nameFont * 1080) / width,
      avatarAt1080: (layout.avatarSize * 1080) / width
    };
    if (candidate.nameAt1080 >= READABLE_NAME_AT_1080 && candidate.avatarAt1080 >= READABLE_AVATAR_AT_1080) return candidate;
  }
  return candidate;
};

// The site's own default face is /Icons/unknown.png, which is the same file as
// assets/placeholder.png. It is the default here too, so an unresolved slot and a player who
// never uploaded a picture get the same picture the site would give them.
const renderMirrorBracketPng = ({ tournament, photos = new Map(), placeholder = '', width = 3200, roundsToShow = 0, twoLineNames = true } = {}) => {
  const height = Math.round((width * 9) / 16);
  // An empty string means "no picture", and that is exactly the case that needs the default face,
  // so the default is applied here rather than as a default argument the caller can override.
  const placeholderUri = placeholder || placeholderDataUri();
  const allRounds = buildRounds((tournament && tournament.matches) || []);
  const totalRounds = allRounds.length;
  const chosen = roundsToShow > 0
    ? {
      rounds: allRounds.slice(Math.max(0, allRounds.length - roundsToShow)),
      dropped: roundsToShow < allRounds.length,
      layout: layoutFor({ rounds: allRounds.slice(Math.max(0, allRounds.length - roundsToShow)), width, height, showStartedLine: roundsToShow < allRounds.length })
    }
    : chooseRounds({ allRounds, width, height });
  const rounds = chosen.rounds;
  const finalRound = rounds[rounds.length - 1];
  const finalMatch = finalRound ? finalRound.matches[0] : null;
  const showStartedLine = rounds.length < totalRounds;
  const { padX, centreW, innerGap, colGap, columnW, regionY0, regionY1, halfGap, rowH, cardH, nameFont, avatarSize, pillW, headerFont } = chosen.layout;

  // The draw split into the two halves: round 1's first half of matches is the left side, the
  // second half the right side. Every later round splits the same way, so the two sides meet at
  // the final in the middle.
  const sideRounds = rounds.slice(0, Math.max(0, rounds.length - 1));
  const halfRounds = [0, 1].map((half) => sideRounds.map((round) => {
    const all = round.matches;
    const size = Math.ceil(all.length / 2);
    return {
      round: round.round,
      playersInRound: all.length * 2,
      matches: half === 0 ? all.slice(0, size) : all.slice(size)
    };
  }));

  const centreNames = ((tournament && tournament.matches) || [])
    .filter((match) => Number(match.round) === totalRounds)
    .flatMap((match) => [match.white, match.black]);
  const centreShortForms = shortFormsFor(centreNames);

  // The centre column starts after however many columns this draw actually has a side, so a short
  // tournament widens its columns instead of pushing the final off the canvas.
  const columnsPerSide = Math.max(1, rounds.length - 1);
  const centreX = padX + columnsPerSide * columnW + (columnsPerSide - 1) * colGap + innerGap;
  const parts = [background(width, height)];

  // Title band: the tournament name centred, and the club name in the top corner.
  const titleY = Math.round(height * 0.095);
  const title = String((tournament && tournament.title) || 'Knockout Bracket').toUpperCase();
  const titleFont = Math.round(width * 0.052);
  const fittedTitle = fitLabel(title, width * 0.74, [titleFont, titleFont - 8, titleFont - 16, titleFont - 26], 700);
  parts.push(`<ellipse cx="${width / 2}" cy="${Math.round(titleY - fittedTitle.size * 0.34)}" rx="${Math.round(width * 0.36)}" ry="${Math.round(height * 0.115)}" fill="url(#tglow)"/>`);
  parts.push(`<text x="${width / 2}" y="${titleY}" text-anchor="middle" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="${fittedTitle.size}" font-weight="700" letter-spacing="2">${escapeXml(fittedTitle.text)}</text>`);

  if (rounds.length < totalRounds) {
    const started = allRounds[0] ? allRounds[0].matches.length * 2 : 0;
    const firstShown = rounds[0] ? rounds[0].matches.length * 2 : 0;
    parts.push(`<text x="${width / 2}" y="${Math.round(height * 0.120)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.60)}" font-weight="700" letter-spacing="3">${escapeXml(`${started} PLAYERS STARTED · THE LAST ${firstShown} · ROUND OF ${firstShown} ONWARDS`)}</text>`);
  }
  parts.push(`<text x="${padX + Math.round(width * 0.026)}" y="${Math.round(height * 0.062)}" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.82)}" font-weight="700" letter-spacing="4">ZEWAIL CITY CHESS CLUB</text>`);

  // Columns, mirrored.
  halfRounds.forEach((columns, half) => {
    const towards = half === 0 ? 'right' : 'left';
    const positions = columns.map((column, index) => {
      const x = half === 0
        ? padX + index * (columnW + colGap)
        : width - padX - columnW - index * (columnW + colGap);
      return { ...column, index, x };
    });

    // Vertical centres: the outer round fills the frame evenly, every later card sits between the
    // two cards that feed it.
    positions[0].centers = positions[0].matches.map((_, i) => regionY0 + halfGap * (i + 0.5));
    for (let i = 1; i < positions.length; i += 1) {
      const below = positions[i - 1].centers;
      positions[i].centers = positions[i].matches.map((_, j) => {
        const a = below[j * 2];
        const b = below[j * 2 + 1];
        return b === undefined ? a : (a + b) / 2;
      });
    }

    const halfNames = positions.flatMap((column) => column.matches.flatMap((match) => [match.white, match.black]));
    const halfShortForms = shortFormsFor(halfNames);
    const halfLabels = fitPlayerLabels(halfNames, columnW, pillW, avatarSize, nameFont, halfShortForms, twoLineNames);

    positions.forEach((column) => {
      parts.push(`<text x="${column.x + columnW / 2}" y="${regionY0 - Math.round(height * 0.016)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${headerFont}" font-weight="700" letter-spacing="1.6">${escapeXml(roundLabel(column.round, totalRounds, column.playersInRound))}</text>`);
      column.matches.forEach((match, i) => {
        parts.push(matchCard({
          match, x: column.x, y: column.centers[i] - cardH / 2, width: columnW, height: cardH,
          photos, placeholder: placeholderUri, nameFont, avatarSize, pillWidth: pillW, shortForms: halfShortForms, labels: halfLabels
        }));
      });
      if (column.index > 0) {
        const from = positions[column.index - 1];
        from.matches.forEach((match, i) => {
          const target = Math.floor(i / 2);
          if (column.matches[target] === undefined) return;
          const fromX = towards === 'right' ? from.x + columnW : from.x;
          const toX = towards === 'right' ? column.x : column.x + columnW;
          parts.push(elbow(fromX, from.centers[i], toX, column.centers[target], towards, width * 0.0017));
        });
      }
    });
  });

  // The finals column sits straight on the background - no panel, no fill, no border - so the club
  // mark reads through the middle of the poster. The gaps between the groups are fixed fractions of
  // the canvas and the whole cluster is centred in the drawing region, so nothing needs a frame to
  // hold it together and a short or a long draw gets the same rhythm.
  const centreCX = centreX + centreW / 2;
  // These labels sit straight on the background, sometimes over the brightest part of the mark, so
  // they are a step lighter than the labels that sit on a card.
  const CENTRE_LABEL = '#cfc6b2';
  const finalsFont = Math.round(width * 0.024);
  const datesFont = Math.round(nameFont * 0.92);
  const labelFont = Math.round(nameFont * 0.85);
  const centreCardW = centreW;
  const centreCardH = Math.round(Math.min(rowH * 2.3, height * 0.13));
  // The finals card is narrower than a bracket column in a short draw, so it caps its own face and
  // type instead of borrowing sizes that were measured against a wider card.
  const centrePill = Math.max(24, Math.round(Math.min(pillW * 1.05, centreW * 0.10)));
  const centreAvatar = Math.min(avatarSize, Math.round(centreW * 0.18));
  const centreNameFont = Math.min(nameFont, Math.round(centreW * 0.105));
  const dates = dateLine(tournament);
  const venue = String((tournament && tournament.location) || '').trim();

  const gapAfterFinals = Math.round(height * 0.028);
  const gapAfterTitle = Math.round(height * 0.042);
  const gapAfterThird = Math.round(height * 0.050);
  const groupFinals = Math.round(finalsFont * 1.1) + (dates ? Math.round(datesFont * 1.7) : 0);
  const groupTitle = Math.round(labelFont * 1.6) + centreCardH;
  const groupThird = Math.round(labelFont * 1.6) + centreCardH;
  const groupVenue = Math.round(nameFont * 2.4);
  const clusterH = groupFinals + gapAfterFinals + groupTitle + gapAfterTitle + groupThird + gapAfterThird + groupVenue;
  const regionH = regionY1 - regionY0;
  let cursor = Math.round(regionY0 + Math.max(0, (regionH - clusterH) / 2));

  const finalsBaseline = cursor + finalsFont;
  parts.push(`<text x="${centreCX}" y="${finalsBaseline}" text-anchor="middle" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="${finalsFont}" font-weight="700" letter-spacing="2">FINALS</text>`);
  let groupBottom = finalsBaseline + Math.round(finalsFont * 0.2);
  if (dates) {
    const datesBaseline = finalsBaseline + Math.round(datesFont * 1.7);
    parts.push(`<text x="${centreCX}" y="${datesBaseline}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${datesFont}" font-weight="700" letter-spacing="2">${escapeXml(dates)}</text>`);
    groupBottom = datesBaseline + Math.round(datesFont * 0.3);
  }

  cursor = groupBottom + gapAfterFinals;
  const titleLabelBaseline = cursor + Math.round(labelFont);
  parts.push(`<text x="${centreCX}" y="${titleLabelBaseline}" text-anchor="middle" fill="${CENTRE_LABEL}" font-family="Noto Sans Arabic, sans-serif" font-size="${labelFont}" font-weight="700" letter-spacing="2">TITLE MATCH</text>`);
  const titleMatchY = titleLabelBaseline + Math.round(labelFont * 0.7);
  if (finalMatch) {
    parts.push(matchCard({
      match: finalMatch, x: centreX, y: titleMatchY, width: centreCardW, height: centreCardH,
      photos, placeholder: placeholderUri, nameFont: centreNameFont, avatarSize: centreAvatar, pillWidth: centrePill, highlight: true,
      shortForms: centreShortForms,
      labels: fitPlayerLabels(centreNames, centreW, centrePill, centreAvatar, centreNameFont, centreShortForms, twoLineNames)
    }));
  } else {
    parts.push(`<rect x="${centreX}" y="${titleMatchY}" width="${centreCardW}" height="${centreCardH}" rx="4" fill="${CARD}" stroke="${CARD_EDGE}" stroke-width="1.2"/>`);
    parts.push(`<text x="${centreCX}" y="${titleMatchY + centreCardH * 0.6}" text-anchor="middle" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="${centreNameFont}" font-weight="600">Not scheduled yet</text>`);
  }

  // Third place is the match between the two beaten semi-finalists, so the row is derived from the
  // semi-finals rather than typed: a decided semi names its loser, an undecided one keeps the
  // placeholder the draw itself uses and the site's default face. When the club has recorded the
  // third-place match, its winner and score come from that match.
  const semiRound = totalRounds >= 2 ? allRounds[totalRounds - 2] : null;
  const semiMatches = (semiRound && semiRound.matches) || [];
  const loserOf = (match, index) => {
    if (!match) return '';
    const result = readResult(match.result);
    if (result.winner === 'white') return String(match.black || '');
    if (result.winner === 'black') return String(match.white || '');
    return `Loser R${semiRound.round}-M${index + 1}`;
  };
  const thirdLeft = loserOf(semiMatches[0], 0);
  const thirdRight = loserOf(semiMatches[1], 1);
  const thirdPair = [thirdLeft, thirdRight].filter(Boolean).sort().join('|');
  const playedThird = thirdPair
    ? ((tournament && tournament.matches) || []).find((match) => [String(match.white || ''), String(match.black || '')].sort().join('|') === thirdPair)
    : null;
  const thirdMatch = {
    _id: 'third-place',
    white: thirdLeft,
    black: thirdRight,
    result: playedThird ? playedThird.result : 'Pending'
  };
  const thirdShortForms = shortFormsFor([thirdLeft, thirdRight]);

  cursor = titleMatchY + centreCardH + gapAfterTitle;
  const thirdLabelBaseline = cursor + Math.round(labelFont);
  parts.push(`<text x="${centreCX}" y="${thirdLabelBaseline}" text-anchor="middle" fill="${CENTRE_LABEL}" font-family="Noto Sans Arabic, sans-serif" font-size="${labelFont}" font-weight="700" letter-spacing="2">3RD PLACE</text>`);
  const thirdLabelY = thirdLabelBaseline + Math.round(labelFont * 0.7);
  parts.push(matchCard({
    match: thirdMatch, x: centreX, y: thirdLabelY, width: centreCardW, height: centreCardH,
    photos, placeholder: placeholderUri, nameFont: centreNameFont, avatarSize: centreAvatar, pillWidth: centrePill,
    shortForms: thirdShortForms,
    labels: fitPlayerLabels([thirdLeft, thirdRight], centreW, centrePill, centreAvatar, centreNameFont, thirdShortForms, twoLineNames)
  }));

  cursor = thirdLabelY + centreCardH + gapAfterThird;
  const venueBaseline = cursor + Math.round(nameFont);
  if (venue) {
    parts.push(`<text x="${centreCX}" y="${venueBaseline}" text-anchor="middle" fill="${INK}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.92)}" font-weight="700" letter-spacing="3">${escapeXml(venue.toUpperCase())}</text>`);
  }
  parts.push(`<text x="${centreCX}" y="${venueBaseline + Math.round(nameFont * 1.5)}" text-anchor="middle" fill="${CENTRE_LABEL}" font-family="Noto Sans Arabic, sans-serif" font-size="${labelFont}" letter-spacing="2">ZEWAIL CITY CHESS CLUB</text>`);

  // Columns, mirrored.
  halfRounds.forEach((columns, half) => {
    const towards = half === 0 ? 'right' : 'left';
    const positions = columns.map((column, index) => {
      const x = half === 0
        ? padX + index * (columnW + colGap)
        : width - padX - columnW - index * (columnW + colGap);
      return { ...column, index, x };
    });

    // Vertical centres: the outer round fills the frame evenly, every later card sits between the
    // two cards that feed it.
    positions[0].centers = positions[0].matches.map((_, i) => regionY0 + halfGap * (i + 0.5));
    for (let i = 1; i < positions.length; i += 1) {
      const below = positions[i - 1].centers;
      positions[i].centers = positions[i].matches.map((_, j) => {
        const a = below[j * 2];
        const b = below[j * 2 + 1];
        return b === undefined ? a : (a + b) / 2;
      });
    }

    const halfNames = positions.flatMap((column) => column.matches.flatMap((match) => [match.white, match.black]));
    const halfShortForms = shortFormsFor(halfNames);
    const halfLabels = fitPlayerLabels(halfNames, columnW, pillW, avatarSize, nameFont, halfShortForms, twoLineNames);

    positions.forEach((column) => {
      parts.push(`<text x="${column.x + columnW / 2}" y="${regionY0 - Math.round(height * 0.016)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${headerFont}" font-weight="700" letter-spacing="1.6">${escapeXml(roundLabel(column.round, totalRounds, column.playersInRound))}</text>`);
      column.matches.forEach((match, i) => {
        parts.push(matchCard({
          match, x: column.x, y: column.centers[i] - cardH / 2, width: columnW, height: cardH,
          photos, placeholder: placeholderUri, nameFont, avatarSize, pillWidth: pillW, shortForms: halfShortForms, labels: halfLabels
        }));
      });
      if (column.index > 0) {
        const from = positions[column.index - 1];
        from.matches.forEach((match, i) => {
          const target = Math.floor(i / 2);
          if (column.matches[target] === undefined) return;
          const fromX = towards === 'right' ? from.x + columnW : from.x;
          const toX = towards === 'right' ? column.x : column.x + columnW;
          parts.push(elbow(fromX, from.centers[i], toX, column.centers[target], towards, width * 0.0024));
        });
      }
    });
  });



  // Footnote for the armageddon marker, and the club's own address along the bottom edge.
  const hasArmageddon = ((tournament && tournament.matches) || []).some((match) => /armageddon/i.test(String(match.result || '')));
  parts.push(`<text x="${padX}" y="${height - Math.round(height * 0.018)}" fill="rgba(168,158,136,0.85)" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.56)}">${escapeXml(hasArmageddon ? '* decided on an armageddon tie-break. Results as recorded at the time of this export.' : 'Results as recorded at the time of this export.')}</text>`);
  parts.push(`<text x="${width - padX}" y="${height - Math.round(height * 0.018)}" text-anchor="end" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.56)}">zc-chess-club.vercel.app</text>`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
  const png = new Resvg(svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: 'Noto Sans Arabic' }
  }).render().asPng();

  return {
    png,
    metrics: {
      width,
      height,
      columnW,
      nameFont,
      rowH: Math.round(rowH),
      cardW: columnW,
      nameAt1080: Number((nameFont * (1080 / width)).toFixed(1))
    }
  };
};

module.exports = {
  renderMirrorBracketPng,
  placeholderDataUri,
  // Shared drawing pieces, so the pairings poster is the same picture in a different shape rather
  // than a second style that has to be kept in step by hand.
  background,
  watermark,
  fitLabel,
  fitTwoLine,
  shortFormsFor,
  nameSizes,
  textWidth,
  escapeXml,
  palette: { GOLD, GOLD_DEEP, INK, MUTED, CARD, CARD_EDGE, WIRE }
};
