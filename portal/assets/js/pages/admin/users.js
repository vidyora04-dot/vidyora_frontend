// Users: Students / Teachers / Admins tabs, search, status filter, pagination, create/edit/suspend/delete.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import { hasPermission, isSuperAdmin } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTable, renderPagination, renderTabs, bindTabs,
  formDialog, confirmDialog, toast, toastError, statusBadge, roleBadge, fmtDate, fmtRelative, debounce,
  delegate, getQuery, setQuery, roleLabel, openModal, inlineLoading, errorState, fmtDateTime, pick, avatar, titleCase,
} from '../../core/ui.js';
import { PASSWORD_HELP, enforceStrongPassword } from '../../core/password.js';
import { progressView } from '../shared/progress.js';
import { sessionsTable } from '../shared/account-security.js';
import { twoFactorBadge } from '../shared/twofactor.js';

const { user, content } = await bootPage({ area: 'admin', page: 'users', permission: 'users.read', title: 'Users' });

const can = (p) => hasPermission(user, p);
const superAdmin = isSuperAdmin(user);
const TABS = [
  { value: 'student', label: 'Students' },
  { value: 'teacher', label: 'Teachers' },
  { value: 'admin', label: 'Admins' },
];
const q = getQuery();
const state = {
  tab: TABS.some((t) => t.value === q.tab) ? q.tab : 'student',
  search: q.search || '',
  status: ['active', 'suspended'].includes(q.status) ? q.status : '',
  page: Number(q.page) || 1,
  limit: 20,
};
let rowsById = new Map();

setHtml(content, html`
  ${pageHeader('Users', 'Manage students, teachers and administrators.',
    html`${can('reports.export') ? html`<a class="btn btn--secondary" id="u-export" href="${apiUrl('/exports/users.csv')}" download>${icon('download', 16)} Export CSV</a>` : ''}
      ${can('users.create') ? html`<button type="button" class="btn btn--primary" data-action="create">${icon('userPlus', 16)} Add user</button>` : ''}`)}
  <div id="tabs">${renderTabs(TABS, state.tab, 'User type')}</div>
  <div class="toolbar" role="search">
    <div class="field field--grow">
      <label for="u-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="u-search" class="input" type="search" placeholder="Name, email or phone" value="${state.search}"></div>
    </div>
    <div class="field">
      <label for="u-status">Status</label>
      <select id="u-status" class="select">
        <option value="">All statuses</option>
        <option value="active" ${state.status === 'active' ? html`selected` : ''}>Active</option>
        <option value="suspended" ${state.status === 'suspended' ? html`selected` : ''}>Suspended</option>
      </select>
    </div>
  </div>
  <section class="card" aria-live="polite" id="list"></section>`);

