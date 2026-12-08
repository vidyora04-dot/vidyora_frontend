// Courses: category filter, create/edit, toggle active, manage subjects, delete.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTable, renderPagination, formDialog, confirmDialog,
  toast, toastError, statusBadge, badge, fmtINR, debounce, delegate, openModal, inlineLoading, errorState,
  emptyState, getQuery, setQuery, withBusy, showFormError, clearFormErrors, formAlert, pick,
} from '../../core/ui.js';

const { user, content } = await bootPage({ area: 'admin', page: 'courses', permission: 'courses.read', title: 'Courses' });
const canManage = hasPermission(user, 'courses.manage');

const q = getQuery();
const state = { category: q.category || '', search: q.search || '', status: q.status || '', page: Number(q.page) || 1, limit: 20 };
let categories = [];
let rowsById = new Map();

setHtml(content, html`
  ${pageHeader('Courses', 'Your catalogue across School, Competitive exams and Nursing.',
    canManage ? html`<button type="button" class="btn btn--primary" data-action="create">${icon('plus', 16)} New course</button>` : '')}
  <div class="toolbar" role="search">
    <div class="field field--grow"><label for="c-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="c-search" class="input" type="search" placeholder="Course title" value="${state.search}"></div></div>
    <div class="field"><label for="c-cat">Category</label><select id="c-cat" class="select"><option value="">All categories</option></select></div>
    <div class="field"><label for="c-status">Status</label><select id="c-status" class="select">
      <option value="">All</option><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
  </div>
  <section class="card" id="list" aria-live="polite"></section>`);

const list = content.querySelector('#list');
const catSel = content.querySelector('#c-cat');
content.querySelector('#c-status').value = state.status;

