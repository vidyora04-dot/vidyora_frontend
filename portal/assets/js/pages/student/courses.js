// My courses: enrolled batches with course + teacher.
import { bootPage, pageHeader } from '../../core/shell.js';
import { html, setHtml, withStates, icon, emptyState, statusBadge, fmtDate, fmtRelative, pick, badge, meter } from '../../core/ui.js';
import { api } from '../../core/api.js';
import { enrolledBatches } from './common.js';

const { content } = await bootPage({ area: 'student', page: 'courses', permission: 'student.self', title: 'My courses' });
setHtml(content, html`${pageHeader('My courses', 'The batches you are enrolled in. Every batch has at most 6 students.')}<section id="learning" aria-label="Course lessons" hidden></section><div id="list"></div>`);
const list = content.querySelector('#list');
const learning = content.querySelector('#learning');

// §39 course player: per-course lesson progress + Start/Continue learning (courses with a curriculum only).
function minutes(n) {
  const m = Math.round(Number(n));
  if (!Number.isFinite(m) || m <= 0) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}
async function loadLearning() {
  let items;
  try {
    const d = await api.get('/student/learning');
    items = Array.isArray(d) ? d : (d && d.items) || [];
  } catch (err) {
    if (err && err.status !== 401) console.warn('learning progress unavailable', err.message);
    return; // the batch cards below still work
  }
  if (!items.length) return;
  setHtml(learning, html`<h2 class="section-title" style="font-size:1.05rem;margin:0 0 var(--sp-3)">Continue learning</h2>
    <div class="grid grid-auto" style="margin-bottom:var(--sp-6)">${items.map((c) => {
      const p = c.progress || {};
      const started = (Number(p.completed) || 0) > 0 || !!c.last_activity_at;
      const href = `/portal/learn?course=${encodeURIComponent(c.course_id)}${c.resume_lesson_id ? `&lesson=${encodeURIComponent(c.resume_lesson_id)}` : ''}`;
      const dur = minutes(c.duration_min);
      return html`<article class="card card--accent" data-learning-course="${c.course_id}">
        <div class="card__body">
          <div class="row row--between"><span class="text-xs text-muted">${c.category_name || 'Course'}</span>${c.status === 'archived' ? badge('No longer offered', 'navy') : ''}</div>
          <h3 style="font-size:1.1rem;margin:6px 0 2px">${c.title}</h3>
          <p class="text-muted text-sm">${c.module_count} ${c.module_count === 1 ? 'module' : 'modules'} · ${c.lesson_count} ${c.lesson_count === 1 ? 'lesson' : 'lessons'}${dur ? ` · ${dur}` : ''}</p>
          <div data-course-progress="${c.course_id}">${meter(p.percent ?? 0, { label: `${c.title}: course progress`, tone: 'good' })}</div>
          <p class="text-xs text-muted" style="margin:6px 0 0">${p.completed ?? 0} of ${p.total ?? c.lesson_count} lessons completed${c.last_activity_at ? ` · last studied ${fmtRelative(c.last_activity_at)}` : ''}</p>
        </div>
        <div class="card__footer row">
          <a class="btn btn--primary btn--sm" href="${href}" data-continue-course="${c.course_id}">${icon('play', 15)} ${started ? 'Continue learning' : 'Start learning'}</a>
        </div>
      </article>`;
    })}</div>
    <h2 class="section-title" style="font-size:1.05rem;margin:0 0 var(--sp-3)">My batches</h2>`);
  learning.hidden = false;
}
loadLearning();

withStates(list, enrolledBatches, (items) => {
  if (!items.length) {
    setHtml(list, html`<div class="card">${emptyState({ icon: 'grad', title: 'You’re not enrolled in any batch yet',
      text: 'Explore courses on our website and book a free demo — our team will enrol you in a batch.',
      action: html`<a class="btn btn--primary" href="/">${icon('external', 16)} Explore courses</a>` })}</div>`);
    return;
  }
  setHtml(list, html`<div class="grid grid-auto">${items.map((b) => {
    const subjects = Array.isArray(b.subjects) ? b.subjects : [];
    return html`<article class="card card--accent">
      <div class="card__body">
        <div class="row row--between"><span class="text-xs text-muted">${pick(b, 'category_name') || 'Course'}</span>${statusBadge(pick(b, 'batch_status', 'status') || 'active')}</div>
        <h2 style="font-size:1.1rem;margin:6px 0 2px">${pick(b, 'course_title', 'title')}</h2>
        <p class="text-muted text-sm">${pick(b, 'batch_name', 'name')}</p>
        <dl class="kv">
          <dt>Teacher</dt><dd>${pick(b, 'teacher_name') || 'To be assigned'}</dd>
          ${pick(b, 'schedule_note') ? html`<dt>Schedule</dt><dd>${b.schedule_note}</dd>` : ''}
          ${pick(b, 'start_date') ? html`<dt>Started</dt><dd>${fmtDate(b.start_date)}</dd>` : ''}
          ${pick(b, 'enrolled_count') ? html`<dt>Batch size</dt><dd>${b.enrolled_count}${b.max_students ? ` of ${b.max_students}` : ''} students</dd>` : ''}
        </dl>
        ${subjects.length ? html`<div class="chips mt-4">${subjects.map((s) => badge(s.name || s, ''))}</div>` : ''}
      </div>
      <div class="card__footer row">
        <a class="btn btn--secondary btn--sm" href="/portal/student/timetable">${icon('calendar', 15)} Classes</a>
        <a class="btn btn--secondary btn--sm" href="/portal/student/materials?course_id=${pick(b, 'course_id') ?? ''}">${icon('file', 15)} Materials</a>
        <a class="btn btn--ghost btn--sm" href="/portal/student/doubts?course_id=${pick(b, 'course_id') ?? ''}">${icon('message', 15)} Ask</a>
      </div>
    </article>`;
  })}</div>`);
});
