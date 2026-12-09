// Study materials manager shared by admin and teacher pages.
import { pageHeader } from '../../core/shell.js';
import { api, upload } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, formDialog, confirmDialog, toast, toastError,
  materialBadge, materialTypeLabel, MATERIAL_TYPES, fmtDate, fmtBytes, delegate, getQuery, setQuery, setSelectOptions, debounce, pick,
  openModal, renderField, formAlert, clearFormErrors, showFormError, serializeForm, withBusy,
} from '../../core/ui.js';
import {
  materialOpenUrl, materialDownloadUrl, hasFile, isDownloadable, validateUpload, inferType, UPLOAD_ACCEPT, UPLOAD_EXTENSIONS,
} from './material-links.js';
import { allCourses, coursesFromBatches, subjectsForCourse } from './lookups.js';

export function materialsPage({ user, content, area }) {
  const canManage = hasPermission(user, 'materials.manage');
  const q = getQuery();
  const state = { course_id: q.course_id || '', subject_id: q.subject_id || '', type: q.type || '', search: q.search || '', page: Number(q.page) || 1, limit: 20 };
  let courses = [];
  let rowsById = new Map();

  setHtml(content, html`
    ${pageHeader('Study materials', 'Notes, PPTs, worksheets, assignments, recordings and links shared with enrolled students.',
      canManage ? html`<button type="button" class="btn btn--secondary" data-action="create-link">${icon('link', 16)} Add link</button>
        <button type="button" class="btn btn--primary" data-action="create">${icon('upload', 16)} Upload file</button>` : '')}
    <div class="toolbar" role="search">
      <div class="field field--grow"><label for="m-search">Search</label>
        <div class="input-icon">${icon('search', 16)}<input id="m-search" class="input" type="search" placeholder="Title" value="${state.search}"></div></div>
      <div class="field"><label for="m-course">Course</label><select id="m-course" class="select"><option value="">All courses</option></select></div>
      <div class="field"><label for="m-subject">Subject</label><select id="m-subject" class="select" disabled><option value="">All subjects</option></select></div>
      <div class="field"><label for="m-type">Type</label><select id="m-type" class="select"><option value="">All types</option>
        ${MATERIAL_TYPES.map((t) => html`<option value="${t}">${materialTypeLabel(t)}</option>`)}</select></div>
    </div>
    <section class="card" id="list" aria-live="polite"></section>`);

  const list = content.querySelector('#list');
  const courseSel = content.querySelector('#m-course');
  const subjSel = content.querySelector('#m-subject');
  const typeSel = content.querySelector('#m-type');
  typeSel.value = state.type;

  async function fillSubjects() {
    if (!state.course_id) { setSelectOptions(subjSel, [], { placeholder: 'All subjects' }); subjSel.disabled = true; return; }
    const subjects = await subjectsForCourse(state.course_id);
    setSelectOptions(subjSel, subjects.map((s) => ({ value: s.id, label: s.name })), { placeholder: 'All subjects', value: state.subject_id });
    subjSel.disabled = !subjects.length;
  }

  content.querySelector('#m-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));
  courseSel.addEventListener('change', async (e) => { state.course_id = e.target.value; state.subject_id = ''; state.page = 1; await fillSubjects(); load(); });
  subjSel.addEventListener('change', (e) => { state.subject_id = e.target.value; state.page = 1; load(); });
  typeSel.addEventListener('change', (e) => { state.type = e.target.value; state.page = 1; load(); });

  async function fetchMaterials() {
    if (!courses.length) {
      courses = await (area === 'teacher' ? coursesFromBatches() : allCourses()).catch(() => []);
      setSelectOptions(courseSel, courses.map((c) => ({ value: c.id, label: c.title })), { placeholder: 'All courses', value: state.course_id });
      await fillSubjects();
    }
    const res = await api.list('/materials', { course_id: state.course_id, subject_id: state.subject_id, type: state.type, search: state.search, page: state.page, limit: state.limit });
    let items = res.items;
    if (state.type) items = items.filter((m) => m.type === state.type);
    if (state.search) { const s = state.search.toLowerCase(); items = items.filter((m) => `${m.title} ${m.description || ''}`.toLowerCase().includes(s)); }
    return { items, meta: res.meta };
  }

  const courseTitle = (m) => pick(m, 'course_title') || courses.find((c) => String(c.id) === String(m.course_id))?.title || '—';

  function load() {
    setQuery({ course_id: state.course_id, subject_id: state.subject_id, type: state.type, search: state.search, page: state.page > 1 ? state.page : '' });
    return withStates(list, fetchMaterials, ({ items, meta }) => {
      rowsById = new Map(items.map((m) => [String(m.id), m]));
      const columns = [
        { label: 'Title', render: (m) => {
          const url = materialOpenUrl(m);
          return html`<div class="cell-title">${url ? html`<a href="${url}" target="_blank" rel="noopener noreferrer">${m.title} ${icon('external', 13)}<span class="sr-only"> (opens in new tab)</span></a>` : m.title}</div>
            ${m.description ? html`<div class="cell-sub">${m.description}</div>` : ''}
            ${hasFile(m) ? html`<div class="cell-sub">${icon('file', 12)} ${pick(m, 'file_name') || 'Uploaded file'}${m.file_size ? ` · ${fmtBytes(m.file_size)}` : ''}${!isDownloadable(m) ? ' · view only for students' : ''}</div>` : ''}`;
        } },
        { label: 'Type', render: (m) => materialBadge(m.type) },
        { label: 'Course', render: (m) => courseTitle(m) },
        { label: 'Subject', render: (m) => pick(m, 'subject_name') || html`<span class="text-muted">General</span>` },
        { label: 'Added', render: (m) => html`<span class="nowrap">${fmtDate(m.created_at)}</span>${pick(m, 'created_by_name', 'author_name') ? html`<div class="cell-sub">by ${pick(m, 'created_by_name', 'author_name')}</div>` : ''}` },
        { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (m) => {
          const dl = materialDownloadUrl(m);
          return html`<div class="btn-group">
            ${dl ? html`<a class="btn btn--ghost btn--sm" href="${dl}" download>${icon('download', 15)} Download<span class="sr-only"> ${m.title}</span></a>` : ''}
            ${canManage ? html`<button type="button" class="btn btn--danger-ghost btn--sm" data-action="delete" data-id="${m.id}" aria-label="Delete ${m.title}">${icon('trash', 15)} Delete</button>` : ''}
          </div>`;
        } },
      ];
      setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Study materials',
        empty: { icon: 'file', title: 'No materials found', text: state.course_id || state.type || state.search ? 'Try clearing the filters.' : (canManage ? 'Add notes, worksheets or links for your students.' : '') } })}${renderPagination(meta)}`);
    });
  }

  async function ensureCourses() {
    try { if (!courses.length) courses = await (area === 'teacher' ? coursesFromBatches() : allCourses()); } catch (err) { toastError(err); return false; }
    if (!courses.length) { toastError({ message: area === 'teacher' ? 'You need an assigned batch before adding materials.' : 'Create a course first.' }); return false; }
    return true;
  }

  function wireSubjects(form) {
    const cSel = form.elements.course_id;
    const sSel = form.elements.subject_id;
    const fill = async () => {
      sSel.disabled = true;
      const subjects = cSel.value ? await subjectsForCourse(cSel.value) : [];
      setSelectOptions(sSel, subjects.map((x) => ({ value: x.id, label: x.name })), { placeholder: subjects.length ? 'General / none' : 'No subjects', value: state.subject_id });
      sSel.disabled = !subjects.length;
    };
    cSel.addEventListener('change', fill);
    fill();
  }

  /** Upload a file: drag & drop or browse, client-side checks (25 MB, allowed types), XHR progress, cancel. */
  async function uploadMaterial() {
    if (!await ensureCourses()) return;
    const fields = [
      { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true, placeholder: 'e.g. Chapter 4 — Chemical Bonding notes' },
      { name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, placeholder: 'Select course', value: state.course_id, options: courses.map((c) => ({ value: c.id, label: c.title })) },
      { name: 'subject_id', label: 'Subject', type: 'select', numeric: true, placeholder: 'General / none', options: [] },
      { name: 'type', label: 'Type', type: 'select', placeholder: 'Automatic (from file type)', options: MATERIAL_TYPES.filter((t) => t !== 'link').map((t) => ({ value: t, label: materialTypeLabel(t) })), help: 'PDF → PDF, PPT → PPT, MP4 → Recording, others → Worksheet.' },
      { name: 'is_downloadable', label: 'Students can download this file', type: 'checkbox', value: true, help: 'When off, students can only view it in the browser.' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, maxlength: 1000, full: true },
    ];
    let file = null;
    let controller = null;
    const m = openModal({
      title: 'Upload study material',
      description: 'Students enrolled in the course will see it in their materials and get a notification.',
      size: 'lg',
      body: html`<form class="form" id="up-form" novalidate>${formAlert()}
        <div class="field" data-field="file">
          <span class="label" id="up-file-label">File<span class="req" aria-hidden="true">*</span></span>
          <label class="dropzone" id="up-drop">
            ${icon('upload', 28)}
            <span><strong>Drag & drop a file here</strong> or <span style="color:var(--c-teal-700);text-decoration:underline">browse</span></span>
            <span class="text-xs">Max 25 MB · ${UPLOAD_EXTENSIONS.join(', ')}</span>
            <input type="file" id="up-file" name="file" accept="${UPLOAD_ACCEPT}" class="sr-only" aria-labelledby="up-file-label" aria-describedby="up-file-info up-file-err">
          </label>
          <div id="up-file-info" class="dropzone__file" aria-live="polite"></div>
          <span class="field__error" id="up-file-err" aria-live="polite"></span>
        </div>
        <div class="form-grid">${fields.map(renderField)}</div>
        <div id="up-progress" hidden>
          <div class="row row--between text-sm"><span id="up-progress-label">Uploading…</span><span id="up-progress-pct">0%</span></div>
          <div class="progress mt-0" role="progressbar" aria-labelledby="up-progress-label" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="progress__fill"></div></div>
        </div>
      </form>`,
      footer: html`<button type="button" class="btn btn--secondary" data-cancel>Cancel</button>
        <button type="submit" form="up-form" class="btn btn--primary" data-submit>${icon('upload', 16)} Upload</button>`,
      onClose: () => { if (controller) controller.abort(); },
    });
    const form = m.el.querySelector('#up-form');
    const input = form.querySelector('#up-file');
    const drop = form.querySelector('#up-drop');
    const info = form.querySelector('#up-file-info');
    const err = form.querySelector('#up-file-err');
    const prog = form.querySelector('#up-progress');
    const bar = prog.querySelector('.progress');
    wireSubjects(form);

    function setFile(f) {
      file = f || null;
      err.textContent = '';
      input.removeAttribute('aria-invalid');
      if (!file) { setHtml(info, ''); return; }
      const problem = validateUpload(file);
      setHtml(info, html`${icon('file', 16)} ${file.name} <span class="text-muted text-sm">(${fmtBytes(file.size)})</span>`);
      if (problem) { err.textContent = problem; input.setAttribute('aria-invalid', 'true'); }
      if (!form.elements.title.value.trim()) form.elements.title.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 150);
    }
    input.addEventListener('change', () => setFile(input.files[0]));
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
    drop.addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) setFile(f); });

    m.el.querySelector('[data-cancel]').addEventListener('click', () => {
      if (controller) { controller.abort(); return; }
      m.close(null);
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      const problem = validateUpload(file);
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
      if (bad) { (form.querySelector('[aria-invalid="true"]') || drop).focus(); return; }
      const v = serializeForm(form, fields);
      const fd = new FormData();
      fd.append('course_id', String(v.course_id));
      if (v.subject_id) fd.append('subject_id', String(v.subject_id));
      fd.append('title', v.title);
      if (v.description) fd.append('description', v.description);
      fd.append('type', v.type || inferType(file.name));
      fd.append('is_downloadable', v.is_downloadable ? '1' : '0');
      fd.append('file', file, file.name);

      controller = new AbortController();
      prog.hidden = false;
      const fill = prog.querySelector('.progress__fill');
      const pctEl = prog.querySelector('#up-progress-pct');
      const setPct = (f) => {
        const p = Math.round(f * 100);
        fill.style.width = `${p}%`;
        pctEl.textContent = `${p}%`;
        bar.setAttribute('aria-valuenow', String(p));
        if (p >= 100) prog.querySelector('#up-progress-label').textContent = 'Processing…';
      };
      setPct(0);
      m.el.querySelector('[data-cancel]').textContent = 'Cancel upload';
      m.setBusy(true);
      try {
        await withBusy(m.el.querySelector('[data-submit]'), () => upload('/materials/upload', fd, { onProgress: setPct, signal: controller.signal }));
        controller = null;
        m.setBusy(false);
        m.close(true);
        toast('File uploaded. Students can now open it.');
        load();
      } catch (ex) {
        controller = null;
        m.setBusy(false);
        prog.hidden = true;
        m.el.querySelector('[data-cancel]').textContent = 'Cancel';
        if (ex && ex.name === 'AbortError') { toast('Upload cancelled.', 'info'); return; }
        showFormError(form, ex);
      }
    });
  }

  async function addMaterial() {
    if (!await ensureCourses()) return;
    const saved = await formDialog({
      title: 'Add a link',
      description: 'Share a link (YouTube, Google Drive, a website…) with students enrolled in the course.',
      size: 'lg',
      fields: [
        { name: 'title', label: 'Title', required: true, minlength: 3, maxlength: 150, full: true, placeholder: 'e.g. Chapter 4 — Chemical Bonding notes' },
        { name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, placeholder: 'Select course', value: state.course_id, options: courses.map((c) => ({ value: c.id, label: c.title })) },
        { name: 'subject_id', label: 'Subject', type: 'select', numeric: true, placeholder: 'General / none', options: [] },
        { name: 'type', label: 'Type', type: 'select', required: true, value: state.type || 'link', options: MATERIAL_TYPES.map((t) => ({ value: t, label: materialTypeLabel(t) })) },
        { name: 'url', label: 'Link (URL)', type: 'url', required: true, placeholder: 'https://drive.example.com/…', help: 'A shareable link to the file, video or page.' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 3, maxlength: 1000, full: true },
      ],
      submitText: 'Add material',
      onOpen: ({ form }) => wireSubjects(form),
      onSubmit: (v) => api.post('/materials', v),
    });
    if (saved) { toast('Link added.'); load(); }
  }

  async function deleteMaterial(m) {
    if (!await confirmDialog({ title: `Delete “${m.title}”?`, message: hasFile(m) ? 'Students will no longer see this material, and the uploaded file is deleted.' : 'Students will no longer see this material.', confirmText: 'Delete', danger: true })) return;
    try { await api.del(`/materials/${m.id}`); toast('Material deleted.'); load(); } catch (err) { toastError(err); }
  }

  delegate(content, 'click', '[data-action]', (e, el) => {
    const m = rowsById.get(el.dataset.id);
    if (el.dataset.action === 'create') return uploadMaterial();
    if (el.dataset.action === 'create-link') return addMaterial();
    if (el.dataset.action === 'delete' && m) return deleteMaterial(m);
    return null;
  });
  delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

  load();
}
