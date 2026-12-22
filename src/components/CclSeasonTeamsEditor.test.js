import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import CclSeasonTeamsEditor from "./CclSeasonTeamsEditor";

const seasons = [
  {
    name: "Fall 2026",
    status: "past",
    teams: [
      {
        key: "ZCST",
        name: "ZCST",
        placement: "Champions",
        division: 16,
        captain: "OSAMA MOHAMED",
        squad: [{ name: "RAPHAEL SAMY", rating: 1742 }],
        matches: [{ stage: "Final", round: "Final", opponent: "TAMUG", score: "9-7", result: "Won" }],
        result: { division: 16, placement: "Champions", won: true, summary: "Beat TAMUG 9-7." }
      }
    ]
  },
  { name: "Spring 2027", status: "current", teams: [] }
];

test("lists the seasons and the teams inside them", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} />);
  expect(screen.getByText(/Fall 2026 · finished/)).toBeInTheDocument();
  expect(screen.getByText(/Spring 2027 · in progress/)).toBeInTheDocument();
  expect(screen.getByText("ZCST")).toBeInTheDocument();
  expect(screen.getByText(/Champions/)).toBeInTheDocument();
});

test("opens a team for editing with its own players and matches", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} />);
  fireEvent.click(screen.getByText("Edit"));
  expect(screen.getByDisplayValue("ZCST")).toBeInTheDocument();
  expect(screen.getByDisplayValue("Champions")).toBeInTheDocument();
  expect(screen.getByDisplayValue("RAPHAEL SAMY")).toBeInTheDocument();
  expect(screen.getByDisplayValue("TAMUG")).toBeInTheDocument();
  expect(screen.getByText("Save team")).toBeInTheDocument();
});

test("a new team starts empty and can take players", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} />);
  fireEvent.click(screen.getByText("Add team"));
  expect(screen.getByText("Add this team")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Add player"));
  expect(screen.getByPlaceholderText("Name as the league published it")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Add match"));
  expect(screen.getByPlaceholderText("Opponent")).toBeInTheDocument();
});
