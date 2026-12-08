// AI study assistant (every role with ai.use): conversations, course/subject context, streamed answers
// (POST + SSE via api.streamSSE), Stop, "AI-generated" labels, safe markdown-lite, "Ask my teacher"
// (students), daily usage meter from /ai/status and a clear disabled state (503 AI_DISABLED).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, streamSSE } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, toast, toastError, confirmDialog, fmtRelative, fmtDateTime, fmtNumber, pick, getQuery, setQuery,
  setSelectOptions, emptyState, errorState, inlineLoading, delegate, copyText, friendlyError,
} from '../../core/ui.js';
import { renderMarkdown } from './markdown.js';
import { allCourses, coursesFromBatches, subjectsForCourse } from './lookups.js';
import { enrolledCourses, subjectsFor } from '../student/common.js';

export const DISABLED_MESSAGE = 'AI assistant is not switched on yet — your teachers are available in Doubts';
const MAX_CHARS = 4000;
const RESET_TEXT = 'resets at 5:30 am IST';
// SSE `event: error` codes (ARCHITECTURE §21). Failed answers are refunded from the daily quota.
const ERROR_MESSAGES = {
  AI_UNAVAILABLE: 'The AI assistant is unavailable right now. Please try again later — your teachers are available in Doubts.',
  AI_BUSY: 'The AI service is busy right now. Please wait a minute and try again.',
  AI_TIMEOUT: 'The answer took too long. Please try again, perhaps with a shorter question.',
  AI_ERROR: 'The assistant couldn’t answer this. Try rephrasing your question or start a new conversation.',
};
const REASON_TEXT = {
  not_configured: 'No AI key is configured on the server yet.',
  disabled_by_admin: 'It has been switched off by an administrator.',
};

const { user, content } = await bootPage({ area: 'account', page: 'ai', permission: 'ai.use', title: 'AI study assistant' });
const isStudent = user.role === 'student';
const canEscalate = isStudent && hasPermission(user, 'doubts.ask');
const doubtsHref = isStudent ? '/portal/student/doubts.html' : (hasPermission(user, 'doubts.answer') && user.role === 'teacher' ? '/portal/teacher/doubts.html' : '');

const state = {
  status: null,
  disabled: false,
  conversations: [],
  current: null, // conversation object (with messages)
  messages: [],
  streaming: null, // { controller, msg }
  courses: null,
  listOpen: false,
};

setHtml(content, html`
  ${pageHeader('AI study assistant', 'Instant, step-by-step explanations while you study. Answers are AI-generated — check anything important with your teacher.')}
  <div id="ai-usage" class="ai-usage" aria-live="polite"></div>
  <div id="ai-root">${inlineLoading(4)}</div>`);
const root = content.querySelector('#ai-root');
const usageBox = content.querySelector('#ai-usage');

/* ------------------------------------------------------------------ */
/* Status / usage                                                      */
/* ------------------------------------------------------------------ */
function isDisabledError(err) {
  return err && (err.code === 'AI_DISABLED' || err.status === 503);
}

function renderUsage() {
  const s = state.status;
  if (!s || state.disabled) { setHtml(usageBox, ''); return; }
  const limit = Number(s.daily_limit) || 0;
  const used = Number(s.used_today) || 0;
  if (!limit) { setHtml(usageBox, html`<p class="text-sm text-muted mb-0">${icon('sparkles', 14)} ${fmtNumber(used)} question${used === 1 ? '' : 's'} today</p>`); return; }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const left = Math.max(0, limit - used);
  setHtml(usageBox, html`<div class="ai-usage__row">
    <span class="text-sm"><strong>${fmtNumber(used)}</strong> of ${fmtNumber(limit)} questions used today</span>
    <span class="text-xs text-muted">${left ? `${fmtNumber(left)} left · ${RESET_TEXT}` : `Daily limit reached · ${RESET_TEXT}`}</span>
  </div>
  <div class="progress ai-usage__bar ${pct >= 100 ? 'ai-usage__bar--full' : pct >= 80 ? 'ai-usage__bar--high' : ''}" role="progressbar" aria-label="Daily AI questions used" aria-valuemin="0" aria-valuemax="${limit}" aria-valuenow="${Math.min(used, limit)}">
    <div class="progress__fill" style="width:${pct}%"></div></div>`);
}

