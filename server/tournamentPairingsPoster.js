// Tomorrow's pairings as one ready-to-post picture.
//
// It carries the bracket poster's look - the same header, the same club mark, the same card, the
// same gold - but not its geometry: a pairing is two faces against each other, so each card is one
// match, not a node in a tree. The card count is whatever the schedule holds; the picture is drawn
// in a 1080 x 1350 frame and rasterised at whatever width the caller asks for.
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { displayName } = require('./tournamentBracketImage');
const {
  background, fitLabel, fitTwoLine, shortFormsFor, nameSizes, textWidth, escapeXml, palette
} = require('./tournamentBracketMirrorImage');

const FONT_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSansArabic.ttf');
// The poster is drawn in the club's gold, and can be drawn in the club's violet instead. The
// colour is a choice at download time: the noon email always asks for the default, gold.
let { GOLD, MUTED, INK, CARD, CARD_EDGE } = palette;
let CHIP_INK = '#191307';
let RULE = 'rgba(243,193,68,0.45)';

const GOLD_COLOURS = { GOLD, MUTED, INK, CARD, CARD_EDGE, CHIP_INK: '#191307', RULE: 'rgba(243,193,68,0.45)' };
const VIOLET_COLOURS = {
  GOLD: '#7c3aed',
  MUTED: '#a99bb8',
  INK,
  CARD: '#1b1430',
  CARD_EDGE: 'rgba(124,58,237,0.40)',
  CHIP_INK: '#ffffff',
  RULE: 'rgba(196,181,253,0.55)'
};

// The helpers below read the colour names directly, so a render swaps the set in, draws, and
// puts gold back. Drawing is synchronous, so nothing else can render in between.
const applyColours = (set) => { ({ GOLD, MUTED, INK, CARD, CARD_EDGE, CHIP_INK, RULE } = set); };
const coloursFor = (name) => (String(name || '').toLowerCase() === 'violet' ? VIOLET_COLOURS : GOLD_COLOURS);

const DESIGN_W = 1080;
const DESIGN_H = 1350;
const PAD = 40;

const avatar = (photo, placeholder, id, cx, cy, size) => {
  const image = photo || placeholder;
  const radius = size / 2;
  const ring = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="#2b2317" stroke="${GOLD}" stroke-width="3"/>`;
  if (!image) return ring;
  return `${ring}<clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${Math.max(6, radius - 2)}"/></clipPath>` +
    `<image href="${image}" x="${cx - radius}" y="${cy - radius}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`;
};

