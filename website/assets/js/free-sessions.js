/**
 * Upcoming free live sessions from GET /api/v1/public/free-sessions.
 *
 * Hooks:
 *   <div data-free-sessions></div>   full list with a "Reserve my seat" form per session (free-sessions.html)
 *   <section data-free-strip [data-category="competitive"] [data-match="neet"] hidden>
 *       … <div data-free-strip-list></div> …
 *   </section>                       compact promo strip; stays hidden when there is nothing upcoming
 * Times are always shown in IST (Asia/Kolkata), whatever the visitor's device timezone is.
 */
import { getFreeSessions } from './api.js';
import { bindForm } from './forms.js';

const TZ = 'Asia/Kolkata';
const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true });
const dayFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric' });
const monFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, month: 'short' });

let cache = null;
function loadSessions() {
  if (!cache) {
    cache = getFreeSessions().then((data) => {
      const list = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
      const now = Date.now();
      return list
        .filter((s) => s && s.id != null && !Number.isNaN(Date.parse(s.starts_at)))
        .filter((s) => Date.parse(s.starts_at) + (Number(s.duration_min) || 60) * 60000 > now)
        .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    });
    cache.catch(() => { cache = null; }); // allow retry after a failure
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

const ICON = {
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2z"/><path d="M4 20a2 2 0 0 0 2 1h13v-3"/></svg>',
  teacher: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="4"/><path d="M4.5 21c.8-4.2 3.8-6.5 7.5-6.5s6.7 2.3 7.5 6.5"/></svg>',
  timer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M10 2h4M12 14l3-3"/><circle cx="12" cy="14" r="8"/></svg>',
};

export function formatIST(iso) {
  const d = new Date(iso);
  return { date: dateFmt.format(d), time: `${timeFmt.format(d).toUpperCase()} IST`, day: dayFmt.format(d), mon: monFmt.format(d) };
}

function durationText(min) {
  const n = Number(min);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

function dateBadge(t) {
  return el('div', { class: 'session__date', 'aria-hidden': 'true' }, el('strong', { text: t.day }), el('span', { text: t.mon }));
}

function metaItem(icon, text) {
  return el('li', { html: icon }, el('span', { text }));
}

function sessionLabel(s) {
  return [s.course_title, s.subject_name].filter(Boolean).join(' · ');
}

function field(id, name, label, input, { hint, optional } = {}) {
  const lab = el('label', { for: id, text: label });
  if (optional) lab.append(' ', el('span', { class: 'optional', text: '(optional)' }));
  const wrap = el('div', { class: 'field' }, lab, input);
  if (hint) wrap.append(el('p', { class: 'field__hint', id: `${id}-hint`, text: hint }));
  wrap.append(el('p', { class: 'field__error', id: `${id}-error` }));
  return wrap;
}

function reserveForm(s) {
  const p = `fs-${s.id}`;
  const titleId = `${p}-form-title`;
  const form = el('form', {
    class: 'form', novalidate: '', 'data-enquiry-form': '', 'data-type': 'free_session',
    'data-class-id': String(s.id), 'aria-labelledby': titleId,
  });
  const nameInput = el('input', { id: `${p}-name`, name: 'name', type: 'text', autocomplete: 'name', maxlength: '100', required: '', 'aria-describedby': `${p}-name-error` });
  const phoneInput = el('input', { id: `${p}-phone`, name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'tel-national', maxlength: '16', placeholder: '10-digit mobile', required: '', 'aria-describedby': `${p}-phone-hint ${p}-phone-error` });
  const phone = el('div', { class: 'phone-input' }, el('span', { class: 'phone-input__prefix', 'aria-hidden': 'true', text: '+91' }), phoneInput);
  const emailInput = el('input', { id: `${p}-email`, name: 'email', type: 'email', autocomplete: 'email', maxlength: '150', 'aria-describedby': `${p}-email-error` });
  const label = sessionLabel(s) || s.title || 'Free session';
  const interest = el('input', { type: 'hidden', name: 'course_interest', value: `Free session: ${s.title || label}`.slice(0, 150) });
  const when = formatIST(s.starts_at);
  const message = el('input', { type: 'hidden', name: 'message', value: `Seat request for "${s.title || label}" on ${when.date}, ${when.time}.` });

  form.append(
    el('h3', { id: titleId, class: 'session__form-title', text: 'Reserve my seat' }),
    el('div', { class: 'form__row' },
      field(`${p}-name`, 'name', 'Full name', nameInput),
      field(`${p}-phone`, 'phone', 'Mobile number', phone, { hint: 'Indian mobile number, 10 digits.' }),
    ),
    field(`${p}-email`, 'email', 'Email', emailInput, { optional: true }),
    interest, message,
    el('div', { 'data-form-status': '', class: 'alert', role: 'status', 'aria-live': 'polite', tabindex: '-1', hidden: '' }),
    el('button', { class: 'btn btn--primary btn--block', type: 'submit', text: 'Reserve my free seat' }),
    el('p', { class: 'form__note', html: 'Free &mdash; no payment needed. We will call to confirm and share the joining link. See our <a href="/privacy.html">privacy policy</a>.' }),
  );
  bindForm(form);
  return form;
}

function sessionCard(s) {
  const t = formatIST(s.starts_at);
  const dur = durationText(s.duration_min);
  const formWrap = el('div', { class: 'session__form', id: `fs-${s.id}-panel`, hidden: '' });
  const toggle = el('button', { class: 'btn btn--primary', type: 'button', 'aria-expanded': 'false', 'aria-controls': `fs-${s.id}-panel`, text: 'Reserve my seat' });
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    if (open && !formWrap.firstChild) formWrap.append(reserveForm(s));
    formWrap.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Hide form' : 'Reserve my seat';
    toggle.classList.toggle('btn--primary', !open);
    toggle.classList.toggle('btn--outline', open);
    if (open) formWrap.querySelector('input[name="name"]')?.focus();
  });

  const meta = el('ul', { class: 'session__meta', role: 'list' },
    metaItem(ICON.clock, `${t.date} · ${t.time}`),
    dur ? metaItem(ICON.timer, dur) : null,
    s.subject_name ? metaItem(ICON.book, s.subject_name) : null,
    s.teacher_name ? metaItem(ICON.teacher, s.teacher_name) : null,
  );
  return el('article', { class: 'card session', id: `session-${s.id}`, 'aria-labelledby': `session-${s.id}-title` },
    el('div', { class: 'session__head' },
      dateBadge(t),
      el('div', {},
        el('div', { class: 'course-card__meta' },
          el('span', { class: 'badge badge--gold', text: 'Free' }),
          s.status === 'live' ? el('span', { class: 'badge badge--live', text: 'Live now' }) : null,
          s.course_title ? el('span', { class: 'badge badge--outline', text: s.course_title }) : null),
        el('h3', { id: `session-${s.id}-title`, text: s.title || sessionLabel(s) || 'Free live session' }),
      ),
    ),
    meta,
    el('div', { class: 'session__actions' }, toggle),
    formWrap,
  );
}

function statusBox(kind, title, text, actions = []) {
  return el('div', { class: 'empty-state', role: kind === 'error' ? 'alert' : null },
    el('h3', { text: title }), el('p', { text }),
    actions.length ? el('div', { class: 'btn-row', style: 'justify-content:center;margin-top:1.25rem' }, ...actions) : null);
}

async function initList(container) {
  container.setAttribute('aria-busy', 'true');
  container.replaceChildren(...Array.from({ length: 2 }, () => el('div', { class: 'card card--skeleton', 'aria-hidden': 'true' })));
  let sessions;
  try {
    sessions = await loadSessions();
  } catch {
    const retry = el('button', { class: 'btn btn--outline', type: 'button', text: 'Try again' });
    retry.addEventListener('click', () => initList(container));
    container.replaceChildren(statusBox('error', 'We could not load the session list',
      'Please check your connection and try again. You can always book a free demo class instead.',
      [retry, el('a', { class: 'btn btn--primary', href: '/demo.html', text: 'Book a free demo' })]));
    container.removeAttribute('aria-busy');
    return;
  }
  container.removeAttribute('aria-busy');
  if (!sessions.length) {
    container.replaceChildren(statusBox('empty', 'No free sessions are scheduled right now',
      'New free sessions are announced regularly. Meanwhile, book a free demo class and experience a small live batch.',
      [el('a', { class: 'btn btn--primary', href: '/demo.html', text: 'Book a free demo' })]));
    return;
  }
  container.replaceChildren(...sessions.map(sessionCard));
  const hash = window.location.hash;
  if (/^#session-\d+$/.test(hash)) {
    const target = document.getElementById(hash.slice(1));
    if (target) {
      target.classList.add('session--highlight');
      target.scrollIntoView({ block: 'start' });
    }
  }
}

function matchesStrip(s, category, match) {
  if (category && s.category_slug !== category) return false;
  if (match) {
    const hay = `${s.course_title || ''} ${s.title || ''}`.toLowerCase();
    if (!hay.includes(match.toLowerCase())) return false;
  }
  return true;
}

async function initStrip(section) {
  const list = section.querySelector('[data-free-strip-list]');
  if (!list) return;
  let sessions;
  try {
    sessions = (await loadSessions()).filter((s) => matchesStrip(s, section.dataset.category, section.dataset.match));
  } catch {
    return; // stays hidden
  }
  if (!sessions.length) return;
  list.replaceChildren(...sessions.slice(0, 3).map((s) => {
    const t = formatIST(s.starts_at);
    const dur = durationText(s.duration_min);
    return el('li', {},
      el('a', { class: 'strip-item', href: `/free-sessions.html#session-${s.id}` },
        dateBadge(t),
        el('span', { class: 'strip-item__body' },
          el('strong', { text: s.title || sessionLabel(s) || 'Free live session' }),
          el('span', { text: [`${t.time}`, dur, s.course_title].filter(Boolean).join(' · ') })),
        el('span', { class: 'strip-item__cta', text: 'Reserve' })));
  }));
  section.hidden = false;
}

export function initFreeSessions() {
  document.querySelectorAll('[data-free-sessions]').forEach(initList);
  document.querySelectorAll('[data-free-strip]').forEach(initStrip);
}
