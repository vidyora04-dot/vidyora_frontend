/**
 * Free video lessons from GET /api/v1/public/videos (videos.html).
 *
 * Hook: <section data-video-library> with [data-video-filters], [data-video-status], [data-video-grid].
 * Privacy: nothing is requested from YouTube (no thumbnail, no script, no iframe) until the visitor presses
 * play. Each card is a local placeholder; the click swaps in a youtube-nocookie.com iframe for that video only.
 */
import { getVideos } from './api.js';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CATEGORY_LABELS = { school: 'School', competitive: 'NEET & JEE', nursing: 'Nursing' };
const CATEGORY_ORDER = ['school', 'competitive', 'nursing'];
const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

let cache = null;
function loadVideos() {
  if (!cache) {
    cache = getVideos().then((data) => {
      const list = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
      return list
        .filter((v) => v && v.id != null && typeof v.youtube_video_id === 'string' && VIDEO_ID.test(v.youtube_video_id))
        .sort((a, b) => (Date.parse(b.published_at) || 0) - (Date.parse(a.published_at) || 0));
    });
    cache.catch(() => { cache = null; });
  }
  return cache;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}

const PLAY_ICON = '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="30" fill="currentColor"/><path d="M26 20l20 12-20 12z" fill="#fff"/></svg>';

function player(v) {
  const title = v.title || 'Video lesson';
  const frame = el('div', { class: 'video-card__frame' });
  const btn = el('button', { class: 'video-card__play', type: 'button', 'aria-label': `Play video: ${title}` },
    el('span', { class: 'video-card__play-icon', html: PLAY_ICON }),
    el('span', { class: 'video-card__play-text', text: 'Play video' }),
    el('span', { class: 'video-card__note', text: 'Loads from YouTube (privacy-enhanced mode)' }));
  btn.addEventListener('click', () => {
    const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.youtube_video_id)}?autoplay=1&rel=0&modestbranding=1`;
    const iframe = el('iframe', {
      src, title: `${title} (YouTube video)`, width: '560', height: '315', loading: 'lazy',
      allow: 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen',
      allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin',
    });
    frame.replaceChildren(iframe);
    iframe.focus();
  }, { once: true });
  frame.append(btn);
  return frame;
}

function videoCard(v) {
  const titleId = `video-${v.id}-title`;
  const meta = el('div', { class: 'course-card__meta' },
    CATEGORY_LABELS[v.category_slug] ? el('span', { class: 'badge badge--outline', text: CATEGORY_LABELS[v.category_slug] }) : null,
    v.course_title ? el('span', { class: 'badge', text: v.course_title }) : null);
  const published = Date.parse(v.published_at);
  return el('article', { class: 'card video-card', 'aria-labelledby': titleId },
    player(v),
    meta.childNodes.length ? meta : null,
    el('h3', { id: titleId, text: v.title || 'Video lesson' }),
    v.description ? el('p', { class: 'video-card__desc', text: v.description }) : null,
    Number.isNaN(published) ? null : el('p', { class: 'video-card__date', text: `Published ${dateFmt.format(new Date(published))}` }));
}

function statusBox(kind, title, text, actions = []) {
  return el('div', { class: 'empty-state teacher-grid__state', role: kind === 'error' ? 'alert' : null },
    el('h3', { text: title }), el('p', { text }),
    actions.length ? el('div', { class: 'btn-row empty-state__actions' }, ...actions) : null);
}

async function initLibrary(section) {
  const grid = section.querySelector('[data-video-grid]');
  const filters = section.querySelector('[data-video-filters]');
  const status = section.querySelector('[data-video-status]');
  if (!grid) return;
  grid.setAttribute('aria-busy', 'true');
  grid.replaceChildren(...Array.from({ length: 3 }, () => el('div', { class: 'card card--skeleton', 'aria-hidden': 'true' })));
  if (filters) filters.hidden = true;
  if (status) status.textContent = '';

  let videos;
  try {
    videos = await loadVideos();
  } catch {
    grid.removeAttribute('aria-busy');
    const retry = el('button', { class: 'btn btn--outline', type: 'button', text: 'Try again' });
    retry.addEventListener('click', () => initLibrary(section));
    grid.replaceChildren(statusBox('error', 'We could not load the video lessons',
      'Please check your connection and try again. You can also join a free live session.',
      [retry, el('a', { class: 'btn btn--primary', href: '/free-sessions.html', text: 'See free sessions' })]));
    return;
  }
  grid.removeAttribute('aria-busy');
  if (!videos.length) {
    grid.replaceChildren(statusBox('empty', 'Free video lessons coming soon',
      'Our teachers are preparing free lessons. Meanwhile, join a free live session or book a free demo class.',
      [el('a', { class: 'btn btn--primary', href: '/free-sessions.html', text: 'See free sessions' }),
        el('a', { class: 'btn btn--outline', href: '/demo.html', text: 'Book a free demo' })]));
    return;
  }

  const cats = CATEGORY_ORDER.filter((c) => videos.some((v) => v.category_slug === c));
  const wanted = new URLSearchParams(window.location.search).get('category');
  let active = cats.includes(wanted) ? wanted : 'all';
  const render = () => {
    const shown = active === 'all' ? videos : videos.filter((v) => v.category_slug === active);
    grid.replaceChildren(...shown.map(videoCard));
    if (status) {
      const n = shown.length;
      status.textContent = `${n} ${n === 1 ? 'video' : 'videos'}${active === 'all' ? '' : ` for ${CATEGORY_LABELS[active]}`}`;
    }
  };
  if (filters && cats.length > 1) {
    const chip = (value, label) => {
      const b = el('button', { class: 'tab', type: 'button', 'data-category': value, 'aria-pressed': String(value === active), text: label });
      b.addEventListener('click', () => {
        active = value;
        filters.querySelectorAll('[data-category]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.category === active)));
        const url = new URL(window.location.href);
        if (active === 'all') url.searchParams.delete('category'); else url.searchParams.set('category', active);
        window.history.replaceState(null, '', url);
        render();
      });
      return b;
    };
    filters.replaceChildren(chip('all', 'All videos'), ...cats.map((c) => chip(c, CATEGORY_LABELS[c])));
    filters.hidden = false;
  } else {
    active = 'all';
  }
  render();
}

export function initVideos() {
  document.querySelectorAll('[data-video-library]').forEach(initLibrary);
}
