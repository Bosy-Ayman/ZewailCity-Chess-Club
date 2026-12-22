import React, { useState } from "react";
import { Link } from "react-router-dom";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { can } from "../utils/adminAccess";
import CclAdminPanel from "./CclAdminPanel";
import "./CclTeams.css";

// The admin page for the Collegiate League. It is a page of its own so the public page carries
// nothing administrative. A session without the capability does not see a hidden panel: it gets a
// refusal, and the server refuses the same requests behind it.
export default function CclAdmin() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isAdmin = can("ccl.manage");

  return (
    <div className="ccl-page">
      <Header sidebarOpen={sidebarOpen} toggleSidebar={setSidebarOpen} />
      <main className="ccl-main">
        <header className="ccl-hero">
          <p className="ccl-eyebrow">Collegiate League</p>
          <h1>League admin</h1>
          <p className="ccl-lede">
            Requests, players, teams and the season itself. The public page is at{" "}
            <Link to="/ccl">/ccl</Link>.
          </p>
        </header>

        {isAdmin ? (
          <CclAdminPanel />
        ) : (
          <section className="ccl-card">
            <div className="ccl-card-head">
              <h2>This page is for club admins</h2>
            </div>
            <p className="ccl-hint">
              Your account does not have the league admin role. If it should, ask a club admin to grant it
              from Club Roles. Everything a player needs is on the <Link to="/ccl">Collegiate League page</Link>.
            </p>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
