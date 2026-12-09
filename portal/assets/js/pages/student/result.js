// Test result (?id=): score, percentage, correct / wrong / unanswered, per-question review with the
// correct answer and explanation when the teacher allows it.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, raw, setHtml, icon, withStates, loadingState, emptyState, fmtDateTime, fmtScore, fmtPercent, fmtNumber, pick, getQuery,
} from '../../core/ui.js';
import { statTile } from '../shared/render.js';

const { content } = await bootPage({ area: 'student', page: 'tests', permission: 'tests.take', title: 'Test result' });

const KEYS = 'ABCDEF';
const id = getQuery().id;
const back = html`<p class="mb-4"><a href="/portal/student/tests.html" class="text-sm">${icon('chevronLeft', 14)} My tests</a></p>`;

const parseOptions = (o) => {
  if (Array.isArray(o)) return o.map((x) => String(x ?? ''));
  if (typeof o === 'string') { try { const a = JSON.parse(o); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }
  return [];
};
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

function ring(pct) {
  const p = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  const r = 52;
  const c = 2 * Math.PI * r;
  const tone = p >= 60 ? 'var(--c-success)' : p >= 35 ? 'var(--c-warning)' : 'var(--c-danger)';
  return raw(`<svg class="ring" viewBox="0 0 120 120" role="img" aria-label="Percentage ${p.toFixed(1).replace(/\.0$/, '')}%">
    <circle class="ring__track" cx="60" cy="60" r="${r}" fill="none" stroke-width="12"/>
    <circle class="ring__fill" cx="60" cy="60" r="${r}" fill="none" stroke-width="12" style="stroke:${tone}" stroke-dasharray="${(c * p) / 100} ${c}" transform="rotate(-90 60 60)"/>
    <text class="ring__text" x="60" y="67" text-anchor="middle">${Math.round(p)}%</text></svg>`);
}

/** Why correct answers are hidden: answers_visibility 'after_close' | 'never' (v3). */
function hiddenAnswersText(r) {
  const t = r.test || {};
  const mode = pick(t, 'answers_visibility') || pick(r, 'answers_visibility');
  if (mode === 'after_close') {
    const at = pick(t, 'answers_available_at') || pick(r, 'answers_available_at');
    return at ? `Answers will be shown after the test closes (${fmtDateTime(at)}).` : 'Answers will be shown after the test closes.';
  }
  if (mode === 'never') return 'Your teacher has chosen not to show the correct answers and explanations for this test.';
  return 'Your teacher has hidden the correct answers and explanations for this test.';
}

/** A submitted test needs no local answer backup any more (see student/test.js). */
function clearExamBackup(testId) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(`vid-exam:${testId}:`) || k.startsWith(`vid-test-${testId}-`))) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

