// §39 Course player: /portal/learn?course=<id>[&lesson=<id>]
// Students (student.self) learn with progress; staff with courses.manage / curriculum.edit get a read-only
// "preview as student" (the API answers preview:true and refuses progress writes).
import { bootPage } from '../core/shell.js';
import { api } from '../core/api.js';
import { getMe, hasPermission, homeArea } from '../core/auth.js';
import {
  html, raw, setHtml, icon, emptyState, errorState, loadingState, inlineLoading, fmtDateTime, fmtTime, fmtDate,
  safeUrl, safeLink, toast, toastError, getQuery, titleCase,
} from '../core/ui.js';
import { fmtDuration } from './shared/recording-utils.js';

// Students keep "My courses" highlighted in their menu; staff get their own menu (no active item).
let me = null;
try { me = await getMe(); } catch { /* bootPage shows the error state */ }
const studentArea = !!me && homeArea(me) === 'student';
const { user, content } = await bootPage({
  area: studentArea ? 'student' : 'account',
  page: studentArea ? 'courses' : 'learn',
  permission: ['student.self', 'courses.manage', 'curriculum.edit'],
  title: 'Course player',
});

const isStudent = hasPermission(user, 'student.self') && homeArea(user) === 'student';
const myCoursesHref = '/portal/student/courses';
const builderHref = (courseId) => {
  const area = homeArea(user) === 'teacher' ? 'teacher' : 'admin';
  return `/portal/${area}/course-builder?id=${encodeURIComponent(courseId)}`;
};

const TYPE = {
  video: { label: 'Video', icon: 'video' },
  notes: { label: 'Notes', icon: 'file' },
  live_class: { label: 'Live class', icon: 'calendar' },
  test: { label: 'Test', icon: 'clipboard' },
  assignment: { label: 'Assignment', icon: 'assignment' },
  text: { label: 'Reading', icon: 'book' },
};
const STATUS_LABEL = { completed: 'Completed', in_progress: 'In progress', not_started: 'Not started' };
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const REPORT_EVERY_MS = 10_000;

const q = getQuery();
const courseId = /^\d+$/.test(q.course || '') ? q.course : '';
let wantedLesson = /^\d+$/.test(q.lesson || '') ? Number(q.lesson) : null;

/** Page state */
let course = null; // GET /learn/courses/:id
let preview = false;
let currentLesson = null; // GET /learn/lessons/:id
let player = null; // active video tracker { flush(), destroy() }
let loadSeq = 0;

