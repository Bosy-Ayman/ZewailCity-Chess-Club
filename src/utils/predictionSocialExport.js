// Prediction results as a social post: the same dark black-and-gold sheet the table export uses,
// laid out to read on a phone instead of as a wide table.
//
// Two frames are offered, a square feed post and a story. Both are drawn at 1080 wide and every
// measurement is a fraction of that width, so the same code holds if the frame ever changes size.
// The cards carry the latest matches, newest first, and the footer says how many of the total are
// shown, so a long schedule never has to be squeezed to fit.

const CLUB_NAME = "ZEWAIL CITY CHESS CLUB";
const SITE = "zc-chess-club.vercel.app";
const GOLD = "#f3c144";
const INK = "#f3f0e8";
const MUTED = "#b7af9f";
const DIM = "#8e8677";
const CARD = "#16130d";
const CARD_EDGE = "rgba(243, 193, 68, 0.28)";

const FORMATS = {
  square: { width: 1080, height: 1080 },
  story: { width: 1080, height: 1920 }
};

const STATUS_COLORS = {
  correct: "#68d391",
  incorrect: "#fc8181",
  tie: GOLD,
  draw: GOLD,
  pending: MUTED,
  "no-pick": DIM,
  unscored: DIM
};

const loadImage = (src) => new Promise((resolve) => {
  const load = (source, attempt) => {
    const image = new Image();
    // Same-origin club photos load as they are; asking for CORS keeps a picture from any other host
    // from tainting the canvas, which would make the whole export throw.
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => {
      // One retry before giving up: a photo route that hiccups once must not cost the player
      // their face. A second failure hands back the default avatar.
      if (attempt === 0 && source !== "/Icons/unknown.png") { load(source, 1); return; }
      if (source === "/Icons/unknown.png") { resolve(null); return; }
      const fallback = new Image();
      fallback.onload = () => resolve(fallback);
      fallback.onerror = () => resolve(null);
      fallback.src = "/Icons/unknown.png";
    };
    image.src = source;
  };
  load(src, 0);
});

