// Forced two-step verification enrollment (§35.3): /portal/security-setup?next=<portal path>.
// Standalone auth-style page (no app shell — the shell calls endpoints that stay blocked until 2FA is on).
// If 2FA is already on, or the user's role does not require it, the page continues straight to `next`.
import { api, loginUrl } from '../../core/api.js';
import { getMe, homeUrl, safeNext, logout } from '../../core/auth.js';
import { html, setHtml, icon, errorState, roleLabel } from '../../core/ui.js';
import { brandPanel } from './brand.js';
import { enrollFlow } from '../shared/twofactor.js';
import { registerSW } from '../../core/pwa.js';

registerSW();

const app = document.getElementById('app');
const rawNext = safeNext(new URLSearchParams(window.location.search).get('next'));
// Never bounce back to this page itself.
const next = rawNext && !/^\/portal\/security-setup(?=[?#]|$)/.test(rawNext) ? rawNext : null;

function go(user) {
  window.location.replace(next || homeUrl(user));
}

async function main() {
  let me;
  try {
    me = await getMe({ force: true });
  } catch (err) {
    showError(err);
    return;
  }
  if (!me) { window.location.replace(loginUrl()); return; }

  let status;
  try {
    status = await api.get('/auth/2fa/status');
  } catch (err) {
    showError(err);
    return;
  }
  if (status.enabled || !(status.required || me.two_factor_setup_required)) { go(me); return; }

  setHtml(app, html`<div class="auth">
    ${brandPanel({ heading: 'Protect your account.', text: 'Two-step verification adds a code from your phone to every sign-in, so a stolen password alone is not enough.' })}
    <main class="auth__panel" id="main">
      <div class="auth__card" style="max-width:520px">
        <h1 id="ss-title" tabindex="-1">Set up two-step verification</h1>
        <div class="alert alert--info mb-4" role="status">${icon('shield', 18)}<div>
          <strong>Required for your account.</strong> VIDYORA requires two-step verification for the
          ${me.role_name || roleLabel(me.role)} role. You can continue once it is set up — it takes about a minute.</div></div>
        <section class="card card--pad" id="ss-flow" aria-labelledby="ss-title"></section>
        <div class="auth__links">
          <span class="text-sm text-muted">Signed in as ${me.email}</span>
          <button type="button" class="btn btn--ghost btn--sm" data-signout>${icon('logout', 15)} Sign out</button>
        </div>
      </div>
    </main>
  </div>`);
  app.querySelector('[data-signout]').addEventListener('click', () => logout());
  enrollFlow(app.querySelector('#ss-flow'), {
    doneText: 'Continue to VIDYORA',
    onDone: async () => {
      const fresh = await getMe({ force: true }).catch(() => me);
      go(fresh || me);
    },
  });
}

function showError(err) {
  setHtml(app, html`<div class="status-page"><div class="card card--pad" style="max-width:440px">${errorState(err)}</div></div>`);
  app.querySelector('[data-retry]')?.addEventListener('click', () => window.location.reload());
}

main();
