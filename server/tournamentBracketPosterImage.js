// One picture of the whole draw, in the championship shape: the two halves of the bracket sit one
// above the other and converge on the final in the middle. Same stored data as the straight
// export, so a result cannot read differently between the two pictures.
//
// The halves are stacked rather than placed side by side because 32 players is five rounds: side
// by side that is nine columns, and at the width a phone shows them the names stop being readable.
// Stacked, each half is four columns, so the names stay full size in one image.
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { buildRounds, readResult, displayName, fitName, placeholderDataUri } = require('./tournamentBracketImage');

const FONT_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSansArabic.ttf');
const GOLD = '#f3c144';
const MUTED = '#bab19c';

const escapeXml = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const roundName = (roundNumber, totalRounds, playersInRound) => {
  const remaining = totalRounds - roundNumber + 1;
  if (remaining === 1) return 'Final';
  if (remaining === 2) return 'Semi-finals';
  if (remaining === 3) return 'Quarter-finals';
  return `Round of ${playersInRound}`;
};

// A chip belongs to the player it sits beside: the winner reads 2-0, the loser reads 0-2. A drawn
// score reads the same from both sides, because the tie-break is what decided it.
const rowScore = (label, sideKey) => {
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(\*?)$/.exec(String(label || ''));
  if (!match) return String(label || '');
  const [, white, black, star] = match;
  if (Number(white) === Number(black)) return `${white}-${black}${star}`;
  return sideKey === 'white' ? `${white}-${black}${star}` : `${black}-${white}${star}`;
};

