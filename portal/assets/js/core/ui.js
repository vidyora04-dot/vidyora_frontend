// Shared UI helpers: escaping, formatting (en-IN / Asia/Kolkata), states, toast,
// modal/confirm (focus trap + Esc), form builder/serializer, tables, pagination.
import { html, raw, escapeHtml, setHtml, SafeHtml } from './html.js';
import { icon } from './icons.js';

export { html, raw, escapeHtml, setHtml, SafeHtml, icon };

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */
export const TZ = 'Asia/Kolkata';
const IST_OFFSET_MIN = 330;

function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDate(value, opts = {}) {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', ...opts });
}
export function fmtTime(value) {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleTimeString('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true });
}
export function fmtDateTime(value) {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
}
export function fmtWeekday(value) {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
/** Day-of-month + short month parts in IST (for date chips). */
export function dateParts(value) {
  const d = toDate(value);
  if (!d) return { day: '—', month: '' };
  return {
    day: d.toLocaleDateString('en-IN', { timeZone: TZ, day: 'numeric' }),
    month: d.toLocaleDateString('en-IN', { timeZone: TZ, month: 'short' }),
  };
}
/** YYYY-MM-DD of the instant in IST (for grouping). */
export function istDateKey(value) {
  const d = toDate(value);
  if (!d) return '';
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}
export function fmtRelative(value) {
  const d = toDate(value);
  if (!d) return '';
  const diff = d.getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' });
  if (abs < 60e3) return diff >= 0 ? 'in a moment' : 'just now';
  if (abs < 3600e3) return rtf.format(Math.round(diff / 60e3), 'minute');
  if (abs < 86400e3) return rtf.format(Math.round(diff / 3600e3), 'hour');
  return rtf.format(Math.round(diff / 86400e3), 'day');
}
export function fmtINR(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
}
export function fmtNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat('en-IN').format(n) : '—';
}

/** ISO (UTC) → value for <input type="datetime-local">, expressed in IST. */
export function isoToIstInput(value) {
  const d = toDate(value);
  if (!d) return '';
  const ist = new Date(d.getTime() + IST_OFFSET_MIN * 60e3);
  return ist.toISOString().slice(0, 16);
}
/** <input type="datetime-local"> value (interpreted as IST) → ISO 8601 UTC string. */
export function istInputToIso(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
  if (!m) return null;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - IST_OFFSET_MIN * 60e3;
  return new Date(utc).toISOString();
}
/** ISO/date → YYYY-MM-DD for <input type="date">. */
export function toDateInput(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return istDateKey(value);
}

export function initials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}
/**
 * Protected avatar URL for a user, or '' when they have none. Accepts `avatar_url` from the API, or
 * `has_avatar` / `avatar_path` flags (→ GET /api/v1/avatars/:id). `bust` adds a cache-busting query.
 */
export function avatarUrl(u, bust = '') {
  if (!u) return '';
  let url = '';
  const given = u.avatar_url;
  if (typeof given === 'string' && /^\/(api|portal)\//.test(given) && !given.startsWith('//')) url = given;
  else if (given === undefined && (u.has_avatar === true || Number(u.has_avatar) === 1 || u.avatar_path) && u.id) url = `/api/v1/avatars/${encodeURIComponent(u.id)}`;
  if (!url) return '';
  const v = bust || u.avatar_updated_at || u.updated_at || '';
  return v ? `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(v)}` : url;
}

/** Round avatar: the user's photo when available, otherwise initials. size in px; extra classes optional. */
export function avatar(u, { size = 0, className = '', bust = '' } = {}) {
  const name = (u && u.name) || '';
  const url = avatarUrl(u, bust);
  const style = size ? `width:${Number(size)}px;height:${Number(size)}px;font-size:${Math.round(Number(size) * 0.36)}px` : '';
  return html`<span class="avatar ${className}" style="${style}" aria-hidden="true" data-initials="${initials(name)}">${url
    ? html`<img class="avatar__img" src="${url}" alt="" loading="lazy" decoding="async">`
    : initials(name)}</span>`;
}
// A broken avatar image (deleted, or not visible to this user) falls back to the initials.
if (typeof document !== 'undefined') {
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains('avatar__img')) return;
    const wrap = img.parentElement;
    if (wrap) wrap.textContent = wrap.dataset.initials || '?';
  }, true);
}

