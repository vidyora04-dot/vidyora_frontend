// Exam UI (?id=): question palette, mark for review, prev/next, countdown from the server's ends_at,
// autosave (every 20 s when changed + debounced on change), localStorage backup, leave warning,
// auto-submit at 0 and a confirm-submit dialog with counts.
import { bootPage } from '../../core/shell.js';
import { api, request, retryDelay, isTransient } from '../../core/api.js';
import {
  html, raw, setHtml, icon, loadingState, emptyState, errorState, openModal, toast, fmtTime, fmtScore, pick, getQuery,
} from '../../core/ui.js';

const { content } = await bootPage({ area: 'student', page: 'tests', permission: 'tests.take', title: 'Test' });

const KEYS = 'ABCDEF';
const AUTOSAVE_MS = 20e3;
const DEBOUNCE_MS = 1500;
const id = getQuery().id;
const testsHref = '/portal/student/tests.html';
const resultHref = `/portal/student/result.html?id=${encodeURIComponent(id || '')}`;

const S = {
  title: 'Test',
  attemptId: null,
  endsAt: 0,
  skew: 0,
  questions: [],
  answers: {},        // qid -> option index | null
  review: new Set(),  // qids marked for review
  current: 0,
  version: 0,         // bumps on every change
  savedVersion: 0,
  saving: false,
  submitted: false,
  submitting: false,
  timer: null,
  autosave: null,
  debounce: null,
  warned5: false,
  warned1: false,
};

const parseOptions = (o) => {
  if (Array.isArray(o)) return o.map((x) => String(x ?? ''));
  if (typeof o === 'string') { try { const a = JSON.parse(o); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }
  return [];
};
const parseAnswers = (a) => {
  if (!a) return {};
  if (typeof a === 'string') { try { return JSON.parse(a) || {}; } catch { return {}; } }
  return typeof a === 'object' ? a : {};
};
const isAnswered = (qid) => S.answers[qid] !== null && S.answers[qid] !== undefined && S.answers[qid] !== '';
// Local backup (in case the network drops / the server is overloaded): ONLY {question_id: option index} for this
// attempt plus a `dirty` flag (true while the server has not confirmed the latest answers) — no question text, names
// or other personal data. Key: vid-exam:<test id>:<attempt id>. Cleared on submit / auto-submit / "already submitted"
// and on logout (core/auth.js removes every vid-exam: key). On restore, a dirty backup wins over the server copy
// (it holds the student's latest choices, including cleared answers); a clean one only fills gaps.
const BACKUP_PREFIX = 'vid-exam:';
const storageKey = () => `${BACKUP_PREFIX}${id}:${S.attemptId ?? 'x'}`;
const now = () => Date.now() + S.skew;

function backup() {
  if (S.submitted || S.attemptId === null || S.attemptId === undefined) return;
  const answers = {};
  Object.entries(S.answers).forEach(([qid, v]) => { if (v !== null && v !== undefined && v !== '' && /^\d+$/.test(qid)) answers[qid] = Number(v); });
  try {
    localStorage.setItem(storageKey(), JSON.stringify({ v: 2, dirty: S.version !== S.savedVersion, answers }));
  } catch { /* storage unavailable — server autosave still runs */ }
}
function readBackup() {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey()) || 'null');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if (v.v === 2) return v.answers && typeof v.answers === 'object' ? { answers: v.answers, dirty: !!v.dirty } : null;
    return { answers: v, dirty: false }; // legacy format (answers only)
  } catch { return null; }
}
/** Remove every backup of this test (all attempts) plus legacy v2 keys. */
function clearBackup() {
  try {
    const legacy = `vid-test-${id}-`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(`${BACKUP_PREFIX}${id}:`) || k.startsWith(legacy))) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
if (!id || !/^\d+$/.test(id)) {
  setHtml(content, html`<div class="card">${emptyState({ icon: 'clipboard', title: 'No test selected', text: 'Open a test from your tests list.',
    action: html`<a class="btn btn--primary" href="${testsHref}">${icon('chevronLeft', 16)} My tests</a>` })}</div>`);
} else {
  start();
}

