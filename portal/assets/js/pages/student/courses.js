// My courses: enrolled batches with course + teacher.
import { bootPage, pageHeader } from '../../core/shell.js';
import { html, setHtml, withStates, icon, emptyState, statusBadge, fmtDate, pick, badge } from '../../core/ui.js';
import { enrolledBatches } from './common.js';

const { content } = await bootPage({ area: 'student', page: 'courses', permission: 'student.self', title: 'My courses' });
setHtml(content, html`${pageHeader('My courses', 'The batches you are enrolled in. Every batch has at most 6 students.')}<div id="list"></div>`);
const list = content.querySelector('#list');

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
        <a class="btn btn--secondary btn--sm" href="/portal/student/timetable.html">${icon('calendar', 15)} Classes</a>
        <a class="btn btn--secondary btn--sm" href="/portal/student/materials.html?course_id=${pick(b, 'course_id') ?? ''}">${icon('file', 15)} Materials</a>
        <a class="btn btn--ghost btn--sm" href="/portal/student/doubts.html?course_id=${pick(b, 'course_id') ?? ''}">${icon('message', 15)} Ask</a>
      </div>
    </article>`;
  })}</div>`);
});
