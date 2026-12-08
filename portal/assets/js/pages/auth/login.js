// Login page: brand panel + form, API error display, safe ?next= support, demo accounts (dev only).
import { request } from '../../core/api.js';
import { getMe, setMe, homeUrl, safeNext } from '../../core/auth.js';
import { html, setHtml, icon, renderField, formAlert, bindForm } from '../../core/ui.js';
import { brandPanel, isDevHost } from './brand.js';
import { registerSW } from '../../core/pwa.js';

registerSW();

const DEMO = [
  ['superadmin@vidyora.local', 'Super admin'],
  ['admin@vidyora.local', 'Admin'],
  ['teacher@vidyora.local', 'Teacher'],
  ['student@vidyora.local', 'Student'],
];
const DEMO_PASSWORD = 'Vidyora@123';

const params = new URLSearchParams(window.location.search);
const next = safeNext(params.get('next'));

function destination(user) {
  return next || homeUrl(user);
}

(async function main() {
  // Already signed in? Go straight in.
  try {
    const me = await getMe();
    if (me) { window.location.replace(destination(me)); return; }
  } catch { /* show the form anyway */ }

  const fields = [
    { name: 'email', label: 'Email address', type: 'email', required: true, autocomplete: 'username', placeholder: 'you@example.com' },
    { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password', minlength: 1 },
  ];
  const app = document.getElementById('app');
  setHtml(app, html`<div class="auth">
    ${brandPanel()}
    <main class="auth__panel" id="main">
      <div class="auth__card">
        <h1>Welcome back</h1>
        <p class="text-muted">Sign in to your VIDYORA account.</p>
        ${params.get('reset') ? html`<div class="alert alert--success mb-4" role="status">${icon('checkCircle', 18)} Password updated. Please sign in.</div>` : ''}
        ${params.get('registered') ? html`<div class="alert alert--success mb-4" role="status">${icon('checkCircle', 18)} Account created. Please sign in.</div>` : ''}
        ${params.get('next') && !next ? '' : (next ? html`<div class="alert alert--info mb-4" role="status">${icon('lock', 18)} Please sign in to continue.</div>` : '')}
        <form class="form card card--pad" id="login-form">
          ${formAlert()}
          ${fields.map(renderField)}
          <button type="submit" class="btn btn--primary btn--block">Sign in</button>
          <a class="text-sm" href="/portal/forgot-password.html" style="justify-self:end">Forgot password?</a>
        </form>
        ${isDevHost() ? html`<aside class="demo-box" aria-label="Demo accounts (development only)">
          <div class="demo-box__title">${icon('key', 16)} Demo accounts <span class="badge badge--warning badge--plain">dev only</span></div>
          <p class="text-muted text-sm mb-0" style="margin-bottom:6px">Password for all: <code>${DEMO_PASSWORD}</code>. Click to fill.</p>
          <ul>${DEMO.map(([email, label]) => html`<li><button type="button" data-demo="${email}">${email}</button> <span class="text-muted">— ${label}</span></li>`)}</ul>
        </aside>` : ''}
        <div class="auth__links">
          <span>New student? <a href="/portal/register.html">Create an account</a></span>
          <a href="/">← Back to website</a>
        </div>
      </div>
    </main>
  </div>`);

  const form = app.querySelector('#login-form');
  bindForm(form, {
    fields,
    onSubmit: async (values) => {
      let data;
      try {
        ({ data } = await request('/auth/login', { method: 'POST', body: values, redirectOn401: false }));
      } catch (err) {
        if (err && (err.status === 429 || err.code === 'RATE_LIMITED')) {
          // Account lockout (5 failed attempts → 15 min) or too many attempts from this device.
          const base = err.message || 'Too many sign-in attempts.';
          err.message = /minute|reset/i.test(base) ? base : `${base} For your security, sign-in is paused — try again in 15 minutes, or use “Forgot password?” to set a new one.`;
          err.details = undefined;
        }
        throw err;
      }
      const user = (data && data.user) || data;
      // Load the full profile (permissions) before routing.
      const me = await getMe({ force: true }).catch(() => user);
      setMe(me || user);
      window.location.replace(destination(me || user));
    },
  });

  app.querySelectorAll('[data-demo]').forEach((btn) => btn.addEventListener('click', () => {
    form.elements.email.value = btn.dataset.demo;
    form.elements.password.value = DEMO_PASSWORD;
    form.querySelector('[type="submit"]').focus();
  }));
  form.elements.email.focus();
})();
