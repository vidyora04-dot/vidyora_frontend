// Shared profile page: photo (avatar upload/remove), own details (PATCH /auth/me), teacher profile (teachers),
// change password, "Download my data" (§25.7) and Security (§35: two-step verification + active sessions).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl, upload, loginUrl } from '../../core/api.js';
import { getMe, setMe } from '../../core/auth.js';
import {
  html, setHtml, icon, renderField, formAlert, bindForm, toast, toastError, roleBadge, statusBadge, fmtDateTime, pick, avatar,
  confirmDialog, withBusy, withStates, inlineLoading, escapeHtml,
} from '../../core/ui.js';
import { enforceStrongPassword } from '../../core/password.js';
import { CLASS_LEVELS } from './constants.js';
import { mountAccountSecurity } from './account-security.js';

const { user, content } = await bootPage({ area: 'account', page: 'profile', title: 'My profile' });
render(user);

function render(me) {
  const profile = me.profile || {};
  const isStudent = me.role === 'student';
  const profileFields = [
    { name: 'name', label: 'Full name', required: true, value: me.name, maxlength: 100, autocomplete: 'name' },
    { name: 'phone', label: 'Mobile number', type: 'tel', value: me.phone || '', autocomplete: 'tel' },
    ...(isStudent ? [
      { nullable: true, name: 'class_level', label: 'Class / course level', type: 'select', placeholder: 'Select…', options: withCurrent(CLASS_LEVELS, profile.class_level), value: profile.class_level || '' },
      { nullable: true, name: 'city', label: 'City', value: profile.city || '', maxlength: 80 },
      { nullable: true, name: 'guardian_name', label: 'Parent / guardian name', value: profile.guardian_name || '', maxlength: 100 },
      { nullable: true, name: 'guardian_phone', label: 'Parent / guardian phone', type: 'tel', value: profile.guardian_phone || '' },
    ] : []),
  ];
  const pwFields = [
    { name: 'current_password', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password', full: true },
    { name: 'new_password', label: 'New password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', help: 'At least 8 characters, with a letter and a number.' },
    { name: 'confirm_password', label: 'Confirm new password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', skip: true },
  ];

  setHtml(content, html`
    ${pageHeader('My profile', 'Manage your personal details, password and account security.')}
    <div class="grid grid-3" style="align-items:start">
      <section class="card card--pad" aria-labelledby="acc-h">
        <div class="row" style="gap:14px;margin-bottom:12px;flex-wrap:nowrap">
          <span id="me-avatar">${avatar(me, { size: 72 })}</span>
          <div style="min-width:0"><h2 id="acc-h" class="truncate" style="font-size:1.1rem;margin:0">${me.name}</h2><div class="text-muted text-sm truncate">${me.email}</div></div>
        </div>
        <div class="avatar-edit mb-4">
          <div class="btn-group">
            <label class="btn btn--secondary btn--sm" for="avatar-file">${icon('camera', 15)} ${me.avatar_url ? 'Change photo' : 'Add photo'}</label>
            <input type="file" id="avatar-file" class="sr-only" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" aria-describedby="avatar-help avatar-err">
            ${me.avatar_url ? html`<button type="button" class="btn btn--danger-ghost btn--sm" data-avatar-remove>${icon('trash', 15)} Remove</button>` : ''}
          </div>
          <p class="text-xs text-muted mb-0 mt-2" id="avatar-help">Square photos look best. PNG, JPG or WebP, max 2 MB.</p>
          <p class="field__error" id="avatar-err" aria-live="polite"></p>
        </div>
        <dl class="kv">
          <dt>Role</dt><dd>${roleBadge(me.role)}</dd>
          <dt>Status</dt><dd>${statusBadge(me.status || 'active')}</dd>
          <dt>Email</dt><dd>${me.email}</dd>
          ${pick(me, 'last_login_at') ? html`<dt>Last login</dt><dd>${fmtDateTime(me.last_login_at)}</dd>` : ''}
          ${pick(me, 'created_at') ? html`<dt>Member since</dt><dd>${fmtDateTime(me.created_at)}</dd>` : ''}
        </dl>
        <p class="text-xs text-muted mt-4 mb-0">To change your email address, contact a VIDYORA administrator.</p>
        <div class="divider-label">Your data</div>
        <p class="text-xs text-muted">Download a copy of the personal data VIDYORA holds about your account (JSON). Keep it private.</p>
        <a class="btn btn--secondary btn--sm" href="${apiUrl('/auth/me/export')}" download>${icon('download', 15)} Download my data</a>
      </section>
      <div class="stack" style="grid-column: span 2">
        <section class="card" aria-labelledby="pd-h">
          <div class="card__header"><h2 id="pd-h">Personal details</h2></div>
          <form class="card__body form" id="profile-form">
            ${formAlert()}
            <div class="form-grid">${profileFields.map(renderField)}</div>
            <div class="form-actions"><button type="submit" class="btn btn--primary">${icon('save', 16)} Save changes</button></div>
          </form>
        </section>
        ${me.role === 'teacher' ? html`<section class="card" aria-labelledby="tp-h">
          <div class="card__header"><h2 id="tp-h">Teacher profile</h2></div>
          <div class="card__body" id="tp-box">${inlineLoading(3)}</div>
        </section>` : ''}
        <section class="card" aria-labelledby="pw-h">
          <div class="card__header"><h2 id="pw-h">Change password</h2></div>
          <form class="card__body form" id="password-form">
            ${formAlert()}
            <div class="form-grid">${pwFields.map(renderField)}</div>
            <div class="form-actions"><button type="submit" class="btn btn--dark">${icon('lock', 16)} Update password</button></div>
          </form>
        </section>
        <div class="stack" id="security"></div>
      </div>
    </div>`);

  const pf = content.querySelector('#profile-form');
  bindForm(pf, {
    fields: profileFields,
    onSubmit: async (values) => {
      await api.patch('/auth/me', values);
      const fresh = await getMe({ force: true });
      setMe(fresh);
      toast('Profile updated.');
      // Refresh the top bar name.
      document.querySelectorAll('.user-menu__name').forEach((el) => { el.textContent = fresh.name; });
    },
  });

  const pw = content.querySelector('#password-form');
  const confirm = pw.elements.confirm_password;
  const sync = () => confirm.setCustomValidity(confirm.value && confirm.value !== pw.elements.new_password.value ? 'Passwords do not match.' : '');
  confirm.addEventListener('input', sync);
  pw.elements.new_password.addEventListener('input', sync);
  enforceStrongPassword(pw.elements.new_password);
  bindForm(pw, {
    fields: pwFields,
    onSubmit: async (values) => {
      try {
        await api.post('/auth/change-password', values, { redirectOn401: false });
      } catch (err) {
        // Sessions are invalidated on password change; if this one went too, sign in again gracefully.
        if (err && err.status === 401 && err.code !== 'VALIDATION_ERROR' && !/current password/i.test(err.message || '')) { signInAgain(); return; }
        throw err;
      }
      pw.reset();
      // Confirm this session still works; otherwise send the user to sign in with the new password.
      const still = await getMe({ force: true }).catch(() => true); // null = signed out (401)
      if (!still) { signInAgain(); return; }
      toast('Password updated. You have been signed out on your other devices.');
    },
  });

  wireAvatar(me);
  if (me.role === 'teacher') loadTeacherProfile();
  mountAccountSecurity(content.querySelector('#security'), me);
}

function signInAgain() {
  toast('Password changed — please sign in again.', 'info');
  setTimeout(() => window.location.assign(loginUrl('/portal/profile.html')), 1200);
}

/* ---------------- Avatar ---------------- */
const AVATAR_MAX = 2 * 1024 * 1024;
const AVATAR_EXT = ['png', 'jpg', 'jpeg', 'webp'];

function refreshAvatars(me) {
  const bust = String(Date.now());
  setHtml(content.querySelector('#me-avatar'), avatar(me, { size: 72, bust }));
  document.querySelectorAll('.topbar__avatar').forEach((el) => { el.outerHTML = String(avatar(me, { className: 'topbar__avatar', bust })); });
}

function wireAvatar(me) {
  const input = content.querySelector('#avatar-file');
  const errEl = content.querySelector('#avatar-err');
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    errEl.textContent = '';
    if (!file) return;
    const ext = String(file.name).split('.').pop().toLowerCase();
    if (!AVATAR_EXT.includes(ext) || (file.type && !/^image\/(png|jpeg|webp)$/.test(file.type))) { errEl.textContent = 'Choose a PNG, JPG or WebP image.'; input.value = ''; return; }
    if (file.size > AVATAR_MAX) { errEl.textContent = 'This image is larger than 2 MB. Choose a smaller one.'; input.value = ''; return; }
    // Instant preview (data: URL — the CSP allows data: images, not blob:).
    const preview = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => resolve(''); r.readAsDataURL(file); });
    const holder = content.querySelector('#me-avatar .avatar');
    if (preview && /^data:image\/(png|jpeg|webp);/.test(preview) && holder) {
      holder.innerHTML = `<img class="avatar__img" src="${escapeHtml(preview)}" alt="">`;
      holder.classList.add('is-uploading');
    }
    const fd = new FormData();
    fd.append('avatar', file, file.name);
    try {
      const res = await upload('/auth/me/avatar', fd, { method: 'PUT', maxLabel: '2 MB' });
      const fresh = { ...me, avatar_url: (res && res.avatar_url) || `/api/v1/avatars/${me.id}` };
      setMe(fresh);
      toast('Profile photo updated.');
      render(fresh);
      refreshAvatars(fresh);
    } catch (err) {
      holder?.classList.remove('is-uploading');
      refreshAvatars(me);
      errEl.textContent = (err && err.message) || 'Could not upload the photo.';
    } finally {
      input.value = '';
    }
  });
  content.querySelector('[data-avatar-remove]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!await confirmDialog({ title: 'Remove your photo?', message: 'Your initials will be shown instead.', confirmText: 'Remove photo', danger: true })) return;
    try {
      await withBusy(btn, () => api.del('/auth/me/avatar'));
      const fresh = { ...me, avatar_url: null };
      setMe(fresh);
      toast('Profile photo removed.');
      render(fresh);
      refreshAvatars(fresh);
    } catch (err) { toastError(err); }
  });
}

