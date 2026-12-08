// Scheduled discovery worker for the Zewail City Chess Club.
//
// Design constraints this file encodes:
//  - Never a setInterval: the caller is a Vercel Cron route.
//  - Every invocation is bounded by a request budget AND a wall-clock budget,
//    and progress is checkpointed in Mongo so the next invocation resumes.
//  - Idempotent: identity is the canonical slug, so re-running a scan merges
//    into existing candidates instead of duplicating them.
//  - Discovery never creates ChessHubTournament documents. Approval does that,
//    through the existing register + sync path in server.js.
const {
  parseClubMembers,
  parsePlayerTournaments,
  selectArchiveMonths,
  extractArchiveTournaments,
  scoreCandidate,
  mergeDiscovery,
  buildCandidateFields,
  isAutoEligible,
  fetchWithRetry,
  normalizeUsername
} = require('./chessHubDiscovery');

// Request budgets are deliberately small: one invocation must finish inside a
// serverless wall clock. These are starting points, not a measured rate limit.
const BUDGETS = {
  members: { maxRequests: 4, maxMs: 12000 },
  scan: { maxRequests: 50, maxMs: 40000, maxEnrich: 10 },
  archives: { maxRequests: 40, maxMs: 40000, maxMonthsPerMember: 2 },
  sync: { maxRequests: 20, maxMs: 25000 }
};

const MIN_REQUEST_SPACING_MS = 150;

class BudgetExceeded extends Error {
  constructor() {
    super('Request budget exhausted; progress was saved.');
    this.code = 'BUDGET_EXCEEDED';
  }
}

// Every API call goes through one budget guard plus light pacing.
const createApi = ({ maxRequests, maxMs, fetchImpl, sleep, now }) => {
  const startedAt = now();
  const counters = { requests: 0 };
  const call = async (path, options = {}) => {
    if (counters.requests >= maxRequests) throw new BudgetExceeded();
    if (now() - startedAt > maxMs) throw new BudgetExceeded();
    counters.requests += 1;
    if (counters.requests > 1) await sleep(MIN_REQUEST_SPACING_MS);
    return fetchWithRetry(path, options, { fetchImpl, sleep });
  };
  return { call, counters };
};

const describeFetchError = (error) => {
  if (error && error.code === 'CHESS_COM_NOT_FOUND') return 'Chess.com has no public record for this tournament (HTTP 404).';
  if (error && error.httpStatus) return 'Chess.com answered HTTP ' + error.httpStatus + '.';
  return (error && error.message) || 'Chess.com request failed.';
};

