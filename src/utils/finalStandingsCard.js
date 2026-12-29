// The final standings card, drawn on a canvas so it can be downloaded as one picture.
//
// The card on the page is HTML; a screenshot of the page would drag the bracket, the
// header and the scrollbars into the file. So the same three places are drawn again here
// at 1080x1350 - the size the club posts - with the photos fetched as bytes and clipped
// into circles. A photo that will not load falls back to initials, so the download never
// dead-ends and never produces an empty file.

export const FINAL_STANDINGS_CARD = { width: 1080, height: 1350 };

const GOLD = '#f3c144';
const INK = '#0d0b07';
const WHITE = '#f5f1e6';
const MUTED = '#c9bda1';
const FAINT = '#8c8577';
const FAMILY = 'Inter, "Helvetica Neue", Arial, sans-serif';

const initialsOf = (name) => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

// A photo has to be inside the canvas before it is drawn, or the canvas is tainted and the
// saved file comes out empty. So the bytes are fetched and decoded here, with a timeout.
const loadPhoto = (url, timeoutMs = 4000) => new Promise((resolve) => {
  if (!url) return resolve(null);
  let done = false;
  const finish = (value) => { if (!done) { done = true; resolve(value); } };
  const timer = setTimeout(() => finish(null), timeoutMs);
  fetch(url, { credentials: 'omit' })
    .then((response) => (response.ok ? response.blob() : null))
    .then((blob) => {
      if (!blob) return finish(null);
      const objectUrl = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => { clearTimeout(timer); URL.revokeObjectURL(objectUrl); finish(image); };
      image.onerror = () => { clearTimeout(timer); URL.revokeObjectURL(objectUrl); finish(null); };
      image.src = objectUrl;
    })
    .catch(() => { clearTimeout(timer); finish(null); });
});

// Shrink the type until the name fits the space it has, then draw it there.
const fitText = (ctx, text, { maxWidth, size, weight = 700, color = WHITE, x, y }) => {
  let fontSize = size;
  do {
    ctx.font = `${weight} ${fontSize}px ${FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    fontSize -= 2;
  } while (fontSize > 16);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  if (x !== undefined && y !== undefined) ctx.fillText(text, x, y);
  return fontSize;
};

const drawFace = (ctx, { photo, name, cx, cy, radius }) => {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#1b1710';
  ctx.fill();
  if (photo) {
    ctx.clip();
    const size = radius * 2;
    const scale = Math.max(size / photo.width, size / photo.height);
    const w = photo.width * scale;
    const h = photo.height * scale;
    ctx.drawImage(photo, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = GOLD;
    ctx.font = `700 ${Math.round(radius * 0.7)}px ${FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initialsOf(name), cx, cy + 2);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = photo ? 'rgba(243, 193, 68, 0.65)' : 'rgba(200, 190, 160, 0.3)';
  ctx.lineWidth = 6;
  ctx.setLineDash(photo ? [] : [14, 12]);
  ctx.stroke();
  ctx.setLineDash([]);
};

const crown = (ctx, cx, y, w) => {
  const h = w * 0.68;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, y + h);
  ctx.lineTo(cx + w / 2, y + h);
  ctx.lineTo(cx + w / 2 - w * 0.08, y);
  ctx.lineTo(cx + w * 0.2, y + h * 0.42);
  ctx.lineTo(cx, y - h * 0.18);
  ctx.lineTo(cx - w * 0.2, y + h * 0.42);
  ctx.lineTo(cx - w / 2 + w * 0.08, y);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.restore();
};

