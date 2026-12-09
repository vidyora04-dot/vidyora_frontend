// §36 Learning insights panel (GET /reports/insights, reports.read): attendance trend, test score distribution,
// assignment submission rate, active students (7 / 30 days) and doubt response time, with period / course / batch
// filters. Aggregates only. Charts are dependency-free SVG/CSS (shared/charts.js) with table fallbacks.
// Mounted on the admin dashboard (and the teacher dashboard when a teacher was granted reports.read — the API then
// scopes everything to the teacher's own batches).
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, inlineLoading, fmtNumber, fmtPercent, fmtDate, setSelectOptions, istDateKey, renderTable,
} from '../../core/ui.js';
import { columnChart, hBars, lineChart } from './charts.js';
import { allBatches } from './lookups.js';

const PERIODS = [{ v: '7', l: 'Last 7 days' }, { v: '30', l: 'Last 30 days' }, { v: '90', l: 'Last 90 days' }, { v: '365', l: 'Last 12 months' }, { v: 'custom', l: 'Custom range' }];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Hours → "35 min" / "5.5 h" / "2.3 days" ('—' for null). */
export function fmtHours(h) {
  if (h === null || h === undefined || !Number.isFinite(Number(h))) return '—';
  const n = Number(h);
  if (n < 1) return `${Math.max(1, Math.round(n * 60))} min`;
  if (n < 48) return `${n.toFixed(1).replace(/\.0$/, '')} h`;
  return `${(n / 24).toFixed(1).replace(/\.0$/, '')} days`;
}

const dayLabel = (d, opts) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', ...opts });

function kpi(label, value, sub = '', id = '') {
  return html`<div class="kpi" ${id ? html`data-kpi="${id}"` : ''}><div class="kpi__value">${value}</div><div class="kpi__label">${label}</div>${sub ? html`<div class="kpi__sub">${sub}</div>` : ''}</div>`;
}
function card(title, iconName, body, { span = false, sub = '', id = '' } = {}) {
  return html`<section class="card chart-card ${span ? 'span-2' : ''}" ${id ? html`id="${id}"` : ''}><div class="card__header"><h3>${icon(iconName, 16)} ${title}</h3>${sub ? html`<span class="text-xs text-muted">${sub}</span>` : ''}</div>
    <div class="card__body">${body}</div></section>`;
}

