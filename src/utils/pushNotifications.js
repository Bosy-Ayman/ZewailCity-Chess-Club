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

export const registerPushWorker = async () => {
  const existing = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (existing) return existing;
  return navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
};

// Asks the browser for permission, subscribes this device, and tells the server about it.
export const enablePushNotifications = async () => {
  const support = pushSupport();
  if (!support.supported) throw new Error(support.reason);

  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("permission-denied");

  const registration = await registerPushWorker();
  await navigator.serviceWorker.ready;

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
