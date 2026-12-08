// My attendance: summary tiles + per-class table (GET /student/attendance).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, withStates, loadingState, icon, renderTable, statusBadge, badge, fmtDate, fmtTime, fmtNumber,
  fmtPercent, meter, pick, renderTabs, bindTabs,
} from '../../core/ui.js';
import { statTile } from '../shared/render.js';

const { content } = await bootPage({ area: 'student', page: 'attendance', permission: 'student.self', title: 'Attendance' });
setHtml(content, html`${pageHeader('My attendance', 'Attendance for completed classes in your batches. Joining a class from the timetable marks you present automatically.')}
  <div id="root"></div>`);
const root = content.querySelector('#root');
let filter = 'all';
let data = null;

const STATUS = {
  present: () => badge('Present', 'success'),
  late: () => badge('Late', 'warning'),
  absent: () => badge('Absent', 'danger'),
};

function render() {
  const s = { ...(data.summary || {}) };
  if (!Number(s.total)) s.percentage = null; // nothing to measure yet
  const records = (data.records || []).slice().sort((a, b) => new Date(pick(b, 'starts_at', 'date')) - new Date(pick(a, 'starts_at', 'date')));
  const st = (r) => (r.status || 'absent');
  const rows = filter === 'all' ? records : records.filter((r) => st(r) === filter);
  const count = (k) => records.filter((r) => st(r) === k).length;
  setHtml(root, html`
    <div class="stats">
      ${statTile({ label: 'Attendance rate', value: fmtPercent(s.percentage), icon: 'percent', tone: s.percentage === null ? 'navy' : Number(s.percentage) >= 75 ? 'success' : Number(s.percentage) >= 50 ? 'warning' : 'danger' })}
      ${statTile({ label: 'Present', value: fmtNumber(s.present ?? 0), icon: 'checkCircle', tone: 'success' })}
      ${statTile({ label: 'Late', value: fmtNumber(s.late ?? 0), icon: 'clock', tone: 'warning' })}
      ${statTile({ label: 'Absent', value: fmtNumber(s.absent ?? 0), icon: 'x', tone: 'danger' })}
      ${statTile({ label: 'Completed classes', value: fmtNumber(s.total ?? 0), icon: 'video', tone: 'navy' })}
    </div>
    <section class="card mb-4 card--pad" aria-label="Attendance rate">
      <div class="row row--between"><strong>Overall attendance</strong><span class="text-sm text-muted">Late counts as attended</span></div>
      <div class="mt-4">${meter(s.percentage, { label: 'Overall attendance' })}</div>
      ${Number(s.total) && Number(s.percentage) < 75 ? html`<div class="alert alert--warning mt-4">${icon('alert', 18)}<div>Your attendance is below 75%. Regular attendance makes a big difference — join from your timetable when the class starts.</div></div>` : ''}
    </section>
    <div id="tabs">${renderTabs([
      { value: 'all', label: 'All', count: records.length },
      { value: 'present', label: 'Present', count: count('present') },
      { value: 'late', label: 'Late', count: count('late') },
      { value: 'absent', label: 'Absent', count: count('absent') },
    ], filter, 'Filter by status')}</div>
    <section class="card" aria-live="polite">
      ${renderTable({
        caption: 'Attendance records',
        rows,
        columns: [
          { label: 'Date', render: (r) => html`<div class="cell-title nowrap">${fmtDate(pick(r, 'starts_at', 'date'))}</div><div class="cell-sub">${fmtTime(pick(r, 'starts_at', 'date'))}</div>` },
          { label: 'Class', render: (r) => html`<div class="cell-title">${pick(r, 'title', 'class_title') || 'Class'}</div><div class="cell-sub">${[pick(r, 'subject_name'), pick(r, 'batch_name'), pick(r, 'course_title')].filter(Boolean).join(' · ')}</div>` },
          { label: 'Status', render: (r) => (STATUS[st(r)] ? STATUS[st(r)]() : statusBadge(st(r))) },
          { label: 'Joined at', render: (r) => (r.joined_at ? html`<span class="nowrap">${fmtTime(r.joined_at)}</span>` : html`<span class="text-muted">—</span>`) },
        ],
        empty: { icon: 'calendar', title: filter === 'all' ? 'No completed classes yet' : `No ${filter} records`, text: filter === 'all' ? 'Attendance appears once your classes are completed.' : '' },
      })}
    </section>`);
  bindTabs(root.querySelector('#tabs'), (v) => { filter = v; render(); root.querySelector(`[data-tab="${v}"]`)?.focus(); });
}

withStates(root, () => api.get('/student/attendance'), (d) => { data = d || {}; render(); }, { skeleton: loadingState({ tiles: 5, rows: 5 }) });
