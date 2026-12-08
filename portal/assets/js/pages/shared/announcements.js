// Broadcast announcements (POST /notifications/broadcast). Admin: everyone / all students / all teachers / a batch.
// Teacher: only their own batches (the backend enforces this too).
import { pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { html, setHtml, icon, renderField, formAlert, bindForm, toast, withStates, loadingState, emptyState, safeLink, fmtNumber, pick } from '../../core/ui.js';
import { allBatches } from './lookups.js';

const AUDIENCES = [
  { value: 'all_students', label: 'All students' },
  { value: 'all_teachers', label: 'All teachers' },
  { value: 'everyone', label: 'Everyone (students, teachers and admins)' },
  { value: 'batch', label: 'One batch' },
];

export function announcementsPage({ content, area }) {
  const teacher = area === 'teacher';
  setHtml(content, html`${pageHeader('Announcements', teacher
    ? 'Send a notification to the students of one of your batches.'
    : 'Send an in-app notification to students, teachers or a single batch.')}
    <div class="grid grid-3" style="align-items:start">
      <section class="card" style="grid-column: span 2" aria-labelledby="an-h">
        <div class="card__header"><h2 id="an-h">${icon('megaphone', 16)} New announcement</h2></div>
        <div class="card__body" id="form-box"></div>
      </section>
      <aside class="stack">
        <section class="card card--pad" aria-labelledby="pv-h">
          <h2 id="pv-h" style="font-size:1rem">Preview</h2>
          <p class="text-xs text-muted">How it appears in the notification bell.</p>
          <div class="card" id="preview"></div>
        </section>
        <section class="card card--pad text-sm text-muted">
          <strong style="color:var(--c-ink)">Tips</strong>
          <ul style="padding-left:18px;margin:8px 0 0">
            <li>Keep the title short — it’s what people see first.</li>
            <li>Optionally add a link to a portal page (e.g. <code>/portal/student/tests.html</code>) so people can act on it — only <code>/portal/…</code> paths are accepted.</li>
            <li>Announcements can’t be edited or recalled once sent.</li>
          </ul>
        </section>
      </aside>
    </div>`);
  const box = content.querySelector('#form-box');
  const preview = content.querySelector('#preview');

  withStates(box, () => allBatches().catch(() => []), (batches) => {
    if (teacher && !batches.length) {
      setHtml(box, emptyState({ icon: 'layers', title: 'No batches assigned yet', text: 'You can send announcements once you teach a batch.', compact: true }));
      return;
    }
    const audiences = teacher ? AUDIENCES.filter((a) => a.value === 'batch') : AUDIENCES;
    const fields = [
      { name: 'audience', label: 'Send to', type: 'select', required: true, value: teacher ? 'batch' : 'all_students', options: audiences, disabled: teacher && audiences.length === 1 },
      { name: 'batch_id', label: 'Batch', type: 'select', numeric: true, placeholder: 'Select batch', options: batches.map((b) => ({ value: b.id, label: `${b.name}${b.course_title ? ` — ${b.course_title}` : ''}` })) },
      { name: 'title', label: 'Title', required: true, maxlength: 150, full: true, placeholder: 'e.g. Physics class moved to 6 pm tomorrow' },
      { name: 'body', label: 'Message', type: 'textarea', required: true, rows: 5, maxlength: 2000, full: true },
      { name: 'link', label: 'Link (optional)', maxlength: 500, full: true, placeholder: '/portal/student/timetable.html', help: 'Optional page inside the portal — must start with /portal/ (external links are not allowed).' },
    ];
    setHtml(box, html`<form class="form" id="an-form">${formAlert()}<div class="form-grid">${fields.map(renderField)}</div>
      <div class="form-actions"><button type="submit" class="btn btn--primary">${icon('send', 16)} Send announcement</button></div></form>`);
    const form = box.querySelector('#an-form');
    const aud = form.elements.audience;
    const batchSel = form.elements.batch_id;
    const batchField = form.querySelector('[data-field="batch_id"]');
    const syncAudience = () => {
      const isBatch = (teacher ? 'batch' : aud.value) === 'batch';
      batchField.hidden = !isBatch;
      batchSel.required = isBatch;
    };
    aud.addEventListener('change', syncAudience);
    syncAudience();

    const renderPreview = () => {
      const t = form.elements.title.value.trim();
      const b = form.elements.body.value.trim();
      setHtml(preview, html`<div class="notif notif--unread"><span class="notif__icon" aria-hidden="true">${icon('megaphone', 16)}</span>
        <span class="notif__main"><span class="notif__title">${t || 'Your title'}</span><span class="notif__body notif__body--clamp">${b || 'Your message…'}</span><span class="notif__time">just now</span></span>
        <span class="notif__dot" aria-hidden="true"></span></div>`);
    };
    form.addEventListener('input', renderPreview);
    renderPreview();

    bindForm(form, {
      fields,
      onSubmit: async (v) => {
        const link = (v.link || '').trim();
        if (link && !(/^\/portal\/[^\s\\]*$/.test(link) && !link.startsWith('//') && !link.includes('..') && safeLink(link))) {
          throw Object.assign(new Error('Please check the link.'), { details: [{ field: 'link', message: 'Use a portal page path starting with /portal/ (e.g. /portal/student/tests.html). External links aren’t allowed.' }] });
        }
        const body = { title: v.title, body: v.body, audience: teacher ? 'batch' : v.audience };
        if (link) body.link = link;
        if (body.audience === 'batch') body.batch_id = v.batch_id;
        const res = await api.post('/notifications/broadcast', body);
        const n = pick(res || {}, 'sent', 'count', 'recipients', 'recipient_count');
        toast(typeof n === 'number' ? `Announcement sent to ${fmtNumber(n)} ${n === 1 ? 'person' : 'people'}.` : 'Announcement sent.');
        form.elements.title.value = '';
        form.elements.body.value = '';
        form.elements.link.value = '';
        renderPreview();
        form.elements.title.focus();
      },
    });
  }, { skeleton: loadingState({ rows: 3 }) });
}
