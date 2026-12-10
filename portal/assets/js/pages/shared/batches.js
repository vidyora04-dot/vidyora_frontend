// Batches manager shared by admin (full management) and teacher (own batches, read-only students).
import { pageHeader } from '../../core/shell.js';
import { api, fetchAll, apiUrl } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTable, renderPagination, formDialog, confirmDialog,
  toast, toastError, friendlyError, statusBadge, capacity, fmtDate, debounce, delegate, openModal, inlineLoading,
  errorState, emptyState, getQuery, setQuery, toDateInput, titleCase, pick, renderTabs, bindTabs, meter, fmtNumber,
} from '../../core/ui.js';
import { BATCH_STATUSES } from './constants.js';

export function batchesPage({ user, content, area }) {
  const can = (p) => hasPermission(user, p);
  const canManage = can('batches.manage');
  const canEnrol = can('enrollments.manage');
  const isTeacherView = area === 'teacher';
  const q = getQuery();
  const state = { course_id: q.course_id || '', status: q.status || '', search: q.search || '', page: Number(q.page) || 1, limit: 20 };
  let courses = [];
  let teachers = [];
  let rowsById = new Map();

  setHtml(content, html`
    ${pageHeader(isTeacherView ? 'My batches' : 'Batches',
      isTeacherView ? 'Batches you teach and the students in each.' : 'Small batches of up to 6 students. Assign teachers and enrol students.',
      canManage && !isTeacherView ? html`<button type="button" class="btn btn--primary" data-action="create">${icon('plus', 16)} New batch</button>` : '')}
    <div class="toolbar" role="search">
      <div class="field field--grow"><label for="b-search">Search</label>
        <div class="input-icon">${icon('search', 16)}<input id="b-search" class="input" type="search" placeholder="Batch name" value="${state.search}"></div></div>
      <div class="field"><label for="b-course">Course</label><select id="b-course" class="select"><option value="">All courses</option></select></div>
      <div class="field"><label for="b-status">Status</label><select id="b-status" class="select"><option value="">All statuses</option>
        ${BATCH_STATUSES.map((s) => html`<option value="${s}">${titleCase(s)}</option>`)}</select></div>
    </div>
    <section class="card" id="list" aria-live="polite"></section>`);

  const list = content.querySelector('#list');
  const courseSel = content.querySelector('#b-course');
  content.querySelector('#b-status').value = state.status;
  content.querySelector('#b-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
  courseSel.addEventListener('change', (e) => { state.course_id = e.target.value; state.page = 1; load(); });
  content.querySelector('#b-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; load(); });

  async function ensureLookups() {
    if (!courses.length && can('courses.read')) {
      courses = await fetchAll('/courses').catch(() => []);
      setHtml(courseSel, html`<option value="">All courses</option>${courses.map((c) => html`<option value="${c.id}">${c.title}</option>`)}`);
      courseSel.value = state.course_id;
    }
  }

  async function fetchBatches() {
    await ensureLookups();
    const res = await api.list('/batches', { course_id: state.course_id, status: state.status, search: state.search, page: state.page, limit: state.limit });
    let items = res.items;
    if (state.course_id) items = items.filter((b) => String(b.course_id) === String(state.course_id));
    if (state.status) items = items.filter((b) => b.status === state.status);
    if (state.search) { const s = state.search.toLowerCase(); items = items.filter((b) => `${b.name} ${b.course_title || ''}`.toLowerCase().includes(s)); }
    if (!courses.length && items.length) {
      // Teachers without course lookups: build the course filter from their batches.
      const seen = new Map();
      items.forEach((b) => b.course_id && seen.set(String(b.course_id), b.course_title));
      setHtml(courseSel, html`<option value="">All courses</option>${[...seen].map(([id, t]) => html`<option value="${id}">${t}</option>`)}`);
      courseSel.value = state.course_id;
    }
    return { items, meta: res.meta };
  }

  function load() {
    setQuery({ course_id: state.course_id, status: state.status, search: state.search, page: state.page > 1 ? state.page : '' });
    return withStates(list, fetchBatches, ({ items, meta }) => {
      rowsById = new Map(items.map((b) => [String(b.id), b]));
      const columns = [
        { label: 'Batch', render: (b) => html`<div class="cell-title">${b.name}</div><div class="cell-sub">${b.schedule_note || ''}</div>` },
        { label: 'Course', render: (b) => b.course_title || '—' },
        ...(!isTeacherView ? [{ label: 'Teacher', render: (b) => b.teacher_name || html`<span class="text-muted">Unassigned</span>` }] : []),
        { label: 'Students', render: (b) => capacity(b.enrolled_count, b.max_students) },
        { label: 'Starts', render: (b) => html`<span class="nowrap">${fmtDate(b.start_date)}</span>` },
        { label: 'Status', render: (b) => statusBadge(b.status || 'planned') },
        { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (b) => html`<div class="btn-group">
          <button type="button" class="btn btn--secondary btn--sm" data-action="view" data-id="${b.id}">${icon('users', 15)} ${canEnrol && !isTeacherView ? 'Students' : 'View'}</button>
          ${canManage && !isTeacherView ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${b.id}">${icon('edit', 15)} Edit</button>
            <button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete" data-id="${b.id}" aria-label="Delete ${b.name}" title="Delete">${icon('trash', 15)}</button>` : ''}
        </div>` },
      ];
      setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Batches',
        empty: { icon: 'layers', title: isTeacherView ? 'No batches assigned to you yet' : 'No batches found',
          text: isTeacherView ? 'An administrator will assign you to batches.' : (state.course_id || state.status || state.search ? 'Try clearing the filters.' : 'Create a batch to start enrolling students.') } })}${renderPagination(meta)}`);
    });
  }

  async function editBatch(b) {
    try {
      if (!teachers.length) teachers = await fetchAll('/users', { role: 'teacher', status: 'active' });
      if (!courses.length) courses = await fetchAll('/courses');
    } catch (err) { toastError(err, 'Could not load courses/teachers.'); return; }
    const fields = [
      { name: 'name', label: 'Batch name', required: true, value: b ? b.name : '', minlength: 2, maxlength: 100, full: true, placeholder: 'e.g. NEET 2027 — Evening A' },
      { name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, placeholder: 'Select course', value: b ? b.course_id : '', options: courses.map((c) => ({ value: c.id, label: c.title })) },
      { name: 'teacher_id', label: 'Teacher', type: 'select', numeric: true, nullable: !!b, placeholder: 'Unassigned', value: b ? (b.teacher_id ?? '') : '', options: teachers.map((t) => ({ value: t.id, label: t.name })) },
      { name: 'max_students', label: 'Max students', type: 'number', required: true, min: 1, max: 6, step: 1, value: b ? b.max_students : 6, help: 'Between 1 and 6 — VIDYORA keeps batches small.' },
      { name: 'start_date', label: 'Start date', type: 'date', nullable: true, value: b ? toDateInput(b.start_date) : '' },
      { name: 'status', label: 'Status', type: 'select', required: true, options: BATCH_STATUSES.map((s) => ({ value: s, label: titleCase(s) })), value: b ? b.status : 'planned' },
      { name: 'schedule_note', label: 'Schedule note', value: b ? (b.schedule_note || '') : '', maxlength: 300, nullable: true, full: true, placeholder: 'e.g. Mon/Wed/Fri · 6–7:30 pm IST' },
    ];
    const saved = await formDialog({
      title: b ? `Edit ${b.name}` : 'New batch',
      fields,
      submitText: b ? 'Save changes' : 'Create batch',
      onSubmit: (v) => {
        if (v.max_students < 1 || v.max_students > 6) throw Object.assign(new Error('Max students must be between 1 and 6.'), { details: [{ field: 'max_students', message: 'Must be between 1 and 6.' }] });
        return b ? api.patch(`/batches/${b.id}`, v) : api.post('/batches', v);
      },
    });
    if (saved) { toast(b ? 'Batch updated.' : 'Batch created.'); load(); }
  }

  async function deleteBatch(b) {
    if (!await confirmDialog({ title: `Delete batch “${b.name}”?`, message: 'Its enrolments and scheduled classes may also be removed. This cannot be undone.', confirmText: 'Delete batch', danger: true })) return;
    try { await api.del(`/batches/${b.id}`); toast('Batch deleted.'); load(); } catch (err) {
      if (err && err.status === 409) {
        // Batches with enrolments / attempts are kept for their history — suggest completing them instead.
        const complete = canManage && b.status !== 'completed' && await confirmDialog({
          title: 'This batch can’t be deleted',
          message: `${err.message || 'It still has enrolments or student history.'}${/complete/i.test(err.message || '') ? '' : ' Mark it as completed instead?'} Its history stays available and it no longer appears as active.`,
          confirmText: 'Mark as completed',
        });
        if (!complete) { if (!canManage || b.status === 'completed') toastError(err); return; }
        try { await api.patch(`/batches/${b.id}`, { status: 'completed' }); toast('Batch marked as completed.'); load(); } catch (e2) { toastError(e2); }
        return;
      }
      toastError(err);
    }
  }

  function viewBatch(b) {
    const enrolAllowed = canEnrol && !isTeacherView;
    const m = openModal({
      title: b.name,
      description: [b.course_title, b.teacher_name ? `Teacher: ${b.teacher_name}` : null].filter(Boolean).join(' · '),
      size: 'lg',
      body: html`<div id="bd-tabs">${renderTabs([{ value: 'students', label: 'Students' }, { value: 'progress', label: 'Progress' }], 'students', 'Batch details')}</div>
        <div id="bd">${inlineLoading(4)}</div><div id="bp" hidden></div>`,
      footer: html`${can('reports.export') || can('attendance.manage') ? html`<a class="btn btn--ghost" href="${apiUrl('/exports/attendance.csv', { batch_id: b.id })}" download title="Attendance of every class in this batch (CSV)">${icon('download', 16)} Attendance CSV</a>` : ''}
        ${can('batches.read') ? html`<a class="btn btn--ghost" href="/portal/${isTeacherView ? 'teacher' : 'admin'}/course-progress?batch=${b.id}" data-curriculum-progress>${icon('trending', 16)} Curriculum progress</a>` : ''}
        <button type="button" class="btn btn--secondary" data-close>Close</button>`,
      onClose: () => { if (changed) load(); },
    });
    const body = m.el.querySelector('#bd');
    const progBox = m.el.querySelector('#bp');
    let batch = b;
    let changed = false;
    let progressLoaded = false;

    bindTabs(m.el.querySelector('#bd-tabs'), (tab) => {
      body.hidden = tab !== 'students';
      progBox.hidden = tab !== 'progress';
      if (tab === 'progress' && !progressLoaded) loadProgress();
    });

    async function loadProgress() {
      setHtml(progBox, inlineLoading(4));
      try {
        const d = await api.get(`/batches/${b.id}/progress`);
        const rows = Array.isArray(d) ? d : (d && (d.students || d.items)) || [];
        progressLoaded = true;
        const avg = (k) => {
          const vals = rows.map((r) => Number(r[k])).filter(Number.isFinite);
          return vals.length ? vals.reduce((x, y) => x + y, 0) / vals.length : null;
        };
        setHtml(progBox, rows.length ? html`
          <div class="row mb-4" style="gap:24px">
            <div style="flex:1;min-width:200px"><div class="text-sm text-muted">Batch attendance (average)</div>${meter(avg('attendance_percentage'), { label: 'Batch average attendance' })}</div>
            <div style="flex:1;min-width:200px"><div class="text-sm text-muted">Average test score</div>${meter(avg('average_percentage'), { label: 'Batch average test score' })}</div>
          </div>
          <div class="table-wrap"><table class="table table--stack table--compact"><caption class="sr-only">Student progress in ${b.name}</caption>
            <thead><tr><th scope="col">Student</th><th scope="col">Attendance</th><th scope="col">Tests</th><th scope="col">Average score</th></tr></thead>
            <tbody>${rows.map((r) => html`<tr>
              <td data-label="Student"><div class="cell-title">${pick(r, 'name', 'student_name') || `Student #${r.student_id}`}</div></td>
              <td data-label="Attendance" style="min-width:150px">${meter(r.attendance_percentage, { label: `Attendance of ${r.name}` })}</td>
              <td data-label="Tests">${fmtNumber(r.tests_attempted ?? 0)}</td>
              <td data-label="Average score" style="min-width:150px">${r.tests_attempted ? meter(r.average_percentage, { label: `Average score of ${r.name}` }) : html`<span class="text-muted text-sm">No tests yet</span>`}</td>
            </tr>`)}</tbody></table></div>
          <p class="text-xs text-muted mt-4 mb-0">Attendance counts completed classes; late counts as attended.</p>`
          : emptyState({ icon: 'trending', title: 'No progress yet', text: 'Progress appears once students attend classes and take tests.', compact: true }));
      } catch (err) {
        setHtml(progBox, errorState(err, { compact: true }));
        progBox.querySelector('[data-retry]')?.addEventListener('click', loadProgress);
      }
    }

    const activeStudents = () => (batch.students || []).filter((s) => !s.status || s.status === 'active');

    async function refresh() {
      setHtml(body, inlineLoading(4));
      try {
        batch = { ...b, ...(await api.get(`/batches/${b.id}`)) };
        render();
      } catch (err) {
        setHtml(body, errorState(err, { compact: true }));
        body.querySelector('[data-retry]')?.addEventListener('click', refresh);
      }
    }

    function render() {
      const students = activeStudents();
      const max = Number(batch.max_students) || 6;
      const full = students.length >= max;
      setHtml(body, html`
        <dl class="kv mb-4">
          <dt>Status</dt><dd>${statusBadge(batch.status || 'planned')}</dd>
          <dt>Start date</dt><dd>${fmtDate(batch.start_date)}</dd>
          ${batch.schedule_note ? html`<dt>Schedule</dt><dd>${batch.schedule_note}</dd>` : ''}
          <dt>Seats</dt><dd><span class="seats" aria-hidden="true">${Array.from({ length: max }, (_, i) => html`<span class="seat ${i < students.length ? 'seat--taken' : ''}"></span>`)}</span>
            <span class="text-sm" style="margin-left:8px">${students.length} of ${max} filled${full ? ' — batch is full' : ''}</span></dd>
        </dl>
        <div class="divider-label">Enrolled students</div>
        ${students.length ? html`<ul class="list card">${students.map((s) => html`<li class="list__item">
            <span class="avatar" aria-hidden="true">${(s.name || '?').slice(0, 1).toUpperCase()}</span>
            <div class="list__main"><div class="list__title">${s.name}</div><div class="list__meta"><span>${s.email || ''}</span>${s.phone ? html`<span>${s.phone}</span>` : ''}</div></div>
            ${enrolAllowed ? html`<button type="button" class="btn btn--danger-ghost btn--sm" data-remove="${pick(s, 'enrollment_id')}" data-name="${s.name}">${icon('x', 15)} Remove</button>` : ''}
          </li>`)}</ul>`
          : emptyState({ icon: 'users', title: 'No students enrolled yet', compact: true })}
        ${enrolAllowed ? html`
          <div class="divider-label">Enrol a student</div>
          ${full ? html`<div class="alert alert--warning">${icon('alert', 18)} <div>This batch is full (${students.length}/${max}). Remove a student or increase “Max students” (up to 6) before enrolling more.</div></div>`
            : html`<div class="field"><label for="enrol-search">Search students</label>
              <div class="input-icon">${icon('search', 16)}<input id="enrol-search" class="input" type="search" placeholder="Type a name, email or phone" autocomplete="off"></div>
              <span class="field__help">Showing active students not already in this batch.</span></div>
              <div id="enrol-results" class="mt-4" aria-live="polite"></div>
              <div class="alert alert--error mt-4" id="enrol-error" role="alert" hidden></div>`}` : ''}`);

      const search = body.querySelector('#enrol-search');
      if (search) {
        const run = debounce(() => searchStudents(search.value.trim()), 300);
        search.addEventListener('input', run);
        searchStudents('');
      }
    }

    async function searchStudents(term) {
      const box = body.querySelector('#enrol-results');
      if (!box) return;
      setHtml(box, inlineLoading(2));
      try {
        const { items } = await api.list('/users', { role: 'student', status: 'active', search: term, limit: 8 });
        const enrolled = new Set(activeStudents().map((s) => String(s.id)));
        const avail = items.filter((s) => !enrolled.has(String(s.id)));
        setHtml(box, avail.length ? html`<ul class="list card">${avail.map((s) => html`<li class="list__item">
            <div class="list__main"><div class="list__title">${s.name}</div><div class="list__meta"><span>${s.email}</span>${s.phone ? html`<span>${s.phone}</span>` : ''}</div></div>
            <button type="button" class="btn btn--primary btn--sm" data-enrol="${s.id}" data-name="${s.name}">${icon('plus', 15)} Enrol</button></li>`)}</ul>`
          : emptyState({ icon: 'search', title: term ? 'No matching students' : 'No more students to add', compact: true }));
      } catch (err) {
        setHtml(box, errorState(err, { compact: true }));
        box.querySelector('[data-retry]')?.addEventListener('click', () => searchStudents(term));
      }
    }

    body.addEventListener('click', async (e) => {
      const enrolBtn = e.target.closest('[data-enrol]');
      const removeBtn = e.target.closest('[data-remove]');
      if (enrolBtn) {
        const errBox = body.querySelector('#enrol-error');
        if (errBox) errBox.hidden = true;
        enrolBtn.disabled = true;
        try {
          await api.post(`/batches/${b.id}/enrollments`, { student_id: Number(enrolBtn.dataset.enrol) });
          toast(`${enrolBtn.dataset.name} enrolled.`);
          changed = true;
          await refresh();
        } catch (err) {
          enrolBtn.disabled = false;
          if (err.code === 'BATCH_FULL') {
            // Someone filled the last seat meanwhile: refresh (shows the "batch is full" notice) and tell the user why.
            toast(`Batch is full — ${friendlyError(err)}`, 'warning');
            changed = true;
            refresh();
            return;
          }
          if (errBox) {
            setHtml(errBox, html`${icon('alert', 18)}<div><strong>Could not enrol</strong><br>${friendlyError(err)}</div>`);
            errBox.hidden = false;
          } else toastError(err);
        }
      } else if (removeBtn) {
        const id = removeBtn.dataset.remove;
        if (!id) { toastError({ message: 'Missing enrolment id for this student.' }); return; }
        if (!await confirmDialog({ title: `Remove ${removeBtn.dataset.name}?`, message: 'They will lose access to this batch’s classes and materials. Their seat becomes free.', confirmText: 'Remove', danger: true })) return;
        try {
          await api.del(`/enrollments/${id}`);
          toast('Student removed from batch.');
          changed = true;
          await refresh();
        } catch (err) { toastError(err); }
      }
      if (enrolBtn || removeBtn) progressLoaded = false;
    });

    refresh();
  }

  delegate(content, 'click', '[data-action]', (e, el) => {
    const b = rowsById.get(el.dataset.id);
    switch (el.dataset.action) {
      case 'create': return editBatch(null);
      case 'edit': return b && editBatch(b);
      case 'delete': return b && deleteBatch(b);
      case 'view': return b && viewBatch(b);
      default: return null;
    }
  });
  delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

  load();
}
