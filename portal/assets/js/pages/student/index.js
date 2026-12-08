// Student dashboard: welcome, tiles (batches, classes, attendance %, tests, doubts), upcoming classes with Join,
// upcoming/available tests, latest result, recent materials.
import { bootPage } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  firstName, html, setHtml, withStates, loadingState, icon, emptyState, materialBadge, safeUrl, fmtDate, fmtDateTime,
  fmtNumber, fmtPercent, fmtScore, fmtRelative, meter, pick, badge,
} from '../../core/ui.js';
import { classList, statTile, bindStudentJoin } from '../shared/render.js';
import { normalizeProgress } from '../shared/progress.js';
import { materialOpenUrl } from '../shared/material-links.js';

const { user, content } = await bootPage({ area: 'student', page: 'dashboard', permission: 'student.self', title: 'Dashboard' });
const canTests = hasPermission(user, 'tests.take');
const first = firstName(user.name);
const hour = Number(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }));
const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

setHtml(content, html`<div class="welcome"><div><h1>${greet}, ${first}!</h1><p>Learn. Grow. Achieve. — here’s your day at VIDYORA.</p></div>
  <div class="row"><a class="btn btn--primary" href="/portal/student/timetable.html">${icon('calendar', 16)} My timetable</a>
  <a class="btn btn--secondary" href="/portal/student/progress.html">${icon('trending', 16)} My progress</a></div></div><div id="dash"></div>`);
const root = content.querySelector('#dash');
bindStudentJoin(root);

const TEST_STATE = { in_progress: 0, available: 1, upcoming: 2 };

function testsCard(tests) {
  if (!canTests) return '';
  const open = (tests || []).filter((t) => t.state in TEST_STATE)
    .sort((a, b) => TEST_STATE[a.state] - TEST_STATE[b.state] || new Date(a.available_from || 0) - new Date(b.available_from || 0))
    .slice(0, 5);
  return html`<section class="card" aria-labelledby="t-h">
    <div class="card__header"><h2 id="t-h">Upcoming tests</h2><a class="btn btn--ghost btn--sm" href="/portal/student/tests.html">All tests ${icon('chevronRight', 14)}</a></div>
    ${tests === null ? html`<p class="text-muted text-sm card__body mb-0">Tests couldn’t be loaded right now.</p>`
      : open.length ? html`<ul class="list">${open.map((t) => html`<li class="list__item">
        <div class="list__main"><div class="list__title">${t.title}</div>
          <div class="list__meta"><span>${pick(t, 'course_title') || ''}</span>${pick(t, 'subject_name') ? html`<span>${t.subject_name}</span>` : ''}
            <span>${t.duration_min} min · ${fmtNumber(t.question_count)} Qs</span>
            ${t.state === 'upcoming' && t.available_from ? html`<span>Opens ${fmtRelative(t.available_from)}</span>` : ''}
            ${t.state !== 'upcoming' && t.available_until ? html`<span>Due ${fmtDateTime(t.available_until)}</span>` : ''}</div></div>
        <div class="list__aside">${t.state === 'in_progress' ? html`<a class="btn btn--primary btn--sm" href="/portal/student/test.html?id=${t.id}">Resume</a>`
          : t.state === 'available' ? html`<a class="btn btn--primary btn--sm" href="/portal/student/tests.html#start-${t.id}">Start</a>`
          : badge('Upcoming', 'info')}</div></li>`)}</ul>`
      : emptyState({ icon: 'clipboard', title: 'No upcoming tests', text: 'New tests from your teachers will appear here.', compact: true })}
  </section>`;
}

function latestResultCard(progress) {
  const latest = progress && progress.recent[0];
  return html`<section class="card card--pad" aria-labelledby="lr-h">
    <div class="row row--between"><h2 id="lr-h" style="font-size:1rem;margin:0">${icon('award', 18)} Latest result</h2>
      ${latest && latest.test_id ? html`<a class="btn btn--ghost btn--sm" href="/portal/student/result.html?id=${latest.test_id}">View ${icon('chevronRight', 14)}</a>` : ''}</div>
    ${latest ? html`<p class="mb-0" style="margin-top:8px"><strong>${latest.title}</strong><br>
        <span class="text-sm text-muted">${latest.score !== undefined && latest.score !== null ? `${fmtScore(latest.score)}${latest.max_score ? ` / ${fmtScore(latest.max_score)}` : ''} marks · ` : ''}${fmtDate(latest.submitted_at)}</span></p>
        <div class="mt-4">${meter(latest.percentage, { label: 'Latest score' })}</div>`
      : html`<p class="text-muted text-sm mb-0" style="margin-top:8px">Take a test to see your score here.</p>`}
  </section>`;
}

// v4: latest ready recordings → /portal/recording.html?id= (player)
function recordingsCard(recs) {
  if (!recs || !recs.length) return '';
  return html`<section class="card" aria-labelledby="rec-h">
    <div class="card__header"><h2 id="rec-h">Latest recordings</h2><a class="btn btn--ghost btn--sm" href="/portal/student/recordings.html">All recordings ${icon('chevronRight', 14)}</a></div>
    <ul class="list">${recs.slice(0, 3).map((r) => html`<li class="list__item"><div class="list__main"><div class="list__title">${r.title}</div>
      <div class="list__meta"><span>${pick(r, 'course_title') || ''}</span>${pick(r, 'subject_name') ? html`<span>${r.subject_name}</span>` : ''}<span>${fmtDate(r.recorded_at || r.created_at)}</span></div></div>
      <div class="list__aside"><a class="btn btn--secondary btn--sm" href="/portal/recording.html?id=${r.id}" data-watch-recording="${r.id}">${icon('play', 14)} Watch recording</a></div></li>`)}</ul>
  </section>`;
}

