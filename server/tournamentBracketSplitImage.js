// The same bracket, laid out the way a championship graphic is: the two halves of the draw face
// each other from the left and the right, and the final sits in the middle. Same stored data as
// the straight export, so a result cannot read differently between the two pictures.
//
// Two shapes come out of here:
//   - the whole draw, symmetric, for one big overview picture;
//   - either half on its own, four columns plus the final at the right edge, so the picture can be
//     posted as two files without anyone cropping by hand.
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { buildRounds, readResult, displayName, fitName, placeholderDataUri } = require('./tournamentBracketImage');

const FONT_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSansArabic.ttf');
const GOLD = '#f3c144';
const INK = '#f5f0e4';
const MUTED = '#bab19c';
const LINE = 'rgba(243,193,68,0.35)';

const escapeXml = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const roundLabel = (roundNumber, totalRounds, playersInRound) => {
  const remaining = totalRounds - roundNumber + 1;
  if (remaining === 1) return 'Final';
  if (remaining === 2) return 'Semi-finals';
  if (remaining === 3) return 'Quarter-finals';
  if (playersInRound <= 2) return 'Final';
  return `Round of ${playersInRound}`;
};

// One side's slice of every round, in draw order (round of 32 first).
const sideColumns = (rounds, side) => rounds.map((round) => {
  const half = round.matches.length / 2;
  return {
    round: round.round,
    matches: side === 'left' ? round.matches.slice(0, half) : round.matches.slice(half)
  };
});

// A score chip belongs to the player it sits beside: the winner reads 2-0, the loser reads 0-2.
// A drawn score (an armageddon 1-1) reads the same from both sides, because neither player is
// ahead on points there; the tie-break is what decides it.
const rowScore = (label, sideKey) => {
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(\*?)$/.exec(String(label || ''));
  if (!match) return String(label || '');
  const [, white, black, star] = match;
  if (Number(white) === Number(black)) return `${white}-${black}${star}`;
  return sideKey === 'white' ? `${white}-${black}${star}` : `${black}-${white}${star}`;
};

