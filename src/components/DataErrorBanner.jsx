import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import "./DataErrorBanner.css";

const DataErrorBanner = ({
  message = "Could not refresh data.",
  hasCachedData = false,
  onRetry,
  isRetrying = false,
  className = "",
}) => {
  if (!message) return null;

  return (
    <div
      role="alert"
      className={`zc-data-error-banner ${hasCachedData ? "zc-data-error-banner--stale" : ""} ${className}`.trim()}
    >
      <div className="zc-data-error-content">
        <AlertTriangle size={18} className="zc-data-error-icon" aria-hidden="true" />
        <div>
          <p className="zc-data-error-title">
            {hasCachedData
              ? "Showing last saved data — connection issue"
              : "Unable to load latest data"}
          </p>
          <p className="zc-data-error-desc">{message}</p>
        </div>
      </div>
      {typeof onRetry === "function" && (
        <button
          type="button"
          className="zc-data-retry-btn"
          onClick={onRetry}
          disabled={isRetrying}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{isRetrying ? "Retrying..." : "Retry"}</span>
        </button>
      )}
    </div>
  );
};

export default DataErrorBanner;
