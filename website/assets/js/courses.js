/**
 * Course listings rendered from GET /api/v1/public/courses (+ /:slug).
 * Falls back to a static programme overview when the API is unreachable,
 * so the marketing site still makes sense when opened offline.
 *
 * Hooks:
 *   <div data-courses data-category="school|competitive|nursing" data-match="neet" data-limit="6"></div>
 *   <section data-course-catalog> … <button data-filter="school"> … <div data-catalog-grid></div></section>
 *   <article data-course-detail></article>   (/course?slug=…) — §39 extras + curriculum outline in curriculum.js
 */
import { getCourses, getCourse } from './api.js';
import { setCourseInterest } from './forms.js';
import { renderCourseExtras, initCurriculum } from './curriculum.js';

const LANDING = {
  school: '/courses/school',
  nursing: '/courses/nursing',
  neet: '/courses/neet',
  jee: '/courses/jee',
  competitive: '/courses/#catalog',
};

const CATEGORY_NAMES = { school: 'School Education', competitive: 'Competitive Exams', nursing: 'Nursing Education' };

/** Static overview used only if the API is unavailable. Links go to landing pages (slugs are owned by the backend). */
const FALLBACK = [
  { title: 'Class 6–8 Foundation', category_slug: 'school', level: 'Classes 6–8', short_description: 'Strong basics in Maths, Science, English and Social Science with small live batches.', href: LANDING.school },
  { title: 'Class 9–10 Board Prep', category_slug: 'school', level: 'Classes 9–10', short_description: 'Subject-wise board preparation with notes, worksheets, tests and revision classes.', href: LANDING.school },
  { title: 'Class 11–12 Medical (PCB)', category_slug: 'school', level: 'Classes 11–12', short_description: 'Physics, Chemistry and Biology for board exams with a strong NEET-ready foundation.', href: LANDING.school },
  { title: 'Class 11–12 Non-Medical (PCM)', category_slug: 'school', level: 'Classes 11–12', short_description: 'Physics, Chemistry and Mathematics for boards with concept-first problem solving.', href: LANDING.school },
  { title: 'Class 11–12 Commerce', category_slug: 'school', level: 'Classes 11–12', short_description: 'Accountancy, Business Studies and Economics explained clearly with practice material.', href: LANDING.school },
  { title: 'Class 11–12 Arts / Humanities', category_slug: 'school', level: 'Classes 11–12', short_description: 'History, Political Science, Geography and more, taught with structured notes.', href: LANDING.school },
  { title: 'NEET Complete', category_slug: 'competitive', level: 'NEET aspirants', short_description: 'Physics, Chemistry and Biology with a study plan, mock tests and doubt support.', href: LANDING.neet },
  { title: 'JEE Main & Advanced', category_slug: 'competitive', level: 'JEE aspirants', short_description: 'Physics, Chemistry and Mathematics with targeted practice and full-length mocks.', href: LANDING.jee },
  { title: 'B.Sc. Nursing', category_slug: 'nursing', level: 'Degree', short_description: 'Lectures, notes, presentations and exam preparation for B.Sc. Nursing subjects.', href: LANDING.nursing },
  { title: 'GNM', category_slug: 'nursing', level: 'Diploma', short_description: 'General Nursing & Midwifery subjects with practice questions and revision support.', href: LANDING.nursing },
  { title: 'ANM', category_slug: 'nursing', level: 'Diploma', short_description: 'Auxiliary Nurse Midwifery made simple with clear notes and exam-focused practice.', href: LANDING.nursing },
];

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}

function matches(course, term) {
  if (!term) return true;
  const t = term.toLowerCase();
  return `${course.slug || ''} ${course.title || ''}`.toLowerCase().includes(t);
}

function courseHref(course) {
  if (course.href) return course.href;
  return `/course?slug=${encodeURIComponent(course.slug)}`;
}

function formatFee(fee) {
  const n = Number(fee);
  return Number.isFinite(n) && n > 0 ? inr.format(n) : null;
}

