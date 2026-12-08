// Student self-signup. The backend always creates a `student` (role is never sent).
import { request } from '../../core/api.js';
import { getMe, setMe, homeUrl } from '../../core/auth.js';
import { html, setHtml, renderField, formAlert, bindForm } from '../../core/ui.js';
import { brandPanel } from './brand.js';
import { PASSWORD_HELP, enforceStrongPassword } from '../../core/password.js';
import { CLASS_LEVELS } from '../shared/constants.js';


(async function main() {
  try {
    const me = await getMe();
    if (me) { window.location.replace(homeUrl(me)); return; }
  } catch { /* show form */ }

  const fields = [
    { name: 'name', label: 'Full name', required: true, autocomplete: 'name', maxlength: 100, full: true },
    { name: 'email', label: 'Email address', type: 'email', required: true, autocomplete: 'email' },
    { name: 'phone', label: 'Mobile number', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', pattern: '\\+?[0-9 ]{10,15}', placeholder: '98765 43210', help: '10-digit mobile number' },
    { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'new-password', minlength: 8, help: PASSWORD_HELP },
    { name: 'confirm', label: 'Confirm password', type: 'password', required: true, autocomplete: 'new-password', minlength: 8, skip: true },
    { name: 'class_level', label: 'Class / course level', type: 'select', placeholder: 'Select…', options: CLASS_LEVELS },
    { name: 'city', label: 'City', autocomplete: 'address-level2', maxlength: 80 },
  ];

  const app = document.getElementById('app');
  setHtml(app, html`<div class="auth">
    ${brandPanel({ heading: 'Start learning in a batch of six.', text: 'Create your free student account to join live classes, get study materials and ask doubts.' })}
    <main class="auth__panel" id="main">
      <div class="auth__card" style="max-width:520px">
        <h1>Create your student account</h1>
        <p class="text-muted">Already registered? <a href="/portal/login.html">Sign in</a></p>
        <form class="form card card--pad" id="register-form">
          ${formAlert()}
          <div class="form-grid">${fields.map(renderField)}</div>
          <button type="submit" class="btn btn--primary btn--block">Create account</button>
          <p class="text-xs text-muted mb-0">Teacher and admin accounts are created by VIDYORA staff.</p>
        </form>
        <div class="auth__links"><a href="/">← Back to website</a></div>
      </div>
    </main>
  </div>`);

  const form = app.querySelector('#register-form');
  const confirm = form.elements.confirm;
  const syncConfirm = () => confirm.setCustomValidity(confirm.value && confirm.value !== form.elements.password.value ? 'Passwords do not match.' : '');
  confirm.addEventListener('input', syncConfirm);
  form.elements.password.addEventListener('input', syncConfirm);
  enforceStrongPassword(form.elements.password);

  bindForm(form, {
    fields,
    onSubmit: async (values) => {
      const { data } = await request('/auth/register', { method: 'POST', body: values, redirectOn401: false });
      const me = await getMe({ force: true }).catch(() => null);
      if (me) {
        setMe(me);
        window.location.replace(homeUrl(me));
      } else if (data) {
        window.location.replace('/portal/student/');
      } else {
        window.location.replace('/portal/login.html?registered=1');
      }
    },
  });
  form.elements.name.focus();
})();
