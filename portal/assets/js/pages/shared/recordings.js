// Recordings manager shared by the admin and teacher pages (ARCHITECTURE §23–§24).
import { pageHeader } from '../../core/shell.js';
import { api, upload, ApiError } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, formDialog, confirmDialog, toast, toastError,
  fmtDate, delegate, getQuery, setQuery, setSelectOptions, debounce, pick, meter,
  openModal, renderField, formAlert, clearFormErrors, showFormError, serializeForm, withBusy, toDateInput, friendlyError,
} from '../../core/ui.js';
import { allCourses, allBatches, coursesFromBatches, subjectsForCourse } from './lookups.js';
import {
  REC_STATUSES, REC_SOURCES, VISIBILITIES, statusLabel, sourceLabel, visibilityLabel, recStatusBadge, visibilityBadge,
  youtubeCell, fmtSize, fmtDuration, recContext, isActive, visiblePoller,
} from './recording-utils.js';

const MAX_UPLOAD = 2 * 1024 ** 3; // 2 GB
const UPLOAD_EXT = ['mp4', 'webm', 'mov', 'm4a'];
const UPLOAD_ACCEPT = '.mp4,.webm,.mov,.m4a,video/mp4,video/webm,video/quicktime,audio/mp4,audio/x-m4a';
const POLL_MS = 10000;

export function validateRecordingFile(file) {
  if (!file) return 'Choose a video or audio file.';
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!UPLOAD_EXT.includes(ext)) return `This file type is not allowed. Use ${UPLOAD_EXT.join(', ')}.`;
  if (file.size > MAX_UPLOAD) return `The file is too large (${fmtSize(file.size)}). The maximum is 2 GB.`;
  if (!file.size) return 'The file is empty.';
  return '';
}

/** Client check: https URL. Returns '' when fine, else a message. */
export function httpsProblem(url) {
  try {
    const u = new URL(String(url || '').trim());
    if (u.protocol !== 'https:') return 'Use a secure link that starts with https://';
    return '';
  } catch {
    return 'Enter a full link that starts with https://';
  }
}
const fieldError = (field, message) => new ApiError({ status: 400, code: 'VALIDATION_ERROR', message: 'Please check the highlighted field.', details: [{ field, message }] });

const visibilityOptions = () => VISIBILITIES.map((v) => ({ value: v, label: visibilityLabel(v) }));
const VIS_HELP = 'Enrolled students = students of the batch (or course). Staff only = hidden from students. Public = may also be shown on the website when published to YouTube as public.';