export function courseCard(course, headingLevel = 'h3') {
  const categoryName = course.category_name || CATEGORY_NAMES[course.category_slug] || '';
  const fee = formatFee(course.fee);
  const meta = el('div', { class: 'course-card__meta' },
    categoryName ? el('span', { class: 'badge', text: categoryName }) : null,
    course.level ? el('span', { class: 'badge badge--outline', text: course.level }) : null,
  );
  const foot = el('div', { class: 'card__foot' },
    el('span', { class: 'course-card__fee' }, fee ? fee : 'Free demo available', fee ? el('small', { text: ' course fee' }) : null),
    el('a', { class: 'card__link', href: courseHref(course), text: course.href ? 'Explore' : 'View course' }),
  );
  const h = el(headingLevel, { text: course.title });
  return el('article', { class: 'card card--hover card--stretch' },
    meta,
    h,
    el('p', { text: course.short_description || '' }),
    foot,
  );
}

function renderInto(container, courses, { limit, headingLevel } = {}) {
  container.replaceChildren();
  const list = limit ? courses.slice(0, limit) : courses;
  if (!list.length) {
    container.append(el('div', { class: 'empty-state', style: 'grid-column: 1 / -1' },
      el('p', { text: container.dataset.empty || 'New batches for this programme are being planned. Book a free demo and we will keep you posted.' }),
    ));
    return;
  }
  list.forEach((c) => container.append(courseCard(c, headingLevel)));
}

function skeleton(container, n = 3) {
  container.replaceChildren(...Array.from({ length: n }, () => el('div', { class: 'card card--skeleton', 'aria-hidden': 'true' })));
  container.setAttribute('aria-busy', 'true');
}

function fallbackFor(category, match) {
  return FALLBACK.filter((c) => (!category || c.category_slug === category) && matches(c, match));
}

async function fetchCourses(category) {
  const data = await getCourses(category);
  return Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
}

/* ---------- Generic course blocks (home + landing pages) ---------- */
async function initCourseBlock(container) {
  const { category, match } = container.dataset;
  const limit = Number(container.dataset.limit) || 0;
  skeleton(container, Math.min(limit || 3, 3));
  let courses;
  try {
    courses = (await fetchCourses(category)).filter((c) => matches(c, match));
  } catch {
    courses = fallbackFor(category, match);
  }
  container.removeAttribute('aria-busy');
  renderInto(container, courses, { limit });
}

/* ---------- Catalog with filter tabs (courses/) ---------- */
async function initCatalog(root) {
  const grid = root.querySelector('[data-catalog-grid]');
  const status = root.querySelector('[data-catalog-status]');
  const tabs = [...root.querySelectorAll('[data-filter]')];
  if (!grid) return;
  skeleton(grid, 6);

  let all;
  let offline = false;
  try {
    all = await fetchCourses();
  } catch {
    all = FALLBACK;
    offline = true;
  }
  grid.removeAttribute('aria-busy');

  const apply = (filter) => {
    tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.filter === filter)));
    const list = filter === 'all' ? all : all.filter((c) => c.category_slug === filter);
    renderInto(grid, list);
    if (status) {
      const label = filter === 'all' ? 'all categories' : (CATEGORY_NAMES[filter] || filter);
      status.textContent = offline
        ? `Showing our programme overview for ${label}. Live course details will appear here when the course catalogue is available.`
        : `${list.length} ${list.length === 1 ? 'course' : 'courses'} in ${label}.`;
    }
  };

  const fromHash = window.location.hash.replace('#', '');
  const initial = tabs.some((t) => t.dataset.filter === fromHash) ? fromHash : 'all';
  tabs.forEach((t) => t.addEventListener('click', () => {
    apply(t.dataset.filter);
    history.replaceState(null, '', t.dataset.filter === 'all' ? window.location.pathname : `#${t.dataset.filter}`);
  }));
  apply(initial);
}

/* ---------- Course detail (/course?slug=…) ---------- */
function setMeta(name, content, attr = 'name') {
  const m = document.querySelector(`meta[${attr}="${name}"]`);
  if (m) m.setAttribute('content', content);
}

function landingFor(course) {
  if (course.category_slug === 'competitive') {
    if (matches(course, 'neet')) return LANDING.neet;
    if (matches(course, 'jee')) return LANDING.jee;
  }
  return LANDING[course.category_slug] || '/courses/';
}

