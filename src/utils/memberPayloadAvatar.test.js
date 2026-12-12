const { toPublicUser } = require("../../server/publicUser");
const { buildClubTopPlayers } = require("../../server/topPlayers");

// A member payload without avatarUrl is what let four surfaces fall back to a placeholder.
// These tests fail if the payload stops carrying it.

describe("member payloads carry the face", () => {
  test("a public member with a linked Chess.com account gets an avatarUrl on our own origin", () => {
    const user = toPublicUser({
      _id: "507f1f77bcf86cd799439011",
      name: "Youssef Nassar",
      profileImage: "",
      chessComProfileLinked: true,
      chessComUsername: "yousufnassar",
      chessComAvatarUrl: "https://images.chesscomfiles.com/uploads/v1/user/1.jpg"
    });
    expect(user.avatarUrl).toBe("/api/members/507f1f77bcf86cd799439011/photo");
  });

  test("an uploaded photo is handed over as-is", () => {
    const user = toPublicUser({ _id: "abc", name: "Has Photo", profileImage: "data:image/png;base64,AAA" });
    expect(user.avatarUrl).toBe("data:image/png;base64,AAA");
  });

  test("a member with no picture at all gets an empty avatarUrl, so the card keeps its initials", () => {
    const user = toPublicUser({ _id: "abc", name: "No Picture", profileImage: "" });
    expect(user.avatarUrl).toBe("");
  });

  test("the Club Top Players entries carry avatarUrl too", () => {
    const boards = buildClubTopPlayers([{
      _id: "u2",
      name: "Youssef Nassar",
      email: "youssef@zewailcity.edu.eg",
      chessComProfileLinked: true,
      chessComUsername: "yousufnassar",
      chessComRapidRating: 1824,
      chessComLastSyncedAt: "2026-12-10T09:00:00.000Z"
    }]);
    const entry = boards.chessComRapid[0];
    expect(entry.avatarUrl).toBe("/api/members/u2/photo");
  });
});
