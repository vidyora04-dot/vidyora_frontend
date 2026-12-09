// Enquiries (website leads): filter by status/type, update status + notes.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, formDialog, toast, statusBadge, badge,
  fmtDateTime, fmtRelative, delegate, openModal, getQuery, setQuery, titleCase, debounce, bindCopy, confirmDialog,
} from '../../core/ui.js';
import { PASSWORD_HELP, enforceStrongPassword } from '../../core/password.js';
import { ENQUIRY_STATUSES, ENQUIRY_TYPES, ENQUIRY_TYPE_LABELS } from '../shared/constants.js';

const { user, content } = await bootPage({ area: 'admin', page: 'enquiries', permission: 'enquiries.read', title: 'Enquiries' });
const canManage = hasPermission(user, 'enquiries.manage');
const canConvert = canManage && hasPermission(user, 'users.create');
const typeLabel = (t) => ENQUIRY_TYPE_LABELS[t] || titleCase(t || 'contact');
const TYPE_TONE = { demo: 'teal', free_session: 'info' };
const q = getQuery();
const state = {
  status: ENQUIRY_STATUSES.includes(q.status) ? q.status : '',
  type: ENQUIRY_TYPES.includes(q.type) ? q.type : '',
  search: q.search || '', page: Number(q.page) || 1, limit: 20,
};
let rowsById = new Map();

setHtml(content, html`
  ${pageHeader('Enquiries', 'Demo requests, free-session sign-ups and contact messages from the website.',
    hasPermission(user, 'reports.export') ? html`<a class="btn btn--secondary" id="e-export" href="${apiUrl('/exports/enquiries.csv')}" download>${icon('download', 16)} Export CSV</a>` : '')}
  <div class="toolbar" role="search">
    <div class="field field--grow"><label for="e-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="e-search" class="input" type="search" placeholder="Name, phone or email" value="${state.search}"></div></div>
    <div class="field"><label for="e-status">Status</label><select id="e-status" class="select"><option value="">All statuses</option>
      ${ENQUIRY_STATUSES.map((s) => html`<option value="${s}">${titleCase(s)}</option>`)}</select></div>
    <div class="field"><label for="e-type">Type</label><select id="e-type" class="select"><option value="">All types</option>
      ${ENQUIRY_TYPES.map((t) => html`<option value="${t}">${typeLabel(t)}</option>`)}</select></div>
  </div>
  <section class="card" id="list" aria-live="polite"></section>`);

const list = content.querySelector('#list');
content.querySelector('#e-status').value = state.status;
content.querySelector('#e-type').value = state.type;
content.querySelector('#e-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
content.querySelector('#e-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; load(); });
content.querySelector('#e-type').addEventListener('change', (e) => { state.type = e.target.value; state.page = 1; load(); });

function load() {
  setQuery({ status: state.status, type: state.type, search: state.search, page: state.page > 1 ? state.page : '' });
  const exp = content.querySelector('#e-export');
  if (exp) exp.href = apiUrl('/exports/enquiries.csv', { status: state.status, type: state.type });
  return withStates(list, async () => {
    const res = await api.list('/enquiries', { status: state.status, type: state.type, search: state.search, page: state.page, limit: state.limit });
    let items = res.items;
    if (state.status) items = items.filter((x) => x.status === state.status);
    if (state.type) items = items.filter((x) => x.type === state.type);
    return { items, meta: res.meta };
  }, ({ items, meta }) => {
    rowsById = new Map(items.map((x) => [String(x.id), x]));
    const columns = [
      { label: 'Name', render: (x) => html`<div class="cell-title">${x.name}</div><div class="cell-sub">${x.email || ''}</div>` },
      { label: 'Phone', render: (x) => html`<a href="tel:${String(x.phone || '').replace(/[^0-9+]/g, '')}" class="nowrap">${x.phone}</a>` },
      { label: 'Type', render: (x) => html`${badge(typeLabel(x.type), TYPE_TONE[x.type] || '')}${x.class_title ? html`<div class="cell-sub">${x.class_title}${x.class_starts_at ? ` · ${fmtDateTime(x.class_starts_at)}` : ''}</div>` : ''}` },
      { label: 'Interest', render: (x) => html`<div>${x.course_interest || '—'}</div>${x.message ? html`<div class="cell-sub truncate" style="max-width:260px" title="${x.message}">${x.message}</div>` : ''}` },
      { label: 'Status', render: (x) => statusBadge(x.status || 'new') },
      { label: 'Received', render: (x) => html`<span class="nowrap" title="${fmtDateTime(x.created_at)}">${fmtRelative(x.created_at)}</span>` },
      { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (x) => html`<div class="btn-group">
        <button type="button" class="btn btn--ghost btn--sm" data-action="open" data-id="${x.id}">${canManage ? html`${icon('edit', 15)} Update` : html`${icon('eye', 15)} View`}</button>
        ${canConvert && x.status !== 'converted' ? html`<button type="button" class="btn btn--secondary btn--sm" data-action="convert" data-id="${x.id}">${icon('userPlus', 15)} Convert</button>` : ''}</div>` },
    ];
    setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Enquiries',
      empty: { icon: 'inbox', title: 'No enquiries found', text: state.status || state.type || state.search ? 'Try clearing the filters.' : 'Leads from the website’s demo and contact forms will appear here.' } })}${renderPagination(meta)}`);
  });
}

async function openEnquiry(x) {
  const details = html`<dl class="kv mb-4">
    <dt>Name</dt><dd>${x.name}</dd>
    <dt>Phone</dt><dd>${x.phone}</dd>
    ${x.email ? html`<dt>Email</dt><dd>${x.email}</dd>` : ''}
    <dt>Type</dt><dd>${typeLabel(x.type)}</dd>
    ${x.class_title || x.class_id ? html`<dt>Free session</dt><dd>${x.class_title || `Class #${x.class_id}`}${x.class_starts_at ? ` · ${fmtDateTime(x.class_starts_at)}` : ''}</dd>` : ''}
    ${x.course_interest ? html`<dt>Interested in</dt><dd>${x.course_interest}</dd>` : ''}
    <dt>Received</dt><dd>${fmtDateTime(x.created_at)}</dd>
    <dt>Message</dt><dd class="pre-wrap">${x.message || '—'}</dd>
  </dl>`;
  const fields = canManage ? [
    { name: 'status', label: 'Status', type: 'select', required: true, value: x.status || 'new', options: ENQUIRY_STATUSES.map((s) => ({ value: s, label: titleCase(s) })) },
    { name: 'notes', label: 'Internal notes', type: 'textarea', value: x.notes || '', rows: 4, maxlength: 2000, full: true, placeholder: 'e.g. Called on 3 Dec, demo booked for Saturday 5 pm.' },
  ] : [];
  if (!canManage) {
    openModal({ title: 'Enquiry', body: html`${details}${x.notes ? html`<div class="divider-label">Notes</div><p class="pre-wrap">${x.notes}</p>` : ''}`,
      footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>` });
    return;
  }
  const saved = await formDialog({
    title: 'Update enquiry', intro: details, fields, submitText: 'Save',
    onSubmit: (v) => api.patch(`/enquiries/${x.id}`, { status: v.status, notes: v.notes ?? '' }),
  });
  if (saved) { toast('Enquiry updated.'); load(); }
}

