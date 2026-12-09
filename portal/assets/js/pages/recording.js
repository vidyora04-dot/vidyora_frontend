// Recording player: /portal/recording.html?id=<id> (any signed-in user; the API decides access).
import { bootPage, pageHeader } from '../core/shell.js';
import { api, apiUrl } from '../core/api.js';
import { hasPermission, homeArea } from '../core/auth.js';
import {
  html, setHtml, icon, loadingState, emptyState, errorState, fmtDate, fmtDateTime, fmtTime, safeUrl, pick, openModal,
  inlineLoading, getQuery, roleLabel,
} from '../core/ui.js';
import {
  recStatusBadge, visibilityBadge, youtubeCell, fmtDuration, recContext, sourceLabel,
  getPosition, setPosition, clearPosition, markWatched,
} from './shared/recording-utils.js';
import { canSeeViewers, mountViewers } from './shared/recording-viewers.js';

const { user, content } = await bootPage({ area: 'account', page: 'recording', title: 'Recording' });

const isStaff = hasPermission(user, 'recordings.read');
const area = homeArea(user);
const backHref = area === 'student' || !isStaff ? '/portal/student/recordings.html' : `/portal/${area === 'teacher' ? 'teacher' : 'admin'}/recordings.html`;
const backLink = html`<a class="btn btn--ghost btn--sm" href="${backHref}" id="rec-back">${icon('chevronLeft', 16)} All recordings</a>`;

const rawId = getQuery().id || '';
const id = /^\d+$/.test(rawId) ? rawId : '';

function showProblem({ title, text, ic = 'alert' }) {
  setHtml(content, html`${pageHeader('Recording', '', backLink)}
    <div class="card" id="rec-error">${emptyState({ icon: ic, title, text })}</div>`);
}

