# Automatic Chess.com Tournament Discovery — Deliverables Report

Scope: evolve the existing Chess Hub from manual tournament registration into
automatic discovery, without rebuilding it. Club: `zewail-city-ust`
(numeric id 696371, 126 members).

---

## 1. What changed, and what did not

**Added** (all new files, nothing rewritten):

| File | Role |
| --- | --- |
| `server/chessHubDiscovery.js` | Pure logic: parsing, dedup, scoring, configurable rules, retry, ETag. No Mongo, no network. |
| `server/chessHubDiscoveryWorker.js` | The scanner: budgeted, checkpointed, idempotent, single-flight. |
| `server/server.js` | Two new models, four admin routes, one cron route, one shared register helper. |
| `src/components/ChessHubAdmin.jsx` | New **Discovered Tournament Candidates** section. |
| `vercel.json` | One cron entry. |

**Preserved unchanged**: all 12 pre-existing `/api/chesshub*` routes (public list,
admin list, register, edit, results, publish, featured game, delete, achievements),
`syncChessHubTournament`, `serializeChessHubTournament`, the `ChessHubTournament`
collection, and the manual **Fetch & Register** form.

Approval deliberately reuses the same code path as manual registration, so slug
derivation, duplicate protection and sync behaviour cannot drift apart.

---

## 2. Discovery sources

**Source 1 — tournament lists.** `pub/player/{username}/tournaments` for every club
member with a linked Chess.com account, across the `registered`, `in_progress` and
`finished` buckets.

**Source 2 — game archives.** `pub/player/{username}/games/archives`, then each
month's games, reading the `tournament` header of every game. This is the source that
actually finds our club's arenas (see §3).

**Source 3 — admin.** A candidate entered by hand reuses the same review queue.

**Club and member lists.** `pub/club/zewail-city-ust` and its `/members` endpoint.

### The club-ID question, answered honestly

The requirement said not to invent a club relationship if the API does not expose
one. It does not. `pub/tournament/{slug}` returns `name, url, description, creator,
status, start_time, finish_time, settings, players, rounds` — **there is no club or
group field anywhere in a tournament payload**. No endpoint returns "tournaments of
club X". `pub/club/{slug}/tournaments` answers `404 Data provider not found`.

So discovery cannot answer "is this a club tournament?" directly. It infers it from
evidence (§5). The numeric id `696371` is stored for display only and is **never**
used to build a request path — `pub/club/696371` returns `404 Club not found`.

---

## 3. Live verification (real data, run against the production API)

The full worker was driven against the live Chess.com API through an in-memory store,
so this is our real club data, not fixtures:

```
Phase 1  members   updated=true  total=126  linked=2  requests=1
Phase 2  scan      scanned=2  discovered=2  sightings=3  requests=3  done=true
Phase 2b archives  members=2  months=4  discovered=9  unresolvedArenaIds=0  requests=6
Phase 2c rescan    scanned=0  requests=0  done=true  skipped=up_to_date
Phase 3  evaluate  enriched=9  failed=0  requests=10
```

Resulting candidates, highest confidence first:

```
 65 high    live_arena    friday-tournament-31209936        creator=ZCChessClub
 65 high    live_arena    saturday-tournament-31213760      creator=ZCChessClub
 65 high    live_arena    thursday-tournament-31256790      creator=ZCChessClub
 65 high    live_arena    saturday-tournament-31265992      creator=ZCChessClub
 65 high    live_arena    friday-tournament-31261160        creator=ZCChessClub
 55 medium  live_arena    friday-tournament-31235008        creator=ZCChessClub
 30 medium  live_swiss    ucs-1st-tournament-31230452       creator=UniversitiesChessSociety
  0 low     live_swiss    15--10-rapid-6565847              creator=CHESScom
  0 low     multi_club_arena  los-amigos-of-...-31191482    creator=Pomb113
```

**What this proves.** Six arenas genuinely created by `ZCChessClub` (a confirmed club
admin) were discovered automatically from members' game archives and scored `high`.
The one unrelated tournament with member overlap scored `medium`, and two unrelated
tournaments scored `low`.

**What this does not prove.** No candidate reached `verified`, so in this sample the
automatic-registration threshold (§5) would have registered **nothing**. This is the
conservative outcome, not a failure to detect — but it means the system is, today,
**assisted** discovery rather than hands-off discovery. See §9.