/** Convert a lead into a student account; shows the generated temporary password once. */
async function convertEnquiry(x) {
  const res = await formDialog({
    title: 'Convert to student',
    description: `${x.name} · ${x.phone}`,
    intro: html`<p class="text-sm text-muted mb-0">Creates a student account and marks the enquiry as converted. Leave the password empty to generate a temporary one.</p>`,
    fields: [
      { name: 'name', label: 'Full name', required: true, maxlength: 100, value: x.name || '' },
      { name: 'phone', label: 'Phone', type: 'tel', required: true, value: x.phone || '' },
      { name: 'email', label: 'Email (login)', type: 'email', required: true, value: x.email || '', autocomplete: 'off', full: true },
      { name: 'password', label: 'Password (optional)', type: 'password', minlength: 8, autocomplete: 'new-password', full: true, help: `${PASSWORD_HELP} Empty = generate a temporary password.` },
    ],
    submitText: 'Create student',
    onOpen: ({ form }) => enforceStrongPassword(form.elements.password),
    onSubmit: (v) => api.post(`/enquiries/${x.id}/convert`, v),
  });
  if (!res) return;
  load();
  const u = (res && res.user) || {};
  const temp = res && res.temp_password;
  const m = openModal({
    title: 'Student account created',
    dismissible: true,
    body: html`<div class="alert alert--success mb-4">${icon('checkCircle', 18)}<div><strong>${u.name || x.name}</strong> can now sign in as a student${u.email ? html` with <strong>${u.email}</strong>` : ''}.</div></div>
      ${temp ? html`<div class="field"><span class="label">Temporary password</span>
        <div class="secret"><code>${temp}</code><button type="button" class="btn btn--secondary btn--sm" data-copy="${temp}" data-copy-msg="Password copied.">${icon('copy', 15)} Copy</button></div>
        <span class="field__help">${icon('alert', 13)} This password is shown only once. Share it securely and ask the student to change it after signing in.</span></div>`
      : html`<p class="text-sm mb-0">They can sign in with the password you set.</p>`}
      <p class="text-sm text-muted mt-4 mb-0">Next step: enrol them in a batch from <a href="/portal/admin/batches.html">Batches</a>.</p>`,
    footer: html`<button type="button" class="btn btn--primary" data-done>Done</button>`,
    initialFocus: temp ? '[data-copy]' : '[data-done]',
  });
  bindCopy(m.el);
  m.el.querySelector('[data-done]').addEventListener('click', async () => {
    if (temp && !await confirmDialog({ title: 'Close this dialog?', message: 'The temporary password won’t be shown again. Make sure you copied it.', confirmText: 'I’ve copied it' })) return;
    m.close(true);
  });
}

delegate(content, 'click', '[data-action="convert"]', (e, el) => { const x = rowsById.get(el.dataset.id); if (x) convertEnquiry(x); });
delegate(content, 'click', '[data-action="open"]', (e, el) => { const x = rowsById.get(el.dataset.id); if (x) openEnquiry(x); });
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });
load();