/** First name for greetings, skipping honorifics like "Dr." / "Mr.". */
export function firstName(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  const real = parts.find((p) => !/^(dr|mr|mrs|ms|prof|shri|smt)\.?$/i.test(p));
  return real || parts[0] || '';
}
export function titleCase(s = '') {
  return String(s).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
export const ROLE_LABELS = { super_admin: 'Super Admin', admin: 'Admin', teacher: 'Teacher', student: 'Student' };
export function roleLabel(role) { return ROLE_LABELS[role] || titleCase(role || ''); }

/** Only allow http(s) URLs in hrefs (blocks javascript:, data: …). Returns '' when unsafe. */
export function safeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  if (/^\s*#/.test(url)) return ''; // "#" is a placeholder (no real link yet)
  try {
    const u = new URL(url.trim(), window.location.origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
  } catch {
    return '';
  }
}

/** First non-empty property (helps tolerate small API shape differences). */
export function pick(obj, ...keys) {
  if (!obj) return undefined;
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** Event delegation: handler(event, matchedElement). */
export function delegate(root, type, selector, handler) {
  root.addEventListener(type, (e) => {
    const el = e.target.closest(selector);
    if (el && root.contains(el)) handler(e, el);
  });
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ------------------------------------------------------------------ */
/* Badges                                                              */
/* ------------------------------------------------------------------ */
const STATUS_TONE = {
  active: 'success', answered: 'success', completed: 'success', converted: 'success',
  scheduled: 'info', planned: 'info', new: 'warning', open: 'warning',
  contacted: 'teal', live: 'live',
  suspended: 'danger', cancelled: 'danger', removed: 'navy', closed: 'navy', inactive: 'navy',
};
export function statusBadge(status, label) {
  if (!status) return html`<span class="badge">—</span>`;
  const tone = STATUS_TONE[String(status).toLowerCase()] || '';
  return html`<span class="badge ${tone ? `badge--${tone}` : ''}">${label || titleCase(status)}</span>`;
}
export function badge(text, tone = '', plain = true) {
  return html`<span class="badge ${tone ? `badge--${tone}` : ''} ${plain ? 'badge--plain' : ''}">${text}</span>`;
}
export function roleBadge(role) {
  const tone = { super_admin: 'navy', admin: 'info', teacher: 'teal', student: '' }[role] ?? '';
  return badge(roleLabel(role), tone);
}
export const MATERIAL_TYPES = ['pdf', 'ppt', 'worksheet', 'assignment', 'recording', 'link'];
const MATERIAL_LABELS = { pdf: 'PDF', ppt: 'PPT', worksheet: 'Worksheet', assignment: 'Assignment', recording: 'Recording', link: 'Link' };
export function materialTypeLabel(t) { return MATERIAL_LABELS[t] || titleCase(t || ''); }
export function materialBadge(t) {
  const tone = { pdf: 'danger', ppt: 'warning', worksheet: 'info', assignment: 'navy', recording: 'teal', link: '' }[t] ?? '';
  return badge(materialTypeLabel(t), tone);
}

/** Seats bar for batches (max 6). */
export function capacity(enrolled, max) {
  const n = Number(enrolled) || 0;
  const m = Number(max) || 6;
  const pct = Math.min(100, Math.round((n / m) * 100));
  return html`<span class="capacity ${n >= m ? 'capacity--full' : ''}" title="${n} of ${m} seats filled">
    <span class="capacity__bar" aria-hidden="true"><span class="capacity__fill" style="width:${pct}%"></span></span>
    <span class="capacity__text">${n}/${m}${n >= m ? ' · Full' : ''}</span></span>`;
}

/* ------------------------------------------------------------------ */
/* States                                                              */
/* ------------------------------------------------------------------ */
export function loadingState({ rows = 5, tiles = 0, label = 'Loading…' } = {}) {
  const tileHtml = tiles
    ? html`<div class="stats">${Array.from({ length: tiles }, () => html`<span class="skeleton skeleton--tile"></span>`)}</div>`
    : '';
  const rowHtml = rows
    ? html`<div class="card"><div class="skeleton-rows">${Array.from({ length: rows }, () => html`<div class="skeleton-row">
        <span class="skeleton skeleton--line"></span><span class="skeleton skeleton--line"></span>
        <span class="skeleton skeleton--line"></span><span class="skeleton skeleton--line"></span></div>`)}</div></div>`
    : '';
  return html`<div aria-busy="true"><span class="sr-only" role="status">${label}</span>${tileHtml}${rowHtml}</div>`;
}
export function inlineLoading(rows = 3) {
  return html`<div class="skeleton-rows" aria-busy="true"><span class="sr-only" role="status">Loading…</span>
    ${Array.from({ length: rows }, () => html`<span class="skeleton skeleton--line"></span>`)}</div>`;
}
export function emptyState({ icon: ic = 'inbox', title = 'Nothing here yet', text = '', action = '', compact = false } = {}) {
  return html`<div class="state ${compact ? 'state--compact' : ''}">
    <div class="state__icon">${icon(ic, 24)}</div>
    <div class="state__title">${title}</div>
    ${text ? html`<p class="state__text">${text}</p>` : ''}
    ${action}
  </div>`;
}
export function errorState(err, { compact = false } = {}) {
  const msg = (err && err.message) || 'Something went wrong.';
  return html`<div class="state state--error ${compact ? 'state--compact' : ''}" role="alert">
    <div class="state__icon">${icon('alert', 24)}</div>
    <div class="state__title">Couldn’t load this</div>
    <p class="state__text">${msg}</p>
    <button type="button" class="btn btn--secondary btn--sm" data-retry>${icon('refresh', 16)} Try again</button>
  </div>`;
}

/**
 * Run `loader` with a loading skeleton in `container`; on failure show an error state with retry.
 * `render(result)` must put the final content in place. Returns the loader result (or undefined on error).
 */
export async function withStates(container, loader, render, { skeleton, compact = false } = {}) {
  setHtml(container, skeleton ?? loadingState());
  try {
    const result = await loader();
    render(result);
    return result;
  } catch (err) {
    if (err && err.name === 'AbortError') return undefined;
    if (err && err.status === 401) return undefined; // core/api.js is already redirecting to the login page
    console.error(err);
    setHtml(container, errorState(err, { compact }));
    const btn = container.querySelector('[data-retry]');
    if (btn) btn.addEventListener('click', () => withStates(container, loader, render, { skeleton, compact }), { once: true });
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */
let toastRoot;
export function toast(message, type = 'success', { timeout = 4500 } = {}) {
  if (!toastRoot) {
    toastRoot = document.createElement('div');
    toastRoot.className = 'toasts';
    toastRoot.setAttribute('role', 'status');
    toastRoot.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastRoot);
  }
  const ic = { success: 'checkCircle', error: 'alert', warning: 'alert', info: 'info' }[type] || 'info';
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  setHtml(el, html`${icon(ic, 18)}<div class="toast__msg">${message}</div>
    <button type="button" class="toast__close" aria-label="Dismiss">${icon('x', 16)}</button>`);
  const remove = () => el.remove();
  el.querySelector('.toast__close').addEventListener('click', remove);
  toastRoot.appendChild(el);
  // Keep at most 3 on screen so a burst of actions never buries the page (or a dialog's buttons) under toasts.
  while (toastRoot.children.length > 3) toastRoot.firstElementChild.remove();
  if (timeout) setTimeout(remove, type === 'error' ? timeout + 2500 : timeout);
}
/** Toast a friendly message for an API error. */
export function toastError(err, fallback = 'Something went wrong.') {
  toast(friendlyError(err, fallback), 'error');
}
export function friendlyError(err, fallback = 'Something went wrong.') {
  if (!err) return fallback;
  if (err.code === 'BATCH_FULL') return 'This batch is full — every seat is taken (max 6 students). Remove a student or raise the batch size first.';
  if (err.code === 'FORBIDDEN') return err.message || 'You do not have permission to do this.';
  return err.message || fallback;
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let modalSeq = 0;
const openModals = [];

/**
 * Open an accessible modal dialog.
 * opts: { title, description, body (html), footer (html), size: 'sm'|'lg', onClose, dismissible = true, initialFocus (selector) }
 * Returns { el, body, footer, close(result), isBusy, setBusy(bool) }.
 */
export function openModal({ title, description = '', body = '', footer = '', size = '', onClose, dismissible = true, initialFocus } = {}) {
  const id = `modal-${++modalSeq}`;
  const previouslyFocused = document.activeElement;
  const root = document.createElement('div');
  root.className = 'modal-root';
  setHtml(root, html`<div class="modal-backdrop" data-close></div>
    <div class="modal ${size ? `modal--${size}` : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}-title" ${description ? raw(`aria-describedby="${id}-desc"`) : ''}>
      <div class="modal__header">
        <div><h2 class="modal__title" id="${id}-title">${title}</h2>
        ${description ? html`<p class="modal__desc" id="${id}-desc">${description}</p>` : ''}</div>
        <button type="button" class="btn btn--ghost btn--icon" data-close aria-label="Close dialog">${icon('x', 18)}</button>
      </div>
      <div class="modal__body">${body}</div>
      ${footer ? html`<div class="modal__footer">${footer}</div>` : ''}
    </div>`);
  document.body.appendChild(root);
  document.body.classList.add('has-modal');
  const dialog = root.querySelector('.modal');

  let busy = false;
  let closed = false;
  const ctx = {
    el: dialog,
    root,
    body: dialog.querySelector('.modal__body'),
    footer: dialog.querySelector('.modal__footer'),
    isBusy: () => busy,
    setBusy(v) { busy = !!v; dialog.setAttribute('aria-busy', String(busy)); },
    close(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      root.remove();
      openModals.splice(openModals.indexOf(ctx), 1);
      if (!openModals.length) document.body.classList.remove('has-modal');
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && document.contains(previouslyFocused)) previouslyFocused.focus();
      if (onClose) onClose(result);
    },
  };
  openModals.push(ctx);

  function onKey(e) {
    if (openModals[openModals.length - 1] !== ctx) return; // only top-most modal handles keys
    if (e.key === 'Escape' && dismissible && !busy) {
      e.preventDefault();
      ctx.close(null);
    } else if (e.key === 'Tab') {
      const items = Array.from(dialog.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    }
  }
  document.addEventListener('keydown', onKey, true);
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') && dismissible && !busy) ctx.close(null);
  });

  const target = (initialFocus && dialog.querySelector(initialFocus))
    || dialog.querySelector('.modal__body ' + FOCUSABLE)
    || dialog.querySelector(FOCUSABLE);
  setTimeout(() => target && target.focus(), 0);
  return ctx;
}

/** Confirmation dialog → Promise<boolean>. */
export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const m = openModal({
      title,
      size: 'sm',
      body: html`<p class="mb-0">${message}</p>`,
      footer: html`<button type="button" class="btn btn--secondary" data-close>${cancelText}</button>
        <button type="button" class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-confirm>${confirmText}</button>`,
      initialFocus: '[data-confirm]',
      onClose: (r) => resolve(r === true),
    });
    m.el.querySelector('[data-confirm]').addEventListener('click', () => m.close(true));
  });
}

/**
 * Run an async action while showing a spinner on the button. Returns the action result.
 */
export async function withBusy(button, fn) {
  if (!button) return fn();
  const original = button.innerHTML;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.innerHTML = '<span class="spinner" aria-hidden="true"></span>' + escapeHtml(button.textContent.trim());
  try {
    return await fn();
  } finally {
    if (document.contains(button)) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.innerHTML = original;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Forms                                                               */
/* ------------------------------------------------------------------ */
let fieldSeq = 0;

/**
 * Field definition:
 * { name, label, type: text|email|tel|password|number|url|date|datetime-local|textarea|select|checkbox|hidden,
 *   value, required, options:[{value,label}], placeholder, help, min, max, step, minlength, maxlength,
 *   pattern, autocomplete, disabled, full, numeric (select → Number), nullable (empty → null), rows }
 */
export function renderField(f) {
  const id = f.id || `f-${f.name}-${++fieldSeq}`;
  const helpId = `${id}-help`;
  const errId = `${id}-err`;
  const describedBy = [f.help ? helpId : '', errId].filter(Boolean).join(' ');
  const common = html`id="${id}" name="${f.name}" aria-describedby="${describedBy}" ${f.required ? raw('required') : ''} ${f.disabled ? raw('disabled') : ''}`;
  const val = f.value ?? '';
  let control;

  if (f.type === 'hidden') return html`<input type="hidden" name="${f.name}" value="${val}">`;

  if (f.type === 'checkbox') {
    return html`<div class="field ${f.full ? 'field--full' : ''}" data-field="${f.name}">
      <label class="check"><input type="checkbox" ${common} ${val ? raw('checked') : ''}> <span>${f.label}</span></label>
      ${f.help ? html`<span class="field__help" id="${helpId}">${f.help}</span>` : ''}
      <span class="field__error" id="${errId}" aria-live="polite"></span>
    </div>`;
  }
  if (f.type === 'select') {
    const opts = (f.options || []).map((o) => html`<option value="${o.value}" ${String(o.value) === String(val) ? raw('selected') : ''} ${o.disabled ? raw('disabled') : ''}>${o.label}</option>`);
    control = html`<select class="select" ${common}>${f.placeholder !== undefined ? html`<option value="">${f.placeholder}</option>` : ''}${opts}</select>`;
  } else if (f.type === 'textarea') {
    control = html`<textarea class="textarea" ${common} rows="${f.rows || 4}" ${f.maxlength ? raw(`maxlength="${Number(f.maxlength)}"`) : ''} ${f.minlength ? raw(`minlength="${Number(f.minlength)}"`) : ''} placeholder="${f.placeholder || ''}">${val}</textarea>`;
  } else {
    const attrs = [];
    ['min', 'max', 'step', 'minlength', 'maxlength', 'pattern', 'autocomplete', 'inputmode'].forEach((a) => {
      if (f[a] !== undefined && f[a] !== null) attrs.push(html` ${a}="${f[a]}"`);
    });
    control = html`<input class="input" type="${f.type || 'text'}" ${common} value="${val}" placeholder="${f.placeholder || ''}"${attrs}>`;
  }
  return html`<div class="field ${f.full ? 'field--full' : ''}" data-field="${f.name}">
    <label for="${id}">${f.label}${f.required ? html`<span class="req" aria-hidden="true">*</span>` : ''}</label>
    ${control}
    ${f.help ? html`<span class="field__help" id="${helpId}">${f.help}</span>` : ''}
    <span class="field__error" id="${errId}" aria-live="polite"></span>
  </div>`;
}

/** Read a form into an object using the field definitions for typing. */
export function serializeForm(form, fields = null) {
  const out = {};
  const defs = fields || Array.from(form.elements).filter((el) => el.name).map((el) => ({ name: el.name, type: el.type }));
  defs.forEach((f) => {
    const el = form.elements.namedItem(f.name);
    if (!el || f.skip) return;
    if (f.type === 'checkbox') { out[f.name] = !!el.checked; return; }
    let v = typeof el.value === 'string' ? el.value.trim() : el.value;
    if (v === '') {
      if (f.nullable) out[f.name] = null;
      return; // omit empty optional values
    }
    if (f.type === 'number' || f.numeric) v = Number(v);
    if (f.type === 'datetime-local') v = istInputToIso(v);
    out[f.name] = v;
  });
  return out;
}

export function clearFormErrors(form) {
  form.querySelectorAll('.field__error').forEach((el) => { el.textContent = ''; });
  form.querySelectorAll('[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
  const alert = form.querySelector('[data-form-alert]');
  if (alert) { alert.hidden = true; alert.textContent = ''; }
}

/** Normalize error.details into [{field, message}]. Accepts several common shapes. */
export function normalizeDetails(details) {
  if (!details) return [];
  if (Array.isArray(details)) {
    return details.map((d) => {
      if (typeof d === 'string') return { field: null, message: d };
      const path = d.field ?? d.path ?? d.param ?? d.key ?? null;
      return { field: Array.isArray(path) ? path.join('.') : path, message: d.message || d.msg || 'Invalid value' };
    });
  }
  if (typeof details === 'object') return Object.entries(details).map(([field, message]) => ({ field, message: String(message) }));
  return [];
}

/** Show an API error inside a form: per-field messages + a summary alert (aria-live). */
export function showFormError(form, err) {
  clearFormErrors(form);
  const items = normalizeDetails(err && err.details);
  const unmatched = [];
  let firstInvalid = null;
  items.forEach(({ field, message }) => {
    const wrap = field && form.querySelector(`[data-field="${CSS.escape(field)}"]`);
    if (wrap) {
      const errEl = wrap.querySelector('.field__error');
      if (errEl && !errEl.textContent) errEl.textContent = message;
      const input = wrap.querySelector('input, select, textarea');
      if (input) { input.setAttribute('aria-invalid', 'true'); firstInvalid = firstInvalid || input; }
    } else {
      unmatched.push(message);
    }
  });
  const alert = form.querySelector('[data-form-alert]');
  if (alert) {
    const main = friendlyError(err);
    setHtml(alert, html`${icon('alert', 18)}<div><strong>${main}</strong>${unmatched.length ? html`<ul>${unmatched.map((m) => html`<li>${m}</li>`)}</ul>` : ''}</div>`);
    alert.hidden = false;
  } else {
    toastError(err);
  }
  if (firstInvalid) firstInvalid.focus();
}

export function formAlert() {
  return html`<div class="alert alert--error" data-form-alert role="alert" aria-live="assertive" hidden></div>`;
}

/** Replace a <select>'s options. */
export function setSelectOptions(select, options, { placeholder, value } = {}) {
  if (!select) return;
  const current = value !== undefined ? value : select.value;
  setHtml(select, html`${placeholder !== undefined ? html`<option value="">${placeholder}</option>` : ''}${options.map((o) => html`<option value="${o.value}">${o.label}</option>`)}`);
  if (current !== undefined && options.some((o) => String(o.value) === String(current))) select.value = String(current);
}

/**
 * Modal with a generated form. `onSubmit(values, ctx)` may throw ApiError → errors shown inline, modal stays open.
 * Resolves to whatever onSubmit returned, or null if cancelled.
 * opts: { title, description, fields, intro (html), submitText, size, danger, onSubmit, onOpen(ctx) }
 */
export function formDialog({ title, description = '', fields = [], intro = '', submitText = 'Save', size = '', danger = false, onSubmit, onOpen, grid = true } = {}) {
  return new Promise((resolve) => {
    const formId = `form-${++fieldSeq}`;
    const visible = fields.filter((f) => f.type !== 'hidden');
    const m = openModal({
      title,
      description,
      size,
      body: html`<form id="${formId}" class="form" novalidate>
        ${formAlert()}
        ${intro}
        <div class="${grid && visible.length > 1 ? 'form-grid' : 'form'}">${fields.map(renderField)}</div>
      </form>`,
      footer: html`<button type="button" class="btn btn--secondary" data-close>Cancel</button>
        <button type="submit" form="${formId}" class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-submit>${submitText}</button>`,
      onClose: (r) => resolve(r === undefined ? null : r),
    });
    const form = m.el.querySelector('form');
    const submitBtn = m.el.querySelector('[data-submit]');
    const ctx = { modal: m, form, fields };
    if (onOpen) onOpen(ctx);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFormErrors(form);
      if (!form.checkValidity()) {
        const invalid = Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity());
        invalid.forEach((el) => {
          el.setAttribute('aria-invalid', 'true');
          const wrap = el.closest('[data-field]');
          const errEl = wrap && wrap.querySelector('.field__error');
          if (errEl) errEl.textContent = el.validationMessage;
        });
        if (invalid[0]) invalid[0].focus();
        return;
      }
      const values = serializeForm(form, fields);
      m.setBusy(true);
      try {
        const result = await withBusy(submitBtn, () => onSubmit(values, ctx));
        m.setBusy(false);
        m.close(result === undefined ? true : result);
      } catch (err) {
        m.setBusy(false);
        if (err && err.name === 'AbortError') return;
        showFormError(form, err);
      }
    });
  });
}

/** Wire validation + error display on an inline (non-modal) form. */
export function bindForm(form, { fields = null, onSubmit, submitButton } = {}) {
  form.setAttribute('novalidate', '');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormErrors(form);
    if (!form.checkValidity()) {
      const invalid = Array.from(form.elements).filter((el) => el.willValidate && !el.checkValidity());
      invalid.forEach((el) => {
        el.setAttribute('aria-invalid', 'true');
        const wrap = el.closest('[data-field]');
        const errEl = wrap && wrap.querySelector('.field__error');
        if (errEl) errEl.textContent = el.validationMessage;
      });
      if (invalid[0]) invalid[0].focus();
      return;
    }
    const btn = submitButton || form.querySelector('[type="submit"]');
    try {
      await withBusy(btn, () => onSubmit(serializeForm(form, fields), form));
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showFormError(form, err);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Tables & pagination                                                 */
/* ------------------------------------------------------------------ */
/**
 * columns: [{ label, render(row) → html|text, className, srOnlyLabel }]
 * Returns html for a responsive table (stacks into cards on small screens).
 */
export function renderTable({ columns, rows, caption = '', empty = {}, compact = false }) {
  if (!rows || !rows.length) return emptyState({ compact: true, ...empty });
  return html`<div class="table-wrap"><table class="table table--stack ${compact ? 'table--compact' : ''}">
    ${caption ? html`<caption class="sr-only">${caption}</caption>` : ''}
    <thead><tr>${columns.map((c) => html`<th scope="col" class="${c.className || ''}">${c.srOnlyLabel ? html`<span class="sr-only">${c.label}</span>` : c.label}</th>`)}</tr></thead>
    <tbody>${rows.map((row) => html`<tr>${columns.map((c) => html`<td class="${c.className || ''}" data-label="${c.label}">${c.render ? c.render(row) : row[c.key]}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

/** meta: { page, limit, total }. Buttons carry data-page. */
export function renderPagination(meta) {
  if (!meta || !meta.total) return '';
  const page = Number(meta.page) || 1;
  const limit = Number(meta.limit) || 20;
  const total = Number(meta.total) || 0;
  const pages = Math.max(1, Math.ceil(total / limit));
  const from = total ? (page - 1) * limit + 1 : 0;
  const to = Math.min(total, page * limit);
  const nums = [];
  for (let p = Math.max(1, page - 2); p <= Math.min(pages, page + 2); p++) nums.push(p);
  return html`<nav class="pagination" aria-label="Pagination">
    <span>Showing <strong>${from}–${to}</strong> of <strong>${fmtNumber(total)}</strong></span>
    ${pages > 1 ? html`<div class="pagination__pages">
      <button type="button" class="pagination__page" data-page="${page - 1}" ${page <= 1 ? raw('disabled') : ''} aria-label="Previous page">${icon('chevronLeft', 16)}</button>
      ${nums.map((p) => html`<button type="button" class="pagination__page" data-page="${p}" ${p === page ? raw('aria-current="page"') : ''} aria-label="Page ${p}">${p}</button>`)}
      <button type="button" class="pagination__page" data-page="${page + 1}" ${page >= pages ? raw('disabled') : ''} aria-label="Next page">${icon('chevronRight', 16)}</button>
    </div>` : ''}
  </nav>`;
}

/** Accessible tabs. tabs: [{ value, label, count? }]. Click handler via data-tab. */
export function renderTabs(tabs, active, label = 'Sections') {
  return html`<div class="tabs" role="tablist" aria-label="${label}">
    ${tabs.map((t) => html`<button type="button" class="tab" role="tab" data-tab="${t.value}" aria-selected="${String(t.value === active)}" tabindex="${t.value === active ? '0' : '-1'}">${t.label}${t.count !== undefined && t.count !== null ? html`<span class="count">${t.count}</span>` : ''}</button>`)}
  </div>`;
}
/** Wire click + arrow-key navigation on a tablist; onChange(value). */
export function bindTabs(container, onChange) {
  container.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (!tab || !container.contains(tab)) return;
    container.querySelectorAll('[data-tab]').forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    onChange(tab.dataset.tab);
  });
  container.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = Array.from(container.querySelectorAll('[data-tab]'));
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    let n = i;
    if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
    if (e.key === 'ArrowLeft') n = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') n = 0;
    if (e.key === 'End') n = tabs.length - 1;
    tabs[n].focus();
    tabs[n].click();
  });
}

/** Read/update URL query params without reload (keeps filters shareable). */
export function getQuery() {
  return Object.fromEntries(new URLSearchParams(window.location.search));
}
export function setQuery(params) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '' ) qs.set(k, v); });
  const s = qs.toString();
  history.replaceState(null, '', window.location.pathname + (s ? `?${s}` : ''));
}

/* ------------------------------------------------------------------ */
/* v2 helpers                                                          */
/* ------------------------------------------------------------------ */
export function fmtBytes(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Percentage (number 0..100) → "72%" / "72.5%". Null/NaN → "—". */
export function fmtPercent(value, digits = 0) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(digits).replace(/\.0+$/, '')}%`;
}

/** Score like 12.5 → "12.5", 12 → "12". */
export function fmtScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return String(Math.round(n * 100) / 100);
}

/** Copy text to the clipboard (with a fallback for non-secure contexts). Resolves to boolean. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** Wire every [data-copy] button inside root: copies its data-copy value and toasts. */
export function bindCopy(root) {
  delegate(root, 'click', '[data-copy]', async (e, el) => {
    e.preventDefault();
    const ok = await copyText(el.dataset.copy || '');
    toast(ok ? (el.dataset.copyMsg || 'Copied to clipboard.') : 'Could not copy — please copy it manually.', ok ? 'success' : 'error');
  });
}

/** Percentage meter bar (accessible). value 0..100 */
export function meter(value, { label = '', tone = '' } = {}) {
  const n = value === null || value === undefined || value === '' ? NaN : Number(value);
  const pct = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  const t = tone || (!Number.isFinite(n) ? '' : pct >= 75 ? 'good' : pct >= 50 ? 'ok' : 'low');
  return html`<span class="meter meter--${t || 'none'}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" ${label ? raw(`aria-label="${escapeHtml(label)}"`) : ''}>
    <span class="meter__bar" aria-hidden="true"><span class="meter__fill" style="width:${pct}%"></span></span>
    <span class="meter__text">${Number.isFinite(n) ? fmtPercent(n) : '—'}</span></span>`;
}

/** Same-origin portal link from data (notifications), or a safe http(s) URL, else ''. */
export function safeLink(link) {
  if (!link || typeof link !== 'string') return '';
  if (/^\/portal\/[^\s\\]*$/.test(link) && !link.startsWith('//')) return link;
  return safeUrl(link);
}