export function mountInsights(root, user, { title = 'Insights' } = {}) {
  const canFilter = hasPermission(user, 'batches.read');
  const state = { period: '30', from: '', to: '', course_id: '', batch_id: '' };
  let batches = [];

  setHtml(root, html`<div class="insights-head">
      <h2 id="ins-h">${icon('trending', 18)} ${title}</h2>
      <form class="insights-filters" id="ins-filters" aria-label="Insights filters">
        <div class="field"><label for="ins-period">Period</label><select id="ins-period" class="select">${PERIODS.map((p) => html`<option value="${p.v}" ${p.v === state.period ? html`selected` : ''}>${p.l}</option>`)}</select></div>
        <div class="field" data-custom hidden><label for="ins-from">From (IST)</label><input id="ins-from" class="input" type="date"></div>
        <div class="field" data-custom hidden><label for="ins-to">To (IST)</label><input id="ins-to" class="input" type="date"></div>
        ${canFilter ? html`<div class="field"><label for="ins-course">Course</label><select id="ins-course" class="select"><option value="">All courses</option></select></div>
        <div class="field"><label for="ins-batch">Batch</label><select id="ins-batch" class="select"><option value="">All batches</option></select></div>` : ''}
      </form>
    </div>
    <div id="ins-body" aria-live="polite" aria-busy="false"></div>`);
  const body = root.querySelector('#ins-body');
  const $ = (s) => root.querySelector(s);
  const today = istDateKey(new Date());
  $('#ins-from').max = today;
  $('#ins-to').max = today;
  root.setAttribute('aria-labelledby', 'ins-h');

  function range() {
    if (state.period === 'custom') {
      return { from: state.from ? `${state.from}T00:00:00+05:30` : '', to: state.to ? `${state.to}T23:59:59.999+05:30` : '' };
    }
    const days = Number(state.period);
    return { from: new Date(Date.now() - days * 86400e3).toISOString(), to: '' };
  }

  function fillBatchSelect() {
    const sel = $('#ins-batch');
    if (!sel) return;
    const list = batches.filter((b) => !state.course_id || String(b.course_id) === state.course_id);
    if (state.batch_id && !list.some((b) => String(b.id) === state.batch_id)) state.batch_id = '';
    setSelectOptions(sel, list.map((b) => ({ value: b.id, label: b.name })), { placeholder: 'All batches', value: state.batch_id });
  }

  async function loadLookups() {
    if (!canFilter) return;
    try {
      batches = await allBatches();
      const courses = new Map();
      batches.forEach((b) => { if (b.course_id && !courses.has(String(b.course_id))) courses.set(String(b.course_id), b.course_title || `Course #${b.course_id}`); });
      setSelectOptions($('#ins-course'), [...courses].map(([v, l]) => ({ value: v, label: l })).sort((a, b) => a.label.localeCompare(b.label)), { placeholder: 'All courses', value: state.course_id });
      fillBatchSelect();
    } catch { /* filters stay at "All" */ }
  }

  $('#ins-period').addEventListener('change', (e) => {
    state.period = e.target.value;
    root.querySelectorAll('[data-custom]').forEach((el) => { el.hidden = state.period !== 'custom'; });
    if (state.period === 'custom' && !state.from) {
      state.to = today;
      state.from = istDateKey(new Date(Date.now() - 29 * 86400e3));
      $('#ins-from').value = state.from;
      $('#ins-to').value = state.to;
    }
    load();
  });
  for (const k of ['from', 'to']) {
    $(`#ins-${k}`).addEventListener('change', (e) => {
      if (e.target.value && !DAY_RE.test(e.target.value)) return;
      state[k] = e.target.value;
      if (state.from && state.to && state.from > state.to) {
        if (k === 'from') { state.to = state.from; $('#ins-to').value = state.to; } else { state.from = state.to; $('#ins-from').value = state.from; }
      }
      load();
    });
  }
  $('#ins-course')?.addEventListener('change', (e) => { state.course_id = e.target.value; fillBatchSelect(); load(); });
  $('#ins-batch')?.addEventListener('change', (e) => { state.batch_id = e.target.value; load(); });
  $('#ins-filters').addEventListener('submit', (e) => e.preventDefault());

  function render(d) {
    const att = d.attendance || {};
    const ts = d.test_scores || {};
    const asg = d.assignments || {};
    const act = d.active_students || {};
    const dbt = d.doubts || {};
    const weekly = att.bucket === 'week';
    const trend = (att.series || []).map((p) => ({
      label: weekly ? dayLabel(p.period_start, { day: 'numeric', month: 'short' }) : dayLabel(p.period_start, { day: 'numeric', month: 'short' }),
      full: `${weekly ? 'Week of ' : ''}${dayLabel(p.period_start, { weekday: weekly ? undefined : 'short', day: 'numeric', month: 'short', year: 'numeric' })} — ${p.classes ? `${p.attended}/${p.expected} present` : 'no classes'}`,
      value: p.rate,
    }));
    const dist = (ts.buckets || []).map((b) => ({ label: b.label.replace('%', ''), full: b.label, value: b.count }));
    const span = `${fmtDate(d.from)} – ${fmtDate(d.to)} (IST)`;
    setHtml(body, html`
      <p class="text-xs text-muted" id="ins-span">${span}${d.scope === 'batches' ? ` · ${d.batch_count} batch${d.batch_count === 1 ? '' : 'es'}` : ''}</p>
      <div class="kpis" id="ins-kpis">
        ${kpi('Attendance rate', fmtPercent(att.rate, 1), `${fmtNumber(att.classes)} completed classes`, 'attendance')}
        ${kpi('Average test score', fmtPercent(ts.average_percentage, 1), `${fmtNumber(ts.attempts)} submitted attempts`, 'tests')}
        ${kpi('Assignment submission', fmtPercent(asg.rate, 1), `${fmtNumber(asg.submitted)} of ${fmtNumber(asg.expected)} expected`, 'assignments')}
        ${kpi('Active students · 7 days', `${fmtNumber(act.active_7d)} / ${fmtNumber(act.enrolled)}`, fmtPercent(act.rate_7d, 1), 'active7')}
        ${kpi('Active students · 30 days', `${fmtNumber(act.active_30d)} / ${fmtNumber(act.enrolled)}`, fmtPercent(act.rate_30d, 1), 'active30')}
        ${kpi('Doubt response (median)', fmtHours(dbt.median_hours), `${fmtNumber(dbt.open)} open now`, 'doubts')}
      </div>
      <div class="insights-grid">
        ${card(`Attendance trend — per ${weekly ? 'week' : 'day'}`, 'checkAll', att.expected
          ? lineChart({ title: `Attendance rate per ${weekly ? 'week' : 'day'}, ${span}`, data: trend, valueLabel: 'Attendance', labelHead: weekly ? 'Week' : 'Day', emptyText: 'No classes' })
          : html`<p class="text-muted text-sm mb-0">No completed classes in this period.</p>`, { span: true, sub: 'present + late over enrolled students', id: 'ins-attendance' })}
        ${card('Test score distribution', 'award', ts.attempts
          ? html`${columnChart({ title: `Submitted test attempts by score band, ${span}`, data: dist, valueLabel: 'Attempts', labelHead: 'Score band' })}
            <ul class="stat-list mt-4"><li><span>Average</span><strong>${fmtPercent(ts.average_percentage, 1)}</strong></li>
            <li><span>Scored ${ts.pass_mark}% or more</span><strong>${fmtPercent(ts.pass_rate, 1)}</strong></li></ul>`
          : html`<p class="text-muted text-sm mb-0">No submitted tests in this period.</p>`, { id: 'ins-tests' })}
        ${card('Assignment submission', 'assignment', asg.assignments
          ? html`<ul class="stat-list mb-4"><li><span>Assignments due</span><strong>${fmtNumber(asg.assignments)}</strong></li>
              <li><span>Submitted on time</span><strong>${fmtNumber(asg.on_time)}</strong></li><li><span>Submitted late</span><strong>${fmtNumber(asg.late)}</strong></li>
              <li><span>Not submitted</span><strong>${fmtNumber(Math.max(0, asg.expected - asg.submitted))}</strong></li></ul>
            ${hBars({ title: 'Submission rate per assignment (most recent due first)', rows: (asg.items || []).slice(0, 8).map((a) => ({ label: a.title, value: a.rate ?? 0 })), percent: true, labelHead: 'Assignment', valueHead: 'Submitted' })}`
          : html`<p class="text-muted text-sm mb-0">No assignments were due in this period.</p>`, { id: 'ins-assignments' })}
        ${card('Active students', 'users', html`${hBars({ title: 'Share of enrolled students active', rows: [
          { label: 'Last 7 days', value: act.rate_7d ?? 0 }, { label: 'Last 30 days', value: act.rate_30d ?? 0 }], percent: true, labelHead: 'Window', valueHead: 'Active' })}
          <p class="text-xs text-muted mt-4 mb-0">Students with an active enrolment who signed in, joined a live class, took a test, submitted work, watched a recording or asked a doubt. Counted up to now.</p>`, { id: 'ins-active' })}
        ${card('Doubt response time', 'message', html`<ul class="stat-list">
            <li><span>Doubts answered</span><strong>${fmtNumber(dbt.answered)}</strong></li>
            <li><span>Median time to answer</span><strong>${fmtHours(dbt.median_hours)}</strong></li>
            <li><span>Average</span><strong>${fmtHours(dbt.average_hours)}</strong></li>
            <li><span>90% answered within</span><strong>${fmtHours(dbt.p90_hours)}</strong></li>
            <li><span>Answered within 24 h</span><strong>${fmtPercent(dbt.within_24h_rate, 1)}</strong></li>
            <li><span>Open now</span><strong>${fmtNumber(dbt.open)}${dbt.open ? ` (oldest ${fmtHours(dbt.oldest_open_hours)})` : ''}</strong></li></ul>`, { id: 'ins-doubts' })}
        ${asg.items && asg.items.length ? card('Assignments due in this period', 'list', renderTable({
          columns: [
            { label: 'Assignment', render: (a) => a.title },
            { label: 'Due', render: (a) => html`<span class="nowrap">${fmtDate(a.due_at)}</span>` },
            { label: 'Submitted', render: (a) => `${a.submitted} / ${a.expected}` },
            { label: 'Late', render: (a) => String(a.late) },
            { label: 'Rate', render: (a) => fmtPercent(a.rate, 1) },
          ],
          rows: asg.items, caption: 'Assignments due in this period', compact: true,
        }), { span: true }) : ''}
      </div>`);
  }

  function load() {
    const r = range();
    const params = { ...r, course_id: state.course_id, batch_id: state.batch_id };
    return withStates(body, () => api.get('/reports/insights', params), (d) => render(d || {}), { skeleton: html`<div class="card card--pad">${inlineLoading(4)}</div>`, compact: true });
  }

  loadLookups();
  load();
}
