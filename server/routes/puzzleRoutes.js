// Puzzle arena routes. This module owns the puzzle challenge: the public reads, the player
// loop (start, move, hint, answer, score), the trainer writes, and the certificate dispatch.
// Lifted out of server.js with no behaviour change: same paths, same gates, same response
// shapes, and the same rule that answers never leave the server before an attempt ends.

const mongoose = require('mongoose');
const { applyPuzzleImageUrl, decodeInlineImage } = require('../tournamentResponse');
const { publicPuzzleView, evaluateAnswer, resolvePuzzleMove, pointsForSolve } = require('../puzzleAnswers');
const { sanitizePublicPersonalData } = require('../publicUser');
const { validateEmailAddress } = require('../emailDelivery');

function registerPuzzleRoutes(app, deps) {
  const {
  PuzzleTournament, User, requireCapability, getVerifiedRequestUser, userHasCapability,
  parseTournamentDateTime, broadcastWinnerNotification, checkAndAutoBroadcastPuzzleTournaments
  } = deps;
  // POST: create a new puzzle tournament
  app.post('/api/puzzle-tournaments', requireCapability('puzzle.create'), async (req, res) => {
    try {
      const { title, startDate, startTime, endDate, endTime, timeLimit, puzzles } = req.body;
      if (!title || !startDate || !puzzles || puzzles.length === 0) {
        return res.status(400).json({ error: 'Title, startDate, and at least one puzzle are required' });
      }

      const newTournament = new PuzzleTournament({
        title,
        startDate,
        startTime: startTime || "",
        endDate: endDate || "",
        endTime: endTime || "",
        timeLimit: timeLimit || 60,
        puzzles,
        leaderboard: []
      });

      const saved = await newTournament.save();
      checkAndAutoBroadcastPuzzleTournaments().catch(err => console.warn('[Auto-Broadcast on create error]:', err.message));
      res.status(201).json({ message: 'Puzzle tournament created successfully!', data: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to create puzzle tournament' });
    }
  });

  // Every response that hands a puzzle tournament to a browser goes through this. The answers
  // are staff-only: the board plays against the server, so a player never needs the line to make
  // a move, and a member's replay reads the line from the response that ends their attempt.
  const annotatePuzzleTournamentForViewer = (tournament, viewerEmail, { staff = false } = {}) => {
    const source = typeof tournament?.toObject === 'function' ? tournament.toObject() : (tournament || {});
    const safe = sanitizePublicPersonalData(source);
    const norm = String(viewerEmail || '').trim().toLowerCase();
    if (Array.isArray(safe.puzzles)) {
      safe.puzzles = safe.puzzles.map((puzzle) => publicPuzzleView(puzzle, { includeAnswers: staff }));
    }
    if (!norm) return safe;
    const rawParticipants = Array.isArray(source.participants) ? source.participants : [];
    const rawLeaderboard = Array.isArray(source.leaderboard) ? source.leaderboard : [];
    const inParticipants = rawParticipants.some((p) => p?.email && String(p.email).trim().toLowerCase() === norm);
    const myLeaderboardEntry = rawLeaderboard.find((e) => e?.email && String(e.email).trim().toLowerCase() === norm);
    safe.viewerHasJoined = Boolean(inParticipants || myLeaderboardEntry);
    safe.viewerInProgress = Boolean(myLeaderboardEntry && myLeaderboardEntry.completed === false);
    safe.viewerHasCompleted = Boolean(myLeaderboardEntry && myLeaderboardEntry.completed !== false);
    if (Array.isArray(safe.participants)) {
      safe.participants = safe.participants.map((p, idx) => ({
        ...p,
        isSelf: Boolean(rawParticipants[idx]?.email && String(rawParticipants[idx].email).trim().toLowerCase() === norm)
      }));
    }
    if (Array.isArray(safe.leaderboard)) {
      safe.leaderboard = safe.leaderboard.map((e, idx) => ({
        ...e,
        isSelf: Boolean(rawLeaderboard[idx]?.email && String(rawLeaderboard[idx].email).trim().toLowerCase() === norm)
      }));
    }
    return safe;
  };

  // The solution lines in the shape the replay needs. They ride only the response that ends an
  // attempt, never a read a player could make before or during it.
  const puzzleSolutionLines = (tournament) => {
    const source = typeof tournament?.toObject === 'function' ? tournament.toObject() : (tournament || {});
    const puzzles = Array.isArray(source.puzzles) ? source.puzzles : [];
    return puzzles
      .map((puzzle) => ({
        puzzleId: String(puzzle?._id || ''),
        correctMoves: Array.isArray(puzzle?.correctMoves) ? puzzle.correctMoves.map((m) => String(m || '').toLowerCase()) : []
      }))
      .filter((row) => row.puzzleId && row.correctMoves.length);
  };

  // GET: fetch all puzzle tournaments
  app.get('/api/puzzle-tournaments', async (req, res) => {
    try {
      const viewer = await getVerifiedRequestUser(req).catch(() => null);
      const viewerEmail = viewer?.email ? String(viewer.email).trim().toLowerCase() : '';
      const viewerIsStaff = Boolean(viewer) && userHasCapability(viewer, 'puzzle.view');
      const tournaments = await PuzzleTournament.find().sort({ createdAt: -1 }).lean();
      res.set('Cache-Control', viewerEmail ? 'private, no-store' : 'public, max-age=30, stale-while-revalidate=60')
        .json(tournaments.map((t) => applyPuzzleImageUrl(annotatePuzzleTournamentForViewer(t, viewerEmail, { staff: viewerIsStaff }))));
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch puzzle tournaments' });
    }
  });

  // The puzzle tournament picture, once, cached for a year. Same fallback as the tournament
  // image: a record still holding the base64 inline is decoded here, so nothing had to be
  // migrated and nothing renders blank.
  app.get('/api/puzzle-tournaments/:id/image', async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) return res.status(400).end();
      const tournament = await PuzzleTournament.findById(req.params.id).select('image').lean();
      const image = tournament && typeof tournament.image === 'string' ? tournament.image : '';
      if (!image) return res.status(404).json({ error: 'No image for this puzzle tournament' });
      const decoded = decodeInlineImage(image);
      if (!decoded) return res.redirect(302, image);
      res.set('Content-Type', decoded.mime);
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(decoded.buffer);
    } catch (error) {
      console.error('[GET /api/puzzle-tournaments/:id/image] Error:', error.message);
      return res.status(500).json({ error: 'Failed to load puzzle tournament image' });
    }
  });

  // GET: fetch a single puzzle tournament
  app.get('/api/puzzle-tournaments/:id', async (req, res) => {
    try {
      const viewer = await getVerifiedRequestUser(req).catch(() => null);
      const viewerEmail = viewer?.email ? String(viewer.email).trim().toLowerCase() : '';
      const viewerIsStaff = Boolean(viewer) && userHasCapability(viewer, 'puzzle.view');
      const tournament = await PuzzleTournament.findById(req.params.id).lean();
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      res.set('Cache-Control', viewerEmail ? 'private, no-store' : 'public, max-age=30, stale-while-revalidate=60')
        .json(applyPuzzleImageUrl(annotatePuzzleTournamentForViewer(tournament, viewerEmail, { staff: viewerIsStaff })));
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch tournament' });
    }
  });

  // POST: register a tactician before a puzzle tournament starts
  app.post('/api/puzzle-tournaments/:id/register', async (req, res) => {
    try {
      const { name, email } = req.body;
      if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
      const emailCheck = validateEmailAddress(email);
      if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });

      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const now = new Date();
      const startAt = parseTournamentDateTime(tournament.startDate, tournament.startTime, false);
      const endAt = parseTournamentDateTime(tournament.endDate, tournament.endTime, true);
      if (startAt && now >= startAt) return res.status(403).json({ error: 'Registration is closed because this challenge has started.' });
      if (endAt && now > endAt) return res.status(403).json({ error: 'This challenge is closed.' });

      const normalizedEmail = emailCheck.email;
      const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail}$`, 'i') }, { name: 1 });
      const displayName = (name && name.trim() && name.trim() !== 'ZC Chess Club')
        ? name.trim()
        : (registeredUser?.name?.trim() || (name && name.trim()) || normalizedEmail.split('@')[0] || 'Tactician');
      tournament.participants = tournament.participants || [];
      if (!tournament.participants.some((participant) => participant.email.toLowerCase() === normalizedEmail)) {
        tournament.participants.push({ name: displayName, email: normalizedEmail });
        await tournament.save();
      }

      res.json({ message: 'Registered successfully!', data: annotatePuzzleTournamentForViewer(tournament, normalizedEmail) });
    } catch (error) {
      res.status(500).json({ error: 'Failed to register for tournament' });
    }
  });

  // POST: record that a player has initiated their 1 single challenge attempt
  app.post('/api/puzzle-tournaments/:id/start-attempt', async (req, res) => {
    try {
      const { name, email } = req.body;
      if (!email) return res.status(400).json({ error: 'Email is required' });

      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const normalizedEmail = email.trim().toLowerCase();
      tournament.participants = tournament.participants || [];

      const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail}$`, 'i') }, { name: 1 });
      const displayName = (name && name.trim() && name.trim() !== 'ZC Chess Club')
        ? name.trim()
        : (registeredUser?.name?.trim() || (name && name.trim()) || normalizedEmail.split('@')[0] || 'Tactician');

      if (!tournament.participants.some(p => p.email && p.email.trim().toLowerCase() === normalizedEmail)) {
        tournament.participants.push({ name: displayName, email: normalizedEmail, registeredAt: new Date() });
      }

      tournament.leaderboard = tournament.leaderboard || [];
      if (!tournament.leaderboard.some(entry => entry.email && entry.email.trim().toLowerCase() === normalizedEmail)) {
        tournament.leaderboard.push({
          name: displayName,
          email: normalizedEmail,
          score: 0,
          solvedCount: 0,
          progress: 0,
          completed: false
        });
      }

      const saved = await tournament.save();
      res.json({ message: 'Attempt logged.', data: annotatePuzzleTournamentForViewer(saved, normalizedEmail) });
    } catch (error) {
      res.status(500).json({ error: 'Failed to record attempt start' });
    }
  });

  // DELETE: admin removes a registered tactician from a puzzle tournament
  app.delete('/api/puzzle-tournaments/:id/participants/:email', requireCapability('puzzle.manage'), async (req, res) => {
    try {
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const identifier = decodeURIComponent(req.params.email || '').trim().toLowerCase();
      const matchesIdentifier = (doc) => {
        if (!doc) return false;
        if (doc._id && String(doc._id).toLowerCase() === identifier) return true;
        if (doc.email && String(doc.email).trim().toLowerCase() === identifier) return true;
        if (doc.name && String(doc.name).trim().toLowerCase() === identifier) return true;
        return false;
      };
      const originalParticipantCount = (tournament.participants || []).length;
      const originalLeaderboardCount = (tournament.leaderboard || []).length;
      tournament.participants = (tournament.participants || []).filter(
        (participant) => !matchesIdentifier(participant)
      );
      tournament.leaderboard = (tournament.leaderboard || []).filter(
        (entry) => !matchesIdentifier(entry)
      );
      if (tournament.participants.length === originalParticipantCount && tournament.leaderboard.length === originalLeaderboardCount) {
        return res.status(404).json({ error: 'Player is not registered or scored in this tournament' });
      }

      const saved = await tournament.save();
      res.json({ message: 'Player removed successfully!', data: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to remove participant' });
    }
  });

  // PUT: update an entire puzzle tournament (dates, times, puzzles, etc.)
  app.put('/api/puzzle-tournaments/:id', requireCapability('puzzle.edit'), async (req, res) => {
    try {
      const { title, startDate, startTime, endDate, endTime, timeLimit, image, puzzles } = req.body;
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      if (title !== undefined) tournament.title = title;
      if (startDate !== undefined) tournament.startDate = startDate;
      if (startTime !== undefined) tournament.startTime = startTime;
      if (endDate !== undefined) tournament.endDate = endDate;
      if (endTime !== undefined) tournament.endTime = endTime;
      if (timeLimit !== undefined) tournament.timeLimit = timeLimit;
      if (image !== undefined) tournament.image = image;
      if (puzzles !== undefined) tournament.puzzles = puzzles;

      const saved = await tournament.save();
      checkAndAutoBroadcastPuzzleTournaments().catch(err => console.warn('[Auto-Broadcast on update error]:', err.message));
      res.json({ message: 'Puzzle tournament updated successfully!', data: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update puzzle tournament' });
    }
  });

  // DELETE: delete a puzzle tournament
  app.delete('/api/puzzle-tournaments/:id', requireCapability('puzzle.manage'), async (req, res) => {
    try {
      const deleted = await PuzzleTournament.findByIdAndDelete(req.params.id);
      if (!deleted) return res.status(404).json({ error: 'Tournament not found' });
      res.json({ message: 'Puzzle tournament deleted successfully!' });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete tournament' });
    }
  });

  // POST: add a puzzle to an existing tournament
  app.post('/api/puzzle-tournaments/:id/puzzles', requireCapability('puzzle.edit'), async (req, res) => {
    try {
      const { initialFen, mateIn, correctMoves, description, timeLimit } = req.body;
      if (!initialFen || !correctMoves || correctMoves.length === 0) {
        return res.status(400).json({ error: 'initialFen and correctMoves are required' });
      }

      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      tournament.puzzles.push({
        initialFen,
        mateIn: mateIn !== undefined ? mateIn : 1,
        correctMoves,
        description: description || "",
        timeLimit: timeLimit !== undefined && timeLimit !== null && timeLimit !== "" ? Number(timeLimit) : null
      });

      const saved = await tournament.save();
      res.status(201).json({ message: 'Puzzle added successfully!', data: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add puzzle' });
    }
  });

  // Records one solved puzzle for a player and returns the numbers that follow from it.
  // Both answer routes go through here, so a solve is counted once and the same way.
  const recordPuzzleSolve = async (tournament, puzzle, email, { timeRemaining, hintUsed } = {}) => {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    tournament.leaderboard = tournament.leaderboard || [];
    let entry = tournament.leaderboard.find((row) => row.email && row.email.trim().toLowerCase() === normalizedEmail);
    if (!entry) {
      const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }, { name: 1 });
      entry = {
        name: registeredUser?.name?.trim() || normalizedEmail.split('@')[0] || 'Tactician',
        email: normalizedEmail,
        score: 0,
        solvedCount: 0,
        progress: 0,
        completed: false,
        solvedPuzzles: []
      };
      tournament.leaderboard.push(entry);
    }
    entry.solvedPuzzles = entry.solvedPuzzles || [];
    if (entry.solvedPuzzles.some((row) => String(row.puzzleId) === String(puzzle._id))) {
      return { alreadySolved: true, score: entry.score, solvedCount: entry.solvedCount };
    }
    const points = pointsForSolve({ timeRemaining, hintUsed: Boolean(hintUsed) });
    entry.solvedPuzzles.push({ puzzleId: String(puzzle._id), points, solvedAt: new Date() });
    entry.score = entry.solvedPuzzles.reduce((sum, row) => sum + (Number(row.points) || 0), 0);
    entry.solvedCount = entry.solvedPuzzles.length;
    entry.progress = Math.max(Number(entry.progress) || 0, entry.solvedCount);
    await tournament.save();
    return { points, score: entry.score, solvedCount: entry.solvedCount };
  };

  // POST: the square to look at for the next player move. It names a piece, not the move.
  app.post('/api/puzzle-tournaments/:id/puzzles/:puzzleId/hint', async (req, res) => {
    try {
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      const puzzle = (tournament.puzzles || []).find((p) => String(p._id) === String(req.params.puzzleId));
      if (!puzzle) return res.status(404).json({ error: 'Puzzle not found' });
      const ply = Number(req.body?.ply);
      const line = Array.isArray(puzzle.correctMoves) ? puzzle.correctMoves : [];
      const next = Number.isInteger(ply) && ply >= 0 && ply < line.length ? String(line[ply]) : '';
      if (!next || next.length < 4) return res.json({ fromSquare: null });
      return res.json({ fromSquare: next.slice(0, 2) });
    } catch (error) {
      console.error('Puzzle hint error:', error.message);
      return res.status(500).json({ error: 'Failed to get a hint.' });
    }
  });

  // POST: one player move, so the board never has to hold the rest of the line.
  // Returns the opponent's reply only, and the score when the move finishes the puzzle.
  app.post('/api/puzzle-tournaments/:id/puzzles/:puzzleId/move', async (req, res) => {
    try {
      const { email, from, to, promotion, ply, timeRemaining, hintUsed } = req.body || {};
      if (!email) return res.status(400).json({ error: 'An email is required to play.' });
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
      const puzzle = (tournament.puzzles || []).find((p) => String(p._id) === String(req.params.puzzleId));
      if (!puzzle) return res.status(404).json({ error: 'Puzzle not found' });

      const step = resolvePuzzleMove(puzzle.correctMoves, { from, to, promotion, ply });
      if (!step.correct) return res.json({ correct: false, reason: step.reason });

      if (!step.done) return res.json({ correct: true, opponentMove: step.opponentMove, done: false });

      const scored = await recordPuzzleSolve(tournament, puzzle, email, { timeRemaining, hintUsed });
      return res.json({ correct: true, opponentMove: null, done: true, ...scored });
    } catch (error) {
      console.error('Puzzle move error:', error.message);
      return res.status(500).json({ error: 'Failed to check the move.' });
    }
  });

  // POST: a player's line for one puzzle, checked and scored on the server.
  // The client used to compare against correctMoves it held itself and then post its own
  // score; this is the same rule with the answers and the arithmetic out of reach.
  app.post('/api/puzzle-tournaments/:id/puzzles/:puzzleId/answer', async (req, res) => {
    try {
      const { email, moves, timeRemaining, hintUsed } = req.body || {};
      if (!email) return res.status(400).json({ error: 'An email is required to submit an answer.' });

      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const puzzle = (tournament.puzzles || []).find((p) => String(p._id) === String(req.params.puzzleId));
      if (!puzzle) return res.status(404).json({ error: 'Puzzle not found' });

      const normalizedEmail = String(email).trim().toLowerCase();
      tournament.leaderboard = tournament.leaderboard || [];
      let entry = tournament.leaderboard.find((row) => row.email && row.email.trim().toLowerCase() === normalizedEmail);
      if (!entry) {
        const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }, { name: 1 });
        entry = {
          name: registeredUser?.name?.trim() || normalizedEmail.split('@')[0] || 'Tactician',
          email: normalizedEmail,
          score: 0,
          solvedCount: 0,
          progress: 0,
          completed: false,
          solvedPuzzles: []
        };
        tournament.leaderboard.push(entry);
      }
      entry.solvedPuzzles = entry.solvedPuzzles || [];

      const verdict = evaluateAnswer(puzzle.correctMoves, moves);
      if (!verdict.correct) {
        return res.json({ correct: false, reason: verdict.reason, at: verdict.at });
      }

      const already = entry.solvedPuzzles.some((row) => String(row.puzzleId) === String(puzzle._id));
      if (already) {
        return res.json({ correct: true, alreadySolved: true, score: entry.score, solvedCount: entry.solvedCount });
      }

      const points = pointsForSolve({ timeRemaining, hintUsed: Boolean(hintUsed) });
      entry.solvedPuzzles.push({ puzzleId: String(puzzle._id), points, solvedAt: new Date() });
      entry.score = entry.solvedPuzzles.reduce((sum, row) => sum + (Number(row.points) || 0), 0);
      entry.solvedCount = entry.solvedPuzzles.length;
      entry.progress = Math.max(Number(entry.progress) || 0, entry.solvedCount);
      await tournament.save();

      return res.json({ correct: true, points, score: entry.score, solvedCount: entry.solvedCount });
    } catch (error) {
      console.error('Puzzle answer error:', error.message);
      return res.status(500).json({ error: 'Failed to record the answer.' });
    }
  });

  // DELETE: remove a puzzle from a tournament by puzzle index or id
  app.delete('/api/puzzle-tournaments/:id/puzzles/:puzzleIdOrIndex', requireCapability('puzzle.edit'), async (req, res) => {
    try {
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const param = req.params.puzzleIdOrIndex;
      if (!isNaN(param)) {
        const idx = parseInt(param, 10);
        if (idx >= 0 && idx < tournament.puzzles.length) {
          tournament.puzzles.splice(idx, 1);
        } else {
          return res.status(400).json({ error: 'Invalid puzzle index' });
        }
      } else {
        tournament.puzzles = tournament.puzzles.filter(p => p._id && p._id.toString() !== param);
      }

      const saved = await tournament.save();
      res.json({ message: 'Puzzle removed successfully!', data: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete puzzle' });
    }
  });

  // POST: submit a score and update the leaderboard
  app.post('/api/puzzle-tournaments/:id/submit-score', async (req, res) => {
    try {
      let { name, email, score, solvedCount, progress, completed } = req.body;
      if (!email && req.headers['x-user-email']) email = req.headers['x-user-email'];
      if (!email && req.headers['x-admin-email']) email = req.headers['x-admin-email'];

      if (!email || score === undefined || solvedCount === undefined) {
        return res.status(400).json({ error: 'Valid email, score, and solvedCount are required to submit scores.' });
      }

      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

      const now = new Date();
      const startAt = parseTournamentDateTime(tournament.startDate, tournament.startTime, false);
      const endAt = parseTournamentDateTime(tournament.endDate, tournament.endTime, true);

      // NOTE: We do NOT block score submission based on start time — the client enforces
      // timing. A hard 403 here causes silent score loss when clocks are slightly off.
      if (endAt && now > endAt) {
        // If challenge has concluded, still allow recording score within grace period
        const gracePeriodMs = 1000 * 60 * 60 * 24; // 24h grace
        if (now.getTime() - endAt.getTime() > gracePeriodMs) {
          return res.json({ message: 'This challenge is closed.', data: annotatePuzzleTournamentForViewer(tournament, email) });
        }
      }

      const normalizedEmail = email.trim().toLowerCase();
      const registeredUser = await User.findOne({ email: new RegExp(`^${normalizedEmail}$`, 'i') }, { name: 1 });
      const displayName = (name && name.trim() && name.trim() !== 'ZC Chess Club')
        ? name.trim()
        : (registeredUser?.name?.trim() || (name && name.trim()) || normalizedEmail.split('@')[0] || 'Tactician');

      tournament.leaderboard = tournament.leaderboard || [];
      tournament.participants = tournament.participants || [];
      const isCompleted = completed !== false;
      const requestedProgress = Number(progress);
      const progressValue = Number.isFinite(requestedProgress)
        ? Math.max(0, Math.min(tournament.puzzles.length, Math.floor(requestedProgress)))
        : (isCompleted ? tournament.puzzles.length : Math.min(Number(solvedCount) || 0, tournament.puzzles.length));

      // Ensure player is also listed in participants roster
      if (!tournament.participants.some(p => p.email && p.email.trim().toLowerCase() === normalizedEmail)) {
        tournament.participants.push({ name: displayName, email: normalizedEmail, registeredAt: new Date() });
      }

      const existingIndex = tournament.leaderboard.findIndex(entry => entry.email && entry.email.trim().toLowerCase() === normalizedEmail);
      if (existingIndex !== -1) {
        const existingEntry = tournament.leaderboard[existingIndex];
        if (!(existingEntry.completed !== false && !isCompleted)) {
          existingEntry.name = displayName;
          // Solved puzzles validated by the server are the only source of a score once any
          // exist; a number posted in the body cannot raise it.
          const serverScored = Array.isArray(existingEntry.solvedPuzzles) && existingEntry.solvedPuzzles.length > 0;
          existingEntry.score = serverScored
            ? existingEntry.solvedPuzzles.reduce((sum, row) => sum + (Number(row.points) || 0), 0)
            : Math.max(0, Number(score) || 0);
          existingEntry.solvedCount = serverScored
            ? existingEntry.solvedPuzzles.length
            : Math.max(0, Number(solvedCount) || 0);
          existingEntry.progress = Math.max(Number(existingEntry.progress) || 0, progressValue);
          existingEntry.completed = existingEntry.completed !== false || isCompleted;
        }
      } else {
        tournament.leaderboard.push({
          name: displayName,
          email: normalizedEmail,
          score: Math.max(0, Number(score) || 0),
          solvedCount: Math.max(0, Number(solvedCount) || 0),
          progress: progressValue,
          completed: isCompleted
        });
      }

      // Sort leaderboard descending
      tournament.leaderboard.sort((a, b) => (b.score || 0) - (a.score || 0));

      const saved = await tournament.save();

      const payload = {
        message: 'Score submitted successfully!',
        data: annotatePuzzleTournamentForViewer(saved, normalizedEmail)
      };
      // The solution line comes back here, once the attempt is over, and nowhere else. This is
      // what the member's replay draws from; a player still in the arena never receives it.
      if (isCompleted) payload.solutions = puzzleSolutionLines(saved);
      res.json(payload);
    } catch (error) {
      res.status(500).json({ error: 'Failed to submit score' });
    }
  });

  // POST: Broadcast puzzle arena champion alert to all tacticians (only after challenge deadline passed or forced by admin)
  app.post('/api/puzzle-tournaments/:id/broadcast-winner', requireCapability('puzzle.manage'), async (req, res) => {
    try {
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Puzzle arena not found" });

      const { force } = req.body || {};
      const now = new Date();
      const endAt = parseTournamentDateTime(tournament.endDate, tournament.endTime, true);

      if (!endAt && !force) {
        return res.status(400).json({ error: "This challenge does not have an end deadline configured and cannot be officially closed yet." });
      }

      if (!force && endAt && now < endAt) {
        return res.status(400).json({
          error: `Cannot broadcast official results until the puzzle challenge is finished (deadline: ${tournament.endDate} ${tournament.endTime || '23:59'}).`
        });
      }

      if (!tournament.leaderboard || tournament.leaderboard.length === 0) {
        return res.status(400).json({ error: "No scores recorded on this arena leaderboard yet." });
      }

      const sorted = [...tournament.leaderboard].sort((a, b) => (b.score || 0) - (a.score || 0));
      const p1 = sorted[0];
      const p2 = sorted[1];
      const p3 = sorted[2];

      await broadcastWinnerNotification({
        tournamentTitle: tournament.title,
        tournamentType: "Puzzle Tactics Arena",
        winnerName: p1.name,
        winnerEmail: p1.email,
        winnerScoreOrPoints: `${p1.score} pts (${p1.solvedCount || 0} solved)`,
        runnerUpName: p2 ? p2.name : '',
        runnerUpScoreOrPoints: p2 ? `${p2.score} pts (${p2.solvedCount || 0} solved)` : '',
        thirdPlaceName: p3 ? p3.name : '',
        thirdPlaceScoreOrPoints: p3 ? `${p3.score} pts (${p3.solvedCount || 0} solved)` : '',
        link: `/puzzlechallenge`
      });

      tournament.winnersBroadcasted = true;
      await tournament.save();

      res.json({ success: true, message: `Champion alert for ${p1.name} broadcast to all members!` });
    } catch (err) {
      res.status(500).json({ error: "Failed to broadcast puzzle winner" });
    }
  });
}

function registerPuzzleCertificateRoutes(app, deps) {
  const { PuzzleTournament, requireCapability, generateVectorCertificatePdfBuffer, generateOfficialCertificateEmailHtml, sendEmail } = deps;
  // POST: Dispatch Puzzle Challenge Certificates of Tactical Appreciation / Excellence to all solvers
  app.post('/api/puzzle-tournaments/:id/send-certificates', requireCapability('puzzle.manage'), async (req, res) => {
    try {
      const tournament = await PuzzleTournament.findById(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Puzzle tournament not found" });

      // Gather solvers — schema uses `leaderboard` (scored entries) and `participants` (all registrants)
      const solvers = [];
      const seenEmails = new Set();

      // 1. Leaderboard entries have scores — add first so winners get correct rank
      if (tournament.leaderboard && Array.isArray(tournament.leaderboard)) {
        // Sort leaderboard by score desc so rank index is correct
        const sorted = [...tournament.leaderboard].sort((a, b) => (b.score || 0) - (a.score || 0));
        sorted.forEach((s) => {
          if (s && s.email) {
            const email = s.email.toLowerCase().trim();
            if (!seenEmails.has(email)) {
              seenEmails.add(email);
              solvers.push({ name: s.name || email, email, score: s.score || 0, solvedCount: s.solvedCount || 0 });
            }
          }
        });
      }

      // 2. Add all registered participants who didn't score yet (participation cert)
      if (tournament.participants && Array.isArray(tournament.participants)) {
        tournament.participants.forEach(r => {
          const email = (r.email || "").toLowerCase().trim();
          if (email && !seenEmails.has(email)) {
            seenEmails.add(email);
            solvers.push({ name: r.name || email, email, score: 0, solvedCount: 0 });
          }
        });
      }

      // 3. Fallback: try to resolve emails via User collection for any leaderboard entry missing email
      if (solvers.length === 0) {
        return res.status(400).json({ error: "No participants or solvers found for this puzzle challenge arena." });
      }

      // Sort by score desc, time asc
      solvers.sort((a, b) => (b.score || 0) - (a.score || 0) || (a.timeUsed || 0) - (b.timeUsed || 0));

      let sentCount = 0;
      for (let idx = 0; idx < solvers.length; idx++) {
        const solver = solvers[idx];
        const email = solver.email;
        if (email) {
          const cleanName = solver.name || email.split("@")[0];
          const rankLabel = idx === 0 ? "Champion (1st Place)" : idx === 1 ? "Runner-Up (2nd Place)" : idx === 2 ? "3rd Place" : `#${idx + 1} Rank Solver`;
          const isPodium = idx < 3;
          const certTitle = isPodium ? "CERTIFICATE OF TACTICAL EXCELLENCE" : "CERTIFICATE OF TACTICAL APPRECIATION & PARTICIPATION";
          const cleanId = Math.abs(cleanName.split("").reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)).toString(16).toUpperCase();
          const certCode = `ZC-CERT-${cleanId}-${new Date().getFullYear()}`;

          const pdfBuffer = await generateVectorCertificatePdfBuffer({
            playerName: cleanName,
            rank: rankLabel,
            tournamentTitle: tournament.title,
            tournamentType: "Puzzle Tactics Arena",
            pointsOrScore: `${solver.score || 0} pts (${solver.solvedCount || 0} solved)`,
            certCode,
            isPuzzle: true
          });

          const fileSafeName = cleanName.replace(/[^\w\s-]/g, "").replace(/\s+/g, "_");
          const certHtml = generateOfficialCertificateEmailHtml({
            recipientName: cleanName,
            certTitle,
            rank: rankLabel,
            pointsOrScore: `${solver.score || 0} pts (${solver.solvedCount || 0} solved)`,
            tournamentTitle: tournament.title,
            tournamentType: "Puzzle Tactics Arena",
            certCode
          });

          await sendEmail({
            to: email,
            subject: `📜 [ZC Chess Club] ${certTitle}: ${tournament.title}`,
            html: certHtml,
            text: `Dear ${cleanName},\n\nAttached is your official ${certTitle} for "${tournament.title}".\nVerification ID: ${certCode}\n\nZewail City Chess Club`,
            attachments: [
              {
                filename: `Certificate_${fileSafeName}.pdf`,
                content: pdfBuffer,
                contentType: "application/pdf"
              }
            ]
          });

          sentCount++;
        }
      }

      res.json({
        success: true,
        message: `Official puzzle certificates successfully dispatched to ${sentCount} participant(s) with PDF attached!`,
        sentCount
      });
    } catch (err) {
      res.status(500).json({ error: "Failed to dispatch puzzle certificates" });
    }
  });
}


module.exports = { registerPuzzleCertificateRoutes, registerPuzzleRoutes };
