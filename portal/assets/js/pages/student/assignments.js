// Student assignments: tabs by state, due countdown, submit / resubmit (text + file with drag & drop + progress),
// marks and teacher feedback once graded (or returned for rework).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, upload } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, emptyState, renderTabs, bindTabs, badge, fmtDateTime, fmtScore,
  fmtBytes, getQuery, setQuery, toast, openModal, formAlert, renderField, clearFormErrors, showFormError,
  withBusy, delegate, pick, meter,
} from '../../core/ui.js';
import { filePicker, wireFilePicker, fileLink } from '../shared/filepick.js';
import { dueLabel, SUBMISSION_EXTS, MAX_FILE } from '../shared/assignments.js';

const { content } = await bootPage({ area: 'student', page: 'assignments', permission: 'assignments.submit', title: 'Assignments' });

const TABS = [
  { value: 'todo', label: 'To do', match: (a) => ['pending', 'returned'].includes(a.state) || (a.state === 'overdue' && a.can_submit) },
  { value: 'submitted', label: 'Submitted', match: (a) => a.state === 'submitted' },
  { value: 'graded', label: 'Graded', match: (a) => a.state === 'graded' },
  { value: 'missed', label: 'Missed', match: (a) => a.state === 'overdue' && !a.can_submit },
  { value: 'all', label: 'All', match: () => true },
];
const STATE = {
  pending: { label: 'To do', tone: 'info' },
  overdue: { label: 'Overdue', tone: 'danger' },
  submitted: { label: 'Submitted', tone: 'teal' },
  graded: { label: 'Graded', tone: 'success' },
  returned: { label: 'Returned — please resubmit', tone: 'warning' },
};
const q = getQuery();
let tab = TABS.some((t) => t.value === q.tab) ? q.tab : 'todo';
let items = [];

setHtml(content, html`${pageHeader('Assignments', 'Written work from your teachers. Submit before the due time (IST) — you can resubmit until it is graded.')}
  <div id="tabs"></div>
  <div id="list" aria-live="polite"></div>`);
const list = content.querySelector('#list');
const tabsEl = content.querySelector('#tabs');
bindTabs(tabsEl, (v) => { tab = v; setQuery({ tab: v === 'todo' ? '' : v }); renderList(); });

function stateBadge(a) {
  const s = STATE[a.state] || { label: a.state, tone: '' };
  return html`<span class="badge badge--${s.tone}">${s.label}</span>`;
}

function card(a) {
  const sub = a.submission;
  const max = Number(a.max_marks) || 0;
  const hasMarks = sub && sub.marks !== null && sub.marks !== undefined;
  const done = ['submitted', 'graded'].includes(a.state);
  const action = a.can_submit
    ? html`<button type="button" class="btn ${sub ? 'btn--secondary' : 'btn--primary'} btn--sm" data-submit-id="${a.id}">${icon('upload', 15)} ${sub ? 'Resubmit' : 'Submit'}<span class="sr-only"> ${a.title}</span></button>`
    : '';
  return html`<article class="card assignment-card" id="as-${a.id}">
    <div class="assignment-card__head">
      <div style="min-width:0">
        <h2 class="assignment-card__title">${a.title}</h2>
        <div class="list__meta">${[pick(a, 'course_title'), pick(a, 'subject_name'), `${fmtScore(max)} marks`].filter(Boolean).map((m) => html`<span>${m}</span>`)}</div>
      </div>
      <div class="assignment-card__status">${stateBadge(a)}${sub && sub.is_late ? badge('Late', 'danger') : ''}</div>
    </div>
    <div class="assignment-card__due">
      <span class="nowrap">${icon('calendar', 14)} ${fmtDateTime(a.due_at)} IST</span>
      ${a.status === 'closed' && !done ? html`<span class="text-muted">Closed</span>` : dueLabel(a.due_at, { done })}
      ${!a.allow_late && a.state === 'pending' ? html`<span class="text-xs text-muted">No late submissions</span>` : ''}
    </div>
    ${a.instructions ? html`<details class="assignment-card__instr" ${a.state === 'pending' || a.state === 'returned' ? 'open' : ''}><summary>Instructions</summary><p class="pre-wrap">${a.instructions}</p></details>` : ''}
    ${a.has_attachment ? html`<div class="mt-2">${fileLink(a.attachment_url, { name: a.attachment_name || 'Assignment file', mime: a.attachment_mime, thumb: false })}</div>` : ''}
    ${sub ? html`<div class="assignment-card__mine">
      <div class="text-sm"><strong>Your submission</strong> · ${fmtDateTime(sub.submitted_at)}</div>
      ${sub.text_answer ? html`<p class="pre-wrap text-sm mb-0 clamp-4">${sub.text_answer}</p>` : ''}
      ${sub.has_file ? html`<div class="mt-2">${fileLink(sub.file_url, { name: sub.file_name || 'Your file', mime: sub.file_mime, label: `${sub.file_name || 'Your file'}${sub.file_size ? ` (${fmtBytes(sub.file_size)})` : ''}` })}</div>` : ''}
    </div>` : ''}
    ${hasMarks || (sub && sub.feedback) ? html`<div class="assignment-card__grade" role="group" aria-label="Marks and feedback">
      ${hasMarks ? html`<div class="row row--between"><span class="score"><strong>${fmtScore(sub.marks)}</strong> / ${fmtScore(max)}</span>${max ? meter((Number(sub.marks) / max) * 100, { label: 'Score' }) : ''}</div>` : ''}
      ${sub.feedback ? html`<div class="doubt__a mt-2"><span class="doubt__a-label">${icon('user', 13)} Teacher’s feedback${sub.graded_by_name ? ` — ${sub.graded_by_name}` : ''}</span><span class="pre-wrap">${sub.feedback}</span></div>` : ''}
    </div>` : ''}
    ${action ? html`<div class="assignment-card__foot">${action}</div>` : ''}
  </article>`;
}