async function initDetail(root) {
  const slug = new URLSearchParams(window.location.search).get('slug');
  const q = (sel) => root.querySelector(sel);
  const showError = (title, text, { retry = false } = {}) => {
    q('[data-detail-loading]').hidden = true;
    q('[data-detail-body]').hidden = true;
    const box = q('[data-detail-error]');
    box.hidden = false;
    box.querySelector('h2').textContent = title;
    box.querySelector('p').textContent = text;
    const retryBtn = box.querySelector('[data-detail-retry]');
    if (retryBtn) {
      retryBtn.hidden = !retry;
      retryBtn.onclick = () => {
        box.hidden = true;
        q('[data-detail-loading]').hidden = false;
        initDetail(root);
      };
    }
    const h = document.querySelector('[data-course-title]');
    if (h) h.textContent = title;
    const lead = document.querySelector('[data-course-lead]');
    if (lead) lead.textContent = 'Explore all VIDYORA programmes or book a free demo class.';
    document.title = `${title} | VIDYORA`;
  };

  if (!slug) {
    showError('No course selected', 'Choose a course from our catalogue to see its details.');
    return;
  }

  let course;
  try {
    course = await getCourse(slug);
  } catch (err) {
    if (err.code === 'NOT_FOUND') showError('Course not found', 'This course may have been renamed or is no longer offered. Please browse our current courses.');
    else showError('Course details are unavailable right now', 'We could not load this course. Please try again in a moment, or book a free demo and our team will share the details.', { retry: true });
    return;
  }

  const title = course.title || 'Course';
  const desc = course.short_description || `Small live batches (max 6 students) for ${title} at VIDYORA.`;
  document.title = `${title} — Live Classes in Small Batches | VIDYORA`;
  setMeta('description', desc);
  setMeta('og:title', `${title} | VIDYORA`, 'property');
  setMeta('og:description', desc, 'property');
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = `${canonical.href.split('?')[0]}?slug=${encodeURIComponent(slug)}`;

  const crumbCat = document.querySelector('[data-crumb-category]');
  if (crumbCat) {
    crumbCat.textContent = course.category_name || CATEGORY_NAMES[course.category_slug] || 'Courses';
    crumbCat.href = landingFor(course);
  }
  const crumbCurrent = document.querySelector('[data-crumb-current]');
  if (crumbCurrent) crumbCurrent.textContent = title;
  const hTitle = document.querySelector('[data-course-title]');
  if (hTitle) hTitle.textContent = title;
  const hLead = document.querySelector('[data-course-lead]');
  if (hLead) hLead.textContent = desc;
  const hBadges = document.querySelector('[data-course-badges]');
  if (hBadges) {
    hBadges.replaceChildren(
      el('span', { class: 'badge', text: course.category_name || CATEGORY_NAMES[course.category_slug] || 'Course' }),
      course.level ? el('span', { class: 'badge badge--navy', text: course.level }) : '',
      el('span', { class: 'badge badge--gold', text: 'Max 6 students per batch' }),
    );
  }

  q('[data-course-desc]').textContent = course.description || desc;

  const subjWrap = q('[data-course-subjects]');
  const subjects = Array.isArray(course.subjects) ? course.subjects : [];
  subjWrap.replaceChildren(...(subjects.length
    ? subjects.map((s) => el('li', { text: s.name }))
    : [el('li', { text: 'Subject list will be shared during your free demo.' })]));

  const fee = formatFee(course.fee);
  q('[data-course-fee]').textContent = fee || 'Shared after your free demo';
  q('[data-course-level]').textContent = course.level || '—';
  q('[data-course-landing]').href = landingFor(course);
  const demoLink = q('[data-course-demo]');
  if (demoLink) demoLink.href = `/demo?course=${encodeURIComponent(title)}`;

  document.querySelectorAll('form[data-enquiry-form]').forEach((f) => setCourseInterest(f, title));

  // §39: cover, overview, outcomes, requirements, language / fee text, then the curriculum outline + JSON-LD.
  renderCourseExtras(root, course, { formattedFee: fee });

  q('[data-detail-loading]').hidden = true;
  q('[data-detail-body]').hidden = false;
  initCurriculum(course, slug);
}

export function initCourses() {
  document.querySelectorAll('[data-courses]').forEach(initCourseBlock);
  document.querySelectorAll('[data-course-catalog]').forEach(initCatalog);
  document.querySelectorAll('[data-course-detail]').forEach(initDetail);
}