const renderBracket = ({ tournament, photos = new Map(), placeholder = '', width, height, mode, side }) => {
  const matches = (tournament && tournament.matches) || [];
  const rounds = buildRounds(matches);
  const totalRounds = rounds.length;
  const finalRound = rounds[totalRounds - 1];
  const sideRounds = rounds.slice(0, totalRounds - 1);
  const finalMatch = finalRound ? finalRound.matches[0] : null;

  const isHalf = mode === 'half';
  const columnsPerRow = isHalf ? sideRounds.length + 1 : sideRounds.length;
  const padX = Math.round(width * 0.018);
  const headerHeight = Math.round(height * (isHalf ? 0.17 : 0.16));
  const footerHeight = Math.round(height * (isHalf ? 0.045 : 0.05));
  const bracketTop = headerHeight + Math.round(height * 0.05);
  const bracketBottom = height - footerHeight;

  const centreWidth = isHalf ? 0 : Math.round(width * 0.125);
  const centreX = Math.round((width - centreWidth) / 2);
  const sideWidth = isHalf ? width - padX * 2 : centreX - padX - Math.round(width * 0.012);
  const columnGap = Math.round(sideWidth * (isHalf ? 0.024 : 0.03));
  const columnWidth = Math.floor((sideWidth - columnGap * (columnsPerRow - 1)) / Math.max(1, columnsPerRow));

  const firstColumnMatches = isHalf
    ? (sideColumns(sideRounds, side)[0] || { matches: [] }).matches.length
    : (sideColumns(sideRounds, 'left')[0] || { matches: [] }).matches.length;
  const spacing = (bracketBottom - bracketTop) / Math.max(1, firstColumnMatches);
  const boxHeight = Math.max(28, Math.min(isHalf ? 190 : 160, Math.round(spacing * 0.86)));
  const avatarSize = Math.max(18, Math.min(isHalf ? 40 : 30, Math.round(boxHeight * 0.30)));
  const nameFont = Math.max(13, Math.min(isHalf ? 38 : 34, Math.round(boxHeight * 0.30)));
  const scoreFont = Math.max(11, Math.round(nameFont * 0.9));
  const chipWidth = Math.round(columnWidth * 0.16);
  const chipHeight = Math.round(boxHeight * 0.42);

  const centersFor = (matchCount) => {
    const gap = (bracketBottom - bracketTop) / Math.max(1, matchCount);
    return Array.from({ length: matchCount }, (_, index) => bracketTop + gap * (index + 0.5));
  };

  // Build the columns in drawing order: left to right in both shapes.
  const columns = [];
  if (isHalf) {
    sideColumns(sideRounds, side).forEach((column, index) => {
      columns.push({
        ...column,
        x: padX + index * (columnWidth + columnGap),
        width: columnWidth,
        centers: centersFor(column.matches.length),
        dir: 'ltr'
      });
    });
    if (finalMatch) {
      columns.push({
        round: finalRound.round,
        matches: [finalMatch],
        x: padX + sideRounds.length * (columnWidth + columnGap),
        width: columnWidth,
        centers: centersFor(1),
        dir: 'ltr',
        isFinal: true
      });
    }
  } else {
    sideColumns(sideRounds, 'left').forEach((column, index) => {
      columns.push({
        ...column,
        x: padX + index * (columnWidth + columnGap),
        width: columnWidth,
        centers: centersFor(column.matches.length),
        dir: 'ltr'
      });
    });
    sideColumns(sideRounds, 'right').forEach((column, index) => {
      columns.push({
        ...column,
        x: width - padX - columnWidth - index * (columnWidth + columnGap),
        width: columnWidth,
        centers: centersFor(column.matches.length),
        dir: 'rtl'
      });
    });
  }

  const slot = (match, sideKey, x, top, boxW) => {
    const rawName = String((sideKey === 'white' ? match.white : match.black) || '').trim();
    const label = rawName ? displayName(rawName) : 'TBD';
    const result = readResult(match.result);
    const isWinner = result.winner === sideKey;
    const weight = isWinner ? 700 : 500;
    const photo = (rawName && photos.get(rawName)) || placeholder;
    const avatarX = x + 8;
    const nameX = avatarX + avatarSize + 8;
    const nameMax = Math.max(30, boxW - (nameX - x) - chipWidth - 14);
    const sizes = [nameFont, nameFont - 1, nameFont - 2, nameFont - 3, nameFont - 5, nameFont - 7, nameFont - 9]
      .filter((size) => size >= 10);
    const fitted = fitName(label, nameMax, sizes, weight);
    const cy = top + boxHeight / 2;
    const parts = [];
    parts.push(`<circle cx="${avatarX + avatarSize / 2}" cy="${cy}" r="${avatarSize / 2}" fill="#221d15" stroke="${isWinner ? GOLD : 'rgba(255,255,255,0.16)'}" stroke-width="1.4"/>`);
    if (photo) {
      const clipId = `c-${sideKey}-${String(match._id || top).replace(/[^a-zA-Z0-9]/g, '')}-${Math.round(top)}-${Math.round(x)}`;
      parts.push(`<clipPath id="${clipId}"><circle cx="${avatarX + avatarSize / 2}" cy="${cy}" r="${Math.max(5, avatarSize / 2 - 1)}"/></clipPath>`);
      parts.push(`<image href="${photo}" x="${avatarX}" y="${cy - avatarSize / 2}" width="${avatarSize}" height="${avatarSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`);
    }
    parts.push(`<text x="${nameX}" y="${cy + fitted.size * 0.36}" fill="${rawName ? (isWinner ? '#ffffff' : '#b8b0a0') : '#7d7663'}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="${weight}">${escapeXml(fitted.text)}</text>`);
    if (isWinner && result.decided) {
      // a gold wash behind the winner's row, so the winner is obvious even when both rows print
      // the same drawn score
      parts.push(`<rect x="${x + 2}" y="${top + 2}" width="${boxW - 4}" height="${boxHeight / 2 - 4}" rx="5" fill="rgba(243,193,68,0.10)"/>`);
    }
    if (result.decided) {
      const chipLabel = rowScore(result.label, sideKey);
      const chipFont = Math.max(9, Math.min(scoreFont, Math.round((chipWidth * 1.7) / Math.max(3, chipLabel.length))));
      const chipX = x + boxW - chipWidth - 5;
      parts.push(`<rect x="${chipX}" y="${cy - chipHeight / 2}" width="${chipWidth}" height="${chipHeight}" rx="${chipHeight / 2.6}" fill="${isWinner ? GOLD : '#2a2519'}" stroke="${isWinner ? GOLD : 'rgba(243,193,68,0.35)'}" stroke-width="1"/>`);
      parts.push(`<text x="${chipX + chipWidth / 2}" y="${cy + chipFont * 0.36}" text-anchor="middle" fill="${isWinner ? '#1a1508' : '#cfc7b6'}" font-family="Noto Sans Arabic, sans-serif" font-size="${chipFont}" font-weight="700">${escapeXml(chipLabel)}</text>`);
    }
    return parts.join('');
  };

  const panels = columns.map((column) => {
    const firstTop = column.centers[0] - boxHeight / 2;
    const lastBottom = column.centers[column.centers.length - 1] + boxHeight / 2;
    const top = firstTop - 10;
    const height = lastBottom - firstTop + 20;
    const fill = column.isFinal ? 'rgba(243,193,68,0.055)' : 'rgba(255,255,255,0.018)';
    const stroke = column.isFinal ? 'rgba(243,193,68,0.28)' : 'rgba(255,255,255,0.05)';
    return `<rect x="${column.x - 5}" y="${top}" width="${column.width + 10}" height="${height}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;
  }).join('');

  const boxes = [];
  const connectors = [];
  const rowHeight = boxHeight + Math.round(boxHeight * 0.12);

  columns.forEach((column) => {
    column.matches.forEach((match, matchIndex) => {
      const cy = column.centers[matchIndex];
      const top = cy - boxHeight / 2;
      const decided = readResult(match.result).decided;
      const fill = column.isFinal ? '#1d1810' : '#17140f';
      const stroke = column.isFinal ? 'rgba(243,193,68,0.55)' : (decided ? 'rgba(243,193,68,0.30)' : 'rgba(255,255,255,0.10)');
      boxes.push(`<g>
        <rect x="${column.x}" y="${top}" width="${column.width}" height="${boxHeight}" rx="7" fill="${fill}" stroke="${stroke}" stroke-width="${column.isFinal ? 1.8 : 1.1}"/>
        <line x1="${column.x + 6}" y1="${top + boxHeight / 2}" x2="${column.x + column.width - 6}" y2="${top + boxHeight / 2}" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>
        ${slot(match, 'white', column.x, top + 2, column.width)}
        ${slot(match, 'black', column.x, top + boxHeight / 2 + 2, column.width)}
      </g>`);
    });
  });

  // connectors: every box to the box it feeds, within a side
  for (let i = 0; i < columns.length - 1; i += 1) {
    const from = columns[i];
    const to = columns[i + 1];
    if (from.dir !== to.dir) continue;
    from.matches.forEach((match, matchIndex) => {
      const targetIndex = Math.floor(matchIndex / 2);
      if (to.matches[targetIndex] === undefined) return;
      const startX = from.dir === 'ltr' ? from.x + from.width : from.x;
      const endX = from.dir === 'ltr' ? to.x : to.x + to.width;
      const midX = startX + (endX - startX) / 2;
      connectors.push(`<path d="M ${startX} ${from.centers[matchIndex]} H ${midX} V ${to.centers[targetIndex]} H ${endX}" fill="none" stroke="rgba(243,193,68,0.75)" stroke-width="2.6" stroke-linecap="square"/>`);
      connectors.push(`<circle cx="${endX}" cy="${to.centers[targetIndex]}" r="3.4" fill="${GOLD}"/>`);
    });
  }

  // In the whole-draw shape the final sits in the middle and both semi-finals feed it.
  if (!isHalf && finalMatch) {
    const leftSemi = columns.filter((column) => column.dir === 'ltr').pop();
    const rightSemi = columns.filter((column) => column.dir === 'rtl').pop();
    const finalY = (bracketTop + bracketBottom) / 2;
    const top = finalY - boxHeight / 2;
    boxes.push(`<g>
      <rect x="${centreX}" y="${top}" width="${centreWidth}" height="${boxHeight}" rx="7" fill="#1d1810" stroke="rgba(243,193,68,0.55)" stroke-width="1.8"/>
      <line x1="${centreX + 6}" y1="${top + boxHeight / 2}" x2="${centreX + centreWidth - 6}" y2="${top + boxHeight / 2}" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>
      ${slot(finalMatch, 'white', centreX, top + 2, centreWidth)}
      ${slot(finalMatch, 'black', centreX, top + boxHeight / 2 + 2, centreWidth)}
    </g>`);
    [leftSemi, rightSemi].forEach((semi) => {
      if (!semi || semi.matches[0] === undefined) return;
      const startX = semi.dir === 'ltr' ? semi.x + semi.width : semi.x;
      const endX = semi.dir === 'ltr' ? centreX : centreX + centreWidth;
      const midX = startX + (endX - startX) / 2;
      connectors.push(`<path d="M ${startX} ${semi.centers[0]} H ${midX} V ${finalY} H ${endX}" fill="none" stroke="rgba(243,193,68,0.75)" stroke-width="2.6" stroke-linecap="square"/>`);
      connectors.push(`<circle cx="${endX}" cy="${finalY}" r="3.6" fill="${GOLD}"/>`);
    });
  }

  const headerFont = Math.max(11, Math.round(nameFont * 0.66));
  const roundHeaders = columns.map((column) => {
    const fullRound = rounds.find((round) => round.round === column.round);
    const playersInRound = (fullRound ? fullRound.matches.length : column.matches.length) * 2;
    const label = column.isFinal ? 'Final' : roundLabel(column.round, totalRounds, playersInRound);
    return `<text x="${column.x + column.width / 2}" y="${bracketTop - 14}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${headerFont}" font-weight="700" letter-spacing="1.5">${escapeXml(label.toUpperCase())}</text>`;
  }).join('');

  const usesArmageddon = matches.some((match) => /armageddon/i.test(String(match.result || '')));
  const title = String((tournament && tournament.title) || 'Knockout Bracket');
  const subtitle = [
    (tournament && tournament.type) || 'Single Elimination',
    totalRounds ? `${totalRounds} rounds` : '',
    (tournament && tournament.status) || ''
  ].filter(Boolean).join(' · ');
  const halfLabel = isHalf ? `${side === 'left' ? 'Left' : 'Right'} half of the draw` : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#14110b"/>
        <stop offset="55%" stop-color="#0d0b08"/>
        <stop offset="100%" stop-color="#14110b"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <rect x="0" y="0" width="${width}" height="${Math.round(height * 0.006)}" fill="${GOLD}"/>
    <text x="${width / 2}" y="${Math.round(headerHeight * 0.34)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.62)}" font-weight="700" letter-spacing="4">ZEWAIL CITY CHESS CLUB</text>
    <text x="${width / 2}" y="${Math.round(headerHeight * 0.68)}" text-anchor="middle" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 1.5)}" font-weight="700">${escapeXml(title)}</text>
    <text x="${width / 2}" y="${Math.round(headerHeight * 0.88)}" text-anchor="middle" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.62)}">${escapeXml(subtitle)}</text>
    ${isHalf ? `<text x="${width / 2}" y="${Math.round(headerHeight * 1.05)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.6)}" font-weight="700" letter-spacing="2">${escapeXml(halfLabel.toUpperCase())}</text>` : ''}
    ${roundHeaders}
    ${panels}
    ${connectors.join('')}
    ${boxes.join('')}
    <line x1="${padX}" y1="${height - footerHeight + 6}" x2="${width - padX}" y2="${height - footerHeight + 6}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
    <text x="${padX}" y="${height - Math.round(footerHeight * 0.35)}" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.5)}">${escapeXml(usesArmageddon ? '* decided on an armageddon tie-break. Results as recorded at the time of this export.' : 'Results as recorded at the time of this export.')}</text>
    <text x="${width - padX}" y="${height - Math.round(footerHeight * 0.35)}" text-anchor="end" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.5)}">zc-chess-club.vercel.app</text>
  </svg>`;

  return new Resvg(svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: 'Noto Sans Arabic' }
  }).render().asPng();
};

// The whole draw: both halves facing each other, final in the middle.
const renderSplitBracketPng = ({ tournament, photos = new Map(), placeholder = '', width = 3600 }) => renderBracket({
  tournament,
  photos,
  placeholder,
  width,
  height: Math.round(width * 0.5625),
  mode: 'full'
});

// One half on its own: four columns plus the final, so each file stands alone.
const renderHalfBracketPng = ({ tournament, photos = new Map(), placeholder = '', side = 'left', width = 2000, height = 2000 }) => renderBracket({
  tournament,
  photos,
  placeholder,
  width,
  height,
  mode: 'half',
  side: side === 'right' ? 'right' : 'left'
});

module.exports = { renderSplitBracketPng, renderHalfBracketPng };
