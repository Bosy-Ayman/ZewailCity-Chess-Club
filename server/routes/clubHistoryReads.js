const { computeBoysPodium } = require('../hallOfFame');
const { serializeClubHistoryRecord } = require('../clubHistoryResponse');

function registerClubHistoryReads(app, { ClubHistoryRecord }) {
  app.get('/api/club-history', async (req, res) => {
    try {
      const records = await ClubHistoryRecord.find({}).sort({ order: 1 }).lean();
      const winners = [];
      const podiums = [];
      const highboard = [];
      for (const doc of records) {
        if (doc.kind === 'winner') { if (!doc.supersededBy) winners.push(serializeClubHistoryRecord(doc)); }
        else if (doc.kind === 'podium') podiums.push(serializeClubHistoryRecord(doc));
        else if (doc.kind === 'highboard_term') highboard.push(serializeClubHistoryRecord(doc));
      }
      // Podiums group into {boys:{gold,silver,bronze}, girls:{...}} exactly like the
      // original static object; terms sort newest academic year first.
      const podiumBoys = {};
      const podiumGirls = {};
      for (const p of podiums) {
        const bucket = p.podium === 'girls' ? podiumGirls : podiumBoys;
        bucket[p.place] = p;
      }
      // The boys / open podium is computed from the winner cards' achievements
      // (golds, then silvers, then bronzes; campus and team events only). The
      // stored slots stay as the fallback when no card carries achievements yet.
      const computedBoys = computeBoysPodium(records);
      if (computedBoys) {
        for (const place of ['gold', 'silver', 'bronze']) {
          if (computedBoys[place]) podiumBoys[place] = computedBoys[place];
          else delete podiumBoys[place];
        }
      }
      highboard.sort((a, b) => String(b.year || '').localeCompare(String(a.year || '')));
      return res.json({ winners, podiumBoys, podiumGirls, highboard });
    } catch (err) {
      console.error('Club history read error:', err.message);
      return res.status(500).json({ error: 'Failed to load club history.' });
    }
  });
}

module.exports = { registerClubHistoryReads };
