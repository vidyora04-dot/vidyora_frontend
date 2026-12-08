// /portal/ → redirect by role (or to login).
import { getMe, homeUrl } from '../../core/auth.js';
import { html, setHtml, errorState } from '../../core/ui.js';

(async function main() {
  try {
    const user = await getMe();
    window.location.replace(user ? homeUrl(user) : '/portal/login.html');
  } catch (err) {
    const app = document.getElementById('app');
    setHtml(app, html`<div class="status-page"><div class="card card--pad" style="max-width:440px">${errorState(err)}</div></div>`);
    app.querySelector('[data-retry]')?.addEventListener('click', () => window.location.reload());
  }
})();
