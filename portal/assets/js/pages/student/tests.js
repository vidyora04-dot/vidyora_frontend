// Student tests: cards grouped by state (in progress, available, upcoming, completed, missed)
// with Start (confirm with rules) / Resume / View result.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, withStates, loadingState, icon, emptyState, badge, openModal, fmtDateTime, fmtRelative,
  fmtNumber, fmtScore, fmtPercent, pick, delegate,
} from '../../core/ui.js';

const { content } = await bootPage({ area: 'student', page: 'tests', permission: 'tests.take', title: 'Tests' });

const TYPE_LABELS = { chapter: 'Chapter test', weekly: 'Weekly test', monthly: 'Monthly test', mock: 'Mock test', practice: 'Practice' };
const GROUPS = [
  { state: 'in_progress', title: 'In progress', tone: 'info' },
  { state: 'available', title: 'Available now', tone: 'success' },
  { state: 'upcoming', title: 'Upcoming', tone: 'navy' },
  { state: 'submitted', title: 'Completed', tone: 'teal' },
  { state: 'missed', title: 'Missed', tone: 'danger' },
];
let byId = new Map();

setHtml(content, html`${pageHeader('Tests', 'Chapter, weekly, monthly and mock tests from your courses. Scores are calculated instantly.')}
  <div id="list" aria-live="polite"></div>`);
const list = content.querySelector('#list');

const testHref = (t) => `/portal/student/test?id=${encodeURIComponent(t.id)}`;
const resultHref = (t) => `/portal/student/result?id=${encodeURIComponent(t.id)}`;

function windowText(t) {
  if (t.state === 'upcoming' && t.available_from) return `Opens ${fmtDateTime(t.available_from)} (${fmtRelative(t.available_from)})`;
  if (t.available_until && (t.state === 'available' || t.state === 'in_progress')) return `Closes ${fmtDateTime(t.available_until)} (${fmtRelative(t.available_until)})`;
  if (t.state === 'missed' && t.available_until) return `Closed ${fmtDateTime(t.available_until)}`;
  return '';
}

function card(t) {
  const a = t.attempt || null;
  const pct = a ? pick(a, 'percentage') ?? (Number(a.max_score) ? (Number(a.score) / Number(a.max_score)) * 100 : null) : null;
  let action;
  if (t.state === 'available') action = html`<button type="button" class="btn btn--primary btn--sm" data-start="${t.id}">${icon('play', 15)} Start test</button>`;
  else if (t.state === 'in_progress') action = html`<a class="btn btn--primary btn--sm" href="${testHref(t)}">${icon('play', 15)} Resume</a>`;
  else if (t.state === 'submitted') action = html`<a class="btn btn--secondary btn--sm" href="${resultHref(t)}">${icon('award', 15)} View result</a>`;
  else if (t.state === 'upcoming') action = html`<button type="button" class="btn btn--secondary btn--sm" disabled>${icon('clock', 15)} Not open yet</button>`;
  else action = html`<span class="text-xs text-muted">Not attempted</span>`;
  const w = windowText(t);
  return html`<article class="card card--pad test-card">
    <div class="row row--between"><span class="text-xs text-muted">${TYPE_LABELS[t.type] || 'Test'}</span>
      ${t.state === 'submitted' && pct !== null && pct !== undefined ? badge(fmtPercent(pct, 1), Number(pct) >= 60 ? 'success' : Number(pct) >= 35 ? 'warning' : 'danger') : ''}</div>
    <h3>${t.title}</h3>
    <div class="test-card__meta">
      <span>${pick(t, 'course_title') || ''}</span>${pick(t, 'subject_name') ? html`<span>${t.subject_name}</span>` : ''}
    </div>
    <div class="test-card__meta">
      <span>${icon('timer', 14)} ${t.duration_min || '—'} min</span>
      <span>${fmtNumber(t.question_count ?? 0)} questions</span>
      <span>${fmtScore(t.total_marks ?? 0)} marks</span>
    </div>
    ${w ? html`<div class="text-xs text-muted">${w}</div>` : ''}
    ${t.state === 'submitted' && a && a.score !== undefined ? html`<div class="text-sm">Score: <strong>${fmtScore(a.score)}</strong> / ${fmtScore(a.max_score ?? t.total_marks)}</div>` : ''}
    <div class="test-card__foot">${action}</div>
  </article>`;
}

function render(items) {
  byId = new Map(items.map((t) => [String(t.id), t]));
  if (!items.length) {
    setHtml(list, html`<div class="card">${emptyState({ icon: 'clipboard', title: 'No tests yet', text: 'When your teachers publish tests for your courses, they appear here.' })}</div>`);
    return;
  }
  const known = new Set(GROUPS.map((g) => g.state));
  const groups = GROUPS.map((g) => ({ ...g, items: items.filter((t) => t.state === g.state) }));
  const other = items.filter((t) => !known.has(t.state));
  if (other.length) groups.push({ state: 'other', title: 'Other', tone: '', items: other });
  setHtml(list, groups.filter((g) => g.items.length).map((g) => html`<section class="section" aria-labelledby="g-${g.state}">
    <h2 class="date-group__title" id="g-${g.state}">${g.title} <span class="badge badge--plain ${g.tone ? `badge--${g.tone}` : ''}">${g.items.length}</span></h2>
    <div class="grid grid-auto">${g.items.map(card)}</div>
  </section>`));
}

function confirmStart(t) {
  const neg = Number(pick(t, 'negative_marks'));
  const m = openModal({
    title: `Start “${t.title}”?`,
    description: [pick(t, 'course_title'), pick(t, 'subject_name')].filter(Boolean).join(' · '),
    body: html`<dl class="kv mb-4">
        <dt>Duration</dt><dd>${t.duration_min || '—'} minutes</dd>
        <dt>Questions</dt><dd>${fmtNumber(t.question_count ?? 0)}</dd>
        <dt>Total marks</dt><dd>${fmtScore(t.total_marks ?? 0)}</dd>
        ${Number.isFinite(neg) ? html`<dt>Negative marking</dt><dd>${neg ? `−${fmtScore(neg)} for each wrong answer` : 'None'}</dd>` : ''}
        ${t.available_until ? html`<dt>Closes</dt><dd>${fmtDateTime(t.available_until)}</dd>` : ''}
      </dl>
      ${t.instructions ? html`<div class="divider-label">Instructions</div><p class="pre-wrap text-sm">${t.instructions}</p>` : ''}
      <div class="alert alert--warning">${icon('alert', 18)}<div>The timer starts as soon as you begin and keeps running even if you close the page. You get <strong>one attempt</strong>; the test is submitted automatically when time runs out.</div></div>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Not now</button>
      <a class="btn btn--primary" href="${testHref(t)}" data-go>${icon('play', 16)} Start now</a>`,
    initialFocus: '[data-go]',
  });
  return m;
}

delegate(content, 'click', '[data-start]', (e, el) => { const t = byId.get(el.dataset.start); if (t) confirmStart(t); });

withStates(list, async () => {
  const d = await api.get('/student/tests');
  return Array.isArray(d) ? d : (d && d.items) || [];
}, (items) => {
  render(items);
  // Deep link from the dashboard: /portal/student/tests#start-<id> opens the start dialog.
  const m = /^#start-(\d+)$/.exec(window.location.hash);
  if (m) {
    history.replaceState(null, '', window.location.pathname);
    const t = byId.get(m[1]);
    if (t && t.state === 'available') confirmStart(t);
  }
}, { skeleton: loadingState({ rows: 4 }) });
