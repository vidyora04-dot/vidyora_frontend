// Reset password with the single-use token from the emailed (or dev) link.
import { request } from '../../core/api.js';
import { html, setHtml, icon, renderField, formAlert, bindForm } from '../../core/ui.js';
import { brandPanel } from './brand.js';
import { PASSWORD_HELP, enforceStrongPassword } from '../../core/password.js';

const app = document.getElementById('app');
// The token lives only in this variable: strip it from the address bar / history right away so it never
// lingers in the URL, history, screenshots or Referer headers. It is never written to any storage.
const token = new URLSearchParams(window.location.search).get('token') || '';
if (window.location.search || window.location.hash) history.replaceState(null, '', window.location.pathname);
const fields = [
  { name: 'new_password', label: 'New password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', help: PASSWORD_HELP },
  { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', skip: true },
];

setHtml(app, html`<div class="auth">
  ${brandPanel({ heading: 'Choose a new password.', text: 'Pick something you don’t use anywhere else.' })}
  <main class="auth__panel" id="main">
    <div class="auth__card">
      <h1>Set a new password</h1>
      <div id="box" aria-live="polite"></div>
      <div class="auth__links"><a href="/portal/login.html">← Back to sign in</a><a href="/portal/forgot-password.html">Request a new link</a></div>
    </div>
  </main>
</div>`);
const box = app.querySelector('#box');

if (!token) {
  setHtml(box, html`<div class="alert alert--error" role="alert">${icon('alert', 18)}<div><strong>This reset link is incomplete.</strong><br>
    Open the full link from your email, or request a new one.</div></div>`);
} else {
  setHtml(box, html`<p class="text-muted">Your new password replaces the old one immediately.</p>
    <form class="form card card--pad" id="reset-form">${formAlert()}${fields.map(renderField)}
      <button type="submit" class="btn btn--primary btn--block">${icon('lock', 16)} Save new password</button></form>`);
  const form = box.querySelector('#reset-form');
  const confirm = form.elements.confirm;
  const sync = () => confirm.setCustomValidity(confirm.value && confirm.value !== form.elements.new_password.value ? 'Passwords do not match.' : '');
  confirm.addEventListener('input', sync);
  form.elements.new_password.addEventListener('input', sync);
  enforceStrongPassword(form.elements.new_password);
  bindForm(form, {
    fields,
    onSubmit: async (v) => {
      try {
        await request('/auth/reset-password', { method: 'POST', body: { token, new_password: v.new_password }, redirectOn401: false });
      } catch (err) {
        if (err.code === 'VALIDATION_ERROR' && !(err.details && err.details.length)) {
          err.message = `${err.message || 'This link is invalid.'} Reset links expire after 30 minutes and work only once — request a new one if needed.`;
        }
        throw err;
      }
      // Strip the token from the address bar / history.
      history.replaceState(null, '', window.location.pathname);
      setHtml(box, html`<div class="alert alert--success" role="status">${icon('checkCircle', 18)}<div><strong>Password updated.</strong><br>You can now sign in with your new password.</div></div>
        <a class="btn btn--primary btn--block mt-4" href="/portal/login.html?reset=1">Go to sign in</a>`);
      box.querySelector('a.btn')?.focus();
    },
  });
  form.elements.new_password.focus();
}
