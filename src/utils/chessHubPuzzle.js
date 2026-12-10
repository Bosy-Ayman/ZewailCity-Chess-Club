// The weekly puzzle, built from a game the club already stored.
//
// There is no chess engine here, so this deliberately does not claim to know the best
// move. It takes a real game, stops one move before the game ended, and asks for the
// move that actually finished it. When that last move was checkmate the answer is a
// fact (mate is mate); when the game ended any other way the answer is only "the move
// the game ended on", and the interface says exactly that.

const RESULT_TOKENS = ["1-0", "0-1", "1/2-1/2", "*"];

// Move text with comments, variations and move numbers removed, leaving bare SAN moves.
export const parsePgnMoves = (pgn) => {
  const text = String(pgn || "");
  const movetext = text.includes("\n\n") ? text.slice(text.indexOf("\n\n") + 2) : text;
  const cleaned = movetext
    .replace(/\{[^}]*\}/g, " ")
    .replace(/;[^\n]*/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\d+\.(\.\.)?/g, " ");
  return cleaned
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token && !RESULT_TOKENS.includes(token) && !token.startsWith("$"));
};

const pgnHeaders = (game) => {
  const date = game.startsAt ? new Date(game.startsAt) : null;
  const datePart = date && !Number.isNaN(date.getTime())
    ? `${date.getUTCFullYear()}.${String(date.getUTCMonth() + 1).padStart(2, "0")}.${String(date.getUTCDate()).padStart(2, "0")}`
    : "????.??.??";
  return [
    `[Event "${(game.tournamentName || "ZC Chess Club").replace(/"/g, "'")}"]`,
    `[Site "Chess.com"]`,
    `[Date "${datePart}"]`,
    `[White "${(game.white || "").replace(/"/g, "'")}"]`,
    `[Black "${(game.black || "").replace(/"/g, "'")}"]`,
    `[Result "${game.result || "*"}"]`
  ].join("\n");
};

// A PGN holding every move but the last one, so a board can show the position the
// player was facing.
const pgnWithoutLastMove = (game, moves) => {
  const kept = moves.slice(0, -1);
  const parts = [];
  kept.forEach((move, index) => {
    if (index % 2 === 0) parts.push(`${index / 2 + 1}.`);
    parts.push(move);
  });
  return `${pgnHeaders(game)}\n\n${parts.join(" ")} *`;
};

export const isoWeekKey = (at = new Date()) => {
  const date = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
};

const weekIndex = (weekKey, length) => {
  let hash = 0;
  for (let i = 0; i < weekKey.length; i += 1) {
    hash = (hash * 31 + weekKey.charCodeAt(i)) % 100000;
  }
  return length ? hash % length : 0;
};

// Games good enough to ask about: a stored PGN with at least two moves. Checkmate
// endings are preferred because there the answer is verifiable; anything else is only
// used when no mate-ending game exists, and is labelled differently.
export const eligiblePuzzleGames = (games) =>
  (games || []).filter((game) => parsePgnMoves(game && game.pgn).length >= 2);

export const buildWeeklyPuzzle = (games, weekKey = isoWeekKey()) => {
  const eligible = eligiblePuzzleGames(games);
  if (!eligible.length) return null;
  const mates = eligible.filter((game) => /#$/.test(parsePgnMoves(game.pgn).slice(-1)[0] || ""));
  const pool = mates.length ? mates : eligible;
  const game = pool[weekIndex(weekKey, pool.length)];
  const moves = parsePgnMoves(game.pgn);
  const answer = moves[moves.length - 1];
  // The answer is the move that was removed, so the side to move in the shown
  // position is whichever side played it: odd count means White played last.
  const sideToMove = moves.length % 2 === 1 ? "White" : "Black";
  return {
    weekKey,
    poolSize: pool.length,
    gameCount: eligible.length,
    isMate: /#$/.test(answer),
    answer,
    sideToMove,
    pgn: pgnWithoutLastMove(game, moves),
    white: game.white || "White",
    black: game.black || "Black",
    result: game.result || "*",
    tournamentName: game.tournamentName || "",
    startsAt: game.startsAt || null,
    // Plies, and the full move number a person would count (1.e4 e5 = move 1).
    moveCount: moves.length,
    moveNumber: Math.ceil(moves.length / 2)
  };
};
