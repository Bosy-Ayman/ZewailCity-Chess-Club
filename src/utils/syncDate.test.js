import { formatSyncDate } from "./syncDate";

describe("formatSyncDate", () => {
  test("prints nothing when there is no date, instead of a placeholder", () => {
    expect(formatSyncDate(null)).toBe("");
    expect(formatSyncDate(undefined)).toBe("");
    expect(formatSyncDate("")).toBe("");
    expect(formatSyncDate("not-a-date")).toBe("");
  });

  test("prints the day a rating was synced", () => {
    expect(formatSyncDate("2026-12-10T09:00:00.000Z")).toMatch(/^Synced /);
    expect(formatSyncDate("2026-12-10T09:00:00.000Z")).toMatch(/2026/);
  });
});
