# ♟️ ZC Chess Club

The official web platform for the **Zewail City Chess Club** — a full member hub covering tournaments, puzzles, a social network, and club administration.

🔗 **Live site:** [zc-chess-club.vercel.app](https://zc-chess-club.vercel.app)

<div align="center">

[https://github.com/user-attachments/assets/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
](https://private-user-images.githubusercontent.com/112729185/650795559-48233ee6-3951-44dc-b42d-66477c88203a.mp4?jwt=eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJnaXRodWIuY29tIiwiYXVkIjoicmF3LmdpdGh1YnVzZXJjb250ZW50LmNvbSIsImtleSI6ImtleTUiLCJleHAiOjE3ODkyNDk4MDUsIm5iZiI6MTc4OTI0OTUwNSwicGF0aCI6Ii8xMTI3MjkxODUvNjUwNzk1NTU5LTQ4MjMzZWU2LTM5NTEtNDRkYy1iNDJkLTY2NDc3Yzg4MjAzYS5tcDQ_WC1BbXotQWxnb3JpdGhtPUFXUzQtSE1BQy1TSEEyNTYmWC1BbXotQ3JlZGVudGlhbD1BS0lBVkNPRFlMU0E1M1BRSzRaQSUyRjIwMjYwOTEyJTJGdXMtZWFzdC0xJTJGczMlMkZhd3M0X3JlcXVlc3QmWC1BbXotRGF0ZT0yMDI2MDkxMlQyMTQ1MDVaJlgtQW16LUV4cGlyZXM9MzAwJlgtQW16LVNpZ25hdHVyZT00ZmUzOTkzMmQ4MzI4NzhiMmQ2OTAzYjlhMjFjYTg0YmVjODBhNzg4NzA1MDI1NWUwNGUyOGU4ODI5M2VhZGZkJlgtQW16LVNpZ25lZEhlYWRlcnM9aG9zdCZyZXNwb25zZS1jb250ZW50LXR5cGU9dmlkZW8lMkZtcDQifQ.nJ__qKC4dEPHh0larcWPSOUb_jOsjvXKszKxek6arl0)
</div>

---

## 📖 About

This is the Zewail City Chess Club's all-in-one platform: members sign up, build a chess profile, join tournaments, solve timed puzzle sets, follow each other, and challenge friends to over-the-board games — while club admins run the whole thing (tournaments, applications, roles, and content) from a dedicated dashboard.

> Built and maintained by [Bosy Ayman](https://github.com/Bosy-Ayman), President of the Zewail City Chess Club (2024 to 2026).

---

## ✨ Features Implemented
[![Architecture diagram](https://gitdiagram.com/diagram-badge.svg)](https://gitdiagram.com/bosy-ayman/zewailcity-chess-club?utm_source=readme&utm_medium=badge)
### 👤 Accounts & Profiles
- Email/password sign-up and login (`bcryptjs` password hashing + JWT sessions)
- Google Sign-In (`google-auth-library`)
- Verified account email changes and Google account linking from Account Settings
- Editable chess profile: FIDE / Chess.com / Lichess ratings & usernames, chess title, favorite opening, bio, playstyle, profile photo upload
- Chess.com public-profile linking with ownership verification via a temporary public Location-field code (not OAuth), plus automatic daily Rapid/Blitz sync; Lichess linking uses OAuth and also syncs ratings daily
- Player progress history for weekly puzzle accuracy, rating changes, and coach-assessed training levels
- Admin-managed user roles and account verification, including Vice Heads for OC, HR, PR, Multimedia, and Training, plus Trainer Members
- Trainer Members can view Club Data & Training Analytics and create or edit puzzle challenges; deleting challenges and removing participants remain limited to existing managers

### 🏆 Tournaments
- Admin-created tournaments with title, dates, time, location, description, and cover image
- Two formats: **Swiss** and **Knockout**, each with dedicated bracket/details pages
- Knockout registration requires at least one FIDE, Chess.com, or Lichess rating on the player's profile for bracket seeding
- Player registration and self-registration, with approve/reject workflow
- Automatic **Swiss-round pairing generation** and **knockout-round generation**
- Match results tracking, editable matches, round rollback ("delete last round")
- Final podium/standings and winner tracking
- Bracket visualization component (Challonge-style)

### ⚔️ Chess Hub
- Every club night on Chess.com becomes a page: who played, where everyone finished, and the games themselves. Published nights live at `/chesshub`, each one at `/chesshub/:slug`, and each player at `/chesshub/player/:key`.
- Chess.com club tournaments are discovered automatically into a review queue (`ChessHubDiscoveryCandidate` and `ChessHubDiscoveryState`), and a committee member approves or rejects each one (`GET /api/chesshub/admin/candidates`, `PUT /api/chesshub/admin/candidates/:slug/approve`, `.../reject`, `POST /api/chesshub/admin/discovery/run`). The `/api/cron/chesshub-discovery` cron runs the scan Thursday to Saturday at 18:00.
- Standings come from Chess.com's published results (`GET /api/chesshub/admin/:slug/fetch-results`, `PUT /api/chesshub/admin/:slug/results`). Rows the club enters by hand win over the automatic ones, and automatic rows fill the remaining places.
- Season points and tiers: every published night adds points, and the total places the member in one of five fixed bands, Pawn 0, Knight 25, Bishop 55, Rook 90, King 140 (`src/utils/chessHubTiers.js`). The bands are fixed numbers, so a member's tier never moves because someone else played.
- The featured game is chosen by a stated rule, not by an engine: the game must be decisive and last at least 20 full moves, and then it is scored. 30+ moves adds 20, 18+ adds 12, 8+ adds 5, a decisive result adds 20, a checkmate finish adds 10, both Elos present adds 5, and a 100+ point upset adds up to 25. Ties break on score, then on plies, then on end time, then on URL. The committee sees that pick marked as suggested in the candidate list and can feature any game by hand; the automatic path never overwrites a hand-picked game (`scoreGameCandidate` and `pickFeaturedGame` in `server/chessHub.js`).
- Achievements: a member's top-three finishes in published nights, on their profile (`GET /api/chesshub/member/:id/achievements`) and by email (`GET /api/chesshub/achievements/:email`).
- Ratings: Chess.com Rapid and Blitz sync daily, Lichess links through OAuth and syncs daily, and FIDE is stored on the profile. `/api/chesshub/ratings-backfill` and `/api/chesshub/identity-repair` exist for repairs.
- The page loads with skeletons instead of empty boxes while its data arrives (`chub-loading-skeleton`).

### 🧩 Puzzle Tournaments
- Admin-built puzzle sets: custom board setup (FEN), mate-in-1/2/3, solution moves, per-puzzle description
- Timed puzzle challenges with a configurable time limit per puzzle
- Optional one-use-per-puzzle hints with a small points penalty, plus live score and puzzle-progress updates
- Interactive move-by-move solution recaps unlock after each challenge deadline
- Opening countdowns, participant deadline reminders, and recap-available notifications
- Participant registration, live leaderboard, and tournament standings
- The Chess Hub's weekly puzzle is a real stored club game, stopped one move before it ended (`src/utils/chessHubPuzzle.js`). It prefers a game that finished in checkmate, because then the answer is a fact rather than a guess.
- Staff can take that puzzle straight into a challenge with "Add this puzzle to a challenge" under the board (`src/components/AddPuzzleToChallenge.jsx`). It converts the game into what a challenge stores, a position plus the winning line in UCI, and posts it to `POST /api/puzzle-tournaments/:id/puzzles`. It only offers itself for mate puzzles, because a challenge asks for mate in N and any other ending would be labelled a lie. A challenge keeps its puzzles inside itself, so the puzzles she adds there are exactly what it runs with.

### 🎓 Training & Masterclasses
- The Club Data & Training Analytics area groups Trainee-role accounts and accepted trainee applications
- Trainers can choose a session date, select the trainees who attended, and review attendance by date
- Session dates are flexible and are not restricted to a particular weekday

### 🌐 Community / Social
- Follow / unfollow other members, with a personal network view
- "Cheer" other members (lightweight kudos/reactions)
- Direct **game challenges** between members (time control, location, message) with accept/decline
- Community-wide stats
- Online/last-seen presence via a heartbeat endpoint
- In-app notifications (new follower, tournament join/start, system messages), with mark-as-read

### 🏅 Top Players
- The community page's leaderboards are built per platform from members who actually connected that platform, so a name never appears on a board it has no rating for (`server/topPlayers.js`, `GET /api/community/top-players`).

### 🛡️ Member Feedback & Warnings
- Members of the committee can leave structured feedback on a member for a period, one entry per author per period (`MemberFeedback`), and raise a warning when it is needed (`MemberWarning`).
- Warnings stay active until they are revoked, and every moderation action is written to `MemberModerationAuditLog`. Revoking is `POST /api/warnings/:warningId/revoke`, and the moderation routes are rate limited.
- The admin panel shows a member's feedback and warning history next to their account.

### 📅 Calendar & History
- Club events calendar with an admin edit view
- Archive/history of past events and tournaments

### 📝 Recruitment & Applications
- Public application forms for joining club departments: **HR, PR, Multimedia, Organizing Committee, Trainer, Trainee**
- Admin applications table with accept/reject status management

### 📰 Announcements
- Announcements are stored in the database (`Announcement`), not written into the page. Each one has a title, slug, body, category, optional picture, an optional link and link label, a pin flag, and a status of draft or published.
- Public reads: `GET /api/announcements` returns published items only, `GET /api/announcements/:slug` returns one, and `GET /api/announcements/:slug/image` serves the stored picture bytes with the stored content type. Drafts are invisible on all three.
- The homepage news card reads the same API, so publishing an announcement updates the homepage without a deploy. The full list is at `/announcements` and each announcement has its own page at `/announcements/:slug`, both in the site shell, and both reachable from the navigation.
- Admin editing: `POST /api/admin/announcements`, `PUT /api/admin/announcements/:id`, `POST /api/admin/announcements/:id/image`, `PUT /api/admin/announcements/:id/publish` and `DELETE /api/admin/announcements/:id`. Publishing, unpublishing and deleting require an admin; the rest of the committee can write and save drafts.
- The editor is the Announcements tab in the admin panel (`src/components/AnnouncementAdmin.jsx`), styled in the admin's own language: the list on the left with a Published or Draft badge per row and a picture thumbnail, the editor on the right with title, body, category, link, link label, the pin checkbox and a picture that previews before it is published. Save draft is the only submit; publishing is a separate press, so a draft cannot go public by accident.
- Tabs live in the URL: opening `/admin?tab=announcements` goes straight there, and pressing a tab rewrites the URL so the address bar always names the tab on screen and a shared link opens the tab it claims.

### 🛠 Admin Dashboard
- Centralized panel to manage tournaments, puzzle tournaments, applications, users, roles, and contact inquiries
- Visual puzzle board editor (place pieces, set mate-in, record correct moves)

### ✉️ Email Delivery
- One place decides who club mail comes from and where a reply goes (`server/mailIdentity.js`). Replies default to `chesszc@zewailcity.edu.eg`, the inbox the club actually reads, and both the From and the Reply-To can be overridden with `MAIL_REPLY_TO`, `RESEND_FROM`, `SMTP_FROM` or `SMTP_USER`.
- Mail is sent through Resend when `RESEND_API_KEY` is set, and through SMTP otherwise.
- Every send is logged (`EmailSendLog`), daily counters are kept per account (`EmailDailyCounter`), per-member preferences are honoured (`EmailPreference`), and delivery events are recorded (`EmailWebhookEvent`).
- Anything that cannot go out immediately is queued (`EmailQueueJob`) and drained by the `/api/cron/email-queue` cron, five jobs at a time.
- Match and fixture mail is planned in `server/matchNotices.js`: one notice per fixture, so re-saving a board does not announce it twice, plus correction notices and the 15 minute reminder.

### 📄 Site Pages
- Home, About, Club Roles, Contact Us (with an inbox on the admin side), Chess Hub, Announcements, Privacy Policy, Terms of Service, custom 404 page

---

## 🛠 Tech Stack

**Frontend**
- React 19 (Create React App) + React Router v7
- `react-chessboard` + `chess.js` — interactive boards for puzzles/games
- `react-calendar` — events calendar
- `react-xarrows` — tournament bracket connectors
- `react-confetti` — celebratory UI moments
- `lucide-react` — icons

**Backend**
- Node.js + Express 5, MongoDB + Mongoose
- JWT auth + `bcryptjs` password hashing
- Google OAuth (`google-auth-library`)

**Deployment**
- Vercel (`vercel.json`, `/api` serverless entrypoint wrapping the Express app)

---

## 📁 Project Structure

```
ZewailCity-Chess-Club/
├── api/              # Vercel serverless entrypoint (wraps the Express app)
├── public/           # Static assets, images, team/winner photos
├── server/           # Express backend — all routes & Mongoose models (server.js)
├── src/
│   ├── components/   # Shared UI (Header, Footer, LoginModal, ChallongeBracket, ...)
│   ├── pages/        # Route-level pages (Tournaments, Admin, Community, ...)
│   └── utils/
├── vercel.json
└── package.json
```

---

## 🚀 Getting Started

### Prerequisites
- Node.js (LTS recommended)
- npm
- A MongoDB connection string (local or Atlas)

### Installation

```bash
git clone https://github.com/Bosy-Ayman/ZewailCity-Chess-Club.git
cd ZewailCity-Chess-Club
npm install
```

### Environment Variables

Create a `.env` file inside `server/` with:

```env
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=your_jwt_secret
GOOGLE_CLIENT_ID=your_google_oauth_client_id
PORT=5000
# Optional for local Lichess OAuth callbacks:
# CLIENT_URL=http://localhost:3000
```

For Vercel deployments, also set `CRON_SECRET` in the project environment variables. Daily Vercel crons use it to securely sync linked chess-platform ratings and dispatch puzzle deadline and recap notifications; local development uses the server's scheduler.

### Running Locally

Start the backend:

```bash
npm run server
```

In a separate terminal, start the frontend:

```bash
npm start
```

The app runs at `http://localhost:3000` and proxies API calls to `http://localhost:5000`.

### Available Scripts

| Command          | Description                               |
|------------------|--------------------------------------------|
| `npm start`      | Runs the React app in development mode    |
| `npm run server` | Runs the Express backend (with `--watch`) |
| `npm run build`  | Builds the frontend for production        |
| `npm test`       | Runs the test suite                       |

---

## 🌐 Deployment

Deployed on **Vercel** — `api/index.js` wraps the Express app as a serverless function, and `vercel.json` configures routing/build.

---

## 📈 Operations

The site runs on one Vercel serverless function, so every API request costs the same Active CPU budget. On the Hobby plan that budget is four hours of Fluid Active CPU a month, and the club has already hit it: 4h 25m of CPU over 224K invocations paused the whole deployment until Vercel lifted it and raised the team's allowance three times over, to twelve hours, until January 10, 2027. Caching is therefore not an optimisation here, it is what keeps the site up.

What keeps the cost down:

- **Edge caching.** `EDGE_CACHE_RULES` in `server/server.js` sets `s-maxage` and `stale-while-revalidate` per route, so a repeat anonymous view is served by Vercel's edge without running the function at all. The rules cover the homepage payload, the Chess Hub and its subroutes, tournaments and the live board, puzzle challenges, announcements, the member list, member avatars, community endpoints, history, and the calendar. Windows run from 30 seconds for a profile to 300 seconds for history and avatars.
- **Signed-in traffic bypasses it.** The middleware skips any request carrying an `Authorization` header or a cookie, so member-specific responses are never served from the edge, and it only acts on `GET`.
- **The member list is memoised.** `GET /api/users` scans every user and every completed tournament, which is the heaviest public read in the app. For anonymous visitors the result is now built once per instance per minute instead of once per request, on top of the edge cache.
- **One payload per page where it matters.** The homepage makes a single call to `/api/homepage`, which returns the tournaments, the live board, the puzzle challenges and the members together; the separate calls in that file are only a fallback for when the combined endpoint fails.

Scheduled jobs, from `vercel.json`:

| Cron | Schedule | What it does |
| --- | --- | --- |
| `/api/cron/email-queue` | daily, 06:00 | drains queued email (`EmailQueueJob`), five jobs at a time |
| `/api/cron/chesshub-discovery` | Thursday to Saturday, 18:00 | scans the Chess.com club for new tournaments and fills the review queue |
| `/api/cron/chesshub-results` | Thursday to Saturday, 22:00 | pulls results for published nights and applies the featured-game rule |

When adding a public read endpoint, add it to `EDGE_CACHE_RULES` in the same change, and keep anything member-specific behind the auth header so the middleware keeps skipping it.

---

## 🤝 Contributing

1. Fork the repo
2. Create a feature branch (`git checkout -b feature/your-feature`)
3. Commit your changes
4. Push and open a Pull Request

---

## 📄 License

MIT — see [LICENSE](./LICENSE).

---

## 👤 Author

**Bosy Ayman** — President, Zewail City Chess Club (2024 - 2026) · [GitHub](https://github.com/Bosy-Ayman)