async function start() {
  setHtml(content, loadingState({ rows: 5, label: 'Starting your test…' }));
  let r;
  try {
    r = await api.post(`/student/tests/${id}/start`);
  } catch (err) {
    const conflict = err && (err.status === 409 || err.code === 'CONFLICT');
    if (conflict) clearBackup(); // already submitted / closed — nothing left to restore
    setHtml(content, html`<div class="card card--pad" style="max-width:560px;margin:0 auto">
      ${conflict ? emptyState({ icon: 'clipboard', title: 'This test can’t be started', text: err.message || 'You may have already submitted it, or it is not open right now.',
        action: html`<div class="row" style="justify-content:center"><a class="btn btn--primary" href="${resultHref}">${icon('award', 16)} View result</a>
          <a class="btn btn--secondary" href="${testsHref}">My tests</a></div>` })
        : errorState(err)}</div>`);
    content.querySelector('[data-retry]')?.addEventListener('click', start);
    return;
  }

  S.attemptId = pick(r, 'attempt_id', 'id');
  S.title = pick(r, 'title') || pick(r.test || {}, 'title') || 'Test';
  const serverNow = pick(r, 'server_time', 'now');
  if (serverNow && Number.isFinite(Date.parse(serverNow))) S.skew = Date.parse(serverNow) - Date.now();
  S.endsAt = Date.parse(r.ends_at);
  S.questions = (r.questions || []).map((q) => ({ ...q, options: parseOptions(q.options) }));
  if (!S.questions.length) {
    setHtml(content, html`<div class="card">${emptyState({ icon: 'clipboard', title: 'This test has no questions', action: html`<a class="btn btn--secondary" href="${testsHref}">My tests</a>` })}</div>`);
    return;
  }

  // Merge server answers with the local backup. A dirty backup (latest answers never confirmed by the server) wins;
  // otherwise server values win and the backup only fills gaps.
  const server = parseAnswers(r.answers);
  const local = readBackup();
  const valid = (q, v) => v !== null && v !== undefined && v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < q.options.length;
  S.questions.forEach((q) => {
    const k = String(q.id);
    const sv = server[k];
    const lv = local && local.answers ? local.answers[k] : undefined;
    if (local && local.dirty) S.answers[k] = valid(q, lv) ? Number(lv) : null;
    else S.answers[k] = valid(q, sv) ? Number(sv) : (valid(q, lv) ? Number(lv) : null);
  });
  const differs = S.questions.some((q) => { const k = String(q.id); const sv = valid(q, server[k]) ? Number(server[k]) : null; return sv !== S.answers[k]; });
  if (differs) S.version = 1; // push restored answers to the server

  document.title = `${S.title} · VIDYORA Portal`;
  layout();
  renderQuestion(false);
  renderPalette();
  tick();
  S.timer = setInterval(tick, 1000);
  S.autosave = setInterval(() => { if (S.version !== S.savedVersion) save(); }, AUTOSAVE_MS);
  if (S.version !== S.savedVersion) save();
  window.addEventListener('beforeunload', onBeforeUnload);
  // Back online → resend unsaved answers straight away (autosave would retry within 20 s anyway).
  window.addEventListener('online', () => { if (S.version !== S.savedVersion) save(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { backup(); if (S.version !== S.savedVersion) save(); } });
  document.addEventListener('keydown', onKey);
}

function onBeforeUnload(e) {
  if (S.submitted) return;
  backup();
  e.preventDefault();
  e.returnValue = '';
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */
function layout() {
  setHtml(content, html`
    <div class="exam__bar" role="region" aria-label="Test status">
      <span class="exam__title" title="${S.title}">${S.title}</span>
      <span class="exam__save" id="save-status" aria-live="polite">${S.version !== S.savedVersion ? 'Restored answers from this device' : 'All answers saved'}</span>
      <span class="timer" id="timer" role="timer" aria-label="Time remaining">${icon('timer', 16)}<span id="timer-text">--:--</span></span>
    </div>
    <span class="sr-only" aria-live="assertive" id="timer-live"></span>
    <div class="exam">
      <section class="card" aria-label="Question" id="qpanel"></section>
      <aside class="stack">
        <section class="card card--pad" aria-labelledby="pal-h">
          <div class="row row--between"><h2 id="pal-h" style="font-size:1rem;margin:0">Questions</h2><span class="text-sm text-muted" id="counts"></span></div>
          <nav class="palette mt-4" id="palette" aria-label="Question palette"></nav>
          <div class="palette-legend"><span class="lg-answered">Answered</span><span class="lg-review">Marked for review</span><span>Not answered</span></div>
        </section>
        <button type="button" class="btn btn--dark btn--block" data-submit>${icon('send', 16)} Submit test</button>
        <p class="text-xs text-muted mb-0">${icon('info', 13)} Answers save automatically. If you lose connection, they’re kept on this device and synced when you’re back online.</p>
      </aside>
    </div>`);

  content.querySelector('[data-submit]').addEventListener('click', confirmSubmit);
  content.querySelector('#palette').addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]');
    if (b) go(Number(b.dataset.goto));
  });
  const panel = content.querySelector('#qpanel');
  panel.addEventListener('change', (e) => {
    if (e.target.name !== 'choice') return;
    setAnswer(Number(e.target.value));
  });
  panel.addEventListener('click', (e) => {
    const a = e.target.closest('[data-q]');
    if (!a) return;
    const q = S.questions[S.current];
    if (a.dataset.q === 'prev') go(S.current - 1);
    else if (a.dataset.q === 'next') go(S.current + 1);
    else if (a.dataset.q === 'clear') { setAnswer(null); renderQuestion(false); panel.querySelector('[data-q="clear"]')?.focus(); }
    else if (a.dataset.q === 'review') {
      const k = String(q.id);
      if (S.review.has(k)) S.review.delete(k); else S.review.add(k);
      backup();
      renderPalette();
      a.setAttribute('aria-pressed', String(S.review.has(k)));
      setHtml(a, html`${icon('flag', 15)} ${S.review.has(k) ? 'Marked for review' : 'Mark for review'}`);
    }
  });
}

