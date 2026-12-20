// A knockout bracket as one ready-to-post picture.
//
// The tournament page already exports its pairings and its prediction results as PNGs; this is
// the same idea for the bracket, drawn as SVG and rasterised with resvg, so there is one export
// path in the codebase rather than a second one.
//
// Everything shown is the stored state: a match with no result prints the same "Pending" the
// page shows, an empty side prints TBD, and a player with no photo gets the site's own
// placeholder rather than a hole. Nothing is invented to make the picture look finished.
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const FONT_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSansArabic.ttf');
const PLACEHOLDER_PATH = path.join(__dirname, 'assets', 'placeholder.png');

const WIDTH = 1080;
const HEIGHT = 1350;
const GOLD = '#f3c144';
const INK = '#f5f0e4';
const MUTED = '#bab19c';
const LINE = 'rgba(243,193,68,0.28)';

const escapeXml = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

// Text widths come from the bundled font's own advance table, so a name is shortened only when it
// really would overflow. The numbers are the advance widths of the printable ASCII range in the
// font's units (1000 per em); a couple of extras are listed separately.
const ASCII_ADVANCES = '260,269,408,646,572,831,732,225,300,300,551,572,268,322,268,372,572,572,572,572,572,572,572,572,572,572,268,268,572,572,572,434,899,639,650,632,730,556,519,728,741,339,273,619,524,907,760,781,605,781,622,549,556,731,600,930,586,566,572,329,372,329,572,444,281,561,615,480,615,564,344,615,618,258,258,534,258,935,618,605,615,615,413,479,361,618,508,786,529,510,470,380,551,380,572'
  .split(',')
  .map(Number);
const EXTRA_ADVANCES = { 183: 268, 8230: 791, 8211: 500, 8212: 1000 };

const textWidth = (text, fontSize, weight = 500) => {
  let units = 0;
  for (const char of String(text || '')) {
    const code = char.codePointAt(0);
    const advance = code >= 32 && code <= 126 ? ASCII_ADVANCES[code - 32] : EXTRA_ADVANCES[code];
    units += typeof advance === 'number' ? advance : 572;
  }
  const boldness = weight >= 700 ? 1.04 : 1;
  return (units / 1000) * fontSize * boldness;
};
const approxTextWidth = textWidth;

const fitText = (text, fontSize, maxWidth, weight = 500) => {
  const value = String(text || '').trim();
  if (!value) return '';
  if (textWidth(value, fontSize, weight) <= maxWidth) return value;
  let cut = value;
  while (cut.length > 1 && textWidth(`${cut}…`, fontSize, weight) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
};

// A name has to stay readable at phone size, so it shrinks a little before it is shortened, and it
// becomes "First L." before it is chopped mid-word. It only ends in an ellipsis when even the
// smallest size cannot hold it.
const fitName = (text, maxWidth, sizes, weight = 500) => {
  const value = String(text || '').trim();
  if (!value) return { text: '', size: sizes[0] };
  for (const size of sizes) {
    if (textWidth(value, size, weight) <= maxWidth) return { text: value, size };
  }
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    const initial = (words[words.length - 1].match(/[\p{L}\p{N}]/u) || [''])[0];
    // A title is not a first name: "Dr Ahmed El Deeb" reads better as "Ahmed D." than "Dr D.".
    const TITLES = /^(dr|dr\.|eng|eng\.|mr|mr\.|mrs|mrs\.|ms|ms\.|prof|prof\.|coach)$/i;
    const firstName = TITLES.test(words[0]) && words.length > 2 ? words[1] : words[0];
    if (initial) {
      const shortened = `${firstName} ${initial.toUpperCase()}.`;
      for (const size of sizes) {
        if (textWidth(shortened, size, weight) <= maxWidth) return { text: shortened, size };
      }
    }
  }
  const smallest = sizes[sizes.length - 1];
  return { text: fitText(value, smallest, maxWidth, weight), size: smallest };
};

const RESULT_WORDS = /^(tbd|pending|)$/i;

// The stored placeholder for a slot whose players are not decided yet is "Winner of R3-M1".
// That is honest, but it does not fit a box, so it is shortened to "Winner R3-M1".
const displayName = (raw) => {
  const value = String(raw || '').trim();
  const winnerOf = /^winner of\s+(.+)$/i.exec(value);
  if (winnerOf) return `Winner ${winnerOf[1]}`;
  return value;
};

