// Login page: brand panel + form, API error display, safe ?next= support, demo accounts (dev only).
// §35: a password answer with `two_factor_required` swaps the form for the "Two-step verification" step
// (6-digit code or a recovery code → POST /auth/2fa/verify); `two_factor_setup_required` → forced enrollment.
import { request } from '../../core/api.js';
import { getMe, setMe, homeUrl, safeNext } from '../../core/auth.js';
import { html, setHtml, icon, renderField, formAlert, bindForm } from '../../core/ui.js';
import { codeFieldDef, recoveryFieldDef, digitsOnly, explain2faError } from '../shared/twofactor.js';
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

/** Where to go after a full sign-in: forced 2FA enrollment first when the role policy requires it (§35.3). */
function afterLogin(user) {
  const dest = destination(user);
  if (user && user.two_factor_setup_required) return `/portal/security-setup.html?next=${encodeURIComponent(dest)}`;
  return dest;
}

(async function main() {
  // Already signed in? Go straight in.
  try {
    const me = await getMe();
    if (me) { window.location.replace(afterLogin(me)); return; }
  } catch { /* show the form anyway */ }

  const fields = [
    { name: 'email', label: 'Email address', type: 'email', required: true, autocomplete: 'username', placeholder: 'you@example.com' },
    { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password', minlength: 1 },
  ];
  const app = document.getElementById('app');
  setHtml(app, html`<div class="auth">
    ${brandPanel()}
    <main class="auth__panel" id="main">
      <div class="auth__card" id="auth-card">
        <div id="pw-step">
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
        <div id="login-notice" role="status" aria-live="polite"></div>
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
        <div id="tf-step" hidden></div>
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
      if (data && data.two_factor_required) { showSecondStep(data); return; }
      await finishLogin(data);
    },
  });

  async function finishLogin(data) {
    const user = (data && data.user) || data;
    // Load the full profile (permissions) before routing.
    const me = await getMe({ force: true }).catch(() => user);
    setMe(me || user);
    const merged = { ...(user || {}), ...(me || {}) };
    if (data && data.two_factor_setup_required) merged.two_factor_setup_required = true;
    window.location.replace(afterLogin(merged));
  }

  const pwStep = app.querySelector('#pw-step');
  const tfStep = app.querySelector('#tf-step');

  function backToPassword(message) {
    tfStep.hidden = true;
    setHtml(tfStep, '');
    pwStep.hidden = false;
    form.elements.password.value = '';
    const notice = app.querySelector('#login-notice');
    setHtml(notice, message ? html`<div class="alert alert--warning mt-4">${icon('alert', 18)}<div>${message}</div></div>` : '');
    form.elements.password.focus();
  }

  /** Second step: TOTP code (default) or a recovery code. */
  function showSecondStep(challenge) {
    let mode = 'totp';
    const methods = Array.isArray(challenge.methods) ? challenge.methods : ['totp', 'recovery_code'];
    pwStep.hidden = true;
    tfStep.hidden = false;
    const draw = () => {
      const field = mode === 'totp' ? codeFieldDef() : recoveryFieldDef();
      setHtml(tfStep, html`<h1 id="tf-title" tabindex="-1">Two-step verification</h1>
        <p class="text-muted" id="tf-desc">${mode === 'totp'
          ? 'Open your authenticator app and enter the 6-digit code for VIDYORA.'
          : 'Enter one of the recovery codes you saved when you turned on two-step verification.'}</p>
        <form class="form card card--pad" id="tf-verify-form" aria-describedby="tf-desc">
          ${formAlert()}
          ${renderField(field)}
          <button type="submit" class="btn btn--primary btn--block">${icon('shield', 16)} Verify</button>
          ${methods.includes('recovery_code') ? html`<button type="button" class="btn btn--ghost btn--sm" data-tf-toggle style="justify-self:start">
            ${mode === 'totp' ? 'Use a recovery code instead' : 'Use the authenticator app instead'}</button>` : ''}
        </form>
        <div class="auth__links"><button type="button" class="btn btn--ghost btn--sm" data-tf-back>← Back to sign in</button>
          <span class="text-sm text-muted">The code expires in 5 minutes.</span></div>`);
      const f = tfStep.querySelector('#tf-verify-form');
      const input = f.elements[field.name];
      if (mode === 'totp') {
        digitsOnly(input);
        // Auto-submit once 6 digits are typed or pasted (one less tap on phones).
        input.addEventListener('input', () => { if (/^\d{6}$/.test(input.value)) f.requestSubmit(); });
      }
      tfStep.querySelector('[data-tf-toggle]')?.addEventListener('click', () => { mode = mode === 'totp' ? 'recovery' : 'totp'; draw(); });
      tfStep.querySelector('[data-tf-back]').addEventListener('click', () => backToPassword(''));
      let busy = false;
      bindForm(f, {
        fields: [field],
        onSubmit: async (v) => {
          if (busy) return;
          busy = true;
          let res;
          try {
            ({ data: res } = await request('/auth/2fa/verify', { method: 'POST', body: mode === 'totp' ? { code: v.code } : { recovery_code: v.recovery_code }, redirectOn401: false }));
          } catch (err) {
            busy = false;
            if (err && err.status === 401) { backToPassword('Your verification step expired. Please sign in again.'); return; }
            input.value = '';
            throw explain2faError(err);
          }
          if (res && res.used_recovery_code) { recoveryNotice(res); return; }
          await finishLogin(res);
        },
      });
      setTimeout(() => input.focus(), 0);
    };
    draw();
  }

  /** After signing in with a recovery code: say how many are left before continuing. */
  function recoveryNotice(res) {
    const left = Number(res.recovery_codes_remaining);
    const low = Number.isFinite(left) && left <= 3;
    setHtml(tfStep, html`<h1 id="tf-title" tabindex="-1">Signed in with a recovery code</h1>
      <div class="alert ${low ? 'alert--warning' : 'alert--info'} mb-4" role="status" id="tf-recovery-left">${icon(low ? 'alert' : 'info', 18)}<div>
        That recovery code has now been used. <strong>${Number.isFinite(left) ? `${left} recovery code${left === 1 ? '' : 's'} left.` : ''}</strong>
        ${low ? 'Generate new codes soon in My profile → Security.' : 'You can generate new codes any time in My profile → Security.'}</div></div>
      <button type="button" class="btn btn--primary btn--block" data-tf-continue>Continue</button>`);
    tfStep.querySelector('#tf-title').focus();
    tfStep.querySelector('[data-tf-continue]').addEventListener('click', (e) => { e.currentTarget.disabled = true; finishLogin(res); });
  }

  app.querySelectorAll('[data-demo]').forEach((btn) => btn.addEventListener('click', () => {
    form.elements.email.value = btn.dataset.demo;
    form.elements.password.value = DEMO_PASSWORD;
    form.querySelector('[type="submit"]').focus();
  }));
  form.elements.email.focus();
})();
