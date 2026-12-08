/**
 * Public teacher profiles from GET /api/v1/public/teachers.
 *
 * Hooks:
 *   <section data-teacher-directory>        full directory (teachers.html) with
 *       [data-teacher-filters] (subject chips), [data-teacher-status], [data-teacher-grid]
 *   <div data-teachers-featured [data-limit="6"] [data-subjects="physics,chemistry"]>
 *       [data-teachers-grid] …generic cards… </div>
 *       Replaces the generic cards with real profiles when any (matching) exist; otherwise leaves the
 *       markup untouched. With `data-reveal`, the closest <section> starts `hidden` and is only
 *       shown when at least one matching profile exists (landing pages).
 * Only fields from the public contract are rendered (no email/phone); everything is set via textContent.
 */
import { getTeachers } from './api.js';

const BIO_CLAMP_CHARS = 200;

let cache = null;
function loadTeachers() {
  if (!cache) {
    cache = getTeachers().then((data) => {
      const list = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
      return list.filter((t) => t && t.id != null && t.name).map(normalise);
    });
    cache.catch(() => { cache = null; }); // allow retry after a failure
  }
  return cache;
}

function normalise(t) {
  const subjects = (Array.isArray(t.subjects) ? t.subjects : [])
    .map((s) => (typeof s === 'string' ? s : (s && (s.name || s.title)) || ''))
    .map((s) => s.trim()).filter(Boolean);
  const years = Number(t.experience_years);
  return {
    id: t.id,
    name: String(t.name).trim(),
    headline: (t.headline || '').trim(),
    bio: (t.bio || '').trim(),
    qualification: (t.qualification || '').trim(),
    years: Number.isFinite(years) && years > 0 ? Math.round(years) : 0,
    subjects: [...new Set(subjects)],
    avatar: safeUrl(t.avatar_url),
  };
}

function safeUrl(u) {
  if (typeof u !== 'string' || !u) return null;
  if (u.startsWith('/') && !u.startsWith('//')) return u;
  try {
    const url = new URL(u, window.location.origin);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch { return null; }
}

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

function initials(name) {
  const parts = name.replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, '').split(/\s+/).filter(Boolean);
  const first = parts[0] ? parts[0][0] : '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase() || '?';
}

function avatar(t) {
  const box = el('div', { class: 'teacher-card__avatar teacher-card__avatar--initials' });
  const fallback = () => {
    box.replaceChildren(el('span', { 'aria-hidden': 'true', text: initials(t.name) }));
    box.classList.add('teacher-card__avatar--initials');
  };
  if (t.avatar) {
    box.classList.remove('teacher-card__avatar--initials');
    const img = el('img', { src: t.avatar, alt: `Photo of ${t.name}`, width: '88', height: '88', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', fallback, { once: true });
    box.append(img);
  } else {
    fallback();
  }
  return box;
}

function experienceText(years) {
  if (!years) return '';
  return `${years} ${years === 1 ? 'year' : 'years'} teaching experience`;
}

function teacherCard(t, { headingLevel = 'h3', compact = false } = {}) {
  const bioId = `teacher-${t.id}-bio${compact ? '-c' : ''}`;
  const card = el('article', { class: 'card teacher-card teacher-card--profile', 'aria-label': t.name });
  card.append(avatar(t), el(headingLevel, { class: 'teacher-card__name', text: t.name }));
  if (t.headline) card.append(el('p', { class: 'teacher-card__headline', text: t.headline }));

  const facts = [t.qualification, experienceText(t.years)].filter(Boolean);
  if (facts.length) {
    card.append(el('ul', { class: 'teacher-card__facts', role: 'list' }, ...facts.map((f) => el('li', { text: f }))));
  }
  if (t.subjects.length) {
    card.append(el('ul', { class: 'tag-list teacher-card__subjects', role: 'list', 'aria-label': 'Subjects' },
      ...t.subjects.map((s) => el('li', { text: s }))));
  }
  if (t.bio && !compact) {
    const bio = el('p', { class: 'teacher-card__bio', id: bioId, text: t.bio });
    card.append(bio);
    if (t.bio.length > BIO_CLAMP_CHARS) {
      bio.classList.add('is-clamped');
      const btn = el('button', { class: 'teacher-card__more', type: 'button', 'aria-expanded': 'false', 'aria-controls': bioId, text: 'Read more' });
      btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        bio.classList.toggle('is-clamped', !open);
        btn.setAttribute('aria-expanded', String(open));
        btn.textContent = open ? 'Show less' : 'Read more';
      });
      card.append(btn);
    }
  }
  return card;
}

