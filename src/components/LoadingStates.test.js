import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  CardGridSkeleton,
  CommunityMemberGridSkeleton,
  TacticianGridSkeleton,
  TournamentCardGridSkeleton,
  TableSkeleton,
  LiveTournamentSkeleton,
  ProfileSkeleton,
  ChessRookLoader,
  RoutePageSkeleton,
  HistoryArchiveSkeleton,
  PuzzleArenaSkeleton,
  BracketSkeleton,
  ListRowsSkeleton,
} from "./Skeleton";
import LazyImage from "./LazyImage";
import DataErrorBanner from "./DataErrorBanner";

describe("Loading skeletons, LazyImage, and DataErrorBanner", () => {
  test("renders fixed-size skeleton loaders for community, tacticians, tournaments, tables, and profiles", () => {
    const { container } = render(
      <div>
        <CommunityMemberGridSkeleton count={2} />
        <TacticianGridSkeleton count={2} />
        <TournamentCardGridSkeleton count={2} />
        <CardGridSkeleton count={2} minHeight={224} />
        <TableSkeleton rows={3} />
        <LiveTournamentSkeleton />
        <ProfileSkeleton />
      </div>
    );

    expect(screen.getByLabelText("Loading community members")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading tacticians")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading tournaments")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Loading cards").length).toBe(2);
    expect(screen.getByLabelText("Loading table")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading live tournament")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading profile")).toBeInTheDocument();
    expect(container.querySelectorAll(".zc-skeleton-community-card").length).toBe(2);
    expect(container.querySelectorAll(".zc-skeleton-tactician-card").length).toBe(2);
    expect(container.querySelectorAll(".zc-skeleton-tournament-card").length).toBe(2);
  });

  test("renders shape-matched skeletons for routes, history, puzzles, bracket, and list rows", () => {
    render(
      <div>
        <ChessRookLoader />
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

  test("LazyImage skips blur for default/missing avatars, blurs real images until loaded, and clears blur on error", () => {
    const { container, rerender } = render(
      <LazyImage src="/Icons/unknown.png" alt="Default avatar" width={64} height={64} circle />
    );

    expect(container.querySelector(".zc-lazy-image-wrap")).toHaveClass("is-loaded");
    expect(container.querySelector(".zc-lazy-image-placeholder")).toBeNull();

    rerender(
      <LazyImage src="https://example.com/player.jpg" alt="Real avatar" width={64} height={64} circle />
    );
    const img = screen.getByAltText("Real avatar");
    expect(img).toHaveAttribute("width", "64");
    expect(img).toHaveAttribute("height", "64");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(container.querySelector(".zc-lazy-image-wrap")).not.toHaveClass("is-loaded");
    expect(container.querySelector(".zc-lazy-image-placeholder")).not.toBeNull();

    fireEvent.load(img);
    expect(container.querySelector(".zc-lazy-image-wrap")).toHaveClass("is-loaded");

    rerender(
      <LazyImage src="https://example.com/broken.jpg" alt="Broken avatar" width={64} height={64} circle />
    );
    const brokenImg = screen.getByAltText("Broken avatar");
    expect(container.querySelector(".zc-lazy-image-wrap")).not.toHaveClass("is-loaded");
    fireEvent.error(brokenImg);
    expect(container.querySelector(".zc-lazy-image-wrap")).toHaveClass("is-loaded");
    expect(brokenImg).toHaveAttribute("src", "/Icons/unknown.png");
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
