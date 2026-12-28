// The season card: one picture of a closed season's top three, drawn on a canvas.
//
// The same drawing serves two places: the download on the Hall of Fame season card,
// and a post the club can put on its own social accounts. So it is composed as a
// 4:5 portrait (1080x1350), which reads as a card in the page and as a post on a
// phone. Nothing here fetches anything: a missing face falls back to initials, so the
// picture always renders.

export const SEASON_CARD = { width: 1080, height: 1350 };

const GOLD = '#f3c144';
const GOLD_SOFT = 'rgba(243, 193, 68, 0.25)';
const INK = '#181611';
const WHITE = '#ffffff';
const MUTED = '#a4aec0';
const FAINT = '#9a9488';

const dateLabel = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
};

const initialsOf = (row) => {
  const name = String(row?.memberName || row?.chessComName || row?.username || '').replace(/[_-]+/g, ' ').trim();
  if (!name) return '?';
  // A handle like 'gmmazen 1' must not read as 'G1', so the second letter only comes
  // from a word that starts with a letter.
  const words = name.split(/\s+/).filter(Boolean);
  const lettered = words.filter((word) => /^[a-z]/i.test(word));
  if (lettered.length > 1) return (lettered[0][0] + lettered[1][0]).toUpperCase();
  return (lettered[0] || words[0]).slice(0, 2).toUpperCase();
};

// A linked member's own name first, then the name Chess.com publishes for a handle with
// no member behind it, then the handle itself.
const displayNameOf = (row) => String(row?.memberName || row?.chessComName || row?.username || '').trim() || 'Player';

// A photo has to be inside the canvas before it is drawn, or the canvas is tainted and the
// saved file comes out empty. So it is fetched as bytes and decoded here. Anything that
// fails - no photo, a blocked origin, a slow host - comes back as null and the card falls
// back to initials. A missing face must never fail the download.
const loadFace = async (url, timeoutMs = 4000) => {
  if (!url) return null;
  const absolute = (() => {
    try {
      return new URL(url, window.location.origin).toString();
    } catch (error) {
      return '';
    }
  })();
  if (!absolute) return null;
  const withTimeout = (promise) => Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
  ]);
  try {
    return await withTimeout((async () => {
      const response = await fetch(absolute, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) return null;
      const blob = await response.blob();
      if (!blob.type.startsWith('image/')) return null;
      if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
      const objectUrl = URL.createObjectURL(blob);
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = objectUrl;
      });
      URL.revokeObjectURL(objectUrl);
      return image;
    })());
  } catch (error) {
    return null;
  }
};

