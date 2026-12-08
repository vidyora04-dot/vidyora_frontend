// Reports (reports.read): KPI tiles + inline-SVG/CSS charts from GET /reports/overview?days=7|30|90.
// Every chart has an accessible name and a "Show as table" fallback.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, fmtNumber, fmtPercent, titleCase, getQuery, setQuery, pick, istDateKey,
} from '../../core/ui.js';
import { statTile } from '../shared/render.js';
import { columnChart, hBars, ring, mapToRows } from '../shared/charts.js';
import { ENQUIRY_TYPE_LABELS } from '../shared/constants.js';

const { content } = await bootPage({ area: 'admin', page: 'reports', permission: 'reports.read', title: 'Reports' });

const PERIODS = [7, 30, 90];
const q = getQuery();
let days = PERIODS.includes(Number(q.days)) ? Number(q.days) : 30;

setHtml(content, html`${pageHeader('Reports', 'Registrations, leads, enrolments, classes, attendance and test performance.',
  html`<div class="seg-switch period" role="group" aria-label="Reporting period">
    ${PERIODS.map((p) => html`<button type="button" data-days="${p}" aria-pressed="${String(p === days)}">${p} days</button>`)}</div>`)}
  <div id="root" aria-live="polite"></div>`);
const root = content.querySelector('#root');

const totalMeta = (days) => ({
  students: ['Students', 'grad', ''], active_students: ['Active students', 'grad', ''], new_registrations: [`New registrations (${days} days)`, 'userPlus', ''], new_students: ['New students', 'userPlus', ''], registrations: ['Registrations', 'userPlus', ''],
  teachers: ['Teachers', 'users', 'navy'], courses: ['Courses', 'book', 'navy'], batches: ['Batches', 'layers', 'navy'],
  active_batches: ['Active batches', 'layers', 'navy'], enrollments: ['Enrolments', 'layers', ''], active_enrollments: ['Active enrolments', 'layers', ''],
  enquiries: ['Enquiries', 'inbox', 'warning'], new_enquiries: ['New enquiries', 'inbox', 'warning'], classes: ['Classes', 'video', 'navy'],
  classes_completed: ['Classes completed', 'video', 'success'], tests: ['Tests', 'clipboard', ''], tests_published: ['Tests published', 'clipboard', ''],
  test_attempts: ['Test attempts', 'clipboard', ''], attempts: ['Test attempts', 'clipboard', ''], materials: ['Materials', 'file', 'navy'],
  doubts: ['Doubts', 'message', 'warning'], open_doubts: ['Open doubts', 'message', 'warning'],
});

/** Fill missing days so the time axis is continuous (IST dates). */
function fillDays(rows, n) {
  // Prefer the server's buckets (it already returns every day of the period).
  if (Array.isArray(rows) && rows.length >= Math.min(n, 2)) {
    return rows.map((r) => {
      const key = String(pick(r, 'date', 'day')).slice(0, 10);
      const d = new Date(`${key}T00:00:00+05:30`);
      return {
        label: d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }),
        full: d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
        value: Number(r.count) || 0,
      };
    });
  }
  const map = new Map((rows || []).map((r) => [String(pick(r, 'date', 'day')).slice(0, 10), Number(r.count) || 0]));
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const key = istDateKey(new Date(Date.now() - i * 86400e3));
    const d = new Date(`${key}T00:00:00+05:30`);
    out.push({
      label: d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }),
      full: d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
      value: map.get(key) || 0,
    });
  }
  return out;
}

function card(title, iconName, body, sub = '') {
  return html`<section class="card chart-card"><div class="card__header"><h2>${icon(iconName, 16)} ${title}</h2>${sub ? html`<span class="text-xs text-muted">${sub}</span>` : ''}</div>
    <div class="card__body">${body}</div></section>`;
}

function render(d) {
  const totals = d.totals || {};
  const regs = fillDays(d.registrations_by_day, days);
  const regTotal = regs.reduce((s, r) => s + r.value, 0);
  const enrolRows = (d.enrollments_by_course || []).map((r) => ({ label: pick(r, 'course', 'course_title', 'title') || 'Course', value: Number(r.count) || 0 }))
    .sort((a, b) => b.value - a.value);
  const tiles = Object.entries(totals).filter(([, v]) => typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v))));
  setHtml(root, html`
    <div class="stats">
      ${'new_registrations' in totals ? '' : statTile({ label: `Registrations (${days} days)`, value: fmtNumber(regTotal), icon: 'userPlus' })}
      ${statTile({ label: 'Attendance rate', value: fmtPercent(d.attendance_rate, 1), icon: 'checkAll', tone: 'success' })}
      ${statTile({ label: 'Average test score', value: fmtPercent(d.average_test_percentage, 1), icon: 'award', tone: 'info' })}
      ${tiles.map(([k, v]) => {
        const [label, ic, tone] = totalMeta(days)[k] || [titleCase(k), 'chart', 'navy'];
        return statTile({ label, value: fmtNumber(v), icon: ic, tone });
      })}
    </div>
    <div class="stack">
      ${card(`Registrations per day — last ${days} days`, 'userPlus', columnChart({ title: `New student registrations per day, last ${days} days`, data: regs, valueLabel: 'Registrations' }), `${fmtNumber(regTotal)} total`)}
      <div class="grid grid-2" style="align-items:start">
        ${card('Attendance & test performance', 'percent', html`<div class="row" style="justify-content:space-around;gap:24px">
          ${ring(d.attendance_rate, { label: 'Attendance rate' })}${ring(d.average_test_percentage, { label: 'Average test score' })}</div>
          <p class="text-xs text-muted mt-4 mb-0">Attendance: present + late over all students of completed classes in the period. Test score: average percentage of submitted attempts.</p>`)}
        ${card('Classes by status', 'video', hBars({ title: 'Classes by status', rows: mapToRows(d.classes_by_status, titleCase), labelHead: 'Status', valueHead: 'Classes', empty: 'No classes in this period.' }))}
        ${card('Enquiries by status', 'inbox', hBars({ title: 'Enquiries by status', rows: mapToRows(d.enquiries_by_status, titleCase), labelHead: 'Status', valueHead: 'Enquiries', empty: 'No enquiries in this period.' }))}
        ${card('Enquiries by type', 'inbox', hBars({ title: 'Enquiries by type', rows: mapToRows(d.enquiries_by_type, (k) => ENQUIRY_TYPE_LABELS[k] || titleCase(k)), labelHead: 'Type', valueHead: 'Enquiries', empty: 'No enquiries in this period.' }))}
      </div>
      ${card('Active enrolments by course', 'layers', hBars({ title: 'Enrolments by course', rows: enrolRows, labelHead: 'Course', valueHead: 'Enrolments', empty: 'No enrolments yet.' }))}
    </div>`);
}

function load() {
  setQuery({ days: days === 30 ? '' : days });
  content.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
  return withStates(root, () => api.get('/reports/overview', { days }), (d) => render(d || {}), { skeleton: loadingState({ tiles: 6, rows: 6 }) });
}
content.querySelector('.period').addEventListener('click', (e) => {
  const b = e.target.closest('[data-days]');
  if (!b) return;
  days = Number(b.dataset.days);
  load();
});
load();
