// Test editor shared by admin and teacher: details, MCQ questions (2–6 options, correct answer, marks,
// explanation), reorder, publish / close, results. Questions are editable only while the test is a draft.
import { pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, raw, setHtml, icon, withStates, loadingState, emptyState, confirmDialog, toast, toastError, openModal,
  formAlert, showFormError, clearFormErrors, withBusy, fmtNumber, fmtScore, pick, getQuery, delegate,
} from '../../core/ui.js';
import { editTestMeta, publishTest, closeTest, showResults, testStatusBadge, testTypeLabel, availabilityText } from './tests.js';

const KEYS = 'ABCDEF';
const MIN_OPTS = 2;
const MAX_OPTS = 6;

/** Options may arrive as an array or a JSON string. */
export function parseOptions(o) {
  if (Array.isArray(o)) return o.map((x) => String(x ?? ''));
  if (typeof o === 'string') { try { const a = JSON.parse(o); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }
  return [];
}

export function testEditPage({ user, content, area }) {
  const canManage = hasPermission(user, 'tests.manage');
  const id = getQuery().id;
  const listHref = `/portal/${area}/tests.html`;
  let test = null;

  if (!id || !/^\d+$/.test(id)) {
    setHtml(content, html`${pageHeader('Test not found')}<div class="card">${emptyState({ icon: 'clipboard', title: 'No test selected',
      text: 'Open a test from the tests list.', action: html`<a class="btn btn--primary" href="${listHref}">${icon('chevronLeft', 16)} All tests</a>` })}</div>`);
    return;
  }

  const questions = () => [...(test.questions || [])].sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || Number(a.id) - Number(b.id));
  const editable = () => canManage && test.status === 'draft';

  function render() {
    const qs = questions();
    const total = qs.reduce((s, q) => s + (Number(q.marks) || 0), 0);
    const ed = editable();
    setHtml(content, html`
      <p class="mb-4"><a href="${listHref}" class="text-sm">${icon('chevronLeft', 14)} All tests</a></p>
      ${pageHeader(test.title, [testTypeLabel(test.type), pick(test, 'course_title'), pick(test, 'batch_name') || (test.batch_id ? `Batch #${test.batch_id}` : 'All batches'), pick(test, 'subject_name')].filter(Boolean).join(' · '),
        html`${test.status !== 'draft' ? html`<button type="button" class="btn btn--secondary" data-action="results">${icon('chart', 16)} Results</button>` : ''}
          ${canManage ? html`<button type="button" class="btn btn--secondary" data-action="meta">${icon('settings', 16)} Edit details</button>` : ''}
          ${canManage && test.status === 'draft' ? html`<button type="button" class="btn btn--primary" data-action="publish" ${qs.length ? '' : raw('disabled title="Add at least one question first"')}>${icon('send', 16)} Publish</button>` : ''}
          ${canManage && test.status === 'published' ? html`<button type="button" class="btn btn--danger-ghost" data-action="close">${icon('lock', 16)} Close test</button>` : ''}`)}
      <div class="grid grid-3" style="align-items:start">
        <section class="card" style="grid-column: span 2" aria-labelledby="q-h">
          <div class="card__header"><h2 id="q-h">Questions <span class="text-muted text-sm">(${fmtNumber(qs.length)} · ${fmtScore(total)} marks)</span></h2>
            ${ed ? html`<button type="button" class="btn btn--primary btn--sm" data-action="add">${icon('plus', 15)} Add question</button>` : ''}</div>
          <div class="card__body">
            ${!ed && canManage ? html`<div class="alert alert--info mb-4">${icon('info', 18)}<div>This test is <strong>${test.status}</strong>, so its questions are locked. Only draft tests can be edited.</div></div>` : ''}
            ${qs.length ? html`<ol class="q-list" aria-label="Questions">${qs.map((q, i) => questionCard(q, i, qs.length, ed))}</ol>`
              : emptyState({ icon: 'clipboard', title: 'No questions yet', text: ed ? 'Add MCQ questions with 2–6 options each.' : '', compact: true,
                action: ed ? html`<button type="button" class="btn btn--primary" data-action="add">${icon('plus', 16)} Add the first question</button>` : '' })}
          </div>
        </section>
        <aside class="card card--pad" aria-labelledby="d-h">
          <h2 id="d-h" style="font-size:1rem">Details</h2>
          <dl class="kv">
            <dt>Status</dt><dd>${testStatusBadge(test.status)}</dd>
            <dt>Duration</dt><dd>${test.duration_min || '—'} min</dd>
            <dt>Questions</dt><dd>${fmtNumber(qs.length)}</dd>
            <dt>Total marks</dt><dd>${fmtScore(total)}</dd>
            <dt>Negative</dt><dd>${Number(test.negative_marks) ? `−${fmtScore(test.negative_marks)} per wrong answer` : 'None'}</dd>
            <dt>Available</dt><dd>${availabilityText(test)}</dd>
            <dt>Answers</dt><dd>${({ after_close: 'Shown after the test closes', immediately: 'Shown right after submit', never: 'Never shown to students' })[test.answers_visibility]
              || (Number(test.show_answers ?? 1) || test.show_answers === true ? 'Shown after submit' : 'Hidden from students')}</dd>
          </dl>
          ${test.instructions ? html`<div class="divider-label">Instructions</div><p class="pre-wrap text-sm mb-0">${test.instructions}</p>` : ''}
        </aside>
      </div>`);
  }

  function questionCard(q, i, count, ed) {
    const opts = parseOptions(q.options);
    const correct = Number(q.correct_index);
    return html`<li class="q-item">
      <div class="q-item__head">
        <span class="q-item__num" aria-hidden="true">${i + 1}</span>
        <div class="q-item__text"><span class="sr-only">Question ${i + 1}: </span>${q.question}</div>
        <span class="badge badge--plain badge--teal nowrap">${fmtScore(q.marks ?? 4)} marks</span>
      </div>
      <ul class="q-opts">${opts.map((o, k) => html`<li class="${k === correct ? 'is-correct' : ''}"><span class="q-opts__key">${KEYS[k]}</span><span>${o}</span>
        ${k === correct ? html`<span class="sr-only">(correct answer)</span><span style="margin-left:auto">${icon('check', 16)}</span>` : ''}</li>`)}</ul>
      ${q.explanation ? html`<div class="q-expl"><strong>Explanation:</strong> ${q.explanation}</div>` : ''}
      ${ed ? html`<div class="row mt-4" style="justify-content:flex-end">
        <button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="up" data-id="${q.id}" ${i === 0 ? raw('disabled') : ''} aria-label="Move question ${i + 1} up" title="Move up">${icon('arrowUp', 15)}</button>
        <button type="button" class="btn btn--ghost btn--sm btn--icon" data-action="down" data-id="${q.id}" ${i === count - 1 ? raw('disabled') : ''} aria-label="Move question ${i + 1} down" title="Move down">${icon('arrowDown', 15)}</button>
        <button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${q.id}">${icon('edit', 15)} Edit</button>
        <button type="button" class="btn btn--danger-ghost btn--sm" data-action="delete" data-id="${q.id}" aria-label="Delete question ${i + 1}">${icon('trash', 15)} Delete</button>
      </div>` : ''}
    </li>`;
  }

  function load() {
    return withStates(content, () => api.get(`/tests/${id}`), (t) => {
      test = t;
      document.title = `${t.title} · Tests · VIDYORA Portal`;
      render();
    }, { skeleton: loadingState({ rows: 5 }) });
  }

  /** Question add/edit dialog with a dynamic option list. */
  function editQuestion(q) {
    const opts = q ? parseOptions(q.options) : ['', '', '', ''];
    let correct = q ? Number(q.correct_index) : 0;
    const formId = `qform-${Date.now()}`;
    return new Promise((resolve) => {
      const m = openModal({
        title: q ? 'Edit question' : 'Add question',
        description: 'Multiple choice — select the radio button next to the correct option.',
        size: 'lg',
        body: html`<form id="${formId}" class="form" novalidate>
          ${formAlert()}
          <div class="field" data-field="question"><label for="${formId}-q">Question<span class="req" aria-hidden="true">*</span></label>
            <textarea id="${formId}-q" class="textarea" name="question" rows="3" minlength="3" maxlength="3000" required aria-describedby="${formId}-q-err">${q ? q.question : ''}</textarea>
            <span class="field__error" id="${formId}-q-err" aria-live="polite"></span></div>
          <fieldset class="field" data-field="options" style="border:0;padding:0;margin:0">
            <legend class="label" style="font-size:13px;font-weight:600;margin-bottom:6px">Options (2–6) — choose the correct one<span class="req" aria-hidden="true">*</span></legend>
            <div class="opt-editor" data-opts></div>
            <div class="row mt-4"><button type="button" class="btn btn--secondary btn--sm" data-add-opt>${icon('plus', 15)} Add option</button>
              <span class="field__help" data-opt-count></span></div>
            <span class="field__error" data-field-error="options" aria-live="polite"></span>
          </fieldset>
          <div class="form-grid">
            <div class="field" data-field="marks"><label for="${formId}-m">Marks<span class="req" aria-hidden="true">*</span></label>
              <input id="${formId}-m" class="input" type="number" name="marks" min="0.25" max="100" step="0.25" required value="${q ? (q.marks ?? 4) : 4}">
              <span class="field__error" aria-live="polite"></span></div>
            <div class="field field--full" data-field="explanation"><label for="${formId}-e">Explanation (optional)</label>
              <textarea id="${formId}-e" class="textarea" name="explanation" rows="3" maxlength="3000" placeholder="Shown to students after they submit (if answers are shown).">${q ? (q.explanation || '') : ''}</textarea>
              <span class="field__error" aria-live="polite"></span></div>
          </div>
        </form>`,
        footer: html`<button type="button" class="btn btn--secondary" data-close>Cancel</button>
          <button type="submit" form="${formId}" class="btn btn--primary" data-submit>${q ? 'Save question' : 'Add question'}</button>`,
        onClose: (r) => resolve(r || null),
      });
      const form = m.el.querySelector('form');
      const box = form.querySelector('[data-opts]');
      const addBtn = form.querySelector('[data-add-opt]');
      const countEl = form.querySelector('[data-opt-count]');

      const sync = () => { box.querySelectorAll('[data-opt]').forEach((inp, k) => { opts[k] = inp.value; }); };
      function drawOpts(focusIndex) {
        setHtml(box, opts.map((o, k) => html`<div class="opt-row">
          <input type="radio" name="correct" value="${k}" id="${formId}-c${k}" ${k === correct ? raw('checked') : ''} aria-label="Option ${KEYS[k]} is correct">
          <label class="q-opts__key" for="${formId}-o${k}">${KEYS[k]}</label>
          <input class="input" id="${formId}-o${k}" data-opt="${k}" value="${o}" maxlength="500" required placeholder="Option ${KEYS[k]}">
          <button type="button" class="btn btn--ghost btn--sm btn--icon" data-del-opt="${k}" ${opts.length <= MIN_OPTS ? raw('disabled') : ''} aria-label="Remove option ${KEYS[k]}" title="Remove">${icon('x', 15)}</button>
        </div>`));
        addBtn.disabled = opts.length >= MAX_OPTS;
        countEl.textContent = `${opts.length} of ${MAX_OPTS} options`;
        if (focusIndex !== undefined) box.querySelector(`[data-opt="${focusIndex}"]`)?.focus();
      }
      drawOpts();

      box.addEventListener('change', (e) => { if (e.target.name === 'correct') correct = Number(e.target.value); });
      box.addEventListener('click', (e) => {
        const del = e.target.closest('[data-del-opt]');
        if (!del || opts.length <= MIN_OPTS) return;
        sync();
        const k = Number(del.dataset.delOpt);
        opts.splice(k, 1);
        if (correct === k) correct = 0; else if (correct > k) correct -= 1;
        drawOpts(Math.min(k, opts.length - 1));
      });
      addBtn.addEventListener('click', () => { if (opts.length >= MAX_OPTS) return; sync(); opts.push(''); drawOpts(opts.length - 1); });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearFormErrors(form);
        const optErr = form.querySelector('[data-field-error="options"]');
        optErr.textContent = '';
        sync();
        if (!form.checkValidity()) {
          const invalid = Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity());
          invalid.forEach((el) => {
            el.setAttribute('aria-invalid', 'true');
            const errEl = el.closest('[data-field]')?.querySelector('.field__error');
            if (errEl && !errEl.textContent) errEl.textContent = el.dataset.opt !== undefined ? 'Every option needs text (remove empty ones).' : el.validationMessage;
          });
          invalid[0]?.focus();
          return;
        }
        const options = opts.map((o) => o.trim());
        if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) { optErr.textContent = 'Options must be different from each other.'; return; }
        if (!(correct >= 0 && correct < options.length)) { optErr.textContent = 'Choose the correct option.'; return; }
        const body = {
          question: form.elements.question.value.trim(),
          options,
          correct_index: correct,
          marks: Number(form.elements.marks.value),
          explanation: form.elements.explanation.value.trim() || null,
        };
        m.setBusy(true);
        try {
          const saved = await withBusy(m.el.querySelector('[data-submit]'), () => (q ? api.patch(`/questions/${q.id}`, body) : api.post(`/tests/${test.id}/questions`, body)));
          m.setBusy(false);
          m.close(saved || true);
        } catch (err) {
          m.setBusy(false);
          showFormError(form, err);
        }
      });
    });
  }

  async function move(q, dir) {
    const qs = questions();
    const i = qs.findIndex((x) => String(x.id) === String(q.id));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= qs.length) return;
    // Normalise sort_order to the current positions, then swap the two.
    const orders = qs.map((x, k) => k + 1);
    [orders[i], orders[j]] = [orders[j], orders[i]];
    const changes = qs.map((x, k) => ({ x, order: orders[k] })).filter(({ x, order }) => Number(x.sort_order) !== order);
    try {
      await Promise.all(changes.map(({ x, order }) => api.patch(`/questions/${x.id}`, { sort_order: order })));
      changes.forEach(({ x, order }) => { x.sort_order = order; });
      render();
      content.querySelector(`[data-action="${dir < 0 ? 'up' : 'down'}"][data-id="${q.id}"]:not([disabled])`)?.focus();
    } catch (err) {
      toastError(err, 'Could not reorder questions.');
      load();
    }
  }

  delegate(content, 'click', '[data-action]', async (e, el) => {
    const q = (test?.questions || []).find((x) => String(x.id) === el.dataset.id);
    switch (el.dataset.action) {
      case 'meta': if (await editTestMeta(test, { area })) { toast('Test updated.'); load(); } break;
      case 'publish': if (await publishTest({ ...test, question_count: questions().length })) load(); break;
      case 'close': if (await closeTest(test)) load(); break;
      case 'results': showResults(test); break;
      case 'add': if (await editQuestion(null)) { toast('Question added.'); load(); } break;
      case 'edit': if (q && await editQuestion(q)) { toast('Question saved.'); load(); } break;
      case 'up': if (q) move(q, -1); break;
      case 'down': if (q) move(q, 1); break;
      case 'delete':
        if (q && await confirmDialog({ title: 'Delete this question?', message: q.question.length > 140 ? `${q.question.slice(0, 140)}…` : q.question, confirmText: 'Delete', danger: true })) {
          try { await api.del(`/questions/${q.id}`); toast('Question deleted.'); load(); } catch (err) { toastError(err); }
        }
        break;
      default: break;
    }
  });

  load();
}