export const drawFinalStandingsCard = (ctx, data = {}) => {
  const { width, height } = FINAL_STANDINGS_CARD;
  const { tournamentName = '', chip = '', champion, second, third } = data;
  ctx.clearRect(0, 0, width, height);

  // Ground: the same near-black as the card, with the gold glow at the top.
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width / 2, -180, 60, width / 2, -180, 900);
  glow.addColorStop(0, 'rgba(243, 193, 68, 0.22)');
  glow.addColorStop(1, 'rgba(243, 193, 68, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Header.
  ctx.textAlign = 'left';
  ctx.fillStyle = FAINT;
  ctx.font = `800 26px ${FAMILY}`;
  ctx.fillText('FINAL STANDINGS', 72, 96);

  ctx.textAlign = 'right';
  ctx.fillStyle = MUTED;
  ctx.font = `700 24px ${FAMILY}`;
  ctx.fillText(String(chip).toUpperCase(), width - 72, 96);

  ctx.strokeStyle = 'rgba(243, 193, 68, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 124);
  ctx.lineTo(width - 72, 124);
  ctx.stroke();

  // Champion.
  const cx = width / 2;
  crown(ctx, cx, 210, 96);
  drawFace(ctx, { photo: champion?.photo, name: champion?.name, cx, cy: 420, radius: 150 });
  fitText(ctx, champion?.name || 'To be decided', {
    maxWidth: 820,
    size: 78,
    color: champion?.name ? WHITE : FAINT,
    x: cx,
    y: 628
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = champion?.name ? GOLD : FAINT;
  ctx.font = `700 34px ${FAMILY}`;
  ctx.fillText(champion?.sub || '', cx, 690);

  // Second and third, side by side.
  const panelW = 420;
  const panelH = 470;
  const gap = 44;
  const left = (width - panelW * 2 - gap) / 2;
  const top = 720;

  [second, third].forEach((place, index) => {
    const x = left + index * (panelW + gap);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, top, panelW, panelH, 28);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = FAINT;
    ctx.font = `800 26px ${FAMILY}`;
    ctx.fillText(index === 0 ? '2ND' : '3RD', x + panelW / 2, top + 60);

    drawFace(ctx, {
      photo: place?.photo,
      name: place?.name,
      cx: x + panelW / 2,
      cy: top + 190,
      radius: 86
    });

    fitText(ctx, place?.name || 'To be decided', {
      maxWidth: panelW - 60,
      size: 40,
      color: place?.name ? WHITE : FAINT,
      x: x + panelW / 2,
      y: top + 336
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = FAINT;
    ctx.font = `600 26px ${FAMILY}`;
    ctx.fillText(place?.sub || '', x + panelW / 2, top + 400);
  });

  // Foot.
  ctx.textAlign = 'center';
  ctx.fillStyle = FAINT;
  ctx.font = `600 26px ${FAMILY}`;
  ctx.fillText(String(tournamentName).trim() || 'Knockout', width / 2, height - 96);
  ctx.fillStyle = 'rgba(140, 133, 119, 0.75)';
  ctx.font = `500 22px ${FAMILY}`;
  ctx.fillText('Zewail City Chess Club', width / 2, height - 58);
};

// The download itself. Returns false if the browser refuses to produce a file, so the
// button can say so instead of doing nothing.
export const downloadFinalStandingsCard = async (data) => {
  const [championPhoto, secondPhoto, thirdPhoto] = await Promise.all([
    loadPhoto(data?.champion?.photoUrl),
    loadPhoto(data?.second?.photoUrl),
    loadPhoto(data?.third?.photoUrl)
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = FINAL_STANDINGS_CARD.width;
  canvas.height = FINAL_STANDINGS_CARD.height;
  const ctx = canvas.getContext('2d');
  drawFinalStandingsCard(ctx, {
    tournamentName: data?.tournamentName,
    chip: data?.chip,
    champion: { ...(data?.champion || {}), photo: championPhoto },
    second: { ...(data?.second || {}), photo: secondPhoto },
    third: { ...(data?.third || {}), photo: thirdPhoto }
  });
  const slug = String(data?.tournamentName || 'final-standings').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) return resolve(false);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slug}-final-standings.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return resolve(true);
    }, 'image/png');
  });
};
