// §39 Course builder shared by admin (courses.manage: every course + course-level actions) and teacher
// (curriculum.edit: courses they teach a batch of). List at /portal/<area>/course-builder, editor at ?id=.
// The API is the real permission check; the UI only hides what the caller cannot do.
import { pageHeader } from '../../core/shell.js';
import { api, upload } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, raw, setHtml, icon, withStates, renderTable, formDialog, confirmDialog, toast, toastError, friendlyError,
  badge, fmtDateTime, fmtNumber, debounce, delegate, getQuery, setQuery, openModal, emptyState, errorState,
  renderField, serializeForm, formAlert, showFormError, clearFormErrors, withBusy, titleCase, loadingState,
} from '../../core/ui.js';
import { filePicker, wireFilePicker } from './filepick.js';
import { markdownToHtml } from './markdown.js';

export const LESSON_TYPES = [
  { value: 'video', label: 'Video', icon: 'play' },
  { value: 'notes', label: 'Notes / material', icon: 'file' },
  { value: 'live_class', label: 'Live class', icon: 'video' },
  { value: 'test', label: 'Test', icon: 'clipboard' },
  { value: 'assignment', label: 'Assignment', icon: 'assignment' },
  { value: 'text', label: 'Text (Markdown)', icon: 'list' },
];
const TYPE = Object.fromEntries(LESSON_TYPES.map((t) => [t.value, t]));
const COURSE_STATUSES = ['draft', 'published', 'archived'];
/** Picker source per lesson type → [sources type, lesson field, noun]. */
const PICKERS = {
  video: ['recording', 'recording_id', 'recording'],
  notes: ['material', 'material_id', 'material'],
  live_class: ['class', 'class_id', 'live class'],
  test: ['test', 'test_id', 'test'],
  assignment: ['assignment', 'assignment_id', 'assignment'],
};
const VIDEO_MAX_BYTES = 500 * 1024 * 1024;
const COVER_EXTS = ['png', 'jpg', 'jpeg', 'webp'];

export function courseStatusBadge(status) {
  const tone = { draft: 'warning', published: 'success', archived: 'navy' }[status] || '';
  return html`<span class="badge ${tone ? `badge--${tone}` : ''}" data-course-status="${status || ''}">${titleCase(status || 'draft')}</span>`;
}
const fmtMinutes = (n) => {
  const m = Number(n) || 0;
  if (!m) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
};
const plural = (n, word) => `${fmtNumber(n || 0)} ${word}${Number(n) === 1 ? '' : 's'}`;

export function courseBuilderPage({ user, content, area }) {
  const canManage = hasPermission(user, 'courses.manage');
  const base = `/portal/${area}/course-builder`;
  const id = getQuery().id;
  if (id !== undefined) {
    if (!/^\d+$/.test(id)) {
      setHtml(content, html`${pageHeader('Course not found')}<div class="card">${emptyState({ icon: 'book', title: 'No course selected',
        text: 'Open a course from the course builder list.', action: html`<a class="btn btn--primary" href="${base}">${icon('chevronLeft', 16)} All courses</a>` })}</div>`);
      return;
    }
    editorView({ user, content, area, canManage, base, courseId: Number(id) });
  } else {
    listView({ content, canManage, base });
  }
}

