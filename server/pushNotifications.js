// Web Push: the payload, the key handling and the pruning, kept apart from the routes so the
// parts that can be wrong can be tested without a browser or a database.
//
// iOS note: Web Push on iOS only works once the site has been added to the home screen (iOS
// 16.4 and later). On desktop Chrome, Edge and Firefox it works directly. Nothing here can
// change that; the client checks for it and says so plainly instead of failing silently.

// web-push is required here, at the top of the module, inside a try/catch. The position
// matters: a static require at module scope is what a serverless bundler traces and includes,
// while a require inside a function body is not traced at all and the library is then missing at
// runtime. Wrapping it keeps a failure harmless - push answers 503, everything else carries on.
let webpush = null;
let webpushLoadError = null;
try {
  // eslint-disable-next-line global-require
  webpush = require('web-push');
} catch (error) {
  webpushLoadError = error;
  console.error('web-push could not be loaded; push notifications are off:', error.message);
}

const loadWebPush = () => webpush;

// The category of a load failure, for a one-word reason in the 503 body.
const webpushLoadCode = () => (webpushLoadError ? String(webpushLoadError.code || webpushLoadError.name || 'load') : null);
// TEMPORARY: the load error's own words, so the failure can be named from outside.
const webpushLoadMessage = () => (webpushLoadError ? String(webpushLoadError.message || '').slice(0, 300) : null);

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
const sendToSubscriptions = async ({ subscriptions, payload, send }) => {
  const library = send || loadWebPush()?.sendNotification;
  const results = { sent: 0, failed: 0, gone: [] };
  const data = toPushPayload(payload);
  for (const subscription of subscriptions || []) {
    try {
      if (!library) throw new Error('push-unavailable');
      await library(
        { endpoint: subscription.endpoint, keys: subscription.keys },
        data
      );
      results.sent += 1;
    } catch (error) {
      results.failed += 1;
      if (isGoneStatus(error?.statusCode)) results.gone.push(subscription.endpoint);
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
  configureVapid,
  keysFromEnv,
  generateKeys,
  loadWebPush,
  webpushLoadCode,
  webpushLoadMessage
};
