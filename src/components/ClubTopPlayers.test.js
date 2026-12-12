import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ClubTopPlayers, { formatSyncDate } from "./ClubTopPlayers";

describe("ClubTopPlayers", () => {
  // A rating that arrived without a date prints nothing at all: a placeholder told the reader
  // the club's data was broken when the rating itself was fine.
  test("no sync date means no line, not a placeholder", () => {
    expect(formatSyncDate(null)).toBe("");
    expect(formatSyncDate("")).toBe("");
    expect(formatSyncDate("not-a-date")).toBe("");
    expect(formatSyncDate("2026-12-10T09:00:00.000Z")).toMatch(/^Synced /);
  });

  test("renders shared skeleton while loading", () => {
    render(
      <MemoryRouter>
        <ClubTopPlayers isLoading boards={null} />
      </MemoryRouter>
    );

    expect(screen.getByRole("status", { name: /loading club top players/i })).toBeInTheDocument();
  });

  test("renders 6 boards with Top Player badge for rank 1, default avatar, and empty state", () => {
    const boards = {
      chessComRapid: [
        {
          rank: 1,
          _id: "u1",
          name: "Salma",
          profileImage: "",
          rating: 1950,
          lastSyncedAt: "2026-12-01T10:00:00.000Z",
        },
        {
          rank: 2,
          _id: "u2",
          name: "Omar",
          profileImage: "https://example.com/omar.png",
          rating: 1820,
          lastSyncedAt: null,
        },
      ],
      chessComBlitz: [],
      chessComBullet: [],
      lichessRapid: [],
      lichessBlitz: [],
      lichessBullet: [],
    };

    render(
      <MemoryRouter>
        <ClubTopPlayers boards={boards} isLoading={false} />
      </MemoryRouter>
    );

    expect(screen.getByText("Club Top Players")).toBeInTheDocument();
    expect(screen.getByText("Top Player")).toBeInTheDocument();
    expect(screen.getByText("1950")).toBeInTheDocument();
    expect(screen.getByAltText("Salma").getAttribute("src")).toBe("/Icons/unknown.png");
    expect(screen.getAllByText("No connected players yet")).toHaveLength(2);

    fireEvent.click(screen.getByRole("tab", { name: "All (6)" }));
    expect(screen.getAllByText("No connected players yet")).toHaveLength(5);
  });
});
