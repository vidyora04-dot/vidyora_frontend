// §39.5 Course progress (staff): pick a batch → each active student's curriculum progress (overall + per module),
// last activity (IST) and a CSV export. Teachers see only their own batches (the API enforces it). No emails shown.
import { pageHeader } from '../../core/shell.js';
import { api, apiUrl, fetchAll } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, emptyState, errorState, meter, fmtNumber, fmtPercent, fmtDateTime, fmtRelative,
  getQuery, setQuery, loadingState, inlineLoading,
} from '../../core/ui.js';
import { statTile } from './render.js';

export function courseProgressPage({ content, area }) {
  const q = getQuery();
  let batchId = /^\d+$/.test(q.batch || '') ? q.batch : '';

  setHtml(content, html`
    ${pageHeader('Course progress', area === 'teacher' ? 'How far the students in your batches are through the course curriculum.' : 'Curriculum progress of every student in a batch.',
      html`<a class="btn btn--secondary" id="cp-export" href="#" download hidden>${icon('download', 16)} Export CSV</a>`)}
    <div class="toolbar">
      <div class="field field--grow"><label for="cp-batch">Batch</label>
        <select id="cp-batch" class="select" disabled><option value="">Loading batches…</option></select></div>
    </div>
    <div id="cp-body" aria-live="polite"></div>`);

  const sel = content.querySelector('#cp-batch');
  const body = content.querySelector('#cp-body');
  const exportLink = content.querySelector('#cp-export');

  async function loadBatches() {
    setHtml(body, inlineLoading(3));
    let batches;
    try {
      batches = await fetchAll('/batches');
    } catch (err) {
      if (err && err.status === 401) return;
      setHtml(body, errorState(err));
      body.querySelector('[data-retry]')?.addEventListener('click', loadBatches, { once: true });
      return;
    }
    const sorted = [...batches].sort((a, b) => String(a.course_title || '').localeCompare(String(b.course_title || '')) || String(a.name).localeCompare(String(b.name)));
    setHtml(sel, html`<option value="">Select a batch</option>${sorted.map((b) => html`<option value="${b.id}">${b.name}${b.course_title ? ` — ${b.course_title}` : ''}${b.status && b.status !== 'active' ? ` (${b.status})` : ''}</option>`)}`);
    sel.disabled = false;
    if (!sorted.length) {
      setHtml(body, html`<div class="card">${emptyState({ icon: 'layers', title: 'No batches yet', text: area === 'teacher' ? 'Batches you teach appear here.' : 'Create a batch to follow its progress.' })}</div>`);
      return;
    }
    if (batchId && sorted.some((b) => String(b.id) === batchId)) sel.value = batchId;
    else if (sorted.length === 1) sel.value = String(sorted[0].id);
    batchId = sel.value;
    load();
  }

  sel.addEventListener('change', () => { batchId = sel.value; load(); });

  function load() {
    setQuery({ batch: batchId });
    if (!batchId) {
      exportLink.hidden = true;
      setHtml(body, html`<div class="card">${emptyState({ icon: 'trending', title: 'Choose a batch', text: 'Pick a batch to see each student’s progress through the course.' })}</div>`);
      return undefined;
    }
    exportLink.href = apiUrl('/exports/curriculum-progress.csv', { batch_id: batchId });
    exportLink.hidden = false;
    return withStates(body, () => api.get(`/batches/${batchId}/curriculum-progress`), render, { skeleton: loadingState({ tiles: 3, rows: 4 }) });
  }

  function render(d) {
    const modules = (d && d.modules) || [];
    const students = (d && d.students) || [];
    const total = Number(d && d.total_lessons) || 0;
    const avg = students.length ? students.reduce((s, x) => s + (Number(x.percent) || 0), 0) / students.length : null;
    const done = students.filter((s) => total && Number(s.completed) >= total).length;
    const b = (d && d.batch) || {};
    setHtml(body, html`
      <p class="text-sm text-muted mt-0">${b.course_title ? html`Course: <strong>${b.course_title}</strong> · ` : ''}${fmtNumber(modules.length)} modules · ${fmtNumber(total)} published lessons</p>
      <div class="stats" id="cp-summary">
        ${statTile({ label: 'Students', value: fmtNumber(students.length), icon: 'users', tone: 'navy' })}
        ${statTile({ label: 'Average progress', value: avg === null ? '—' : fmtPercent(avg), icon: 'trending', tone: 'info' })}
        ${statTile({ label: 'Completed the course', value: fmtNumber(done), icon: 'award', tone: 'success' })}
      </div>
      <section class="card">
        ${!students.length ? emptyState({ icon: 'users', title: 'No active students', text: 'Students enrolled in this batch appear here.', compact: true })
          : html`${!total ? html`<div class="alert alert--info" style="margin:var(--sp-4)">${icon('info', 18)}<div>This course has no published lessons yet — progress appears once lessons are published.</div></div>` : ''}<div class="table-wrap"><table class="table table--stack cp-table" id="cp-table">
              <caption class="sr-only">Curriculum progress of the students in ${b.name || 'this batch'}</caption>
              <thead><tr><th scope="col">Student</th><th scope="col">Progress</th><th scope="col">Lessons</th>
                ${modules.map((m, i) => html`<th scope="col" title="${m.title}">M${i + 1}<span class="sr-only">: ${m.title}</span></th>`)}
                <th scope="col">Last activity</th></tr></thead>
              <tbody>${[...students].sort((x, y) => (Number(y.percent) || 0) - (Number(x.percent) || 0) || String(x.name).localeCompare(String(y.name))).map((s) => {
                const byMod = new Map((s.modules || []).map((x) => [String(x.module_id), x]));
                return html`<tr data-student-id="${s.student_id}">
                  <td data-label="Student"><div class="cell-title">${s.name}</div></td>
                  <td data-label="Progress">${meter(s.percent, { label: `Progress of ${s.name}` })}</td>
                  <td data-label="Lessons" class="nowrap">${fmtNumber(s.completed)} / ${fmtNumber(total)}</td>
                  ${modules.map((m, i) => { const x = byMod.get(String(m.id)); return html`<td data-label="M${i + 1} · ${m.title}">${x ? fmtPercent(x.percent) : '—'}</td>`; })}
                  <td data-label="Last activity" class="nowrap">${s.last_activity_at ? html`${fmtDateTime(s.last_activity_at)}<div class="cell-sub">${fmtRelative(s.last_activity_at)}</div>` : html`<span class="text-muted">Not started</span>`}</td>
                </tr>`;
              })}</tbody></table></div>`}
      </section>
      ${modules.length ? html`<div class="divider-label">Modules</div>
        <ol class="cp-modules" style="padding-left:1.2em;display:block">${modules.map((m) => html`<li>${m.title} <span class="text-muted">(${fmtNumber(m.lesson_count)} lessons)</span></li>`)}</ol>` : ''}`);
  }

  loadBatches();
}
