// Tests (MCQ) manager shared by admin and teacher pages: list + filters, create/edit meta,
// publish / close / delete, results modal. Questions are edited on test-edit.html?id=.
import { pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import { hasPermission, getMe } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, formDialog, confirmDialog, toast, toastError,
  badge, fmtDateTime, fmtNumber, fmtPercent, fmtScore, meter, delegate, getQuery, setQuery, isoToIstInput,
  setSelectOptions, debounce, pick, titleCase, openModal, inlineLoading, errorState,
} from '../../core/ui.js';
import { allBatches, allCourses, coursesFromBatches, subjectsForCourse } from './lookups.js';
import { statTile } from './render.js';

export const TEST_TYPES = ['chapter', 'weekly', 'monthly', 'mock', 'practice'];
export const TEST_STATUSES = ['draft', 'published', 'closed'];
export const ANSWERS_VISIBILITY = [
  { value: 'after_close', label: 'After the test closes (recommended)' },
  { value: 'immediately', label: 'Immediately after each student submits' },
  { value: 'never', label: 'Never — students see only their score and choices' },
];
const TYPE_LABELS = { chapter: 'Chapter test', weekly: 'Weekly test', monthly: 'Monthly test', mock: 'Mock test', practice: 'Practice' };
export const testTypeLabel = (t) => TYPE_LABELS[t] || titleCase(t || 'test');

export function testStatusBadge(status) {
  const tone = { draft: 'warning', published: 'success', closed: 'navy' }[status] || '';
  return html`<span class="badge ${tone ? `badge--${tone}` : ''}">${titleCase(status || 'draft')}</span>`;
}

/** "Always open" / "From … until …" (IST). */
export function availabilityText(t) {
  const from = t.available_from;
  const until = t.available_until;
  if (!from && !until) return 'Always open';
  if (from && until) return `${fmtDateTime(from)} – ${fmtDateTime(until)}`;
  return from ? `From ${fmtDateTime(from)}` : `Until ${fmtDateTime(until)}`;
}

const coursesFor = (area) => (area === 'teacher' ? coursesFromBatches() : allCourses());

/** Create or edit a test's details. Resolves to the saved test (or null when cancelled). */
export async function editTestMeta(t, { area } = {}) {
  let courses = [];
  let batches = [];
  try {
    [courses, batches] = await Promise.all([coursesFor(area), allBatches().catch(() => [])]);
  } catch (err) { toastError(err, 'Could not load courses.'); return null; }
  if (!courses.length) {
    toastError({ message: area === 'teacher' ? 'You need an assigned batch before creating tests.' : 'Create a course first.' });
    return null;
  }
  const editing = !!t;
  const fields = [
    { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true, value: t ? t.title : '', placeholder: 'e.g. Chapter 3 — Atoms and Molecules' },
    { name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, placeholder: 'Select course', value: t ? t.course_id : (courses.length === 1 ? courses[0].id : ''),
      options: courses.map((c) => ({ value: c.id, label: c.title })) },
    { name: 'type', label: 'Type', type: 'select', required: true, value: t ? t.type : 'chapter', options: TEST_TYPES.map((x) => ({ value: x, label: testTypeLabel(x) })) },
    { name: 'batch_id', label: 'Batch (optional)', type: 'select', numeric: true, nullable: editing, placeholder: 'All batches of the course', value: t ? (t.batch_id ?? '') : '', options: [],
      help: 'Limit the test to one batch, or leave empty for every enrolled student.' },
    { name: 'subject_id', label: 'Subject (optional)', type: 'select', numeric: true, nullable: editing, placeholder: 'General / none', value: t ? (t.subject_id ?? '') : '', options: [] },
    { name: 'duration_min', label: 'Duration (minutes)', type: 'number', required: true, min: 1, max: 600, step: 1, value: t ? t.duration_min : 30 },
    { name: 'negative_marks', label: 'Negative marks per wrong answer', type: 'number', min: 0, max: 100, step: 0.25, value: t ? (t.negative_marks ?? 0) : 0,
      help: '0 for no negative marking (e.g. 1 for NEET/JEE style).' },
    { name: 'available_from', label: 'Available from (IST)', type: 'datetime-local', nullable: editing, value: t ? isoToIstInput(t.available_from) : '' },
    { name: 'available_until', label: 'Available until (IST)', type: 'datetime-local', nullable: editing, value: t ? isoToIstInput(t.available_until) : '', help: 'Leave both empty to keep it open while published.' },
    { name: 'instructions', label: 'Instructions', type: 'textarea', rows: 3, maxlength: 3000, nullable: true, full: true, value: t ? (t.instructions || '') : '',
      placeholder: 'Shown to students before they start.' },
    { name: 'answers_visibility', label: 'Show correct answers & explanations', type: 'select', full: true,
      value: t ? (t.answers_visibility || (t.show_answers === false || Number(t.show_answers) === 0 ? 'never' : 'after_close')) : 'after_close',
      options: ANSWERS_VISIBILITY.map((o) => ({ value: o.value, label: o.label })),
      help: '“After the test closes” stops answers leaking to students who haven’t attempted it yet.' },
  ];
  return formDialog({
    title: editing ? 'Edit test details' : 'New test',
    description: editing ? t.title : 'Create the test, then add MCQ questions and publish it.',
    size: 'lg',
    fields,
    submitText: editing ? 'Save changes' : 'Create & add questions',
    onOpen: ({ form }) => {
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
      fill(t ? String(t.batch_id ?? '') : '', t ? String(t.subject_id ?? '') : '');
    },
    onSubmit: (v) => {
      if (v.available_from && v.available_until && new Date(v.available_until) <= new Date(v.available_from)) {
        throw Object.assign(new Error('“Available until” must be after “Available from”.'), { details: [{ field: 'available_until', message: 'Must be after the start time.' }] });
      }
      return editing ? api.patch(`/tests/${t.id}`, v) : api.post('/tests', v);
    },
  });
}