const pairingCard = ({ match, index, x, y, width, height, photos, placeholder, labels, timeFont }) => {
  const cx = x + width / 2;
  // The face sits high in the card so the name reads as its own line instead of crowding the
  // circle: the gap under the avatar is a fifth of the card height, and every one of these numbers
  // is a fraction of the card, so the separation holds at any render width and any card count.
  const avatarSize = Math.round(Math.min(height * 0.42, width * 0.26));
  const cy = y + Math.round(height * 0.45);
  const nameY = y + Math.round(height * 0.86);
  const nameBox = Math.round(width * 0.36);
  const leftX = x + Math.round(width * 0.27);
  const rightX = x + Math.round(width * 0.73);
  const labelY = y + Math.round(height * 0.115);

  const roundText = match.thirdPlace ? '3RD PLACE' : `ROUND ${match.round}`;
  const parts = [`<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="10" fill="${CARD}" stroke="${CARD_EDGE}" stroke-width="2"/>`];
  parts.push(`<text x="${x + 26}" y="${labelY}" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(height * 0.052)}" font-weight="700" letter-spacing="3">${escapeXml(roundText)}</text>`);

  // The time sits in the gold box the bracket cards put a score in: same place, same shape.
  const timeText = String(match.matchTime || '').trim() || 'Time TBD';
  const chipH = Math.round(height * 0.135);
  const chipW = Math.round(textWidth(timeText, timeFont, 700) + 44);
  const chipX = x + width - 26 - chipW;
  parts.push(`<rect x="${chipX}" y="${labelY - chipH * 0.72}" width="${chipW}" height="${chipH}" rx="${Math.round(chipH * 0.28)}" fill="${GOLD}"/>`);
  parts.push(`<text x="${chipX + chipW / 2}" y="${labelY - chipH * 0.72 + chipH * 0.68}" text-anchor="middle" fill="${CHIP_INK}" font-family="Noto Sans Arabic, sans-serif" font-size="${timeFont}" font-weight="700">${escapeXml(timeText)}</text>`);

  parts.push(avatar(photos.get(match.white), placeholder, `pw-${index}`, leftX, cy, avatarSize));
  parts.push(avatar(photos.get(match.black), placeholder, `pb-${index}`, rightX, cy, avatarSize));

  // The two faces look across the card at each other; the word between them is the whole story.
  const vsFont = Math.round(Math.min(height * 0.10, avatarSize * 0.34));
  parts.push(`<text x="${cx}" y="${cy + vsFont * 0.35}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${vsFont}" font-weight="700" letter-spacing="2">VS</text>`);
  const ruleW = Math.round(width * 0.055);
  parts.push(`<line x1="${cx - ruleW - vsFont * 0.9}" y1="${cy}" x2="${cx - vsFont * 0.8}" y2="${cy}" stroke="${RULE}" stroke-width="2"/>`);
  parts.push(`<line x1="${cx + vsFont * 0.8}" y1="${cy}" x2="${cx + ruleW + vsFont * 0.9}" y2="${cy}" stroke="${RULE}" stroke-width="2"/>`);

  [['white', leftX], ['black', rightX]].forEach(([side, nameCX]) => {
    const raw = String((side === 'white' ? match.white : match.black) || '').trim();
    const fitted = labels.get(raw) || fitLabel(displayName(raw), nameBox, nameSizes(Math.round(avatarSize * 0.26)), 700, '');
    if (fitted.lines === 2 && Array.isArray(fitted.text)) {
      const lineHeight = fitted.size * 1.1;
      parts.push(`<text x="${nameCX}" y="${nameY - lineHeight * 0.55}" text-anchor="middle" fill="${INK}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="700">${escapeXml(fitted.text[0])}</text>`);
      parts.push(`<text x="${nameCX}" y="${nameY + lineHeight * 0.55}" text-anchor="middle" fill="${INK}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="700">${escapeXml(fitted.text[1])}</text>`);
    } else {
      parts.push(`<text x="${nameCX}" y="${nameY}" text-anchor="middle" fill="${INK}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="700">${escapeXml(fitted.text)}</text>`);
    }
  });
  return parts.join('');
};