/* ---------------- Teacher profile ---------------- */
function loadTeacherProfile() {
  const box = content.querySelector('#tp-box');
  withStates(box, () => api.get('/auth/me/teacher-profile'), (tp) => renderTeacherProfile(box, tp || {}), { skeleton: inlineLoading(3), compact: true });
}

function renderTeacherProfile(box, tp) {
  let subjects = Array.isArray(tp.subjects) ? [...tp.subjects] : [];
  const fields = [
    { name: 'headline', label: 'Headline', value: tp.headline || '', maxlength: 120, full: true, nullable: true, placeholder: 'e.g. Physics mentor for JEE & NEET' },
    { name: 'qualification', label: 'Qualification', value: tp.qualification || '', maxlength: 200, nullable: true, placeholder: 'e.g. M.Sc. Physics, B.Ed.' },
    { name: 'experience_years', label: 'Teaching experience (years)', type: 'number', min: 0, max: 60, step: 1, value: tp.experience_years ?? '', nullable: true },
    { name: 'bio', label: 'About you', type: 'textarea', rows: 5, maxlength: 2000, full: true, nullable: true, value: tp.bio || '', placeholder: 'How you teach, what students can expect…' },
  ];
  setHtml(box, html`<form class="form" id="tp-form">
    ${formAlert()}
    <div class="alert ${tp.is_public ? 'alert--success' : 'alert--info'}">${icon(tp.is_public ? 'checkCircle' : 'info', 18)}<div>
      <strong>${tp.is_public ? 'Public on the website' : 'Not public'}</strong> — admins control whether your profile is public on the website.
      ${tp.is_public ? 'Your name, photo, headline, qualification, experience, subjects and bio are shown; never your email or phone.' : ''}</div></div>
    <div class="form-grid">${fields.map(renderField)}</div>
    <div class="field" data-field="subjects">
      <label for="tp-subj">Subjects you teach</label>
      <div class="tag-input">
        <ul class="chips" id="tp-chips" aria-label="Subjects"></ul>
        <input id="tp-subj" class="input" maxlength="60" placeholder="Type a subject and press Enter" aria-describedby="tp-subj-help">
      </div>
      <span class="field__help" id="tp-subj-help">Up to 15 subjects. Press Enter or comma to add.</span>
      <span class="field__error" aria-live="polite"></span>
    </div>
    <div class="form-actions"><button type="submit" class="btn btn--primary">${icon('save', 16)} Save teacher profile</button></div>
  </form>`);
  const form = box.querySelector('#tp-form');
  const chips = box.querySelector('#tp-chips');
  const input = box.querySelector('#tp-subj');
  const drawChips = () => setHtml(chips, subjects.map((s, i) => html`<li class="chip">${s}<button type="button" class="btn btn--ghost btn--icon btn--sm" data-rm="${i}" aria-label="Remove ${s}">${icon('x', 12)}</button></li>`));
  const add = () => {
    const parts = input.value.split(',').map((x) => x.trim()).filter(Boolean);
    parts.forEach((v) => {
      if (subjects.length >= 15) return;
      if (!subjects.some((x) => x.toLowerCase() === v.toLowerCase())) subjects.push(v.slice(0, 60));
    });
    input.value = '';
    drawChips();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
    else if (e.key === 'Backspace' && !input.value && subjects.length) { subjects.pop(); drawChips(); }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) add(); });
  chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    subjects.splice(Number(b.dataset.rm), 1);
    drawChips();
    input.focus();
  });
  drawChips();
  bindForm(form, {
    fields,
    onSubmit: async (v) => {
      if (input.value.trim()) add();
      const saved = await api.put('/auth/me/teacher-profile', { ...v, subjects });
      subjects = Array.isArray(saved && saved.subjects) ? [...saved.subjects] : subjects;
      drawChips();
      toast('Teacher profile saved.');
    },
  });
}

function withCurrent(options, current) {
  if (!current || options.some((o) => o.value === current)) return options;
  return [{ value: current, label: current }, ...options];
}
