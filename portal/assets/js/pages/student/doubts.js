// Student doubts: ask form (enrolled courses only) + list with status/answers + AI study assistant card (/ai/status).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, upload } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, withStates, loadingState, icon, emptyState, statusBadge, fmtDateTime, fmtRelative, renderField,
  formAlert, bindForm, toast, setSelectOptions, getQuery, pick, renderTabs, bindTabs,
} from '../../core/ui.js';
import { enrolledCourses, subjectsFor } from './common.js';
import { filePicker, wireFilePicker, fileLink } from '../shared/filepick.js';

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp'];
const IMAGE_MAX = 10 * 1024 * 1024;

const { user, content } = await bootPage({ area: 'student', page: 'doubts', permission: 'student.self', title: 'Doubts' });
const canAsk = hasPermission(user, 'doubts.ask');
const q = getQuery();
let filter = 'all';
let allDoubts = [];

setHtml(content, html`${pageHeader('Doubts', 'Ask your teachers anything about your course. You’ll see their answer here.')}
  <div class="grid grid-3" style="align-items:start">
    <div class="stack" style="grid-column: span 2">
      <section class="card" aria-labelledby="list-h">
        <div class="card__header"><h2 id="list-h">My doubts</h2></div>
        <div style="padding:0 20px" id="tabs">${renderTabs([{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'answered', label: 'Answered' }], filter, 'Filter doubts')}</div>
        <div id="list" aria-live="polite"></div>
      </section>
    </div>
    <div class="stack">
      ${canAsk ? html`<section class="card" aria-labelledby="ask-h">
        <div class="card__header"><h2 id="ask-h">${icon('plus', 16)} Ask a doubt</h2></div>
        <div class="card__body" id="ask"></div>
      </section>` : ''}
      ${hasPermission(user, 'ai.use') ? html`<section class="ai-panel" aria-labelledby="ai-h" id="ai-card">
        <div class="ai-panel__head">${icon('sparkles', 20)}<h2 id="ai-h">AI study assistant</h2><span data-ai-badge></span></div>
        <div data-ai-body><p class="text-sm text-muted mb-0">Checking availability…</p></div>
      </section>` : ''}
    </div>
  </div>`);

const list = content.querySelector('#list');
bindTabs(content.querySelector('#tabs'), (v) => { filter = v; renderList(); });

function renderList() {
  const items = allDoubts.filter((d) => filter === 'all' || (d.status || 'open') === filter);
  if (!items.length) {
    setHtml(list, emptyState({ icon: 'message', title: filter === 'answered' ? 'No answered doubts yet' : filter === 'open' ? 'No open doubts' : 'You haven’t asked any doubts yet',
      text: canAsk && filter !== 'answered' ? 'Use the form to ask your first question.' : '', compact: true }));
    return;
  }
  setHtml(list, html`${items.map((d) => html`<article class="doubt">
    <div class="row row--between">
      <div class="list__meta"><strong style="color:var(--c-ink)">${pick(d, 'course_title') || 'Course'}</strong>${pick(d, 'subject_name') ? html`<span>${d.subject_name}</span>` : ''}
        <span title="${fmtDateTime(d.created_at)}">Asked ${fmtRelative(d.created_at)}</span></div>
      ${statusBadge(d.status || 'open', d.status === 'answered' ? 'Answered' : 'Waiting for teacher')}
    </div>
    <p class="doubt__q">${d.question}</p>
    ${d.has_attachment ? html`<div class="doubt__files">${fileLink(d.attachment_url, { name: d.attachment_name || 'Your image', mime: d.attachment_mime || 'image/png', label: 'Your image' })}</div>` : ''}
    ${d.answer ? html`<div class="doubt__a"><span class="doubt__a-label">${icon('user', 13)} Teacher’s answer${pick(d, 'answered_by_name') ? ` — ${d.answered_by_name}` : ''}${d.answered_at ? ` · ${fmtDateTime(d.answered_at)}` : ''}</span>${d.answer}
      ${d.has_answer_attachment ? html`<div class="doubt__files">${fileLink(d.answer_attachment_url, { name: d.answer_attachment_name || 'Attachment', mime: d.answer_attachment_mime, label: d.answer_attachment_name || 'Teacher’s attachment' })}</div>` : ''}</div>` : ''}
  </article>`)}`);
}

function loadList() {
  return withStates(list, async () => {
    const d = await api.get('/student/doubts', { limit: 100 });
    return Array.isArray(d) ? d : (d && d.items) || [];
  }, (items) => {
    allDoubts = items.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    renderList();
  }, { skeleton: loadingState({ rows: 3 }), compact: true });
}

