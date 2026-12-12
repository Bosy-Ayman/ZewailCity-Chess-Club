import { safeFetchJson } from "./api";
import { withAuthHeader } from "./authHeaders";

const base = process.env.REACT_APP_API_URL || (process.env.NODE_ENV === "production" ? "" : window.location.origin);
const fetchHome = (headers) => safeFetchJson(`${base}/api/homepage`, { headers });
const fetchStats = () => safeFetchJson(`${base}/api/home-hero-stats`, {}, { timeoutMs: 6000, retries: 0 });
let initialHome;
let initialStats;

export function startHomeRequests() {
  const headers = withAuthHeader();
  const home = fetchHome(headers);
  const stats = fetchStats();
  initialHome = { home, authorization: headers.Authorization };
  initialStats = stats;
  // React takes ownership on mount. Handled here too in case a route redirects first.
  home.catch(() => {});
  stats.catch(() => {});
}

export function loadHome() {
  const headers = withAuthHeader();
  const initial = initialHome;
  initialHome = undefined;
  return initial && initial.authorization === headers.Authorization ? initial.home : fetchHome(headers);
}

export function loadHomeHeroStats() {
  const initial = initialStats;
  initialStats = undefined;
  return initial || fetchStats();
}
