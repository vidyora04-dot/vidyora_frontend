// Offline fallback page (served by the service worker when a navigation fails): retry + auto-reload when back online.
const retry = () => window.location.reload();
document.querySelector('[data-retry]')?.addEventListener('click', retry);
window.addEventListener('online', retry);