function statusBox(kind, title, text, actions = []) {
  return el('div', { class: 'empty-state teacher-grid__state', role: kind === 'error' ? 'alert' : null },
    el('h3', { text: title }), el('p', { text }),
    actions.length ? el('div', { class: 'btn-row empty-state__actions' }, ...actions) : null);
}

// ---------- Full directory (teachers.html) ----------
async function initDirectory(section) {
  const grid = section.querySelector('[data-teacher-grid]');
  const filters = section.querySelector('[data-teacher-filters]');
  const status = section.querySelector('[data-teacher-status]');
  if (!grid) return;

  grid.setAttribute('aria-busy', 'true');
  grid.replaceChildren(...Array.from({ length: 3 }, () => el('div', { class: 'card card--skeleton', 'aria-hidden': 'true' })));
  if (filters) filters.hidden = true;
  if (status) status.textContent = '';

  let teachers;
  try {
    teachers = await loadTeachers();
  } catch {
    grid.removeAttribute('aria-busy');
    const retry = el('button', { class: 'btn btn--outline', type: 'button', text: 'Try again' });
    retry.addEventListener('click', () => initDirectory(section));
    grid.replaceChildren(statusBox('error', 'We could not load teacher profiles',
      'Please check your connection and try again. You can also meet a teacher in a free demo class.',
      [retry, el('a', { class: 'btn btn--primary', href: '/demo.html', text: 'Book a free demo' })]));
    retry.focus({ preventScroll: true });
    return;
  }
  grid.removeAttribute('aria-busy');

  if (!teachers.length) {
    grid.replaceChildren(statusBox('empty', 'Faculty profiles coming soon',
      'We are preparing detailed profiles of our teachers. Meanwhile, book a free demo class to meet a teacher and experience a small live batch.',
      [el('a', { class: 'btn btn--primary', href: '/demo.html', text: 'Book a free demo' })]));
    return;
  }

  const subjects = [...new Set(teachers.flatMap((t) => t.subjects))].sort((a, b) => a.localeCompare(b, 'en'));
  const params = new URLSearchParams(window.location.search);
  let active = subjects.find((s) => s.toLowerCase() === (params.get('subject') || '').toLowerCase()) || 'all';

  const render = () => {
    const shown = active === 'all' ? teachers : teachers.filter((t) => t.subjects.includes(active));
    grid.replaceChildren(...shown.map((t) => teacherCard(t)));
    if (status) {
      const n = shown.length;
      status.textContent = active === 'all'
        ? `Showing all ${n} ${n === 1 ? 'teacher' : 'teachers'}`
        : `Showing ${n} ${n === 1 ? 'teacher' : 'teachers'} for ${active}`;
    }
  };

  if (filters && subjects.length > 1) {
    const chip = (value, label) => {
      const b = el('button', { class: 'tab', type: 'button', 'data-subject': value, 'aria-pressed': String(value === active), text: label });
      b.addEventListener('click', () => {
        active = value;
        filters.querySelectorAll('[data-subject]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.subject === active)));
        const url = new URL(window.location.href);
        if (active === 'all') url.searchParams.delete('subject'); else url.searchParams.set('subject', active);
        window.history.replaceState(null, '', url);
        render();
      });
      return b;
    };
    filters.replaceChildren(chip('all', 'All subjects'), ...subjects.map((s) => chip(s, s)));
    filters.hidden = false;
  } else {
    active = 'all';
  }
  render();
}

// ---------- Featured strip (home + landing pages) ----------
function matchesSubjects(t, keywords) {
  if (!keywords.length) return true;
  const hay = `${t.subjects.join(' ')} ${t.headline}`.toLowerCase();
  return keywords.some((k) => hay.includes(k));
}

async function initFeatured(wrap) {
  const grid = wrap.querySelector('[data-teachers-grid]');
  if (!grid) return;
  const keywords = (wrap.dataset.subjects || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  const limit = Number(wrap.dataset.limit) || 6;
  let teachers;
  try {
    teachers = (await loadTeachers()).filter((t) => matchesSubjects(t, keywords));
  } catch {
    return; // keep the generic cards / keep hidden
  }
  if (!teachers.length) return;
  grid.replaceChildren(...teachers.slice(0, limit).map((t) => teacherCard(t, { compact: true })));
  wrap.querySelectorAll('[data-teachers-generic]').forEach((n) => { n.hidden = true; });
  wrap.querySelectorAll('[data-teachers-real]').forEach((n) => { n.hidden = false; });
  if (wrap.hasAttribute('data-reveal')) {
    const section = wrap.closest('section') || wrap;
    section.hidden = false;
  }
}

export function initTeachers() {
  document.querySelectorAll('[data-teacher-directory]').forEach(initDirectory);
  document.querySelectorAll('[data-teachers-featured]').forEach(initFeatured);
}