export async function publishTest(t) {
  const qc = Number(t.question_count ?? (t.questions || []).length);
  if (Number.isFinite(qc) && qc < 1) { toastError({ message: 'Add at least one question before publishing.' }); return false; }
  const ok = await confirmDialog({
    title: `Publish “${t.title}”?`,
    message: 'Eligible students will be notified and can start the test during its availability window. Questions can no longer be edited after publishing.',
    confirmText: 'Publish',
  });
  if (!ok) return false;
  try { await api.post(`/tests/${t.id}/publish`); toast('Test published. Students have been notified.'); return true; } catch (err) { toastError(err); return false; }
}

export async function closeTest(t) {
  const ok = await confirmDialog({
    title: `Close “${t.title}”?`,
    message: 'Students can no longer start or continue this test. Submitted results stay available.',
    confirmText: 'Close test', danger: true,
  });
  if (!ok) return false;
  try { await api.post(`/tests/${t.id}/close`); toast('Test closed.'); return true; } catch (err) { toastError(err); return false; }
}

export async function deleteTest(t) {
  const ok = await confirmDialog({
    title: `Delete “${t.title}”?`,
    message: 'The test, its questions and all student attempts will be permanently removed.',
    confirmText: 'Delete test', danger: true,
  });
  if (!ok) return false;
  try { await api.del(`/tests/${t.id}`); toast('Test deleted.'); return true; } catch (err) { toastError(err); return false; }
}

/** Results modal: stats + attempts table. */
export function showResults(t) {
  const m = openModal({
    title: `Results — ${t.title}`,
    description: [pick(t, 'course_title'), pick(t, 'batch_name'), testTypeLabel(t.type)].filter(Boolean).join(' · '),
    size: 'lg',
    body: html`<div id="res">${inlineLoading(4)}</div>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>`,
  });
  const box = m.el.querySelector('#res');
  // CSV export: reports.export, or tests.read (teachers — backend enforces own scope).
  getMe().then((me) => {
    if (!me || !(hasPermission(me, 'reports.export') || hasPermission(me, 'tests.read')) || !m.footer || !document.contains(m.footer)) return;
    m.footer.insertAdjacentHTML('afterbegin', String(html`<a class="btn btn--ghost" href="${apiUrl('/exports/test-results.csv', { test_id: t.id })}" download>${icon('download', 16)} Export CSV</a>`));
  }).catch(() => {});
  const load = async () => {
    setHtml(box, inlineLoading(4));
    try {
      const r = await api.get(`/tests/${t.id}/results`);
      const s = (r && r.stats) || {};
      const attempts = (r && (r.attempts || r.items)) || [];
      const maxScore = Number(s.max_score ?? (attempts[0] && attempts[0].max_score) ?? t.total_marks);
      // stats.average/highest/lowest are raw scores; average_percentage is the percentage.
      const avgPct = s.average_percentage ?? (maxScore && s.average !== undefined && s.average !== null ? (Number(s.average) / maxScore) * 100 : null);
      const scoreOf = (v) => (v === null || v === undefined ? '—' : `${fmtScore(v)}${maxScore ? ` / ${fmtScore(maxScore)}` : ''}`);
      setHtml(box, html`<div class="stats">
          ${statTile({ label: 'Attempts', value: fmtNumber(s.attempts ?? attempts.length), icon: 'users' })}
          ${statTile({ label: 'Average', value: fmtPercent(avgPct, 1), icon: 'percent', tone: 'navy' })}
          ${statTile({ label: 'Highest', value: scoreOf(s.highest), icon: 'award', tone: 'success' })}
          ${statTile({ label: 'Lowest', value: scoreOf(s.lowest), icon: 'trending', tone: 'warning' })}
        </div>
        ${s.in_progress ? html`<p class="text-xs text-muted">${fmtNumber(s.in_progress)} attempt${Number(s.in_progress) === 1 ? '' : 's'} still in progress (not included).</p>` : ''}
        <div class="card">${renderTable({
          caption: 'Student attempts',
          rows: [...attempts].sort((a, b) => (Number(b.percentage) || 0) - (Number(a.percentage) || 0)),
          columns: [
            { label: 'Student', render: (a) => html`<div class="cell-title">${pick(a, 'name', 'student_name') || '—'}</div>${a.email ? html`<div class="cell-sub">${a.email}</div>` : ''}` },
            { label: 'Score', render: (a) => html`<span class="nowrap"><strong>${fmtScore(a.score)}</strong> / ${fmtScore(a.max_score)}</span>` },
            { label: 'Percentage', render: (a) => meter(a.percentage, { label: `${pick(a, 'name') || 'Student'} percentage` }) },
            { label: 'Submitted', render: (a) => (a.submitted_at ? html`<span class="nowrap">${fmtDateTime(a.submitted_at)}</span>` : badge('In progress', 'info')) },
          ],
          empty: { icon: 'clipboard', title: 'No attempts yet', text: t.status === 'draft' ? 'Publish the test so students can attempt it.' : 'Results appear here as students submit.' },
        })}</div>`);
    } catch (err) {
      setHtml(box, errorState(err, { compact: true }));
      box.querySelector('[data-retry]')?.addEventListener('click', load);
    }
  };
  load();
}