// The stored result is the page's own string: "2-0", "0-2", "0.5-1.5", "1-1 (Armageddon: White
// Wins)" or "Pending". The picture prints it, and reads the winner out of it for the highlight.
const readResult = (raw) => {
  const value = String(raw || '').trim();
  if (RESULT_WORDS.test(value)) return { label: value ? 'Pending' : 'Pending', winner: null, decided: false };
  const armageddon = /armageddon:\s*(white|black)\s+wins/i.exec(value);
  if (armageddon) {
    // The score stays as recorded; the armageddon is marked with a single letter the footnote
    // explains, because the full phrase does not fit in a box.
    return { label: `${value.split('(')[0].trim()}*`, winner: armageddon[1].toLowerCase(), decided: true, armageddon: true };
  }
  const score = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(value);
  if (!score) return { label: value, winner: null, decided: true };
  const white = Number(score[1]);
  const black = Number(score[2]);
  const winner = white > black ? 'white' : black > white ? 'black' : null;
  return { label: `${score[1]}-${score[2]}`, winner, decided: true };
};

// A score belongs to the player it sits beside: a 2-0 win reads "2" on the winner's row and "0"
// on the loser's. An armageddon-decided 1-1 keeps the asterisk on the winner's single number.
const ownScore = (result, sideKey) => {
  if (!result || !result.decided) return '';
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(\*?)$/.exec(String(result.label || ''));
  if (!match) return String(result.label || '');
  const [, white, black] = match;
  const own = sideKey === 'white' ? white : black;
  const star = result.armageddon && result.winner === sideKey ? '*' : '';
  return `${own}${star}`;
};

const roundLabel = (round, totalRounds, playersInRound) => {
  const remaining = playersInRound;
  if (round === totalRounds) return 'Final';
  if (round === totalRounds - 1) return 'Semi-final';
  if (round === totalRounds - 2) return 'Quarter-final';
  if (remaining > 0) return `Round of ${remaining}`;
  return `Round ${round}`;
};

// Group the stored matches by round, keeping the stored order inside each round: that order is
// the bracket order the page draws, so the picture lines up with it.
const buildRounds = (matches) => {
  const byRound = new Map();
  (Array.isArray(matches) ? matches : []).forEach((match) => {
    const round = Number(match && match.round) || 1;
    if (!byRound.has(round)) byRound.set(round, []);
    byRound.get(round).push(match);
  });
  return Array.from(byRound.keys()).sort((a, b) => a - b).map((round) => ({
    round,
    matches: byRound.get(round)
  }));
};

const dataUriFor = (buffer, mime) => `data:${mime || 'image/png'};base64,${Buffer.from(buffer).toString('base64')}`;

const placeholderDataUri = () => {
  try {
    return dataUriFor(fs.readFileSync(PLACEHOLDER_PATH), 'image/png');
  } catch (error) {
    return '';
  }
};