// Shrinks a line of text until it fits the width it is given, so a long handle never
// runs off the card.
const fitText = (ctx, text, { maxWidth, size, weight, family, color }) => {
  let fontSize = size;
  do {
    ctx.font = `${weight} ${fontSize}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    fontSize -= 2;
  } while (fontSize > 18);
  ctx.fillStyle = color;
  return fontSize;
};

export const drawSeasonCard = (ctx, { season, topThree = [], playerCount = 0, tournamentCount = 0, faces = [] } = {}) => {
  const { width, height } = SEASON_CARD;
  const family = 'Inter, "Helvetica Neue", Arial, sans-serif';
  ctx.clearRect(0, 0, width, height);

  // Ground.
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width / 2, -160, 40, width / 2, -160, 900);
  glow.addColorStop(0, 'rgba(243, 193, 68, 0.20)');
  glow.addColorStop(1, 'rgba(243, 193, 68, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Frame.
  ctx.strokeStyle = GOLD_SOFT;
  ctx.lineWidth = 2;
  const r = 44;
  const m = 40;
  ctx.beginPath();
  ctx.moveTo(m + r, m);
  ctx.arcTo(width - m, m, width - m, height - m, r);
  ctx.arcTo(width - m, height - m, m, height - m, r);
  ctx.arcTo(m, height - m, m, m, r);
  ctx.arcTo(m, m, width - m, m, r);
  ctx.closePath();
  ctx.stroke();

  ctx.textAlign = 'center';

  // Club line.
  ctx.fillStyle = GOLD;
  ctx.font = `700 26px ${family}`;
  const kicker = 'ZC CHESS CLUB';
  ctx.save();
  ctx.letterSpacing = '8px';
  ctx.fillText(kicker, width / 2, 148);
  ctx.restore();

  // Season name.
  const name = String(season?.name || 'Season').trim();
  const nameSize = fitText(ctx, name, { maxWidth: width - 200, size: 92, weight: 800, family, color: WHITE });
  ctx.font = `800 ${nameSize}px ${family}`;
  ctx.fillText(name, width / 2, 268);

  // Dates.
  const from = dateLabel(season?.startsOn);
  const to = dateLabel(season?.endsOn);
  // A season still being played has no end date to print, and printing one would be a
  // claim the club has not made. It says when it started instead.
  const range = from && to ? `${from} – ${to}` : from ? `Since ${from}` : '';
  if (range) {
    ctx.fillStyle = MUTED;
    ctx.font = `500 32px ${family}`;
    ctx.fillText(range, width / 2, 326);
  }

  // What the season was made of.
  const parts = [];
  if (playerCount) parts.push(`${playerCount} ${playerCount === 1 ? 'player' : 'players'}`);
  if (tournamentCount) parts.push(`${tournamentCount} ${tournamentCount === 1 ? 'tournament' : 'tournaments'}`);
  if (parts.length) {
    ctx.fillStyle = FAINT;
    ctx.font = `500 28px ${family}`;
    ctx.fillText(parts.join('  ·  '), width / 2, 382);
  }

  // Gold rule.
  ctx.fillStyle = GOLD;
  ctx.fillRect(width / 2 - 60, 424, 120, 6);

  // The top three.
  const rows = topThree.slice(0, 3);
  const rowTop = 520;
  const rowHeight = 232;
  rows.forEach((row, index) => {
    const y = rowTop + index * rowHeight;
    // A row of its own, so the places read as a list and not as a table.
    ctx.fillStyle = index === 0 ? 'rgba(243, 193, 68, 0.10)' : 'rgba(255, 255, 255, 0.035)';
    ctx.beginPath();
    ctx.roundRect(m + 40, y, width - (m + 40) * 2, rowHeight - 22, 28);
    ctx.fill();

    ctx.textAlign = 'left';
    // Place.
    ctx.fillStyle = GOLD;
    ctx.font = `800 64px ${family}`;
    ctx.fillText(String(row.place || index + 1), m + 84, y + 122);

    // Face, or the initials when there is none.
    const cx = m + 196;
    const cy = y + 96;
    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(243, 193, 68, 0.12)';
    ctx.fill();
    const face = faces[index];
    if (face) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, 52, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(face, cx - 52, cy - 52, 104, 104);
      ctx.restore();
    } else {
      ctx.fillStyle = GOLD;
      ctx.font = `700 34px ${family}`;
      ctx.textAlign = 'center';
      ctx.fillText(initialsOf(row), cx, cy + 12);
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.strokeStyle = GOLD_SOFT;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Name.
    ctx.textAlign = 'left';
    const nameText = displayNameOf(row);
    const nameSize2 = fitText(ctx, nameText, { maxWidth: 470, size: 46, weight: 700, family, color: WHITE });
    ctx.font = `700 ${nameSize2}px ${family}`;
    ctx.fillText(nameText, cx + 84, y + 88);

    // What the place was earned with.
    ctx.fillStyle = FAINT;
    ctx.font = `500 26px ${family}`;
    const detail = [
      Number.isFinite(Number(row.tournaments)) ? `${row.tournaments} ${Number(row.tournaments) === 1 ? 'night' : 'nights'}` : '',
      Number.isFinite(Number(row.wins)) && Number(row.wins) > 0 ? `${row.wins} ${Number(row.wins) === 1 ? 'win' : 'wins'}` : ''
    ].filter(Boolean).join('  ·  ');
    if (detail) ctx.fillText(detail, cx + 84, y + 130);

    // Points, right-aligned.
    ctx.textAlign = 'right';
    ctx.fillStyle = GOLD;
    ctx.font = `800 56px ${family}`;
    const points = Number.isFinite(Number(row.points)) ? String(Number(row.points)) : '–';
    ctx.fillText(points, width - m - 84, y + 104);
    ctx.fillStyle = FAINT;
    ctx.font = `600 24px ${family}`;
    ctx.fillText('PTS', width - m - 84, y + 140);
    ctx.textAlign = 'center';
  });

  // Foot.
  ctx.fillStyle = FAINT;
  ctx.font = `500 26px ${family}`;
  ctx.fillText('Chess Nights  ·  Zewail City Chess Club', width / 2, height - 78);
};

// The download an admin gets on a season card. The file is named after the season, so
// two downloads never land on each other.
export const downloadSeasonCard = async (data) => {
  const canvas = document.createElement('canvas');
  canvas.width = SEASON_CARD.width;
  canvas.height = SEASON_CARD.height;
  const ctx = canvas.getContext('2d');
  const slug = String(data?.season?.name || 'season').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const faces = await Promise.all((data?.topThree || []).map((row) => loadFace(row?.avatarUrl)));

  const toBlob = () => new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });

  drawSeasonCard(ctx, { ...data, faces });
  let blob = await toBlob();
  if (!blob) {
    // A photo from another origin that did not allow it can make the canvas unreadable.
    // The card is still owed, so it is drawn again without the faces and saved.
    drawSeasonCard(ctx, { ...data, faces: [] });
    blob = await toBlob();
  }
  if (!blob) return false;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}-top-three.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
};