async function load() {
  if (!id) { showProblem({ title: 'Recording not found', text: 'This link is missing a recording number.', ic: 'video' }); return; }
  setHtml(content, html`${pageHeader('Recording', '', backLink)}${loadingState({ rows: 3 })}`);
  let r;
  try {
    r = await api.get(`/recordings/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err && err.status === 404) { showProblem({ title: 'Recording not found', text: 'It may have been deleted, or the link is wrong.', ic: 'video' }); return; }
    if (err && err.status === 403) { showProblem({ title: 'You can’t watch this recording', text: 'It is only available to students enrolled in its course or batch, and to their teachers.', ic: 'lock' }); return; }
    setHtml(content, html`${pageHeader('Recording', '', backLink)}<div class="card">${errorState(err)}</div>`);
    content.querySelector('[data-retry]')?.addEventListener('click', load, { once: true });
    return;
  }
  if (!r) { showProblem({ title: 'Recording not found', text: '', ic: 'video' }); return; }
  render(r);
}

function render(r) {
  document.title = `${r.title || 'Recording'} · VIDYORA Portal`;
  const ctx = recContext(r);
  const external = r.source === 'external';
  const extUrl = external ? safeUrl(r.external_url) : '';
  const ready = r.status === 'ready';
  const chatAvailable = isStaff && r.class_id;

  let media;
  if (external) {
    media = extUrl
      ? html`<div class="rec-external card card--pad">${icon('external', 28)}
          <p class="mb-0">This recording is stored on another website.</p>
          <a class="btn btn--primary" id="rec-open-external" href="${extUrl}" target="_blank" rel="noopener noreferrer">${icon('play', 16)} Open recording<span class="sr-only"> (opens in new tab)</span></a></div>`
      : html`<div class="card">${emptyState({ icon: 'link', title: 'Link unavailable', text: 'The recording link is not valid.' })}</div>`;
  } else if (!ready) {
    const msg = {
      recording: ['Recording in progress', 'This class is still being recorded. Check back after it ends.'],
      processing: ['Processing', 'The recording is being prepared. This usually takes a few minutes.'],
      failed: ['Recording failed', 'This recording could not be saved.'],
    }[r.status] || ['Not available yet', ''];
    media = html`<div class="card" id="rec-not-ready">${emptyState({ icon: r.status === 'failed' ? 'alert' : 'clock', title: msg[0], text: msg[1] })}</div>`;
  } else {
    media = html`<div class="rec-player">
      <video id="rec-video" controls preload="metadata" playsinline controlslist="nodownload" src="${apiUrl(`/recordings/${encodeURIComponent(r.id)}/stream`)}" data-recording-id="${r.id}">
        Your browser cannot play this video.
      </video>
      <div id="rec-video-error" class="alert alert--error" role="alert" hidden></div>
      <p class="text-xs text-muted mb-0" id="rec-resume-note" aria-live="polite"></p>
    </div>`;
  }

  setHtml(content, html`${pageHeader(r.title || 'Recording', ctx.join(' · '), html`${chatAvailable ? html`<button type="button" class="btn btn--secondary btn--sm" id="rec-chat-btn" data-action="chat">${icon('message', 16)} Chat transcript</button>` : ''}${backLink}`)}
    <div class="rec-layout">
      <div class="rec-layout__main">${media}</div>
      <aside class="card card--pad rec-layout__side" aria-label="Recording details">
        <dl class="kv" id="rec-details">
          ${pick(r, 'course_title', 'course_name') ? html`<dt>Course</dt><dd>${pick(r, 'course_title', 'course_name')}</dd>` : ''}
          ${pick(r, 'subject_name', 'subject_title') ? html`<dt>Subject</dt><dd>${pick(r, 'subject_name', 'subject_title')}</dd>` : ''}
          ${pick(r, 'batch_name', 'batch_title') ? html`<dt>Batch</dt><dd>${pick(r, 'batch_name', 'batch_title')}</dd>` : ''}
          ${pick(r, 'class_title', 'class_name') ? html`<dt>Class</dt><dd>${pick(r, 'class_title', 'class_name')}</dd>` : ''}
          ${pick(r, 'teacher_name', 'created_by_name') ? html`<dt>Recorded by</dt><dd>${pick(r, 'teacher_name', 'created_by_name')}</dd>` : ''}
          <dt>Recorded</dt><dd>${fmtDateTime(pick(r, 'recorded_at', 'created_at'))}</dd>
          <dt>Duration</dt><dd>${fmtDuration(r.duration_sec)}</dd>
          ${isStaff ? html`<dt>Status</dt><dd>${recStatusBadge(r.status)}</dd>
            <dt>Source</dt><dd>${sourceLabel(r.source)}</dd>
            <dt>Visibility</dt><dd>${visibilityBadge(r.visibility)}</dd>
            ${r.youtube_status || r.youtube_url ? html`<dt>YouTube</dt><dd>${youtubeCell(r)}</dd>` : ''}` : ''}
        </dl>
        ${r.description ? html`<p class="pre-wrap text-sm rec-desc" id="rec-description">${r.description}</p>` : ''}
      </aside>
    </div>
    ${canSeeViewers(user) ? html`<section class="card rec-viewers" id="rec-viewers" aria-labelledby="rec-viewers-h" aria-live="polite"></section>` : ''}`);
  const viewersEl = content.querySelector('#rec-viewers');
  if (viewersEl) mountViewers(viewersEl, user, r); // §36 recording analytics

  const video = content.querySelector('#rec-video');
  if (video) wirePlayer(video, r);
  content.querySelector('#rec-chat-btn')?.addEventListener('click', () => showChat(r));
}

function wirePlayer(video, r) {
  const rid = String(r.id);
  const note = content.querySelector('#rec-resume-note');
  let lastSaved = 0;
  let done = false;

  video.addEventListener('loadedmetadata', () => {
    const pos = getPosition(rid);
    const dur = Number.isFinite(video.duration) ? video.duration : Number(r.duration_sec) || 0;
    if (pos > 5 && (!dur || pos < dur - 5)) {
      try { video.currentTime = pos; } catch { /* not seekable yet */ }
      note.textContent = `Resumed from ${fmtDuration(pos)}.`;
    }
  }, { once: true });

  const save = () => {
    if (done) return;
    const t = video.currentTime;
    if (t > 1) setPosition(rid, t);
  };
  video.addEventListener('timeupdate', () => {
    const t = video.currentTime;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Number(r.duration_sec) || 0;
    if (dur && t / dur >= 0.95) markWatched(rid);
    if (Math.abs(t - lastSaved) >= 5) { lastSaved = t; save(); }
  });
  video.addEventListener('pause', save);
  video.addEventListener('ended', () => { done = true; clearPosition(rid); markWatched(rid); note.textContent = 'Finished — marked as watched.'; });
  video.addEventListener('play', () => { done = false; });
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  video.addEventListener('error', () => {
    const el = content.querySelector('#rec-video-error');
    if (!el) return;
    setHtml(el, html`${icon('alert', 18)}<div>The video could not be played. You may not have access, or the file is missing. Try reloading the page.</div>`);
    el.hidden = false;
  });
}

async function showChat(r) {
  const m = openModal({
    title: 'Chat transcript',
    description: r.title || '',
    size: 'lg',
    body: html`<div id="rec-chat" aria-live="polite">${inlineLoading(4)}</div>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>`,
  });
  const box = m.el.querySelector('#rec-chat');
  try {
    const { items } = await api.list(`/classes/${encodeURIComponent(r.class_id)}/chat`, { limit: 500 });
    if (!items.length) { setHtml(box, emptyState({ icon: 'message', title: 'No chat messages', text: 'Nobody wrote in the chat during this class.', compact: true })); return; }
    const sorted = items.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    setHtml(box, html`<ol class="chat-log">${sorted.map((c) => html`<li class="chat-log__item">
      <div class="chat-log__head"><strong>${pick(c, 'name', 'user_name', 'author_name') || 'Participant'}</strong>
        ${pick(c, 'role') ? html`<span class="text-xs text-muted">${roleLabel(c.role)}</span>` : ''}
        <time class="text-xs text-muted" datetime="${c.created_at || ''}">${fmtDate(c.created_at)} ${fmtTime(c.created_at)}</time></div>
      <div class="chat-log__text pre-wrap">${pick(c, 'text', 'message') || ''}</div></li>`)}</ol>`);
  } catch (err) {
    setHtml(box, errorState(err, { compact: true }));
    box.querySelector('[data-retry]')?.addEventListener('click', () => { m.close(null); showChat(r); }, { once: true });
  }
}

load();
