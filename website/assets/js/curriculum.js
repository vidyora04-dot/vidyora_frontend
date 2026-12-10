/**
 * Course detail extras (§39): cover, overview, "What you'll learn", requirements, language/fee text,
 * the public curriculum outline with free previews, and the JSON-LD `Course` (with syllabusSections).
 *
 * Public APIs only: GET /public/courses/:slug (detail), /public/courses/:slug/curriculum, /public/lessons/:id.
 * DOM is built with createElement/textContent. The ONLY innerHTML is a preview's `content.body_html`, which the
 * server renders from Markdown after escaping it (fixed tag subset, http(s) links only).
 * Privacy: a YouTube preview is a local placeholder until the visitor presses play (youtube-nocookie.com embed).
 */
import { getCurriculum, getPreviewLesson } from './api.js';

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const SVG_NS = 'http://www.w3.org/2000/svg';

const TYPES = {
  video: { label: 'Video', paths: ['M23 7l-7 5 7 5V7z', 'M1 5h15v14H1z'] },
  notes: { label: 'Notes', paths: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M8 13h8', 'M8 17h8'] },
  live_class: { label: 'Live class', paths: ['M3 4h18v18H3z', 'M16 2v4', 'M8 2v4', 'M3 10h18'] },
  test: { label: 'Test', paths: ['M9 2h6v4H9z', 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2', 'M9 14l2 2 4-4'] },
  assignment: { label: 'Assignment', paths: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'] },
  text: { label: 'Reading', paths: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'] },
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null && c !== '') node.append(c);
  return node;
}

function svgIcon(paths) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' };
  Object.entries(attrs).forEach(([k, v]) => svg.setAttribute(k, v));
  paths.forEach((d) => { const p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('d', d); svg.append(p); });
  return svg;
}

/** Minutes → "45 min" / "1 h 30 min" ('' when unknown). */
export function fmtMinutes(min) {
  const n = Math.round(Number(min));
  if (!Number.isFinite(n) || n <= 0) return '';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Minutes → ISO 8601 duration ("PT1H30M"), null when unknown. */
export function isoDuration(min) {
  const n = Math.round(Number(min));
  if (!Number.isFinite(n) || n <= 0) return null;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/* ---------------------------------------------------------------- */
/* Detail extras                                                     */
/* ---------------------------------------------------------------- */
export function renderCourseExtras(root, course, { formattedFee } = {}) {
  const q = (sel) => root.querySelector(sel);

  const coverWrap = q('[data-course-cover-wrap]');
  const cover = q('[data-course-cover]');
  if (coverWrap && cover) {
    const url = typeof course.cover_url === 'string' && course.cover_url.startsWith('/api/v1/public/') ? course.cover_url : '';
    if (url) {
      cover.alt = `${course.title || 'Course'} cover image`;
      cover.addEventListener('error', () => { coverWrap.hidden = true; }, { once: true });
      cover.src = url;
      coverWrap.hidden = false;
    } else coverWrap.hidden = true;
  }

  const ov = q('[data-course-overview]');
  if (ov) {
    const text = typeof course.overview === 'string' ? course.overview.trim() : '';
    ov.replaceChildren(...text.split(/\n{2,}/).filter(Boolean).map((para) => el('p', { text: para })));
    ov.hidden = !text;
  }

  const list = (wrapSel, listSel, items) => {
    const wrap = q(wrapSel);
    const ul = q(listSel);
    if (!wrap || !ul) return;
    const arr = Array.isArray(items) ? items.filter((x) => typeof x === 'string' && x.trim()) : [];
    ul.replaceChildren(...arr.map((t) => el('li', { text: t })));
    wrap.hidden = !arr.length;
  };
  list('[data-course-outcomes-wrap]', '[data-course-outcomes]', course.outcomes);
  list('[data-course-requirements-wrap]', '[data-course-requirements]', course.requirements);

  const langRow = q('[data-course-language-row]');
  if (langRow) {
    const lang = typeof course.language === 'string' ? course.language.trim() : '';
    q('[data-course-language]').textContent = lang || '—';
    langRow.hidden = !lang;
  }

  const feeText = typeof course.fee_text === 'string' ? course.fee_text.trim() : '';
  const feeEl = q('[data-course-fee]');
  const feeNote = q('[data-course-fee-note]');
  if (feeText && feeEl) {
    if (formattedFee) {
      feeEl.textContent = formattedFee;
      if (feeNote) { feeNote.textContent = feeText; feeNote.hidden = false; }
    } else {
      feeEl.textContent = feeText;
      if (feeNote) feeNote.hidden = true;
    }
  }

  const sum = course.curriculum_summary;
  const lessonsRow = q('[data-course-lessons-row]');
  if (lessonsRow && sum && Number(sum.lessons) > 0) {
    const dur = fmtMinutes(sum.duration_min);
    q('[data-course-lessons]').textContent = `${plural(Number(sum.modules) || 0, 'module', 'modules')} · ${plural(Number(sum.lessons), 'lesson', 'lessons')}${dur ? ` · ${dur}` : ''}`;
    lessonsRow.hidden = false;
  }
}

/* ---------------------------------------------------------------- */
/* JSON-LD                                                           */
/* ---------------------------------------------------------------- */
const LANG_CODES = { english: 'en', hindi: 'hi', punjabi: 'pa', bengali: 'bn', tamil: 'ta', telugu: 'te', marathi: 'mr', gujarati: 'gu', kannada: 'kn', malayalam: 'ml', urdu: 'ur', odia: 'or' };
function languages(text) {
  if (typeof text !== 'string' || !text.trim()) return 'en-IN';
  const codes = [...new Set(text.toLowerCase().split(/[^a-z]+/).map((w) => LANG_CODES[w]).filter(Boolean))];
  if (!codes.length) return text.trim();
  return codes.length === 1 ? codes[0] : codes;
}

function pageUrl() {
  const canonical = document.querySelector('link[rel="canonical"]');
  try { return new URL(canonical ? canonical.href : window.location.href); } catch { return new URL(window.location.href); }
}

/** Build / replace <script type="application/ld+json" id="course-jsonld"> for this course (and its modules). */
export function writeCourseJsonLd(course, outline) {
  const url = pageUrl();
  const origin = url.origin;
  const description = (course.short_description || course.description || course.overview || `${course.title} at VIDYORA — small live batches of maximum 6 students.`).slice(0, 500);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Course',
    name: course.title,
    description,
    url: url.href,
    inLanguage: languages(course.language),
    provider: { '@type': 'Organization', name: 'VIDYORA', url: `${origin}/` },
  };
  if (course.slug) data.courseCode = course.slug;
  if (typeof course.cover_url === 'string' && course.cover_url.startsWith('/')) data.image = `${origin}${course.cover_url}`;
  if (course.category_name) data.about = course.category_name;
  if (Array.isArray(course.outcomes) && course.outcomes.length) data.teaches = course.outcomes.filter((x) => typeof x === 'string');
  if (Array.isArray(course.requirements) && course.requirements.length) data.coursePrerequisites = course.requirements.filter((x) => typeof x === 'string');
  if (course.level) data.educationalLevel = course.level;
  const total = outline?.totals?.duration_min ?? course.curriculum_summary?.duration_min;
  const instance = { '@type': 'CourseInstance', courseMode: 'Online', name: `${course.title} — live small-batch classes` };
  const workload = isoDuration(total);
  if (workload) instance.courseWorkload = workload;
  data.hasCourseInstance = [instance];
  const fee = Number(course.fee);
  if (Number.isFinite(fee) && fee > 0) data.offers = [{ '@type': 'Offer', category: 'Paid', price: fee, priceCurrency: 'INR' }];
  const modules = outline && Array.isArray(outline.modules) ? outline.modules : [];
  if (modules.length) {
    data.syllabusSections = modules.map((m) => {
      const s = { '@type': 'Syllabus', name: m.title };
      if (m.description) s.description = m.description;
      const t = isoDuration(m.duration_min);
      if (t) s.timeRequired = t;
      return s;
    });
  }
  let script = document.getElementById('course-jsonld');
  if (!script) {
    script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'course-jsonld';
    document.head.append(script);
  }
  // JSON.stringify escapes quotes; "<" is escaped too so a title can never close the script element.
  script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
}

/* ---------------------------------------------------------------- */
/* Curriculum outline                                                */
/* ---------------------------------------------------------------- */
function lessonRow(l, onPreview) {
  const t = TYPES[l.type] || { label: 'Lesson', paths: TYPES.text.paths };
  const dur = fmtMinutes(l.duration_min);
  const side = el('div', { class: 'curriculum__lesson-side' });
  if (l.is_preview) side.append(el('span', { class: 'badge badge--preview', text: 'Free preview' }));
  if (l.is_preview && l.playable) {
    const btn = el('button', { class: 'btn btn--outline btn--sm', type: 'button', 'data-preview-lesson': String(l.id), 'aria-haspopup': 'dialog' },
      'Preview', el('span', { class: 'visually-hidden', text: `: ${l.title}` }));
    btn.addEventListener('click', () => onPreview(l, btn));
    side.append(btn);
  }
  return el('li', { class: 'curriculum__lesson', 'data-lesson': String(l.id), 'data-type': l.type },
    el('span', { class: 'curriculum__icon', title: t.label }, svgIcon(t.paths)),
    el('div', { class: 'curriculum__lesson-main' },
      el('span', { class: 'curriculum__lesson-title', text: l.title }),
      el('span', { class: 'curriculum__lesson-meta' },
        el('span', { text: t.label }),
        dur ? el('span', { text: `· ${dur}` }) : null)),
    side.childNodes.length ? side : null);
}

function moduleBlock(m, i, onPreview) {
  const n = Number(m.lesson_count) || (m.lessons || []).length;
  const dur = fmtMinutes(m.duration_min);
  const details = el('details', { class: 'curriculum__module', 'data-module': String(m.id) },
    el('summary', {},
      el('span', { class: 'curriculum__module-head' },
        el('span', { class: 'curriculum__module-num', text: `Module ${i + 1}` }),
        el('span', { class: 'curriculum__module-title', text: m.title }),
        el('span', { class: 'curriculum__module-meta', text: `${plural(n, 'lesson', 'lessons')}${dur ? ` · ${dur}` : ''}` }))),
    m.description ? el('p', { class: 'curriculum__module-desc', text: m.description }) : null,
    el('ol', { class: 'curriculum__lessons' }, ...(m.lessons || []).map((l) => lessonRow(l, onPreview))));
  if (i === 0) details.open = true;
  return details;
}

export async function initCurriculum(course, slug) {
  const section = document.getElementById('course-curriculum');
  let outline = null;
  try {
    outline = await getCurriculum(slug);
  } catch {
    outline = null; // outline is optional: the rest of the page works without it
  }
  writeCourseJsonLd(course, outline);
  if (!section) return;
  const modules = outline && Array.isArray(outline.modules) ? outline.modules.filter((m) => m && Array.isArray(m.lessons) && m.lessons.length) : [];
  if (!modules.length) { section.hidden = true; return; }

  const totals = outline.totals || {};
  const lessons = Number(totals.lessons) || modules.reduce((s, m) => s + m.lessons.length, 0);
  const dur = fmtMinutes(totals.duration_min);
  const previews = Number(totals.previews) || 0;
  section.querySelector('[data-curriculum-summary]').textContent = [
    plural(modules.length, 'module', 'modules'), plural(lessons, 'lesson', 'lessons'), dur ? `${dur} total` : '',
    previews ? `${plural(previews, 'free preview', 'free previews')}` : '',
  ].filter(Boolean).join(' · ');

  const dialog = setupDialog(course);
  const list = section.querySelector('[data-curriculum-list]');
  list.replaceChildren(...modules.map((m, i) => moduleBlock(m, i, (l, btn) => dialog.open(l, btn))));
  const note = section.querySelector('.curriculum__note');
  if (note) note.hidden = !previews;
  section.hidden = false;
}

/* ---------------------------------------------------------------- */
/* Preview dialog                                                    */
/* ---------------------------------------------------------------- */
const PLAY_PATH = 'M26 20l20 12-20 12z';
function playIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const c = document.createElementNS(SVG_NS, 'circle');
  c.setAttribute('cx', '32'); c.setAttribute('cy', '32'); c.setAttribute('r', '30'); c.setAttribute('fill', 'currentColor');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', PLAY_PATH); p.setAttribute('fill', '#fff');
  svg.append(c, p);
  return svg;
}

function youtubeFacade(id, title) {
  const frame = el('div', { class: 'video-card__frame', 'data-preview-video': '' });
  const btn = el('button', { class: 'video-card__play', type: 'button', 'aria-label': `Play video: ${title}` },
    el('span', { class: 'video-card__play-icon' }, playIcon()),
    el('span', { class: 'video-card__play-text', text: 'Play video' }),
    el('span', { class: 'video-card__note', text: 'Loads from YouTube (privacy-enhanced mode)' }));
  btn.addEventListener('click', () => {
    const iframe = el('iframe', {
      src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&modestbranding=1`,
      title: `${title} (YouTube video)`, width: '560', height: '315',
      allow: 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen',
      allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin',
    });
    frame.replaceChildren(iframe);
    iframe.focus();
  }, { once: true });
  frame.append(btn);
  return frame;
}

function previewContent(p) {
  const c = p.content || {};
  if (p.type === 'video' && c.source === 'youtube' && YT_ID.test(String(c.youtube_id || ''))) return youtubeFacade(c.youtube_id, p.title || 'Free preview');
  if (p.type === 'text' && typeof c.body_html === 'string') {
    const box = el('div', { class: 'preview-text' });
    box.innerHTML = c.body_html; // server-rendered, sanitised Markdown (§39.2) — the only HTML inserted on this page
    return box;
  }
  if (p.type === 'notes') {
    const file = typeof c.file_url === 'string' && c.file_url.startsWith('/api/v1/public/') ? c.file_url : '';
    const link = typeof c.link_url === 'string' && /^https?:\/\//i.test(c.link_url) ? c.link_url : '';
    return el('div', { class: 'preview-notes' },
      el('p', { text: c.title ? `Free notes: ${c.title}` : 'Free notes for this lesson.' }),
      file ? el('a', { class: 'btn btn--primary', href: file, download: c.file_name || '', 'data-preview-file': '' }, 'Download notes', c.file_name ? el('span', { class: 'visually-hidden', text: ` (${c.file_name})` }) : null) : null,
      link ? el('a', { class: 'btn btn--primary', href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Open notes', el('span', { class: 'visually-hidden', text: ' (opens in a new tab)' })) : null,
      !file && !link ? el('p', { text: 'These notes are not available right now.' }) : null);
  }
  return el('p', { text: 'This preview is not available right now.' });
}

function setupDialog(course) {
  const dialog = document.getElementById('preview-dialog');
  if (!dialog) return { open() {} };
  const body = dialog.querySelector('[data-preview-body]');
  const titleEl = dialog.querySelector('[data-preview-title]');
  const moduleEl = dialog.querySelector('[data-preview-module]');
  const demo = dialog.querySelector('[data-preview-demo]');
  if (demo) demo.href = `/demo?course=${encodeURIComponent(course.title || '')}`;
  let opener = null;
  let seq = 0;

  const close = () => { if (dialog.open) dialog.close(); };
  if (!dialog.dataset.wired) {
    dialog.dataset.wired = '1';
    dialog.querySelectorAll('[data-preview-close]').forEach((b) => b.addEventListener('click', close));
    dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); }); // backdrop
    dialog.addEventListener('close', () => {
      body.replaceChildren(); // stops a playing video
      if (opener && document.contains(opener)) opener.focus();
    });
  }

  async function open(lesson, btn) {
    opener = btn;
    const mySeq = ++seq;
    titleEl.textContent = lesson.title || 'Free preview';
    moduleEl.textContent = 'Free preview';
    body.replaceChildren(el('p', { role: 'status', text: 'Loading preview…' }));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); } else dialog.setAttribute('open', '');
    dialog.querySelector('.preview-dialog__close')?.focus();
    try {
      const p = await getPreviewLesson(lesson.id);
      if (mySeq !== seq || !dialog.open) return;
      titleEl.textContent = p.title || lesson.title;
      moduleEl.textContent = p.module_title ? `Free preview · ${p.module_title}` : 'Free preview';
      body.replaceChildren(previewContent(p));
    } catch (err) {
      if (mySeq !== seq) return;
      body.replaceChildren(el('p', { role: 'alert', text: err && err.code === 'NOT_FOUND' ? 'This preview is no longer available.' : 'We could not load this preview. Please try again in a moment.' }));
    }
  }
  return { open };
}