// Draw the whole tree and rasterise it. `photos` is a name -> data URI map built by the caller,
// so this stays a pure drawing function.
const renderKnockoutBracketPng = ({ tournament, photos = new Map(), placeholder = '' } = {}) => {
  const matches = (tournament && tournament.matches) || [];
  const rounds = buildRounds(matches);
  const totalRounds = rounds.length;
  const firstRoundCount = rounds.length ? rounds[0].matches.length : 0;

  const padX = 40;
  const headerBottom = 196;
  const bracketTop = 236;
  const bracketBottom = 1300;
  const bracketHeight = bracketBottom - bracketTop;
  const usableWidth = WIDTH - padX * 2;
  // The first rounds carry the most names and the longest ones, so they take more of the width;
  // the last two columns hold a couple of short labels and need far less.
  const columnWeights = rounds.map((_, index) => (index === 0 ? 1.34 : index === 1 ? 1.14 : 1));
  const weightTotal = columnWeights.reduce((sum, weight) => sum + weight, 0) || 1;
  const columnWidths = columnWeights.map((weight) => (usableWidth * weight) / weightTotal);
  const boxWidths = columnWidths.map((width) => Math.max(120, width - 24));
  const boxWidth = boxWidths[0] || usableWidth;
  const slotHeight = firstRoundCount ? bracketHeight / firstRoundCount : bracketHeight;
  const boxHeight = Math.max(46, Math.min(72, slotHeight - 6));

  const nameFont = boxHeight >= 64 ? 18 : boxHeight >= 56 ? 17 : 15;
  const scoreFont = Math.max(12, nameFont - 4);
  const avatarSize = Math.min(24, Math.max(18, Math.round(boxHeight / 2.6)));
  const rowHeight = (boxHeight - 8) / 2;

  // Column x positions and per-round geometry, computed once so the connectors and the boxes
  // cannot disagree. Each later box sits on the midpoint of the two boxes feeding it.
  const columns = [];
  rounds.forEach((round, index) => {
    const x = padX + columnWidths.slice(0, index).reduce((sum, width) => sum + width, 0);
    const previous = index > 0 ? columns[index - 1].centers : [];
    const centers = round.matches.map((match, matchIndex) => {
      if (index === 0) return bracketTop + slotHeight * (matchIndex + 0.5);
      const childA = previous[matchIndex * 2];
      const childB = previous[matchIndex * 2 + 1];
      if (typeof childA === 'number' && typeof childB === 'number') return (childA + childB) / 2;
      if (typeof childA === 'number') return childA;
      return bracketTop + slotHeight * (matchIndex + 0.5) * Math.pow(2, index);
    });
    columns.push({ round: round.round, matches: round.matches, x, width: boxWidths[index] || boxWidth, centers });
  });

  const playerRow = (match, side, columnX, rowTop, boxW) => {
    const rawName = String((side === 'white' ? match.white : match.black) || '').trim();
    const label = rawName ? displayName(rawName) : 'TBD';
    const result = readResult(match.result);
    const isWinner = result.winner === side;
    const weight = isWinner ? 700 : 500;
    const avatarX = columnX + 9;
    const nameX = avatarX + avatarSize + 7;
    const scoreText = ownScore(result, side);
    const scoreWidth = scoreText ? textWidth(scoreText, scoreFont, isWinner ? 700 : 500) + 14 : 0;
    const nameMax = Math.max(40, boxW - (nameX - columnX) - scoreWidth - 7);
    const nameSizes = [nameFont, nameFont - 1, nameFont - 2, nameFont - 3, nameFont - 4, nameFont - 5].filter((size) => size >= 11);
    const fitted = fitName(label, nameMax, nameSizes, weight);
    const photo = (rawName && photos.get(rawName)) || placeholder;
    const rowCenter = rowTop + rowHeight / 2;
    const parts = [];
    parts.push(`<circle cx="${avatarX + avatarSize / 2}" cy="${rowCenter}" r="${avatarSize / 2}" fill="#221d15" stroke="${isWinner ? GOLD : 'rgba(255,255,255,0.14)'}" stroke-width="1.4"/>`);
    if (photo) {
      const clipId = `clip-${side}-${String(match._id || rowTop).replace(/[^a-zA-Z0-9]/g, '')}-${Math.round(rowTop)}`;
      parts.push(`<clipPath id="${clipId}"><circle cx="${avatarX + avatarSize / 2}" cy="${rowCenter}" r="${Math.max(6, avatarSize / 2 - 1)}"/></clipPath>`);
      parts.push(`<image href="${photo}" x="${avatarX}" y="${rowCenter - avatarSize / 2}" width="${avatarSize}" height="${avatarSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`);
    }
    parts.push(`<text x="${nameX}" y="${rowCenter + nameFont * 0.36}" fill="${rawName ? (isWinner ? INK : '#cfc7b6') : '#7d7663'}" font-family="Noto Sans Arabic, sans-serif" font-size="${fitted.size}" font-weight="${weight}">${escapeXml(fitted.text)}</text>`);
    if (result.decided) {
      parts.push(`<text x="${columnX + boxW - 9}" y="${rowCenter + scoreFont * 0.36}" text-anchor="end" fill="${isWinner ? GOLD : '#8e8778'}" font-family="Noto Sans Arabic, sans-serif" font-size="${scoreFont}" font-weight="${isWinner ? 700 : 500}">${escapeXml(scoreText)}</text>`);
    }
    return parts.join('');
  };

  const boxes = [];
  const connectors = [];
  columns.forEach((column, columnIndex) => {
    const x = column.x;
    const boxW = column.width;
    column.matches.forEach((match, matchIndex) => {
      const centerY = column.centers[matchIndex];
      const top = centerY - boxHeight / 2;
      const result = readResult(match.result);
      boxes.push(`<g>
        <rect x="${x}" y="${top}" width="${boxW}" height="${boxHeight}" rx="10" fill="#17140f" stroke="${result.decided ? 'rgba(243,193,68,0.34)' : 'rgba(255,255,255,0.10)'}" stroke-width="1.4"/>
        <line x1="${x + 8}" y1="${top + boxHeight / 2}" x2="${x + boxW - 8}" y2="${top + boxHeight / 2}" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>
        ${playerRow(match, 'white', x, top + 4, boxW)}
        ${playerRow(match, 'black', x, top + 4 + rowHeight, boxW)}
      </g>`);

      if (columnIndex < columns.length - 1) {
        const next = columns[columnIndex + 1];
        const nextCenter = next.centers[Math.floor(matchIndex / 2)];
        if (typeof nextCenter === 'number') {
          const startX = x + boxW;
          const endX = next.x;
          const midX = startX + (endX - startX) / 2;
          connectors.push(`<path d="M ${startX} ${centerY} H ${midX} V ${nextCenter} H ${endX}" fill="none" stroke="${LINE}" stroke-width="1.6"/>`);
        }
      }
    });
  });

  const roundHeaders = columns.map((column) => {
    const playersInRound = column.matches.length * 2;
    const label = roundLabel(column.round, totalRounds, playersInRound);
    return `<text x="${column.x + column.width / 2}" y="${bracketTop - 26}" text-anchor="middle" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="18" font-weight="700" letter-spacing="1.2">${escapeXml(label.toUpperCase())}</text>`;
  }).join('');

  const usesArmageddon = matches.some((match) => /armageddon/i.test(String(match.result || '')));
  const footnote = usesArmageddon
    ? '* decided on an armageddon tie-break. Results as recorded at the time of this export.'
    : 'Results as recorded at the time of this export.';
  const title = String((tournament && tournament.title) || 'Knockout Bracket');
  const subtitleBits = [
    (tournament && tournament.type) || 'Single Elimination',
    totalRounds ? `${totalRounds} rounds` : '',
    (tournament && tournament.status) || '',
    firstRoundCount ? `${firstRoundCount * 2} players` : ''
  ].filter(Boolean);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#12100c"/>
        <stop offset="100%" stop-color="#0a0908"/>
      </linearGradient>
    </defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
    <rect x="0" y="0" width="${WIDTH}" height="6" fill="${GOLD}"/>
    <text x="${padX}" y="66" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="18" font-weight="700" letter-spacing="3">ZEWAIL CITY CHESS CLUB</text>
    <text x="${padX}" y="116" fill="#ffffff" font-family="Noto Sans Arabic, sans-serif" font-size="42" font-weight="700">${escapeXml(fitText(title, 42, WIDTH - padX * 2))}</text>
    <text x="${padX}" y="152" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="20">${escapeXml(subtitleBits.join(' · '))}</text>
    <line x1="${padX}" y1="176" x2="${WIDTH - padX}" y2="176" stroke="rgba(243,193,68,0.25)" stroke-width="1.5"/>
    ${roundHeaders}
    ${connectors.join('')}
    ${boxes.join('')}
    <line x1="${padX}" y1="${HEIGHT - 34}" x2="${WIDTH - padX}" y2="${HEIGHT - 34}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
    <text x="${padX}" y="${HEIGHT - 12}" fill="${MUTED}" font-family="Noto Sans Arabic, sans-serif" font-size="15">${escapeXml(footnote)}</text>
    <text x="${WIDTH - padX}" y="${HEIGHT - 12}" text-anchor="end" fill="${GOLD}" font-family="Noto Sans Arabic, sans-serif" font-size="15">zc-chess-club.vercel.app</text>
  </svg>`;

  return new Resvg(svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: 'Noto Sans Arabic' }
  }).render().asPng();
};

module.exports = {
  ownScore,
  renderKnockoutBracketPng,
  buildRounds,
  readResult,
  displayName,
  fitName,
  textWidth,
  placeholderDataUri,
  dataUriFor
};
