const fs = require("fs");
const path = require("path");
const { resolveMemberAvatar } = require("./memberAvatar");

// The avatar problem that started this: a member with a Chess.com face and no uploaded photo
// showed a placeholder everywhere except his profile, because each surface read profileImage
// itself and gave up. These tests are the guard: one resolver, no component reading
// profileImage to build a face, and member payloads that carry avatarUrl.

const RENDER_DIRS = ["pages", "components"];
const SRC = path.join(__dirname, "..");

const renderBypasses = () => {
  const problems = [];
  RENDER_DIRS.forEach((dir) => {
    const folder = path.join(SRC, dir);
    fs.readdirSync(folder).filter((f) => f.endsWith(".jsx")).forEach((file) => {
      const lines = fs.readFileSync(path.join(folder, file), "utf8").split("\n");
      lines.forEach((line, index) => {
        if (!line.includes("profileImage")) return;
        if (line.includes("raw-photo")) return;
        const buildsAFace = /src=/.test(line) || /backgroundImage/.test(line) || /url\(/.test(line);
        if (buildsAFace) problems.push(`${file}:${index + 1}: ${line.trim().slice(0, 90)}`);
      });
    });
  });
  return problems;
};

describe("the avatar rule", () => {
  test("no component builds a face from profileImage, bypassing the resolver", () => {
    expect(renderBypasses()).toEqual([]);
  });

  test("the resolver prefers the member's own photo, then the server's avatarUrl, then the fallback", () => {
    expect(resolveMemberAvatar({ profileImage: "/own.png", avatarUrl: "/api/x" }, "/fallback.png")).toBe("/own.png");
    expect(resolveMemberAvatar({ profileImage: "", avatarUrl: "/api/members/1/photo" }, "/fallback.png")).toBe("/api/members/1/photo");
    expect(resolveMemberAvatar({ profileImage: "", avatarUrl: "" }, "/fallback.png")).toBe("/fallback.png");
    expect(resolveMemberAvatar({}, "")).toBe("/Icons/unknown.png");
    expect(resolveMemberAvatar(null, "/fallback.png")).toBe("/fallback.png");
  });
});