const renderBracketPosterPng = ({ tournament, photos = new Map(), placeholder = '', width = 2160 }) => {
  const matches = (tournament && tournament.matches) || [];
  const rounds = buildRounds(matches);
  const totalRounds = rounds.length;
  const finalRound = rounds[totalRounds - 1];
  const sideRounds = rounds.slice(0, totalRounds - 1);
  const finalMatch = finalRound ? finalRound.matches[0] : null;

  const height = Math.round(width * 1.25); // 4:5, the tallest a phone feed shows without cropping
  const padX = Math.round(width * 0.028);
  const headerHeight = Math.round(height * 0.088);
  const footerHeight = Math.round(height * 0.028);
  const bandHeight = Math.round(height * 0.072);
  const bandTop = Math.round(height / 2 - bandHeight / 2);
  const bandBottom = bandTop + bandHeight;

  const columnsPerBlock = sideRounds.length;
  const columnGap = Math.round(width * 0.022);
  const columnWidth = Math.floor((width - padX * 2 - columnGap * (columnsPerBlock - 1)) / Math.max(1, columnsPerBlock));

  const topBlock = { y0: headerHeight, y1: bandTop - Math.round(height * 0.018), label: 'LEFT HALF OF THE DRAW' };
  const bottomBlock = { y0: bandBottom + Math.round(height * 0.018), y1: height - footerHeight - 12, label: 'RIGHT HALF OF THE DRAW' };

  const blockHeight = topBlock.y1 - topBlock.y0;
  const outerCards = sideRounds[0] ? sideRounds[0].matches.length / 2 : 8;
  const spacing = blockHeight / Math.max(1, outerCards);
  const boxHeight = Math.round(spacing * 0.92);
  const avatarSize = Math.round(boxHeight * 0.46);
  const nameFont = Math.round(boxHeight * 0.29);
  const scoreFont = Math.round(nameFont * 0.92);
  const chipWidth = Math.round(columnWidth * 0.13);
  const chipHeight = Math.round(boxHeight * 0.40);

  const slot = (match, sideKey, x, top, boxW) => {
    const rawName = String((sideKey === 'white' ? match.white : match.black) || '').trim();
    const label = rawName ? displayName(rawName) : 'TBD';
    const result = readResult(match.result);
    const isWinner = result.winner === sideKey;
    const weight = isWinner ? 700 : 500;
    const photo = (rawName && photos.get(rawName)) || placeholder;
    const avatarX = x + 8;
    const nameX = avatarX + avatarSize + 8;
    const nameMax = Math.max(30, Math.floor((boxW - (nameX - x) - chipWidth - 14) * 0.92));
    const sizes = [nameFont, nameFont - 1, nameFont - 2, nameFont - 3, nameFont - 5, nameFont - 7]
      .filter((size) => size >= 10);
    const fitted = fitName(label, nameMax, sizes, weight);
    const cy = top + boxHeight / 2;
    const parts = [];
    if (isWinner && result.decided) {
      parts.push(`<rect x="${x + 2}" y="${top + 2}" width="${boxW - 4}" height="${boxHeight / 2 - 4}" rx="5" fill="rgba(243,193,68,0.10)"/>`);
    }
    parts.push(`<circle cx="${avatarX + avatarSize / 2}" cy="${cy}" r="${avatarSize / 2}" fill="#2c2418" stroke="${isWinner ? GOLD : 'rgba(255,255,255,0.30)'}" stroke-width="${isWinner ? 2.2 : 1.6}"/>`);
    if (photo) {
      const clipId = `c-${sideKey}-${String(match._id || top).replace(/[^a-zA-Z0-9]/g, '')}-${Math.round(top)}-${Math.round(x)}`;
      parts.push(`<clipPath id="${clipId}"><circle cx="${avatarX + avatarSize / 2}" cy="${cy}" r="${Math.max(5, avatarSize / 2 - 1)}"/></clipPath>`);
      parts.push(`<image href="${photo}" x="${avatarX}" y="${cy - avatarSize / 2}" width="${avatarSize}" height="${avatarSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`);
    }
    parts.push(`<text x="${nameX}" y="${cy + fitted.size * 0.36}" fill="${rawName ? '#f4efe3' : '#8d8672'}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="${weight}">${escapeXml(fitted.text)}</text>`);
    if (result.decided) {
      const chipLabel = rowScore(result.label, sideKey);
      const chipFont = Math.max(9, Math.min(scoreFont, Math.round((chipWidth * 1.7) / Math.max(3, chipLabel.length))));
      const chipX = x + boxW - chipWidth - 6;
      parts.push(`<rect x="${chipX}" y="${cy - chipHeight / 2}" width="${chipWidth}" height="${chipHeight}" rx="${chipHeight / 2.6}" fill="${isWinner ? GOLD : '#2a2519'}" stroke="${isWinner ? GOLD : 'rgba(243,193,68,0.35)'}" stroke-width="1"/>`);
      parts.push(`<text x="${chipX + chipWidth / 2}" y="${cy + chipFont * 0.36}" text-anchor="middle" fill="${isWinner ? '#1a1508' : '#cfc7b6'}" font-family="Noto Sans Arabic, sans-serif" font-size="${chipFont}" font-weight="700">${escapeXml(chipLabel)}</text>`);
    }
    return parts.join('');
  };

  const boxes = [];
  const connectors = [];
  const headers = [];
  const labels = [];
  let semiBottom = { left: null, right: null };

  const drawBlock = (block, side) => {
    const columns = sideRounds.map((round, index) => {
      const half = round.matches.length / 2;
      const columnMatches = side === 'left' ? round.matches.slice(0, half) : round.matches.slice(half);
      const gap = (block.y1 - block.y0) / Math.max(1, columnMatches.length);
      return {
        round: round.round,
        matches: columnMatches,
        x: padX + index * (columnWidth + columnGap),
        width: columnWidth,
        centers: columnMatches.map((_, matchIndex) => block.y0 + gap * (matchIndex + 0.5))
      };
    });

    columns.forEach((column, index) => {
      const fullRound = rounds.find((round) => round.round === column.round);
      const playersInRound = (fullRound ? fullRound.matches.length : column.matches.length) * 2;
      headers.push(`<text x="${column.x + column.width / 2}" y="${block.y0 - Math.round(height * 0.006)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.62)}" font-weight="700" letter-spacing="1.5">${escapeXml(roundName(column.round, totalRounds, playersInRound).toUpperCase())}</text>`);
      const firstTop = column.centers[0] - boxHeight / 2;
      const lastBottom = column.centers[column.centers.length - 1] + boxHeight / 2;
      boxes.push(`<rect x="${column.x - 5}" y="${firstTop - 10}" width="${column.width + 10}" height="${lastBottom - firstTop + 20}" rx="12" fill="rgba(255,255,255,0.018)" stroke="rgba(255,255,255,0.05)" stroke-width="1"/>`);
      column.matches.forEach((match, matchIndex) => {
        const cy = column.centers[matchIndex];
        const top = cy - boxHeight / 2;
        const decided = readResult(match.result).decided;
        boxes.push(`<g>
          <rect x="${column.x}" y="${top}" width="${column.width}" height="${boxHeight}" rx="7" fill="#1e1a13" stroke="${decided ? 'rgba(243,193,68,0.38)' : 'rgba(255,255,255,0.16)'}" stroke-width="1.2"/>
          <line x1="${column.x + 6}" y1="${top + boxHeight / 2}" x2="${column.x + column.width - 6}" y2="${top + boxHeight / 2}" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>
          ${slot(match, 'white', column.x, top + 2, column.width)}
          ${slot(match, 'black', column.x, top + boxHeight / 2 + 2, column.width)}
        </g>`);
      });
      if (index > 0) {
        const from = columns[index - 1];
        from.matches.forEach((match, matchIndex) => {
          const targetIndex = Math.floor(matchIndex / 2);
          if (column.matches[targetIndex] === undefined) return;
          const startX = from.x + from.width;
          const endX = column.x;
          const midX = startX + (endX - startX) / 2;
          connectors.push(`<path d="M ${startX} ${from.centers[matchIndex]} H ${midX} V ${column.centers[targetIndex]} H ${endX}" fill="none" stroke="rgba(243,193,68,0.75)" stroke-width="2.6" stroke-linecap="square"/>`);
          connectors.push(`<circle cx="${endX}" cy="${column.centers[targetIndex]}" r="3.4" fill="${GOLD}"/>`);
        });
      }
    });

    const last = columns[columns.length - 1];
    if (last && last.matches.length) {
      semiBottom[side] = { x: last.x + last.width, y: last.centers[0] };
    }
  };

  drawBlock(topBlock, 'left');
  drawBlock(bottomBlock, 'right');

  // The final, in the middle, fed by the two semi-finals.
  const finalW = Math.round(width * 0.52);
  const finalX = Math.round((width - finalW) / 2);
  const finalH = Math.round(bandHeight * 0.74);
  const finalY = bandTop + Math.round((bandHeight - finalH) / 2);
  if (finalMatch) {
    boxes.push(`<g>
      <rect x="${finalX}" y="${finalY}" width="${finalW}" height="${finalH}" rx="10" fill="#1d1810" stroke="rgba(243,193,68,0.55)" stroke-width="2"/>
      <line x1="${finalX + 6}" y1="${finalY + finalH / 2}" x2="${finalX + finalW - 6}" y2="${finalY + finalH / 2}" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>
      ${slot(finalMatch, 'white', finalX, finalY + 2, finalW)}
      ${slot(finalMatch, 'black', finalX, finalY + finalH / 2 + 2, finalW)}
    </g>`);
    headers.push(`<text x="${width / 2}" y="${finalY - 12}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.62)}" font-weight="700" letter-spacing="2">FINAL</text>`);
    if (semiBottom.left) {
      connectors.push(`<path d="M ${semiBottom.left.x} ${semiBottom.left.y} H ${width / 2} V ${finalY}" fill="none" stroke="rgba(243,193,68,0.75)" stroke-width="2.6" stroke-linecap="square"/>`);
      connectors.push(`<circle cx="${width / 2}" cy="${finalY}" r="3.8" fill="${GOLD}"/>`);
    }
    if (semiBottom.right) {
      connectors.push(`<path d="M ${semiBottom.right.x} ${semiBottom.right.y} H ${width / 2} V ${finalY + finalH}" fill="none" stroke="rgba(243,193,68,0.75)" stroke-width="2.6" stroke-linecap="square"/>`);
      connectors.push(`<circle cx="${width / 2}" cy="${finalY + finalH}" r="3.8" fill="${GOLD}"/>`);
    }
  }

  const usesArmageddon = matches.some((match) => /armageddon/i.test(String(match.result || '')));
  const title = String((tournament && tournament.title) || 'Knockout Bracket');
  const subtitle = [
    (tournament && tournament.type) || 'Single Elimination',
    totalRounds ? `${totalRounds} rounds` : '',
    (tournament && tournament.status) || ''
  ].filter(Boolean).join(' · ');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#14110b"/>
        <stop offset="55%" stop-color="#0d0b08"/>
        <stop offset="100%" stop-color="#14110b"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <rect x="0" y="0" width="${width}" height="${Math.round(height * 0.005)}" fill="${GOLD}"/>
    <text x="${width / 2}" y="${Math.round(headerHeight * 0.30)}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.60)}" font-weight="700" letter-spacing="4">ZEWAIL CITY CHESS CLUB</text>
    <text x="${width / 2}" y="${Math.round(headerHeight * 0.60)}" text-anchor="middle" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 1.35)}" font-weight="700">${escapeXml(title)}</text>
    <text x="${width / 2}" y="${Math.round(headerHeight * 0.80)}" text-anchor="middle" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.58)}">${escapeXml(subtitle)}</text>
    ${labels.join('')}
    ${headers.join('')}
    ${boxes.join('')}
    ${connectors.join('')}
    <line x1="${padX}" y1="${height - footerHeight + 4}" x2="${width - padX}" y2="${height - footerHeight + 4}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
    <text x="${padX}" y="${height - Math.round(footerHeight * 0.35)}" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.46)}">${escapeXml(usesArmageddon ? '* decided on an armageddon tie-break. Results as recorded at the time of this export.' : 'Results as recorded at the time of this export.')}</text>
    <text x="${width - padX}" y="${height - Math.round(footerHeight * 0.35)}" text-anchor="end" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="${Math.round(nameFont * 0.46)}">zc-chess-club.vercel.app</text>
  </svg>`;

  return new Resvg(svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: 'Noto Sans Arabic' }
  }).render().asPng();
};

module.exports = { renderBracketPosterPng };
