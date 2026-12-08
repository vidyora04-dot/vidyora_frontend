// Assignment detail (admin + teacher): details, submissions table (pending / submitted / late / graded / returned),
// view the text answer + open the file, grade modal (marks, feedback, graded|returned), CSV export.
import { pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTable, renderTabs, bindTabs, emptyState, toast, badge,
  fmtDateTime, fmtNumber, fmtScore, fmtBytes, delegate, getQuery, formDialog, pick,
} from '../../core/ui.js';
import { statTile } from './render.js';
import { fileLink } from './filepick.js';
import {
  assignmentStatusBadge, dueLabel, editAssignment, publishAssignment, closeAssignment, gradesCsvUrl, canExportGrades,
} from './assignments.js';

const SUB_STATUS = {
  pending: { label: 'Not submitted', tone: '' },
  submitted: { label: 'Submitted', tone: 'info' },
  graded: { label: 'Graded', tone: 'success' },
  returned: { label: 'Returned for rework', tone: 'warning' },
};
export function submissionBadge(row) {
  const s = SUB_STATUS[row.status] || { label: row.status, tone: '' };
  const late = row.submission && row.submission.is_late;
  return html`<span class="badge ${s.tone ? `badge--${s.tone}` : ''}">${s.label}</span>${late ? html` ${badge('Late', 'danger')}` : ''}`;
}