async function setupAsk() {
  const box = content.querySelector('#ask');
  if (!box) return;
  await withStates(box, enrolledCourses, (courses) => {
    if (!courses.length) {
      setHtml(box, emptyState({ icon: 'grad', title: 'Not enrolled yet', text: 'You can ask doubts once you are enrolled in a course.', compact: true }));
      return;
    }
    const fields = [
      { name: 'course_id', label: 'Course', type: 'select', required: true, numeric: true, options: courses.map((c) => ({ value: c.id, label: c.title })),
        value: courses.some((c) => String(c.id) === q.course_id) ? q.course_id : (courses.length === 1 ? courses[0].id : ''), placeholder: courses.length > 1 ? 'Select course' : undefined },
      { name: 'subject_id', label: 'Subject (optional)', type: 'select', numeric: true, placeholder: 'Select subject', options: [] },
      { name: 'question', label: 'Your question', type: 'textarea', required: true, minlength: 10, maxlength: 2000, rows: 5,
        placeholder: 'Describe what you’re stuck on. Include the chapter, question number or what you tried.', help: 'At least 10 characters.' },
    ];
    setHtml(box, html`<form class="form" id="ask-form">${formAlert()}${fields.map(renderField)}
      ${filePicker({ name: 'image', label: 'Photo of the question (optional)', exts: IMAGE_EXTS, maxBytes: IMAGE_MAX, compact: true })}
      <button type="submit" class="btn btn--primary btn--block">${icon('message', 16)} Send to teacher</button></form>`);
    const form = box.querySelector('#ask-form');
    const picker = wireFilePicker(form.querySelector('[data-filepick="image"]'), { exts: IMAGE_EXTS, maxBytes: IMAGE_MAX });
    const cSel = form.elements.course_id;
    const sSel = form.elements.subject_id;
    const fill = async () => {
      const c = courses.find((x) => String(x.id) === cSel.value);
      const subjects = c ? await subjectsFor(c) : [];
      setSelectOptions(sSel, subjects.map((s) => ({ value: s.id, label: s.name })), { placeholder: subjects.length ? 'Select subject' : 'No subjects listed' });
      sSel.disabled = !subjects.length;
    };
    cSel.addEventListener('change', fill);
    fill();
    bindForm(form, {
      fields,
      onSubmit: async (v) => {
        if (picker.validate()) throw Object.assign(new Error('Please fix the image.'), { details: [] });
        if (picker.file) {
          const fd = new FormData();
          Object.entries(v).forEach(([k, val]) => { if (val !== null && val !== undefined) fd.append(k, String(val)); });
          fd.append('image', picker.file, picker.file.name);
          picker.setProgress(0);
          try { await upload('/student/doubts', fd, { onProgress: (f) => picker.setProgress(f), maxLabel: '10 MB' }); } finally { picker.setProgress(null); }
        } else {
          await api.post('/student/doubts', v);
        }
        picker.reset();
        form.elements.question.value = '';
        toast('Doubt sent. Your teacher will answer soon.');
        filter = 'all';
        setHtml(content.querySelector('#tabs'), renderTabs([{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'answered', label: 'Answered' }], filter, 'Filter doubts'));
        loadList();
      },
    });
  }, { skeleton: loadingState({ rows: 2 }), compact: true });
}

/** AI study assistant card: reflects GET /ai/status (on → link + today's usage; off → teachers are in Doubts). */
async function loadAiCard() {
  const card = content.querySelector('#ai-card');
  if (!card) return;
  const body = card.querySelector('[data-ai-body]');
  const badgeEl = card.querySelector('[data-ai-badge]');
  let s = null;
  try { s = await api.get('/ai/status'); } catch (err) { s = err && err.status === 503 ? { enabled: false } : null; }
  if (!s) { setHtml(body, html`<p class="text-sm text-muted mb-0">The AI assistant’s status couldn’t be loaded. Your teachers are always available here in Doubts.</p>`); return; }
  if (!s.enabled) {
    setHtml(badgeEl, html`<span class="badge badge--plain">Off</span>`);
    setHtml(body, html`<p class="text-sm mb-0">AI assistant is not switched on yet — your teachers are available in Doubts</p>`);
    return;
  }
  const limit = Number(s.daily_limit) || 0;
  const used = Number(s.used_today) || 0;
  setHtml(badgeEl, html`<span class="badge badge--success badge--plain">Available</span>`);
  setHtml(body, html`<p class="text-sm">Get instant, step-by-step explanations while you wait for your teacher.</p>
    <ul class="mb-0">
      <li>Every answer is clearly <strong>labelled AI-generated</strong>.</li>
      <li>Not sure about an answer? Use <strong>Ask my teacher</strong> to send it here as a doubt.</li>
    </ul>
    ${limit ? html`<p class="text-xs text-muted">${used} of ${limit} questions used today</p>` : ''}
    <a class="btn btn--primary btn--block mt-4" href="/portal/ai.html">${icon('sparkles', 16)} Open AI study assistant</a>`);
}

loadList();
setupAsk();
loadAiCard();
