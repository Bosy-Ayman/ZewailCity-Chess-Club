const { sanitizeTournamentNames, applyTournamentImageUrl } = require('../tournamentResponse');
const { stripStudentIdFromName } = require('../emailDelivery');

function registerTournamentListsReads(app, { Tournament, getCached, setCached }) {
  app.get('/api/tournaments', async (req, res) => {
    try {
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const pageSize = Math.min(250, Math.max(1, Number.parseInt(req.query.limit, 10) || 250));
      const cached = getCached('tournaments_all');
      if (cached) {
        res.set('X-Total-Count', String(cached.length)).set('X-Page', String(page)).set('X-Page-Size', String(pageSize));
        return res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
          .json(cached.slice((page - 1) * pageSize, page * pageSize));
      }

      const tournaments = await Tournament.find().sort({ startDate: 1 }).lean();
      // Dynamically compute player count. Registrations are authoritative; older
      // player records may not contain the registration email.
      const dynamicTournaments = tournaments.map(t => {
        t.players = t.playersList
          ? new Set(t.playersList.map(player => stripStudentIdFromName(player.name).toLowerCase()).filter(Boolean)).size
          : 0;
        return applyTournamentImageUrl(sanitizeTournamentNames(t));
      });
      setCached('tournaments_all', dynamicTournaments, 5000);
      res.set('X-Total-Count', String(dynamicTournaments.length)).set('X-Page', String(page)).set('X-Page-Size', String(pageSize));
      res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
        .json(dynamicTournaments.slice((page - 1) * pageSize, page * pageSize));
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch tournaments' });
    }
  });

  // A small, indexed endpoint lets the home banner render without waiting for
  // the full tournament directory and player-profile enrichment.
  app.get('/api/tournaments/live', async (req, res) => {
    try {
      const cached = getCached('tournament_live');
      if (cached) {
        return res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=15').json(cached);
      }
      const tournament = await Tournament.find({ status: { $in: ['Ongoing', 'In Progress'] } })
        .select('title type status startDate location players playersList.name matches rounds currentRound')
        .sort({ startDate: -1 })
        .limit(1)
        .lean();
      const liveTournament = tournament[0] ? sanitizeTournamentNames(tournament[0]) : null;
      if (liveTournament) setCached('tournament_live', liveTournament, 5000);
      return res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=15').json(liveTournament);
    } catch (error) {
      return res.status(500).json({ error: 'Failed to fetch the live tournament.' });
    }
  });
}

module.exports = { registerTournamentListsReads };