content.querySelector('#c-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
catSel.addEventListener('change', (e) => { state.category = e.target.value; state.page = 1; load(); });
content.querySelector('#c-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; load(); });

function categoryOf(c) {
  return categories.find((k) => String(k.id) === String(c.category_id) || (c.category_slug && k.slug === c.category_slug));
}
const isActive = (c) => c.is_active === true || c.is_active === 1 || c.is_active === '1';

async function fetchCourses() {
  if (!categories.length) {
    categories = await api.get('/categories').catch(() => []) || [];
    setHtml(catSel, html`<option value="">All categories</option>${categories.map((k) => html`<option value="${k.slug}">${k.name}</option>`)}`);
    catSel.value = state.category;
  }
  const cat = categories.find((k) => k.slug === state.category);
  const res = await api.list('/courses', {
    category: state.category, category_id: cat ? cat.id : '', search: state.search, page: state.page, limit: state.limit,
    is_active: state.status === 'active' ? 1 : state.status === 'inactive' ? 0 : '',
  });
  // Client-side safety net in case the server ignores a filter.
  let items = res.items;
  if (cat) items = items.filter((c) => !c.category_id && !c.category_slug ? true : (String(c.category_id) === String(cat.id) || c.category_slug === cat.slug));
  if (state.status) items = items.filter((c) => (state.status === 'active') === isActive(c));
  if (state.search) { const s = state.search.toLowerCase(); items = items.filter((c) => String(c.title || '').toLowerCase().includes(s) || String(c.slug || '').includes(s)); }
  return { items, meta: res.meta };
}

function load() {
  setQuery({ category: state.category, search: state.search, status: state.status, page: state.page > 1 ? state.page : '' });
  return withStates(list, fetchCourses, ({ items, meta }) => {
    rowsById = new Map(items.map((c) => [String(c.id), c]));
    const columns = [
      { label: 'Course', render: (c) => html`<div class="cell-title">${c.title}</div><div class="cell-sub">${c.short_description || c.slug || ''}</div>` },
      { label: 'Category', render: (c) => badge(pick(c, 'category_name') || categoryOf(c)?.name || '—', 'navy') },
      { label: 'Level', render: (c) => c.level || '—' },
      { label: 'Fee', render: (c) => html`<span class="nowrap">${fmtINR(c.fee)}</span>` },
      { label: 'Subjects', render: (c) => (Array.isArray(c.subjects) ? c.subjects.length : pick(c, 'subjects_count', 'subject_count') ?? '—') },
      { label: 'Status', render: (c) => (canManage
        ? html`<label class="check" title="Toggle visibility"><input type="checkbox" data-action="toggle" data-id="${c.id}" ${isActive(c) ? html`checked` : ''} aria-label="Active: ${c.title}"> ${statusBadge(isActive(c) ? 'active' : 'inactive')}</label>`
        : statusBadge(isActive(c) ? 'active' : 'inactive')) },
      { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (c) => html`<div class="btn-group">
        <button type="button" class="btn btn--ghost btn--sm" data-action="subjects" data-id="${c.id}">${icon('list', 15)} Subjects</button>
        ${canManage ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${c.id}">${icon('edit', 15)} Edit</button>
        <button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete" data-id="${c.id}" aria-label="Delete ${c.title}" title="Delete">${icon('trash', 15)}</button>` : ''}
      </div>` },
    ];
    setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Courses',
      empty: { icon: 'book', title: 'No courses found', text: state.search || state.category || state.status ? 'Try clearing the filters.' : 'Create your first course to get started.' } })}${renderPagination(meta)}`);
  });
}

function courseFields(c = {}) {
  return [
    { name: 'title', label: 'Title', required: true, value: c.title || '', maxlength: 150, full: true },
    { name: 'category_id', label: 'Category', type: 'select', required: true, numeric: true, placeholder: 'Select category', value: c.category_id ?? categoryOf(c)?.id ?? '', options: categories.map((k) => ({ value: k.id, label: k.name })) },
    { name: 'slug', label: 'URL slug', value: c.slug || '', pattern: '[a-z0-9]+(-[a-z0-9]+)*', help: 'Lowercase, hyphen-separated. Leave blank to generate.' },
    { name: 'level', nullable: !!c.id, label: 'Level', value: c.level || '', placeholder: 'e.g. Class 11–12, Undergraduate' },
    { name: 'fee', label: 'Fee (₹)', type: 'number', min: 0, step: 1, value: c.fee ?? '', required: true },
    { name: 'short_description', nullable: !!c.id, label: 'Short description', value: c.short_description || '', maxlength: 240, full: true, help: 'Shown on course cards.' },
    { name: 'description', nullable: !!c.id, label: 'Full description', type: 'textarea', value: c.description || '', full: true, rows: 5 },
    { name: 'is_active', label: 'Active (visible on the website)', type: 'checkbox', value: c.id ? isActive(c) : true, full: true },
  ];
}

async function editCourse(c) {
  let full = c;
  if (c && c.id) {
    try { full = { ...c, ...(await api.get(`/courses/${c.id}`)) }; } catch { /* use list data */ }
  }
  const saved = await formDialog({
    title: c ? `Edit ${c.title}` : 'New course',
    size: 'lg',
    fields: courseFields(full || {}),
    submitText: c ? 'Save changes' : 'Create course',
    onSubmit: (v) => (c ? api.patch(`/courses/${c.id}`, v) : api.post('/courses', v)),
  });
  if (saved) { toast(c ? 'Course updated.' : 'Course created.'); load(); }
}

async function toggleCourse(c, checkbox) {
  const next = checkbox.checked;
  checkbox.disabled = true;
  try {
    await api.patch(`/courses/${c.id}`, { is_active: next });
    toast(next ? `“${c.title}” is now active.` : `“${c.title}” is now hidden.`);
    load();
  } catch (err) {
    checkbox.checked = !next;
    checkbox.disabled = false;
    toastError(err);
  }
}

async function deleteCourse(c) {
  if (!await confirmDialog({ title: `Delete “${c.title}”?`, message: 'This removes the course and its subjects. Courses with batches may not be deletable — deactivate them instead.', confirmText: 'Delete course', danger: true })) return;
  try { await api.del(`/courses/${c.id}`); toast('Course deleted.'); load(); } catch (err) {
    // 409: e.g. the course still has recordings — keep the server's reason and suggest hiding it instead.
    if (err && err.status === 409) toast(/deactivat|hide|inactive/i.test(err.message || '') ? err.message : `${err.message || 'This course can’t be deleted.'} You can hide it from the website instead (Edit → untick “Active (visible on the website)”).`, 'error');
    else toastError(err);
  }
}

function subjectsModal(c) {
  const m = openModal({
    title: `Subjects — ${c.title}`,
    description: 'Subjects are used for classes, materials and doubts.',
    body: html`<div id="subj-body">${inlineLoading(3)}</div>
      ${canManage ? html`<form class="form mt-4" id="subj-form" novalidate>
        ${formAlert()}
        <div class="row" style="align-items:flex-end;flex-wrap:nowrap">
          <div class="field" data-field="name" style="flex:1"><label for="subj-name">New subject</label>
            <input id="subj-name" name="name" class="input" required maxlength="100" placeholder="e.g. Physics" aria-describedby="subj-err">
            <span class="field__error" id="subj-err" aria-live="polite"></span></div>
          <button type="submit" class="btn btn--primary">${icon('plus', 16)} Add</button>
        </div></form>` : ''}`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Done</button>`,
  });
  const body = m.el.querySelector('#subj-body');
  let subjects = [];
  const render = () => setHtml(body, subjects.length
    ? html`<ul class="list card">${subjects.map((s) => html`<li class="list__item"><div class="list__main"><div class="list__title">${s.name}</div></div>
        ${canManage ? html`<button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-del-subject="${s.id}" aria-label="Delete subject ${s.name}">${icon('trash', 15)}</button>` : ''}</li>`)}</ul>`
    : emptyState({ icon: 'list', title: 'No subjects yet', compact: true }));
  const fetchSubjects = async () => {
    setHtml(body, inlineLoading(3));
    try {
      const d = await api.get(`/courses/${c.id}`);
      subjects = (d && d.subjects) || [];
      render();
    } catch (err) {
      setHtml(body, errorState(err, { compact: true }));
      body.querySelector('[data-retry]')?.addEventListener('click', fetchSubjects);
    }
  };
  fetchSubjects();

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del-subject]');
    if (!b) return;
    const s = subjects.find((x) => String(x.id) === b.dataset.delSubject);
    if (!s || !await confirmDialog({ title: `Delete subject “${s.name}”?`, message: 'Classes and materials linked to it will lose the subject tag.', confirmText: 'Delete', danger: true })) return;
    try { await api.del(`/subjects/${s.id}`); subjects = subjects.filter((x) => x !== s); render(); toast('Subject deleted.'); load(); } catch (err) { toastError(err); }
  });

  const form = m.el.querySelector('#subj-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      const input = form.elements.name;
      const name = input.value.trim();
      if (!name) { input.setAttribute('aria-invalid', 'true'); form.querySelector('#subj-err').textContent = 'Enter a subject name.'; input.focus(); return; }
      try {
        const created = await withBusy(form.querySelector('[type="submit"]'), () => api.post(`/courses/${c.id}/subjects`, { name }));
        subjects.push(created && created.id ? created : { id: Date.now(), name });
        render();
        input.value = '';
        input.focus();
        toast('Subject added.');
        load();
      } catch (err) { showFormError(form, err); }
    });
  }
}

delegate(content, 'click', '[data-action]', (e, el) => {
  const c = rowsById.get(el.dataset.id);
  switch (el.dataset.action) {
    case 'create': return editCourse(null);
    case 'edit': return c && editCourse(c);
    case 'delete': return c && deleteCourse(c);
    case 'subjects': return c && subjectsModal(c);
    default: return null;
  }
});
delegate(content, 'change', '[data-action="toggle"]', (e, el) => { const c = rowsById.get(el.dataset.id); if (c) toggleCourse(c, el); });
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

load();
