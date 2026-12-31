// What a stored knockout result means for the two sides.
//
// The bracket stores a score, not a single game: the club's two-game match (2-0, 1.5-0.5,
// 0-2, 1-1 settled by Armageddon) and a final played as a longer series (3-1, 3-2). One
// reader, so a score means the same thing in the bracket, the match table and the standings.
//
// The two numbers are games won by the match's first-listed player, then its second. The
// slots are stored as white/black, but a knockout swaps colours every game, so the score is
// read as a game count per player, not as a colour.

export const KNOCKOUT_SCORE = /^(\d+(?:[.,]\d+)?)\s*[-\u2013]\s*(\d+(?:[.,]\d+)?)$/;

// { white, black } - which side the result decided - or null for anything undecided,
// level, or not a score at all.
export const knockoutScore = (result) => {
  const r = String(result || "").toLowerCase().trim();
  if (!r || r === "pending") return null;
  // Armageddon settles a level series, so it is read before the numbers: "1-1 (Armageddon:
  // White Wins)" is a win for White, not a draw.
  if (r.includes("armageddon")) {
    if (r.includes("white wins") || r.includes("white won")) return { white: true, black: false };
    if (r.includes("black wins") || r.includes("black won")) return { white: false, black: true };
    return null;
  }
  if (r.includes("white wins") || r.includes("white won")) return { white: true, black: false };
  if (r.includes("black wins") || r.includes("black won")) return { white: false, black: true };
  if (r === "1-0f" || r === "1 - 0f") return { white: true, black: false };
  if (r === "0-1f" || r === "0 - 1f") return { white: false, black: true };
  const match = r.match(KNOCKOUT_SCORE);
  if (!match) return null;
  const whitePoints = Number(match[1].replace(",", "."));
  const blackPoints = Number(match[2].replace(",", "."));
  if (!Number.isFinite(whitePoints) || !Number.isFinite(blackPoints) || whitePoints === blackPoints) return null;
  return whitePoints > blackPoints ? { white: true, black: false } : { white: false, black: true };
};

export const isWhiteWinner = (result) => Boolean(knockoutScore(result)?.white);
export const isBlackWinner = (result) => Boolean(knockoutScore(result)?.black);

// The two numbers in a stored score, for display, or null when the result is not a score.
export const scoreParts = (result) => {
  const match = String(result || "").trim().match(KNOCKOUT_SCORE);
  return match ? { white: match[1], black: match[2] } : null;
};
