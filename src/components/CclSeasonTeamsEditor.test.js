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

test("opens a team for editing with its own players", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} />);
  fireEvent.click(screen.getByText("Edit"));
  expect(screen.getByDisplayValue("ZCST")).toBeInTheDocument();
  expect(screen.getByDisplayValue("Champions")).toBeInTheDocument();
  expect(screen.getByDisplayValue("RAPHAEL SAMY")).toBeInTheDocument();
  expect(screen.getByText("Save team")).toBeInTheDocument();
});

test("a new team starts empty and can take players", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} />);
  fireEvent.click(screen.getByText("Add team"));
  expect(screen.getByText("Add this team")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Add player"));
  expect(screen.getByPlaceholderText("Name as the league published it")).toBeInTheDocument();
  // Matches are not entered in the panel any more; a team's recorded matches are kept as they are.
  expect(screen.queryByText("Add match")).not.toBeInTheDocument();
  expect(screen.queryByText("Matches")).not.toBeInTheDocument();
});

test("the picker adds a real member, never a typed name", async () => {
  const rows = [
    { _id: "abc123", name: "Raphael Robeir", chessComUsername: "stockfish-bot12", lichessUsername: "" },
    { _id: "def456", name: "Kareem Samy 202201039", chessComUsername: "", lichessUsername: "" }
  ];
  const fetchMock = jest.fn(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => rows,
    text: async () => JSON.stringify(rows)
  }));
  global.fetch = fetchMock;

  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} requests={[]} />);
  fireEvent.click(screen.getByText("Add team"));
  const search = screen.getByPlaceholderText(/Search the app's members/);
  fireEvent.focus(search);
  await new Promise((r) => setTimeout(r, 50));
  fireEvent.change(search, { target: { value: "raph" } });

  // the member appears in the picker before anything is added to the squad
  const member = await screen.findByText("Raphael Robeir");
  expect(member).toBeInTheDocument();
  const addButtons = screen.getAllByText("Add");
  fireEvent.click(addButtons[addButtons.length - 1]);

  expect(screen.getByDisplayValue("Raphael Robeir")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalled();
});

test("the picked season carries its own pictures, and only the two the page shows", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} requests={[]} />);
  expect(screen.getByText("Banner")).toBeInTheDocument();
  expect(screen.getByText("Winning squad")).toBeInTheDocument();
  // The league's prize table and calendar are a link now, not pictures we host.
  expect(screen.queryByText("Prize table")).not.toBeInTheDocument();
  expect(screen.queryByText("Calendar")).not.toBeInTheDocument();
  expect(screen.getAllByText(/Resized to 1600px and compressed/).length).toBe(2);
});

test("the season's dates and official link are edited in the same place", () => {
  render(<CclSeasonTeamsEditor seasons={seasons} onChanged={() => {}} requests={[]} />);
  expect(screen.getByText(/Official Chess.com page for this season/)).toBeInTheDocument();
  expect(screen.getByText("Registration closes")).toBeInTheDocument();
  expect(screen.getByText("Save season details")).toBeInTheDocument();
});
