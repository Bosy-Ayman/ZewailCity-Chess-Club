import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TraineeAttendanceTable from "./TraineeAttendanceTable";

const makeResponse = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data
});

describe("TraineeAttendanceTable", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("adminToken", "trainer-token");
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("saves the selected attendees for a specific session date", async () => {
    let saved = false;
    const fetchMock = jest.spyOn(global, "fetch").mockImplementation(async (url, options = {}) => {
      if (String(url).includes("/api/training/attendance") && options.method === "PUT") {
        saved = true;
        return makeResponse({ updatedCount: 1 });
      }
      return makeResponse({
        trainees: [{ email: "trainee@example.com", name: "New Player" }],
        attendance: saved ? [{ traineeEmail: "trainee@example.com", present: true }] : [],
        canMarkAttendance: true
      });
    });

    render(<TraineeAttendanceTable />);

    fireEvent.change(screen.getByLabelText("Session date"), {
      target: { value: "2026-11-28" }
    });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Mark New Player as attended" }));
    fireEvent.click(screen.getByRole("button", { name: "Save attendance" }));

    await waitFor(() => {
      const request = fetchMock.mock.calls.find(([, options]) => options?.method === "PUT");
      expect(request).toBeDefined();
      const payload = JSON.parse(request[1].body);
      expect(payload.sessionDate).toBe("2026-11-28");
      expect(new Date(`${payload.sessionDate}T00:00:00.000Z`).getUTCDay()).toBe(6);
      expect(payload.attendance).toEqual([{ email: "trainee@example.com", present: true }]);
    });
    expect(await screen.findByText(/Attendance saved for/)).toBeInTheDocument();
  });

  test("does not mistake an attendance access error for an empty trainee group", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(makeResponse(
      { error: "Sign in to view trainee attendance" },
      401
    ));

    render(<TraineeAttendanceTable />);

    expect(await screen.findByText("Attendance roster unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No trainee applicants or accounts found")).not.toBeInTheDocument();
    expect(screen.getByText("Sign in to view trainee attendance")).toBeInTheDocument();
  });
});