/* ================================================================== */
/* List                                                                */
/* ================================================================== */
function listView({ content, canManage, base }) {
  const q = getQuery();
  const state = { search: q.search || '', status: COURSE_STATUSES.includes(q.status) ? q.status : '' };
  let rows = new Map();

  setHtml(content, html`
    ${pageHeader('Course builder', canManage ? 'Build each course’s curriculum: modules, lessons, publishing and previews.' : 'Build the curriculum of the courses you teach.',
      canManage ? html`<button type="button" class="btn btn--primary" id="cb-new-course">${icon('plus', 16)} New course</button>` : '')}
    <div class="toolbar" role="search">
      <div class="field field--grow"><label for="cb-search">Search</label>
        <div class="input-icon">${icon('search', 16)}<input id="cb-search" class="input" type="search" placeholder="Course title or slug" value="${state.search}" maxlength="100"></div></div>
      <div class="field"><label for="cb-status">Status</label><select id="cb-status" class="select">
        <option value="">All statuses</option>${COURSE_STATUSES.map((s) => html`<option value="${s}">${titleCase(s)}</option>`)}</select></div>
    </div>
    <section class="card" id="cb-list" aria-live="polite"></section>`);
  const list = content.querySelector('#cb-list');
  content.querySelector('#cb-status').value = state.status;
  content.querySelector('#cb-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); load(); }, 300));
  content.querySelector('#cb-status').addEventListener('change', (e) => { state.status = e.target.value; load(); });

  function load() {
    setQuery({ search: state.search, status: state.status });
    return withStates(list, () => api.get('/builder/courses', { search: state.search, status: state.status }), (items) => {
      const courses = Array.isArray(items) ? items : [];
      rows = new Map(courses.map((c) => [String(c.id), c]));
      const columns = [
        { label: 'Course', render: (c) => html`<div class="cb-course-cell">
            ${c.cover_url ? html`<img class="cb-cover-thumb" src="${c.cover_url}" alt="" loading="lazy">` : ''}
            <div><div class="cell-title">${c.title}</div><div class="cell-sub">${c.category_name || ''}${c.is_active ? '' : ' · hidden from website'}</div></div></div>` },
        { label: 'Status', render: (c) => courseStatusBadge(c.status) },
        { label: 'Modules', render: (c) => fmtNumber(c.module_count) },
        { label: 'Lessons', render: (c) => html`<span title="Published / total">${fmtNumber(c.published_lesson_count)} / ${fmtNumber(c.lesson_count)}</span>` },
        { label: 'Updated', render: (c) => html`<span class="nowrap">${fmtDateTime(c.updated_at || c.created_at)}</span>` },
        { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (c) => html`<div class="btn-group">
            <a class="btn btn--secondary btn--sm" href="${base}?id=${c.id}" data-open-course="${c.id}">${icon('edit', 15)} Open builder<span class="sr-only">: ${c.title}</span></a>
            ${c.can_manage_course ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="duplicate" data-id="${c.id}" aria-label="Duplicate ${c.title}">${icon('copy', 15)} Duplicate</button>` : ''}
          </div>` },
      ];
      setHtml(list, renderTable({ columns, rows: courses, caption: 'Courses you can build',
        empty: { icon: 'book', title: 'No courses found', text: state.search || state.status ? 'Try clearing the filters.' : (canManage ? 'Create a course to start building its curriculum.' : 'You can build the curriculum of courses where you teach a batch.') } }));
    });
  }

  content.querySelector('#cb-new-course')?.addEventListener('click', () => newCourse(base));
  delegate(content, 'click', '[data-action="duplicate"]', (e, el) => {
    const c = rows.get(el.dataset.id);
    if (c) duplicateCourse(c, base).then((done) => { if (done) load(); });
  });
  load();
}

async function newCourse(base) {
  let categories = [];
  try { categories = (await api.get('/categories')) || []; } catch (err) { toastError(err, 'Could not load categories.'); return; }
  const created = await formDialog({
    title: 'New course',
    description: 'The course starts as a draft — it is not shown on the website until you publish it.',
    fields: [
      { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true },
      { name: 'category_id', label: 'Category', type: 'select', required: true, numeric: true, placeholder: 'Select category', options: categories.map((k) => ({ value: k.id, label: k.name })) },
      { name: 'slug', label: 'URL slug', maxlength: 80, pattern: '[a-z0-9]+(-[a-z0-9]+)*', help: 'Optional. Lowercase letters, numbers and hyphens.' },
    ],
    submitText: 'Create draft course',
    onSubmit: (v) => api.post('/courses', { ...v, status: 'draft' }),
  });
  if (created && created.id) {
    toast('Draft course created.');
    window.location.assign(`${base}?id=${created.id}`);
  }
}

/** Duplicate dialog → result summary. Resolves true when a copy was made. */
async function duplicateCourse(c, base) {
  const out = await formDialog({
    title: `Duplicate “${c.title}”`,
    description: 'Creates a draft copy with the same details, cover, subjects, modules and lessons.',
    fields: [{ name: 'title', label: 'Title of the copy', minlength: 3, maxlength: 150, full: true, placeholder: `${c.title} (copy)`, help: 'Leave blank for “(copy)”.' }],
    submitText: 'Duplicate',
    onSubmit: (v) => api.post(`/courses/${c.id}/duplicate`, v),
  });
  if (!out || !out.course) return false;
  const copied = out.copied || {};
  const unlinked = Number(out.unlinked) || 0;
  const m = openModal({
    title: 'Course duplicated',
    body: html`<div id="cb-duplicate-result">
      <p>“${out.course.title}” was created as a <strong>draft</strong> with ${plural(copied.modules, 'module')} and ${plural(copied.lessons, 'lesson')}.</p>
      ${unlinked ? html`<div class="alert alert--warning">${icon('alert', 18)}<div><strong data-unlinked="${unlinked}">${plural(unlinked, 'lesson')} need${unlinked === 1 ? 's' : ''} new content.</strong>
        Tests, assignments and live classes belong to the original course’s batches, so those lessons were copied as drafts without their link.</div></div>` : ''}
    </div>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>
      <a class="btn btn--primary" href="${base}?id=${out.course.id}" id="cb-open-copy">${icon('edit', 16)} Open the copy</a>`,
  });
  void m;
  return true;
}

/* ================================================================== */
/* Editor                                                              */
/* ================================================================== */
function editorView({ user, content, area, canManage, base, courseId }) {
  let data = null; // GET /courses/:id/curriculum
  let busyOrder = false;

  setHtml(content, loadingState({ rows: 6 }));

  async function fetchData() {
    data = await api.get(`/courses/${courseId}/curriculum`);
    return data;
  }

  async function init() {
    try {
      await fetchData();
    } catch (err) {
      if (err && err.status === 401) return;
      if (err && (err.status === 403 || err.status === 404)) {
        setHtml(content, html`<p class="mb-4"><a href="${base}" class="text-sm">${icon('chevronLeft', 14)} All courses</a></p>
          <div class="card" id="cb-denied">${emptyState({ icon: err.status === 403 ? 'lock' : 'book',
            title: err.status === 403 ? 'You can’t edit this course' : 'Course not found',
            text: err.status === 403 ? (area === 'teacher' ? 'You can build the curriculum only of courses where you teach a batch.' : friendlyError(err)) : 'It may have been deleted.',
            action: html`<a class="btn btn--primary" href="${base}">${icon('chevronLeft', 16)} All courses</a>` })}</div>`);
        return;
      }
      setHtml(content, errorState(err));
      content.querySelector('[data-retry]')?.addEventListener('click', init, { once: true });
      return;
    }
    renderPage();
  }

  const manage = () => !!(data && data.can_manage_course);

  function renderPage() {
    const c = data.course;
    setHtml(content, html`
      <p class="mb-4"><a href="${base}" class="text-sm">${icon('chevronLeft', 14)} All courses</a></p>
      <div id="cb-head"></div>
      <div class="sr-only" id="cb-live" role="status" aria-live="polite" aria-atomic="true"></div>
      <section class="card card--pad mb-4" id="cb-status-bar" aria-label="Publishing"></section>
      <div class="grid grid-3" style="align-items:start">
        <section class="card" style="grid-column: span 2; min-width:0" aria-labelledby="cb-tree-h">
          <div class="card__header"><h2 id="cb-tree-h">Curriculum <span class="text-muted text-sm" id="cb-totals"></span></h2>
            <button type="button" class="btn btn--primary btn--sm" id="cb-add-module">${icon('plus', 15)} Add module</button></div>
          <div class="card__body">
            <p class="text-sm text-muted mt-0">Drag modules and lessons to reorder them, or use the arrow buttons. Lessons can move between modules.</p>
            <div id="cb-tree-wrap"></div>
          </div>
        </section>
        <aside style="min-width:0">
          ${manage() ? html`
            <section class="card card--pad mb-4" aria-labelledby="cb-cover-h" id="cb-cover-card"></section>
            <section class="card card--pad" aria-labelledby="cb-details-h">
              <h2 id="cb-details-h" style="font-size:1rem" class="mt-0">Course details</h2>
              <div id="cb-details"></div>
            </section>` : html`
            <section class="card card--pad" aria-labelledby="cb-details-h">
              <h2 id="cb-details-h" style="font-size:1rem" class="mt-0">About this course</h2>
              <dl class="kv">
                <dt>Category</dt><dd>${c.category_name || '—'}</dd>
                <dt>Level</dt><dd>${c.level || '—'}</dd>
                <dt>Language</dt><dd>${c.language || '—'}</dd>
              </dl>
              <p class="text-xs text-muted mb-0 mt-4">Course details, cover and publishing are managed by an administrator.</p>
            </section>`}
        </aside>
      </div>`);
    renderHead();
    renderStatus();
    renderTree();
    if (manage()) { renderCover(); renderDetails(); }
    content.querySelector('#cb-add-module').addEventListener('click', () => editModule(null));
  }

  function renderHead() {
    const c = data.course;
    setHtml(content.querySelector('#cb-head'), pageHeader(c.title, [c.category_name, c.level].filter(Boolean).join(' · '),
      html`<a class="btn btn--secondary" id="cb-preview" href="/portal/learn?course=${c.id}" target="_blank" rel="noopener">${icon('eye', 16)} Preview as student<span class="sr-only"> (opens in a new tab)</span></a>
        ${manage() ? html`<button type="button" class="btn btn--ghost" id="cb-duplicate">${icon('copy', 16)} Duplicate</button>` : ''}`));
    content.querySelector('#cb-duplicate')?.addEventListener('click', () => duplicateCourse(data.course, base));
  }

  function announce(msg) {
    const live = content.querySelector('#cb-live');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = msg; }, 30);
  }

  /* ---------------- status / publishing ---------------- */
  function renderStatus(publishError = null) {
    const c = data.course;
    const t = data.totals || {};
    const issues = data.publish_issues || [];
    const bar = content.querySelector('#cb-status-bar');
    setHtml(bar, html`
      <div class="cb-status">
        <div class="cb-status__meta">
          <span>Status: ${courseStatusBadge(c.status)}</span>
          ${c.is_active === false ? badge('Hidden from website', 'navy') : ''}
          <span>${plural(t.modules, 'module')}</span>
          <span>${fmtNumber(t.published_lessons)} of ${plural(t.lessons, 'lesson')} published</span>
          ${t.duration_min ? html`<span>${fmtMinutes(t.duration_min)} in total</span>` : ''}
          ${c.published_at ? html`<span>First published ${fmtDateTime(c.published_at)}</span>` : ''}
        </div>
        ${manage() ? html`<div class="btn-group">
          ${c.status !== 'published' ? html`<button type="button" class="btn btn--primary" id="cb-publish">${icon('send', 16)} Publish</button>` : ''}
          ${c.status !== 'draft' ? html`<button type="button" class="btn btn--secondary" id="cb-unpublish">${icon('undo', 16)} Unpublish</button>` : ''}
          ${c.status !== 'archived' ? html`<button type="button" class="btn btn--ghost" id="cb-archive">${icon('lock', 16)} Archive</button>` : ''}
        </div>` : ''}
      </div>
      ${c.status !== 'published' || issues.length ? html`<ul class="cb-issues" id="cb-issues" aria-label="Publishing checklist">
        ${issues.length ? issues.map((m) => html`<li class="cb-issues--todo" data-issue>${icon('alert', 16)} ${m}</li>`)
          : html`<li class="cb-issues--ok">${icon('checkCircle', 16)} Ready to publish: at least one module has a published lesson.</li>`}
      </ul>` : ''}
      ${c.status === 'archived' ? html`<p class="text-sm text-muted mb-0 mt-4">Archived: not offered on the website; enrolled students keep access.</p>` : ''}
      ${c.status === 'draft' && manage() ? html`<p class="text-sm text-muted mb-0 mt-4">Drafts are hidden from the website and from students.</p>` : ''}
      <div class="alert alert--error mt-4" id="cb-publish-error" role="alert" ${publishError ? '' : raw('hidden')}>${publishError ? html`${icon('alert', 18)}<div><strong>${publishError.message}</strong>
        ${publishError.items.length ? html`<ul>${publishError.items.map((m) => html`<li>${m}</li>`)}</ul>` : ''}</div>` : ''}</div>`);

    bar.querySelector('#cb-publish')?.addEventListener('click', (e) => courseAction(e.currentTarget, 'publish'));
    bar.querySelector('#cb-unpublish')?.addEventListener('click', (e) => courseAction(e.currentTarget, 'unpublish'));
    bar.querySelector('#cb-archive')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!await confirmDialog({ title: `Archive “${data.course.title}”?`, message: 'The course disappears from the website. Students already enrolled keep access to its lessons.', confirmText: 'Archive course' })) return;
      courseAction(btn, 'archive');
    });
  }

  async function courseAction(btn, action) {
    try {
      await withBusy(btn, () => api.post(`/courses/${courseId}/${action}`));
      await fetchData();
      renderHead();
      renderStatus();
      toast({ publish: 'Course published.', unpublish: 'Course moved back to draft.', archive: 'Course archived.' }[action]);
      announce({ publish: 'Course published', unpublish: 'Course is now a draft', archive: 'Course archived' }[action]);
    } catch (err) {
      if (err && err.status === 401) return;
      if (action === 'publish' && err && err.status === 409) {
        const items = (Array.isArray(err.details) ? err.details : []).map((d) => (typeof d === 'string' ? d : d && d.message)).filter(Boolean);
        try { await fetchData(); } catch { /* keep the old data */ }
        renderStatus({ message: 'This course can’t be published yet.', items: items.length ? items : (data.publish_issues || []) });
        return;
      }
      toastError(err);
    }
  }

  /* ---------------- cover ---------------- */
  function renderCover() {
    const box = content.querySelector('#cb-cover-card');
    const url = data.course.cover_url;
    setHtml(box, html`<h2 id="cb-cover-h" style="font-size:1rem" class="mt-0">Cover image</h2>
      ${url ? html`<img class="cb-cover" id="cb-cover-img" src="${url}" alt="Cover of ${data.course.title}">`
        : html`<div class="cb-cover cb-cover--empty" id="cb-cover-img">No cover yet</div>`}
      <form id="cb-cover-form" class="form mt-4" novalidate>
        ${filePicker({ name: 'cover', label: url ? 'Replace cover' : 'Upload a cover', exts: COVER_EXTS, maxBytes: 5 * 1024 * 1024, compact: true, hint: '16:9 works best' })}
        <div class="btn-group">
          <button type="submit" class="btn btn--primary btn--sm" id="cb-cover-upload">${icon('upload', 15)} Upload cover</button>
          ${url ? html`<button type="button" class="btn btn--danger-ghost btn--sm" id="cb-cover-remove">${icon('trash', 15)} Remove</button>` : ''}
        </div>
      </form>`);
    const form = box.querySelector('#cb-cover-form');
    const picker = wireFilePicker(form.querySelector('[data-filepick="cover"]'), { exts: COVER_EXTS, maxBytes: 5 * 1024 * 1024, required: true });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (picker.validate()) return;
      const fd = new FormData();
      fd.append('cover', picker.file);
      try {
        const out = await withBusy(form.querySelector('#cb-cover-upload'), () => upload(`/courses/${courseId}/cover`, fd, {
          method: 'PUT', maxLabel: '5 MB', onProgress: (f) => picker.setProgress(f),
        }));
        data.course.cover_url = out && out.cover_url;
        toast('Cover updated.');
        renderCover();
      } catch (err) { picker.setProgress(null); toastError(err); }
    });
    box.querySelector('#cb-cover-remove')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!await confirmDialog({ title: 'Remove the cover image?', confirmText: 'Remove', danger: true })) return;
      try {
        await withBusy(btn, () => api.del(`/courses/${courseId}/cover`));
        data.course.cover_url = null;
        toast('Cover removed.');
        renderCover();
      } catch (err) { toastError(err); }
    });
  }

  /* ---------------- details form ---------------- */
  let categories = null;
  async function renderDetails() {
    const box = content.querySelector('#cb-details');
    if (!categories) {
      setHtml(box, loadingState({ rows: 3 }));
      try { categories = (await api.get('/categories')) || []; } catch { categories = []; }
    }
    const c = data.course;
    if (!categories.some((k) => String(k.id) === String(c.category_id))) categories.push({ id: c.category_id, name: c.category_name || `Category #${c.category_id}` });
    const fields = [
      { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, value: c.title || '' },
      { name: 'slug', label: 'URL slug', required: true, maxlength: 80, pattern: '[a-z0-9]+(-[a-z0-9]+)*', value: c.slug || '', help: 'Lowercase letters, numbers and hyphens.' },
      { name: 'category_id', label: 'Category', type: 'select', required: true, numeric: true, value: c.category_id, options: categories.map((k) => ({ value: k.id, label: k.name })) },
      { name: 'short_description', label: 'Short description', type: 'textarea', rows: 2, maxlength: 300, nullable: true, value: c.short_description || '', help: 'Shown on course cards.' },
      { name: 'overview', label: 'Overview', type: 'textarea', rows: 5, maxlength: 10000, nullable: true, value: c.overview || '' },
      { name: 'language', label: 'Language', maxlength: 40, nullable: true, value: c.language || '', placeholder: 'e.g. English, Hindi' },
      { name: 'level', label: 'Level', maxlength: 80, nullable: true, value: c.level || '', placeholder: 'e.g. Class 11–12' },
      { name: 'fee', label: 'Fee (₹)', type: 'number', min: 0, max: 10000000, step: 1, required: true, value: c.fee ?? 0 },
      { name: 'fee_text', label: 'Fee note', maxlength: 120, nullable: true, value: c.fee_text || '', placeholder: 'e.g. ₹4,999 per month', help: 'Display only.' },
    ];
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
    const listEditor = (name, label, help) => html`<div class="field" data-field="${name}">
      <span class="label" id="cb-${name}-label">${label}</span>
      <div class="cb-list-editor" data-list="${name}" role="group" aria-labelledby="cb-${name}-label">
        ${(c[name] || []).map((v, i) => listRow(name, v, i))}
      </div>
      <button type="button" class="btn btn--ghost btn--sm mt-2" data-list-add="${name}">${icon('plus', 15)} Add item</button>
      <span class="field__help">${help}</span>
      <span class="field__error" aria-live="polite"></span>
    </div>`;
    setHtml(box, html`<form id="cb-course-form" class="form" novalidate>
      ${formAlert()}
      ${renderField(byName.title)}${renderField(byName.slug)}${renderField(byName.category_id)}
      ${renderField(byName.short_description)}${renderField(byName.overview)}
      ${listEditor('outcomes', 'What students will learn', 'Up to 20 points, 200 characters each.')}
      ${listEditor('requirements', 'Requirements', 'Up to 20 points, 200 characters each.')}
      ${renderField(byName.language)}${renderField(byName.level)}${renderField(byName.fee)}${renderField(byName.fee_text)}
      <div class="form-actions"><button type="submit" class="btn btn--primary" id="cb-save-details">${icon('save', 16)} Save details</button></div>
    </form>`);
    const form = box.querySelector('#cb-course-form');
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-list-add]');
      if (add) {
        const wrap = form.querySelector(`[data-list="${add.dataset.listAdd}"]`);
        if (wrap.children.length >= 20) { toast('At most 20 items.', 'warning'); return; }
        wrap.insertAdjacentHTML('beforeend', String(listRow(add.dataset.listAdd, '', wrap.children.length)));
        wrap.lastElementChild.querySelector('input').focus();
        return;
      }
      const rm = e.target.closest('[data-list-remove]');
      if (rm) {
        const row = rm.closest('.cb-list-editor__row');
        const next = row.nextElementSibling || row.previousElementSibling;
        const wrap = row.parentElement;
        row.remove();
        (next ? next.querySelector('input') : wrap.parentElement.querySelector('[data-list-add]')).focus();
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      if (!form.checkValidity()) {
        const invalid = Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity());
        invalid.forEach((el) => {
          el.setAttribute('aria-invalid', 'true');
          const err = el.closest('[data-field]')?.querySelector('.field__error');
          if (err) err.textContent = el.validationMessage;
        });
        invalid[0]?.focus();
        return;
      }
      const v = serializeForm(form, fields);
      for (const name of ['outcomes', 'requirements']) {
        v[name] = Array.from(form.querySelectorAll(`[data-list="${name}"] input`)).map((i) => i.value.trim()).filter(Boolean);
      }
      try {
        await withBusy(form.querySelector('#cb-save-details'), () => api.patch(`/courses/${courseId}`, v));
        await fetchData();
        renderHead();
        renderStatus();
        renderDetails();
        toast('Course details saved.');
      } catch (err) {
        if (err && err.status === 401) return;
        showFormError(form, err);
      }
    });
  }
  function listRow(name, value, i) {
    const label = name === 'outcomes' ? 'Learning point' : 'Requirement';
    return html`<div class="cb-list-editor__row"><input class="input" name="${name}_item" maxlength="200" value="${value}" aria-label="${label} ${i + 1}">
      <button type="button" class="btn btn--ghost btn--sm btn--icon" data-list-remove aria-label="Remove ${label.toLowerCase()} ${i + 1}" title="Remove">${icon('x', 15)}</button></div>`;
  }

  /* ---------------- curriculum tree ---------------- */
  function renderTree(focus = null) {
    const wrap = content.querySelector('#cb-tree-wrap');
    const mods = data.modules || [];
    const t = data.totals || {};
    setHtml(content.querySelector('#cb-totals'), `(${plural(t.modules, 'module')} · ${plural(t.lessons, 'lesson')}${t.duration_min ? ` · ${fmtMinutes(t.duration_min)}` : ''})`);
    if (!mods.length) {
      setHtml(wrap, emptyState({ icon: 'layers', title: 'No modules yet', compact: true,
        text: 'Modules are the chapters of the course. Add one, then add lessons to it.',
        action: html`<button type="button" class="btn btn--primary" data-action="add-module">${icon('plus', 16)} Add the first module</button>` }));
      return;
    }
    setHtml(wrap, html`<ol class="cb-modules" id="cb-tree" aria-label="Modules">
      ${mods.map((m, mi) => html`<li class="cb-module" data-module-id="${m.id}" draggable="true" aria-label="Module ${mi + 1}: ${m.title}">
        <div class="cb-module__head">
          <span class="cb-handle" aria-hidden="true" title="Drag to reorder">${icon('menu', 18)}</span>
          <div class="cb-module__main">
            <h3 class="cb-module__title">Module ${mi + 1}: ${m.title}</h3>
            <div class="cb-meta"><span>${plural(m.lesson_count ?? (m.lessons || []).length, 'lesson')}</span>
              ${m.duration_min ? html`<span>${fmtMinutes(m.duration_min)}</span>` : ''}
              ${m.subject_name ? html`<span>Subject: ${m.subject_name}</span>` : ''}</div>
            ${m.description ? html`<p class="cb-module__desc">${m.description}</p>` : ''}
          </div>
          <div class="cb-actions">
            <button type="button" class="btn btn--ghost btn--sm btn--icon" data-move="up" data-kind="module" data-id="${m.id}" aria-label="Move module ${m.title} up" title="Move up" ${mi === 0 ? raw('disabled') : ''}>${icon('arrowUp', 15)}</button>
            <button type="button" class="btn btn--ghost btn--sm btn--icon" data-move="down" data-kind="module" data-id="${m.id}" aria-label="Move module ${m.title} down" title="Move down" ${mi === mods.length - 1 ? raw('disabled') : ''}>${icon('arrowDown', 15)}</button>
            <button type="button" class="btn btn--ghost btn--sm" data-action="add-lesson" data-id="${m.id}" aria-label="Add lesson to ${m.title}">${icon('plus', 15)} Lesson</button>
            <button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="edit-module" data-id="${m.id}" aria-label="Edit module ${m.title}" title="Edit">${icon('edit', 15)}</button>
            <button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete-module" data-id="${m.id}" aria-label="Delete module ${m.title}" title="Delete">${icon('trash', 15)}</button>
          </div>
        </div>
        <ol class="cb-lessons" data-lessons-of="${m.id}" aria-label="Lessons of ${m.title}">
          ${(m.lessons || []).length ? m.lessons.map((l, li) => lessonRow(l, li, mi, mods)) : html`<li class="cb-empty-lessons" data-empty>No lessons yet — add one or drag a lesson here.</li>`}
        </ol>
      </li>`)}
    </ol>`);
    if (focus) restoreFocus(focus);
  }

  function lessonRow(l, li, mi, mods) {
    const ti = TYPE[l.type] || { label: titleCase(l.type), icon: 'file' };
    // A lesson can always move into the neighbouring module (even an empty one); only the very ends are disabled.
    const first = mi === 0 && li === 0;
    const last = mi === mods.length - 1 && li === (mods[mi].lessons || []).length - 1;
    return html`<li class="cb-lesson" data-lesson-id="${l.id}" data-type="${l.type}" draggable="true">
      <span class="cb-handle" aria-hidden="true" title="Drag to reorder">${icon('menu', 16)}</span>
      <span class="cb-lesson__icon" aria-hidden="true">${icon(ti.icon, 16)}</span>
      <div class="cb-lesson__main">
        <div class="cb-lesson__title">${li + 1}. ${l.title}</div>
        <div class="cb-lesson__badges">
          <span class="text-xs text-muted">${ti.label}${l.duration_min ? ` · ${fmtMinutes(l.duration_min)}` : ''}</span>
          ${l.status === 'published' ? badge('Published', 'success') : badge('Draft', 'warning')}
          ${l.is_preview ? badge('Free preview', 'info') : ''}
          ${l.complete === false ? html`<span class="badge badge--danger" data-incomplete>${icon('alert', 12)} Content missing</span>` : ''}
          ${l.ref && l.ref.title ? html`<span class="text-xs text-muted truncate" style="max-width:240px">→ ${l.ref.title}</span>` : ''}
          ${l.type === 'video' && l.video_source === 'youtube' ? html`<span class="text-xs text-muted">YouTube</span>` : ''}
          ${l.type === 'video' && l.has_video_file ? html`<span class="text-xs text-muted">Uploaded video</span>` : ''}
        </div>
      </div>
      <div class="cb-actions">
        <button type="button" class="btn btn--ghost btn--sm btn--icon" data-move="up" data-kind="lesson" data-id="${l.id}" aria-label="Move lesson ${l.title} up" title="Move up" ${first ? raw('disabled') : ''}>${icon('arrowUp', 15)}</button>
        <button type="button" class="btn btn--ghost btn--sm btn--icon" data-move="down" data-kind="lesson" data-id="${l.id}" aria-label="Move lesson ${l.title} down" title="Move down" ${last ? raw('disabled') : ''}>${icon('arrowDown', 15)}</button>
        <button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="edit-lesson" data-id="${l.id}" aria-label="Edit lesson ${l.title}" title="Edit">${icon('edit', 15)}</button>
        <button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete-lesson" data-id="${l.id}" aria-label="Delete lesson ${l.title}" title="Delete">${icon('trash', 15)}</button>
      </div>
    </li>`;
  }

  function restoreFocus({ kind, id, dir }) {
    const row = content.querySelector(kind === 'module' ? `[data-module-id="${id}"]` : `[data-lesson-id="${id}"]`);
    if (!row) return;
    const sel = (d) => (kind === 'module' ? `.cb-module__head [data-move="${d}"]` : `[data-move="${d}"]`);
    const btn = row.querySelector(sel(dir));
    const other = row.querySelector(sel(dir === 'up' ? 'down' : 'up'));
    (btn && !btn.disabled ? btn : other && !other.disabled ? other : row.querySelector('[data-action]'))?.focus();
  }

  const findModule = (mid) => (data.modules || []).find((m) => String(m.id) === String(mid));
  const findLesson = (lid) => {
    for (const m of data.modules || []) {
      const l = (m.lessons || []).find((x) => String(x.id) === String(lid));
      if (l) return { lesson: l, module: m };
    }
    return null;
  };

  /** order: [{id, lessons:[ids]}] — PUT the full order, re-render from the response. */
  async function saveOrder(order, message, focus) {
    if (busyOrder) return;
    busyOrder = true;
    content.querySelector('#cb-tree')?.setAttribute('aria-busy', 'true');
    try {
      data = await api.put(`/courses/${courseId}/curriculum/order`, { modules: order });
      renderTree(focus);
      renderStatus();
      announce(message);
    } catch (err) {
      if (err && err.status === 401) return;
      toastError(err, 'Could not save the new order.');
      announce('The order could not be saved. Reloaded the curriculum.');
      try { await fetchData(); } catch { /* keep the old tree */ }
      renderTree(focus);
    } finally {
      busyOrder = false;
    }
  }
  const currentOrder = () => (data.modules || []).map((m) => ({ id: m.id, lessons: (m.lessons || []).map((l) => l.id) }));

  function moveModule(mid, dir) {
    const order = currentOrder();
    const i = order.findIndex((m) => String(m.id) === String(mid));
    const j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    const m = findModule(mid);
    saveOrder(order, `Module ${m.title} moved to position ${j + 1} of ${order.length}.`, { kind: 'module', id: mid, dir });
  }

  function moveLesson(lid, dir) {
    const order = currentOrder();
    const mi = order.findIndex((m) => m.lessons.some((x) => String(x) === String(lid)));
    if (mi < 0) return;
    const list = order[mi].lessons;
    const li = list.findIndex((x) => String(x) === String(lid));
    const { lesson } = findLesson(lid);
    let target = mi;
    if (dir === 'up' && li > 0) [list[li - 1], list[li]] = [list[li], list[li - 1]];
    else if (dir === 'down' && li < list.length - 1) [list[li + 1], list[li]] = [list[li], list[li + 1]];
    else if (dir === 'up' && mi > 0) { list.splice(li, 1); target = mi - 1; order[target].lessons.push(lesson.id); }
    else if (dir === 'down' && mi < order.length - 1) { list.splice(li, 1); target = mi + 1; order[target].lessons.unshift(lesson.id); }
    else return;
    const pos = order[target].lessons.findIndex((x) => String(x) === String(lid)) + 1;
    const mod = data.modules[target];
    saveOrder(order, `Lesson ${lesson.title} moved to ${target !== mi ? `module ${mod.title}, ` : ''}position ${pos} of ${order[target].lessons.length}.`, { kind: 'lesson', id: lid, dir });
  }

  /* ---------------- drag and drop ---------------- */
  let drag = null; // { kind, id }
  const clearDropMarks = () => content.querySelectorAll('.is-drop-before, .is-drop-after, .is-drop-into').forEach((el) => el.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-into'));
  let dropTarget = null; // { kind, mark, cls, targetId|null, after, moduleId? }

  content.addEventListener('dragstart', (e) => {
    const el = e.target instanceof Element ? e.target : null;
    if (!el || busyOrder) return;
    if (el.matches('[data-lesson-id]')) drag = { kind: 'lesson', id: el.dataset.lessonId, el };
    else if (el.matches('[data-module-id]')) drag = { kind: 'module', id: el.dataset.moduleId, el };
    else return;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', `${drag.kind}:${drag.id}`); } catch { /* some browsers */ }
    el.classList.add('is-dragging');
  });
  content.addEventListener('dragend', () => {
    drag?.el.classList.remove('is-dragging');
    drag = null;
    dropTarget = null;
    clearDropMarks();
  });
  content.addEventListener('dragover', (e) => {
    if (!drag) return;
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return;
    let next = null;
    if (drag.kind === 'module') {
      const mod = el.closest('[data-module-id]');
      if (!mod || mod.dataset.moduleId === drag.id) { dropTarget = null; clearDropMarks(); return; }
      const r = mod.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      next = { kind: 'module', mark: mod, cls: after ? 'is-drop-after' : 'is-drop-before', targetId: mod.dataset.moduleId, after };
    } else {
      const les = el.closest('[data-lesson-id]');
      const mod = el.closest('[data-module-id]');
      if (!mod) { dropTarget = null; clearDropMarks(); return; }
      if (les && les.dataset.lessonId === drag.id) { dropTarget = null; clearDropMarks(); e.preventDefault(); return; }
      if (les) {
        const r = les.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        next = { kind: 'lesson', moduleId: mod.dataset.moduleId, mark: les, cls: after ? 'is-drop-after' : 'is-drop-before', targetId: les.dataset.lessonId, after };
      } else {
        next = { kind: 'lesson', moduleId: mod.dataset.moduleId, mark: mod.querySelector('.cb-lessons'), cls: 'is-drop-into', targetId: null, after: true };
      }
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!dropTarget || dropTarget.mark !== next.mark || dropTarget.cls !== next.cls) {
      clearDropMarks();
      next.mark.classList.add(next.cls);
    }
    dropTarget = next;
  });
  content.addEventListener('drop', (e) => {
    if (!drag || !dropTarget) return;
    e.preventDefault();
    const d = drag;
    const t = dropTarget;
    clearDropMarks();
    const order = currentOrder();
    if (d.kind === 'module') {
      const from = order.findIndex((m) => String(m.id) === d.id);
      const [moved] = order.splice(from, 1);
      const ti = order.findIndex((m) => String(m.id) === String(t.targetId));
      const at = ti < 0 ? order.length : (t.after ? ti + 1 : ti);
      order.splice(at, 0, moved);
      const pos = order.indexOf(moved) + 1;
      if (pos - 1 === from) return;
      saveOrder(order, `Module ${findModule(d.id).title} moved to position ${pos} of ${order.length}.`, null);
    } else {
      const src = order.find((m) => m.lessons.some((x) => String(x) === d.id));
      const before = JSON.stringify(order);
      const lid = src.lessons.find((x) => String(x) === d.id);
      src.lessons.splice(src.lessons.indexOf(lid), 1);
      const dst = order.find((m) => String(m.id) === String(t.moduleId));
      const ti = t.targetId ? dst.lessons.findIndex((x) => String(x) === String(t.targetId)) : -1;
      const at = ti < 0 ? dst.lessons.length : (t.after ? ti + 1 : ti);
      dst.lessons.splice(at, 0, lid);
      if (JSON.stringify(order) === before) return;
      const mod = findModule(dst.id);
      saveOrder(order, `Lesson ${findLesson(d.id).lesson.title} moved to module ${mod.title}, position ${dst.lessons.indexOf(lid) + 1} of ${dst.lessons.length}.`, null);
    }
  });

  /* ---------------- module CRUD ---------------- */
  async function editModule(m) {
    const subjects = (data.course && data.course.subjects) || [];
    const fields = [
      { name: 'title', label: 'Module title', required: true, minlength: 2, maxlength: 150, full: true, value: m ? m.title : '', placeholder: 'e.g. Chapter 1 — Cell biology' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, maxlength: 2000, nullable: !!m, full: true, value: m ? (m.description || '') : '' },
    ];
    if (subjects.length) {
      fields.push({ name: 'subject_id', label: 'Subject (optional)', type: 'select', numeric: true, nullable: !!m, placeholder: 'No subject', full: true,
        value: m ? (m.subject_id ?? '') : '', options: subjects.map((s) => ({ value: s.id, label: s.name })) });
    }
    const saved = await formDialog({
      title: m ? `Edit module “${m.title}”` : 'Add module',
      fields,
      submitText: m ? 'Save module' : 'Add module',
      onSubmit: (v) => (m ? api.patch(`/modules/${m.id}`, v) : api.post(`/courses/${courseId}/modules`, v)),
    });
    if (!saved) return;
    await reload();
    toast(m ? 'Module saved.' : 'Module added.');
    announce(m ? `Module ${saved.title || ''} saved.` : `Module ${saved.title || ''} added.`);
    if (!m && saved.id) content.querySelector(`[data-module-id="${saved.id}"] [data-action="add-lesson"]`)?.focus();
  }

  async function deleteModule(m) {
    const n = (m.lessons || []).length;
    if (!await confirmDialog({ title: `Delete module “${m.title}”?`,
      message: n ? `Its ${plural(n, 'lesson')}, the students’ progress in them and any uploaded videos are deleted too. This can’t be undone.` : 'This can’t be undone.',
      confirmText: 'Delete module', danger: true })) return;
    try {
      await api.del(`/modules/${m.id}`);
      await reload();
      toast('Module deleted.');
      announce(`Module ${m.title} deleted.`);
      content.querySelector('#cb-add-module')?.focus();
    } catch (err) { toastError(err); }
  }

  async function deleteLesson(l) {
    if (!await confirmDialog({ title: `Delete lesson “${l.title}”?`, message: 'Students’ progress in this lesson (and an uploaded video) is deleted too. This can’t be undone.', confirmText: 'Delete lesson', danger: true })) return;
    try {
      await api.del(`/lessons/${l.id}`);
      await reload();
      toast('Lesson deleted.');
      announce(`Lesson ${l.title} deleted.`);
    } catch (err) { toastError(err); }
  }

  async function reload() {
    try {
      await fetchData();
      renderTree();
      renderStatus();
    } catch (err) { toastError(err, 'Could not reload the curriculum.'); }
  }

  /* ---------------- lesson dialog ---------------- */
  function lessonDialog(moduleId, lesson = null) {
    const editing = !!lesson;
    const st = {
      type: lesson ? lesson.type : 'text',
      videoSource: lesson && lesson.video_source ? (lesson.video_source === 'upload' ? 'upload' : lesson.video_source) : 'recording',
      refs: {}, // field → { id, title }
    };
    if (lesson && lesson.ref && lesson.ref.id) {
      const f = { video: 'recording_id', notes: 'material_id', live_class: 'class_id', test: 'test_id', assignment: 'assignment_id' }[lesson.type];
      if (f) st.refs[f] = { id: lesson.ref.id, title: lesson.ref.title };
    } else if (lesson) {
      for (const f of ['recording_id', 'material_id', 'class_id', 'test_id', 'assignment_id']) if (lesson[f]) st.refs[f] = { id: lesson[f], title: `#${lesson[f]}` };
    }
    const mod = findModule(moduleId);
    const m = openModal({
      title: editing ? `Edit lesson “${lesson.title}”` : `Add lesson to “${mod ? mod.title : 'module'}”`,
      size: 'lg',
      body: html`<form id="cb-lesson-dialog" class="form" novalidate data-editing="${editing ? '1' : '0'}">
        ${formAlert()}
        <div class="form-grid">
          ${renderField({ name: 'title', label: 'Lesson title', required: true, minlength: 2, maxlength: 150, full: true, value: lesson ? lesson.title : '' })}
          ${renderField({ name: 'type', label: 'Type', type: 'select', required: true, value: st.type, options: LESSON_TYPES.map((t) => ({ value: t.value, label: t.label })),
            help: editing ? 'Changing the type removes the old content link.' : '' })}
          ${renderField({ name: 'status', label: 'Status', type: 'select', value: lesson ? lesson.status : 'draft',
            options: [{ value: 'draft', label: 'Draft (hidden from students)' }, { value: 'published', label: 'Published' }] })}
          ${renderField({ name: 'duration_min', label: 'Duration (minutes)', type: 'number', min: 0, max: 1440, step: 1, value: lesson && lesson.duration_min != null ? lesson.duration_min : '' })}
          ${renderField({ name: 'is_preview', label: 'Free preview (shown on the website outline)', type: 'checkbox', value: lesson ? !!lesson.is_preview : false,
            help: 'Visitors can open it only for YouTube videos, text, and notes marked public.' })}
        </div>
        <div id="cb-type-panel" class="mt-4"></div>
      </form>`,
      footer: html`<button type="button" class="btn btn--secondary" data-close>Cancel</button>
        <button type="submit" form="cb-lesson-dialog" class="btn btn--primary" data-submit id="cb-lesson-save">${editing ? 'Save lesson' : 'Add lesson'}</button>`,
    });
    const form = m.el.querySelector('#cb-lesson-dialog');
    const panel = form.querySelector('#cb-type-panel');
    let videoPicker = null;
    let pickerAbort = null;

    function renderPanel() {
      pickerAbort?.abort();
      videoPicker = null;
      const type = st.type;
      if (type === 'text') {
        const body = form.dataset.body ?? (lesson && lesson.type === 'text' ? (lesson.body || '') : '');
        setHtml(panel, html`<div class="field" data-field="body">
            <label for="cb-body">Lesson text</label>
            <textarea id="cb-body" name="body" class="textarea" rows="10" maxlength="50000" aria-describedby="cb-body-hint cb-body-err">${body}</textarea>
            <p class="cb-md-hint" id="cb-body-hint">Markdown: <code># Heading</code>, <code>**bold**</code>, <code>*italic*</code>, <code>\`code\`</code>, <code>- list</code>, <code>1. list</code>, <code>&gt; quote</code>, <code>[link](https://…)</code>.</p>
            <span class="field__error" id="cb-body-err" aria-live="polite"></span>
          </div>
          <div class="divider-label">Preview</div>
          <div class="cb-md-preview ai-md" id="cb-body-preview" aria-live="off"></div>
          <p class="text-xs text-muted mt-2 mb-0">Quick preview of the basics. Headings, italics, quotes and links appear as students will see them once the lesson is saved.</p>
          ${lesson && lesson.body_html ? html`<details class="mt-4"><summary class="text-sm">Saved version (as students see it)</summary>
            <div class="cb-md-preview mt-2" id="cb-body-saved">${raw(lesson.body_html)}</div></details>` : ''}`);
        const ta = panel.querySelector('#cb-body');
        const prev = panel.querySelector('#cb-body-preview');
        const draw = () => { setHtml(prev, ta.value.trim() ? raw(markdownToHtml(ta.value)) : html`<span class="text-muted text-sm">Nothing to preview yet.</span>`); };
        ta.addEventListener('input', debounce(() => { form.dataset.body = ta.value; draw(); }, 150));
        draw();
        return;
      }
      if (type === 'video') {
        const ytVal = form.dataset.youtube ?? (lesson && lesson.youtube_id ? lesson.youtube_id : '');
        setHtml(panel, html`<fieldset class="cb-sources" data-field="video"><legend>Video source</legend>
            ${[['recording', 'Class recording'], ['youtube', 'YouTube link'], ['upload', 'Upload an MP4']].map(([v, l]) => html`<label class="check">
              <input type="radio" name="video_source" value="${v}" ${st.videoSource === v ? raw('checked') : ''}> <span>${l}</span></label>`)}
            <span class="field__error" aria-live="polite"></span>
          </fieldset>
          <div id="cb-video-panel" class="mt-4"></div>`);
        const sub = panel.querySelector('#cb-video-panel');
        const drawSub = () => {
          pickerAbort?.abort();
          videoPicker = null;
          if (st.videoSource === 'recording') { picker(sub, 'video'); return; }
          if (st.videoSource === 'youtube') {
            setHtml(sub, renderField({ name: 'youtube_url', label: 'YouTube link or video id', value: ytVal, maxlength: 500, type: 'text',
              placeholder: 'https://www.youtube.com/watch?v=…', help: 'Watch, youtu.be, embed or shorts links. Shown with privacy-enhanced (nocookie) embedding.' }));
            sub.querySelector('[name="youtube_url"]').addEventListener('input', (e) => { form.dataset.youtube = e.target.value; });
            return;
          }
          setHtml(sub, html`${lesson && lesson.has_video_file ? html`<p class="text-sm mt-0">Current file: <strong>${lesson.video_name || 'video.mp4'}</strong>
              ${lesson.video_size ? html`<span class="text-muted">(${(Number(lesson.video_size) / 1048576).toFixed(1)} MB)</span>` : ''}</p>
              <label class="check mb-4"><input type="checkbox" name="remove_video"> <span>Remove the uploaded video</span></label>` : ''}
            ${filePicker({ name: 'video', label: lesson && lesson.has_video_file ? 'Replace with a new MP4' : 'MP4 video', exts: ['mp4'], maxBytes: VIDEO_MAX_BYTES })}`);
          videoPicker = wireFilePicker(sub.querySelector('[data-filepick="video"]'), { exts: ['mp4'], maxBytes: VIDEO_MAX_BYTES });
        };
        panel.querySelector('.cb-sources').addEventListener('change', (e) => {
          if (e.target.name === 'video_source') { st.videoSource = e.target.value; drawSub(); }
        });
        drawSub();
        return;
      }
      picker(panel, type);
    }

    /** Searchable picker for the current type into `box`. */
    function picker(box, type) {
      const [srcType, field, noun] = PICKERS[type];
      const listId = `cb-pick-${field}`;
      const cur = st.refs[field];
      setHtml(box, html`<div class="field cb-picker" data-field="${field}" data-picker="${srcType}">
          <label for="cb-pick-search">Choose a ${noun}</label>
          <div class="input-icon">${icon('search', 16)}<input id="cb-pick-search" class="input" type="search" name="picker_search" autocomplete="off"
            placeholder="Search ${noun}s of this course" maxlength="100" aria-controls="${listId}"></div>
          <input type="hidden" name="${field}" value="${cur ? cur.id : ''}">
          <div class="cb-picker__current" aria-live="polite" data-picker-current>${cur ? html`Selected: <strong>${cur.title}</strong>` : html`<span class="text-muted">Nothing selected yet.</span>`}</div>
          <span class="field__error" aria-live="polite"></span>
          <div data-picker-status class="text-sm text-muted mt-2" aria-live="polite"></div>
          <ul class="cb-picker__list" id="${listId}" aria-label="${titleCase(noun)} results"></ul>
        </div>
        ${type === 'notes' && manage() ? html`<div class="mt-4">${renderField({ name: 'public_file', label: 'Public file on website', type: 'checkbox',
          value: lesson && lesson.type === 'notes' ? !!lesson.public_file : false,
          help: 'Lets website visitors open this material when the lesson is a free preview. Only for files meant to be public.' })}</div>` : ''}`);
      const wrap = box.querySelector('.cb-picker');
      const input = wrap.querySelector('[name="picker_search"]');
      const hidden = wrap.querySelector(`[name="${field}"]`);
      const list = wrap.querySelector('.cb-picker__list');
      const status = wrap.querySelector('[data-picker-status]');
      let items = [];
      const draw = () => setHtml(list, items.map((it) => html`<li><button type="button" class="cb-picker__opt" data-pick-id="${it.id}" aria-pressed="${String(String(it.id) === hidden.value)}">
          ${it.title}${it.subtitle ? html`<small>${it.subtitle}</small>` : ''}</button></li>`));
      const search = async (term) => {
        pickerAbort?.abort();
        const ctl = new AbortController();
        pickerAbort = ctl;
        status.textContent = 'Searching…';
        try {
          const res = await api.get(`/courses/${courseId}/curriculum/sources`, { type: srcType, search: term }, { signal: ctl.signal });
          if (ctl.signal.aborted) return;
          items = Array.isArray(res) ? res : [];
          status.textContent = items.length ? `${plural(items.length, 'result')}.` : `No ${noun}s found for this course${term ? ' with that search' : ''}.`;
          draw();
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          status.textContent = friendlyError(err, `Could not load ${noun}s.`);
        }
      };
      input.addEventListener('input', debounce(() => search(input.value.trim()), 300));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
      list.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pick-id]');
        if (!b) return;
        const it = items.find((x) => String(x.id) === b.dataset.pickId);
        if (!it) return;
        hidden.value = String(it.id);
        st.refs[field] = { id: it.id, title: it.title };
        if (it.duration_min && !form.elements.duration_min.value) form.elements.duration_min.value = String(it.duration_min);
        setHtml(wrap.querySelector('[data-picker-current]'), html`Selected: <strong>${it.title}</strong>`);
        draw();
        list.querySelector(`[data-pick-id="${CSS.escape(String(it.id))}"]`)?.focus();
      });
      search('');
    }

    form.elements.type.addEventListener('change', (e) => { st.type = e.target.value; renderPanel(); });
    renderPanel();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      if (!form.checkValidity()) {
        const invalid = Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity());
        invalid.forEach((el) => {
          el.setAttribute('aria-invalid', 'true');
          const err = el.closest('[data-field]')?.querySelector('.field__error');
          if (err) err.textContent = el.validationMessage;
        });
        invalid[0]?.focus();
        return;
      }
      const f = form.elements;
      const type = f.type.value;
      const p = { title: f.title.value.trim(), type, status: f.status.value, is_preview: !!f.is_preview.checked };
      const dur = f.duration_min.value.trim();
      if (dur !== '') p.duration_min = Number(dur);
      else if (editing) p.duration_min = null;
      let file = null;
      if (type === 'text') {
        const body = f.body.value;
        if (body.trim()) p.body = body; else if (editing) p.body = null;
      } else if (type === 'video') {
        if (st.videoSource === 'recording' && f.recording_id && f.recording_id.value) p.recording_id = Number(f.recording_id.value);
        if (st.videoSource === 'youtube' && f.youtube_url && f.youtube_url.value.trim()) p.youtube_url = f.youtube_url.value.trim();
        if (st.videoSource === 'upload') {
          if (videoPicker && videoPicker.file) {
            if (videoPicker.validate()) return;
            file = videoPicker.file;
          } else if (f.remove_video && f.remove_video.checked) p.remove_video = true;
        }
      } else {
        const field = PICKERS[type][1];
        if (f[field] && f[field].value) p[field] = Number(f[field].value);
        if (type === 'notes' && manage() && f.public_file) p.public_file = !!f.public_file.checked;
      }
      const path = editing ? `/lessons/${lesson.id}` : `/modules/${moduleId}/lessons`;
      const method = editing ? 'PATCH' : 'POST';
      m.setBusy(true);
      try {
        const saved = await withBusy(m.el.querySelector('[data-submit]'), () => {
          if (!file) return editing ? api.patch(path, p) : api.post(path, p);
          const fd = new FormData();
          for (const [k, v] of Object.entries(p)) fd.append(k, v === null ? '' : String(v));
          fd.append('video', file);
          return upload(path, fd, { method, maxLabel: '500 MB', onProgress: (x) => videoPicker && videoPicker.setProgress(x) });
        });
        m.setBusy(false);
        m.close(true);
        await reload();
        toast(editing ? 'Lesson saved.' : 'Lesson added.');
        announce(editing ? `Lesson ${saved && saved.title ? saved.title : ''} saved.` : `Lesson ${saved && saved.title ? saved.title : ''} added.`);
        if (saved && saved.id) content.querySelector(`[data-lesson-id="${saved.id}"] [data-action="edit-lesson"]`)?.focus();
      } catch (err) {
        m.setBusy(false);
        videoPicker?.setProgress(null);
        if (err && (err.name === 'AbortError' || err.status === 401)) return;
        showFormError(form, err);
      }
    });
  }

  /* ---------------- events ---------------- */
  delegate(content, 'click', '[data-move]', (e, el) => {
    if (busyOrder || el.disabled) return;
    if (el.dataset.kind === 'module') moveModule(el.dataset.id, el.dataset.move);
    else moveLesson(el.dataset.id, el.dataset.move);
  });
  delegate(content, 'click', '[data-action]', (e, el) => {
    const a = el.dataset.action;
    if (a === 'add-module') return editModule(null);
    if (a === 'add-lesson') return lessonDialog(Number(el.dataset.id));
    if (a === 'edit-module') { const mm = findModule(el.dataset.id); return mm && editModule(mm); }
    if (a === 'delete-module') { const mm = findModule(el.dataset.id); return mm && deleteModule(mm); }
    if (a === 'edit-lesson') {
      const hit = findLesson(el.dataset.id);
      return hit && lessonDialog(hit.module.id, hit.lesson);
    }
    if (a === 'delete-lesson') { const hit = findLesson(el.dataset.id); return hit && deleteLesson(hit.lesson); }
    return null;
  });

  void user;
  init();
}
