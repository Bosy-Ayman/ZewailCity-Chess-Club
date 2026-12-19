import React, { useState, useEffect } from "react";
import { X } from "lucide-react";
import "./LoginModal.css";
import { safeFetchJson } from "../utils/api";

const API_BASE = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
const GOOGLE_CLIENT_ID = process.env.REACT_APP_GOOGLE_CLIENT_ID || "963065836254-h2pdhhkdgt5c9p4vim5ervkdc13iqhl9.apps.googleusercontent.com";

export default function LoginModal({ onClose }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [googleHint, setGoogleHint] = useState(false);

  const handleGoogleLoginSuccess = async (response) => {
    try {
      const data = await safeFetchJson(`${API_BASE}/api/admin/google-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: response.credential })
      });

      localStorage.setItem("adminToken", data.token);
      localStorage.setItem("adminEmail", data.user.email);
      localStorage.setItem("userRole", data.user.role);
      if (data.user.clubRoles) localStorage.setItem("userClubRoles", JSON.stringify(data.user.clubRoles));

      // Decode Google JWT to get profile picture and name
      try {
        const payload = JSON.parse(atob(response.credential.split('.')[1]));
        if (payload.picture) localStorage.setItem("userAvatar", payload.picture);
        if (payload.name) localStorage.setItem("userName", payload.name);
      } catch (e) { /* ignore decode errors */ }

      onClose();
      window.location.reload();
    } catch (err) {
      setErrorMessage(err.message);
    }
  };

  useEffect(() => {
    const initializeGoogle = () => {
      if (window.google && window.google.accounts) {
        const btnEl = document.getElementById("google-modal-signin-btn");
        if (!btnEl) return;
        const containerW = btnEl.parentElement?.clientWidth || 320;
        const targetW = Math.max(240, Math.min(containerW, 360));

        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: handleGoogleLoginSuccess,
          // Ask Chrome to run the account chooser itself (FedCM) instead of opening a window.
          // A standalone app or an in-app browser blocks the popup, and a blocked popup looks
          // exactly like a dead button: the press registers and nothing happens. FedCM is
          // browser UI, so there is nothing to block. Browsers without it ignore these flags
          // and keep the popup, which is the right fallback.
          use_fedcm_for_button: true,
          use_fedcm_for_prompt: true
        });
        window.google.accounts.id.renderButton(
          btnEl,
          { theme: "filled_blue", size: "large", width: targetW, shape: "rectangular", logo_alignment: "left" }
        );
      }
    };

    if (window.google) {
      initializeGoogle();
    } else {
      const interval = setInterval(() => {
        if (window.google) {
          initializeGoogle();
          clearInterval(interval);
        }
      }, 100);
      return () => clearInterval(interval);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Google draws its button inside its own iframe. A press that lands in that frame never
  // reaches this handler, so this only runs when the press hit the frame's padding or something
  // sitting over it: exactly the case where the button looks pressable and nothing happens.
  // Asking Google for the chooser directly turns a silent dead press into the account screen,
  // or, when Google cannot show it, into a line of text that says what to do instead.
  const handleGoogleAreaClick = () => {
    const googleId = window.google && window.google.accounts && window.google.accounts.id;
    if (!googleId || typeof googleId.prompt !== "function") {
      setGoogleHint(true);
      return;
    }
    try {
      googleId.prompt((notification) => {
        if (!notification) return;
        if (notification.isNotDisplayed && notification.isNotDisplayed()) setGoogleHint(true);
        else if (notification.isSkippedMoment && notification.isSkippedMoment()) setGoogleHint(true);
      });
    } catch (error) {
      setGoogleHint(true);
    }
  };

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    setIsLoading(true);

    try {
      const data = await safeFetchJson(`${API_BASE}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });

      localStorage.setItem("adminToken", data.token);
      localStorage.setItem("adminEmail", data.user.email);
      localStorage.setItem("userRole", data.user.role);
      if (data.user.clubRoles) localStorage.setItem("userClubRoles", JSON.stringify(data.user.clubRoles));
      if (data.user.name) localStorage.setItem("userName", data.user.name);
      if (data.user.picture) localStorage.setItem("userAvatar", data.user.picture);
      onClose();
      window.location.reload();
    } catch (err) {
      setErrorMessage(err.message || "Invalid email or password.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-modal-overlay" onClick={onClose}>
      <div className="login-modal-card" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close-btn" onClick={onClose} aria-label="Close sign in modal">
          <X size={18} />
        </button>

        <header className="login-modal-header">
          <h2 className="login-modal-title">Sign In</h2>
          <p className="login-modal-subtitle">Log in to your ZC Chess Club account</p>
        </header>

        {errorMessage && (
          <div className="login-modal-error">
            {errorMessage}
          </div>
        )}

        <form className="login-modal-form" onSubmit={handleEmailSubmit}>
          <div className="modal-input-group">
            <input
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="modal-input-group">
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="login-modal-btn" disabled={isLoading}>
            {isLoading ? "Logging in..." : "Log In"}
          </button>
        </form>

        <div className="login-modal-divider">
          <span>OR</span>
        </div>

        <div className="google-signin-container" onClick={handleGoogleAreaClick}>
          <div id="google-modal-signin-btn"></div>
        </div>
        {googleHint && (
          <p className="login-modal-google-hint" role="status">
            Google&apos;s sign-in window didn&apos;t open. Sign in with your email and password
            below, or open this page in Chrome.
          </p>
        )}

        <p className="login-modal-footer">
          Don't have an account?{" "}
          <a href="/signup" onClick={(e) => { e.preventDefault(); onClose(); window.location.href="/signup"; }}>
            Sign Up
          </a>
        </p>
      </div>
    </div>
  );
}
