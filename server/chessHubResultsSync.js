'use strict';

// Automatic results synchronisation for registered Chess Hub tournaments.
//
// It reuses fetchTournamentResults (the same parser the admin's "Fetch Results"
// button calls) and writes only to autoResults - never manualResults, never
// published. Manual standings always win in buildPublicStandings.
//
// Safety rules enforced here:
//   * only COMPLETED tournaments are touched;
//   * a failed or empty fetch never clears existing rows;
//   * rows are replaced wholesale per tournament, so repeats cannot duplicate;
//   * 'complete' is only recorded when the parser says the standings are complete.
const { fetchTournamentResults } = require('./chessHubResults');

// How many tournaments one cron run may touch. Vercel's Hobby plan caps function
// duration, so the pass is bounded and the remainder is deferred to the next run.
// Backfill progress is durable (each tournament's own status field is the cursor),
// so an interrupted run resumes with whatever is still pending.
const MAX_TOURNAMENTS_PER_RUN = 8;

// Ceiling for a one-off backfill sweep driven by the admin ("Backfill now"): still
// bounded, but large enough to drain a historical backlog over a few invocations.
const MAX_BACKFILL_PER_RUN = 40;

// A tournament is worth (re)fetching when it has never been fetched, or when its
// last attempt failed or could only produce partial standings.
const RETRYABLE_STATUSES = Object.freeze(['', 'pending', 'failed', 'partial']);

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

// The tournament's effective finish time, honouring an admin override first.
const effectiveFinish = (doc) => toDate(doc.finishesAtOverride) || toDate(doc.syncedFinishesAt);

// Completion judged on club-local-independent data: Chess.com's own finish time,
// or the stored hub status. A tournament is completed once its finish time passed.
const isFinished = (doc, now) => {
  const finish = effectiveFinish(doc);
  if (finish) return now >= finish;
  const status = String(doc.statusOverride || doc.syncedStatus || '').trim().toLowerCase();
  return status === 'finished' || status === 'completed';
};

// A tournament is eligible when it is registered (a doc with a urlID), finished,
// and not already holding complete fetched standings.
const isEligible = (doc, now) => {
  if (!doc || !String(doc.urlID || '').trim()) return false;
  if (!isFinished(doc, now)) return false;
  const status = String(doc.autoResultsFetchStatus || '').trim().toLowerCase();
  return RETRYABLE_STATUSES.includes(status);
};

// Ordering for a backfill sweep: oldest finishes first, so history drains before
// recent tournaments, and never-fetched rows before retries. _id breaks ties so the
// order is stable and pagination cannot skip or repeat a document.
const BACKFILL_SORT = Object.freeze({ syncedFinishesAt: 1, _id: 1 });

