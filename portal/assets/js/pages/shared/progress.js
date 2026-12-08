// Student progress view (GET /student/progress, GET /users/:id/progress) shared by the
// student Progress page and the admin user drawer.
import { html, icon, fmtNumber, fmtPercent, fmtScore, fmtDate, meter, emptyState, pick } from '../../core/ui.js';
import { statTile } from './render.js';
import { hBars, ring } from './charts.js';

export function normalizeProgress(p = {}) {
  const att = p.attendance || {};
  const tests = p.tests || {};
  return {
    attendance: {
      total: Number(att.total) || 0,
      present: Number(att.present) || 0,
      late: Number(att.late) || 0,
      absent: Number(att.absent) || 0,
      // The API reports 0 when there is nothing to measure yet — show "—" instead of a red 0%.
      percentage: Number(att.total) ? (att.percentage ?? null) : null,
    },
    tests: {
      attempted: Number(tests.attempted) || 0,
      average: Number(tests.attempted) ? (tests.average_percentage ?? null) : null,
      bySubject: (tests.by_subject || []).map((s) => ({
        label: pick(s, 'subject', 'subject_name', 'name') || 'General',
        value: Number(pick(s, 'average_percentage', 'percentage')) || 0,
        attempts: Number(s.attempts) || 0,
      })),
    },
    classesCompleted: Number(p.classes_completed) || 0,
    recent: (p.recent_results || []).map((r) => ({
      ...r,
      title: pick(r, 'title', 'test_title') || 'Test',
      test_id: pick(r, 'test_id', 'id'),
      percentage: r.percentage ?? (Number(r.max_score) ? (Number(r.score) / Number(r.max_score)) * 100 : null),
    })),
  };
}

export function progressTiles(n, { links = false } = {}) {
  return html`<div class="stats">
    ${statTile({ label: 'Attendance', value: fmtPercent(n.attendance.percentage), icon: 'checkAll', tone: tone(n.attendance.percentage), href: links ? '/portal/student/attendance.html' : '' })}
    ${statTile({ label: 'Classes completed', value: fmtNumber(n.classesCompleted), icon: 'video', tone: 'navy' })}
    ${statTile({ label: 'Tests attempted', value: fmtNumber(n.tests.attempted), icon: 'clipboard', href: links ? '/portal/student/tests.html' : '' })}
    ${statTile({ label: 'Average score', value: fmtPercent(n.tests.average), icon: 'award', tone: tone(n.tests.average) })}
  </div>`;
}

function tone(pct) {
  const v = Number(pct);
  if (pct === null || pct === undefined || !Number.isFinite(v)) return 'navy';
  return v >= 75 ? 'success' : v >= 50 ? 'warning' : 'danger';
}

export function recentResultsList(recent, { links = false } = {}) {
  if (!recent.length) return emptyState({ icon: 'clipboard', title: 'No test results yet', text: links ? 'Results appear here after you submit a test.' : '', compact: true });
  return html`<ul class="list">${recent.map((r) => html`<li class="list__item">
    <div class="list__main"><div class="list__title">${links && r.test_id ? html`<a href="/portal/student/result.html?id=${r.test_id}">${r.title}</a>` : r.title}</div>
      <div class="list__meta">${pick(r, 'subject_name', 'subject') ? html`<span>${pick(r, 'subject_name', 'subject')}</span>` : ''}
        ${r.score !== undefined && r.score !== null ? html`<span>${fmtScore(r.score)}${r.max_score ? ` / ${fmtScore(r.max_score)}` : ''} marks</span>` : ''}
        ${r.submitted_at ? html`<span>${fmtDate(r.submitted_at)}</span>` : ''}</div></div>
    <div class="list__aside" style="min-width:140px">${meter(r.percentage, { label: `${r.title} score` })}</div>
  </li>`)}</ul>`;
}

/** Full progress layout: tiles, attendance ring + breakdown, per-subject bars, recent results. */
export function progressView(raw, { links = false, compact = false } = {}) {
  const n = normalizeProgress(raw);
  const a = n.attendance;
  return html`
    ${progressTiles(n, { links })}
    <div class="${compact ? 'stack' : 'grid grid-2'}" style="align-items:start">
      <section class="card chart-card" aria-labelledby="pa-h">
        <div class="card__header"><h2 id="pa-h">${icon('checkAll', 16)} Attendance</h2>
          ${links ? html`<a class="btn btn--ghost btn--sm" href="/portal/student/attendance.html">Details ${icon('chevronRight', 14)}</a>` : ''}</div>
        <div class="card__body">
          ${a.total ? html`<div class="donut-wrap">${ring(a.percentage, { label: 'Attendance rate' })}
            <ul class="chart-legend" aria-label="Attendance breakdown">
              <li><span class="chart-legend__sw" style="background:var(--c-success)"></span>Present<strong>${fmtNumber(a.present)}</strong></li>
              <li><span class="chart-legend__sw" style="background:var(--c-warning)"></span>Late<strong>${fmtNumber(a.late)}</strong></li>
              <li><span class="chart-legend__sw" style="background:var(--c-danger)"></span>Absent<strong>${fmtNumber(a.absent)}</strong></li>
              <li><span class="chart-legend__sw" style="background:var(--c-surface-2);border:1px solid var(--c-border)"></span>Completed classes<strong>${fmtNumber(a.total)}</strong></li>
            </ul></div>
            <p class="text-xs text-muted mb-0 mt-4">Late counts as attended. Completed classes you didn’t join count as absent.</p>`
          : emptyState({ icon: 'calendar', title: 'No completed classes yet', compact: true })}
        </div>
      </section>
      <section class="card chart-card" aria-labelledby="ps-h">
        <div class="card__header"><h2 id="ps-h">${icon('chart', 16)} Average score by subject</h2></div>
        <div class="card__body">${hBars({ title: 'Average test score by subject', rows: n.tests.bySubject, percent: true, labelHead: 'Subject', valueHead: 'Average %', empty: 'No submitted tests yet.' })}
          ${n.tests.bySubject.length ? html`<p class="text-xs text-muted mb-0 mt-4">${n.tests.bySubject.map((s) => `${s.label}: ${s.attempts} test${s.attempts === 1 ? '' : 's'}`).join(' · ')}</p>` : ''}</div>
      </section>
    </div>
    <section class="card mt-6" aria-labelledby="pr-h">
      <div class="card__header"><h2 id="pr-h">${icon('award', 16)} Recent results</h2>
        ${links ? html`<a class="btn btn--ghost btn--sm" href="/portal/student/tests.html">All tests ${icon('chevronRight', 14)}</a>` : ''}</div>
      ${recentResultsList(n.recent, { links })}
    </section>`;
}