function render(r) {
  const title = pick(r, 'title', 'test_title') || pick(r.test || {}, 'title') || 'Test result';
  document.title = `${title} · Result · VIDYORA Portal`;
  const a = r.attempt || {};
  const score = num(pick(r, 'score') ?? a.score);
  const max = num(pick(r, 'max_score', 'total_marks') ?? a.max_score);
  let pct = num(pick(r, 'percentage') ?? a.percentage);
  if (pct === null && score !== null && max) pct = (score / max) * 100;
  const qs = (r.questions || r.review || r.items || []).map((q) => ({ ...q, options: parseOptions(q.options) }));
  const showAnswers = qs.some((q) => q.correct_index !== undefined && q.correct_index !== null);
  const correct = num(pick(r, 'correct') ?? a.correct);
  const wrong = num(pick(r, 'wrong') ?? a.wrong);
  const unanswered = num(pick(r, 'unanswered') ?? a.unanswered);
  const submittedAt = pick(r, 'submitted_at') || a.submitted_at;

  setHtml(content, html`${back}
    ${pageHeader(title, [pick(r, 'course_title') || pick(r.test || {}, 'course_title'), pick(r, 'subject_name') || pick(r.test || {}, 'subject_name'), submittedAt ? `Submitted ${fmtDateTime(submittedAt)}` : ''].filter(Boolean).join(' · '))}
    <section class="card card--pad mb-4" aria-label="Score">
      <div class="score-hero">
        ${ring(pct)}
        <div>
          <div class="score-hero__big">${fmtScore(score)} <span class="text-muted" style="font-size:1.2rem;font-weight:600">/ ${fmtScore(max)}</span></div>
          <div class="score-hero__sub">Your score · ${fmtPercent(pct, 1)}</div>
          ${Number(pick(r, 'negative_marks') ?? pick(r.test || {}, 'negative_marks') ?? 0) ? html`<div class="text-xs text-muted mt-0">Includes −${fmtScore(pick(r, 'negative_marks') ?? pick(r.test || {}, 'negative_marks'))} per wrong answer.</div>` : ''}
        </div>
      </div>
    </section>
    <div class="stats">
      ${statTile({ label: 'Correct', value: fmtNumber(correct ?? 0), icon: 'checkCircle', tone: 'success' })}
      ${statTile({ label: 'Wrong', value: fmtNumber(wrong ?? 0), icon: 'x', tone: 'danger' })}
      ${statTile({ label: 'Unanswered', value: fmtNumber(unanswered ?? 0), icon: 'help', tone: 'navy' })}
    </div>
    <section class="card" aria-labelledby="rv-h">
      <div class="card__header"><h2 id="rv-h">Question review</h2></div>
      <div class="card__body">
        ${!showAnswers ? html`<div class="alert alert--info mb-4">${icon('lock', 18)}<div>${hiddenAnswersText(r)} You can still see the answers you chose.</div></div>` : ''}
        ${qs.length ? html`<ol class="q-list" aria-label="Questions">${qs.map(questionReview)}</ol>`
          : emptyState({ icon: 'clipboard', title: 'No question details available', compact: true })}
      </div>
    </section>`);
}

function questionReview(q, i) {
  const yours = num(pick(q, 'your_answer', 'selected', 'answer'));
  const right = num(q.correct_index);
  const known = right !== null;
  let verdict;
  if (yours === null) verdict = html`<span class="badge badge--plain">Not answered</span>`;
  else if (!known) verdict = html`<span class="badge badge--plain badge--info">Answered</span>`;
  else if (yours === right) verdict = html`<span class="badge badge--success">Correct</span>`;
  else verdict = html`<span class="badge badge--danger">Wrong</span>`;
  return html`<li class="q-item">
    <div class="q-item__head">
      <span class="q-item__num" aria-hidden="true">${i + 1}</span>
      <div class="q-item__text"><span class="sr-only">Question ${i + 1}: </span>${q.question}</div>
      ${verdict}
    </div>
    <ul class="q-opts">${q.options.map((o, k) => {
      const isRight = known && k === right;
      const isYoursWrong = k === yours && known && yours !== right;
      const isYours = k === yours;
      return html`<li class="${isRight ? 'is-correct' : ''} ${isYoursWrong ? 'is-wrong' : ''}" ${isYours && !known ? raw('style="outline:2px solid var(--c-teal)"') : ''}>
        <span class="q-opts__key">${KEYS[k]}</span><span>${o}</span>
        <span style="margin-left:auto" class="nowrap text-xs">${isYours ? 'Your answer' : ''}${isYours && isRight ? ' · ' : ''}${isRight ? 'Correct answer' : ''}</span>
      </li>`;
    })}</ul>
    ${q.marks !== undefined ? html`<div class="text-xs text-muted mt-4">${fmtScore(q.marks)} mark${Number(q.marks) === 1 ? '' : 's'}</div>` : ''}
    ${q.explanation ? html`<div class="q-expl"><strong>Explanation:</strong> ${q.explanation}</div>` : ''}
  </li>`;
}

if (!id || !/^\d+$/.test(id)) {
  setHtml(content, html`${back}<div class="card">${emptyState({ icon: 'clipboard', title: 'No test selected' })}</div>`);
} else {
  withStates(content, () => api.get(`/student/tests/${id}/result`), (r) => { clearExamBackup(id); render(r); }, { skeleton: loadingState({ tiles: 3, rows: 4 }) });
}
