// Student materials: search + filters by course/subject/type, open link.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, withStates, loadingState, icon, emptyState, materialBadge, materialTypeLabel, MATERIAL_TYPES,
  fmtDate, fmtBytes, debounce, getQuery, setQuery, setSelectOptions, pick,
} from '../../core/ui.js';
import { materialOpenUrl, materialDownloadUrl, hasFile, isDownloadable, isInline } from '../shared/material-links.js';
import { enrolledCourses, subjectsFor } from './common.js';

const { content } = await bootPage({ area: 'student', page: 'materials', permission: 'student.self', title: 'Study materials' });
const q = getQuery();
const state = { course_id: q.course_id || '', subject_id: q.subject_id || '', type: q.type || '', search: q.search || '' };
let courses = [];

setHtml(content, html`${pageHeader('Study materials', 'Notes, PPTs, worksheets, assignments and recordings from your courses.')}
  <div class="toolbar" role="search">
    <div class="field field--grow"><label for="sm-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="sm-search" class="input" type="search" placeholder="Search by title" value="${state.search}"></div></div>
    <div class="field"><label for="sm-course">Course</label><select id="sm-course" class="select"><option value="">All my courses</option></select></div>
    <div class="field"><label for="sm-subject">Subject</label><select id="sm-subject" class="select" disabled><option value="">All subjects</option></select></div>
    <div class="field"><label for="sm-type">Type</label><select id="sm-type" class="select"><option value="">All types</option>
      ${MATERIAL_TYPES.map((t) => html`<option value="${t}">${materialTypeLabel(t)}</option>`)}</select></div>
  </div>
  <div id="list" aria-live="polite"></div>`);

const list = content.querySelector('#list');
const courseSel = content.querySelector('#sm-course');
const subjSel = content.querySelector('#sm-subject');
content.querySelector('#sm-type').value = state.type;

async function fillSubjects() {
  const c = courses.find((x) => String(x.id) === String(state.course_id));
  const subjects = c ? await subjectsFor(c) : [];
  setSelectOptions(subjSel, subjects.map((s) => ({ value: s.id, label: s.name })), { placeholder: 'All subjects', value: state.subject_id });
  subjSel.disabled = !subjects.length;
}

content.querySelector('#sm-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); load(); }, 300));
courseSel.addEventListener('change', async (e) => { state.course_id = e.target.value; state.subject_id = ''; await fillSubjects(); load(); });
subjSel.addEventListener('change', (e) => { state.subject_id = e.target.value; load(); });
content.querySelector('#sm-type').addEventListener('change', (e) => { state.type = e.target.value; load(); });

function load() {
  setQuery(state);
  return withStates(list, async () => {
    if (!courses.length) {
      courses = await enrolledCourses().catch(() => []);
      setSelectOptions(courseSel, courses.map((c) => ({ value: c.id, label: c.title })), { placeholder: 'All my courses', value: state.course_id });
      await fillSubjects();
    }
    const d = await api.get('/student/materials', { ...state, limit: 100 });
    let items = Array.isArray(d) ? d : (d && d.items) || [];
    if (state.type) items = items.filter((m) => m.type === state.type);
    return items;
  }, (items) => {
    if (!items.length) {
      setHtml(list, html`<div class="card">${emptyState({ icon: 'file', title: 'No materials found',
        text: state.search || state.course_id || state.type ? 'Try clearing the filters.' : 'Your teachers haven’t shared materials yet.' })}</div>`);
      return;
    }
    setHtml(list, html`<div class="grid grid-auto">${items.map((m) => {
      const inline = isInline(m);
      // Office files can't be viewed in the browser: the plain file URL downloads them.
      const url = inline ? materialOpenUrl(m) : '';
      const dl = !inline ? materialOpenUrl(m) : (isDownloadable(m) ? materialDownloadUrl(m) : '');
      return html`<article class="card card--pad" style="display:flex;flex-direction:column;gap:8px">
        <div class="row row--between">${materialBadge(m.type)}<span class="text-xs text-muted">${fmtDate(m.created_at)}</span></div>
        <h2 style="font-size:1rem;margin:0">${m.title}</h2>
        <div class="text-sm text-muted">${pick(m, 'course_title') || ''}${pick(m, 'subject_name') ? ` · ${m.subject_name}` : ''}</div>
        ${m.description ? html`<p class="text-sm mb-0">${m.description}</p>` : ''}
        ${hasFile(m) ? html`<div class="text-xs text-muted">${icon('file', 13)} ${pick(m, 'file_name') || 'File'}${m.file_size ? ` · ${fmtBytes(m.file_size)}` : ''}${!isDownloadable(m) ? ' · View only' : ''}</div>` : ''}
        <div class="btn-group" style="margin-top:auto;padding-top:8px">${url
          ? html`<a class="btn btn--primary btn--sm" href="${url}" target="_blank" rel="noopener noreferrer">${icon(hasFile(m) ? 'eye' : 'external', 15)} Open<span class="sr-only"> ${m.title} (new tab)</span></a>`
          : !dl ? html`<span class="text-xs text-muted">Link unavailable</span>` : ''}
          ${dl ? html`<a class="btn btn--secondary btn--sm" href="${dl}" download>${icon('download', 15)} Download<span class="sr-only"> ${m.title}</span></a>` : ''}</div>
      </article>`;
    })}</div>`);
  }, { skeleton: loadingState({ rows: 4 }) });
}
load();
