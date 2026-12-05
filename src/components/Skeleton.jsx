import React from "react";
import "./Skeleton.css";

export const SkeletonBox = ({
  width = "100%",
  height = "16px",
  borderRadius = "var(--zc-skeleton-radius, 10px)",
  className = "",
  style = {},
}) => (
  <span
    aria-hidden="true"
    className={`zc-skeleton-shimmer ${className}`.trim()}
    style={{
      display: "block",
      width,
      height,
      borderRadius,
      ...style,
    }}
  />
);

export const SkeletonAvatar = ({ size = 48, rounded = false, className = "" }) => (
  <SkeletonBox
    width={`${size}px`}
    height={`${size}px`}
    borderRadius={rounded ? "var(--zc-skeleton-radius, 10px)" : "50%"}
    className={`zc-skeleton-avatar ${rounded ? "zc-skeleton-avatar--rounded" : ""} ${className}`.trim()}
  />
);

/**
 * 1:1 match for Community.jsx .community-member-card
 */
export const CommunityMemberGridSkeleton = ({ count = 6 }) => (
  <div className="zc-skeleton-community-grid" role="status" aria-label="Loading community members">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="zc-skeleton-community-card">
        <div className="zc-skeleton-community-header">
          <SkeletonAvatar size={64} />
          <div className="zc-skeleton-community-badges">
            <SkeletonBox width="88px" height="22px" borderRadius="999px" />
            <SkeletonBox width="108px" height="20px" borderRadius="999px" />
          </div>
        </div>
        <div className="zc-skeleton-community-body">
          <SkeletonBox width="58%" height="20px" />
          <SkeletonBox width="86%" height="13px" />
          <SkeletonBox width="54%" height="13px" />
          <div className="zc-skeleton-chips-row">
            <SkeletonBox width="74px" height="22px" borderRadius="6px" />
            <SkeletonBox width="82px" height="22px" borderRadius="6px" />
          </div>
          <SkeletonBox width="100%" height="34px" borderRadius="10px" />
        </div>
        <div className="zc-skeleton-community-footer">
          <SkeletonBox width="100%" height="34px" borderRadius="8px" />
          <SkeletonBox width="100%" height="34px" borderRadius="8px" />
          <SkeletonBox width="100%" height="34px" borderRadius="8px" />
          <SkeletonBox width="100%" height="34px" borderRadius="8px" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * 1:1 match for HomePage.jsx .tactician-card
 */
export const TacticianGridSkeleton = ({ count = 3 }) => (
  <div className="zc-skeleton-tacticians-grid" role="status" aria-label="Loading tacticians">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="zc-skeleton-tactician-card">
        <div className="zc-skeleton-community-header">
          <SkeletonAvatar size={56} />
          <div className="zc-skeleton-community-badges">
            <SkeletonBox width="84px" height="20px" borderRadius="999px" />
            <SkeletonBox width="96px" height="18px" borderRadius="999px" />
          </div>
        </div>
        <div className="zc-skeleton-community-body">
          <SkeletonBox width="62%" height="19px" />
          <SkeletonBox width="82%" height="13px" />
          <div className="zc-skeleton-chips-row">
            <SkeletonBox width="68px" height="20px" borderRadius="4px" />
            <SkeletonBox width="72px" height="20px" borderRadius="4px" />
          </div>
          <SkeletonBox width="100%" height="32px" borderRadius="10px" />
        </div>
        <div className="zc-skeleton-tactician-footer">
          <SkeletonBox width="100%" height="36px" borderRadius="10px" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * 1:1 match for Tournaments.jsx .t-card
 */
export const TournamentCardGridSkeleton = ({ count = 3 }) => (
  <div className="zc-skeleton-tournaments-grid" role="status" aria-label="Loading tournaments">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="zc-skeleton-tournament-card">
        <div className="zc-skeleton-tournament-banner">
          <div className="zc-skeleton-chips-row">
            <SkeletonBox width="88px" height="24px" borderRadius="999px" />
            <SkeletonBox width="76px" height="24px" borderRadius="999px" />
          </div>
        </div>
        <div className="zc-skeleton-tournament-body">
          <SkeletonBox width="76%" height="22px" />
          <div className="zc-skeleton-tournament-meta">
            <SkeletonBox width="100%" height="38px" />
            <SkeletonBox width="100%" height="38px" />
            <SkeletonBox width="100%" height="38px" />
            <SkeletonBox width="100%" height="38px" />
          </div>
          <SkeletonBox width="92%" height="14px" />
          <SkeletonBox width="64%" height="14px" />
        </div>
        <div className="zc-skeleton-tournament-actions">
          <SkeletonBox width="100%" height="40px" borderRadius="10px" />
          <SkeletonBox width="44px" height="40px" borderRadius="10px" />
        </div>
      </div>
    ))}
  </div>
);

