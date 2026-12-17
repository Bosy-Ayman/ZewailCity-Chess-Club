// PWA plumbing: the service worker that caches the shell, and the install prompt Chrome offers
// once a member has been here more than once.
//
// The worker never touches /api/ (see public/sw.js): a cached result on this site is a wrong
// result. This file only registers it and keeps it fresh.

let deferredPrompt = null;
const listeners = new Set();

export const captureInstallPrompt = () => {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    listeners.forEach((listener) => listener(true));
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    listeners.forEach((listener) => listener(false));
  });
};

export const onInstallPromptChange = (listener) => {
  listeners.add(listener);
  listener(Boolean(deferredPrompt));
  return () => listeners.delete(listener);
};

export const hasInstallPrompt = () => Boolean(deferredPrompt);

export const promptInstall = async () => {
  if (!deferredPrompt) return false;
  const event = deferredPrompt;
  deferredPrompt = null;
  listeners.forEach((listener) => listener(false));
  event.prompt();
  const choice = await event.userChoice.catch(() => ({ outcome: 'dismissed' }));
  return choice && choice.outcome === 'accepted';
};

export const isStandalone = () => (
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true)
);

export const registerServiceWorker = () => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  // In development the shell changes on every save and a cache would only lie about it.
  if (process.env.NODE_ENV !== 'production') return;

  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // A new worker took over. Reload once so the page runs the code the deploy shipped, unless
    // the member is in the middle of typing.
    if (!hadController || reloading) return;
    reloading = true;
    const active = document.activeElement;
    const typing = active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName);
    if (!typing && document.visibilityState === 'visible') window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((registration) => {
      // A waiting worker means this tab is still on the previous build: let it take over now.
      if (registration.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            installing.postMessage({ type: 'SKIP_WAITING' });
          }
        });
      });
    }).catch(() => undefined);
  });
};