function renderQuestion(focus = true) {
  const i = S.current;
  const q = S.questions[i];
  const k = String(q.id);
  const sel = S.answers[k];
  const panel = content.querySelector('#qpanel');
  const last = i === S.questions.length - 1;
  setHtml(panel, html`<div class="exam__q">
      <fieldset class="choices">
        <legend style="width:100%;padding:0">
          <span class="exam__qhead"><strong id="q-num" tabindex="-1">Question ${i + 1} of ${S.questions.length}</strong>
            <span>${fmtScore(q.marks ?? 4)} mark${Number(q.marks) === 1 ? '' : 's'}</span></span>
          <span class="exam__qtext" style="display:block">${q.question}</span>
        </legend>
        ${q.options.map((o, n) => html`<label class="choice">
          <input type="radio" name="choice" value="${n}" ${sel === n ? raw('checked') : ''}>
          <span class="choice__key" aria-hidden="true">${KEYS[n]}.</span><span class="choice__text">${o}</span>
        </label>`)}
      </fieldset>
      <div class="row mt-4">
        <button type="button" class="btn btn--ghost btn--sm" data-q="clear" ${isAnswered(k) ? '' : raw('disabled')}>${icon('x', 15)} Clear answer</button>
        <button type="button" class="btn btn--ghost btn--sm" data-q="review" aria-pressed="${String(S.review.has(k))}">${icon('flag', 15)} ${S.review.has(k) ? 'Marked for review' : 'Mark for review'}</button>
      </div>
    </div>
    <div class="exam__nav">
      <button type="button" class="btn btn--secondary" data-q="prev" ${i === 0 ? raw('disabled') : ''}>${icon('chevronLeft', 16)} Previous</button>
      ${last ? html`<button type="button" class="btn btn--primary" data-submit-inline>${icon('send', 16)} Review & submit</button>`
        : html`<button type="button" class="btn btn--primary" data-q="next">Next ${icon('chevronRight', 16)}</button>`}
    </div>`);
  panel.querySelector('[data-submit-inline]')?.addEventListener('click', confirmSubmit);
  if (focus) panel.querySelector('#q-num')?.focus();
}

function renderPalette() {
  const pal = content.querySelector('#palette');
  setHtml(pal, S.questions.map((q, n) => {
    const k = String(q.id);
    const ans = isAnswered(k);
    const rev = S.review.has(k);
    const label = `Question ${n + 1}${ans ? ', answered' : ', not answered'}${rev ? ', marked for review' : ''}`;
    return html`<button type="button" class="${ans ? 'is-answered' : ''} ${rev ? 'is-review' : ''}" data-goto="${n}" aria-label="${label}" ${n === S.current ? raw('aria-current="true"') : ''}>${n + 1}</button>`;
  }));
  const c = counts();
  content.querySelector('#counts').textContent = `${c.answered}/${S.questions.length} answered`;
}

