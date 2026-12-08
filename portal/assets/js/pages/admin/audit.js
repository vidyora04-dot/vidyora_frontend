// Audit log: paginated, searchable list of security-relevant actions.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, fmtDateTime, fmtRelative, delegate,
  getQuery, setQuery, debounce, badge, openModal,
} from '../../core/ui.js';

const { content } = await bootPage({ area: 'admin', page: 'audit', permission: 'audit.read', title: 'Audit log' });
const q = getQuery();
const state = { search: q.search || '', page: Number(q.page) || 1, limit: 25 };
let rowsById = new Map();

setHtml(content, html`
  ${pageHeader('Audit log', 'Who did what, and when. Entries are read-only.')}
  <div class="toolbar" role="search">
    <div class="field field--grow"><label for="a-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="a-search" class="input" type="search" placeholder="User, action or entity" value="${state.search}"></div></div>
  </div>
  <section class="card" id="list" aria-live="polite"></section>`);

const list = content.querySelector('#list');
content.querySelector('#a-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300));

function actionTone(action = '') {
  if (/delete|remove|suspend/.test(action)) return 'danger';
  if (/create|register|enrol/.test(action)) return 'success';
  if (/permission|role/.test(action)) return 'navy';
  if (/login|logout/.test(action)) return 'info';
  return 'teal';
}
function metaText(meta) {
  if (meta === null || meta === undefined || meta === '') return '';
  if (typeof meta === 'string') {
    try { return JSON.stringify(JSON.parse(meta)); } catch { return meta; }
  }
  return JSON.stringify(meta);
}

function load() {
  setQuery({ search: state.search, page: state.page > 1 ? state.page : '' });
  return withStates(list, () => api.list('/audit-logs', { search: state.search, page: state.page, limit: state.limit }), ({ items, meta }) => {
    rowsById = new Map(items.map((r) => [String(r.id), r]));
    const columns = [
      { label: 'Time', render: (r) => html`<div class="nowrap">${fmtDateTime(r.created_at)}</div><div class="cell-sub">${fmtRelative(r.created_at)}</div>` },
      { label: 'User', render: (r) => r.user_name || html`<span class="text-muted">System / anonymous</span>` },
      { label: 'Action', render: (r) => badge(r.action, actionTone(r.action)) },
      { label: 'Entity', render: (r) => (r.entity ? html`<span class="mono">${r.entity}${r.entity_id ? `#${r.entity_id}` : ''}</span>` : '—') },
      { label: 'Details', render: (r) => { const t = metaText(r.meta); return t ? html`<button type="button" class="btn btn--ghost btn--sm" data-meta="${r.id}" title="${t}"><span class="code-meta">${t}</span></button>` : html`<span class="text-muted">—</span>`; } },
      { label: 'IP', render: (r) => html`<span class="mono">${r.ip || '—'}</span>` },
    ];
    setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Audit log', compact: true,
      empty: { icon: 'activity', title: state.search ? 'No matching entries' : 'No activity recorded yet' } })}${renderPagination(meta)}`);
  });
}

delegate(content, 'click', '[data-meta]', (e, el) => {
  const r = rowsById.get(el.dataset.meta);
  if (!r) return;
  let pretty = metaText(r.meta);
  try { pretty = JSON.stringify(JSON.parse(pretty), null, 2); } catch { /* keep */ }
  openModal({
    title: `${r.action}`,
    description: `${fmtDateTime(r.created_at)} · ${r.user_name || 'System'}`,
    body: html`<pre class="card card--pad pre-wrap" style="margin:0;max-height:50vh;overflow:auto">${pretty}</pre>`,
    footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>`,
  });
});
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });
load();