export function assignmentDetailPage({ user, content, area }) {
  const id = getQuery().id;
  const canManage = hasPermission(user, 'assignments.manage');
  const listHref = `/portal/${area}/assignments.html`;
  let filter = 'all';
  let data = null;

  if (!id || !/^\d+$/.test(id)) {
    setHtml(content, html`${pageHeader('Assignment', '')}<div class="card">${emptyState({ icon: 'assignment', title: 'No assignment selected',
      text: 'Open an assignment from the list to see its submissions.', action: html`<a class="btn btn--primary btn--sm" href="${listHref}">All assignments</a>` })}</div>`);
    return;
  }

  setHtml(content, html`<div id="detail"></div>`);
  const box = content.querySelector('#detail');

  const matches = (r) => {
    if (filter === 'all') return true;
    if (filter === 'late') return !!(r.submission && r.submission.is_late);
    if (filter === 'submitted') return r.status === 'submitted' || r.status === 'returned';
    return r.status === filter;
  };

  function renderRows() {
    const rows = data.submissions.filter(matches);
    const a = data.assignment;
    const max = Number(a.max_marks) || 0;
    setHtml(box.querySelector('#subs'), renderTable({
      caption: 'Submissions',
      rows,
      columns: [
        { label: 'Student', render: (r) => html`<div class="cell-title">${r.name}</div>${r.email ? html`<div class="cell-sub">${r.email}</div>` : ''}` },
        { label: 'Status', render: submissionBadge },
        { label: 'Submitted', render: (r) => (r.submission ? html`<span class="nowrap">${fmtDateTime(r.submission.submitted_at)}</span>` : html`<span class="text-muted">—</span>`) },
        { label: 'Answer', render: (r) => (r.submission ? html`<div class="text-sm">${r.submission.text_answer ? html`${icon('file', 13)} Text` : ''}${r.submission.text_answer && r.submission.has_file ? ' · ' : ''}${r.submission.has_file ? html`${icon('paperclip', 13)} File` : ''}</div>` : html`<span class="text-muted">—</span>`) },
        { label: 'Marks', render: (r) => (r.submission && r.submission.marks !== null && r.submission.marks !== undefined
          ? html`<span class="nowrap"><strong>${fmtScore(r.submission.marks)}</strong> / ${fmtScore(max)}</span>` : html`<span class="text-muted">—</span>`) },
        { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (r) => (r.submission
          ? html`<button type="button" class="btn ${r.status === 'submitted' && canManage ? 'btn--primary' : 'btn--secondary'} btn--sm" data-grade="${r.submission.id}">${icon(canManage ? 'edit' : 'eye', 15)} ${canManage ? (r.status === 'graded' ? 'Regrade' : 'View & grade') : 'View'}<span class="sr-only"> ${r.name}</span></button>`
          : '') },
      ],
      empty: { icon: 'users', title: filter === 'all' ? 'No eligible students' : 'Nobody in this group',
        text: filter === 'all' ? 'Students enrolled in the course (or batch) appear here.' : '' },
    }));
  }

  function render() {
    const a = data.assignment;
    const s = data.stats || {};
    const graded = data.submissions.filter((r) => r.status === 'graded' && r.submission && r.submission.marks !== null);
    const avgPct = graded.length && Number(a.max_marks) ? graded.reduce((t, r) => t + Number(r.submission.marks) / Number(a.max_marks) * 100, 0) / graded.length : null;
    const btns = [];
    if (canExportGrades(user)) btns.push(html`<a class="btn btn--secondary" href="${gradesCsvUrl(a)}" download>${icon('download', 16)} Export CSV</a>`);
    if (canManage) {
      if (a.status === 'draft') btns.push(html`<button type="button" class="btn btn--primary" data-act="publish">${icon('send', 16)} Publish</button>`);
      if (a.status === 'published') btns.push(html`<button type="button" class="btn btn--secondary" data-act="close">${icon('lock', 16)} Close</button>`);
      btns.push(html`<button type="button" class="btn btn--ghost" data-act="edit">${icon('edit', 16)} Edit</button>`);
    }
    const tabs = [
      { value: 'all', label: 'All', count: data.submissions.length },
      { value: 'pending', label: 'Pending', count: s.pending ?? data.submissions.filter((r) => r.status === 'pending').length },
      { value: 'submitted', label: 'To grade', count: data.submissions.filter((r) => r.status === 'submitted' || r.status === 'returned').length },
      { value: 'late', label: 'Late', count: s.late ?? data.submissions.filter((r) => r.submission && r.submission.is_late).length },
      { value: 'graded', label: 'Graded', count: s.graded ?? graded.length },
    ];
    setHtml(box, html`
      <p class="mb-0"><a href="${listHref}" class="text-sm">${icon('chevronLeft', 14)} All assignments</a></p>
      ${pageHeader(a.title, [pick(a, 'course_title'), pick(a, 'batch_name') || 'All batches', pick(a, 'subject_name')].filter(Boolean).join(' · '), btns.length ? html`${btns}` : '')}
      <div class="grid grid-3" style="align-items:start">
        <section class="card card--pad" aria-labelledby="ad-h" style="grid-column: span 2">
          <h2 id="ad-h" class="sr-only">Details</h2>
          <dl class="kv">
            <dt>Status</dt><dd>${assignmentStatusBadge(a.status)}</dd>
            <dt>Due</dt><dd>${fmtDateTime(a.due_at)} IST ${a.status !== 'draft' ? html`· ${dueLabel(a.due_at, { done: a.status === 'closed' })}` : ''}</dd>
            <dt>Marks</dt><dd>${fmtScore(a.max_marks)}</dd>
            <dt>Late work</dt><dd>${a.allow_late ? 'Accepted (marked late)' : 'Not accepted after the due time'}</dd>
            ${a.has_attachment ? html`<dt>Attachment</dt><dd>${fileLink(a.attachment_url, { name: a.attachment_name || 'Attachment', mime: a.attachment_mime, thumb: false })}</dd>` : ''}
          </dl>
          ${a.instructions ? html`<div class="divider-label">Instructions</div><p class="pre-wrap mb-0">${a.instructions}</p>` : ''}
        </section>
        <div class="stats stats--stack">
          ${statTile({ label: 'Submitted', value: `${fmtNumber(s.submitted ?? 0)} / ${fmtNumber(s.students ?? data.submissions.length)}`, icon: 'inbox' })}
          ${statTile({ label: 'Graded', value: fmtNumber(s.graded ?? graded.length), icon: 'checkCircle', tone: 'success' })}
          ${statTile({ label: 'Average', value: avgPct === null ? '—' : `${Math.round(avgPct)}%`, icon: 'percent', tone: 'navy' })}
        </div>
      </div>
      <h2 class="section-title">Submissions</h2>
      <div id="sub-tabs">${renderTabs(tabs, filter, 'Filter submissions')}</div>
      <section class="card" id="subs" aria-live="polite"></section>`);
    bindTabs(box.querySelector('#sub-tabs'), (v) => { filter = v; renderRows(); });
    renderRows();
  }

  const load = () => withStates(box, () => api.get(`/assignments/${id}/submissions`), (d) => {
    data = { assignment: d.assignment || {}, stats: d.stats || {}, submissions: d.submissions || d.items || [] };
    document.title = `${data.assignment.title || 'Assignment'} · VIDYORA Portal`;
    render();
  }, { skeleton: loadingState({ rows: 5, tiles: 3 }) });

  async function grade(subId) {
    const row = data.submissions.find((r) => r.submission && String(r.submission.id) === String(subId));
    if (!row) return;
    const a = data.assignment;
    const sub = row.submission;
    const max = Number(a.max_marks) || 0;
    const answer = html`<div class="submission">
      <div class="list__meta mb-2"><span>${icon('clock', 13)} Submitted ${fmtDateTime(sub.submitted_at)}</span>${sub.is_late ? badge('Late', 'danger') : ''}${submissionBadge(row)}</div>
      ${sub.text_answer ? html`<div class="submission__text pre-wrap">${sub.text_answer}</div>` : html`<p class="text-muted text-sm">No written answer.</p>`}
      ${sub.has_file ? html`<div class="mt-2">${fileLink(sub.file_url, { name: sub.file_name || 'Submitted file', mime: sub.file_mime, label: `${sub.file_name || 'Submitted file'}${sub.file_size ? ` (${fmtBytes(sub.file_size)})` : ''}` })}</div>` : ''}
      ${sub.graded_at ? html`<p class="text-xs text-muted mt-2 mb-0">Last graded ${fmtDateTime(sub.graded_at)}${sub.graded_by_name ? ` by ${sub.graded_by_name}` : ''}</p>` : ''}
    </div>`;
    if (!canManage) {
      await formDialog({ title: row.name, description: a.title, size: 'lg', intro: answer, fields: [], submitText: 'Close', onSubmit: () => true });
      return;
    }
    const saved = await formDialog({
      title: `Grade — ${row.name}`,
      description: a.title,
      size: 'lg',
      intro: answer,
      fields: [
        { name: 'marks', label: `Marks (out of ${fmtScore(max)})`, type: 'number', required: true, min: 0, max, step: 0.5, value: sub.marks ?? '' },
        { name: 'status', label: 'Result', type: 'select', required: true, value: sub.status === 'returned' ? 'returned' : 'graded',
          options: [{ value: 'graded', label: 'Graded (final)' }, { value: 'returned', label: 'Return for rework (student may resubmit)' }] },
        { name: 'feedback', label: 'Feedback for the student', type: 'textarea', rows: 4, maxlength: 5000, full: true, nullable: true, value: sub.feedback || '',
          placeholder: 'What went well, what to improve…' },
      ],
      submitText: 'Save grade',
      onSubmit: (v) => api.post(`/submissions/${sub.id}/grade`, v),
    });
    if (saved) { toast(saved.status === 'returned' ? 'Returned to the student for rework.' : 'Grade saved. The student has been notified.'); load(); }
  }

  delegate(content, 'click', '[data-grade]', (e, el) => grade(el.dataset.grade));
  delegate(content, 'click', '[data-act]', async (e, el) => {
    const a = data && data.assignment;
    if (!a) return;
    if (el.dataset.act === 'publish' && await publishAssignment(a)) load();
    if (el.dataset.act === 'close' && await closeAssignment(a)) load();
    if (el.dataset.act === 'edit' && await editAssignment(a, { area })) { toast('Assignment updated.'); load(); }
  });
  load();
}