async function refreshStatus() {
  try {
    state.status = await api.get('/ai/status');
    if (state.status && state.status.enabled === false) state.disabled = true;
  } catch (err) {
    if (isDisabledError(err)) state.disabled = true; else throw err;
  }
  renderUsage();
  return state.status;
}

function limitReached() {
  const s = state.status;
  return !!(s && Number(s.daily_limit) && Number(s.used_today) >= Number(s.daily_limit));
}

function renderDisabled() {
  setHtml(usageBox, '');
  const reason = state.status && state.status.reason;
  setHtml(root, html`<section class="card ai-disabled" aria-labelledby="ai-off-h">
    <div class="state">
      <div class="state__icon">${icon('sparkles', 24)}</div>
      <h2 class="state__title" id="ai-off-h">${DISABLED_MESSAGE}</h2>
      <p class="state__text">${isStudent ? 'Ask your question in Doubts and a teacher will answer it.' : 'An administrator can switch it on once an AI key is configured on the server.'}
        ${reason && !isStudent ? html`<br><span class="text-xs">${REASON_TEXT[reason] || `Reason: ${reason}`}</span>` : ''}</p>
      ${doubtsHref ? html`<a class="btn btn--primary" href="${doubtsHref}">${icon('message', 16)} Go to Doubts</a>` : ''}
      ${hasPermission(user, 'ai.manage') ? html`<a class="btn btn--secondary" href="/portal/admin/ai.html">${icon('settings', 16)} AI assistant settings</a>` : ''}
    </div>
    <div class="ai-composer ai-composer--disabled" aria-hidden="true">
      <textarea class="textarea" rows="2" disabled aria-label="Message (the AI assistant is switched off)" placeholder="The AI assistant is switched off"></textarea>
      <button type="button" class="btn btn--primary" disabled>${icon('send', 16)} Send</button>
    </div>
  </section>`);
}

