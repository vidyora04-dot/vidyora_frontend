// All notifications (every role): All / Unread tabs, category filter, mark read, mark all read, pagination.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, emptyState, renderTabs, bindTabs, renderPagination, delegate,
  getQuery, setQuery, toast, toastError, withBusy,
} from '../../core/ui.js';
import { notificationItem, markRead, markAllRead, isUnread, notificationIcon } from '../../core/notifications.js';

const { content } = await bootPage({ area: 'account', page: 'notifications', title: 'Notifications' });

const CATEGORIES = [
  { value: 'video', label: 'Classes' },
  { value: 'clock', label: 'Class reminders' },
  { value: 'play', label: 'Recordings' },
  { value: 'assignment', label: 'Assignments' },
  { value: 'file', label: 'Materials' },
  { value: 'clipboard', label: 'Tests & results' },
  { value: 'message', label: 'Doubts' },
  { value: 'layers', label: 'Enrolments' },
  { value: 'inbox', label: 'Enquiries' },
  { value: 'megaphone', label: 'Announcements' },
  { value: 'bell', label: 'Other' },
];
const q = getQuery();
const state = {
  tab: q.tab === 'unread' ? 'unread' : 'all',
  category: CATEGORIES.some((c) => c.value === q.category) ? q.category : '',
  page: Number(q.page) || 1,
  limit: 20,
};
let unreadCount = null;

setHtml(content, html`
  ${pageHeader('Notifications', 'Class reminders and updates, new materials, assignments, test results, answers to your doubts and announcements.',
    html`<button type="button" class="btn btn--secondary" data-action="read-all">${icon('checkAll', 16)} Mark all as read</button>`)}
  <div id="tabs"></div>
  <div class="toolbar">
    <div class="field"><label for="n-cat">Category</label>
      <select id="n-cat" class="select"><option value="">All categories</option>
        ${CATEGORIES.map((c) => html`<option value="${c.value}">${c.label}</option>`)}</select></div>
  </div>
  <section class="card" id="list" aria-live="polite"></section>`);

const list = content.querySelector('#list');
const tabs = content.querySelector('#tabs');
const catSel = content.querySelector('#n-cat');
catSel.value = state.category;

function renderTabBar() {
  setHtml(tabs, renderTabs([{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread', count: unreadCount ?? undefined }], state.tab, 'Filter notifications'));
}
renderTabBar();
bindTabs(tabs, (v) => { state.tab = v; state.page = 1; load(); });
catSel.addEventListener('change', () => { state.category = catSel.value; state.page = 1; load(); });

function load() {
  setQuery({ tab: state.tab === 'unread' ? 'unread' : '', category: state.category, page: state.page > 1 ? state.page : '' });
  return withStates(list, () => api.list('/notifications', { unread: state.tab === 'unread' ? 1 : '', page: state.page, limit: state.limit }), ({ items, meta }) => {
    if (meta && meta.unread_count !== undefined && meta.unread_count !== unreadCount) { unreadCount = meta.unread_count; renderTabBar(); }
    const rows = state.category ? items.filter((n) => notificationIcon(n.type) === state.category) : items;
    if (!rows.length) {
      setHtml(list, html`${emptyState({ icon: 'bell',
        title: state.tab === 'unread' ? 'No unread notifications' : state.category ? 'Nothing in this category on this page' : 'No notifications yet',
        text: state.tab === 'unread' ? 'You’re all caught up.' : 'Updates about your classes, tests and doubts will appear here.' })}${renderPagination(meta)}`);
      return;
    }
    setHtml(list, html`<div>${rows.map((n) => html`<div class="notif-row">${notificationItem(n)}
      ${isUnread(n) ? html`<div class="notif-row__actions"><button type="button" class="btn btn--ghost btn--sm" data-mark="${n.id}" aria-label="Mark “${n.title}” as read">${icon('check', 15)} <span class="hide-xs">Mark read</span></button></div>` : ''}
    </div>`)}</div>${renderPagination(meta)}`);
  }, { skeleton: loadingState({ rows: 6 }) });
}

delegate(content, 'click', '[data-action="read-all"]', async (e, el) => {
  try {
    await withBusy(el, () => markAllRead());
    toast('All notifications marked as read.');
    unreadCount = 0;
    renderTabBar();
    load();
  } catch (err) { toastError(err); }
});
delegate(list, 'click', '[data-mark]', async (e, el) => {
  try { await withBusy(el, () => markRead(el.dataset.mark)); load(); } catch (err) { toastError(err); }
});
// Clicking an unread notification marks it read (then follows its link, if any).
delegate(list, 'click', '[data-notif]', async (e, el) => {
  if (!el.dataset.unread) return;
  const isLink = el.tagName === 'A';
  if (isLink) e.preventDefault();
  try { await markRead(el.dataset.notif); } catch { /* ignore */ }
  if (isLink) window.location.assign(el.getAttribute('href')); else load();
});
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

load();