const createResultsSyncWorker = (deps) => {
  const {
    ChessHubTournament,
    ChessHubDiscoveryCandidate = null,
    fetchResults = fetchTournamentResults,
    now = () => new Date(),
    logger = console
  } = deps || {};
  if (!ChessHubTournament) throw new Error('createResultsSyncWorker requires the ChessHubTournament model.');

  // Single-flight: overlapping cron/admin runs must not process the same docs twice.
  let inFlight = null;

  // Persists one successful fetch. Writes autoResults only.
  const persist = async (doc, result, runAt) => {
    const rows = (result.rows || []).map((row) => ({
      place: row.place === null || row.place === undefined ? null : Number(row.place),
      username: String(row.username || '').trim(),
      points: Number.isFinite(Number(row.points)) ? Number(row.points) : null,
      advanced: Boolean(row.advanced)
    })).filter((row) => row.username && row.place !== null);

    // A fetch that produced no RANKED rows is not progress: keep whatever is stored.
    if (rows.length === 0) {
      await ChessHubTournament.updateOne({ _id: doc._id }, {
        $set: {
          autoResultsFetchStatus: 'partial',
          autoResultsFetchedAt: runAt,
          autoResultsFetchError: '',
          autoResultsDiagnostics: buildDiagnostics(result, runAt, false)
        }
      });
      return { status: 'partial', saved: 0, preserved: true };
    }

    const status = result.completeness === 'complete' ? 'synced' : 'partial';
    const update = {
      $set: {
        autoResults: rows,
        autoResultsFetchStatus: status,
        autoResultsFetchedAt: runAt,
        autoResultsFetchError: '',
        autoResultsDiagnostics: buildDiagnostics(result, runAt, true)
      }
    };
    if (status === 'synced') update.$set.autoResultsCompletedAt = runAt;
    await ChessHubTournament.updateOne({ _id: doc._id }, update);
    return { status, saved: rows.length, preserved: false };
  };

  const buildDiagnostics = (result, runAt, saved) => ({
    source: result.fetchedFrom || '',
    format: result.format || '',
    formatLabel: result.formatLabel || '',
    completeness: result.completeness || '',
    placesComplete: Boolean(result.placesComplete),
    placeBasis: result.placeBasis || '',
    playerCount: Number(result.playerCount) || 0,
    entrantCount: Number(result.entrantCount) || 0,
    roundsRead: Number(result.roundsRead) || 0,
    roundsTotal: Number(result.roundsTotal) || 0,
    // The 12-round cap is surfaced rather than silently truncating.
    roundLimitReached: Number(result.roundsTotal) > Number(result.roundsRead) && Number(result.roundsRead) >= 12,
    groupCount: Number(result.groupCount) || 0,
    gamesSeen: Number(result.gamesSeen) || 0,
    winners: Array.isArray(result.winners) ? result.winners.map((w) => ({ place: w.place, username: w.username })) : [],
    winnerBasis: result.winnerBasis || '',
    warnings: Array.isArray(result.warnings) ? result.warnings.slice(0, 10) : [],
    unavailable: Array.isArray(result.unavailable) ? result.unavailable.slice(0, 10) : [],
    savedRows: Boolean(saved),
    fetchedAt: runAt.toISOString()
  });

  // Records a failed attempt without touching the standings already stored.
  const recordFailure = async (doc, message, runAt) => {
    await ChessHubTournament.updateOne({ _id: doc._id }, {
      $set: {
        autoResultsFetchStatus: 'failed',
        autoResultsAttemptedAt: runAt,
        autoResultsFetchError: String(message || 'The results could not be fetched.').slice(0, 300)
      }
    });
  };

  const processOne = async (doc, runAt) => {
    let result;
    try {
      result = await fetchResults(doc.urlID);
    } catch (err) {
      await recordFailure(doc, err && err.message, runAt);
      return { slug: doc.slug, status: 'failed', error: String(err && err.message || 'fetch threw') };
    }
    if (!result || result.error) {
      await recordFailure(doc, (result && result.error) || 'No result returned.', runAt);
      return { slug: doc.slug, status: 'failed', error: (result && result.error) || 'No result returned.' };
    }
    const outcome = await persist(doc, result, runAt);
    return { slug: doc.slug, ...outcome };
  };

  // Process an already-registered tournament whose review was approved but whose
  // registration never completed. Approval records registeredSlug only after the
  // tournament row exists, so a missing row here is a candidate to re-register.
  const reportUnregisteredApproved = async () => {
    if (!ChessHubDiscoveryCandidate || typeof ChessHubDiscoveryCandidate.find !== 'function') return 0;
    try {
      const approved = await ChessHubDiscoveryCandidate.find({
        reviewStatus: { $in: ['approved', 'registered'] }
      }).select('tournamentSlug reviewStatus registeredSlug').lean();
      let orphaned = 0;
      for (const candidate of approved || []) {
        const slug = String(candidate.registeredSlug || candidate.tournamentSlug || '').trim().toLowerCase();
        if (!slug) continue;
        const exists = await ChessHubTournament.countDocuments({ slug });
        if (exists === 0) orphaned += 1;
      }
      return orphaned;
    } catch (err) {
      logger.error('[ResultsSync] Candidate reconciliation failed:', err && err.message);
      return 0;
    }
  };

  const runPass = async ({ limit = MAX_TOURNAMENTS_PER_RUN, force = false, backfill = false } = {}) => {
    const runAt = now();
    // A backfill sweep walks history oldest-first; a scheduled pass only takes what
    // is currently eligible. Both share the same persisted per-row status, so no
    // separate cursor can drift out of sync with reality.
    const query = { urlID: { $exists: true, $nin: ['', null] } };
    let docs = await ChessHubTournament.find(query)
      .select([
        'slug', 'urlID', 'syncedStatus', 'statusOverride', 'syncedFinishesAt',
        'finishesAtOverride', 'autoResultsFetchStatus', 'published', 'manualResults'
      ].join(' '))
      .sort(backfill ? BACKFILL_SORT : {})
      .lean();

    const eligible = (docs || []).filter((doc) => force ? (doc && doc.urlID) : isEligible(doc, runAt));
    const cap = Math.max(1, backfill ? Math.max(limit, MAX_BACKFILL_PER_RUN) : limit);
    const batch = eligible.slice(0, cap);

    const processed = [];
    for (const doc of batch) {
      try {
        processed.push(await processOne(doc, runAt));
      } catch (err) {
        logger.error('[ResultsSync] ' + (doc && doc.slug) + ' failed:', err && err.message);
        processed.push({ slug: doc && doc.slug, status: 'failed', error: String(err && err.message || 'unknown') });
      }
    }

    // Durable progress summary for the admin UI / logs.
    const total = (docs || []).length;
    const syncedTotal = (docs || []).filter((d) => String(d.autoResultsFetchStatus || '') === 'synced').length;
    const orphanedApproved = backfill ? await reportUnregisteredApproved() : 0;

    return {
      runAt: runAt.toISOString(),
      backfill,
      scanned: total,
      eligible: eligible.length,
      processed: processed.length,
      deferred: Math.max(0, eligible.length - batch.length),
      // How much of the whole backlog is finished; lets a run report progress.
      progress: {
        total,
        synced: syncedTotal,
        remaining: Math.max(0, eligible.length - processed.filter((p) => p.status === 'synced').length)
      },
      approvedCandidatesWithoutTournament: orphanedApproved,
      synced: processed.filter((p) => p.status === 'synced').length,
      partial: processed.filter((p) => p.status === 'partial').length,
      failed: processed.filter((p) => p.status === 'failed').length,
      results: processed
    };
  };

  // Public entry point: serialised through the single-flight lock.
  const runScheduledPass = async (options = {}) => {
    if (inFlight) return { ...(await inFlight), skipped: true };
    inFlight = runPass(options);
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };

  return {
    runScheduledPass,
    // Admin-triggered one-off sweep over the historical backlog.
    runBackfill: (options = {}) => runScheduledPass({ ...options, backfill: true }),
    isRunning: () => Boolean(inFlight)
  };
};

module.exports = {
  createResultsSyncWorker,
  isEligible,
  isFinished,
  effectiveFinish,
  MAX_TOURNAMENTS_PER_RUN,
  MAX_BACKFILL_PER_RUN,
  RETRYABLE_STATUSES,
  BACKFILL_SORT
};