function switchToDisabled() {
  state.disabled = true;
  if (state.streaming) state.streaming.controller.abort();
  renderDisabled();
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */
function renderLayout() {
  setHtml(root, html`<div class="ai-layout" id="ai-layout">
    <aside class="card ai-convs" id="ai-convs" aria-label="Conversations">
      <div class="ai-convs__head">
        <h2 class="ai-convs__title">Conversations</h2>
        <button type="button" class="btn btn--primary btn--sm" data-action="new">${icon('plus', 15)} New</button>
      </div>
      <div class="ai-convs__list" id="ai-conv-list"></div>
    </aside>
    <section class="card ai-chat" aria-labelledby="ai-chat-title">
      <header class="ai-chat__head">
        <button type="button" class="btn btn--ghost btn--sm ai-chat__toggle" data-action="toggle-list" aria-controls="ai-convs" aria-expanded="false">${icon('list', 16)} <span>Conversations</span></button>
        <div class="ai-chat__titles"><h2 class="ai-chat__title truncate" id="ai-chat-title">New conversation</h2><div class="ai-chat__sub truncate" id="ai-chat-sub"></div></div>
      </header>
      <div class="ai-log" id="ai-log" role="log" aria-live="polite" aria-relevant="additions" tabindex="0" aria-label="Conversation messages"></div>
      <form class="ai-composer" id="ai-form" novalidate>
        <div id="ai-context" class="ai-context"></div>
        <label class="sr-only" for="ai-input">Your question</label>
        <div class="ai-composer__row">
          <textarea class="textarea ai-composer__input" id="ai-input" rows="2" maxlength="${MAX_CHARS}" placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)" aria-describedby="ai-count ai-note"></textarea>
          <button type="submit" class="btn btn--primary ai-composer__send" id="ai-send">${icon('send', 16)} <span>Send</span></button>
          <button type="button" class="btn btn--danger ai-composer__send" id="ai-stop" data-action="stop" hidden>${icon('stop', 16)} <span>Stop</span></button>
        </div>
        <div class="ai-composer__foot">
          <span class="text-xs text-muted" id="ai-note">AI can make mistakes. For tests that are live, it gives hints — try it yourself first.</span>
          <span class="text-xs text-muted ai-count" id="ai-count">0 / ${fmtNumber(MAX_CHARS)}</span>
        </div>
      </form>
    </section>
  </div>`);
  wireComposer();
}

const $ = (sel) => root.querySelector(sel);

function setListOpen(open) {
  state.listOpen = open;
  $('#ai-layout')?.classList.toggle('is-list-open', open);
  $('[data-action="toggle-list"]')?.setAttribute('aria-expanded', String(open));
}

/* ------------------------------------------------------------------ */
/* Conversations                                                       */
/* ------------------------------------------------------------------ */
function convTitle(c) { return (c && (c.title || '').trim()) || 'Untitled conversation'; }
function convContext(c) {
  return [pick(c, 'course_title', 'course_name'), pick(c, 'subject_name', 'subject')].filter(Boolean).join(' · ');
}

function renderConvList() {
  const box = $('#ai-conv-list');
  if (!box) return;
  if (!state.conversations.length) {
    setHtml(box, html`<p class="text-sm text-muted ai-convs__empty">No conversations yet. Ask your first question to start one.</p>`);
    return;
  }
  setHtml(box, html`<ul class="ai-convs__ul">${state.conversations.map((c) => {
    const active = state.current && String(state.current.id) === String(c.id);
    return html`<li class="ai-conv ${active ? 'is-active' : ''}">
      <button type="button" class="ai-conv__open" data-open="${c.id}" ${active ? html`aria-current="true"` : ''}>
        <span class="ai-conv__title truncate">${convTitle(c)}</span>
        <span class="ai-conv__meta truncate">${[convContext(c), c.updated_at || c.created_at ? fmtRelative(Math.min(Date.parse(c.updated_at || c.created_at) || 0, Date.now() - 1000)) : ''].filter(Boolean).join(' · ')}</span>
      </button>
      <button type="button" class="btn btn--ghost btn--sm btn--icon ai-conv__del" data-delete="${c.id}" aria-label="Delete conversation “${convTitle(c)}”" title="Delete">${icon('trash', 15)}</button>
    </li>`;
  })}</ul>`);
}

async function loadConversations() {
  const { items } = await api.list('/ai/conversations', { limit: 100 });
  state.conversations = items.sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
  renderConvList();
}

function setHeader() {
  const c = state.current;
  $('#ai-chat-title').textContent = c ? convTitle(c) : 'New conversation';
  $('#ai-chat-sub').textContent = c ? (convContext(c) || 'General') : 'Pick a course and subject (optional), then ask your question.';
}

async function openConversation(id, { quiet = false } = {}) {
  if (state.streaming) return;
  const log = $('#ai-log');
  if (!quiet) setHtml(log, inlineLoading(4));
  setListOpen(false);
  try {
    const conv = await api.get(`/ai/conversations/${encodeURIComponent(id)}`);
    state.current = conv;
    state.messages = Array.isArray(conv.messages) ? conv.messages : [];
    setQuery({ c: conv.id });
    setHeader();
    renderContextPicker();
    renderMessages();
    renderConvList();
  } catch (err) {
    if (isDisabledError(err)) { switchToDisabled(); return; }
    if (err && err.status === 404) { toast('That conversation no longer exists.', 'warning'); newConversation(); loadConversations().catch(() => {}); return; }
    setHtml(log, errorState(err, { compact: true }));
    log.querySelector('[data-retry]')?.addEventListener('click', () => openConversation(id));
  }
}

function newConversation() {
  if (state.streaming) return;
  state.current = null;
  state.messages = [];
  setQuery({});
  setHeader();
  renderContextPicker();
  renderMessages();
  renderConvList();
  setListOpen(false);
  $('#ai-input')?.focus();
}

async function deleteConversation(id) {
  const c = state.conversations.find((x) => String(x.id) === String(id));
  const ok = await confirmDialog({
    title: 'Delete this conversation?',
    message: `“${convTitle(c)}” and all its messages will be permanently deleted.`,
    confirmText: 'Delete', danger: true,
  });
  if (!ok) return;
  try {
    await api.del(`/ai/conversations/${encodeURIComponent(id)}`);
    state.conversations = state.conversations.filter((x) => String(x.id) !== String(id));
    toast('Conversation deleted.');
    if (state.current && String(state.current.id) === String(id)) newConversation(); else renderConvList();
  } catch (err) {
    if (isDisabledError(err)) switchToDisabled(); else toastError(err);
  }
}

/* ------------------------------------------------------------------ */
/* Course / subject picker (new conversations only)                    */
/* ------------------------------------------------------------------ */
async function loadCourses() {
  if (state.courses) return state.courses;
  try {
    if (isStudent) state.courses = await enrolledCourses();
    else if (user.role === 'teacher') state.courses = await coursesFromBatches();
    else state.courses = hasPermission(user, 'courses.read') ? await allCourses() : [];
  } catch { state.courses = []; }
  return state.courses;
}

async function subjectsOf(courseId) {
  if (!courseId) return [];
  if (isStudent) {
    const c = (state.courses || []).find((x) => String(x.id) === String(courseId));
    return subjectsFor(c);
  }
  return subjectsForCourse(courseId);
}

async function renderContextPicker() {
  const box = $('#ai-context');
  if (!box) return;
  if (state.current) { setHtml(box, ''); return; }
  const courses = await loadCourses();
  if (state.current) return; // a conversation was opened meanwhile
  if (!courses.length) {
    setHtml(box, isStudent ? html`<p class="text-xs text-muted mb-0">${icon('info', 13)} General questions only — you aren’t enrolled in a course yet.</p>` : '');
    return;
  }
  setHtml(box, html`<div class="ai-context__row">
    <div class="field"><label for="ai-course" class="text-xs">Course (optional)</label>
      <select id="ai-course" class="select select--sm"><option value="">General</option>${courses.map((c) => html`<option value="${c.id}">${c.title}</option>`)}</select></div>
    <div class="field"><label for="ai-subject" class="text-xs">Subject (optional)</label>
      <select id="ai-subject" class="select select--sm" disabled><option value="">Any subject</option></select></div>
  </div>`);
  const cSel = box.querySelector('#ai-course');
  const sSel = box.querySelector('#ai-subject');
  if (courses.length === 1 && isStudent) cSel.value = String(courses[0].id);
  const fill = async () => {
    sSel.disabled = true;
    const subjects = await subjectsOf(cSel.value);
    setSelectOptions(sSel, subjects.map((s) => ({ value: s.id, label: s.name })), { placeholder: 'Any subject' });
    sSel.disabled = !subjects.length;
  };
  cSel.addEventListener('change', fill);
  fill();
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */
function messageHtml(m) {
  if (m.role === 'user') {
    return html`<div class="ai-msg ai-msg--user" data-msg-key="${m._key}">
      <div class="ai-msg__bubble">${m.content}</div>
      ${m.created_at ? html`<span class="ai-msg__time" title="${fmtDateTime(m.created_at)}">${fmtRelative(m.created_at)}</span>` : ''}
    </div>`;
  }
  return html`<div class="ai-msg ai-msg--ai" data-msg-key="${m._key}" ${m._streaming ? html`aria-busy="true"` : ''}>
    <div class="ai-msg__label"><span class="badge badge--info badge--plain ai-label">${icon('sparkles', 12)} AI-generated</span>
      ${m.created_at && !m._streaming ? html`<span class="ai-msg__time" title="${fmtDateTime(m.created_at)}">${fmtRelative(m.created_at)}</span>` : ''}</div>
    <div class="ai-msg__bubble ai-md" data-md>${m.content ? renderMarkdown(m.content) : (m._streaming ? html`<span class="ai-typing" aria-label="Thinking"><span></span><span></span><span></span></span>` : '')}</div>
    ${m._error ? html`<div class="alert alert--error ai-msg__err" role="alert">${icon('alert', 16)} <span>${m._error}${m._refunded ? ' This question was not counted toward your daily limit.' : ''}</span></div>` : ''}
    ${m._stopped ? html`<div class="text-xs text-muted">${icon('stop', 12)} Stopped — the answer above is incomplete.</div>` : ''}
    ${!m._streaming && m.content ? html`<div class="ai-msg__actions">
      <button type="button" class="btn btn--ghost btn--sm" data-copy-msg="${m._key}">${icon('copy', 14)} Copy</button>
      ${canEscalate && state.current && m.id ? (m._escalated
        ? html`<span class="text-sm ai-escalated">${icon('checkCircle', 14)} Sent to your teacher — <a href="/portal/student/doubts.html">view in Doubts</a></span>`
        : state.current.course_id
          ? html`<button type="button" class="btn btn--secondary btn--sm" data-escalate="${m._key}">${icon('message', 14)} Ask my teacher</button>`
          : html`<span class="text-xs text-muted">To forward an answer to your teacher, start a conversation with a course selected.</span>`) : ''}
    </div>` : ''}
  </div>`;
}

let keySeq = 0;
function keyed(m) { if (!m._key) m._key = `m${++keySeq}`; return m; }

function renderMessages() {
  const log = $('#ai-log');
  if (!log) return;
  state.messages.forEach(keyed);
  if (!state.messages.length) {
    setHtml(log, html`<div class="ai-welcome">${emptyState({
      icon: 'sparkles', title: 'What are you studying today?',
      text: 'Ask about a concept, a step you’re stuck on, or how to approach a problem. Answers are AI-generated and labelled.',
    })}
      <div class="ai-suggest" role="group" aria-label="Example questions">
        ${['Explain photosynthesis step by step', 'How do I balance a chemical equation?', 'Give me 3 practice questions on quadratic equations']
          .map((sg) => html`<button type="button" class="chip ai-suggest__chip" data-suggest="${sg}">${sg}</button>`)}
      </div></div>`);
    return;
  }
  setHtml(log, state.messages.map(messageHtml));
  log.scrollTop = log.scrollHeight;
}

function updateMessageEl(m) {
  const log = $('#ai-log');
  const el = log && log.querySelector(`[data-msg-key="${m._key}"]`);
  const wrap = document.createElement('div');
  setHtml(wrap, messageHtml(m));
  const fresh = wrap.firstElementChild;
  if (el) el.replaceWith(fresh); else log.appendChild(fresh);
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 140;
  if (nearBottom || m._streaming) log.scrollTop = log.scrollHeight;
}

/* ------------------------------------------------------------------ */
/* Sending + streaming                                                 */
/* ------------------------------------------------------------------ */
function setStreamingUi(on) {
  const send = $('#ai-send');
  const stop = $('#ai-stop');
  const input = $('#ai-input');
  if (!send) return;
  send.hidden = on;
  stop.hidden = !on;
  input.readOnly = on;
  $('#ai-log').setAttribute('aria-busy', String(on));
  root.querySelectorAll('[data-open],[data-delete],[data-action="new"]').forEach((b) => { b.disabled = on; });
  if (on) stop.focus(); else input.focus();
}

async function ensureConversation(firstMessage) {
  if (state.current) return state.current;
  const body = { title: firstMessage.replace(/\s+/g, ' ').slice(0, 80) };
  const cSel = $('#ai-course');
  const sSel = $('#ai-subject');
  if (cSel && cSel.value) body.course_id = Number(cSel.value);
  if (sSel && sSel.value) body.subject_id = Number(sSel.value);
  const conv = await api.post('/ai/conversations', body);
  state.current = { ...conv, messages: [] };
  state.conversations = [state.current, ...state.conversations.filter((c) => String(c.id) !== String(conv.id))];
  setQuery({ c: conv.id });
  setHeader();
  renderContextPicker();
  renderConvList();
  return state.current;
}

async function send(text) {
  const content = text.trim();
  if (!content || state.streaming || state.disabled) return;
  if (content.length > MAX_CHARS) { toast(`Please keep your question under ${fmtNumber(MAX_CHARS)} characters.`, 'warning'); return; }
  if (limitReached()) await refreshStatus().catch(() => {});
  if (state.disabled) { switchToDisabled(); return; }
  if (limitReached()) { toast('You’ve reached today’s AI question limit. It resets at 5:30 am IST — your teachers are available in Doubts.', 'warning'); return; }

  const input = $('#ai-input');
  let conv;
  try {
    conv = await ensureConversation(content);
  } catch (err) {
    if (isDisabledError(err)) { switchToDisabled(); return; }
    toastError(err, 'Could not start a conversation.');
    return;
  }

  const userMsg = keyed({ role: 'user', content, created_at: new Date(Date.now() - 1000).toISOString() });
  const aiMsg = keyed({ role: 'assistant', content: '', _streaming: true });
  if (!state.messages.length) setHtml($('#ai-log'), '');
  state.messages.push(userMsg, aiMsg);
  updateMessageEl(userMsg);
  updateMessageEl(aiMsg);
  input.value = '';
  updateCount();

  const controller = new AbortController();
  state.streaming = { controller, msg: aiMsg };
  setStreamingUi(true);

  let frame = 0;
  const paint = () => { frame = 0; updateMessageEl(aiMsg); };
  const schedulePaint = () => { if (!frame) frame = requestAnimationFrame(paint); };

  try {
    await streamSSE(`/ai/conversations/${encodeURIComponent(conv.id)}/messages`, { content }, {
      signal: controller.signal,
      onEvent: (event, data) => {
        if (event === 'delta') {
          const t = data && typeof data === 'object' ? data.text : data;
          if (t) { aiMsg.content += String(t); schedulePaint(); }
        } else if (event === 'done') {
          if (data && data.message_id) aiMsg.id = data.message_id;
          if (data && data.user_message_id) userMsg.id = data.user_message_id;
          // The stored text is authoritative (a declined answer replaces whatever was streamed).
          if (data && typeof data.content === 'string' && data.content) aiMsg.content = data.content;
          if (data && data.stop_reason === 'refusal') aiMsg._refusal = true;
          aiMsg.created_at = new Date(Date.now() - 1000).toISOString();
        } else if (event === 'error') {
          const code = data && data.code;
          if (code === 'AI_DISABLED') { aiMsg._disabled = true; return; }
          aiMsg._error = ERROR_MESSAGES[code] || (data && data.message) || 'The assistant could not finish this answer.';
          aiMsg._refunded = true;
        }
      },
    });
    if (aiMsg._disabled) { state.streaming = null; switchToDisabled(); return; }
    if (!aiMsg.content && !aiMsg._error) aiMsg._error = 'No answer was received. Please try again.';
  } catch (err) {
    if (err && err.name === 'AbortError') {
      aiMsg._stopped = true;
    } else if (isDisabledError(err)) {
      state.streaming = null;
      switchToDisabled();
      return;
    } else if (err && (err.status === 429 || err.code === 'RATE_LIMITED')) {
      aiMsg._error = err.message || 'You’ve reached today’s AI question limit. Please try again tomorrow.';
      if (!aiMsg.content) { state.messages.splice(state.messages.indexOf(userMsg), 1); input.value = content; updateCount(); }
    } else {
      aiMsg._error = friendlyError(err, 'Something went wrong while answering.');
    }
  } finally {
    if (frame) cancelAnimationFrame(frame);
    aiMsg._streaming = false;
    if (state.streaming && state.streaming.msg === aiMsg) state.streaming = null;
  }
  if (state.disabled) return;
  renderMessages();
  setStreamingUi(false);
  // Move this conversation to the top and refresh the usage meter.
  conv.updated_at = new Date().toISOString();
  state.conversations = [conv, ...state.conversations.filter((c) => String(c.id) !== String(conv.id))];
  renderConvList();
  refreshStatus().catch(() => {});
}

function updateCount() {
  const input = $('#ai-input');
  const count = $('#ai-count');
  if (!input || !count) return;
  const n = input.value.length;
  count.textContent = `${fmtNumber(n)} / ${fmtNumber(MAX_CHARS)}`;
  count.classList.toggle('ai-count--warn', n > MAX_CHARS * 0.9);
}

function wireComposer() {
  const form = $('#ai-form');
  const input = $('#ai-input');
  input.addEventListener('input', updateCount);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
}

/* ------------------------------------------------------------------ */
/* Escalate ("Ask my teacher")                                         */
/* ------------------------------------------------------------------ */
async function escalate(m, btn) {
  if (!state.current) return;
  const ok = await confirmDialog({
    title: 'Ask your teacher?',
    message: 'Your question and an excerpt of the AI answer will be sent to your teacher as a doubt. They will answer it in Doubts.',
    confirmText: 'Send to teacher',
  });
  if (!ok) return;
  btn.disabled = true;
  try {
    await api.post(`/ai/conversations/${encodeURIComponent(state.current.id)}/escalate`, m.id ? { message_id: m.id } : {});
    m._escalated = true;
    updateMessageEl(m);
    toast('Sent to your teacher. You’ll see their answer in Doubts.');
  } catch (err) {
    btn.disabled = false;
    if (isDisabledError(err)) switchToDisabled(); else toastError(err, 'Could not send this to your teacher.');
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */
delegate(root, 'click', '[data-action]', (e, el) => {
  switch (el.dataset.action) {
    case 'new': return newConversation();
    case 'stop': if (state.streaming) state.streaming.controller.abort(); return null;
    case 'toggle-list': return setListOpen(!state.listOpen);
    default: return null;
  }
});
delegate(root, 'click', '[data-open]', (e, el) => openConversation(el.dataset.open));
delegate(root, 'click', '[data-delete]', (e, el) => deleteConversation(el.dataset.delete));
delegate(root, 'click', '[data-suggest]', (e, el) => { const i = $('#ai-input'); i.value = el.dataset.suggest; updateCount(); i.focus(); });
delegate(root, 'click', '[data-copy-msg]', async (e, el) => {
  const m = state.messages.find((x) => x._key === el.dataset.copyMsg);
  if (!m) return;
  const ok = await copyText(m.content);
  toast(ok ? 'Answer copied.' : 'Could not copy — please select the text instead.', ok ? 'success' : 'error');
});
delegate(root, 'click', '[data-escalate]', (e, el) => {
  const m = state.messages.find((x) => x._key === el.dataset.escalate);
  if (m) escalate(m, el);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.listOpen && !document.body.classList.contains('has-modal')) setListOpen(false);
});
window.addEventListener('beforeunload', () => { if (state.streaming) state.streaming.controller.abort(); });

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
async function boot() {
  setHtml(root, inlineLoading(4));
  try {
    await refreshStatus();
  } catch (err) {
    setHtml(root, html`<div class="card">${errorState(err)}</div>`);
    root.querySelector('[data-retry]')?.addEventListener('click', boot, { once: true });
    return;
  }
  if (state.disabled) { renderDisabled(); return; }
  renderLayout();
  setHeader();
  renderMessages();
  renderContextPicker();
  setHtml($('#ai-conv-list'), inlineLoading(3));
  try {
    await loadConversations();
  } catch (err) {
    if (isDisabledError(err)) { switchToDisabled(); return; }
    const box = $('#ai-conv-list');
    setHtml(box, errorState(err, { compact: true }));
    box.querySelector('[data-retry]')?.addEventListener('click', () => loadConversations().catch(() => {}), { once: true });
  }
  const q = getQuery();
  if (q.c) openConversation(q.c);
}
boot();