function fmtMinutes(min) {
  const n = Math.round(Number(min));
  if (!Number.isFinite(n) || n <= 0) return '';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function setUrl(lessonId) {
  const qs = new URLSearchParams({ course: String(courseId) });
  if (lessonId) qs.set('lesson', String(lessonId));
  history.replaceState(null, '', `${window.location.pathname}?${qs}`);
}

function lessonHref(id) {
  return `/portal/learn?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(id)}`;
}

/* ------------------------------------------------------------------ */
/* Course load + layout                                                */
/* ------------------------------------------------------------------ */
function showProblem({ title, text, ic = 'alert', action = '' }) {
  setHtml(content, html`<div class="card" id="learn-error">${emptyState({ icon: ic, title, text, action })}</div>`);
}

function backAction() {
  return isStudent
    ? html`<a class="btn btn--primary" href="${myCoursesHref}">${icon('grad', 16)} My courses</a>`
    : html`<a class="btn btn--primary" href="/portal/">${icon('home', 16)} Go to dashboard</a>`;
}

async function loadCourse() {
  if (!courseId) {
    showProblem({ title: 'Course not found', text: 'This link is missing a course number.', ic: 'book', action: backAction() });
    return;
  }
  setHtml(content, loadingState({ rows: 6, label: 'Loading course…' }));
  try {
    course = await api.get(`/learn/courses/${encodeURIComponent(courseId)}`);
  } catch (err) {
    if (err && err.status === 401) return;
    if (err && err.status === 403) {
      showProblem({ title: 'You’re not enrolled in this course', text: 'Only students enrolled in a batch of this course can open its lessons.', ic: 'lock', action: backAction() });
      return;
    }
    if (err && err.status === 404) {
      showProblem({ title: 'Course not found', text: 'It may have been removed, or the link is wrong.', ic: 'book', action: backAction() });
      return;
    }
    setHtml(content, html`<div class="card">${errorState(err)}</div>`);
    content.querySelector('[data-retry]')?.addEventListener('click', loadCourse, { once: true });
    return;
  }
  preview = !!course.preview;
  renderLayout();
  const all = allLessons();
  if (!all.length) {
    setHtml(viewerEl(), html`<div class="card">${emptyState({ icon: 'book', title: 'No lessons yet', text: 'This course has no published lessons yet. Please check back soon.', action: backAction() })}</div>`);
    return;
  }
  const first = wantedLesson || course.resume_lesson_id || all[0].id;
  openLesson(first, { focus: false });
}

function allLessons() {
  return (course?.modules || []).flatMap((m) => (m.lessons || []).map((l) => ({ ...l, module_id: m.id })));
}
function findLesson(id) {
  for (const m of course?.modules || []) {
    const l = (m.lessons || []).find((x) => String(x.id) === String(id));
    if (l) return { module: m, lesson: l };
  }
  return null;
}

function progressBar(p) {
  const pct = Math.max(0, Math.min(100, Number(p?.percent) || 0));
  return html`<div class="learn-progress" id="learn-progress" role="progressbar" aria-label="Course progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
    <span class="learn-progress__bar" aria-hidden="true"><span class="learn-progress__fill" style="width:${pct}%"></span></span>
    <span class="learn-progress__text">${pct}%</span></div>`;
}

function statusIcon(status) {
  const s = STATUS_LABEL[status] ? status : 'not_started';
  const ic = s === 'completed' ? icon('check', 13) : s === 'in_progress' ? raw('<span class="learn-dot" aria-hidden="true"></span>') : '';
  return html`<span class="learn-status learn-status--${s}" aria-hidden="true">${ic}</span><span class="sr-only" data-status-text>${STATUS_LABEL[s]}: </span>`;
}

function lessonItem(l) {
  const t = TYPE[l.type] || { label: titleCase(l.type || 'Lesson'), icon: 'file' };
  const dur = fmtMinutes(l.duration_min);
  return html`<li><a class="learn-lesson" href="${lessonHref(l.id)}" data-lesson-id="${l.id}" data-status="${l.status || 'not_started'}" data-type="${l.type}">
    ${statusIcon(l.status)}
    <span class="learn-lesson__body"><span class="learn-lesson__title">${l.title}</span>
      <span class="learn-lesson__meta"><span class="learn-lesson__type">${icon(t.icon, 13)} ${t.label}</span>${dur ? html`<span>${dur}</span>` : ''}${l.is_preview ? html`<span class="badge badge--info badge--plain">Free preview</span>` : ''}</span>
    </span></a></li>`;
}

function moduleBlock(m, i) {
  const pct = Number(m.progress?.percent) || 0;
  return html`<section class="learn-module" data-module-id="${m.id}" aria-labelledby="learn-mod-${m.id}">
    <div class="learn-module__head">
      <h2 class="learn-module__title" id="learn-mod-${m.id}"><span class="learn-module__num">Module ${i + 1}</span>${m.title}</h2>
      ${preview ? '' : html`<span class="learn-module__pct" data-module-progress="${m.id}" title="Module progress">${pct}%</span>`}
    </div>
    <ol class="learn-module__lessons">${(m.lessons || []).map(lessonItem)}</ol>
  </section>`;
}

function renderLayout() {
  const c = course.course || {};
  document.title = `${c.title || 'Course'} · VIDYORA Portal`;
  const total = course.progress?.total ?? allLessons().length;
  const back = isStudent
    ? html`<a class="btn btn--ghost btn--sm" href="${myCoursesHref}" id="learn-back">${icon('chevronLeft', 16)} My courses</a>`
    : hasPermission(user, 'courses.manage') || hasPermission(user, 'curriculum.edit')
      ? html`<a class="btn btn--ghost btn--sm" href="${builderHref(c.id)}" id="learn-back">${icon('chevronLeft', 16)} Course builder</a>` : '';
  setHtml(content, html`
    ${preview ? html`<div class="alert alert--warning preview-banner" role="note" id="learn-preview-banner">${icon('eye', 18)}
      <div><strong>Preview as student — progress is not saved.</strong> You see the published lessons exactly as enrolled students do.</div></div>` : ''}
    <div class="learn-head">
      <div class="learn-head__main">
        <p class="learn-head__eyebrow">${preview ? 'Course preview' : 'My course'}</p>
        <h1 class="learn-head__title" id="learn-course-title">${c.title || 'Course'}</h1>
      </div>
      <div class="learn-head__side">
        ${preview ? html`<span class="text-sm text-muted">${total} ${total === 1 ? 'lesson' : 'lessons'}</span>` : html`
          <div class="learn-head__progress">${progressBar(course.progress)}
            <span class="text-xs text-muted" id="learn-progress-count">${course.progress?.completed ?? 0} of ${total} lessons completed</span></div>`}
        ${back}
      </div>
    </div>
    <div class="learn-layout">
      <aside class="learn-side card" id="learn-sidebar" aria-label="Course content">
        <button type="button" class="learn-side__toggle" id="learn-outline-toggle" aria-expanded="false" aria-controls="learn-outline">
          ${icon('list', 18)} <span>Course content</span> ${icon('chevronDown', 16)}</button>
        <nav class="learn-side__nav" id="learn-outline" aria-label="Modules and lessons">
          ${(course.modules || []).map(moduleBlock)}
        </nav>
      </aside>
      <section class="learn-main" id="learn-viewer" aria-label="Lesson" tabindex="-1"></section>
    </div>`);

  const toggle = content.querySelector('#learn-outline-toggle');
  const side = content.querySelector('#learn-sidebar');
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    side.classList.toggle('is-open', open);
  });
  content.querySelector('#learn-outline').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-lesson-id]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    toggle.setAttribute('aria-expanded', 'false');
    side.classList.remove('is-open');
    openLesson(Number(a.dataset.lessonId), { focus: true });
  });
}

