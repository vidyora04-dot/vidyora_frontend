// Attendance modal for a class (GET/PUT /classes/:id/attendance): roster with Present / Late / Absent
// segmented controls, "mark all", save. Used by the admin and teacher classes pages.
import { api } from '../../core/api.js';
import { openParticipation } from './participation.js';
import {
  html, setHtml, icon, openModal, inlineLoading, errorState, emptyState, toast, toastError, withBusy, fmtTime,
  fmtDate, badge,
} from '../../core/ui.js';

const STATUSES = [
  { value: 'present', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
];

export function openAttendance(cls, { onSaved } = {}) {
  let records = [];
  let dirty = false;
  const m = openModal({
    title: 'Attendance',
    description: `${cls.title} · ${fmtDate(cls.starts_at)} ${fmtTime(cls.starts_at)}`,
    size: 'lg',
    body: html`<div id="att-body">${inlineLoading(4)}</div>`,
    footer: html`<span class="text-sm text-muted" id="att-summary" aria-live="polite" style="margin-right:auto"></span>
      <button type="button" class="btn btn--ghost" data-participation>${icon('activity', 16)} Live participation</button>
      <button type="button" class="btn btn--secondary" data-close>Close</button>
      <button type="button" class="btn btn--primary" data-save disabled>${icon('save', 16)} Save attendance</button>`,
  });
  const body = m.el.querySelector('#att-body');
  const saveBtn = m.el.querySelector('[data-save]');
  const summary = m.el.querySelector('#att-summary');

  function updateSummary() {
    const c = { present: 0, late: 0, absent: 0, none: 0 };
    records.forEach((r) => { c[r.status || 'none'] += 1; });
    summary.textContent = records.length
      ? `${c.present} present · ${c.late} late · ${c.absent} absent${c.none ? ` · ${c.none} not marked` : ''}`
      : '';
    saveBtn.disabled = !records.length || !dirty;
  }

  function render() {
    if (!records.length) {
      setHtml(body, emptyState({ icon: 'users', title: 'No students in this batch', text: 'Enrol students in the batch to take attendance.', compact: true }));
      updateSummary();
      return;
    }
    setHtml(body, html`
      <div class="row row--between mb-4">
        <p class="text-sm text-muted mb-0">Students who joined from the portal are marked automatically. Your changes override that.</p>
        <div class="btn-group" role="group" aria-label="Mark everyone">
          <button type="button" class="btn btn--ghost btn--sm" data-all="present">${icon('checkAll', 15)} All present</button>
          <button type="button" class="btn btn--ghost btn--sm" data-all="absent">${icon('x', 15)} All absent</button>
        </div>
      </div>
      <ul class="roster">${records.map((r, i) => html`<li class="roster__item">
        <div class="roster__who"><div class="list__title">${r.name}</div>
          <div class="list__meta"><span>${r.email || ''}</span>${r.joined_at ? html`<span>${badge(`Joined ${fmtTime(r.joined_at)}`, 'teal')}</span>` : ''}</div></div>
        <div class="segmented" role="radiogroup" aria-label="Attendance for ${r.name}">
          ${STATUSES.map((s) => html`<label><input type="radio" name="att-${i}" value="${s.value}" data-idx="${i}" ${r.status === s.value ? html`checked` : ''}><span data-tone="${s.value}">${s.label}</span></label>`)}
        </div>
      </li>`)}</ul>`);
    updateSummary();
  }

  async function loadData() {
    setHtml(body, inlineLoading(4));
    try {
      const d = await api.get(`/classes/${cls.id}/attendance`);
      records = ((d && d.records) || []).map((r) => ({ ...r, status: r.status || null }));
      dirty = false;
      render();
    } catch (err) {
      setHtml(body, errorState(err, { compact: true }));
      body.querySelector('[data-retry]')?.addEventListener('click', loadData);
    }
  }

  body.addEventListener('change', (e) => {
    const el = e.target.closest('input[data-idx]');
    if (!el) return;
    records[Number(el.dataset.idx)].status = el.value;
    dirty = true;
    updateSummary();
  });
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-all]');
    if (!b) return;
    records.forEach((r) => { r.status = b.dataset.all; });
    dirty = true;
    render();
  });
  saveBtn.addEventListener('click', async () => {
    const marked = records.filter((r) => r.status);
    if (!marked.length) { toastError({ message: 'Mark at least one student first.' }); return; }
    try {
      await withBusy(saveBtn, () => api.put(`/classes/${cls.id}/attendance`, { records: marked.map((r) => ({ student_id: r.student_id, status: r.status })) }));
      dirty = false;
      updateSummary();
      toast('Attendance saved.');
      if (onSaved) onSaved();
    } catch (err) { toastError(err); }
  });

  // §36: who joined the live room, when, for how long (opens on top; the sheet stays open underneath).
  m.el.querySelector('[data-participation]').addEventListener('click', () => openParticipation(cls));

  loadData();
  return m;
}
