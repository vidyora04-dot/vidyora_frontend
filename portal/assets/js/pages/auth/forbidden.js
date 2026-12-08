// 403 page (works whether or not the session is valid).
import { getMe, homeUrl } from '../../core/auth.js';
import { html, setHtml, icon } from '../../core/ui.js';

(async function main() {
  let user = null;
  try { user = await getMe(); } catch { /* ignore */ }
  const app = document.getElementById('app');
  setHtml(app, html`<main class="status-page" id="main">
    <div class="card card--pad" style="max-width:480px">
      <div class="state__icon" style="background:var(--c-danger-bg);color:var(--c-danger)">${icon('lock', 26)}</div>
      <div class="status-page__code">403</div>
      <h1 style="font-size:1.35rem">You don’t have access to this page</h1>
      <p class="text-muted">Your role${user ? html` (<strong>${user.role_name || user.role}</strong>)` : ''} doesn’t include the permission needed here.
        If you think this is a mistake, ask a VIDYORA administrator to update your role’s permissions.</p>
      <div class="row" style="justify-content:center">
        ${user ? html`<a class="btn btn--primary" href="${homeUrl(user)}">${icon('home', 16)} Go to my dashboard</a>`
               : html`<a class="btn btn--primary" href="/portal/login.html">Sign in</a>`}
        <a class="btn btn--secondary" href="/">Website home</a>
      </div>
    </div>
  </main>`);
})();
