import React, { Suspense, lazy } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import OnlinePresenceWidget from './components/OnlinePresenceWidget';
import { RoutePageSkeleton } from './components/Skeleton';
const HomePage = lazy(() => import('./pages/HomePage'));
const Signup = lazy(() => import('./pages/SignUp'));
const ContactUs = lazy(() => import('./pages/ContactUs'));
const AboutUs = lazy(() => import('./pages/About'));
const Tournaments = lazy(() => import('./pages/Tournaments'));
const Profile = lazy(() => import('./pages/Profile'));
const PuzzleChallenge = lazy(() => import('./pages/PuzzleChallenge'));
const ClubRoles = lazy(() => import('./pages/ClubRoles'));
const TournamentDetails = lazy(() => import('./pages/TournamentDetails'));
const TournamentDetailsKnockout = lazy(() => import('./pages/TournamentDetailsKnockout'));
const Calendar = lazy(() => import('./pages/Calendar.jsx'));
const CalendarEdit = lazy(() => import('./pages/CalendarEdit.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));
const MultimediaForm = lazy(() => import('./pages/MultimediaForm'));
const HRForm = lazy(() => import('./pages/HRForm'));
const OCMemberForm = lazy(() => import('./pages/OCMemberForm'));
const OCHeadForm = lazy(() => import('./pages/OCHeadForm'));
const TrainerForm = lazy(() => import('./pages/TrainerForm'));
const TraineeForm = lazy(() => import('./pages/TraineeForm'));
const PRForm = lazy(() => import('./pages/PRForm'));
const SoftwareDevForm = lazy(() => import('./pages/SoftwareDevForm'));
const Admin = lazy(() => import('./pages/Admin'));
const History = lazy(() => import('./pages/History'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const Community = lazy(() => import('./pages/Community'));
// API Base URL - works for both local and production
export const API_URL = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000');

function App() {
  return (
    <Router>
      <OnlinePresenceWidget />
      <Suspense fallback={<RoutePageSkeleton />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/community" element={<Community />} />
        <Route path="/trainingsessions" element={<Navigate to="/admin?tab=training-tracks" replace />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/contact" element={<ContactUs />} />
        <Route path="/about" element={<AboutUs />} />
        <Route path="/tournaments" element={<Tournaments />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/puzzlechallenge" element={<PuzzleChallenge />} />
        <Route path="/clubroles" element={<ClubRoles />} />
        <Route path="/tournamentdetails" element={<TournamentDetails />} />
        <Route path="/tournamentdetailsKnockout" element={<TournamentDetailsKnockout />} />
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

        {/* 404 Catch-all */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </Router>
  );
}

export default App;
