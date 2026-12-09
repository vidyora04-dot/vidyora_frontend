// Assignments manager shared by admin and teacher pages: list + filters, create/edit (optional attachment),
// publish / close / delete. Submissions + grading live on assignment.html?id= (assignment-detail.js).
import { pageHeader } from '../../core/shell.js';
import { api, upload, apiUrl } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, confirmDialog, toast, toastError,
  fmtDateTime, fmtRelative, fmtNumber, fmtScore, delegate, getQuery, setQuery, isoToIstInput, istInputToIso,
  setSelectOptions, debounce, pick, titleCase, openModal, renderField, formAlert, clearFormErrors, showFormError,
  serializeForm, withBusy,
} from '../../core/ui.js';
import { allBatches, allCourses, coursesFromBatches, subjectsForCourse } from './lookups.js';
import { filePicker, wireFilePicker, fileLink } from './filepick.js';

export const ASSIGNMENT_STATUSES = ['draft', 'published', 'closed'];
export const ATTACHMENT_EXTS = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'png', 'jpg', 'jpeg', 'webp'];
export const SUBMISSION_EXTS = ['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'webp'];
export const MAX_FILE = 25 * 1024 * 1024;

export function assignmentStatusBadge(status) {
  const tone = { draft: 'warning', published: 'success', closed: 'navy' }[status] || '';
  return html`<span class="badge ${tone ? `badge--${tone}` : ''}">${titleCase(status || 'draft')}</span>`;
}

/** "Due in 3 days" / "Overdue by 2 hours" (relative, with the exact IST time as title). */
export function dueLabel(dueAt, { done = false } = {}) {
  const t = Date.parse(dueAt);
  if (!Number.isFinite(t)) return html`<span class="text-muted">No due date</span>`;
  const past = t < Date.now();
  const rel = fmtRelative(dueAt);
  const soon = !past && t - Date.now() < 24 * 3600e3;
  const tone = done ? '' : past ? 'due--past' : soon ? 'due--soon' : '';
  return html`<span class="due ${tone}" title="${fmtDateTime(dueAt)} IST">${icon('clock', 13)} ${past ? `Due ${rel}` : `Due ${rel}`}</span>`;
}

export const detailHref = (area, a) => `/portal/${area}/assignment.html?id=${encodeURIComponent(a.id)}`;
export const gradesCsvUrl = (a) => apiUrl('/exports/assignment-grades.csv', { assignment_id: a.id });
export const canExportGrades = (user) => hasPermission(user, 'reports.export') || hasPermission(user, 'assignments.read');

const coursesFor = (area) => (area === 'teacher' ? coursesFromBatches() : allCourses());

/** Create or edit an assignment (multipart when a file is attached). Resolves to the saved assignment or null. */
export async function editAssignment(a, { area } = {}) {
  let courses = [];
  let batches = [];
  try {
    [courses, batches] = await Promise.all([coursesFor(area), allBatches().catch(() => [])]);
  } catch (err) { toastError(err, 'Could not load courses.'); return null; }
  if (!courses.length) {
    toastError({ message: area === 'teacher' ? 'You need an assigned batch before creating assignments.' : 'Create a course first.' });
    return null;
  }
  const editing = !!a;
  const defaultDue = isoToIstInput(new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 11) + '12:30:00.000Z'); // a week ahead, 6 PM IST
  const fields = [
    { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true, value: a ? a.title : '', placeholder: 'e.g. Chapter 5 — Laws of Motion worksheet' },
    { name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, placeholder: 'Select course',
      value: a ? a.course_id : (courses.length === 1 ? courses[0].id : ''), options: courses.map((c) => ({ value: c.id, label: c.title })) },
    { name: 'batch_id', label: 'Batch (optional)', type: 'select', numeric: true, nullable: editing, placeholder: 'All batches of the course', value: a ? (a.batch_id ?? '') : '', options: [] },
    { name: 'subject_id', label: 'Subject (optional)', type: 'select', numeric: true, nullable: editing, placeholder: 'General / none', value: a ? (a.subject_id ?? '') : '', options: [] },
    { name: 'due_at', label: 'Due (IST)', type: 'datetime-local', required: true, value: a ? isoToIstInput(a.due_at) : defaultDue },
    { name: 'max_marks', label: 'Maximum marks', type: 'number', required: true, min: 0.5, max: 1000, step: 0.5, value: a ? a.max_marks : 10 },
    { name: 'allow_late', label: 'Accept late submissions (marked “late”)', type: 'checkbox', full: true, value: a ? !!a.allow_late : true },
    { name: 'instructions', label: 'Instructions', type: 'textarea', rows: 5, maxlength: 5000, nullable: editing, full: true, value: a ? (a.instructions || '') : '',
      placeholder: 'What should students do? How will it be marked?' },
  ];
  const hasAtt = editing && a.has_attachment;
  return new Promise((resolve) => {
    let controller = null;
    const m = openModal({
      title: editing ? 'Edit assignment' : 'New assignment',
      description: editing ? a.title : 'Saved as a draft. Publish it when you are ready — students are notified then.',
      size: 'lg',
      body: html`<form class="form" id="as-form" novalidate>${formAlert()}
        <div class="form-grid">${fields.map(renderField)}</div>
        ${hasAtt ? html`<div class="row row--between filepick__current"><span>Current attachment: ${fileLink(a.attachment_url, { name: a.attachment_name || 'Attachment', mime: a.attachment_mime, thumb: false })}</span>
          ${renderField({ name: 'remove_attachment', label: 'Remove it', type: 'checkbox' })}</div>` : ''}
        ${filePicker({ name: 'attachment', label: hasAtt ? 'Replace attachment (optional)' : 'Attachment (optional)', exts: ATTACHMENT_EXTS, maxBytes: MAX_FILE, compact: true, hint: 'question paper, worksheet…' })}
      </form>`,
      footer: html`<button type="button" class="btn btn--secondary" data-cancel>Cancel</button>
        <button type="submit" form="as-form" class="btn btn--primary" data-submit>${icon('save', 16)} ${editing ? 'Save changes' : 'Create draft'}</button>`,
      onClose: (r) => { if (controller) controller.abort(); resolve(r || null); },
    });
    const form = m.el.querySelector('#as-form');
    const picker = wireFilePicker(form.querySelector('[data-filepick="attachment"]'), { exts: ATTACHMENT_EXTS, maxBytes: MAX_FILE });
    m.el.querySelector('[data-cancel]').addEventListener('click', () => { if (controller) controller.abort(); else m.close(null); });

    const cSel = form.elements.course_id;
    const bSel = form.elements.batch_id;
    const sSel = form.elements.subject_id;
    const fill = async (keepBatch, keepSubject) => {
      const cid = cSel.value;
      const bs = batches.filter((b) => String(b.course_id) === String(cid));
      setSelectOptions(bSel, bs.map((b) => ({ value: b.id, label: b.name })), { placeholder: 'All batches of the course', value: keepBatch });
      bSel.disabled = !bs.length;
      sSel.disabled = true;
      const subjects = cid ? await subjectsForCourse(cid) : [];
      setSelectOptions(sSel, subjects.map((s) => ({ value: s.id, label: s.name })), { placeholder: subjects.length ? 'General / none' : 'No subjects', value: keepSubject });
      sSel.disabled = !subjects.length;
    };
    cSel.addEventListener('change', () => fill('', ''));
    fill(a ? String(a.batch_id ?? '') : '', a ? String(a.subject_id ?? '') : '');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      let bad = !!picker.validate();
      if (!form.checkValidity()) {
        Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity()).forEach((el) => {
          el.setAttribute('aria-invalid', 'true');
          const w = el.closest('[data-field]');
          const eEl = w && w.querySelector('.field__error');
          if (eEl) eEl.textContent = el.validationMessage;
        });
        bad = true;
      }
      if (bad) { form.querySelector('[aria-invalid="true"]')?.focus(); return; }
      const v = serializeForm(form, fields);
      v.due_at = istInputToIso(form.elements.due_at.value);
      if (hasAtt && form.elements.remove_attachment?.checked && !picker.file) v.remove_attachment = true;
      if (!editing && new Date(v.due_at) < new Date()) {
        showFormError(form, { message: 'The due date is in the past.', details: [{ field: 'due_at', message: 'Choose a future date and time.' }] });
        return;
      }
      m.setBusy(true);
      try {
        const saved = await withBusy(m.el.querySelector('[data-submit]'), async () => {
          if (!picker.file) return editing ? api.patch(`/assignments/${a.id}`, v) : api.post('/assignments', v);
          const fd = new FormData();
          Object.entries(v).forEach(([k, val]) => {
            if (val === null || val === undefined) { if (editing) fd.append(k, ''); return; }
            fd.append(k, typeof val === 'boolean' ? (val ? '1' : '0') : String(val));
          });
          fd.append('attachment', picker.file, picker.file.name);
          controller = new AbortController();
          picker.setProgress(0);
          return upload(editing ? `/assignments/${a.id}` : '/assignments', fd, { method: editing ? 'PATCH' : 'POST', onProgress: (f) => picker.setProgress(f), signal: controller.signal });
        });
        controller = null;
        m.setBusy(false);
        m.close(saved || true);
      } catch (ex) {
        controller = null;
        m.setBusy(false);
        picker.setProgress(null);
        if (ex && ex.name === 'AbortError') { toast('Upload cancelled.', 'info'); return; }
        showFormError(form, ex);
      }
    });
  });
}

