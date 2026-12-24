import React from "react";
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom";
import OnlinePresenceWidget from './components/OnlinePresenceWidget';
import InstallPrompt from './components/InstallPrompt';


import HomePage from './pages/HomePage';
import Signup from './pages/SignUp';
import ContactUs from './pages/ContactUs';
import AboutUs from './pages/About';
import Tournaments from './pages/Tournaments';
import Profile from './pages/Profile';
import LoginPage from './pages/LoginPage';
import { hasStoredSession, signInPathFor } from './utils/session';
import PuzzleChallenge from './pages/PuzzleChallenge';
import ClubRoles from './pages/ClubRoles';
import Calendar from './pages/Calendar.jsx';
import History from './pages/History';
import Community from './pages/Community';
import NotFound from './pages/NotFound.jsx';
import Notifications from './pages/Notifications';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import TournamentDetails from './pages/TournamentDetails';
// A team-tournament preview that ships its own sample data: no API, no database, no auth.
import TeamPreview from './pages/TeamPreview';
import Messages from './pages/Messages';
import MessagesPushBanner from './components/MessagesPushBanner';
import TournamentDetailsKnockout from './pages/TournamentDetailsKnockout';
import CalendarEdit from './pages/CalendarEdit.jsx';
import MultimediaForm from './pages/MultimediaForm';
import HRForm from './pages/HRForm';
import OCMemberForm from './pages/OCMemberForm';
import OCHeadForm from './pages/OCHeadForm';
import TrainerForm from './pages/TrainerForm';
import TraineeForm from './pages/TraineeForm';
import PRForm from './pages/PRForm';
import SoftwareDevForm from './pages/SoftwareDevForm';
import Admin from './pages/Admin';
import ChessHubPage, { ChessHubTournamentDetails } from './pages/ChessHub';
import CclTeams from './pages/CclTeams';
import ChessHubPlayerPage from './pages/ChessHubPlayer';


// API Base URL - works for both local and production
export const API_URL = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000');

// A member page: without a session the visitor is sent to sign-in and brought back to exactly
// the address they asked for, with its query string intact (?id=, ?email=, ?tab=). The page
// component is never mounted, so no profile content can flash before the redirect.
function RequireSession({ children }) {
  const location = useLocation();
  if (!hasStoredSession()) {
    return <Navigate to={signInPathFor(location)} replace />;
  }
  return children;
}

// The team-tournament preview is a page with its own sample data and no server at all, so
// the online-presence widget and the notifications banner stay off it: nothing on that page
// may call the API.
function PresenceUnlessPreview() {
  const location = useLocation();
  if (location.pathname === '/team-preview') return null;
  return <OnlinePresenceWidget />;
}

function BannerUnlessPreview() {
  const location = useLocation();
  if (location.pathname === '/team-preview') return null;
  return <MessagesPushBanner />;
}

function App() {
  return (
    <Router>
      <PresenceUnlessPreview />
      <BannerUnlessPreview />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/community" element={<Community />} />
        <Route path="/trainingsessions" element={<Navigate to="/admin?tab=training-tracks" replace />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/contact" element={<ContactUs />} />
        <Route path="/about" element={<AboutUs />} />
        <Route path="/tournaments" element={<Tournaments />} />
        <Route path="/profile" element={<RequireSession><Profile /></RequireSession>} />
        <Route path="/notifications" element={<RequireSession><Notifications /></RequireSession>} />
        <Route path="/messages" element={<RequireSession><Messages /></RequireSession>} />
        <Route path="/puzzlechallenge" element={<PuzzleChallenge />} />
        <Route path="/clubroles" element={<ClubRoles />} />
        <Route path="/tournamentdetails" element={<TournamentDetails />} />
        <Route path="/team-preview" element={<TeamPreview />} />
        <Route path="/tournamentdetailsKnockout" element={<TournamentDetailsKnockout />} />
        <Route path="/ccl" element={<CclTeams />} />
        <Route path="/ccl/admin" element={<Navigate to="/ccl#ccl-admin" replace />} />
        <Route path="/chesshub" element={<ChessHubPage />} />
        <Route path="/chesshub/player/:key" element={<ChessHubPlayerPage />} />
        <Route path="/chesshub/:slug" element={<ChessHubTournamentDetails />} />
        <Route path="/chesshub/t/:slug" element={<ChessHubTournamentDetails />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/calendaredit" element={<CalendarEdit />} />
        <Route path="/archive" element={<Navigate to="/history?tab=events" replace />} />
        <Route path="/history" element={<History />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/terms" element={<TermsOfService />} />
        
        {/* Application Forms */}
        <Route path="/apply/multimedia" element={<MultimediaForm />} />
        <Route path="/apply/hr" element={<HRForm />} />
        <Route path="/apply/pr" element={<PRForm />} />
        <Route path="/apply/oc-member" element={<OCMemberForm />} />
        <Route path="/apply/oc-head" element={<OCHeadForm />} />
        <Route path="/apply/trainer" element={<TrainerForm />} />
        <Route path="/apply/trainee" element={<TraineeForm />} />
        <Route path="/apply/software-development" element={<SoftwareDevForm />} />
        <Route path="/apply/software-dev" element={<SoftwareDevForm />} />
        <Route path="/apply/dev" element={<SoftwareDevForm />} />
        <Route path="/applicationtable" element={<Navigate to="/admin?tab=applications" replace />} />
        <Route path="/createtournament" element={<Navigate to="/admin?tab=add-tournament" replace />} />
        <Route path="/createchampionship" element={<Navigate to="/admin?tab=add-tournament" replace />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/member-reviews/:id" element={<Navigate to="/profile?tab=reviews" replace />} />

        {/* 404 Catch-all */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      <InstallPrompt />
    </Router>
  );
}

export default App;