Two runs were needed for the archive phase to appear, because the first run's shim
ignored the Mongo query filter; that was a test-harness bug, fixed, not a product bug.

---

## 4. Confidence levels

Four levels, in `CONFIDENCE_LEVELS`: `low | medium | high | verified`.

| Level | Score | Meaning |
| --- | --- | --- |
| `verified` | >= 85 | Almost certainly a club tournament. Auto-registers as a draft. |
| `high` | 60–84 | Strong evidence; needs one admin decision. |
| `medium` | 30–59 | Plausible; needs a careful admin look. |
| `low` | < 30 | Probably unrelated. Shown only so nothing is hidden. |

---

## 5. Scoring rules (configurable)

Every weight lives in `DEFAULT_RULES` and can be overridden without touching logic:

| Signal | Weight | Rationale |
| --- | --- | --- |
| Creator is a club admin | +55 | The only hard link the API offers. |
| >= 5 linked members | +40 | |
| >= 3 linked members | +30 | |
| >= 2 linked members | +20 | |
| Starts in a club slot (17–20 UTC) | +10 | |
| Name/slug mentions zewail, zcc, zc- | +10 | |
| Daily tournament with no type | −30 | |
| Impersonation hint in name | −40 | |

Replaying the real weights against the real payload shape confirms the live numbers:

```
ZCChessClub arena 18:00, 1 member   65 high    admin + club slot
same, 09:00                         55 medium  admin only
same, no club members               65 high    admin + club slot
```

**The honest caveat**: the 65s come from *creator + start hour*, **not** from member
overlap. A full 99-member tournament scan found only **one** live tournament with >= 2
club members, and it was not a club event. **Member overlap is weak evidence** in this
club, and the scoring reflects that by weighting the creator highest.

`AUTO_REGISTER_LEVEL = 'verified'`. Raising or lowering it changes how much registers
without a human, and nothing else.

---

## 6. Separation from public tournaments

Candidates live in `chesshub_discovery_candidates`, a different collection from
`chesshub_tournaments`. Discovery **never** creates a `ChessHubTournament` document.

The only path from candidate to tournament is an explicit approval, which:

1. registers the slug through the shared register helper;
2. leaves `published: false`, so it stays a draft;
3. still requires a separate **Publish** action to appear publicly.

Rejection only marks the candidate. It creates nothing and removes nothing.

---

## 7. Scheduling and operational safety

**Scheduler**: `vercel.json` → `/api/cron/chesshub-discovery` at `0 18 * * 4,5,6`
(Thursday, Friday and Saturday at 18:00 UTC). There is **no `setInterval` and no
long-lived worker**; the route is the only production driver. Admins can also
trigger a single bounded pass with **Scan now**.

Vercel Hobby permits **one run per day**, so the job fires only on the three club
nights rather than every six hours. Cron expressions are always evaluated in
**UTC**, while Egypt observes daylight-saving time (+02:00 in winter, +03:00 in
summer), so 18:00 UTC lands at **20:00 Cairo in winter** and **21:00 Cairo in
summer** — both inside the 20:00–23:59 tournament window. The route adds a
day-of-week guard resolved in `Africa/Cairo` (`server/clubSchedule.js`): on any
other day it returns `{ success: true, skipped: 'outside_club_schedule' }`
without running discovery.

| Requirement | Implementation |
| --- | --- |
| Bounded requests | `BUDGETS` caps requests **and** wall-clock ms per step (`members` 4/12s, `scan` 50/40s, `archives` 40/40s, `sync` 20/25s), plus a 150 ms minimum spacing. |
| 429 / 5xx backoff | `fetchWithRetry`: 3 attempts, 800 ms then 1600 ms, honours the bound. 404/410 are final and never retried. |
| ETag / Cache-Control | `If-None-Match` is sent and the stored ETag kept; a `304` reuses cached metadata and costs no JSON parse. Chess.com returns `Cache-Control: public, max-age=3600`. |
| Checkpoints | A singleton document holds `members`, `scanCursor` (a username, not an index), per-member `lastScannedMonth`, and `scannedMembersVersion`. |
| Idempotency | Upsert keyed on the canonical slug; `firstDiscoveredAt` is `$setOnInsert`. Re-running duplicates nothing. |
| Overlap | The worker owns a single-flight lock; a concurrent pass is reported `skipped`, never queued. |
| Secret protection | `/api/cron/chesshub-discovery` reuses the existing `CRON_SECRET` + `isValidCronSecret` (timing-safe, Bearer or `?secret=`): **503** if unset, **401** on mismatch. |