export const CardGridSkeleton = ({ count = 4, minHeight = 224 }) => (
  <div className="zc-skeleton-card-grid" role="status" aria-label="Loading cards">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="zc-skeleton-card" style={{ minHeight }}>
        <div className="zc-skeleton-card-head">
          <SkeletonAvatar size={52} />
          <div className="zc-skeleton-card-meta">
            <SkeletonBox width="45%" height="14px" />
            <SkeletonBox width="70%" height="12px" />
          </div>
        </div>
        <div className="zc-skeleton-card-body">
          <SkeletonBox width="82%" height="18px" />
          <SkeletonBox width="60%" height="13px" />
          <SkeletonBox width="100%" height="32px" />
        </div>
        <SkeletonBox width="100%" height="36px" />
      </div>
    ))}
  </div>
);

export const TableSkeleton = ({ rows = 5 }) => (
  <div role="status" aria-label="Loading table">
    <div className="zc-skeleton-table-wrap">
      <div className="zc-skeleton-table-header">
        <SkeletonBox width="60%" height="14px" />
        <SkeletonBox width="70%" height="14px" />
        <SkeletonBox width="65%" height="14px" />
        <SkeletonBox width="55%" height="14px" />
        <SkeletonBox width="50%" height="14px" />
        <SkeletonBox width="75%" height="14px" />
      </div>
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="zc-skeleton-table-row">
          <SkeletonBox width="78%" height="16px" />
          <SkeletonBox width="70%" height="14px" />
          <SkeletonBox width="65%" height="14px" />
          <SkeletonBox width="72%" height="24px" borderRadius="999px" />
          <SkeletonBox width="42%" height="14px" />
          <SkeletonBox width="88%" height="34px" />
        </div>
      ))}
    </div>
    <div className="zc-skeleton-mobile-cards">
      {Array.from({ length: Math.min(rows, 4) }).map((_, idx) => (
        <div key={idx} className="zc-skeleton-mobile-card">
          <div style={{ display: "flex", justifyContent: "space-between", gap: "12px" }}>
            <SkeletonBox width="62%" height="18px" />
            <SkeletonBox width="72px" height="22px" borderRadius="999px" />
          </div>
          <SkeletonBox width="84%" height="13px" />
          <SkeletonBox width="52%" height="13px" />
          <SkeletonBox width="100%" height="38px" />
        </div>
      ))}
    </div>
  </div>
);

export const LiveTournamentSkeleton = () => (
  <div className="zc-skeleton-live-banner" role="status" aria-label="Loading live tournament">
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <SkeletonBox width="170px" height="24px" borderRadius="999px" />
      <SkeletonBox width="88%" height="26px" />
      <SkeletonBox width="74%" height="18px" />
    </div>
    <div className="zc-skeleton-match-list">
      <div className="zc-skeleton-match-item">
        <div className="zc-skeleton-match-player">
          <SkeletonAvatar size={40} />
          <SkeletonBox width="78px" height="14px" />
        </div>
        <SkeletonBox width="28px" height="16px" />
        <div className="zc-skeleton-match-player" style={{ justifyContent: "flex-end" }}>
          <SkeletonBox width="78px" height="14px" />
          <SkeletonAvatar size={40} />
        </div>
      </div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: "10px", alignItems: "stretch" }}>
      <SkeletonBox width="100%" height="44px" />
      <SkeletonBox width="70%" height="14px" style={{ margin: "0 auto" }} />
    </div>
  </div>
);