export function recordingsPage({ user, content, area }) {
  const canManage = hasPermission(user, 'recordings.manage');
  const canPublish = hasPermission(user, 'recordings.publish');
  const canYoutube = hasPermission(user, 'youtube.manage');
  const q = getQuery();
  const state = {
    course_id: q.course_id || '', batch_id: q.batch_id || '', class_id: q.class_id || '', status: q.status || '',
    source: q.source || '', search: q.search || '', page: Number(q.page) || 1, limit: 20,
  };
  let courses = [];
  let batches = [];
  let rowsById = new Map();
  let poller = null;
  let loadSeq = 0;

  setHtml(content, html`
    ${pageHeader('Recordings', 'Class recordings, uploaded videos and external links for enrolled students.',
      canManage ? html`<button type="button" class="btn btn--secondary" data-action="external" id="rec-add-external">${icon('link', 16)} Add external link</button>
        <button type="button" class="btn btn--primary" data-action="upload" id="rec-upload-btn">${icon('upload', 16)} Upload recording</button>` : '')}
    <section class="card card--pad rec-storage" id="rec-storage" aria-label="Recording storage" hidden></section>
    <div class="toolbar" role="search">
      <div class="field field--grow"><label for="rec-search">Search</label>
        <div class="input-icon">${icon('search', 16)}<input id="rec-search" class="input" type="search" placeholder="Title" value="${state.search}"></div></div>
      <div class="field"><label for="rec-course">Course</label><select id="rec-course" class="select"><option value="">All courses</option></select></div>
      <div class="field"><label for="rec-batch">Batch</label><select id="rec-batch" class="select"><option value="">All batches</option></select></div>
      <div class="field"><label for="rec-status">Status</label><select id="rec-status" class="select"><option value="">All statuses</option>
        ${REC_STATUSES.map((s) => html`<option value="${s}">${statusLabel(s)}</option>`)}</select></div>
      <div class="field"><label for="rec-source">Source</label><select id="rec-source" class="select"><option value="">All sources</option>
        ${REC_SOURCES.map((s) => html`<option value="${s}">${sourceLabel(s)}</option>`)}</select></div>
    </div>
    ${state.class_id ? html`<div class="alert alert--info rec-alert" id="rec-class-filter">${icon('info', 18)}<div>Showing recordings of one class only. <button type="button" class="btn btn--ghost btn--sm" data-action="clear-class">Show all</button></div></div>` : ''}
    <section class="card" id="rec-list" aria-live="polite"></section>`);

  const list = content.querySelector('#rec-list');
  const courseSel = content.querySelector('#rec-course');
  const batchSel = content.querySelector('#rec-batch');
  const statusSel = content.querySelector('#rec-status');
  const sourceSel = content.querySelector('#rec-source');
  statusSel.value = state.status;
  sourceSel.value = state.source;

  const batchOptions = (courseId) => batches
    .filter((b) => !courseId || String(b.course_id) === String(courseId))
    .map((b) => ({ value: b.id, label: `${b.name}${!courseId && b.course_title ? ` — ${b.course_title}` : ''}` }));
  const fillBatchFilter = () => setSelectOptions(batchSel, batchOptions(state.course_id), { placeholder: 'All batches', value: state.batch_id });

  const reset = () => { state.page = 1; load(); };
  content.querySelector('#rec-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); reset(); }, 300));
  courseSel.addEventListener('change', (e) => {
    state.course_id = e.target.value;
    if (state.batch_id && !batchOptions(state.course_id).some((o) => String(o.value) === String(state.batch_id))) state.batch_id = '';
    fillBatchFilter();
    reset();
  });
  batchSel.addEventListener('change', (e) => { state.batch_id = e.target.value; reset(); });
  statusSel.addEventListener('change', (e) => { state.status = e.target.value; reset(); });
  sourceSel.addEventListener('change', (e) => { state.source = e.target.value; reset(); });

  async function ensureLookups() {
    if (courses.length || batches.length) return;
    [courses, batches] = await Promise.all([
      (area === 'teacher' ? coursesFromBatches() : allCourses()).catch(() => []),
      allBatches().catch(() => []),
    ]);
    setSelectOptions(courseSel, courses.map((c) => ({ value: c.id, label: c.title })), { placeholder: 'All courses', value: state.course_id });
    fillBatchFilter();
  }

  const params = () => ({
    course_id: state.course_id, batch_id: state.batch_id, class_id: state.class_id, status: state.status,
    source: state.source, search: state.search, page: state.page, limit: state.limit,
  });

  /* ---------- Storage meter ---------- */
  const storageEl = content.querySelector('#rec-storage');
  async function loadStorage() {
    try {
      const s = await api.get('/recordings/storage');
      if (!s) { storageEl.hidden = true; return; }
      const used = Number(s.bytes) || 0;
      const quota = Number(s.quota_bytes) || 0;
      const pct = quota ? (used / quota) * 100 : null;
      const tone = pct === null ? '' : pct >= 90 ? 'low' : pct >= 75 ? 'ok' : 'good';
      setHtml(storageEl, html`<div class="rec-storage__row">
        <div class="rec-storage__text"><strong>Storage</strong>
          <span class="text-sm text-muted" id="rec-storage-text">${fmtSize(used)} used${quota ? ` of ${fmtSize(quota)}` : ''} · ${Number(s.count) || 0} recording${Number(s.count) === 1 ? '' : 's'}</span></div>
        ${quota ? html`<div class="rec-storage__meter">${meter(pct, { label: 'Recording storage used', tone })}</div>` : ''}
      </div>`);
      storageEl.hidden = false;
    } catch {
      storageEl.hidden = true; // 403 (no access) or not available: hide quietly
    }
  }

  /* ---------- List ---------- */
  const courseTitle = (r) => pick(r, 'course_title', 'course_name') || courses.find((c) => String(c.id) === String(r.course_id))?.title || '';
  const canPublishRow = (r) => canPublish && r.status === 'ready' && r.source !== 'external' && r.has_file !== false;

  function renderList({ items, meta }) {
    rowsById = new Map(items.map((r) => [String(r.id), r]));
    const columns = [
      { label: 'Recording', render: (r) => {
        const ctx = recContext(r);
        if (!pick(r, 'course_title', 'course_name') && courseTitle(r)) ctx.unshift(courseTitle(r));
        return html`<div class="rec-cell"><div class="cell-title"><a href="/portal/recording.html?id=${encodeURIComponent(r.id)}">${r.title || 'Untitled recording'}</a></div>
          ${ctx.length ? html`<div class="cell-sub">${ctx.join(' · ')}</div>` : ''}</div>`;
      } },
      { label: 'Status', render: (r) => recStatusBadge(r.status) },
      { label: 'Source', render: (r) => sourceLabel(r.source) },
      { label: 'Size', render: (r) => html`<span class="nowrap">${r.source === 'external' ? '—' : fmtSize(r.size_bytes)}</span>` },
      { label: 'Duration', render: (r) => html`<span class="nowrap">${fmtDuration(r.duration_sec)}</span>` },
      { label: 'Visibility', render: (r) => visibilityBadge(r.visibility) },
      { label: 'YouTube', render: (r) => youtubeCell(r) },
      { label: 'Recorded', render: (r) => html`<span class="nowrap">${fmtDate(pick(r, 'recorded_at', 'created_at'))}</span>` },
      { label: 'Views', render: (r) => html`<a class="nowrap" href="/portal/recording.html?id=${encodeURIComponent(r.id)}#rec-viewers" title="Viewer analytics">${String(Number(r.view_count) || 0)}<span class="sr-only"> views of ${r.title}</span></a>` }, // §36
      { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (r) => html`<div class="btn-group">
        <a class="btn btn--ghost btn--sm" href="/portal/recording.html?id=${encodeURIComponent(r.id)}" data-rec-watch="${r.id}">${icon('play', 15)} Watch<span class="sr-only"> ${r.title}</span></a>
        ${canManage ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${r.id}" aria-label="Edit ${r.title}">${icon('edit', 15)} Edit</button>` : ''}
        ${canPublishRow(r) && !['queued', 'uploading'].includes(r.youtube_status) ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="publish" data-id="${r.id}" aria-label="Publish ${r.title} to YouTube">${icon('send', 15)} Publish to YouTube</button>` : ''}
        ${canManage ? html`<button type="button" class="btn btn--danger-ghost btn--sm" data-action="delete" data-id="${r.id}" aria-label="Delete ${r.title}">${icon('trash', 15)} Delete</button>` : ''}
      </div>` },
    ];
    const filtered = state.course_id || state.batch_id || state.status || state.source || state.search || state.class_id;
    setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Recordings',
      empty: { icon: 'video', title: 'No recordings found', text: filtered ? 'Try clearing the filters.' : (canManage ? 'Record a live class, upload a video or add a link.' : 'Recorded classes will show up here.') } })}${renderPagination(meta)}`);
    schedulePoll(items);
  }

  function schedulePoll(items) {
    if (poller) { poller.stop(); poller = null; }
    if (!items.some(isActive)) return;
    poller = visiblePoller(async () => {
      const seq = loadSeq;
      const res = await api.list('/recordings', params());
      if (seq !== loadSeq) return; // a newer load started meanwhile
      renderList(res);
      if (!res.items.some(isActive)) loadStorage();
    }, POLL_MS);
  }

  function load() {
    loadSeq += 1;
    if (poller) { poller.stop(); poller = null; }
    setQuery({
      course_id: state.course_id, batch_id: state.batch_id, class_id: state.class_id, status: state.status,
      source: state.source, search: state.search, page: state.page > 1 ? state.page : '',
    });
    return withStates(list, async () => { await ensureLookups(); return api.list('/recordings', params()); }, renderList);
  }
  window.addEventListener('pagehide', () => { if (poller) poller.stop(); });

  /* ---------- Shared form wiring ---------- */
  async function ensureCourses() {
    try { await ensureLookups(); } catch (err) { toastError(err); return false; }
    if (!courses.length) { toastError({ message: area === 'teacher' ? 'You need an assigned batch before adding recordings.' : 'Create a course first.' }); return false; }
    return true;
  }

  /** course → batch / subject (and optional class) cascading selects inside a form. */
  function wireCascade(form, { withSubject = true, withClass = false } = {}) {
    const cSel = form.elements.course_id;
    const bSel = form.elements.batch_id;
    const sSel = withSubject ? form.elements.subject_id : null;
    const kSel = withClass ? form.elements.class_id : null;
    const fillClasses = async () => {
      if (!kSel) return;
      kSel.disabled = true;
      let items = [];
      if (bSel.value) {
        try {
          // The 100 most recent classes (sort=desc).
          const res = await api.list('/classes', { batch_id: bSel.value, to: new Date(Date.now() + 86400e3).toISOString(), sort: 'desc', limit: 100 });
          items = res.items.slice().sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at));
        } catch { items = []; }
      }
      setSelectOptions(kSel, items.map((c) => ({ value: c.id, label: `${c.title} — ${fmtDate(c.starts_at)}` })), { placeholder: bSel.value ? (items.length ? 'Not linked to a class' : 'No classes in this batch') : 'Choose a batch first' });
      kSel.disabled = !items.length;
    };
    const fill = async () => {
      setSelectOptions(bSel, batchOptions(cSel.value), { placeholder: cSel.value ? 'All batches of the course' : 'Choose a course first' });
      bSel.disabled = !cSel.value;
      if (sSel) {
        sSel.disabled = true;
        const subjects = cSel.value ? await subjectsForCourse(cSel.value) : [];
        setSelectOptions(sSel, subjects.map((x) => ({ value: x.id, label: x.name })), { placeholder: subjects.length ? 'General / none' : 'No subjects' });
        sSel.disabled = !subjects.length;
      }
      fillClasses();
    };
    cSel.addEventListener('change', fill);
    bSel.addEventListener('change', fillClasses);
    fill().then(() => {
      if (state.batch_id && Array.from(bSel.options).some((o) => o.value === String(state.batch_id))) { bSel.value = String(state.batch_id); fillClasses(); }
    });
  }

  const courseField = () => ({ name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, placeholder: 'Select course', value: state.course_id, options: courses.map((c) => ({ value: c.id, label: c.title })) });
  const batchField = () => ({ name: 'batch_id', label: 'Batch', type: 'select', numeric: true, placeholder: 'All batches of the course', options: [], help: 'Leave empty to share with every batch of the course.' });

  /* ---------- Upload ---------- */
  async function uploadRecording() {
    if (!await ensureCourses()) return;
    const fields = [
      { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true, placeholder: 'e.g. Organic Chemistry — Lecture 5' },
      courseField(),
      batchField(),
      { name: 'subject_id', label: 'Subject', type: 'select', numeric: true, placeholder: 'General / none', options: [] },
      { name: 'class_id', label: 'Class', type: 'select', numeric: true, placeholder: 'Choose a batch first', options: [], help: 'Optional — link it to a scheduled class.' },
      { name: 'visibility', label: 'Who can watch', type: 'select', required: true, value: 'enrolled', options: visibilityOptions(), help: VIS_HELP, full: true },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, maxlength: 2000, full: true },
    ];
    let file = null;
    let controller = null;
    const warnUnload = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
    const stopWarn = () => window.removeEventListener('beforeunload', warnUnload);
    const m = openModal({
      title: 'Upload a recording',
      description: 'MP4, WebM, MOV or M4A up to 2 GB. Keep this page open until the upload finishes.',
      size: 'lg',
      body: html`<form class="form" id="rec-up-form" novalidate>${formAlert()}
        <div class="field" data-field="file">
          <span class="label" id="rec-up-file-label">Video or audio file<span class="req" aria-hidden="true">*</span></span>
          <label class="dropzone" id="rec-up-drop">
            ${icon('video', 28)}
            <span><strong>Drag & drop a file here</strong> or <span class="rec-link-text">browse</span></span>
            <span class="text-xs">Max 2 GB · ${UPLOAD_EXT.join(', ')}</span>
            <input type="file" id="rec-up-file" name="file" accept="${UPLOAD_ACCEPT}" class="sr-only" aria-labelledby="rec-up-file-label" aria-describedby="rec-up-file-info rec-up-file-err">
          </label>
          <div id="rec-up-file-info" class="dropzone__file" aria-live="polite"></div>
          <span class="field__error" id="rec-up-file-err" aria-live="polite"></span>
        </div>
        <div class="form-grid">${fields.map(renderField)}</div>
        <div id="rec-up-progress" hidden>
          <div class="row row--between text-sm"><span id="rec-up-progress-label">Uploading…</span><span id="rec-up-progress-pct">0%</span></div>
          <div class="progress mt-0" role="progressbar" aria-labelledby="rec-up-progress-label" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="progress__fill"></div></div>
        </div>
      </form>`,
      footer: html`<button type="button" class="btn btn--secondary" data-cancel id="rec-up-cancel">Cancel</button>
        <button type="submit" form="rec-up-form" class="btn btn--primary" data-submit id="rec-up-submit">${icon('upload', 16)} Upload</button>`,
      onClose: () => { if (controller) controller.abort(); stopWarn(); },
    });
    const form = m.el.querySelector('#rec-up-form');
    const input = form.querySelector('#rec-up-file');
    const drop = form.querySelector('#rec-up-drop');
    const info = form.querySelector('#rec-up-file-info');
    const err = form.querySelector('#rec-up-file-err');
    const prog = form.querySelector('#rec-up-progress');
    const bar = prog.querySelector('.progress');
    const cancelBtn = m.el.querySelector('[data-cancel]');
    wireCascade(form, { withSubject: true, withClass: true });

    function setFile(f) {
      file = f || null;
      err.textContent = '';
      input.removeAttribute('aria-invalid');
      if (!file) { setHtml(info, ''); return; }
      const problem = validateRecordingFile(file);
      setHtml(info, html`${icon('video', 16)} ${file.name} <span class="text-muted text-sm">(${fmtSize(file.size)})</span>`);
      if (problem) { err.textContent = problem; input.setAttribute('aria-invalid', 'true'); }
      if (!form.elements.title.value.trim()) form.elements.title.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 150);
    }
    input.addEventListener('change', () => setFile(input.files[0]));
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
    drop.addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) setFile(f); });

    cancelBtn.addEventListener('click', () => {
      if (controller) { controller.abort(); return; }
      m.close(null);
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (controller) return;
      clearFormErrors(form);
      const problem = validateRecordingFile(file);
      let bad = false;
      if (problem) { err.textContent = problem; input.setAttribute('aria-invalid', 'true'); bad = true; }
      if (!form.checkValidity()) {
        Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity()).forEach((el) => {
          el.setAttribute('aria-invalid', 'true');
          const w = el.closest('[data-field]');
          const eEl = w && w.querySelector('.field__error');
          if (eEl) eEl.textContent = el.validationMessage;
        });
        bad = true;
      }
      if (bad) { (form.querySelector('[aria-invalid="true"]:not([type="file"])') || drop).focus(); return; }
      const v = serializeForm(form, fields);
      // Metadata first, file last: the server streams the file to disk and needs the fields before it.
      const fd = new FormData();
      ['title', 'course_id', 'batch_id', 'subject_id', 'class_id', 'visibility', 'description'].forEach((k) => {
        if (v[k] !== undefined && v[k] !== null && v[k] !== '') fd.append(k, String(v[k]));
      });
      fd.append('file', file, file.name);

      controller = new AbortController();
      prog.hidden = false;
      const fillEl = prog.querySelector('.progress__fill');
      const pctEl = prog.querySelector('#rec-up-progress-pct');
      const setPct = (f) => {
        const p = Math.round(f * 100);
        fillEl.style.width = `${p}%`;
        pctEl.textContent = `${p}%`;
        bar.setAttribute('aria-valuenow', String(p));
        if (p >= 100) prog.querySelector('#rec-up-progress-label').textContent = 'Processing…';
      };
      setPct(0);
      cancelBtn.textContent = 'Cancel upload';
      window.addEventListener('beforeunload', warnUnload);
      m.setBusy(true);
      try {
        await withBusy(m.el.querySelector('[data-submit]'), () => upload('/recordings/upload', fd, { onProgress: setPct, signal: controller.signal, maxLabel: '2 GB' }));
        controller = null;
        stopWarn();
        m.setBusy(false);
        m.close(true);
        toast('Recording uploaded.');
        load();
        loadStorage();
      } catch (ex) {
        controller = null;
        stopWarn();
        m.setBusy(false);
        prog.hidden = true;
        prog.querySelector('#rec-up-progress-label').textContent = 'Uploading…';
        cancelBtn.textContent = 'Cancel';
        if (ex && ex.name === 'AbortError') { toast('Upload cancelled.', 'info'); return; }
        showFormError(form, ex);
      }
    });
  }

  /* ---------- External link ---------- */
  async function addExternal() {
    if (!await ensureCourses()) return;
    const saved = await formDialog({
      title: 'Add an external recording link',
      description: 'For a recording stored elsewhere, e.g. Google Drive or YouTube.',
      size: 'lg',
      fields: [
        { name: 'url', label: 'Link (https)', type: 'url', required: true, full: true, placeholder: 'https://drive.google.com/…', help: 'A shareable https:// link to the video.' },
        { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true },
        courseField(),
        batchField(),
        { name: 'visibility', label: 'Who can watch', type: 'select', required: true, value: 'enrolled', options: visibilityOptions(), full: true, help: VIS_HELP },
        { name: 'description', label: 'Description', type: 'textarea', rows: 3, maxlength: 2000, full: true },
      ],
      submitText: 'Add link',
      onOpen: ({ form }) => { form.dataset.form = 'rec-external'; wireCascade(form, { withSubject: false }); },
      onSubmit: (v) => {
        const p = httpsProblem(v.url);
        if (p) throw fieldError('url', p);
        return api.post('/recordings/external', v);
      },
    });
    if (saved) { toast('Recording link added.'); load(); loadStorage(); }
  }

  /* ---------- Edit ---------- */
  async function editRecording(r) {
    const saved = await formDialog({
      title: 'Edit recording',
      size: 'lg',
      fields: [
        { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true, value: r.title },
        { name: 'visibility', label: 'Who can watch', type: 'select', required: true, value: r.visibility || 'enrolled', options: visibilityOptions(), help: VIS_HELP },
        { name: 'retention_until', label: 'Delete automatically on', type: 'date', nullable: true, value: toDateInput(r.retention_until), help: 'Optional. Leave empty to keep it.' },
        { name: 'youtube_url', label: 'YouTube link', type: 'url', nullable: true, full: true, value: r.youtube_url || '', placeholder: 'https://www.youtube.com/watch?v=…', help: 'Optional — paste the link if you uploaded it to YouTube yourself.' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 4, maxlength: 2000, nullable: true, full: true, value: r.description || '' },
      ],
      onOpen: ({ form }) => { form.dataset.form = 'rec-edit'; },
      onSubmit: (v) => {
        if (v.youtube_url) { const p = httpsProblem(v.youtube_url); if (p) throw fieldError('youtube_url', p); }
        return api.patch(`/recordings/${r.id}`, v);
      },
    });
    if (saved) { toast('Recording updated.'); load(); }
  }

  /* ---------- Delete ---------- */
  async function deleteRecording(r) {
    const ok = await confirmDialog({
      title: `Delete “${r.title}”?`,
      message: r.source === 'external' ? 'Students will no longer see this recording link.' : 'The video file is deleted permanently and students can no longer watch it. A copy already published on YouTube is not removed.',
      confirmText: 'Delete', danger: true,
    });
    if (!ok) return;
    try { await api.del(`/recordings/${r.id}`); toast('Recording deleted.'); load(); loadStorage(); } catch (err) { toastError(err); }
  }

  /* ---------- Paste YouTube link ---------- */
  async function pasteYoutube(r) {
    const saved = await formDialog({
      title: 'Paste YouTube link',
      description: 'If you uploaded this recording to YouTube yourself, paste its link here.',
      fields: [{ name: 'youtube_url', label: 'YouTube link', type: 'url', required: true, value: r.youtube_url || '', placeholder: 'https://www.youtube.com/watch?v=…' }],
      onOpen: ({ form }) => { form.dataset.form = 'rec-yt-paste'; },
      onSubmit: (v) => {
        const p = httpsProblem(v.youtube_url);
        if (p) throw fieldError('youtube_url', p);
        return api.patch(`/recordings/${r.id}`, { youtube_url: v.youtube_url });
      },
    });
    if (saved) { toast('YouTube link saved.'); load(); }
  }

  /* ---------- Publish to YouTube ---------- */
  function publishRecording(r) {
    const checks = [
      { key: 'teacher_consent', label: 'The teacher has agreed to publish this recording' },
      { key: 'no_student_personal_data', label: 'No student faces, names or personal details are visible or audible (or students have consented)' },
      { key: 'not_paid_content', label: 'It is not paid course content that should stay private' },
    ];
    const m = openModal({
      title: 'Publish to YouTube',
      description: 'The video is uploaded to the connected YouTube channel in the background.',
      size: 'lg',
      body: html`<form class="form" id="yt-publish-form" novalidate>${formAlert()}
        <div id="yt-publish-help" hidden></div>
        ${renderField({ id: 'yt-title', name: 'title', label: 'YouTube title', required: true, minlength: 3, maxlength: 100, value: String(r.title || '').slice(0, 100), help: 'Up to 100 characters.' })}
        ${renderField({ id: 'yt-description', name: 'description', label: 'YouTube description', type: 'textarea', rows: 4, maxlength: 5000, value: String(r.description || '').slice(0, 5000), help: 'Up to 5000 characters.' })}
        ${renderField({ id: 'yt-privacy', name: 'privacy', label: 'Privacy', type: 'select', required: true, value: 'private', options: [
          { value: 'private', label: 'Private — only the channel owner' },
          { value: 'unlisted', label: 'Unlisted — anyone with the link' },
          { value: 'public', label: 'Public — anyone on YouTube' },
        ], help: r.visibility === 'public' ? 'Public videos of public recordings also appear on the VIDYORA website.' : 'Public + recording visibility “Public” also shows it on the VIDYORA website.' })}
        <fieldset class="consent-list" id="yt-checklist">
          <legend>Before publishing, confirm all of these</legend>
          ${checks.map((c) => html`<label class="check consent-list__item"><input type="checkbox" name="${c.key}" id="yt-check-${c.key}" data-yt-check="${c.key}"> <span>${c.label}</span></label>`)}
        </fieldset>
        <p class="text-sm text-muted mb-0">Only publish what you are allowed to share. You can make the video private or delete it on YouTube at any time.</p>
      </form>`,
      footer: html`<button type="button" class="btn btn--ghost" data-paste id="yt-paste-instead">${icon('link', 16)} Paste YouTube link instead</button>
        <button type="button" class="btn btn--secondary" data-close>Cancel</button>
        <button type="submit" form="yt-publish-form" class="btn btn--primary" data-submit id="yt-publish-submit" disabled>${icon('send', 16)} Publish</button>`,
    });
    const form = m.el.querySelector('#yt-publish-form');
    const submit = m.el.querySelector('[data-submit]');
    const helpEl = form.querySelector('#yt-publish-help');
    const boxes = Array.from(form.querySelectorAll('[data-yt-check]'));
    const sync = () => { submit.disabled = !boxes.every((b) => b.checked); };
    boxes.forEach((b) => b.addEventListener('change', sync));
    sync();
    m.el.querySelector('[data-paste]').addEventListener('click', () => { m.close(null); pasteYoutube(r); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      helpEl.hidden = true;
      if (!boxes.every((b) => b.checked)) { submit.disabled = true; return; }
      if (!form.checkValidity()) {
        Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity()).forEach((el) => {
          el.setAttribute('aria-invalid', 'true');
          const w = el.closest('[data-field]');
          const eEl = w && w.querySelector('.field__error');
          if (eEl) eEl.textContent = el.validationMessage;
        });
        form.querySelector('[aria-invalid="true"]')?.focus();
        return;
      }
      const body = {
        title: form.elements.title.value.trim(),
        description: form.elements.description.value.trim(),
        privacy: form.elements.privacy.value,
        checklist: Object.fromEntries(boxes.map((b) => [b.dataset.ytCheck, b.checked])),
      };
      m.setBusy(true);
      try {
        await withBusy(submit, () => api.post(`/recordings/${r.id}/youtube`, body));
        m.setBusy(false);
        m.close(true);
        toast('Queued for YouTube. The status updates here automatically.');
        load();
      } catch (err) {
        m.setBusy(false);
        sync();
        showFormError(form, err);
        const msg = `${err && err.code ? err.code : ''} ${err && err.message ? err.message : ''}`;
        if ((err && (err.status === 409 || err.status === 400)) && /youtube|channel|connect/i.test(msg)) {
          setHtml(helpEl, html`<div class="alert alert--warning" id="yt-not-connected">${icon('alert', 18)}<div>${friendlyError(err)}
            ${canYoutube ? html` <a href="/portal/admin/youtube.html">Connect the YouTube channel</a>.` : ' Ask a super admin to connect the YouTube channel.'}</div></div>`);
          helpEl.hidden = false;
          const dup = form.querySelector('[data-form-alert]');
          if (dup) dup.hidden = true; // the help box already shows the message
        }
      }
    });
  }

  delegate(content, 'click', '[data-action]', (e, el) => {
    const r = rowsById.get(el.dataset.id);
    const a = el.dataset.action;
    if (a === 'upload') return uploadRecording();
    if (a === 'external') return addExternal();
    if (a === 'clear-class') { state.class_id = ''; el.closest('.alert')?.remove(); return reset(); }
    if (!r) return null;
    if (a === 'edit') return editRecording(r);
    if (a === 'delete') return deleteRecording(r);
    if (a === 'publish') return publishRecording(r);
    return null;
  });
  delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

  load();
  loadStorage();
}

