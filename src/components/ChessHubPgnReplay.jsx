import { useMemo, useState, useEffect, useRef } from "react";
import { Chess } from "chess.js";
import { Chessboard } from "react-chessboard";
import "./ChessHub.css";

// Interactive replay of a club featured game: loads a PGN, steps move by move,
// supports keyboard arrows and a simple autoplay loop. Purely visual - no moves
// can be played from the board, so this can never corrupt a live game.
const ChessHubPgnReplay = ({ pgn, white, black, result, description, sourceUrl, compact = false, startAtEnd = false }) => {
  const moves = useMemo(() => {
    try {
      const replay = new Chess();
      replay.load_pgn(pgn || "", { sloppy: true });
      return replay.history({ verbose: true });
    } catch {
      try {
        const replay = new Chess();
        replay.loadPgn(pgn || "", { sloppy: true });
        return replay.history({ verbose: true });
      } catch {
        return [];
      }
    }
  }, [pgn]);

  const [ply, setPly] = useState(0); // 0 = starting position
  // The board is drawn at a pixel width, so it has to follow the column it sits in:
  // a fixed 420px board is wider than a phone and pushes the whole card off screen.
  const boardColRef = useRef(null);
  const maxBoard = compact ? 320 : 420;
  const [boardWidth, setBoardWidth] = useState(maxBoard);

  useEffect(() => {
    const node = boardColRef.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const measure = (width) => {
      if (!width) return;
      setBoardWidth(Math.max(200, Math.min(maxBoard, Math.floor(width))));
    };
    measure(node.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => measure(entries[0]?.contentRect?.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [maxBoard]);
  const [autoplay, setAutoplay] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    setPly(startAtEnd ? moves.length : 0);
    setAutoplay(false);
  }, [pgn, startAtEnd, moves.length]);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (autoplay && moves.length > 0) {
      timerRef.current = setInterval(() => {
        setPly((current) => {
          if (current >= moves.length) {
            setAutoplay(false);
            return current;
          }
          return current + 1;
        });
      }, 1100);
    }
    return () => clearInterval(timerRef.current);
  }, [autoplay, moves.length]);

  useEffect(() => {
    const handleKey = (event) => {
      if (event.key === "ArrowLeft") {
        setPly((p) => Math.max(0, p - 1));
        setAutoplay(false);
      } else if (event.key === "ArrowRight") {
        setPly((p) => Math.min(moves.length, p + 1));
        setAutoplay(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [moves.length]);

  const fen = useMemo(() => {
    // Rebuild the position reached after `ply` moves.
    if (moves.length === 0 || ply === 0) return "start";
    const board = new Chess();
    for (let i = 0; i < ply; i += 1) {
      try {
        board.move(moves[i].san, { sloppy: true });
      } catch {
        return "start";
      }
    }
    return board.fen();
  }, [moves, ply]);

  if (!pgn || moves.length === 0) {
    return <div className="chub-replay-empty">Could not replay this game - the PGN looks empty.</div>;
  }

  const movePairs = [];
  for (let i = 0; i < moves.length; i += 2) {
    movePairs.push({
      number: Math.floor(i / 2) + 1,
      white: moves[i],
      black: moves[i + 1] || null,
      whitePly: i + 1,
      blackPly: i + 2
    });
  }

  return (
    <div className={`chub-replay ${compact ? "compact" : ""}`}>
      <div className="chub-replay-board-col" ref={boardColRef}>
        <Chessboard
          position={fen}
          boardOrientation="white"
          arePiecesDraggable={false}
          boardWidth={boardWidth}
        />
      </div>
      <div className="chub-replay-side-col">
        <div className="chub-replay-players">
          <span className="chub-replay-player">♔ {white || "White"}</span>
          <span className="chub-replay-vs">vs</span>
          <span className="chub-replay-player">{black || "Black"} ♚</span>
          {result && result.trim() !== "*" && <span className="chub-replay-result">{result.replace("1/2-1/2", "½–½").replace("1-0", "1–0").replace("0-1", "0–1")}</span>}
        </div>

        {description && <p className="chub-replay-description">{description}</p>}

        <div className="chub-replay-controls">
          <button type="button" aria-label="First move" onClick={() => { setPly(0); setAutoplay(false); }} disabled={ply === 0}>⏮</button>
          <button type="button" aria-label="Previous move" onClick={() => { setPly((p) => Math.max(0, p - 1)); setAutoplay(false); }} disabled={ply === 0}>◀</button>
          <button
            type="button"
            className={`chub-replay-play ${autoplay ? "playing" : ""}`}
            onClick={() => setAutoplay((a) => !a)}
            disabled={ply >= moves.length && !autoplay}
          >
            {autoplay ? "⏸" : "▶"}
          </button>
          <button type="button" aria-label="Next move" onClick={() => { setPly((p) => Math.min(moves.length, p + 1)); setAutoplay(false); }} disabled={ply >= moves.length}>▶</button>
          <button type="button" aria-label="Last move" onClick={() => { setPly(moves.length); setAutoplay(false); }} disabled={ply >= moves.length}>⏭</button>
          <span className="chub-replay-counter">{ply}/{moves.length}</span>
        </div>

        <div className="chub-replay-moves" role="list">
          {movePairs.map((pair) => (
            <span key={pair.number} className="chub-replay-pair">
              <span className="chub-replay-move-number">{pair.number}.</span>
              <button
                type="button"
                className={`chub-replay-move ${ply === pair.whitePly ? "current" : ""} ${ply > pair.whitePly ? "past" : ""}`}
                onClick={() => { setPly(pair.whitePly); setAutoplay(false); }}
              >
                {pair.white.san}
              </button>
              {pair.black && (
                <button
                  type="button"
                  className={`chub-replay-move ${ply === pair.blackPly ? "current" : ""} ${ply > pair.blackPly ? "past" : ""}`}
                  onClick={() => { setPly(pair.blackPly); setAutoplay(false); }}
                >
                  {pair.black.san}
                </button>
              )}
            </span>
          ))}
        </div>

        {sourceUrl && (
          <a className="chub-replay-source" href={sourceUrl} target="_blank" rel="noopener noreferrer">
            View game on Chess.com ↗
          </a>
        )}
      </div>
    </div>
  );
};

export default ChessHubPgnReplay;