const createDiscoveryWorker = (deps) => {
  const {
    ChessHubDiscoveryCandidate,
    ChessHubDiscoveryState,
    loadLinkedMembers,
    logger = console,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
    rules = {}
  } = deps;

  const clock = () => new Date(now());

  const loadState = async () => {
    const existing = await ChessHubDiscoveryState.findOne({ key: 'discovery' });
    if (existing) return existing;
    return ChessHubDiscoveryState.create({ key: 'discovery' });
  };

  // The club's admin list is the only official club->tournament link available.
  const resolveClubContext = async (api) => {
    const state = await loadState();
    const response = await api.call('club/' + state.clubSlug);
    const admins = (response.data && response.data.admin) || [];
    return {
      clubSlug: state.clubSlug,
      adminUsernames: admins.map((url) => normalizeUsername(String(url).split('/').pop())).filter(Boolean),
      membersCount: Number((response.data && response.data.members_count) || 0)
    };
  };
  
  // Step 1: refresh the club member list (24h cadence by default).
  const refreshMembers = async ({ force = false } = {}) => {
    const api = createApi({ ...BUDGETS.members, fetchImpl, sleep, now });
    const state = await loadState();
    const result = { step: 'members', updated: false, requests: 0 };
    try {
      const response = await api.call('club/' + state.clubSlug + '/members');
      const members = parseClubMembers(response.data);
      const linked = await loadLinkedMembers(members.map((m) => m.username));
      state.members = members.map((member) => {
        const link = linked.get(member.username);
        return {
          username: member.username,
          joinedAt: member.joinedAt,
          linked: Boolean(link),
          displayName: link ? link.name || '' : '',
          memberEmail: link ? link.email || '' : '',
          lastScannedMonth: (state.members.find((m) => m.username === member.username) || {}).lastScannedMonth || '',
        };
      });
      state.membersFetchedAt = clock();
      state.membersVersion = (state.membersVersion || 0) + 1;
      result.updated = true;
      result.total = state.members.length;
      result.linked = state.members.filter((m) => m.linked).length;
    } catch (error) {
      result.error = describeFetchError(error);
      logger.error('[Discovery] Member refresh failed:', error.message);
    } finally {
      result.requests = api.counters.requests;
      await state.save();
    }
    return result;
  };

  const membersDueForRefresh = async (maxAgeMs = 24 * 60 * 60 * 1000) => {
    const state = await loadState();
    if (!state.membersFetchedAt) return true;
    return now() - new Date(state.membersFetchedAt).getTime() >= maxAgeMs;
  };

  // A finished scan stays finished. Re-scanning is only worthwhile once the member
  // list itself has been refreshed, which is what membersVersion tracks.
  const isScanComplete = (state) => Boolean(state.lastScanAt)
    && !state.scanCursor
    && (state.membersVersion || 0) <= (state.scannedMembersVersion || 0);

  // Step 2: scan linked members' tournament lists, resuming from a cursor.
  const scanMemberTournaments = async () => {
    const api = createApi({ ...BUDGETS.scan, fetchImpl, sleep, now });
    const state = await loadState();
    const result = { step: 'scan', scanned: 0, discovered: 0, sightings: 0, requests: 0, done: false };
    const seenThisPass = new Set();

    let context;
    try {
      context = await resolveClubContext(api);
    } catch (error) {
      result.error = describeFetchError(error);
      result.requests = api.counters.requests;
      return result;
    }

    // Already finished for the current member list: nothing to do.
    if (isScanComplete(state)) {
      return { ...result, done: true, skipped: 'up_to_date' };
    }

    const linkedMembers = state.members.filter((member) => member.linked);

    // Resume where the previous invocation stopped; the cursor is a username so
    // insertions/removals between runs cannot corrupt the position.
    const cursor = state.scanCursor || '';
    const pending = linkedMembers.filter((member) => member.username > cursor);

    try {
      for (const member of pending) {
        const response = await api.call('player/' + encodeURIComponent(member.username) + '/tournaments');
        const rows = parsePlayerTournaments(response.data);
        const bySlug = new Map();
        for (const row of rows) {
          const record = bySlug.get(row.slug) || { slug: row.slug, url: row.url, member, placements: [] };
          record.placements.push({ username: member.username, bucket: row.bucket, placement: row.placement, totalPlayers: row.totalPlayers });
          bySlug.set(row.slug, record);
        }

        for (const record of bySlug.values()) {
          const existing = await ChessHubDiscoveryCandidate.findOne({ tournamentSlug: record.slug }).lean();
          let candidate = mergeDiscovery(existing ? mapStoredToCandidate(existing) : null, {
            slug: record.slug,
            url: record.url,
            source: 'tournaments',
            participant: record.member.username,
            discoveredAt: clock()
          });
          const fields = buildCandidateFields(candidate, { score: 0, level: 'low', kind: 'unknown', evidence: [], penalties: [] }, null, clock());
          await ChessHubDiscoveryCandidate.updateOne(
            { tournamentSlug: record.slug },
            {
              $set: {
                tournamentUrl: fields.tournamentUrl,
                canonicalUrl: fields.canonicalUrl,
                lastDiscoveredAt: fields.lastDiscoveredAt,
                discoveredFrom: fields.discoveredFrom,
                participantUsernames: fields.participantUsernames,
                participantCount: fields.participantCount,
                sourceUsernames: fields.sourceUsernames
              },
              $setOnInsert: { firstDiscoveredAt: fields.firstDiscoveredAt, reviewStatus: 'pending', confidence: 0, confidenceLevel: 'low' }
            },
            { upsert: true }
          );
          result.sightings += 1;
          if (!seenThisPass.has(record.slug)) {
            seenThisPass.add(record.slug);
            result.discovered += 1;
          }
        }
        result.scanned += 1;
        state.scanCursor = member.username;
        await state.save();
      }
      result.done = true;
    } catch (error) {
      if (error instanceof BudgetExceeded) {
        result.done = false;
      } else {
        result.error = describeFetchError(error);
      }
    } finally {
      result.requests = api.counters.requests;
      if (result.done) {
        state.scanCursor = '';
        state.lastScanAt = clock();
        // Records which member list this scan covered, so the next pass does not
        // repeat it until the member list actually changes.
        state.scannedMembersVersion = state.membersVersion || 0;
      }
      await state.save();
    }
    return result;
  };

  // Step 3: fetch tournament metadata for candidates that need it and re-score.
  // A candidate keeps its confidence until fresh metadata arrives, so a flaky
  // Chess.com day can never silently downgrade a verified tournament.
  const evaluateCandidates = async ({ limit } = {}) => {
    const maxEnrich = limit || BUDGETS.scan.maxEnrich;
    const api = createApi({ ...BUDGETS.scan, maxRequests: maxEnrich + 1, fetchImpl, sleep, now });
    const result = { step: 'evaluate', enriched: 0, failed: 0, requests: 0 };
    const state = await loadState();

    let context;
    try {
      context = await resolveClubContext(api);
    } catch (error) {
      result.error = describeFetchError(error);
      result.requests = api.counters.requests;
      return result;
    }
    const clubUsernames = state.members.map((member) => member.username);

    const pending = await ChessHubDiscoveryCandidate.find({
      reviewStatus: { $in: ['pending', 'approved'] },
      $or: [{ tournamentMetadata: null }, { tournamentMetadata: { $exists: false } }, { lastCheckedAt: null }]
    }).sort({ lastDiscoveredAt: -1 }).limit(maxEnrich).lean();

    try {
      for (const stored of pending) {
        const etag = stored.etag || null;
        let response;
        try {
          response = await api.call('tournament/' + encodeURIComponent(stored.tournamentSlug), { etag });
        } catch (error) {
          result.failed += 1;
          await ChessHubDiscoveryCandidate.updateOne({ tournamentSlug: stored.tournamentSlug }, {
            $set: { lastCheckedAt: clock(), syncError: describeFetchError(error) },
            $inc: { checkFailures: 1 }
          });
          continue;
        }

        // 304 means our cached metadata is still current: keep it and re-score.
        const metadata = response.status === 304 ? stored.tournamentMetadata : response.data;
        const scoring = scoreCandidate({
          metadata,
          knownAdminUsernames: context.adminUsernames,
          clubUsernames,
          participantUsernames: stored.participantUsernames || []
        }, rules);
        const fields = buildCandidateFields(mapStoredToCandidate(stored), scoring, metadata, clock());
        await ChessHubDiscoveryCandidate.updateOne({ tournamentSlug: stored.tournamentSlug }, {
          $set: { ...fields, etag: response.status === 304 ? etag : response.etag, syncError: '', checkFailures: 0 }
        });
        result.enriched += 1;
      }
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) result.error = describeFetchError(error);
    } finally {
      result.requests = api.counters.requests;
    }
    return result;
  };

  // Step 4: incremental archive scanning. Only months newer than each member's
  // stored checkpoint are fetched, so history is never re-walked.
  const scanArchives = async () => {
    const api = createApi({ ...BUDGETS.archives, fetchImpl, sleep, now });
    const state = await loadState();
    const result = { step: 'archives', members: 0, months: 0, discovered: 0, unresolvedArenaIds: 0, requests: 0, done: false };
    const pending = state.members.filter((member) => member.linked && !member.archiveComplete);

    try {
      for (const member of pending) {
        const archives = await api.call('player/' + encodeURIComponent(member.username) + '/games/archives');
        const months = selectArchiveMonths(archives.data && archives.data.archives, member.lastScannedMonth, {
          maxMonths: BUDGETS.archives.maxMonthsPerMember
        });
        if (months.length === 0) {
          markMember(state, member.username, { archiveComplete: true });
          await state.save();
          continue;
        }
        for (const month of months) {
          const games = await api.call(month.url);
          const found = extractArchiveTournaments(games.data && games.data.games);
          result.unresolvedArenaIds += found.unresolvedArenaIds.length;
          for (const tournament of found.tournaments) {
            const existing = await ChessHubDiscoveryCandidate.findOne({ tournamentSlug: tournament.slug }).lean();
            const candidate = mergeDiscovery(existing ? mapStoredToCandidate(existing) : null, {
              slug: tournament.slug,
              url: tournament.url,
              source: 'archives',
              participant: member.username,
              discoveredAt: clock()
            });
            const fields = buildCandidateFields(candidate, { score: 0, level: 'low', kind: 'unknown', evidence: [], penalties: [] }, null, clock());
            await ChessHubDiscoveryCandidate.updateOne(
              { tournamentSlug: tournament.slug },
              {
                $set: {
                  tournamentUrl: fields.tournamentUrl,
                  canonicalUrl: fields.canonicalUrl,
                  lastDiscoveredAt: fields.lastDiscoveredAt,
                  discoveredFrom: fields.discoveredFrom,
                  participantUsernames: fields.participantUsernames,
                  participantCount: fields.participantCount,
                  sourceUsernames: fields.sourceUsernames
                },
                $setOnInsert: { firstDiscoveredAt: fields.firstDiscoveredAt, reviewStatus: 'pending', confidence: 0, confidenceLevel: 'low' }
              },
              { upsert: true }
            );
            result.discovered += 1;
          }
          result.months += 1;
          // Checkpoint after every month so an interrupted run never refetches.
          markMember(state, member.username, { lastScannedMonth: month.month });
          await state.save();
        }
        result.members += 1;
      }
      result.done = true;
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) result.error = describeFetchError(error);
    } finally {
      result.requests = api.counters.requests;
      if (result.done) state.lastArchiveScanAt = clock();
      await state.save();
    }
    return result;
  };

  // Mutates the in-memory member entry; the caller owns the single save().
  const markMember = (state, username, patch) => {
    const member = state.members.find((entry) => entry.username === username);
    if (member) Object.assign(member, patch);
  };

  // Only one pass may run at a time. A scheduled pass and an admin pressing
  // "Scan now" would otherwise scan the same members concurrently and double the
  // request volume we send to Chess.com.
  let inFlight = null;

  // One scheduled invocation: each step is independently resumable, so a
  // failure in one never discards another step's progress.
  const runScheduledPass = async () => {
    if (inFlight) return { skipped: 'already_running', startedAt: inFlight.startedAt };
    const run = { startedAt: clock().toISOString() };
    inFlight = run;
    try {
      return await runScheduledPassUnlocked();
    } finally {
      inFlight = null;
    }
  };

  const runScheduledPassUnlocked = async () => {
    const started = now();
    const steps = [];
    if (await membersDueForRefresh()) steps.push(await refreshMembers());
    steps.push(await scanMemberTournaments());
    steps.push(await evaluateCandidates());
    steps.push(await scanArchives());
    // Keyed by step so an operator (and the cron response) can read a pass at a
    // glance: one failing step never hides the others' progress.
    const summary = {};
    for (const step of steps) summary[step.step] = step;
    return { durationMs: now() - started, ...summary, steps };
  };

  return { refreshMembers, membersDueForRefresh, isScanComplete, isPassRunning: () => Boolean(inFlight), scanMemberTournaments, evaluateCandidates, scanArchives, runScheduledPass, loadState, resolveClubContext };
};

const mapStoredToCandidate = (doc) => ({
  tournamentSlug: doc.tournamentSlug,
  tournamentUrl: doc.tournamentUrl,
  firstDiscoveredAt: doc.firstDiscoveredAt,
  lastDiscoveredAt: doc.lastDiscoveredAt,
  discoveredFrom: doc.discoveredFrom || [],
  participantUsernames: doc.participantUsernames || [],
  sourceUsernames: doc.sourceUsernames || [],
  participantCount: doc.participantCount || 0,
  reviewStatus: doc.reviewStatus || 'pending'
});

module.exports = { createDiscoveryWorker, BUDGETS, BudgetExceeded, mapStoredToCandidate };
