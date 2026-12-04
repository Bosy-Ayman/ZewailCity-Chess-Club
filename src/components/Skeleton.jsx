import React from "react";
import "./Skeleton.css";

export const SkeletonBox = ({
  width = "100%",
  height = "16px",
  borderRadius = "8px",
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
    borderRadius={rounded ? "14px" : "50%"}
    className={`zc-skeleton-avatar ${rounded ? "zc-skeleton-avatar--rounded" : ""} ${className}`.trim()}
  />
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
          <SkeletonBox width="100%" height="32px" borderRadius="10px" />
        </div>
        <SkeletonBox width="100%" height="36px" borderRadius="10px" />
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
          <SkeletonBox width="88%" height="34px" borderRadius="8px" />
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
          <SkeletonBox width="100%" height="38px" borderRadius="10px" />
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
          <SkeletonBox width="96px" height="14px" />
        </div>
        <SkeletonBox width="32px" height="16px" />
        <div className="zc-skeleton-match-player" style={{ justifyContent: "flex-end" }}>
          <SkeletonBox width="96px" height="14px" />
          <SkeletonAvatar size={40} />
        </div>
      </div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: "10px", alignItems: "stretch" }}>
      <SkeletonBox width="100%" height="44px" borderRadius="12px" />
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
      </div>
    </div>
    <CardGridSkeleton count={3} minHeight={170} />
  </div>
);