function counts() {
  const answered = S.questions.filter((q) => isAnswered(String(q.id))).length;
  return { answered, unanswered: S.questions.length - answered, review: S.questions.filter((q) => S.review.has(String(q.id))).length };
}

function go(n) {
  if (n < 0 || n >= S.questions.length || n === S.current) return;
  S.current = n;
  backup();
  renderQuestion(true);
  renderPalette();
}

function setAnswer(value) {
  const k = String(S.questions[S.current].id);
  S.answers[k] = value;
  S.version += 1;
  backup();
  renderPalette();
  const clear = content.querySelector('[data-q="clear"]');
  if (clear) clear.disabled = value === null;
  setSaveStatus('Unsaved changes…');
  clearTimeout(S.debounce);
  S.debounce = setTimeout(save, DEBOUNCE_MS);
}

/* ------------------------------------------------------------------ */
/* Autosave                                                            */
/* ------------------------------------------------------------------ */
function setSaveStatus(text) {
  const el = content.querySelector('#save-status');
  if (el) el.textContent = text;
}

async function save() {
  if (S.submitted || S.submitting) return;
  if (S.saving) { clearTimeout(S.debounce); S.debounce = setTimeout(save, DEBOUNCE_MS); return; }
  const v = S.version;
  if (v === S.savedVersion) return;
  S.saving = true;
  setSaveStatus('Saving…');
  try {
    // Idempotent upsert of the whole answer map → safe for core/api.js to retry on 503/429/network errors.
    await api.put(`/student/tests/${id}/answers`, { answers: { ...S.answers } }, { retry: true });
    S.savedVersion = Math.max(S.savedVersion, v);
    backup(); // mark the local copy as confirmed (clean)
    setSaveStatus(S.version === S.savedVersion ? `Saved · ${fmtTime(new Date())}` : 'Unsaved changes…');
  } catch (err) {
    if (err && (err.status === 409 || err.code === 'CONFLICT')) {
      // Time is over (or the attempt was already submitted on the server): submit what we have.
      S.saving = false;
      setSaveStatus('Time is over — submitting…');
      submit({ auto: true });
      return;
    }
    if (err && err.code === 'NETWORK_ERROR') setSaveStatus('Offline — answers kept on this device');
    else if (err && (err.status === 503 || err.status === 429 || err.status >= 500)) setSaveStatus('Server busy — answers kept on this device, retrying…');
    else setSaveStatus(`Not saved: ${(err && err.message) || 'error'} — kept on this device`);
  } finally {
    S.saving = false;
  }
}

/* ------------------------------------------------------------------ */
/* Timer                                                               */
/* ------------------------------------------------------------------ */
function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function tick() {
  const left = S.endsAt - now();
  const timer = content.querySelector('#timer');
  const text = content.querySelector('#timer-text');
  if (!timer || !text) return;
  if (!Number.isFinite(left)) { text.textContent = '—'; return; }
  text.textContent = fmtClock(left);
  timer.setAttribute('aria-label', `Time remaining ${fmtClock(left)}`);
  timer.classList.toggle('timer--warn', left <= 5 * 60e3 && left > 60e3);
  timer.classList.toggle('timer--danger', left <= 60e3);
  const live = content.querySelector('#timer-live');
  if (left <= 5 * 60e3 && left > 60e3 && !S.warned5) {
    S.warned5 = true;
    live.textContent = '5 minutes remaining.';
    toast('5 minutes left. Review your answers.', 'warning');
  }
  if (left <= 60e3 && left > 0 && !S.warned1) {
    S.warned1 = true;
    live.textContent = '1 minute remaining. The test will be submitted automatically.';
    toast('1 minute left — the test submits automatically at 0.', 'warning');
  }
  if (left <= 0) {
    clearInterval(S.timer);
    if (!S.submitted && !S.submitting) submit({ auto: true });
  }
}

