import React from "react";

// The last line of defence: if any screen throws while rendering, the member sees a readable
// message and a reload button instead of a blank page. The app had no boundary at all, so one
// bad render left a white screen with nothing to read and no way back.
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Kept for the console, not shown: the member gets a sentence, not a stack trace.
    if (typeof console !== "undefined" && console.error) {
      console.error("The club site hit an error while rendering:", error, info);
    }
  }

  render() {
    if (!this.state.error) return this.props.children;

    const message = String((this.state.error && this.state.error.message) || "").slice(0, 200);

    return (
      <div
        role="alert"
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#14120e",
          color: "#f5f1e8",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          padding: "24px",
          textAlign: "center"
        }}
      >
        <div style={{ maxWidth: "440px" }}>
          <h1 style={{ margin: "0 0 10px", fontSize: "1.15rem", color: "#f3c144" }}>
            Something went wrong on this page
          </h1>
          <p style={{ margin: "0 0 16px", fontSize: "0.9rem", lineHeight: 1.55, color: "#a89f91" }}>
            The rest of the club site still works. Reload this page; if it comes back the same,
            sign out and in again from the menu.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              background: "#f3c144",
              color: "#14120e",
              border: 0,
              borderRadius: "8px",
              padding: "11px 20px",
              fontWeight: 800,
              fontSize: "0.9rem",
              cursor: "pointer"
            }}
          >
            Reload
          </button>
          {message && (
            <p style={{ margin: "16px 0 0", fontSize: "0.72rem", color: "#6b6358", wordBreak: "break-word" }}>
              {message}
            </p>
          )}
        </div>
      </div>
    );
  }
}