function renderTabsBar() {
  setHtml(tabsEl, renderTabs(TABS.map((t) => ({ value: t.value, label: t.label, count: items.filter(t.match).length })), tab, 'Filter assignments'));
}

function renderList() {
  const t = TABS.find((x) => x.value === tab) || TABS[0];
  const rows = items.filter(t.match);
  if (tab === 'todo') rows.sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  if (!rows.length) {
    const msg = {
      todo: ['Nothing to do right now', 'New assignments from your teachers appear here.'],
      submitted: ['Nothing waiting for grading', 'Submitted work appears here until your teacher grades it.'],
      graded: ['No graded work yet', 'Marks and feedback appear here.'],
      missed: ['No missed assignments', 'Great — keep it up!'],
      all: ['No assignments yet', 'When your teachers publish assignments, they appear here.'],
    }[tab];
    setHtml(list, html`<div class="card">${emptyState({ icon: 'assignment', title: msg[0], text: msg[1] })}</div>`);
    return;
  }
  setHtml(list, html`<div class="assignment-list">${rows.map(card)}</div>`);
}

function load() {
  return withStates(list, async () => {
    const d = await api.get('/student/assignments');
    return Array.isArray(d) ? d : (d && d.items) || [];
  }, (rows) => {
    items = rows;
    renderTabsBar();
    renderList();
  }, { skeleton: loadingState({ rows: 4 }) });
}

function submitDialog(a) {
  const sub = a.submission;
  let controller = null;
  const m = openModal({
    title: sub ? `Resubmit — ${a.title}` : `Submit — ${a.title}`,
    description: `Due ${fmtDateTime(a.due_at)} IST${Date.parse(a.due_at) < Date.now() ? ' · this will be marked late' : ''}`,
    size: 'lg',
    body: html`<form class="form" id="sub-form" novalidate>${formAlert()}
      ${sub ? html`<div class="alert alert--info">${icon('info', 18)}<div>Resubmitting <strong>replaces</strong> your previous answer${sub.has_file ? ' and file — attach the file again if you still want it included' : ''}.</div></div>` : ''}
      ${renderField({ name: 'text_answer', label: 'Your answer', type: 'textarea', rows: 8, maxlength: 20000, full: true, value: sub ? (sub.text_answer || '') : '',
        placeholder: 'Type your answer here, or attach a file below (photo of handwritten work, PDF or Word document).', help: 'Write an answer, attach a file, or both.' })}
      ${filePicker({ name: 'file', label: 'Attach a file (optional)', exts: SUBMISSION_EXTS, maxBytes: MAX_FILE, hint: 'photos of handwritten pages work too' })}
    </form>`,
    footer: html`<button type="button" class="btn btn--secondary" data-cancel>Cancel</button>
      <button type="submit" form="sub-form" class="btn btn--primary" data-submit>${icon('send', 16)} ${sub ? 'Resubmit' : 'Submit'}</button>`,
    onClose: () => { if (controller) controller.abort(); },
  });
  const form = m.el.querySelector('#sub-form');
  const picker = wireFilePicker(form.querySelector('[data-filepick="file"]'), { exts: SUBMISSION_EXTS, maxBytes: MAX_FILE });
  m.el.querySelector('[data-cancel]').addEventListener('click', () => { if (controller) controller.abort(); else m.close(null); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormErrors(form);
    const text = form.elements.text_answer.value.trim();
    if (picker.validate()) return;
    if (!text && !picker.file) {
      showFormError(form, { message: 'Write an answer or attach a file.', details: [{ field: 'text_answer', message: 'Write an answer or attach a file.' }] });
      return;
    }
    const fd = new FormData();
    if (text) fd.append('text_answer', text);
    if (picker.file) fd.append('file', picker.file, picker.file.name);
    controller = new AbortController();
    if (picker.file) picker.setProgress(0);
    m.setBusy(true);
    try {
      await withBusy(m.el.querySelector('[data-submit]'), () => upload(`/student/assignments/${a.id}/submit`, fd, { onProgress: picker.file ? (f) => picker.setProgress(f) : null, signal: controller.signal }));
      controller = null;
      m.setBusy(false);
      m.close(true);
      toast(sub ? 'Resubmitted. Your teacher has been notified.' : 'Submitted. Your teacher has been notified.');
      tab = 'submitted';
      setQuery({ tab });
      load();
    } catch (ex) {
      controller = null;
      m.setBusy(false);
      picker.setProgress(null);
      if (ex && ex.name === 'AbortError') { toast('Upload cancelled.', 'info'); return; }
      showFormError(form, ex);
    }
  });
}

delegate(content, 'click', '[data-submit-id]', (e, el) => {
  const a = items.find((x) => String(x.id) === el.dataset.submitId);
  if (a) submitDialog(a);
});

load().then(() => {
  const target = q.id && document.getElementById(`as-${q.id}`);
  if (target) target.scrollIntoView({ block: 'start' });
});
// Keep the "due in …" countdowns fresh.
setInterval(() => { if (items.length && !document.body.classList.contains('has-modal')) renderList(); }, 60e3);