const roundedRect = (ctx, x, y, width, height, radius) => {
  const r = Math.min(radius, height / 2, width / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
};

const clipText = (ctx, text, maxWidth) => {
  let value = String(text || "");
  if (ctx.measureText(value).width <= maxWidth) return value;
  while (value.length > 1 && ctx.measureText(`${value}…`).width > maxWidth) {
    value = value.slice(0, -1);
  }
  return `${value.trim()}…`;
};

export const renderPredictionResultsSocialPng = async ({
  format = "square",
  rows = [],
  tournamentTitle = "Tournament",
  stats = {},
  resolveAvatar = () => "/Icons/unknown.png"
} = {}) => {
  const frame = FORMATS[format] || FORMATS.square;
  const { width, height } = frame;
  const unit = width / 1080;
  const story = format === "story";

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not prepare the prediction results image.");

  const pad = Math.round((story ? 64 : 56) * unit);
  const cardHeight = Math.round((story ? 164 : 120) * unit);
  const cardGap = Math.round((story ? 18 : 12) * unit);
  const roundLabelHeight = Math.round((story ? 48 : 42) * unit);
  const avatarSize = Math.round((story ? 58 : 46) * unit);
  const avatarRadius = avatarSize / 2;
  const footerTop = height - Math.round((story ? 100 : 118) * unit);
  const contentTop = Math.round((story ? 392 : 344) * unit);

  // Fill the frame from the bottom up with the most recent matches, counting the round label each
  // card needs so the block below never runs into the footer.
  const blockBottom = footerTop - Math.round((story ? 24 : 0) * unit);
  const available = blockBottom - contentTop;
  const chosen = [];
  let used = 0;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    const needsLabel = chosen.length === 0 || row.round !== chosen[0].round;
    const added = cardHeight + (chosen.length > 0 ? cardGap : 0) + (needsLabel ? roundLabelHeight : 0);
    if (used + added > available) break;
    chosen.unshift(row);
    used += added;
  }
  if (chosen.length === 0 && rows.length > 0) chosen.push(rows[rows.length - 1]);

  // Whatever height the chosen cards leave over is shared out between them, up to a limit, so a
  // story fills its frame instead of ending in a band of empty background.
  const spare = Math.max(0, available - used);
  const extraGap = chosen.length > 1
    ? Math.min(Math.round(26 * unit), spare / (chosen.length - 1))
    : 0;
  const cardStep = cardHeight + cardGap + extraGap;

  const names = Array.from(new Set(
    chosen.flatMap((row) => [row.white, row.black]).map((name) => String(name || "").trim()).filter(Boolean)
  ));
  const images = new Map();
  // A player the club has no picture for is not a fault; a picture that failed to load is. Keep
  // the two apart so the caller can say which happened.
  const withoutPhoto = [];
  const failedPhotos = [];
  await Promise.all(names.map(async (name) => {
    const source = resolveAvatar(name);
    const image = await loadImage(source);
    images.set(name, image);
    const hasPhotoOnFile = Boolean(source) && source !== "/Icons/unknown.png";
    if (!hasPhotoOnFile) { withoutPhoto.push(name); return; }
    if (!image || !image.width || image.src.endsWith("/Icons/unknown.png")) failedPhotos.push(name);
  }));

  // Backdrop, same as the table export: near-black, a gold glow at the top, a thin gold frame.
  ctx.fillStyle = "#100e0a";
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width / 2, 0, 10, width / 2, 0, Math.round(height * 0.55));
  glow.addColorStop(0, "rgba(243, 193, 68, 0.20)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, Math.round(height * 0.6));
  ctx.strokeStyle = "rgba(243, 193, 68, 0.55)";
  ctx.lineWidth = 2 * unit;
  ctx.strokeRect(22 * unit, 22 * unit, width - 44 * unit, height - 44 * unit);

  // Header
  ctx.textAlign = "left";
  ctx.fillStyle = GOLD;
  ctx.font = `700 ${Math.round(18 * unit)}px Arial, sans-serif`;
  ctx.fillText(CLUB_NAME, pad, Math.round((story ? 88 : 78) * unit));

  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round((story ? 68 : 60) * unit)}px Arial, sans-serif`;
  ctx.fillText("Prediction Results", pad, Math.round((story ? 178 : 158) * unit));

  ctx.fillStyle = MUTED;
  ctx.font = `${Math.round(24 * unit)}px Arial, sans-serif`;
  const titleLine = clipText(ctx, String(tournamentTitle || "Tournament"), width - pad * 2);
  ctx.fillText(titleLine, pad, Math.round((story ? 222 : 200) * unit));

  const chipX = pad;
  const chipY = Math.round((story ? 252 : 226) * unit);
  const chipW = Math.round(470 * unit);
  const chipH = Math.round(96 * unit);
  ctx.fillStyle = "rgba(243, 193, 68, 0.10)";
  roundedRect(ctx, chipX, chipY, chipW, chipH, 14 * unit);
  ctx.fill();
  ctx.strokeStyle = "rgba(243, 193, 68, 0.35)";
  ctx.lineWidth = 1.5 * unit;
  ctx.stroke();

  ctx.fillStyle = GOLD;
  ctx.font = `700 ${Math.round(40 * unit)}px Arial, sans-serif`;
  const accuracyText = stats.accuracy === null || stats.accuracy === undefined ? "—" : `${stats.accuracy}%`;
  ctx.fillText(accuracyText, chipX + 24 * unit, chipY + 44 * unit);
  ctx.fillStyle = "#d5cebf";
  ctx.font = `${Math.round(18 * unit)}px Arial, sans-serif`;
  ctx.fillText("crowd accuracy", chipX + 24 * unit, chipY + 74 * unit);
  ctx.fillStyle = MUTED;
  ctx.font = `${Math.round(16 * unit)}px Arial, sans-serif`;
  ctx.fillText(
    `${stats.correct || 0} of ${stats.scored || 0} decisive picks`,
    chipX + chipW - 24 * unit - ctx.measureText(`${stats.correct || 0} of ${stats.scored || 0} decisive picks`).width,
    chipY + 74 * unit
  );

  // Cards
  const cardX = pad;
  const cardW = width - pad * 2;
  // Whatever the cards leave over after the gaps are widened sits evenly above and below them, so
  // the block reads as centred between the header and the footer instead of hugging the footer.
  let y = contentTop + Math.round(Math.max(0, spare - (chosen.length - 1) * extraGap) / 2);
  let currentRound = null;
  const halfWidth = cardW / 2;

  const drawFace = (name, centerX, centerY) => {
    const image = images.get(String(name || "").trim());
    ctx.save();
    ctx.beginPath();
    ctx.arc(centerX, centerY, avatarRadius, 0, Math.PI * 2);
    ctx.fillStyle = "#2b2317";
    ctx.fill();
    if (image && image.width && image.height) {
      ctx.save();
      ctx.clip();
      const scale = Math.max(avatarSize / image.width, avatarSize / image.height);
      ctx.drawImage(image, centerX - (image.width * scale) / 2, centerY - (image.height * scale) / 2, image.width * scale, image.height * scale);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(centerX, centerY, avatarRadius, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(243, 193, 68, 0.85)";
    ctx.lineWidth = 2 * unit;
    ctx.stroke();
    ctx.restore();
  };

  chosen.forEach((row) => {
    if (row.round !== currentRound) {
      currentRound = row.round;
      ctx.fillStyle = GOLD;
      ctx.font = `700 ${Math.round(17 * unit)}px Arial, sans-serif`;
      ctx.fillText(`ROUND ${row.round}`, cardX, y + Math.round(24 * unit));
      y += roundLabelHeight;
    }

    ctx.fillStyle = CARD;
    roundedRect(ctx, cardX, y, cardW, cardHeight, 14 * unit);
    ctx.fill();
    ctx.strokeStyle = CARD_EDGE;
    ctx.lineWidth = 1.5 * unit;
    ctx.stroke();

    const rowOneY = y + Math.round(cardHeight * 0.42);
    const rowTwoY = y + cardHeight - Math.round(22 * unit);
    const faceOneX = cardX + 22 * unit + avatarRadius;
    const faceTwoX = cardX + halfWidth + 22 * unit + avatarRadius;
    const whiteNameX = faceOneX + avatarRadius + 12 * unit;
    const blackNameX = faceTwoX + avatarRadius + 12 * unit;
    const whiteNameMax = cardX + halfWidth - 10 * unit - whiteNameX;
    const blackNameMax = cardX + cardW - 18 * unit - blackNameX;

    drawFace(row.white, faceOneX, rowOneY);
    drawFace(row.black, faceTwoX, rowOneY);

    ctx.fillStyle = INK;
    ctx.font = `700 ${Math.round(21 * unit)}px Arial, sans-serif`;
    ctx.fillText(clipText(ctx, row.white, whiteNameMax), whiteNameX, rowOneY + 7 * unit);
    ctx.fillText(clipText(ctx, row.black, blackNameMax), blackNameX, rowOneY + 7 * unit);

    ctx.fillStyle = DIM;
    ctx.font = `700 ${Math.round(15 * unit)}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("VS", cardX + halfWidth, rowOneY + 6 * unit);
    ctx.textAlign = "left";

    const statusColor = STATUS_COLORS[row.comparisonType] || MUTED;
    const statusText = String(row.comparisonLabel || "").toUpperCase();
    ctx.font = `700 ${Math.round(14 * unit)}px Arial, sans-serif`;
    const statusWidth = ctx.measureText(statusText).width;
    const statusChipW = statusWidth + 26 * unit;
    const statusChipH = 28 * unit;
    const statusX = cardX + cardW - 18 * unit - statusChipW;
    const statusY = rowTwoY - statusChipH + 8 * unit;
    ctx.strokeStyle = statusColor;
    ctx.lineWidth = 1.5 * unit;
    roundedRect(ctx, statusX, statusY, statusChipW, statusChipH, statusChipH / 2);
    ctx.stroke();
    ctx.fillStyle = statusColor;
    ctx.fillText(statusText, statusX + 13 * unit, statusY + statusChipH - 9 * unit);

    ctx.fillStyle = MUTED;
    ctx.font = `${Math.round(17 * unit)}px Arial, sans-serif`;
    const pickLine = row.comparisonType === "pending"
      ? `Crowd pick: ${clipText(ctx, row.crowdPick, 320 * unit)}`
      : `${clipText(ctx, row.crowdPick, 300 * unit)}  →  ${clipText(ctx, row.actualResult, 300 * unit)}`;
    ctx.fillText(clipText(ctx, pickLine, statusX - cardX - 40 * unit), cardX + 22 * unit, rowTwoY);

    y += cardStep;
  });

  // Footer
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 1 * unit;
  ctx.beginPath();
  ctx.moveTo(pad, footerTop);
  ctx.lineTo(width - pad, footerTop);
  ctx.stroke();

  ctx.fillStyle = DIM;
  ctx.font = `${Math.round(16 * unit)}px Arial, sans-serif`;
  const shown = chosen.length;
  const total = rows.length;
  ctx.fillText(
    shown < total ? `Latest ${shown} of ${total} matches` : `${total} match${total === 1 ? "" : "es"}`,
    pad,
    footerTop + Math.round(36 * unit)
  );
  ctx.textAlign = "right";
  ctx.fillStyle = GOLD;
  ctx.fillText(SITE, width - pad, footerTop + Math.round(36 * unit));
  ctx.textAlign = "left";

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not generate the PNG file.");
  return { blob, width, height, shown, total, withoutPhoto, failedPhotos };
};

export default renderPredictionResultsSocialPng;
