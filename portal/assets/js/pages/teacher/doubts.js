// Teacher doubts: open/answered tabs, inline answer form.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, upload } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTabs, bindTabs, renderPagination, emptyState, toast,
  fmtDateTime, fmtRelative, statusBadge, delegate, getQuery, setQuery, bindForm, formAlert, renderField, pick,
} from '../../core/ui.js';
import { filePicker, wireFilePicker, fileLink } from '../shared/filepick.js';

const ANSWER_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'pdf'];
const ANSWER_MAX = 10 * 1024 * 1024;

const { content } = await bootPage({ area: 'teacher', page: 'doubts', permission: 'doubts.answer', title: 'Doubts' });
const q = getQuery();
const state = { status: q.status === 'answered' ? 'answered' : 'open', page: Number(q.page) || 1, limit: 20 };

setHtml(content, html`
  ${pageHeader('Student doubts', 'Questions from students in your batches. Clear, step-by-step answers help the most.')}
  <div id="tabs">${renderTabs([{ value: 'open', label: 'Open' }, { value: 'answered', label: 'Answered' }], state.status, 'Doubt status')}</div>
  <section class="card" id="list" aria-live="polite"></section>`);
const list = content.querySelector('#list');
bindTabs(content.querySelector('#tabs'), (v) => { state.status = v; state.page = 1; load(); });

function doubtCard(d) {
  const meta = [pick(d, 'student_name'), pick(d, 'course_title'), pick(d, 'subject_name')].filter(Boolean);
  return html`<article class="doubt" id="doubt-${d.id}">
    <div class="row row--between">
      <div class="list__meta">${meta.map((m, i) => (i === 0 ? html`<strong style="color:var(--c-ink)">${m}</strong>` : html`<span>${m}</span>`))}
        <span title="${fmtDateTime(d.created_at)}">${fmtRelative(d.created_at)}</span></div>
      ${statusBadge(d.status || 'open')}
    </div>
    <p class="doubt__q">${d.question}</p>
    ${d.has_attachment ? html`<div class="doubt__files">${fileLink(d.attachment_url, { name: d.attachment_name || 'Student image', mime: d.attachment_mime || 'image/png', label: 'Student’s image' })}</div>` : ''}
    ${d.answer ? html`<div class="doubt__a"><span class="doubt__a-label">Answer${pick(d, 'answered_by_name') ? ` by ${d.answered_by_name}` : ''}${d.answered_at ? ` · ${fmtDateTime(d.answered_at)}` : ''}</span>${d.answer}
      ${d.has_answer_attachment ? html`<div class="doubt__files">${fileLink(d.answer_attachment_url, { name: d.answer_attachment_name || 'Attachment', mime: d.answer_attachment_mime, label: d.answer_attachment_name || 'Attachment' })}</div>` : ''}</div>` : ''}
    ${d.status !== 'answered' ? html`<form class="form mt-4" data-answer="${d.id}">
      ${formAlert()}
      ${renderField({ name: 'answer', label: 'Your answer', type: 'textarea', required: true, minlength: 2, maxlength: 5000, rows: 4, placeholder: 'Explain step by step…' })}
      ${filePicker({ name: 'attachment', label: 'Attach an image or PDF (optional)', exts: ANSWER_EXTS, maxBytes: ANSWER_MAX, compact: true })}
      <div class="form-actions"><button type="submit" class="btn btn--primary">${icon('check', 16)} Post answer</button></div>
    </form>` : ''}
  </article>`;
}

function load() {
  setQuery({ status: state.status === 'answered' ? 'answered' : '', page: state.page > 1 ? state.page : '' });
  return withStates(list, async () => {
    const res = await api.list('/doubts', { status: state.status, page: state.page, limit: state.limit });
    return { items: res.items.filter((d) => !d.status || d.status === state.status), meta: res.meta };
  }, ({ items, meta }) => {
    setHtml(list, items.length ? html`${items.map(doubtCard)}${renderPagination(meta)}`
      : emptyState({ icon: state.status === 'open' ? 'checkCircle' : 'message', title: state.status === 'open' ? 'No open doubts — great job!' : 'No answered doubts yet' }));
    list.querySelectorAll('form[data-answer]').forEach((form) => { const picker = wireFilePicker(form.querySelector('[data-filepick="attachment"]'), { exts: ANSWER_EXTS, maxBytes: ANSWER_MAX }); bindForm(form, {
      fields: [{ name: 'answer', type: 'textarea' }],
      onSubmit: async (v) => {
        if (picker.validate()) throw Object.assign(new Error('Please fix the attachment.'), { details: [] });
        if (picker.file) {
          const fd = new FormData();
          fd.append('answer', v.answer);
          fd.append('attachment', picker.file, picker.file.name);
          picker.setProgress(0);
          try { await upload(`/doubts/${form.dataset.answer}/answer`, fd, { onProgress: (f) => picker.setProgress(f), maxLabel: '10 MB' }); } finally { picker.setProgress(null); }
        } else {
          await api.post(`/doubts/${form.dataset.answer}/answer`, { answer: v.answer });
        }
        toast('Answer posted. The student can see it now.');
        load();
      },
    }); });
  }, { skeleton: loadingState({ rows: 4 }) });
}
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });
load();