export function testsPage({ user, content, area }) {
  const canManage = hasPermission(user, 'tests.manage');
  const q = getQuery();
  const state = {
    search: q.search || '', course_id: q.course_id || '', batch_id: q.batch_id || '',
    status: TEST_STATUSES.includes(q.status) ? q.status : '', page: Number(q.page) || 1, limit: 20,
  };
  let courses = [];
  let batches = [];
  let rowsById = new Map();
  const editHref = (t) => `/portal/${area}/test-edit.html?id=${encodeURIComponent(t.id)}`;

  setHtml(content, html`
    ${pageHeader('Tests', 'MCQ tests with automatic scoring. Create a draft, add questions, then publish it to students.',
      canManage ? html`<button type="button" class="btn btn--primary" data-action="create">${icon('plus', 16)} New test</button>` : '')}
    <div class="toolbar" role="search">
      <div class="field field--grow"><label for="t-search">Search</label>
        <div class="input-icon">${icon('search', 16)}<input id="t-search" class="input" type="search" placeholder="Test title" value="${state.search}"></div></div>
      <div class="field"><label for="t-course">Course</label><select id="t-course" class="select"><option value="">All courses</option></select></div>
      <div class="field"><label for="t-batch">Batch</label><select id="t-batch" class="select"><option value="">All batches</option></select></div>
      <div class="field"><label for="t-status">Status</label><select id="t-status" class="select"><option value="">All statuses</option>
        ${TEST_STATUSES.map((s) => html`<option value="${s}">${titleCase(s)}</option>`)}</select></div>
    </div>
    <section class="card" id="list" aria-live="polite"></section>`);

  const list = content.querySelector('#list');
  const courseSel = content.querySelector('#t-course');
  const batchSel = content.querySelector('#t-batch');
  const statusSel = content.querySelector('#t-status');
  statusSel.value = state.status;

  const fillBatches = () => {
    const bs = state.course_id ? batches.filter((b) => String(b.course_id) === String(state.course_id)) : batches;
    setSelectOptions(batchSel, bs.map((b) => ({ value: b.id, label: `${b.name}${!state.course_id && b.course_title ? ` — ${b.course_title}` : ''}` })), { placeholder: 'All batches', value: state.batch_id });
  };

  content.querySelector('#t-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
  courseSel.addEventListener('change', (e) => { state.course_id = e.target.value; state.batch_id = ''; state.page = 1; fillBatches(); load(); });
  batchSel.addEventListener('change', (e) => { state.batch_id = e.target.value; state.page = 1; load(); });
  statusSel.addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; load(); });

  async function fetchTests() {
    if (!courses.length) {
      [courses, batches] = await Promise.all([coursesFor(area).catch(() => []), allBatches().catch(() => [])]);
      setSelectOptions(courseSel, courses.map((c) => ({ value: c.id, label: c.title })), { placeholder: 'All courses', value: state.course_id });
      fillBatches();
    }
    const res = await api.list('/tests', { search: state.search, course_id: state.course_id, batch_id: state.batch_id, status: state.status, page: state.page, limit: state.limit });
    let items = res.items;
    if (state.course_id) items = items.filter((t) => String(t.course_id) === String(state.course_id));
    if (state.batch_id) items = items.filter((t) => String(t.batch_id) === String(state.batch_id));
    if (state.status) items = items.filter((t) => t.status === state.status);
    if (state.search) { const s = state.search.toLowerCase(); items = items.filter((t) => String(t.title || '').toLowerCase().includes(s)); }
    return { items, meta: res.meta };
  }

  const courseTitle = (t) => pick(t, 'course_title') || courses.find((c) => String(c.id) === String(t.course_id))?.title || '—';
  const batchName = (t) => (t.batch_id ? (pick(t, 'batch_name') || batches.find((b) => String(b.id) === String(t.batch_id))?.name || `Batch #${t.batch_id}`) : null);

  function actions(t) {
    const btns = [html`<a class="btn btn--secondary btn--sm" href="${editHref(t)}">${icon(canManage && t.status === 'draft' ? 'edit' : 'eye', 15)} ${canManage && t.status === 'draft' ? 'Questions' : 'Open'}</a>`];
    if (t.status !== 'draft') btns.push(html`<button type="button" class="btn btn--ghost btn--sm" data-action="results" data-id="${t.id}">${icon('chart', 15)} Results</button>`);
    if (canManage) {
      if (t.status === 'draft') btns.push(html`<button type="button" class="btn btn--ghost btn--sm" data-action="publish" data-id="${t.id}">${icon('send', 15)} Publish</button>`);
      if (t.status === 'published') btns.push(html`<button type="button" class="btn btn--ghost btn--sm" data-action="close" data-id="${t.id}">${icon('lock', 15)} Close</button>`);
      btns.push(html`<button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="edit" data-id="${t.id}" aria-label="Edit details of ${t.title}" title="Edit details">${icon('settings', 15)}</button>`);
      btns.push(html`<button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete" data-id="${t.id}" aria-label="Delete ${t.title}" title="Delete">${icon('trash', 15)}</button>`);
    }
    return html`<div class="btn-group">${btns}</div>`;
  }

  function load() {
    setQuery({ search: state.search, course_id: state.course_id, batch_id: state.batch_id, status: state.status, page: state.page > 1 ? state.page : '' });
    return withStates(list, fetchTests, ({ items, meta }) => {
      rowsById = new Map(items.map((t) => [String(t.id), t]));
      const columns = [
        { label: 'Test', render: (t) => html`<div class="cell-title"><a href="${editHref(t)}">${t.title}</a></div><div class="cell-sub">${testTypeLabel(t.type)}${pick(t, 'subject_name') ? ` · ${t.subject_name}` : ''} · ${t.duration_min || '—'} min</div>` },
        { label: 'Course / batch', render: (t) => html`<div>${courseTitle(t)}</div><div class="cell-sub">${batchName(t) || 'All batches'}</div>` },
        { label: 'Questions', render: (t) => html`<span class="nowrap">${fmtNumber(t.question_count ?? 0)} · ${fmtScore(t.total_marks ?? 0)} marks</span>` },
        { label: 'Attempts', render: (t) => fmtNumber(t.attempt_count ?? 0) },
        { label: 'Status', render: (t) => testStatusBadge(t.status) },
        { label: 'Availability', render: (t) => html`<span class="text-sm">${availabilityText(t)}</span>` },
        { label: 'Actions', srOnlyLabel: true, className: 'actions', render: actions },
      ];
      setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Tests',
        empty: { icon: 'clipboard', title: 'No tests found',
          text: state.search || state.course_id || state.batch_id || state.status ? 'Try clearing the filters.' : (canManage ? 'Create your first test — chapter, weekly, monthly or mock.' : '') } })}${renderPagination(meta)}`);
    });
  }

  async function create() {
    const saved = await editTestMeta(null, { area });
    if (saved && saved.id) { toast('Test created. Now add questions.'); window.location.assign(editHref(saved)); } else if (saved) { toast('Test created.'); load(); }
  }

  delegate(content, 'click', '[data-action]', async (e, el) => {
    const t = rowsById.get(el.dataset.id);
    switch (el.dataset.action) {
      case 'create': return create();
      case 'edit': if (t && await editTestMeta(t, { area })) { toast('Test updated.'); load(); } return null;
      case 'publish': if (t && await publishTest(t)) load(); return null;
      case 'close': if (t && await closeTest(t)) load(); return null;
      case 'delete': if (t && await deleteTest(t)) load(); return null;
      case 'results': return t && showResults(t);
      default: return null;
    }
  });
  delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

  load();
}

