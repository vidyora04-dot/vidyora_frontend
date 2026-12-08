// In-app notifications: topbar bell (unread badge, dropdown with the latest 8, mark read, "view all")
// plus helpers shared with /portal/notifications.html. Polls every 60 s while the tab is visible.
import { api } from './api.js';
import { html, setHtml, icon, fmtRelative, fmtDateTime, safeLink, toastError } from './ui.js';

export const POLL_MS = 60e3;
export const CHANGED_EVENT = 'vid:notifications-changed';

const TYPE_ICON = [
  [/reminder/, 'clock'], [/recording/, 'play'], [/youtube/, 'video'], [/assignment/, 'assignment'], [/^class/, 'video'], [/material/, 'file'], [/doubt/, 'message'], [/test|result/, 'clipboard'],
  [/enrol/, 'layers'], [/enquir/, 'inbox'], [/broadcast|announce/, 'megaphone'], [/password|account/, 'key'],
];
export function notificationIcon(type = '') {
  const t = String(type).toLowerCase();
  const hit = TYPE_ICON.find(([re]) => re.test(t));
  return hit ? hit[1] : 'bell';
}
export const isUnread = (n) => !Number(n.is_read) && n.is_read !== true;

export function markRead(id) {
  return api.post(`/notifications/${id}/read`, {}, { redirectOn401: false }).then((r) => { announceChange(); return r; });
}
export function markAllRead() {
  return api.post('/notifications/read-all', {}, { redirectOn401: false }).then((r) => { announceChange(); return r; });
}
export function announceChange(source = 'other') {
  document.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { source } }));
}

/** One notification row (used by the dropdown and the full page). */
export function notificationItem(n, { compact = false } = {}) {
  const link = safeLink(n.link);
  const unread = isUnread(n);
  const inner = html`<span class="notif__icon" aria-hidden="true">${icon(notificationIcon(n.type), 16)}</span>
    <span class="notif__main">
      <span class="notif__title">${unread ? html`<span class="sr-only">Unread: </span>` : ''}${n.title || 'Notification'}</span>
      ${n.body ? html`<span class="notif__body ${compact ? 'notif__body--clamp' : ''}">${n.body}</span>` : ''}
      <span class="notif__time" title="${fmtDateTime(n.created_at)}">${fmtRelative(n.created_at)}</span>
    </span>
    ${unread ? html`<span class="notif__dot" aria-hidden="true"></span>` : ''}`;
  const cls = `notif ${unread ? 'notif--unread' : ''}`;
  return link
    ? html`<a class="${cls}" href="${link}" data-notif="${n.id}" data-unread="${unread ? '1' : ''}">${inner}</a>`
    : html`<button type="button" class="${cls}" data-notif="${n.id}" data-unread="${unread ? '1' : ''}">${inner}</button>`;
}

/** Topbar bell. Returns the html to place in the topbar; call wireBell(root) after rendering. */
export function bellButton() {
  return html`<div class="bell">
    <button type="button" class="btn btn--ghost btn--icon bell__btn" aria-haspopup="true" aria-expanded="false" aria-controls="bell-panel" aria-label="Notifications" data-bell-toggle>
      ${icon('bell', 20)}<span class="bell__badge" data-bell-badge hidden></span>
    </button>
    <div class="bell__panel" id="bell-panel" role="region" aria-label="Notifications" hidden>
      <div class="bell__head"><strong>Notifications</strong>
        <button type="button" class="btn btn--ghost btn--sm" data-bell-readall>${icon('checkAll', 15)} Mark all read</button></div>
      <div class="bell__list" data-bell-list aria-live="polite"></div>
      <a class="bell__foot" href="/portal/notifications.html">View all notifications ${icon('chevronRight', 14)}</a>
    </div>
    <span class="sr-only" role="status" aria-live="polite" data-bell-live></span>
  </div>`;
}

export function wireBell(root) {
  const wrap = root.querySelector('.bell');
  if (!wrap) return;
  const btn = wrap.querySelector('[data-bell-toggle]');
  const panel = wrap.querySelector('#bell-panel');
  const badge = wrap.querySelector('[data-bell-badge]');
  const list = wrap.querySelector('[data-bell-list]');
  const live = wrap.querySelector('[data-bell-live]');
  let unread = null;
  let items = null;
  let timer = null;
  let inflight = false;

  function setCount(n) {
    const prev = unread;
    unread = Math.max(0, Number(n) || 0);
    badge.hidden = !unread;
    badge.textContent = unread > 99 ? '99+' : String(unread);
    btn.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
    if (prev !== null && unread > prev) live.textContent = `${unread - prev} new notification${unread - prev === 1 ? '' : 's'}`;
  }

  function renderList() {
    if (items === null) { setHtml(list, html`<div class="bell__empty"><span class="spinner" aria-hidden="true"></span> Loading…</div>`); return; }
    if (!items.length) { setHtml(list, html`<div class="bell__empty">${icon('bell', 20)}<span>You’re all caught up.</span></div>`); return; }
    setHtml(list, items.map((n) => notificationItem(n, { compact: true })));
  }

  async function refresh() {
    if (inflight) return;
    inflight = true;
    try {
      const { items: rows, meta } = await api.list('/notifications', { page: 1, limit: 8 }, { redirectOn401: false });
      items = rows;
      const count = meta && meta.unread_count !== undefined ? meta.unread_count : rows.filter(isUnread).length;
      setCount(count);
      if (!panel.hidden) renderList();
    } catch (err) {
      if (!panel.hidden && items === null) setHtml(list, html`<div class="bell__empty">${icon('alert', 18)}<span>Couldn’t load notifications.</span></div>`);
    } finally {
      inflight = false;
    }
  }

  function schedule() {
    clearInterval(timer);
    timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
  }

  const setOpen = (open) => {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) { renderList(); refresh(); }
  };
  btn.addEventListener('click', () => setOpen(panel.hidden));
  document.addEventListener('click', (e) => { if (!panel.hidden && !e.target.closest('.bell')) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.body.classList.contains('has-modal')) { setOpen(false); btn.focus(); }
  });

  wrap.querySelector('[data-bell-readall]').addEventListener('click', async () => {
    try {
      await markAllRead();
      items = (items || []).map((n) => ({ ...n, is_read: 1 }));
      setCount(0);
      renderList();
    } catch (err) { toastError(err); }
  });

  list.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-notif]');
    if (!el) return;
    const isLink = el.tagName === 'A';
    if (el.dataset.unread) {
      if (isLink) e.preventDefault();
      try { await markRead(el.dataset.notif); } catch { /* still navigate */ }
      if (isLink) { window.location.assign(el.getAttribute('href')); return; }
      refresh();
    }
  });

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  document.addEventListener(CHANGED_EVENT, (e) => { if (!e.detail || e.detail.source !== 'bell') refresh(); });

  refresh();
  schedule();
}
