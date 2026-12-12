import React, { useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import Header from "../components/Header";
import LoginModal from "../components/LoginModal";
import { hasStoredSession } from "../utils/session";

// Where a member lands when a page they asked for needs a session.
//
// The sign-in form is a modal everywhere else in the site, so this page opens that same modal
// over a plain page. The address the member was trying to reach travels in ?next=, and the
// modal reloads the page after a successful sign-in, so the mount check below sends them on
// to it. A member who is already signed in never sees the modal.
const LoginPage = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const requested = searchParams.get("next") || "";
  const next = requested.startsWith("/") && !requested.startsWith("//") && !requested.startsWith("/\\")
    ? requested
    : "/";

  if (hasStoredSession()) {
    return <Navigate to={next} replace />;
  }

  return (
    <div className="puzzle-challenge-root">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={() => setSidebarOpen((open) => !open)} />
      <main style={{ minHeight: "60vh" }} />
      <LoginModal onClose={() => navigate("/", { replace: true })} />
    </div>
  );
};

export default LoginPage;