export const ProfileSkeleton = () => (
  <div className="zc-skeleton-profile-shell" role="status" aria-label="Loading profile">
    <div className="zc-skeleton-profile-hero">
      <SkeletonAvatar size={96} />
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "10px", width: "100%" }}>
        <SkeletonBox width="220px" height="26px" />
        <SkeletonBox width="160px" height="14px" />
        <SkeletonBox width="75%" height="14px" />
        <div className="zc-skeleton-chips-row">
          <SkeletonBox width="88px" height="24px" borderRadius="999px" />
          <SkeletonBox width="96px" height="24px" borderRadius="999px" />
        </div>
      </div>
    </div>
    <CardGridSkeleton count={3} minHeight={180} />
  </div>
);

export const ChessRookLoader = () => (
  <div className="zc-rook-loader" role="status" aria-label="Loading page">
    <div className="zc-rook-spinner" aria-hidden="true">♜</div>
  </div>
);

export const RoutePageSkeleton = () => (
  <div className="zc-skeleton-route-shell" role="status" aria-label="Loading page">
    <SkeletonBox width="180px" height="24px" borderRadius="999px" />
    <SkeletonBox width="60%" height="34px" />
    <SkeletonBox width="82%" height="16px" />
    <CardGridSkeleton count={3} minHeight={210} />
  </div>
);

export const HistoryArchiveSkeleton = ({ count = 4 }) => (
  <div className="zc-skeleton-history-grid" role="status" aria-label="Loading club archives">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="zc-skeleton-history-card">
        <SkeletonBox width="100%" height="150px" />
        <SkeletonBox width="40%" height="14px" />
        <SkeletonBox width="80%" height="20px" />
        <SkeletonBox width="65%" height="14px" />
      </div>
    ))}
  </div>
);

export const PuzzleArenaSkeleton = () => (
  <div className="zc-skeleton-puzzle-shell" role="status" aria-label="Loading puzzle arenas">
    <SkeletonBox width="210px" height="28px" />
    <SkeletonBox width="68%" height="16px" />
    <CardGridSkeleton count={3} minHeight={230} />
  </div>
);

export const BracketSkeleton = () => (
  <div className="zc-skeleton-bracket" role="status" aria-label="Loading tournament bracket">
    {[4, 2, 1].map((matchesInRound, colIdx) => (
      <div key={colIdx} className="zc-skeleton-bracket-col">
        {Array.from({ length: matchesInRound }).map((_, mIdx) => (
          <div key={mIdx} className="zc-skeleton-bracket-match">
            <SkeletonBox width="75%" height="14px" />
            <SkeletonBox width="62%" height="14px" />
          </div>
        ))}
      </div>
    ))}
  </div>
);

export const ListRowsSkeleton = ({ rows = 4, showAvatar = true }) => (
  <div className="zc-skeleton-list" role="status" aria-label="Loading list">
    {Array.from({ length: rows }).map((_, idx) => (
      <div key={idx} className="zc-skeleton-list-row">
        {showAvatar && <SkeletonAvatar size={34} />}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "6px", minWidth: 0 }}>
          <SkeletonBox width="65%" height="14px" />
          <SkeletonBox width="42%" height="11px" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * 1:1 match for ClubTopPlayers.jsx 6-board leaderboard grid
 */
export const ClubTopPlayersSkeleton = ({ boards = 6, rowsPerBoard = 3 }) => (
  <div className="zc-skeleton-top-players-grid" role="status" aria-label="Loading club top players">
    {Array.from({ length: boards }).map((_, boardIdx) => (
      <div key={boardIdx} className="zc-skeleton-top-players-card">
        <div className="zc-skeleton-top-players-header">
          <SkeletonBox width="48%" height="17px" />
          <SkeletonBox width="66px" height="20px" borderRadius="999px" />
        </div>
        <div className="zc-skeleton-top-players-rows">
          {Array.from({ length: rowsPerBoard }).map((__, rowIdx) => (
            <div key={rowIdx} className="zc-skeleton-top-players-row">
              <SkeletonBox width="24px" height="22px" borderRadius="6px" />
              <SkeletonAvatar size={36} />
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "5px", minWidth: 0 }}>
                <SkeletonBox width="68%" height="13px" />
                <SkeletonBox width="46%" height="10px" />
              </div>
              <SkeletonBox width="46px" height="22px" borderRadius="8px" />
            </div>
          ))}
        </div>
      </div>
    ))}
  </div>
);