export async function publishAssignment(a) {
  const ok = await confirmDialog({
    title: `Publish “${a.title}”?`,
    message: `Eligible students are notified and can submit until ${fmtDateTime(a.due_at)} IST${a.allow_late ? ' (late submissions allowed)' : ''}.`,
    confirmText: 'Publish',
  });
  if (!ok) return false;
  try { await api.post(`/assignments/${a.id}/publish`); toast('Assignment published. Students have been notified.'); return true; } catch (err) { toastError(err); return false; }
}

export async function closeAssignment(a) {
  const ok = await confirmDialog({
    title: `Close “${a.title}”?`,
    message: 'Students can no longer submit or resubmit. You can still grade existing submissions.',
    confirmText: 'Close assignment', danger: true,
  });
  if (!ok) return false;
  try { await api.post(`/assignments/${a.id}/close`); toast('Assignment closed.'); return true; } catch (err) { toastError(err); return false; }
}

export async function deleteAssignment(a) {
  const ok = await confirmDialog({
    title: `Delete “${a.title}”?`,
    message: 'The assignment and its attachment are permanently removed. Assignments with submissions can’t be deleted — close them instead.',
    confirmText: 'Delete', danger: true,
  });
  if (!ok) return false;
  try { await api.del(`/assignments/${a.id}`); toast('Assignment deleted.'); return true; } catch (err) {
    toastError(err.status === 409 ? { message: `${err.message} Close the assignment instead to stop new submissions.` } : err);
    return false;
  }
}

