// Teacher dashboard: own batches, upcoming classes, open doubts.
import { bootPage } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import { firstName, html, setHtml, withStates, loadingState, icon, capacity, statusBadge, emptyState, fmtNumber, badge } from '../../core/ui.js';
import { fetchAll } from '../../core/api.js';
import { classList, statTile } from '../shared/render.js';
import { mountInsights } from '../shared/insights.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'dashboard', permission: 'dashboard.teacher', title: 'Dashboard' });
const first = firstName(user.name);

setHtml(content, html`<div class="welcome"><div><h1>Welcome, ${first}</h1><p>Your batches, classes and student doubts at a glance.</p></div>
  <a class="btn btn--primary" href="/portal/teacher/classes.html">${icon('plus', 16)} Schedule a class</a></div><div id="dash"></div>
  ${hasPermission(user, 'reports.read') ? html`<section id="insights" class="insights"></section>` : ''}`);
const root = content.querySelector('#dash');
// §36: only when an admin granted teachers reports.read — the API scopes the numbers to this teacher's batches.
const insightsEl = content.querySelector('#insights');
if (insightsEl) mountInsights(insightsEl, user, { title: 'My batches — insights' });

// Re-render every minute so "Join" buttons become active on time.
let data = null;
function render(d) {
  data = d;
  const batches = d.batches || [];
  const upcoming = d.upcoming_classes || [];
  const openDoubts = Number(d.open_doubts) || 0;
  const students = batches.reduce((s, b) => s + (Number(b.enrolled_count) || 0), 0);
  const tests = d._tests;
  const drafts = tests ? tests.filter((t) => t.status === 'draft') : [];
  const published = tests ? tests.filter((t) => t.status === 'published') : [];
  const attempts = tests ? tests.reduce((s, t) => s + (Number(t.attempt_count) || 0), 0) : 0;
  const recentTests = tests ? tests.filter((t) => t.status !== 'draft' && Number(t.attempt_count)).sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0)).slice(0, 5) : [];
  setHtml(root, html`
    <div class="stats">
      ${statTile({ label: 'My batches', value: fmtNumber(batches.length), icon: 'layers', href: '/portal/teacher/batches.html' })}
      ${statTile({ label: 'Students', value: fmtNumber(students), icon: 'grad', tone: 'navy' })}
      ${statTile({ label: 'Upcoming classes', value: fmtNumber(upcoming.length), icon: 'video', href: '/portal/teacher/classes.html' })}
      ${statTile({ label: 'Open doubts', value: fmtNumber(openDoubts), icon: 'message', tone: openDoubts ? 'warning' : '', href: '/portal/teacher/doubts.html' })}
      ${tests ? html`${statTile({ label: 'Live tests', value: fmtNumber(published.length), icon: 'clipboard', tone: 'success', href: '/portal/teacher/tests.html?status=published' })}
        ${statTile({ label: 'Test attempts', value: fmtNumber(attempts), icon: 'award', tone: 'info', href: '/portal/teacher/tests.html' })}
        ${statTile({ label: 'Draft tests', value: fmtNumber(drafts.length), icon: 'edit', tone: drafts.length ? 'warning' : 'navy', href: '/portal/teacher/tests.html?status=draft' })}` : ''}
    </div>
    <div class="grid grid-2" style="align-items:start">
      <section class="card" aria-labelledby="up-h">
        <div class="card__header"><h2 id="up-h">Upcoming classes</h2><a class="btn btn--ghost btn--sm" href="/portal/teacher/classes.html">Manage ${icon('chevronRight', 14)}</a></div>
        ${classList(upcoming, { join: true })}
      </section>
      <section class="card" aria-labelledby="b-h">
        <div class="card__header"><h2 id="b-h">My batches</h2><a class="btn btn--ghost btn--sm" href="/portal/teacher/batches.html">View all ${icon('chevronRight', 14)}</a></div>
        ${batches.length ? html`<ul class="list">${batches.map((b) => html`<li class="list__item">
            <div class="list__main"><div class="list__title">${b.name}</div><div class="list__meta"><span>${b.course_title || ''}</span>${b.schedule_note ? html`<span>${b.schedule_note}</span>` : ''}</div></div>
            <div class="list__aside">${capacity(b.enrolled_count, b.max_students)}${statusBadge(b.status || 'active')}</div></li>`)}</ul>`
          : emptyState({ icon: 'layers', title: 'No batches assigned yet', text: 'An administrator will assign batches to you.', compact: true })}
      </section>
    </div>
    ${tests ? html`<section class="card mt-6" aria-labelledby="tr-h">
      <div class="card__header"><h2 id="tr-h">Tests to review</h2><a class="btn btn--ghost btn--sm" href="/portal/teacher/tests.html">All tests ${icon('chevronRight', 14)}</a></div>
      ${recentTests.length ? html`<ul class="list">${recentTests.map((t) => html`<li class="list__item">
          <div class="list__main"><div class="list__title">${t.title}</div><div class="list__meta"><span>${t.course_title || ''}</span>${t.batch_name ? html`<span>${t.batch_name}</span>` : ''}<span>${fmtNumber(t.question_count)} questions</span></div></div>
          <div class="list__aside">${badge(`${fmtNumber(t.attempt_count)} attempt${Number(t.attempt_count) === 1 ? '' : 's'}`, 'teal')}${statusBadge(t.status)}
            <a class="btn btn--secondary btn--sm" href="/portal/teacher/test-edit.html?id=${t.id}">Open</a></div></li>`)}</ul>`
        : emptyState({ icon: 'clipboard', title: drafts.length ? `${drafts.length} draft test${drafts.length === 1 ? '' : 's'} waiting to be published` : 'No attempts yet', text: 'Publish a test and student attempts will show up here.', compact: true,
          action: html`<a class="btn btn--primary btn--sm" href="/portal/teacher/tests.html">${icon('plus', 15)} Create a test</a>` })}
    </section>` : ''}
    ${openDoubts ? html`<div class="alert alert--warning mt-6">${icon('message', 18)}<div>You have <strong>${openDoubts}</strong> open doubt${openDoubts === 1 ? '' : 's'} waiting for an answer. <a href="/portal/teacher/doubts.html">Answer now →</a></div></div>` : ''}`);
}
withStates(root, async () => {
  const [d, tests] = await Promise.all([
    api.get('/dashboard/teacher'),
    hasPermission(user, 'tests.read') ? fetchAll('/tests').catch(() => null) : Promise.resolve(null),
  ]);
  return { ...(d || {}), _tests: tests };
}, render, { skeleton: loadingState({ tiles: 7, rows: 4 }) });
setInterval(() => { if (data && !document.body.classList.contains('has-modal')) render(data); }, 60e3);
