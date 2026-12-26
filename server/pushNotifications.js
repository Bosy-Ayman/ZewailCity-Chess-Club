// Web Push: the payload, the key handling and the pruning, kept apart from the routes so the
// parts that can be wrong can be tested without a browser or a database.
//
// iOS note: Web Push on iOS only works once the site has been added to the home screen (iOS
// 16.4 and later). On desktop Chrome, Edge and Firefox it works directly. Nothing here can
// change that; the client checks for it and says so plainly instead of failing silently.

// web-push 4 ships as an ES module ("type": "module" in its package.json), so a plain
// require() of it throws ERR_REQUIRE_ESM on the Node versions Vercel runs, even though the
// package is installed. A dynamic import() loads it on every Node version. It is imported once
// and remembered; everything below uses the sync view, and the routes await ensureWebPush()
// before they need the library.
let webpush = null;
let webpushLoadError = null;
let webpushLoading = null;

let webpushImporter = () => import('web-push');

// Test seam: pretend the library is missing, so the guarded path can be pinned.
const __setWebPushImporter = (importer) => {
  webpushImporter = importer;
  webpush = null;
  webpushLoadError = null;
  webpushLoading = null;
};

const importWebPush = () => {
  if (webpush) return Promise.resolve(webpush);
  if (!webpushLoading) {
    webpushLoading = webpushImporter()
      .then((mod) => {
        webpush = mod && mod.default ? mod.default : mod;
        webpushLoadError = null;
        return webpush;
      })
      .catch((error) => {
        webpushLoadError = error;
        webpushLoading = null;
        console.error('web-push could not be loaded; push notifications are off:', error.message);
        return null;
      });
  }
  return webpushLoading;
};

const ensureWebPush = () => importWebPush();
const loadWebPush = () => webpush;

// The category of a load failure, for the one-word reason in the 503 body.
const webpushLoadCode = () => (webpushLoadError ? String(webpushLoadError.code || webpushLoadError.name || 'load') : null);

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'https://zc-chess-club.vercel.app';
const MESSAGE_TAG = 'zc-message';

// The payload a message notification carries. Short on purpose: a desktop notification shows
// a title, a line or two, and opens one page when clicked.
const buildMessagePush = ({ fromName, body, url }) => ({
  title: `${fromName || 'New message'} · ZC Chess Club`,
  body: String(body || '').slice(0, 160),
  url: url || '/messages',
  tag: MESSAGE_TAG
});

const buildNotificationPush = ({ title, body, url }) => ({
  title: title || 'ZC Chess Club',
  body: String(body || '').slice(0, 160),
  url: url || '/notifications',
  tag: 'zc-notification'
});

// The exact shape a service worker's push event receives.
const toPushPayload = (payload) => JSON.stringify({
  title: payload.title,
  body: payload.body,
  url: payload.url,
  tag: payload.tag
});

// A subscription the push service has dropped answers 404 or 410; those are pruned. Any other
// error is kept, because a temporary failure is not a reason to forget a member's device.
const isGoneStatus = (statusCode) => statusCode === 404 || statusCode === 410;

// Send one payload to many subscriptions. Returns how many were delivered and which endpoints
// are gone, so the caller can delete them.
// The host of a push endpoint, so a report can name the service without printing the
// member's endpoint, which is a credential of its own.
const endpointHost = (endpoint) => {
  try {
    return new URL(String(endpoint || '')).host || 'unknown';
  } catch (error) {
    return 'unknown';
  }
};

// Send one payload to many subscriptions. Returns how many were delivered, which endpoints
// are gone, and the push service's own answer for each device, so a member pressing the test
// button sees what actually happened instead of a silent count.
const sendToSubscriptions = async ({ subscriptions, payload, send }) => {
  const library = send || (await ensureWebPush() || {}).sendNotification;
  const results = { sent: 0, failed: 0, gone: [], outcomes: [] };
  const data = toPushPayload(payload);
  for (const subscription of subscriptions || []) {
    const host = endpointHost(subscription.endpoint);
    try {
      if (!library) throw new Error('push-unavailable');
      const response = await library(
        { endpoint: subscription.endpoint, keys: subscription.keys },
        data
      );
      results.sent += 1;
      results.outcomes.push({ host, ok: true, statusCode: (response && response.statusCode) || 201 });
    } catch (error) {
      results.failed += 1;
      if (isGoneStatus(error?.statusCode)) results.gone.push(subscription.endpoint);
      results.outcomes.push({
        host,
        ok: false,
        statusCode: error?.statusCode || null,
        reason: String(error?.body || error?.message || 'error').slice(0, 140)
      });
    }
  }
  return results;
};

// VAPID keys come from the environment when they are set, and are generated once and kept in
// the database when they are not. Either way the client only ever sees the public key.
const configureVapid = ({ publicKey, privateKey }) => {
  const library = loadWebPush();
  if (!library) return { subject: VAPID_SUBJECT, publicKey, available: false };
  library.setVapidDetails(VAPID_SUBJECT, publicKey, privateKey);
  return { subject: VAPID_SUBJECT, publicKey, available: true };
};

const keysFromEnv = () => {
  const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  return publicKey && privateKey ? { publicKey, privateKey } : null;
};

const generateKeys = () => {
  const library = loadWebPush();
  if (!library) throw new Error('push-unavailable');
  return library.generateVAPIDKeys();
};

module.exports = {
  VAPID_SUBJECT,
  buildMessagePush,
  buildNotificationPush,
  toPushPayload,
  isGoneStatus,
  sendToSubscriptions,
  endpointHost,
  configureVapid,
  keysFromEnv,
  generateKeys,
  loadWebPush,
  ensureWebPush,
  __setWebPushImporter,
  webpushLoadCode
};