export function assignmentsPage({ user, content, area }) {
  const canManage = hasPermission(user, 'assignments.manage');
  const q = getQuery();
  const state = {
    search: q.search || '', course_id: q.course_id || '', batch_id: q.batch_id || '',
    status: ASSIGNMENT_STATUSES.includes(q.status) ? q.status : '', page: Number(q.page) || 1, limit: 20,
  };
  let courses = [];
  let batches = [];
  let rowsById = new Map();

  setHtml(content, html`
    ${pageHeader('Assignments', 'Written work and uploads that you grade with marks and feedback.',
      canManage ? html`<button type="button" class="btn btn--primary" data-action="create">${icon('plus', 16)} New assignment</button>` : '')}
    <div class="toolbar" role="search">
      <div class="field field--grow"><label for="a-search">Search</label>
        <div class="input-icon">${icon('search', 16)}<input id="a-search" class="input" type="search" placeholder="Assignment title" value="${state.search}"></div></div>
      <div class="field"><label for="a-course">Course</label><select id="a-course" class="select"><option value="">All courses</option></select></div>
      <div class="field"><label for="a-batch">Batch</label><select id="a-batch" class="select"><option value="">All batches</option></select></div>
      <div class="field"><label for="a-status">Status</label><select id="a-status" class="select"><option value="">All statuses</option>
        ${ASSIGNMENT_STATUSES.map((s) => html`<option value="${s}">${titleCase(s)}</option>`)}</select></div>
    </div>
    <section class="card" id="list" aria-live="polite"></section>`);

  const list = content.querySelector('#list');
  const courseSel = content.querySelector('#a-course');
  const batchSel = content.querySelector('#a-batch');
  const statusSel = content.querySelector('#a-status');
  statusSel.value = state.status;

  const fillBatches = () => {
    const bs = state.course_id ? batches.filter((b) => String(b.course_id) === String(state.course_id)) : batches;
    setSelectOptions(batchSel, bs.map((b) => ({ value: b.id, label: `${b.name}${!state.course_id && b.course_title ? ` — ${b.course_title}` : ''}` })), { placeholder: 'All batches', value: state.batch_id });
  };
  content.querySelector('#a-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
  courseSel.addEventListener('change', (e) => { state.course_id = e.target.value; state.batch_id = ''; state.page = 1; fillBatches(); load(); });
  batchSel.addEventListener('change', (e) => { state.batch_id = e.target.value; state.page = 1; load(); });
  statusSel.addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; load(); });

  async function fetchList() {
    if (!courses.length) {
      [courses, batches] = await Promise.all([coursesFor(area).catch(() => []), allBatches().catch(() => [])]);
      setSelectOptions(courseSel, courses.map((c) => ({ value: c.id, label: c.title })), { placeholder: 'All courses', value: state.course_id });
      fillBatches();
    }
    const res = await api.list('/assignments', { search: state.search, course_id: state.course_id, batch_id: state.batch_id, status: state.status, page: state.page, limit: state.limit });
    let items = res.items;
    if (state.search) { const s = state.search.toLowerCase(); items = items.filter((a) => String(a.title || '').toLowerCase().includes(s)); }
    return { items, meta: res.meta };
  }

  function actions(a) {
    const btns = [html`<a class="btn btn--secondary btn--sm" href="${detailHref(area, a)}">${icon('eye', 15)} Submissions</a>`];
    if (canManage) {
      if (a.status === 'draft') btns.push(html`<button type="button" class="btn btn--ghost btn--sm" data-action="publish" data-id="${a.id}">${icon('send', 15)} Publish</button>`);
      if (a.status === 'published') btns.push(html`<button type="button" class="btn btn--ghost btn--sm" data-action="close" data-id="${a.id}">${icon('lock', 15)} Close</button>`);
      btns.push(html`<button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="edit" data-id="${a.id}" aria-label="Edit ${a.title}" title="Edit">${icon('edit', 15)}</button>`);
      btns.push(html`<button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete" data-id="${a.id}" aria-label="Delete ${a.title}" title="Delete">${icon('trash', 15)}</button>`);
    }
    return html`<div class="btn-group">${btns}</div>`;
  }

  function load() {
    setQuery({ search: state.search, course_id: state.course_id, batch_id: state.batch_id, status: state.status, page: state.page > 1 ? state.page : '' });
    return withStates(list, fetchList, ({ items, meta }) => {
      rowsById = new Map(items.map((a) => [String(a.id), a]));
      const columns = [
        { label: 'Assignment', render: (a) => html`<div class="cell-title"><a href="${detailHref(area, a)}">${a.title}</a>${a.has_attachment ? html` <span class="text-muted" title="Has an attachment">${icon('paperclip', 13)}</span>` : ''}</div>
          <div class="cell-sub">${pick(a, 'subject_name') || 'General'} · ${fmtScore(a.max_marks)} marks${a.allow_late ? '' : ' · no late work'}</div>` },
        { label: 'Course / batch', render: (a) => html`<div>${pick(a, 'course_title') || '—'}</div><div class="cell-sub">${pick(a, 'batch_name') || 'All batches'}</div>` },
        { label: 'Due', render: (a) => html`<div class="nowrap">${fmtDateTime(a.due_at)}</div><div class="cell-sub">${a.status === 'draft' ? 'Not published' : dueLabel(a.due_at, { done: a.status === 'closed' })}</div>` },
        { label: 'Submitted', render: (a) => html`<span class="nowrap">${fmtNumber(a.submission_count ?? 0)} · ${fmtNumber(a.graded_count ?? 0)} graded</span>` },
        { label: 'Status', render: (a) => assignmentStatusBadge(a.status) },
        { label: 'Actions', srOnlyLabel: true, className: 'actions', render: actions },
      ];
      setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Assignments',
        empty: { icon: 'assignment', title: 'No assignments found',
          text: state.search || state.course_id || state.batch_id || state.status ? 'Try clearing the filters.' : (canManage ? 'Create your first assignment — a worksheet, essay or problem set.' : '') } })}${renderPagination(meta)}`);
    });
  }

  delegate(content, 'click', '[data-action]', async (e, el) => {
    const a = rowsById.get(el.dataset.id);
    switch (el.dataset.action) {
      case 'create': {
        const saved = await editAssignment(null, { area });
        if (saved) { toast('Assignment saved as a draft. Publish it when ready.'); load(); }
        return null;
      }
      case 'edit': if (a && await editAssignment(a, { area })) { toast('Assignment updated.'); load(); } return null;
      case 'publish': if (a && await publishAssignment(a)) load(); return null;
      case 'close': if (a && await closeAssignment(a)) load(); return null;
      case 'delete': if (a && await deleteAssignment(a)) load(); return null;
      default: return null;
    }
  });
  delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });
  load();
}