/* ------------------------------------------------------------------ */
/* Submit                                                              */
/* ------------------------------------------------------------------ */
function confirmSubmit() {
  if (S.submitting || S.submitted) return;
  const c = counts();
  const m = openModal({
    title: 'Submit your test?',
    size: 'sm',
    body: html`<dl class="kv mb-4">
        <dt>Answered</dt><dd><strong>${c.answered}</strong> of ${S.questions.length}</dd>
        <dt>Not answered</dt><dd>${c.unanswered ? html`<strong class="text-danger">${c.unanswered}</strong>` : '0'}</dd>
        <dt>Marked for review</dt><dd>${c.review}</dd>
      </dl>
      <p class="mb-0">${c.unanswered ? 'Unanswered questions score 0. ' : ''}You can’t change your answers after submitting.</p>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Keep working</button>
      <button type="button" class="btn btn--primary" data-yes>${icon('send', 16)} Submit now</button>`,
    initialFocus: '[data-close]',
  });
  m.el.querySelector('[data-yes]').addEventListener('click', () => { m.close(true); submit({ auto: false }); });
}

async function submit({ auto }) {
  if (S.submitting || S.submitted) return;
  S.submitting = true;
  clearTimeout(S.debounce);
  clearInterval(S.autosave);
  backup();
  const m = openModal({
    title: auto ? 'Time’s up — submitting' : 'Submitting your test',
    size: 'sm',
    dismissible: false,
    body: html`<div class="row" id="sub-body" aria-live="polite"><span class="spinner" aria-hidden="true"></span><span>Submitting your answers… please don’t close this page.</span></div>`,
  });
  m.el.querySelector('[data-close]')?.setAttribute('hidden', '');
  const body = m.el.querySelector('#sub-body');
  // Submitting twice is harmless (the second call answers 409 → treated as done), so retry transient failures:
  // network errors, 429 and 5xx (503 OVERLOADED), honouring Retry-After.
  let lastErr = null;
  for (let n = 1; n <= 5; n++) {
    try {
      await request(`/student/tests/${id}/submit`, { method: 'POST', body: { answers: { ...S.answers } }, retry: false });
      done();
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.status === 409 || err.code === 'CONFLICT')) { done(); return; } // already submitted
      const transient = isTransient(err) || (err && err.status >= 500); // a 500 may be a blip too: the submit is safe to repeat
      if (!transient || n === 5) break;
      setHtml(body, html`<span class="spinner" aria-hidden="true"></span><span>${err.code === 'NETWORK_ERROR' ? 'Connection problem' : 'High traffic'} — retrying… your answers are safe.</span>`);
      await new Promise((r) => setTimeout(r, Math.max(1000, retryDelay(n + 1, err.retryAfter))));
    }
  }
  // Give the student a manual retry (answers stay on this device).
  setHtml(body, html`<div class="stack" style="width:100%">
    <div class="alert alert--error">${icon('alert', 18)}<div><strong>Couldn’t submit.</strong> ${(lastErr && lastErr.message) || ''}<br>Your answers are kept on this device.</div></div>
    <button type="button" class="btn btn--primary btn--block" data-retry-submit>${icon('refresh', 16)} Try again</button></div>`);
  const retryBtn = body.querySelector('[data-retry-submit]');
  const retryNow = () => { window.removeEventListener('online', retryNow); if (!retryBtn.isConnected) return; m.close(); S.submitting = false; submit({ auto }); };
  retryBtn.addEventListener('click', retryNow, { once: true });
  window.addEventListener('online', retryNow); // reconnect → try again automatically
  retryBtn.focus();

  function done() {
    S.submitted = true;
    clearInterval(S.timer);
    window.removeEventListener('beforeunload', onBeforeUnload);
    clearBackup();
    setHtml(body, html`${icon('checkCircle', 18)}<span>Submitted! Loading your result…</span>`);
    window.location.replace(resultHref);
  }
}

/* ------------------------------------------------------------------ */
/* Keyboard: ←/→ previous/next, 1–6 choose an option (not while typing) */
/* ------------------------------------------------------------------ */
function onKey(e) {
  if (S.submitted || S.submitting || document.body.classList.contains('has-modal')) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target;
  if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('.topbar, .sidebar'))) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); go(S.current + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(S.current - 1); } else if (/^[1-6]$/.test(e.key)) {
    const n = Number(e.key) - 1;
    const q = S.questions[S.current];
    if (n < q.options.length) {
      setAnswer(n);
      const radio = content.querySelector(`input[name="choice"][value="${n}"]`);
      if (radio) radio.checked = true;
    }
  }
}