A completed scan is not repeated: the live run shows a second pass costing **0
requests** because the member list had not changed.

---

## 8. Admin review UI

The section is titled exactly **"Discovered Tournament Candidates"** and sits above the
registered list. It shows, per candidate: name, confidence level and score, kind,
start time, creator, member overlap, Chess.com registration count, the **evidence
lines that produced the score**, and any sync error. Filters: Awaiting review /
Approved / Rejected / All, plus **Scan now** and a **Open on Chess.com** link.

The copy states plainly that a candidate is not a tournament and that approving
registers a draft.

---

## 9. Limitations — read before trusting this

1. **Only 2 of 126 members** have a linked Chess.com account. Discovery is
   proportional to that number; it is the single biggest lever on coverage.
2. **No verified-level candidate was found** in real data. Automatic registration is
   implemented and tested, but has not fired on our club yet.
3. **Arena ids in archives cannot be resolved.** Archive games link arenas as
   `/tournament/live/redirect-to/{id}`, and `pub/tournament/{id}` returns 404. These
   are **counted** (`unresolvedArenaIds`), never guessed. The live run had 0.
4. **No upcoming tournaments were discoverable.** Across all members' `registered`
   buckets: 0 genuinely upcoming, 68 stuck in `registration` with no `start_time`,
   29 HTTP 500s. Discovery currently finds *past* tournaments reliably and *future*
   ones barely at all. This limits how useful the queue is day to day.
5. **Rate limits are undocumented.** No `Retry-After` or `X-RateLimit-*` headers
   appeared; backoff is by policy, not by server instruction.
6. The member list returned **99** entries in `all_time` against a reported 126.

---

## 10. Tests

| Suite | Tests | Covers |
| --- | --- | --- |
| `chessHubDiscovery.test.js` | 18 | member union, parsing, slug extraction, dedup, scoring, kinds, archive selection, no invented club id, 429/5xx retry, permanent 429, ETag 304 |
| `chessHubDiscoveryWorker.test.js` | 8 | cross-member dedup, idempotent re-run, **resume from cursor**, incremental archives, live scoring, 404 keeps candidate, approval/rejection transitions, budget stop |
| `chessHubDiscoverySchedule.test.js` | 5 | repeated passes converge, completed scan not repeated, member freshness, summary survives a failing step, **single-flight lock** |
| `chessHubDiscoveryRoutes.test.js` | 3 | cron rejects unset/wrong secret (503/401), admin routes need staff, manual registration still protected |
| `chessHubDiscoveryPrecedence.test.js` | 2 | new `/admin/candidates` routes are not captured by `/api/chesshub/:slug` |

36 new tests, all passing. Pre-existing suites (`chessHub`, `chessComApi`,
`routeHandlerScope`, and 24 others) still pass.

**Known pre-existing failure**: `server/chessRatings.test.js` fails 5/5. This was
reproduced on a clean tree with the work stashed, so it predates this task and was
left alone rather than silently "fixed".

---

## 11. Deployment steps

1. Set `CRON_SECRET` in Vercel (documented in `server/.env.example`). Without it the
   cron route returns 503 and discovery simply does not run — it fails closed.
2. Deploy. Vercel registers the `0 18 * * 4,5,6` entry from `vercel.json` on the next
   deployment; existing deployments do not gain crons retroactively. Keep the
   schedule at one run per day while the project is on Hobby — Vercel rejects
   deployments whose crons would run more than once daily.
3. Open **Admin → Chess Hub** and press **Scan now** once to populate the queue
   without waiting for the next club night. **Scan now** is not affected by the
   Thursday-Saturday guard.
4. Watch for two collection sets appearing: `chesshub_discovery_candidates` and
   `chesshub_discovery_state`.

Manual registration is untouched throughout and remains the fallback.
