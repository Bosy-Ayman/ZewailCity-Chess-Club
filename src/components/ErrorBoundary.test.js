import React from "react";
import { render, screen } from "@testing-library/react";
import ErrorBoundary from "./ErrorBoundary";

const Boom = () => {
  throw new Error("render blew up");
};

// A render error used to leave the member on a blank page.
test("a throwing screen shows a readable message and a reload button", () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  render(
    <ErrorBoundary>
      <Boom />
    </ErrorBoundary>
  );
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByText(/Something went wrong on this page/i)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Reload/i })).toBeTruthy();
  spy.mockRestore();
});

test("children render normally when nothing throws", () => {
  render(
    <ErrorBoundary>
      <p>all good</p>
    </ErrorBoundary>
  );
  expect(screen.getByText("all good")).toBeTruthy();
});