const buildPairingsPosterSvgInColours = ({
  tournamentTitle = 'Tournament', dateLabel = '', matches = [], photos = new Map(), placeholder = '', width = DESIGN_W
} = {}) => {
  const height = Math.round((width * DESIGN_H) / DESIGN_W);
  const rows = Math.max(1, matches.length);
  const columns = rows > 6 ? 2 : 1;
  const perColumn = Math.ceil(rows / columns);
  const gap = 22;
  const cardW = Math.round((DESIGN_W - PAD * 2 - gap * (columns - 1)) / columns);
  const regionTop = 252;
  const regionBottom = DESIGN_H - 108;
  const cardH = Math.round(Math.min(560, (regionBottom - regionTop - gap * (perColumn - 1)) / perColumn));
  const timeFont = Math.max(18, Math.round(cardH * 0.072));

  const allNames = matches.flatMap((match) => [match.white, match.black]).filter(Boolean);
  const shortForms = shortFormsFor(allNames);
  const labels = new Map();
  const avatarSize = Math.round(Math.min(cardH * 0.42, cardW * 0.26));
  const nameSizesLadder = nameSizes(Math.round(avatarSize * 0.26));
  const nameBox = Math.round(cardW * 0.36);
  allNames.forEach((raw) => {
    const value = String(raw || '').trim();
    if (!value || labels.has(value)) return;
    const full = displayName(value);
    const single = fitLabel(full, nameBox, nameSizesLadder, 700, shortForms.get(value) || '');
    if (single.text !== full) {
      const stacked = fitTwoLine(full, nameBox, nameSizesLadder, 700);
      if (stacked) { labels.set(value, stacked); return; }
    }
    labels.set(value, single);
  });

  const title = "TOMORROW'S PAIRINGS";
  const fittedTitle = fitLabel(title, DESIGN_W * 0.86, [84, 78, 72, 66, 60], 700);
  const rounds = Array.from(new Set(matches.map((match) => Number(match.round) || 1))).sort((a, b) => a - b);
  const roundText = rounds.length === 0 ? '' : rounds.length === 1 ? `ROUND ${rounds[0]}` : `ROUNDS ${rounds[0]}-${rounds[rounds.length - 1]}`;
  const subline = [String(tournamentTitle || '').toUpperCase(), roundText, String(dateLabel || '').toUpperCase()].filter(Boolean).join('  ·  ');

  // One pairing should read as balanced on the poster, not pinned under the header with a
  // empty band beneath it, so the block of cards is centred in the drawing region. A full
  // schedule fills that region, and then the centring moves nothing.
  const blockH = perColumn * cardH + (perColumn - 1) * gap;
  const blockTop = Math.max(regionTop, regionTop + Math.round((regionBottom - regionTop - blockH) / 2));

  const cards = matches.map((match, index) => {
    const column = Math.floor(index / perColumn);
    const row = index % perColumn;
    const x = PAD + column * (cardW + gap);
    const y = blockTop + row * (cardH + gap);
    return pairingCard({ match, index, x, y, width: cardW, height: cardH, photos, placeholder, labels, timeFont });
  }).join('');

  const parts = [background(DESIGN_W, DESIGN_H)];
  parts.push(`<ellipse cx="${DESIGN_W / 2}" cy="112" rx="430" ry="74" fill="url(#tglow)"/>`);
  parts.push(`<text x="${PAD}" y="64" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="15" font-weight="700" letter-spacing="4">ZEWAIL CITY CHESS CLUB</text>`);
  parts.push(`<text x="${DESIGN_W / 2}" y="152" text-anchor="middle" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="${fittedTitle.size}" font-weight="700" letter-spacing="1.5">${escapeXml(title)}</text>`);
  if (subline) {
    parts.push(`<text x="${DESIGN_W / 2}" y="196" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="19" font-weight="700" letter-spacing="2">${escapeXml(subline)}</text>`);
  }
  parts.push(cards);
  parts.push(`<text x="${PAD}" y="${DESIGN_H - 34}" fill="rgba(168,158,136,0.9)" font-family="Noto Sans Arabic, sans-serif" font-size="14">Times are Cairo local time. Pairings can change.</text>`);
  parts.push(`<text x="${DESIGN_W - PAD}" y="${DESIGN_H - 34}" text-anchor="end" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="14">zc-chess-club.vercel.app</text>`);

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${DESIGN_W} ${DESIGN_H}">${parts.join('')}</svg>`,
    metrics: {
      width,
      height,
      matches: matches.length,
      columns,
      cardW,
      cardH,
      avatarSize,
      avatarAt1080: Number(((avatarSize * 1080) / DESIGN_W).toFixed(1)),
      nameFont: labels.size || 0,
      nameAt1080: Number((Math.max(...Array.from(labels.values()).map((label) => label.size), 0) * 1080 / DESIGN_W).toFixed(1))
    }
  };
};

// The public entry point: draw in the asked-for colour, then leave gold in place for the next
// caller, whatever happens.
const buildPairingsPosterSvg = (options = {}) => {
  applyColours(coloursFor(options.colours));
  try {
    return buildPairingsPosterSvgInColours(options);
  } finally {
    applyColours(GOLD_COLOURS);
  }
};

const renderPairingsPosterPng = (options = {}) => {
  const { svg, metrics } = buildPairingsPosterSvg(options);
  const png = new Resvg(svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: 'Noto Sans Arabic' }
  }).render().asPng();
  return { png, metrics };
};

module.exports = { buildPairingsPosterSvg, renderPairingsPosterPng, coloursFor };