const list = content.querySelector('#list');
bindTabs(content.querySelector('#tabs'), (tab) => { state.tab = tab; state.page = 1; load(); });
content.querySelector('#u-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
content.querySelector('#u-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; load(); });

async function fetchUsers() {
  const base = { search: state.search, status: state.status };
  if (state.tab === 'admin') {
    // Admins tab shows both admin and super_admin accounts (small set, no paging needed).
    const [a, s] = await Promise.all([
      api.list('/users', { ...base, role: 'admin', limit: 100 }),
      api.list('/users', { ...base, role: 'super_admin', limit: 100 }),
    ]);
    const items = [...s.items, ...a.items];
    return { items, meta: null };
  }
  return api.list('/users', { ...base, role: state.tab, page: state.page, limit: state.limit });
}

function load() {
  setQuery({ tab: state.tab, search: state.search, status: state.status, page: state.page > 1 ? state.page : '' });
  const exp = content.querySelector('#u-export');
  if (exp) {
    // The export takes one role; the Admins tab exports every account (admins + super admins + others).
    exp.href = apiUrl('/exports/users.csv', { role: state.tab === 'admin' ? '' : state.tab });
    exp.title = state.tab === 'admin' ? 'Download all user accounts as CSV' : `Download ${TABS.find((t) => t.value === state.tab).label.toLowerCase()} as CSV`;
  }
  return withStates(list, fetchUsers, ({ items, meta }) => {
    rowsById = new Map(items.map((u) => [String(u.id), u]));
    const columns = [
      { label: 'Name', render: (u) => html`<div class="row" style="flex-wrap:nowrap">${avatar(u)}
        <div style="min-width:0"><div class="cell-title truncate">${u.name}${String(u.id) === String(user.id) ? html` <span class="badge badge--plain badge--teal">You</span>` : ''} ${twoFactorBadge(u.two_factor_enabled)}</div><div class="cell-sub truncate">${u.email}</div></div></div>` },
      { label: 'Phone', render: (u) => u.phone || '—' },
      ...(state.tab === 'admin' ? [{ label: 'Role', render: (u) => roleBadge(u.role) }] : []),
      { label: 'Status', render: (u) => statusBadge(u.status || 'active') },
      { label: 'Last login', render: (u) => (u.last_login_at ? html`<span title="${fmtDate(u.last_login_at)}">${fmtRelative(u.last_login_at)}</span>` : html`<span class="text-muted">Never</span>`) },
      { label: 'Joined', render: (u) => fmtDate(u.created_at) },
      { label: 'Actions', srOnlyLabel: true, className: 'actions', render: rowActions },
    ];
    setHtml(list, html`${renderTable({
      columns, rows: items, caption: `${roleLabel(state.tab)} accounts`,
      empty: { icon: 'users', title: state.search || state.status ? 'No users match your filters' : `No ${TABS.find((t) => t.value === state.tab).label.toLowerCase()} yet`, text: state.search ? 'Try a different name, email or phone.' : '' },
    })}${renderPagination(meta)}`);
  }, { skeleton: loadingState({ rows: 6 }) });
}

function canTouch(u) {
  return superAdmin || !['admin', 'super_admin'].includes(u.role);
}
function rowActions(u) {
  const self = String(u.id) === String(user.id);
  const touch = canTouch(u);
  const btns = [];
  btns.push(html`<button type="button" class="btn btn--secondary btn--sm" data-action="view" data-id="${u.id}">${icon(u.role === 'student' ? 'trending' : 'eye', 15)} ${u.role === 'student' ? 'Progress' : 'View'}</button>`);
  if (can('users.update') && touch) {
    btns.push(html`<button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${u.id}">${icon('edit', 15)} Edit</button>`);
    if (!self) {
      btns.push(u.status === 'suspended'
        ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="activate" data-id="${u.id}">${icon('check', 15)} Activate</button>`
        : html`<button type="button" class="btn btn--ghost btn--sm" data-action="suspend" data-id="${u.id}">${icon('ban', 15)} Suspend</button>`);
    }
  }
  if (can('users.update') && touch && !self) {
    btns.push(html`<button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="reset" data-id="${u.id}" aria-label="Reset password for ${u.name}" title="Reset password">${icon('key', 15)}</button>`);
  }
  if (can('users.update') && touch) {
    btns.push(html`<button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="sessions" data-id="${u.id}" aria-label="Sessions of ${u.name}" title="Sessions">${icon('smartphone', 15)}</button>`);
  }
  if (superAdmin && !self && u.two_factor_enabled) {
    btns.push(html`<button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="reset2fa" data-id="${u.id}" aria-label="Reset two-step verification for ${u.name}" title="Reset 2FA">${icon('shield', 15)}</button>`);
  }
  if (can('users.delete') && touch && !self && !isAnonymized(u)) {
    btns.push(html`<button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="anonymize" data-id="${u.id}" aria-label="Anonymize ${u.name}" title="Anonymize (remove personal data, keep academic records)">${icon('shield', 15)}</button>`);
  }
  if (can('users.delete') && touch && !self) {
    btns.push(html`<button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete" data-id="${u.id}" aria-label="Delete ${u.name}" title="Delete">${icon('trash', 15)}</button>`);
  }
  return btns.length ? html`<div class="btn-group">${btns}</div>` : html`<span class="text-muted text-sm" title="You can’t modify this account">${icon('lock', 14)}</span>`;
}

function roleOptions() {
  const opts = [{ value: 'student', label: 'Student' }, { value: 'teacher', label: 'Teacher' }];
  if (superAdmin) opts.push({ value: 'admin', label: 'Admin' }, { value: 'super_admin', label: 'Super Admin' });
  return opts;
}

async function createUser() {
  const defaultRole = state.tab === 'admin' ? (superAdmin ? 'admin' : 'student') : state.tab;
  const created = await formDialog({
    title: 'Add user',
    description: 'The user can sign in immediately with this email and password.',
    fields: [
      { name: 'name', label: 'Full name', required: true, maxlength: 100, full: true },
      { name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'off' },
      { name: 'phone', label: 'Phone', type: 'tel', required: true },
      { name: 'password', label: 'Temporary password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', help: `${PASSWORD_HELP} Ask them to change it after first login.` },
      { name: 'role', label: 'Role', type: 'select', required: true, options: roleOptions(), value: defaultRole, help: superAdmin ? '' : 'Only a super admin can create admin accounts.' },
    ],
    submitText: 'Create user',
    onOpen: ({ form }) => enforceStrongPassword(form.elements.password),
    onSubmit: (v) => api.post('/users', v),
  });
  if (created) {
    toast('User created.');
    const role = created.role || null;
    if (role) state.tab = ['admin', 'super_admin'].includes(role) ? 'admin' : role;
    setHtml(content.querySelector('#tabs'), renderTabs(TABS, state.tab, 'User type'));
    load();
  }
}

async function editUser(u) {
  const self = String(u.id) === String(user.id);
  const fields = [
    { name: 'name', label: 'Full name', required: true, value: u.name, maxlength: 100, full: true },
    { name: 'phone', label: 'Phone', type: 'tel', value: u.phone || '' },
  ];
  if (!self) {
    const opts = roleOptions();
    if (!opts.some((o) => o.value === u.role)) opts.push({ value: u.role, label: roleLabel(u.role), disabled: true });
    fields.push(
      { name: 'role', label: 'Role', type: 'select', options: opts, value: u.role },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }], value: u.status || 'active', help: 'Suspended users cannot sign in.' },
    );
  }
  const ok = await formDialog({
    title: `Edit ${u.name}`,
    description: u.email,
    intro: self ? html`<div class="alert alert--info">${icon('info', 18)} You can’t change your own role or status.</div>` : '',
    fields,
    onSubmit: (v) => api.patch(`/users/${u.id}`, v),
  });
  if (ok) { toast('User updated.'); load(); }
}

async function setStatus(u, status) {
  const suspend = status === 'suspended';
  const yes = await confirmDialog({
    title: suspend ? `Suspend ${u.name}?` : `Activate ${u.name}?`,
    message: suspend ? 'They will be signed out and won’t be able to sign in until reactivated.' : 'They will be able to sign in again.',
    confirmText: suspend ? 'Suspend' : 'Activate',
    danger: suspend,
  });
  if (!yes) return;
  try {
    await api.patch(`/users/${u.id}`, { status });
    toast(suspend ? 'User suspended.' : 'User activated.');
    load();
  } catch (err) { toastError(err); }
}

async function deleteUser(u) {
  const yes = await confirmDialog({
    title: `Delete ${u.name}?`,
    message: 'This permanently removes the account. Consider suspending instead if you may need their history.',
    confirmText: 'Delete user', danger: true,
  });
  if (!yes) return;
  try {
    await api.del(`/users/${u.id}`);
    toast('User deleted.');
    load();
  } catch (err) {
    if (err && err.status === 409 && Array.isArray(err.details) && err.details.length) { offerAlternatives(u, err); return; }
    toastError(err);
  }
}

const RECORD_LABELS = { enrollments: 'Enrolments', test_attempts: 'Test attempts', submissions: 'Assignment submissions', attendance: 'Attendance records', doubts: 'Doubts', batches: 'Batches taught' };
/** §31: DELETE refused because the account has academic records → explain and offer Suspend / Anonymize instead. */
function offerAlternatives(u, err) {
  const canSuspend = can('users.update') && u.status !== 'suspended';
  const canAnon = can('users.delete') && !isAnonymized(u);
  const m = openModal({
    title: `${u.name} can’t be deleted`,
    size: 'sm',
    body: html`<p>${err.message}</p>
      <dl class="kv" data-records>${err.details.map((d) => html`<dt>${RECORD_LABELS[d.field] || titleCase(d.field || '')}</dt><dd>${d.message}</dd>`)}</dl>
      <p class="text-sm text-muted mb-0">Suspend to block sign-in and keep everything, or anonymize to remove personal data and keep the records.</p>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>
      ${canAnon ? html`<button type="button" class="btn btn--danger-ghost" data-alt="anonymize">${icon('shield', 16)} Anonymize</button>` : ''}
      ${canSuspend ? html`<button type="button" class="btn btn--primary" data-alt="suspend">${icon('ban', 16)} Suspend</button>` : ''}`,
  });
  m.el.querySelector('[data-alt="suspend"]')?.addEventListener('click', () => { m.close(); setStatus(u, 'suspended'); });
  m.el.querySelector('[data-alt="anonymize"]')?.addEventListener('click', () => { m.close(); anonymizeUser(u); });
}

/** §25.7: anonymized accounts get a placeholder e-mail (backend users.service anonymize). */
function isAnonymized(u) { return /^anonymized-\d+@invalid\.local$/.test(String(u.email || '')); }

async function anonymizeUser(u) {
  const yes = await confirmDialog({
    title: `Anonymize ${u.name}?`,
    message: 'Their name, e-mail, phone, photo, guardian details, teacher profile, AI history and notifications are removed and the account is suspended. Attendance, marks and submissions are kept without personal details. This cannot be undone.',
    confirmText: 'Anonymize', danger: true,
  });
  if (!yes) return;
  try {
    await api.post(`/users/${u.id}/anonymize`, {});
    toast('Personal data removed — the account is anonymized.');
    load();
  } catch (err) { toastError(err); }
}

async function resetPassword(u) {
  const ok = await formDialog({
    title: `Reset password for ${u.name}`,
    description: u.email,
    intro: html`<div class="alert alert--info">${icon('info', 18)}<div>Set a new temporary password and share it with them securely. They should change it after signing in.</div></div>`,
    fields: [
      { name: 'new_password', label: 'New password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', full: true, help: PASSWORD_HELP },
      { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', full: true, skip: true },
    ],
    grid: false,
    submitText: 'Reset password',
    onOpen: ({ form }) => {
      const c = form.elements.confirm;
      const sync = () => c.setCustomValidity(c.value && c.value !== form.elements.new_password.value ? 'Passwords do not match.' : '');
      c.addEventListener('input', sync);
      form.elements.new_password.addEventListener('input', sync);
      enforceStrongPassword(form.elements.new_password);
    },
    onSubmit: (v) => api.post(`/users/${u.id}/reset-password`, { new_password: v.new_password }),
  });
  if (ok) toast(`Password reset for ${u.name}.`);
}

/** §35: a user's active sessions — revoke one, or sign out everywhere (users.update). */
function showSessions(u) {
  const m = openModal({
    title: `Sessions — ${u.name}`,
    description: u.email,
    size: 'lg',
    body: html`<div aria-live="polite" id="us-box">${inlineLoading(3)}</div>`,
    footer: html`<button type="button" class="btn btn--danger-ghost" data-revoke-all>${icon('logout', 16)} Sign out everywhere</button>
      <button type="button" class="btn btn--primary" data-close>Close</button>`,
  });
  const box = m.el.querySelector('#us-box');
  const all = m.el.querySelector('[data-revoke-all]');
  const loadList = () => withStates(box, () => api.get(`/users/${u.id}/sessions`), (rows) => {
    const list = Array.isArray(rows) ? rows : [];
    all.disabled = !list.length;
    setHtml(box, sessionsTable(list));
  }, { skeleton: inlineLoading(3), compact: true });
  delegate(box, 'click', '[data-session-revoke]', async (e, el) => {
    if (!await confirmDialog({ title: 'Sign out this session?', message: `${u.name} will have to sign in again on that device.`, confirmText: 'Sign out session', danger: true })) return;
    try {
      await api.del(`/users/${u.id}/sessions/${encodeURIComponent(el.dataset.sessionRevoke)}`);
      toast('Session signed out.');
    } catch (err) {
      if (!(err && err.status === 404)) toastError(err);
    }
    loadList();
  });
  all.addEventListener('click', async () => {
    if (!await confirmDialog({ title: `Sign ${u.name} out everywhere?`, message: 'Every device and browser they are signed in on will have to sign in again.', confirmText: 'Sign out everywhere', danger: true })) return;
    try {
      const r = await api.post(`/users/${u.id}/sessions/revoke-all`, {});
      const n = Number(r && r.revoked) || 0;
      toast(`Signed out ${n} session${n === 1 ? '' : 's'}.`);
      loadList();
    } catch (err) { toastError(err); }
  });
  loadList();
}

/** §35: super admin removes a user's 2FA (lost phone + codes). Ends all their sessions. */
async function reset2fa(u) {
  const yes = await confirmDialog({
    title: `Reset two-step verification for ${u.name}?`,
    message: 'Their authenticator and recovery codes stop working and they are signed out everywhere. They can sign in with their password only (and set up 2FA again, which their role may require). Only do this after confirming their identity.',
    confirmText: 'Reset 2FA', danger: true,
  });
  if (!yes) return;
  try {
    await api.post(`/users/${u.id}/2fa/reset`, {});
    toast(`Two-step verification reset for ${u.name}.`);
    load();
  } catch (err) { toastError(err); }
}

/** Read-only summary of a teacher's public profile (drawer). */
function teacherProfileBlock(tp) {
  const subjects = Array.isArray(tp.subjects) ? tp.subjects : [];
  const editable = can('users.update');
  return html`<div class="divider-label">Teacher profile (website)</div>
    <div class="row row--between mb-2">
      ${tp.is_public ? html`<span class="badge badge--success">Public on website</span>` : html`<span class="badge badge--navy">Hidden from website</span>`}
      ${editable ? html`<button type="button" class="btn btn--secondary btn--sm" data-edit-tp>${icon('edit', 15)} Edit profile</button>` : ''}
    </div>
    <dl class="kv mb-4">
      <dt>Headline</dt><dd>${tp.headline || '—'}</dd>
      <dt>Qualification</dt><dd>${tp.qualification || '—'}</dd>
      <dt>Experience</dt><dd>${tp.experience_years !== null && tp.experience_years !== undefined ? `${tp.experience_years} yr${Number(tp.experience_years) === 1 ? '' : 's'}` : '—'}</dd>
      <dt>Subjects</dt><dd>${subjects.length ? subjects.join(', ') : '—'}</dd>
      <dt>Display order</dt><dd>${tp.sort_order ?? 0}</dd>
    </dl>
    ${tp.bio ? html`<p class="text-sm" style="white-space:pre-line">${tp.bio}</p>` : ''}`;
}

/** Admin edit of a teacher profile incl. is_public + sort_order (PUT /users/:id/teacher-profile). */
function editTeacherProfile(u, tp = {}) {
  return formDialog({
    title: `Teacher profile — ${u.name}`,
    description: 'Shown on the public website’s Teachers page when “Public” is on. Email and phone are never shown.',
    size: 'lg',
    fields: [
      { name: 'headline', label: 'Headline', value: tp.headline || '', maxlength: 120, full: true, nullable: true },
      { name: 'qualification', label: 'Qualification', value: tp.qualification || '', maxlength: 200, nullable: true },
      { name: 'experience_years', label: 'Experience (years)', type: 'number', min: 0, max: 60, step: 1, value: tp.experience_years ?? '', nullable: true },
      { name: 'subjects', label: 'Subjects', value: (tp.subjects || []).join(', '), full: true, help: 'Comma-separated, up to 15.', skip: true },
      { name: 'bio', label: 'Bio', type: 'textarea', rows: 5, maxlength: 2000, full: true, nullable: true, value: tp.bio || '' },
      { name: 'sort_order', label: 'Display order', type: 'number', min: 0, max: 10000, step: 1, value: tp.sort_order ?? 0, help: 'Lower numbers appear first.' },
      { name: 'is_public', label: 'Show this teacher on the public website', type: 'checkbox', value: !!tp.is_public },
    ],
    submitText: 'Save profile',
    onSubmit: (v, { form }) => {
      const subjects = form.elements.subjects.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 15);
      return api.put(`/users/${u.id}/teacher-profile`, { ...v, subjects, sort_order: v.sort_order ?? 0 });
    },
  });
}

/** Detail drawer: profile + (students) progress, with quick actions. */
function viewUser(u) {
  const isStudent = u.role === 'student';
  const m = openModal({
    title: u.name,
    description: `${roleLabel(u.role)} · ${u.email}`,
    size: 'drawer',
    body: html`<div id="ud">${inlineLoading(4)}</div>`,
    footer: html`${can('users.update') && canTouch(u) && String(u.id) !== String(user.id) ? html`<button type="button" class="btn btn--secondary" data-reset>${icon('key', 16)} Reset password</button>` : ''}
      <button type="button" class="btn btn--primary" data-close>Close</button>`,
  });
  const box = m.el.querySelector('#ud');
  m.el.querySelector('[data-reset]')?.addEventListener('click', () => resetPassword(u));
  async function loadDetail() {
    setHtml(box, inlineLoading(4));
    try {
      const [detail, progress] = await Promise.all([
        api.get(`/users/${u.id}`).catch(() => u),
        isStudent ? api.get(`/users/${u.id}/progress`) : Promise.resolve(null),
      ]);
      const d = { ...u, ...(detail || {}) };
      const p = d.profile || d;
      const tp = d.teacher_profile;
      setHtml(box, html`<div class="row mb-4" style="gap:14px;flex-wrap:nowrap">${avatar(d, { size: 56 })}
          <div style="min-width:0"><div class="list__title truncate">${d.name}</div><div class="text-sm text-muted truncate">${d.email}</div></div></div>
        <dl class="kv mb-4">
          <dt>Status</dt><dd>${statusBadge(d.status || 'active')}</dd>
          <dt>Phone</dt><dd>${d.phone || '—'}</dd>
          ${isStudent ? html`<dt>Class / level</dt><dd>${pick(p, 'class_level') || '—'}</dd>
            <dt>City</dt><dd>${pick(p, 'city') || '—'}</dd>
            ${pick(p, 'guardian_name') ? html`<dt>Guardian</dt><dd>${p.guardian_name}${pick(p, 'guardian_phone') ? ` · ${p.guardian_phone}` : ''}</dd>` : ''}` : ''}
          <dt>Joined</dt><dd>${fmtDate(d.created_at)}</dd>
          <dt>Last login</dt><dd>${d.last_login_at ? fmtDateTime(d.last_login_at) : 'Never'}</dd>
          ${d.two_factor_enabled !== undefined ? html`<dt>Two-step verification</dt><dd>${d.two_factor_enabled ? 'On' : 'Off'}</dd>` : ''}
        </dl>
        ${Array.isArray(d.enrollments) && d.enrollments.length ? html`<div class="divider-label">Batches</div>
          <ul class="chips mb-4">${d.enrollments.map((e) => html`<li class="chip" style="padding-right:10px">${pick(e, 'batch_name', 'name')}${pick(e, 'course_title') ? ` — ${e.course_title}` : ''}</li>`)}</ul>` : ''}
        ${Array.isArray(d.batches) && d.batches.length ? html`<div class="divider-label">Batches taught</div>
          <ul class="chips mb-4">${d.batches.map((b) => html`<li class="chip" style="padding-right:10px">${b.name}${b.course_title ? ` — ${b.course_title}` : ''}</li>`)}</ul>` : ''}
        ${d.role === 'teacher' && tp ? teacherProfileBlock(tp) : ''}
        ${isStudent ? html`<div class="divider-label">Progress</div>${progressView(progress || {}, { compact: true })}` : ''}`);
      box.querySelector('[data-edit-tp]')?.addEventListener('click', async () => {
        if (await editTeacherProfile(d, tp)) { toast('Teacher profile saved.'); loadDetail(); }
      });
    } catch (err) {
      setHtml(box, errorState(err, { compact: true }));
      box.querySelector('[data-retry]')?.addEventListener('click', loadDetail);
    }
  }
  loadDetail();
}

delegate(content, 'click', '[data-action]', (e, el) => {
  const u = rowsById.get(el.dataset.id);
  switch (el.dataset.action) {
    case 'create': return createUser();
    case 'edit': return u && editUser(u);
    case 'suspend': return u && setStatus(u, 'suspended');
    case 'activate': return u && setStatus(u, 'active');
    case 'delete': return u && deleteUser(u);
    case 'anonymize': return u && anonymizeUser(u);
    case 'view': return u && viewUser(u);
    case 'reset': return u && resetPassword(u);
    case 'sessions': return u && showSessions(u);
    case 'reset2fa': return u && reset2fa(u);
    default: return null;
  }
});
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); content.querySelector('#list').scrollIntoView({ block: 'start', behavior: 'smooth' }); });

load();
