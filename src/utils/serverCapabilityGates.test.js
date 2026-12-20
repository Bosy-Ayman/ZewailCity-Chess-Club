const fs = require("fs");
const path = require("path");

// Every staff endpoint names the capability it needs. These tests read server/server.js and
// check that the gates are still the ones the capability table intends, so a route can never
// quietly lose its guard or fall back to a hand-written role list.

const serverSource = fs.readFileSync(path.join(__dirname, "..", "..", "server", "server.js"), "utf8");

const EXPECTED_GATES = {
  "get /api/applications": "applications.review",
  "delete /api/applications/:id": "applications.review",
  "put /api/applications/:id/status": "applications.review",
  "get /api/admin/announcements": "announcements.manage",
  "post /api/admin/announcements": "announcements.manage",
  "put /api/admin/announcements/:id": "announcements.manage",
  "post /api/admin/announcements/:id/image": "announcements.manage",
  "put /api/admin/announcements/:id/publish": "announcements.publish",
  "delete /api/admin/announcements/:id": "announcements.publish",
  "put /api/admin/manage-user": "users.manage",
  "get /api/users/registered-emails": "users.view",
  "post /api/club-history": "history.manage",
  "delete /api/club-history/:stableId": "history.manage",
  "delete /api/users/:id": "users.delete",
  "get /api/tournaments/:id/bracket.png": "exports.download",
  "get /api/tournaments/:id/bracket-poster.png": "exports.download",
  "get /api/tournaments/:id/bracket-split.png": "exports.download",
  "get /api/tournaments/:id/pairings/tomorrow.png": "exports.sheets",
  "get /api/chesshub/admin": "chesshub.manage",
  "post /api/chesshub/admin/register": "chesshub.manage",
  "put /api/chesshub/admin/:slug": "chesshub.manage",
  "get /api/chesshub/admin/:slug/fetch-results": "chesshub.manage",
  "put /api/chesshub/admin/:slug/results": "chesshub.manage",
  "get /api/chesshub/admin/:slug/game-candidates": "chesshub.manage",
  "put /api/chesshub/admin/:slug/featured-game": "chesshub.manage",
  "put /api/chesshub/admin/:slug/publish": "chesshub.manage",
  "delete /api/chesshub/admin/:slug": "chesshub.delete",
  "get /api/chesshub/admin/candidates": "chesshub.manage",
  "put /api/chesshub/admin/candidates/:slug/approve": "chesshub.manage",
  "put /api/chesshub/admin/candidates/:slug/reject": "chesshub.manage",
  "post /api/chesshub/admin/discovery/run": "chesshub.manage",
  "post /api/chesshub/admin/results-backfill": "chesshub.manage",
  "get /api/admin/chesscom/lookup": "members.chesscom",
  "get /api/admin/members/search": "members.chesscom",
  "put /api/admin/members/:id/chesscom-username": "members.chesscom",
  "delete /api/admin/members/:id/chesscom-username": "members.chesscom",
  "get /api/admin/tournament-feedback": "tournament.feedback.view",
  "get /api/tournaments/:id/players-availability": "tournament.manage",
  "put /api/tournaments/:id/players": "tournament.manage",
  "put /api/tournaments/:id/matches": "tournament.manage",
  "put /api/tournaments/:id/matches/:matchId": "tournament.manage",
  "post /api/tournaments/:id/matches/:matchId/schedule-notice": "tournament.manage",
  "post /api/tournaments/:id/matches/:matchId/send-15min-reminder": "tournament.manage",
  "delete /api/tournaments/:id/matches": "tournament.manage",
  "post /api/tournaments/:id/generate-swiss-round": "tournament.manage",
  "post /api/tournaments/:id/generate-knockout-round": "tournament.manage",
  "delete /api/tournaments/:id/rounds/last": "tournament.manage",
  "delete /api/tournaments/:id/players/:playerName": "tournament.manage",
  "post /api/tournaments": "tournament.manage",
  "delete /api/tournaments/:id": "tournament.manage",
  "put /api/tournaments/:id": "tournament.manage",
  "post /api/tournaments/:id/broadcast-winner": "tournament.manage",
  "post /api/certificates/send-email": "tournament.manage",
  "post /api/tournaments/:id/send-certificates": "tournament.manage",
  "post /api/puzzle-tournaments/:id/send-certificates": "puzzle.manage",
  "post /api/puzzle-tournaments": "puzzle.create",
  "delete /api/puzzle-tournaments/:id/participants/:email": "puzzle.manage",
  "put /api/puzzle-tournaments/:id": "puzzle.edit",
  "delete /api/puzzle-tournaments/:id": "puzzle.manage",
  "post /api/puzzle-tournaments/:id/puzzles": "puzzle.edit",
  "delete /api/puzzle-tournaments/:id/puzzles/:puzzleIdOrIndex": "puzzle.edit",
  "post /api/puzzle-tournaments/:id/broadcast-winner": "puzzle.manage",
  "post /api/admin/broadcast-notification": "broadcast.send",
  "get /api/admin/broadcast-logs": "broadcast.send",
  "delete /api/admin/broadcast-logs/:id": "broadcast.delete",
  "get /api/contact": "inquiries.manage",
  "put /api/contact/:id/read": "inquiries.manage",
  "delete /api/contact/:id": "inquiries.manage"
};

const routeLine = (method, routePath) => {
  const start = serverSource.indexOf(`app.${method}('${routePath}'`);
  if (start === -1) return "";
  return serverSource.slice(start, serverSource.indexOf("\n", start));
};

describe("the server's capability gates", () => {
  test("every staff endpoint is behind the capability the table assigns it", () => {
    const wrong = [];
    Object.entries(EXPECTED_GATES).forEach(([route, capability]) => {
      const [method, routePath] = route.split(" ");
      const line = routeLine(method, routePath);
      if (!line.includes(`requireCapability('${capability}')`)) {
        wrong.push(`${route} should need ${capability}`);
      }
    });
    expect(wrong).toEqual([]);
  });

  test("no endpoint is left on a hand-written role list", () => {
    expect(serverSource).not.toMatch(/requireAdmin\b/);
    expect(serverSource).not.toMatch(/requireTournamentStaff\b/);
    expect(serverSource).not.toMatch(/TOURNAMENT_STAFF_ROLES/);
    expect(serverSource).not.toMatch(/ADMIN_ROLES/);
  });

  test("the public puzzle read gives answers to puzzle staff only", () => {
    // Two reads serve a puzzle challenge to the public; both must decide staff-ness from the
    // capability table, not from a list of role names.
    const staffChecks = serverSource.match(/userHasCapability\(viewer, 'puzzle\.view'\)/g) || [];
    expect(staffChecks.length).toBe(2);
  });

  test("the removed database diagnostic route is gone", () => {
    expect(serverSource).not.toContain("/api/db-test");
    expect(serverSource).not.toMatch(/mongodb(\+srv)?:\/\/[a-z0-9]+:[^<\s]/i);
  });

  test("assigning club roles stays behind its own capability", () => {
    expect(serverSource).toContain("hasCapability(req.authCapabilities || [], 'roles.manage')");
  });
});
