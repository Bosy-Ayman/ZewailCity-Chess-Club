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
const {
  CLUB_TIME_ZONE, CLUB_TOURNAMENT_DAY_NAMES, getClubDateKey, getClubWeekdayName, isClubTournamentDay
} = require('../clubSchedule');

function registerChessHubCronRoutes(app, deps) {
  const {
  resultsSyncWorker, syncMemberChessComRatings, fillChessComAvatars,
  discoveryWorker, ChessHubDiscoveryState, refreshChessHubSnapshot
  } = deps;

  // The public Chess Hub page reads a stored snapshot instead of rebuilding itself on every
  // request. These two nightly jobs are the only things that change what it holds, so they
  // are where it gets rebuilt. A failure here is reported in the job's own answer and never
  // stops the sync that just ran.
  const rebuildChessHubSnapshot = async () => {
    if (typeof refreshChessHubSnapshot !== 'function') return { skipped: 'no snapshot builder' };
    try {
      const { generatedAt } = await refreshChessHubSnapshot();
      return { rebuiltAt: generatedAt };
    } catch (err) {
      console.error('[ChessHub] Snapshot rebuild failed:', err.message);
      return { error: err.message };
    }
  };
  app.get('/api/cron/chesshub-results', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
    if (!isValidCronSecret(req, cronSecret)) return res.status(401).json({ error: 'Unauthorized cron request' });

    try {
      const summary = await resultsSyncWorker.runScheduledPass();
      // Tournaments whose standings were already synced never re-enter the pass
      // above, so a small second pass gives them a featured game from the same data.
      const featuredPicks = await resultsSyncWorker.runFeaturedPickPass();
      // A username attached by an admin keeps its ratings current from here, instead of
      // freezing at the value it had (or zero) the day it was attached. Bounded, so the
      // pass stays inside the cron's wall time; the rest refresh on later nights.
      const ratings = await syncMemberChessComRatings({ budget: 6 }).catch((err) => ({ error: err.message }));
      // The picture for every linked member who still has none. Same nightly pass, after
      // the ratings, so a member never loses their face to a slow ratings call.
      const avatars = await fillChessComAvatars({ limit: 40 }).catch((err) => ({ error: err.message }));
      const snapshot = await rebuildChessHubSnapshot();
      return res.json({ success: true, timezone: CLUB_TIME_ZONE, summary, featuredPicks, ratings, avatars, snapshot });
    } catch (err) {
      console.error('[ResultsSync] Scheduled pass failed:', err.message);
      return res.status(500).json({ error: 'Results sync pass failed.' });
    }
  });

  // Scheduled invocation. Vercel Cron calls this with the CRON_SECRET bearer token.
  // There is deliberately no timer here: the schedule lives in vercel.json.
  app.get('/api/cron/chesshub-discovery', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
    if (!isValidCronSecret(req, cronSecret)) return res.status(401).json({ error: 'Unauthorized cron request' });

    // The Vercel schedule already targets Thursday-Saturday, but Hobby plans allow
    // only one daily run and Vercel fires in UTC, so the guard decides the day in
    // club-local time (Africa/Cairo, DST-aware) rather than trusting UTC.
    if (!isClubTournamentDay()) {
      return res.json({
        success: true,
        skipped: 'outside_club_schedule',
        timezone: CLUB_TIME_ZONE,
        clubDate: getClubDateKey(),
        clubWeekday: getClubWeekdayName(),
        clubDays: CLUB_TOURNAMENT_DAY_NAMES
      });
    }

    try {
      // The worker owns the single-flight lock, so an overlapping admin pass is
      // reported as skipped rather than scanning the same members twice.
      const summary = await discoveryWorker.runScheduledPass();
      if (!summary.skipped) {
        await ChessHubDiscoveryState.updateOne({ key: 'discovery' }, { $set: { lastRunAt: new Date(), lastRunSummary: summary } });
      }
      const snapshot = await rebuildChessHubSnapshot();
      return res.json({ success: true, summary, snapshot });
    } catch (err) {
      console.error('[Discovery] Scheduled pass failed:', err.message);
      return res.status(500).json({ error: 'Discovery pass failed.' });
    }
  });
}

function registerCronRoutes(app, deps) {
  const {
    captureWeeklyRatingSnapshots, checkAndAutoBroadcastPuzzleTournaments,
    checkAndSendTomorrowPairingPngEmails, checkAndDispatchPredictionAnnouncements,
    checkAndDispatch15MinuteReminders, syncConnectedProfileRatings, syncClubGames, processEmailQueue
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
      // Up to the daily cap in one invocation, stopped by the queue's own time budget.
      emailQueueInFlight = processEmailQueue({ delayMs: 120, budgetMs: 45000 });
      const { outcomes, expired } = await emailQueueInFlight;
      return res.json({ processed: outcomes.length, succeeded: outcomes.filter(item => item.success).length, expired });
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
      // Member-vs-member games ride along on the same daily pass: one cron, bounded
      // requests, and the progress it saves lets a backfill finish over a few days.
      let clubGames = null;
      if (typeof syncClubGames === 'function') {
        try {
          clubGames = await syncClubGames();
        } catch (error) {
          console.error('[Club games] Sync failed:', error.message);
        }
      }
      res.json({ success: true, checkedAt: new Date().toISOString(), ratingSync, clubGames });
    } catch (error) {
      res.status(500).json({ error: 'Failed to sync connected profile ratings' });
    }
  });
}


module.exports = { registerCronRoutes, registerChessHubCronRoutes, isValidCronSecret };
