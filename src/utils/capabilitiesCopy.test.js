const fs = require("fs");
const path = require("path");

// server/capabilities.js is the permission table's source, because the API function has to
// carry it inside its own bundle. The browser gets a byte-for-byte copy under src/, which CRA
// can import. This test is the guard against the two drifting apart: run
// `npm run sync-capabilities` after editing the source.
test("the browser copy of the capability table matches the server source", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "server", "capabilities.js"), "utf8");
  const copy = fs.readFileSync(path.join(__dirname, "capabilities.js"), "utf8");
  expect(copy).toBe(source);
});