let state = null;
function render(s) {
  state = s;
  const d = s.dash;
  const upcoming = d.upcoming_classes || [];
  const materials = d.recent_materials || [];
  const openDoubts = Number(d.open_doubts) || 0;
  const p = s.progress;
  const att = p ? p.attendance.percentage : null;
  const availableTests = (s.tests || []).filter((t) => t.state === 'available' || t.state === 'in_progress').length;
  setHtml(root, html`
    <div class="stats">
      ${statTile({ label: 'Enrolled batches', value: fmtNumber(d.enrollments_count ?? 0), icon: 'grad', href: '/portal/student/courses.html' })}
      ${statTile({ label: 'Upcoming classes', value: fmtNumber(upcoming.length), icon: 'video', tone: 'navy', href: '/portal/student/timetable.html' })}
      ${statTile({ label: 'Attendance', value: p ? fmtPercent(att) : '—', icon: 'checkAll', tone: att === null || att === undefined ? 'navy' : att >= 75 ? 'success' : 'warning', href: '/portal/student/attendance.html' })}
      ${canTests ? statTile({ label: 'Tests to take', value: s.tests ? fmtNumber(availableTests) : '—', icon: 'clipboard', tone: availableTests ? 'warning' : '', href: '/portal/student/tests.html' }) : ''}
      ${statTile({ label: 'Open doubts', value: fmtNumber(openDoubts), icon: 'message', tone: openDoubts ? 'warning' : '', href: '/portal/student/doubts.html' })}
    </div>
    <div class="grid grid-2" style="align-items:start">
      <div class="stack">
        <section class="card" aria-labelledby="up-h">
          <div class="card__header"><h2 id="up-h">Upcoming classes</h2><a class="btn btn--ghost btn--sm" href="/portal/student/timetable.html">Full timetable ${icon('chevronRight', 14)}</a></div>
          ${classList(upcoming, { join: true, student: true, empty: { text: Number(d.enrollments_count) ? 'Your teachers haven’t scheduled new classes yet.' : 'Once you are enrolled in a batch, your classes appear here.' } })}
          <div class="card__footer text-xs text-muted">${icon('info', 13)} “Join class” unlocks 15 minutes before the start time and marks your attendance.</div>
        </section>
        ${testsCard(s.tests)}
      </div>
      <div class="stack">
        ${latestResultCard(p)}
        ${recordingsCard(s.recordings)}
        <section class="card" aria-labelledby="mat-h">
          <div class="card__header"><h2 id="mat-h">Recent materials</h2><a class="btn btn--ghost btn--sm" href="/portal/student/materials.html">All materials ${icon('chevronRight', 14)}</a></div>
          ${materials.length ? html`<ul class="list">${materials.map((m) => {
            const url = materialOpenUrl(m) || safeUrl(m.url);
            return html`<li class="list__item"><div class="list__main"><div class="list__title">${m.title}</div>
              <div class="list__meta"><span>${pick(m, 'course_title') || ''}</span>${pick(m, 'subject_name') ? html`<span>${m.subject_name}</span>` : ''}<span>${fmtDate(m.created_at)}</span></div></div>
              <div class="list__aside">${materialBadge(m.type)}${url ? html`<a class="btn btn--secondary btn--sm" href="${url}" target="_blank" rel="noopener noreferrer">Open<span class="sr-only"> ${m.title} (new tab)</span></a>` : ''}</div></li>`;
          })}</ul>` : emptyState({ icon: 'file', title: 'No materials yet', compact: true })}
        </section>
        <section class="card card--pad" aria-labelledby="dq-h">
          <div class="row row--between"><h2 id="dq-h" style="font-size:1rem;margin:0">${icon('message', 18)} Doubts</h2>
            <a class="btn btn--primary btn--sm" href="/portal/student/doubts.html">${icon('plus', 14)} Ask a doubt</a></div>
          <p class="text-muted text-sm mb-0" style="margin-top:8px">${openDoubts ? html`You have <strong>${openDoubts}</strong> doubt${openDoubts === 1 ? '' : 's'} waiting for your teacher’s answer.` : 'Stuck on something? Ask your teacher — answers appear here.'}</p>
        </section>
      </div>
    </div>`);
}

withStates(root, async () => {
  const [dash, tests, progress, recordings] = await Promise.all([
    api.get('/student/dashboard'),
    canTests ? api.get('/student/tests').then((t) => (Array.isArray(t) ? t : (t && t.items) || [])).catch(() => null) : Promise.resolve([]),
    api.get('/student/progress').then(normalizeProgress).catch(() => null),
    api.get('/student/recordings').then((r) => (Array.isArray(r) ? r : (r && r.items) || [])).catch(() => null),
  ]);
  return { dash: dash || {}, tests, progress, recordings };
}, render, { skeleton: loadingState({ tiles: 5, rows: 4 }) });
// Refresh the Join buttons' state every 30 s without refetching.
setInterval(() => { if (state && !document.body.classList.contains('has-modal')) render(state); }, 30e3);
