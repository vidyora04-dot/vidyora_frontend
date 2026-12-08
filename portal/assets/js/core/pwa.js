// PWA: service worker registration (scope /portal/), "new version" reload prompt and the "Install app" button.
// The service worker never caches API responses (see /portal/sw.js).

let registration = null;
let registering = null;
let deferredPrompt = null;
const installButtons = new Set();
const RELOAD_KEY = 'vid-sw-reloaded-at';

const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

function syncInstallButtons() {
  installButtons.forEach((b) => { b.hidden = !deferredPrompt || isStandalone(); });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  syncInstallButtons();
});
window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  syncInstallButtons();
});

/** Non-blocking bar: "A new version of VIDYORA is available — Reload". */
function showUpdateBar(worker) {
  if (document.querySelector('.update-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  const msg = document.createElement('span');
  msg.textContent = 'A new version of VIDYORA is available.';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className = 'btn btn--primary btn--sm';
  reload.textContent = 'Reload';
  const later = document.createElement('button');
  later.type = 'button';
  later.className = 'btn btn--ghost btn--sm update-bar__later';
  later.textContent = 'Later';
  reload.addEventListener('click', () => {
    reload.disabled = true;
    worker.postMessage({ type: 'SKIP_WAITING' });
  });
  later.addEventListener('click', () => bar.remove());
  bar.append(msg, reload, later);
  document.body.appendChild(bar);
}

/** Register /portal/sw.js once. Safe to call from any page (auth pages included). */
export function registerSW() {
  if (registering) return registering;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) { registering = Promise.resolve(null); return registering; }
  registering = (async () => {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      registration = await navigator.serviceWorker.register('/portal/sw.js', { scope: '/portal/' });

      // Reload once when the new worker takes over — only for updates (not the first install), never in a loop.
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) return;
        let last = 0;
        try { last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0; } catch { /* storage blocked */ }
        if (Date.now() - last < 10e3) return;
        try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { /* ignore */ }
        window.location.reload();
      });

      const watch = (worker) => {
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(worker);
        });
      };
      if (registration.waiting && navigator.serviceWorker.controller) showUpdateBar(registration.waiting);
      watch(registration.installing);
      registration.addEventListener('updatefound', () => watch(registration.installing));

      // Check for a new deploy when the tab becomes visible again (at most every 30 min).
      let lastCheck = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 30 * 60e3) return;
        lastCheck = Date.now();
        registration.update().catch(() => {});
      });
      return registration;
    } catch {
      return null; // PWA is an enhancement only — the portal works without it
    }
  })();
  return registering;
}

/**
 * Called by the app shell. installButton: element shown only when the browser offers installation.
 * onInstallClick: called before the native prompt (e.g. to close the user menu).
 */
export function initPwa({ installButton, onInstallClick } = {}) {
  registerSW();
  if (!installButton) return;
  installButtons.add(installButton);
  syncInstallButtons();
  installButton.addEventListener('click', async () => {
    if (onInstallClick) onInstallClick();
    const prompt = deferredPrompt;
    if (!prompt) return;
    deferredPrompt = null;
    syncInstallButtons();
    try {
      prompt.prompt();
      await prompt.userChoice;
    } catch { /* dismissed */ }
  });
}
