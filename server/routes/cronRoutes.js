// The scheduled jobs. Each path is a thin, secret-gated trigger over a function that lives
// here in the server; on Vercel the schedule itself comes from vercel.json, and on a
// long-running server the same functions are called by the timers in server.js.
//
// Moved out of server.js unchanged: same paths, same 503-when-unset and 401-on-mismatch
// behaviour, same bodies. The job functions and the secret check are injected.

// The one secret check every cron path uses: each route answers 503 when the secret is
// unset, and this returns the timing-safe boolean for a Bearer header or ?secret=.
const isValidCronSecret = (req, expectedSecret) => {
  if (!expectedSecret) return false;
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const querySecret = typeof req.query?.secret === 'string' ? req.query.secret.trim() : '';
  const provided = bearerToken || querySecret;
  if (!provided || provided.length !== expectedSecret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expectedSecret));
};

const crypto = require('crypto');

function registerCronRoutes(app, deps) {
  const {
    captureWeeklyRatingSnapshots, checkAndAutoBroadcastPuzzleTournaments,
    checkAndSendTomorrowPairingPngEmails, checkAndDispatchPredictionAnnouncements,
    checkAndDispatch15MinuteReminders, syncConnectedProfileRatings, processEmailQueue
  } = deps;
  app.get('/api/cron/puzzle-notifications', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return res.status(503).json({ error: 'CRON_SECRET is not configured' });
    }
    if (req.headers.authorization !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: 'Unauthorized cron request' });
    }

    try {
      await captureWeeklyRatingSnapshots();
      await checkAndAutoBroadcastPuzzleTournaments(true);
      const tomorrowPairingPngs = await checkAndSendTomorrowPairingPngEmails();
      await checkAndDispatchPredictionAnnouncements(30 * 60 * 60 * 1000);
      res.json({ success: true, checkedAt: new Date().toISOString(), tomorrowPairingPngs });
    } catch (error) {
      res.status(500).json({ error: 'Failed to run scheduled notifications' });
    }
  });

  // Serverless (Vercel) has no long-lived process, so the 15-minute match reminder
  // check is driven over HTTP by an external scheduler instead of setInterval.
  app.get('/api/cron/match-reminders', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return res.status(503).json({ error: 'CRON_SECRET is not configured' });
    }
    if (!isValidCronSecret(req, cronSecret)) {
      return res.status(401).json({ error: 'Unauthorized cron request' });
    }

    try {
      await checkAndDispatch15MinuteReminders();
      res.json({ success: true, checkedAt: new Date().toISOString() });
    } catch (error) {
      res.status(500).json({ error: 'Failed to run match reminders' });
    }
  });

  let emailQueueInFlight = null;

  app.get('/api/cron/email-queue', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return res.status(503).json({ error: 'CRON_SECRET is not configured' });
    }
    if (!isValidCronSecret(req, cronSecret)) {
      return res.status(401).json({ error: 'Unauthorized cron request' });
    }
    if (emailQueueInFlight) {
      return res.json({ processed: 0, succeeded: 0, skipped: 'already_running' });
    }
    try {
      emailQueueInFlight = processEmailQueue(5, 600);
      const outcomes = await emailQueueInFlight;
      return res.json({ processed: outcomes.length, succeeded: outcomes.filter(item => item.success).length });
    } catch (error) {
      console.error('[Email Queue] Worker failed:', error.message);
      return res.status(500).json({ error: 'Email queue processing failed.' });
    } finally {
      emailQueueInFlight = null;
    }
  });

  app.get('/api/cron/profile-ratings', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return res.status(503).json({ error: 'CRON_SECRET is not configured' });
    }
    if (req.headers.authorization !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: 'Unauthorized cron request' });
    }

    try {
      const ratingSync = await syncConnectedProfileRatings();
      await captureWeeklyRatingSnapshots();
      res.json({ success: true, checkedAt: new Date().toISOString(), ratingSync });
    } catch (error) {
      res.status(500).json({ error: 'Failed to sync connected profile ratings' });
    }
  });
}

module.exports = { registerCronRoutes, isValidCronSecret };
