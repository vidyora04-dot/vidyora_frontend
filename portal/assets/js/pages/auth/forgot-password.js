// Forgot password: request a reset link. The API always answers 200 (no account enumeration).
// Only a local dev server started with DEV_RESET_LINKS=1 also returns `dev_reset_url` (shown as a clearly labelled
// dev-only link); normally it is absent and the page just confirms the request.
import { request } from '../../core/api.js';
import { html, setHtml, icon, renderField, formAlert, bindForm, safeLink } from '../../core/ui.js';
import { brandPanel } from './brand.js';

const app = document.getElementById('app');
const fields = [
  { name: 'email', label: 'Email address', type: 'email', required: true, autocomplete: 'email', placeholder: 'you@example.com' },
];

setHtml(app, html`<div class="auth">
  ${brandPanel({ heading: 'Forgot your password?', text: 'No problem — we’ll help you get back into your account.' })}
  <main class="auth__panel" id="main">
    <div class="auth__card">
      <h1>Reset your password</h1>
      <p class="text-muted">Enter the email you registered with. If an account exists, we’ll send a link to choose a new password. The link is valid for 30 minutes.</p>
      <div id="done" aria-live="polite"></div>
      <form class="form card card--pad" id="forgot-form">
        ${formAlert()}
        ${fields.map(renderField)}
        <button type="submit" class="btn btn--primary btn--block">${icon('mail', 16)} Send reset link</button>
      </form>
      <div class="auth__links">
        <a href="/portal/login.html">← Back to sign in</a>
        <a href="/">Visit website</a>
      </div>
    </div>
  </main>
</div>`);

const form = app.querySelector('#forgot-form');
const done = app.querySelector('#done');
bindForm(form, {
  fields,
  onSubmit: async (v) => {
    const { data } = await request('/auth/forgot-password', { method: 'POST', body: v, redirectOn401: false });
    const devUrl = data && safeLink(data.dev_reset_url);
    setHtml(done, html`<div class="alert alert--success mb-4" role="status">${icon('checkCircle', 18)}
      <div><strong>Request received.</strong><br>If an account exists for <strong>${v.email}</strong>, a reset link has been sent — or contact your administrator to reset your password.</div></div>
      ${devUrl ? html`<div class="alert alert--warning mb-4">${icon('key', 18)}<div>
        <strong>Development only</strong> — no email service is configured, so the reset link is shown here.
        It is never shown in production.<br><a href="${devUrl}">Open the reset link</a></div></div>` : ''}`);
    form.hidden = true;
    done.querySelector('a, strong')?.focus?.();
  },
});
form.elements.email.focus();
