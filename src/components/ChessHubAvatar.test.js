import { fireEvent, render, screen } from "@testing-library/react";
import ChessHubAvatar from "./ChessHubAvatar";

// A member's own picture, then the Chess.com face, then the initials. Each failure
// must step to the next source instead of leaving a broken image on the page.
describe("ChessHubAvatar", () => {
  test("shows the member's own picture first", () => {
    render(<ChessHubAvatar src="https://cdn.example/own.png" fallbackSrc="https://cdn.example/chesscom.png" name="Ahmed Gamal" />);
    
    const img = document.querySelector("img");
    expect(img.getAttribute("src")).toBe("https://cdn.example/own.png");
  });

  test("falls back to the Chess.com picture when the own picture fails", () => {
    render(<ChessHubAvatar src="https://cdn.example/own.png" fallbackSrc="https://cdn.example/chesscom.png" name="Ahmed Gamal" />);
    fireEvent.error(document.querySelector("img"));
    expect(document.querySelector("img").getAttribute("src")).toBe("https://cdn.example/chesscom.png");
  });

  test("falls back to initials when both pictures fail", () => {
    render(<ChessHubAvatar src="https://cdn.example/own.png" fallbackSrc="https://cdn.example/chesscom.png" name="Ahmed Gamal" />);
    fireEvent.error(document.querySelector("img"));
    fireEvent.error(document.querySelector("img"));
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("AG")).toBeTruthy();
  });

  test("renders initials when there is no picture at all", () => {
    render(<ChessHubAvatar name="dixon1213" />);
    expect(screen.getByText("DI")).toBeTruthy();
  });
});