function viewerEl() { return content.querySelector('#learn-viewer'); }

/* ------------------------------------------------------------------ */
/* Sidebar / progress updates (no reload)                              */
/* ------------------------------------------------------------------ */
function highlight(id) {
  content.querySelectorAll('#learn-outline a[data-lesson-id]').forEach((a) => {
    const on = String(a.dataset.lessonId) === String(id);
    a.classList.toggle('is-current', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const cur = content.querySelector('#learn-outline a.is-current');
  if (cur && typeof cur.scrollIntoView === 'function') cur.scrollIntoView({ block: 'nearest' });
}

function summarise(lessons) {
  const done = lessons.filter((l) => l.status === 'completed').length;
  return { completed: done, total: lessons.length, percent: lessons.length ? Math.round((100 * done) / lessons.length) : 0 };
}

function setLessonStatus(id, status) {
  const hit = findLesson(id);
  if (!hit || !STATUS_LABEL[status]) return;
  hit.lesson.status = status;
  const a = content.querySelector(`#learn-outline a[data-lesson-id="${CSS.escape(String(id))}"]`);
  if (a) {
    a.dataset.status = status;
    const st = a.querySelector('.learn-status');
    const sr = a.querySelector('[data-status-text]');
    if (st) {
      st.className = `learn-status learn-status--${status}`;
      setHtml(st, status === 'completed' ? icon('check', 13) : status === 'in_progress' ? raw('<span class="learn-dot" aria-hidden="true"></span>') : '');
    }
    if (sr) sr.textContent = `${STATUS_LABEL[status]}: `;
  }
}

function applyProgress({ course_progress: cp, module_progress: mp } = {}) {
  if (preview) return;
  // Recompute locally (same maths as the server), then prefer the server's numbers when given.
  for (const m of course.modules || []) {
    m.progress = summarise(m.lessons || []);
    if (mp && String(mp.module_id) === String(m.id)) m.progress = { completed: mp.completed, total: mp.total, percent: mp.percent };
    const el = content.querySelector(`[data-module-progress="${CSS.escape(String(m.id))}"]`);
    if (el) el.textContent = `${m.progress.percent}%`;
  }
  course.progress = cp ? { completed: cp.completed, total: cp.total, percent: cp.percent } : summarise(allLessons());
  const bar = content.querySelector('#learn-progress');
  if (bar) {
    const pct = Math.max(0, Math.min(100, Number(course.progress.percent) || 0));
    bar.setAttribute('aria-valuenow', String(pct));
    bar.querySelector('.learn-progress__fill').style.width = `${pct}%`;
    bar.querySelector('.learn-progress__text').textContent = `${pct}%`;
  }
  const count = content.querySelector('#learn-progress-count');
  if (count) count.textContent = `${course.progress.completed} of ${course.progress.total} lessons completed`;
}

/* ------------------------------------------------------------------ */
/* Lesson viewer                                                       */
/* ------------------------------------------------------------------ */
function stopPlayer() {
  if (player) { try { player.flush(); player.destroy(); } catch { /* ignore */ } }
  player = null;
}

async function openLesson(id, { focus = false } = {}) {
  stopPlayer();
  const seq = ++loadSeq;
  const viewer = viewerEl();
  if (!viewer) return;
  highlight(id);
  setUrl(id);
  setHtml(viewer, html`<div class="card card--pad" aria-busy="true">${inlineLoading(5)}</div>`);
  let l;
  try {
    l = await api.get(`/learn/lessons/${encodeURIComponent(id)}`);
  } catch (err) {
    if (seq !== loadSeq) return;
    if (err && err.status === 401) return;
    const title = err?.status === 404 ? 'Lesson not found' : err?.status === 403 ? 'You’re not enrolled in this course' : '';
    if (title) {
      setHtml(viewer, html`<div class="card" id="learn-lesson-error">${emptyState({ icon: err.status === 403 ? 'lock' : 'book', title,
        text: err.status === 404 ? 'This lesson may have been removed or is not published yet. Pick another lesson from the course content.' : 'Only students enrolled in a batch of this course can open its lessons.',
        action: err.status === 403 ? backAction() : '' })}</div>`);
      return;
    }
    setHtml(viewer, html`<div class="card">${errorState(err)}</div>`);
    viewer.querySelector('[data-retry]')?.addEventListener('click', () => openLesson(id, { focus }), { once: true });
    return;
  }
  if (seq !== loadSeq) return;
  currentLesson = l;
  wantedLesson = l.id;
  if (!preview && l.progress) {
    const status = l.progress.status === 'completed' ? 'completed' : 'in_progress';
    const before = findLesson(l.id)?.lesson.status;
    setLessonStatus(l.id, status);
    if (before !== status) applyProgress();
  }
  renderLesson(l);
  if (focus) viewer.querySelector('#learn-lesson-title')?.focus();
}

function lessonStatus(l) {
  return findLesson(l.id)?.lesson.status || (l.progress?.status === 'completed' ? 'completed' : 'not_started');
}

function completeButton(l) {
  if (preview) return '';
  const done = lessonStatus(l) === 'completed';
  return html`<button type="button" class="btn ${done ? 'btn--secondary' : 'btn--primary'}" id="learn-complete" data-completed="${done ? 'true' : 'false'}">
    ${icon(done ? 'undo' : 'checkCircle', 16)} ${done ? 'Mark as not complete' : 'Mark as complete'}</button>`;
}

function renderLesson(l) {
  const viewer = viewerEl();
  const t = TYPE[l.type] || { label: titleCase(l.type || 'Lesson'), icon: 'file' };
  const dur = fmtMinutes(l.duration_min);
  const done = !preview && lessonStatus(l) === 'completed';
  document.title = `${l.title} · ${course?.course?.title || 'Course'} · VIDYORA Portal`;
  setHtml(viewer, html`<article class="card learn-lesson-card" data-lesson="${l.id}" data-type="${l.type}">
    <header class="learn-lesson-card__head">
      <p class="learn-lesson-card__crumb">${l.module_title || ''}</p>
      <h2 class="learn-lesson-card__title" id="learn-lesson-title" tabindex="-1">${l.title}</h2>
      <div class="learn-lesson-card__meta">
        <span class="badge badge--plain">${icon(t.icon, 13)} ${t.label}</span>
        ${dur ? html`<span class="text-sm text-muted">${icon('clock', 13)} ${dur}</span>` : ''}
        ${done ? html`<span class="badge badge--success" id="learn-done-badge">${icon('check', 13)} Completed</span>` : ''}
      </div>
    </header>
    <div class="learn-content" id="learn-content">${contentView(l)}</div>
    <footer class="learn-actions">
      <button type="button" class="btn btn--secondary" id="learn-prev" ${l.prev_lesson_id ? '' : raw('disabled')} data-target="${l.prev_lesson_id || ''}">${icon('chevronLeft', 16)} Previous</button>
      <span class="learn-actions__mid">${completeButton(l)}</span>
      <button type="button" class="btn btn--secondary" id="learn-next" ${l.next_lesson_id ? '' : raw('disabled')} data-target="${l.next_lesson_id || ''}">Next ${icon('chevronRight', 16)}</button>
    </footer>
    <p class="sr-only" aria-live="polite" id="learn-announce"></p>
  </article>`);

  viewer.querySelector('#learn-prev').addEventListener('click', () => { if (l.prev_lesson_id) openLesson(l.prev_lesson_id, { focus: true }); });
  viewer.querySelector('#learn-next').addEventListener('click', () => { if (l.next_lesson_id) openLesson(l.next_lesson_id, { focus: true }); });
  viewer.querySelector('#learn-complete')?.addEventListener('click', (e) => toggleComplete(l, e.currentTarget));

  viewer.querySelector('#learn-youtube-play')?.addEventListener('click', (e) => {
    const box = viewer.querySelector('#learn-youtube');
    const id = box?.dataset.youtubeId || '';
    if (!YT_ID.test(id)) return;
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
    iframe.title = `${l.title} (YouTube video)`;
    iframe.allow = 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.id = 'learn-youtube-frame';
    e.currentTarget.parentElement.replaceChildren(iframe);
    iframe.focus();
  }, { once: true });

  const video = viewer.querySelector('#learn-video');
  if (video) player = trackVideo(video, l);
}

function refreshCompleteUi(l) {
  const viewer = viewerEl();
  const btn = viewer?.querySelector('#learn-complete');
  const done = lessonStatus(l) === 'completed';
  if (btn) {
    btn.dataset.completed = done ? 'true' : 'false';
    btn.className = `btn ${done ? 'btn--secondary' : 'btn--primary'}`;
    setHtml(btn, html`${icon(done ? 'undo' : 'checkCircle', 16)} ${done ? 'Mark as not complete' : 'Mark as complete'}`);
  }
  const meta = viewer?.querySelector('.learn-lesson-card__meta');
  const badge = viewer?.querySelector('#learn-done-badge');
  if (done && !badge && meta) meta.insertAdjacentHTML('beforeend', String(html`<span class="badge badge--success" id="learn-done-badge">${icon('check', 13)} Completed</span>`));
  if (!done && badge) badge.remove();
}

async function toggleComplete(l, btn) {
  if (btn.disabled) return;
  const target = btn.dataset.completed !== 'true';
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    const r = await api.post(`/learn/lessons/${encodeURIComponent(l.id)}/progress`, { completed: target });
    handleProgress(l, r, { manual: true });
  } catch (err) {
    toastError(err, 'Could not save your progress.');
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
}

/** Apply a POST …/progress response: sidebar tick, module %, course %, button state. */
function handleProgress(l, r, { manual = false } = {}) {
  if (!r) return;
  const before = findLesson(l.id)?.lesson.status;
  const status = r.status === 'completed' ? 'completed' : 'in_progress';
  setLessonStatus(l.id, status);
  applyProgress(r);
  if (currentLesson && String(currentLesson.id) === String(l.id)) {
    refreshCompleteUi(l);
    const live = viewerEl()?.querySelector('#learn-announce');
    if (before !== status) {
      const msg = status === 'completed' ? `Lesson completed. Course progress ${course.progress.percent}%.` : `Lesson marked as not complete. Course progress ${course.progress.percent}%.`;
      if (live) live.textContent = msg;
      if (manual || status === 'completed') toast(status === 'completed' ? 'Lesson completed' : 'Marked as not complete', status === 'completed' ? 'success' : 'info', { timeout: 2500 });
    }
  }
}

/* ---------- content per type ---------- */
function contentView(l) {
  const c = l.content;
  if (!c) {
    return html`<div class="learn-empty" id="learn-unavailable">${emptyState({ icon: 'alert', title: 'This lesson’s content is not available right now', text: 'Your teacher may be updating it. Try again later or continue with the next lesson.', compact: true })}</div>`;
  }
  switch (l.type) {
    case 'video': return videoView(l, c);
    case 'notes': return notesView(c);
    case 'live_class': return liveView(c);
    case 'test': return taskView('test', c);
    case 'assignment': return taskView('assignment', c);
    case 'text': return html`<div class="learn-text" id="learn-text">${raw(String(c.body_html || ''))}</div>`; // server-sanitised Markdown (§39.2)
    default: return html`<p class="text-muted">This lesson type is not supported yet.</p>`;
  }
}

function videoView(l, c) {
  if (c.source === 'file' && c.media_url && String(c.media_url).startsWith('/api/v1/')) {
    return html`<div class="rec-player learn-video">
      <video id="learn-video" controls preload="metadata" playsinline controlslist="nodownload" src="${c.media_url}" data-video-lesson="${l.id}">
        Your browser cannot play this video.
      </video>
      <div id="learn-video-error" class="alert alert--error" role="alert" hidden></div>
      <p class="text-xs text-muted mb-0" id="learn-resume-note" aria-live="polite">${preview ? '' : 'Your progress is saved as you watch — the lesson completes itself at 90 %.'}</p>
    </div>`;
  }
  if (c.source === 'youtube' && YT_ID.test(String(c.youtube_id || ''))) {
    // Click-to-load facade (§24): nothing is requested from YouTube (no thumbnail, no script) until the learner presses
    // play; then a youtube-nocookie iframe replaces the placeholder (CSP frame-src allowed on /portal/learn only).
    const url = `https://www.youtube.com/watch?v=${encodeURIComponent(c.youtube_id)}`;
    return html`<div class="learn-ytplayer" id="learn-youtube" data-youtube-id="${c.youtube_id}">
      <div class="learn-ytplayer__frame">
        <button type="button" class="learn-ytplayer__play" id="learn-youtube-play" aria-label="Play video: ${l.title}">
          <span class="learn-ytplayer__icon" aria-hidden="true">${icon('play', 32)}</span>
          <span class="learn-ytplayer__text">Play video</span>
          <span class="learn-ytplayer__note">Loads from YouTube (privacy-enhanced mode)</span>
        </button>
      </div>
      <p class="text-xs text-muted mb-0">${preview ? '' : 'YouTube videos can’t report your progress — press “Mark as complete” when you have watched it. '}<a id="learn-youtube-open" href="${url}" target="_blank" rel="noopener noreferrer">Open on YouTube<span class="sr-only"> (opens in new tab)</span></a></p>
    </div>`;
  }
  if (c.source === 'external') {
    const url = safeUrl(c.url);
    if (url) {
      return html`<div class="learn-yt" id="learn-external"><div class="learn-yt__art" aria-hidden="true">${icon('external', 36)}</div>
        <div class="learn-yt__body"><p class="mb-0"><strong>This video is stored on another website.</strong></p>
        <a class="btn btn--primary" id="learn-external-open" href="${url}" target="_blank" rel="noopener noreferrer">${icon('play', 16)} Open video<span class="sr-only"> (opens in new tab)</span></a></div></div>`;
    }
  }
  return contentView({ ...l, content: null });
}

function notesView(c) {
  const view = c.file_url && String(c.file_url).startsWith('/api/v1/') ? c.file_url : '';
  const dl = c.download_url && String(c.download_url).startsWith('/api/v1/') ? c.download_url : '';
  const link = !view ? safeUrl(c.link_url) : '';
  return html`<div class="learn-notes" id="learn-notes">
    <div class="learn-notes__icon" aria-hidden="true">${icon('file', 28)}</div>
    <div class="learn-notes__body">
      <h3 class="learn-notes__title">${c.title || 'Notes'}</h3>
      ${c.description ? html`<p class="pre-wrap text-sm">${c.description}</p>` : ''}
      ${c.file_name ? html`<p class="text-xs text-muted">${c.file_name}</p>` : ''}
      <div class="row">
        ${view ? html`<a class="btn btn--primary" id="learn-notes-view" href="${view}" target="_blank" rel="noopener">${icon('eye', 16)} View<span class="sr-only"> (opens in new tab)</span></a>` : ''}
        ${dl ? html`<a class="btn btn--secondary" id="learn-notes-download" href="${dl}" download>${icon('download', 16)} Download</a>` : ''}
        ${link ? html`<a class="btn btn--primary" id="learn-notes-link" href="${link}" target="_blank" rel="noopener noreferrer">${icon('external', 16)} Open link<span class="sr-only"> (opens in new tab)</span></a>` : ''}
      </div>
      ${view && !dl ? html`<p class="text-xs text-muted mb-0">Downloading is turned off for these notes — you can view them online.</p>` : ''}
    </div></div>`;
}

const CLASS_STATUS = { scheduled: ['Scheduled', 'info'], live: ['Live now', 'live'], completed: ['Completed', 'success'], cancelled: ['Cancelled', 'danger'] };
function liveView(c) {
  const st = CLASS_STATUS[c.status] || [titleCase(c.status || 'scheduled'), ''];
  const sameDay = fmtDate(c.starts_at) === fmtDate(c.ends_at);
  const when = `${fmtDateTime(c.starts_at)} – ${sameDay ? fmtTime(c.ends_at) : fmtDateTime(c.ends_at)} IST`;
  const href = safeLink(c.timetable_url) || '/portal/student/timetable';
  return html`<div class="learn-task" id="learn-live">
    <div class="learn-task__icon" aria-hidden="true">${icon('calendar', 26)}</div>
    <div class="learn-task__body">
      <h3 class="learn-task__title">${c.title || 'Live class'}</h3>
      <dl class="kv">
        <dt>When</dt><dd><time datetime="${c.starts_at || ''}">${when}</time></dd>
        <dt>Status</dt><dd><span class="badge ${st[1] ? `badge--${st[1]}` : ''}" data-class-status="${c.status || ''}">${st[0]}</span></dd>
        ${preview ? '' : html`<dt>Your batch</dt><dd>${c.in_your_batch ? 'Yes — this class is for your batch' : 'No — this class was held for another batch of the course'}</dd>`}
      </dl>
      ${preview ? '' : html`<a class="btn btn--primary" id="learn-live-open" href="${href}">${icon('calendar', 16)} Open my timetable</a>`}
    </div></div>`;
}

const TASK_STATE = {
  available: ['Available — you can start now', 'success'], in_progress: ['In progress', 'warning'], submitted: ['Submitted', 'success'],
  upcoming: ['Not open yet', 'info'], missed: ['Closed — missed', 'danger'], unavailable: ['Not available for your batch', ''],
  pending: ['Not submitted yet', 'warning'], overdue: ['Overdue', 'danger'], graded: ['Graded', 'success'], returned: ['Returned to you', 'info'],
  closed: ['Closed', ''], draft: ['Draft (not visible to students)', ''], staff_preview: ['Visible to students', 'info'],
};
function taskView(kind, c) {
  const st = TASK_STATE[c.state] || [titleCase(c.state || ''), ''];
  const url = !preview ? safeLink(c.url) : '';
  const btnLabel = kind === 'test'
    ? (c.state === 'submitted' ? 'View result' : c.state === 'in_progress' ? 'Continue test' : 'Start test')
    : 'Open assignments';
  return html`<div class="learn-task" id="learn-${kind}">
    <div class="learn-task__icon" aria-hidden="true">${icon(kind === 'test' ? 'clipboard' : 'assignment', 26)}</div>
    <div class="learn-task__body">
      <h3 class="learn-task__title">${c.title || (kind === 'test' ? 'Test' : 'Assignment')}</h3>
      <dl class="kv">
        <dt>Status</dt><dd><span class="badge ${st[1] ? `badge--${st[1]}` : ''}" data-state="${c.state || ''}">${st[0]}</span></dd>
        ${kind === 'test' && c.duration_min ? html`<dt>Duration</dt><dd>${fmtMinutes(c.duration_min)}</dd>` : ''}
        ${kind === 'assignment' && c.due_at ? html`<dt>Due</dt><dd>${fmtDateTime(c.due_at)} IST</dd>` : ''}
      </dl>
      ${url ? html`<a class="btn btn--primary" id="learn-${kind}-open" href="${url}">${icon(kind === 'test' ? 'play' : 'assignment', 16)} ${btnLabel}</a>` : ''}
      ${!preview ? html`<p class="text-xs text-muted mb-0">This lesson completes itself when you submit the ${kind}.</p>` : ''}
    </div></div>`;
}

/* ------------------------------------------------------------------ */
/* Video progress tracking                                              */
/* ------------------------------------------------------------------ */
// watched_seconds = media time actually played (seeking does not count), accumulated over sessions (server keeps the max).
function trackVideo(video, l) {
  const startWatched = Number(l.progress?.watched_seconds) || 0;
  let watched = 0; // this page view
  let last = null;
  let seeking = false;
  let lastSent = null;
  let timer = null;
  let destroyed = false;
  const note = viewerEl()?.querySelector('#learn-resume-note');

  const onMeta = () => {
    const pos = Number(l.progress?.position_seconds) || 0;
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    if (pos > 5 && (!dur || pos < dur - 5)) {
      try { video.currentTime = pos; } catch { /* not seekable yet */ }
      if (note) note.textContent = `Resumed from ${fmtDuration(pos)}.`;
    }
    last = video.currentTime;
  };
  const onTime = () => {
    const t = video.currentTime;
    if (!seeking && !video.paused && last !== null) {
      const d = t - last;
      if (d > 0 && d < 3) watched += d; // normal playback step (timeupdate fires ~4×/s); jumps are seeks
    }
    last = t;
  };
  const onSeeking = () => { seeking = true; };
  const onSeeked = () => { seeking = false; last = video.currentTime; };
  const onPlay = () => { last = video.currentTime; };

  const payload = () => {
    const body = { position_seconds: Math.max(0, Math.floor(video.currentTime || 0)), watched_seconds: Math.floor(startWatched + watched) };
    if (Number.isFinite(video.duration) && video.duration >= 1) body.duration_seconds = Math.round(video.duration);
    return body;
  };
  const send = async ({ keepalive = false } = {}) => {
    if (preview || (destroyed && !keepalive)) return;
    const body = payload();
    const key = JSON.stringify(body);
    if (key === lastSent) return;
    lastSent = key;
    try {
      const r = await api.post(`/learn/lessons/${encodeURIComponent(l.id)}/progress`, body, keepalive ? { keepalive: true } : undefined);
      handleProgress(l, r);
    } catch (err) {
      lastSent = null;
      if (err && err.status !== 401) console.warn('progress not saved', err.message);
    }
  };

  const onPause = () => { if (!video.ended) send(); };
  const onEnded = () => { send(); };
  const onHide = () => { if (document.visibilityState === 'hidden') send({ keepalive: true }); };
  const onPageHide = () => send({ keepalive: true });
  const onError = () => {
    const el = viewerEl()?.querySelector('#learn-video-error');
    if (!el) return;
    setHtml(el, html`${icon('alert', 18)}<div>The video could not be played. The file may be missing — try reloading the page.</div>`);
    el.hidden = false;
  };

  video.addEventListener('loadedmetadata', onMeta, { once: true });
  video.addEventListener('timeupdate', onTime);
  video.addEventListener('seeking', onSeeking);
  video.addEventListener('seeked', onSeeked);
  video.addEventListener('play', onPlay);
  video.addEventListener('pause', onPause);
  video.addEventListener('ended', onEnded);
  video.addEventListener('error', onError);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onPageHide);
  if (!preview) timer = setInterval(() => { if (!video.paused && !video.ended) send(); }, REPORT_EVERY_MS);

  return {
    flush() { if (!destroyed && watched > 0) send(); },
    destroy() {
      destroyed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      video.removeEventListener('timeupdate', onTime);
      try { video.pause(); } catch { /* ignore */ }
    },
  };
}

loadCourse();
