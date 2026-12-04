import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  CardGridSkeleton,
  TableSkeleton,
  LiveTournamentSkeleton,
  ProfileSkeleton,
  RoutePageSkeleton,
  HistoryArchiveSkeleton,
  PuzzleArenaSkeleton,
  BracketSkeleton,
  ListRowsSkeleton,
} from "./Skeleton";
import LazyImage from "./LazyImage";
import DataErrorBanner from "./DataErrorBanner";

describe("Loading skeletons, LazyImage, and DataErrorBanner", () => {
  test("renders fixed-size skeleton loaders for cards, tables, live tournaments, and profiles", () => {
    const { container } = render(
      <div>
        <CardGridSkeleton count={2} minHeight={224} />
        <TableSkeleton rows={3} />
        <LiveTournamentSkeleton />
        <ProfileSkeleton />
      </div>
    );

    expect(screen.getAllByLabelText("Loading cards").length).toBe(2);
    expect(screen.getByLabelText("Loading table")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading live tournament")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading profile")).toBeInTheDocument();
    expect(container.querySelectorAll(".zc-skeleton-card").length).toBe(5);
  });

  test("renders shape-matched skeletons for routes, history, puzzles, bracket, and list rows", () => {
    render(
      <div>
        <RoutePageSkeleton />
        <HistoryArchiveSkeleton count={2} />
        <PuzzleArenaSkeleton />
        <BracketSkeleton />
        <ListRowsSkeleton rows={2} />
      </div>
    );

    expect(screen.getByLabelText("Loading page")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading club archives")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading puzzle arenas")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading tournament bracket")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading list")).toBeInTheDocument();
  });

  test("LazyImage sets explicit dimensions, lazy loading, and removes blur on load", () => {
    const { container } = render(
      <LazyImage src="/Icons/unknown.png" alt="Player avatar" width={56} height={56} circle />
    );

    const img = screen.getByAltText("Player avatar");
    expect(img).toHaveAttribute("width", "56");
    expect(img).toHaveAttribute("height", "56");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(container.querySelector(".zc-lazy-image-wrap")).not.toHaveClass("is-loaded");

    fireEvent.load(img);
    expect(container.querySelector(".zc-lazy-image-wrap")).toHaveClass("is-loaded");
  });

  test("DataErrorBanner shows stale-data notice and triggers retry", () => {
    const onRetry = jest.fn();
    render(
      <DataErrorBanner
        message="Slow 3G timeout"
        hasCachedData
        onRetry={onRetry}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Showing last saved data");
    expect(screen.getByRole("alert")).toHaveTextContent("Slow 3G timeout");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
