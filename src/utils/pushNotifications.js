// Turning notifications on in the browser: one small module so the banner stays about the UI.
//
// Desktop Chrome, Edge and Firefox support Web Push directly. On iOS it works only once the
// site has been added to the home screen (iOS 16.4 and later), so the banner says that plainly
// instead of offering a button that cannot work.

import { API_BASE } from "./notifications";
import { withAuthHeader } from "./authHeaders";

const SW_URL = "/push-sw.js";
const SW_SCOPE = "/push/";

export const pushSupport = () => {
  if (typeof window === "undefined") return { supported: false, reason: "no-window" };
  const hasServiceWorker = "serviceWorker" in navigator;
  const hasPush = "PushManager" in window;
  const hasNotification = "Notification" in window;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches
    || navigator.standalone === true;
  if (isIOS && !isStandalone) return { supported: false, reason: "ios-needs-home-screen", isIOS };
  if (!hasServiceWorker || !hasPush || !hasNotification) return { supported: false, reason: "unsupported-browser", isIOS };
  return { supported: true, isIOS };
};

export const notificationPermission = () => {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
};

const urlBase64ToUint8Array = (base64String) => {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
};

// Whether this server can actually deliver a push right now. Cached for the page's lifetime,
// so the header asks once and not on every route change. A 503 means push is off server-side,
// and then nobody is offered a button that cannot work.
let serverReady = null;
export const pushServerReady = async () => {
  if (serverReady !== null) return serverReady;
  try {
    const res = await fetch(`${API_BASE}/api/push/public-key`);
    if (!res.ok) {
      serverReady = false;
      return false;
    }
    const data = await res.json();
    serverReady = Boolean(data && data.publicKey);
  } catch (error) {
    serverReady = false;
  }
  return serverReady;
};

// The app registers its own worker (/sw.js) at the root scope, and that worker has no push
// handler. getRegistration() answers with whatever registration matches the URL, which can be
// that one, so a subscription created through it is accepted by the push service and then
// silently dropped by a worker that never shows anything. Only a registration whose worker is
// the push worker may own a subscription.
const workerScriptOf = (registration) => {
  const worker = registration && (registration.active || registration.installing || registration.waiting);
  return worker ? String(worker.scriptURL || "") : "";
};

export const isPushWorkerRegistration = (registration) => workerScriptOf(registration).endsWith(SW_URL);

export const registerPushWorker = async () => {
  const existing = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (existing && isPushWorkerRegistration(existing)) return existing;
  // Register by URL: this returns the push worker's own registration, never the app's.
  return navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
};

// A registration that is still installing cannot be subscribed to yet.
const activePushWorker = async () => {
  const registration = await registerPushWorker();
  if (registration.active) return registration;
  const worker = registration.installing || registration.waiting;
  if (worker) {
    await new Promise((resolve) => {
      const check = () => {
        if (worker.state === "activated" || worker.state === "redundant") resolve();
      };
      worker.addEventListener("statechange", check);
      check();
    });
  }
  return registration;
};

// Subscriptions held by any other worker of this site. They receive pushes that are never
// displayed, so they are worth naming and worth removing.
export const straySubscriptions = async () => {
  const found = [];
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const registration of registrations) {
      if (isPushWorkerRegistration(registration)) continue;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        found.push({ scope: registration.scope, worker: workerScriptOf(registration), subscription });
      }
    }
  } catch (error) {
    /* reported as none */
  }
  return found;
};

// Removes them, on the device and on the server.
export const clearStraySubscriptions = async () => {
  const strays = await straySubscriptions();
  for (const stray of strays) {
    const endpoint = stray.subscription.endpoint;
    await fetch(`${API_BASE}/api/push/unsubscribe`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ endpoint })
    }).catch(() => {});
    await stray.subscription.unsubscribe().catch(() => {});
  }
  return strays.length;
};

// Asks the browser for permission, subscribes this device, and tells the server about it.
export const enablePushNotifications = async () => {
  const support = pushSupport();
  if (!support.supported) throw new Error(support.reason);

  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("permission-denied");

  const registration = await activePushWorker();

  const keyRes = await fetch(`${API_BASE}/api/push/public-key`);
  if (!keyRes.ok) throw new Error("no-public-key");
  const { publicKey } = await keyRes.json();

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const res = await fetch(`${API_BASE}/api/push/subscribe`, {
    method: "POST",
    headers: withAuthHeader({ "Content-Type": "application/json" }),
    body: JSON.stringify({ subscription: subscription.toJSON() })
  });
  if (!res.ok) throw new Error("subscribe-failed");
  return subscription;
};

// A member who already granted permission should not have to press anything again. This
// finishes the job on load, and it is what repairs a device whose permission was granted
// outside the panel: browser site settings, or an earlier visit that was interrupted before
// the subscription was sent. Without it, permission "granted" meant no subscription at all,
// so the server had nothing to send to.
export const ensurePushSubscription = async () => {
  if (!pushSupport().supported) return null;
  if (notificationPermission() !== "granted") return null;
  if (!(await pushServerReady())) return null;

  const registration = await activePushWorker();

  const keyRes = await fetch(`${API_BASE}/api/push/public-key`);
  if (!keyRes.ok) return null;
  const { publicKey } = await keyRes.json();
  if (!publicKey) return null;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const res = await fetch(`${API_BASE}/api/push/subscribe`, {
    method: "POST",
    headers: withAuthHeader({ "Content-Type": "application/json" }),
    body: JSON.stringify({ subscription: subscription.toJSON() })
  });
  if (!res.ok) return null;
  return subscription;
};

// What the server holds for this member: how many devices are subscribed, and whether each
// one subscribed with the key the server signs with now. A key that changed after subscribing
// makes the push service refuse the send, which looks identical to a phone that ignores it.
export const fetchPushStatus = async () => {
  try {
    const res = await fetch(`${API_BASE}/api/push/status`, { headers: withAuthHeader() });
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    return null;
  }
};

// What this browser itself holds: permission, the push worker, and whether it has a
// subscription. Shown next to the server's view so the two can be compared on one screen.
export const pushDeviceState = async () => {
  const permission = notificationPermission();
  let worker = null;
  let host = null;
  let subscribed = false;
  let strays = 0;
  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    worker = workerScriptOf(registration) || null;
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    subscribed = Boolean(subscription) && isPushWorkerRegistration(registration);
    if (subscription) host = new URL(subscription.endpoint).host;
    strays = (await straySubscriptions()).length;
  } catch (error) {
    /* reported as missing below */
  }
  return { permission, worker, subscribed, host, strays };
};

// One real push to this member's own devices, so the feature can be checked in seconds
// instead of waiting for someone to send a message.
export const sendTestPush = async () => {
  const res = await fetch(`${API_BASE}/api/push/test`, {
    method: "POST",
    headers: withAuthHeader({ "Content-Type": "application/json" }),
    body: "{}"
  });
  let data = null;
  try { data = await res.json(); } catch (error) { data = null; }
  if (!res.ok) throw new Error((data && data.error) || `The server answered ${res.status}.`);
  return data || { sent: 0, failed: 0 };
};

export const disablePushNotifications = async () => {
  const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await fetch(`${API_BASE}/api/push/unsubscribe`, {
      method: "POST",
      headers: withAuthHeader({ "Content-Type": "application/json" }),
      body: JSON.stringify({ endpoint: subscription.endpoint })
    }).catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  }
};
