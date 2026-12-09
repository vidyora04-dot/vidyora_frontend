// Audit log (audit.read): paginated list of security-relevant actions with §36 filters — action (prefix, with
// suggestions from /audit-logs/facets), entity, user, IST date range, free-text search — kept in the URL, plus a
// CSV export of the filtered log for super admins (GET /exports/audit-logs.csv, itself audited).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import { hasPermission, isSuperAdmin } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, renderTable, renderPagination, fmtDateTime, fmtRelative, delegate,
  getQuery, setQuery, debounce, badge, openModal, setSelectOptions, istDateKey, toast,
} from '../../core/ui.js';

const { user, content } = await bootPage({ area: 'admin', page: 'audit', permission: 'audit.read', title: 'Audit log' });
const q = getQuery();
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const state = {
  search: q.search || '',
  action: q.action || '',
  entity: q.entity || '',
  user_id: /^\d+$/.test(q.user_id || '') ? q.user_id : '',
  user_label: '',
  from: DAY_RE.test(q.from || '') ? q.from : '',
  to: DAY_RE.test(q.to || '') ? q.to : '',
  page: Number(q.page) || 1,
  limit: 25,
};
const canExport = isSuperAdmin(user);
const canPickUser = hasPermission(user, 'users.read');
let rowsById = new Map();

setHtml(content, html`
  ${pageHeader('Audit log', 'Who did what, and when. Entries are read-only. Times are IST.',
    canExport ? html`<a class="btn btn--secondary" id="a-export" href="${apiUrl('/exports/audit-logs.csv')}" download title="Download the filtered log as CSV (the export is itself logged)">${icon('download', 16)} Export CSV</a>` : '')}
  <form class="toolbar audit-filters" role="search" id="a-filters" aria-label="Filter the audit log">
    <div class="field field--grow"><label for="a-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="a-search" class="input" type="search" placeholder="User, email or action" value="${state.search}" maxlength="100"></div></div>
    <div class="field"><label for="a-action">Action</label>
      <input id="a-action" class="input" type="search" list="a-action-list" placeholder="e.g. login or user." value="${state.action}" maxlength="60" autocomplete="off">
      <datalist id="a-action-list"></datalist></div>
    <div class="field"><label for="a-entity">Entity</label><select id="a-entity" class="select"><option value="">All entities</option></select></div>
    ${canPickUser ? html`<div class="field"><label for="a-user">User</label>
      <input id="a-user" class="input" type="search" list="a-user-list" placeholder="Name or email" autocomplete="off" maxlength="100">
      <datalist id="a-user-list"></datalist></div>` : ''}
    <div class="field"><label for="a-from">From (IST)</label><input id="a-from" class="input" type="date" value="${state.from}"></div>
    <div class="field"><label for="a-to">To (IST)</label><input id="a-to" class="input" type="date" value="${state.to}"></div>
    <div class="field"><button type="button" class="btn btn--ghost" id="a-clear">${icon('x', 16)} Clear filters</button></div>
  </form>
  <div class="filter-chips" id="a-chips" aria-live="polite"></div>
  <section class="card" id="list" aria-live="polite"></section>`);

const list = content.querySelector('#list');
const $ = (sel) => content.querySelector(sel);
const reload = () => { state.page = 1; load(); };

/** IST calendar day → inclusive UTC bounds the API understands. */
const istStart = (d) => (d ? `${d}T00:00:00+05:30` : '');
const istEnd = (d) => (d ? `${d}T23:59:59.999+05:30` : '');

function apiFilters() {
  return {
    search: state.search, action: state.action, entity: state.entity, user_id: state.user_id,
    from: istStart(state.from), to: istEnd(state.to),
  };
}

// ---------- filter controls ----------
$('#a-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); reload(); }, 300));
$('#a-action').addEventListener('input', debounce((e) => { state.action = e.target.value.trim(); reload(); }, 400));
$('#a-entity').addEventListener('change', (e) => { state.entity = e.target.value; reload(); });
for (const k of ['from', 'to']) {
  $(`#a-${k}`).addEventListener('change', (e) => {
    const v = e.target.value;
    if (v && !DAY_RE.test(v)) return;
    state[k] = v;
    if (state.from && state.to && state.from > state.to) {
      // keep the range valid: moving one end past the other drags the other along
      if (k === 'from') { state.to = v; $('#a-to').value = v; } else { state.from = v; $('#a-from').value = v; }
    }
    reload();
  });
}
$('#a-filters').addEventListener('submit', (e) => e.preventDefault());
$('#a-clear').addEventListener('click', () => {
  Object.assign(state, { search: '', action: '', entity: '', user_id: '', user_label: '', from: '', to: '' });
  for (const id of ['#a-search', '#a-action', '#a-from', '#a-to', '#a-user']) { const el = $(id); if (el) el.value = ''; }
  $('#a-entity').value = '';
  reload();
});

// user picker: search /users (users.read), pick from the datalist → user_id filter shown as a removable chip
const userOptions = new Map();
const userInput = $('#a-user');
if (userInput) {
  const list2 = $('#a-user-list');
  userInput.addEventListener('input', debounce(async () => {
    const term = userInput.value.trim();
    if (userOptions.has(term)) { pickUser(term); return; }
    if (term.length < 2) return;
    try {
      const { items } = await api.list('/users', { search: term, limit: 10 });
      userOptions.clear();
      items.forEach((u) => userOptions.set(`${u.name} <${u.email}>`, u));
      setHtml(list2, html`${[...userOptions.keys()].map((k) => html`<option value="${k}"></option>`)}`);
    } catch { /* suggestions are optional */ }
  }, 250));
  userInput.addEventListener('change', () => { if (userOptions.has(userInput.value.trim())) pickUser(userInput.value.trim()); });
}
function pickUser(key) {
  const u = userOptions.get(key);
  if (!u) return;
  state.user_id = String(u.id);
  state.user_label = u.name;
  userInput.value = '';
  reload();
}

function renderChips() {
  const chips = [];
  if (state.user_id) chips.push(html`<span class="chip">User: ${state.user_label || `#${state.user_id}`}<button type="button" class="btn btn--ghost btn--icon" data-unset="user" aria-label="Remove user filter">${icon('x', 12)}</button></span>`);
  if (state.from || state.to) {
    const label = state.from && state.to ? (state.from === state.to ? state.from : `${state.from} → ${state.to}`) : state.from ? `from ${state.from}` : `until ${state.to}`;
    chips.push(html`<span class="chip">Dates (IST): ${label}<button type="button" class="btn btn--ghost btn--icon" data-unset="dates" aria-label="Remove date filter">${icon('x', 12)}</button></span>`);
  }
  setHtml($('#a-chips'), html`${chips}`);
}
delegate(content, 'click', '[data-unset]', (e, el) => {
  if (el.dataset.unset === 'user') { state.user_id = ''; state.user_label = ''; }
  if (el.dataset.unset === 'dates') { state.from = ''; state.to = ''; $('#a-from').value = ''; $('#a-to').value = ''; }
  reload();
});

async function loadFacets() {
  try {
    const f = await api.get('/audit-logs/facets');
    setHtml($('#a-action-list'), html`${(f.actions || []).map((a) => html`<option value="${a.value}">${a.count}</option>`)}`);
    const entities = (f.entities || []).map((x) => x.value);
    if (state.entity && !entities.includes(state.entity)) entities.unshift(state.entity);
    setSelectOptions($('#a-entity'), entities.map((v) => ({ value: v, label: v })), { placeholder: 'All entities', value: state.entity });
  } catch { /* suggestions are optional */ }
}

// ---------- list ----------
function actionTone(action = '') {
  if (/delete|remove|suspend|fail|block/.test(action)) return 'danger';
  if (/create|register|enrol/.test(action)) return 'success';
  if (/permission|role/.test(action)) return 'navy';
  if (/login|logout/.test(action)) return 'info';
  if (/export/.test(action)) return 'warning';
  return 'teal';
}
function metaText(meta) {
  if (meta === null || meta === undefined || meta === '') return '';
  if (typeof meta === 'string') {
    try { return JSON.stringify(JSON.parse(meta)); } catch { return meta; }
  }
  return JSON.stringify(meta);
}
const filtered = () => !!(state.search || state.action || state.entity || state.user_id || state.from || state.to);

function load() {
  setQuery({ search: state.search, action: state.action, entity: state.entity, user_id: state.user_id, from: state.from, to: state.to, page: state.page > 1 ? state.page : '' });
  renderChips();
  const exp = $('#a-export');
  if (exp) exp.href = apiUrl('/exports/audit-logs.csv', apiFilters());
  return withStates(list, () => api.list('/audit-logs', { ...apiFilters(), page: state.page, limit: state.limit }), ({ items, meta }) => {
    rowsById = new Map(items.map((r) => [String(r.id), r]));
    if (state.user_id && !state.user_label && items[0] && String(items[0].user_id) === state.user_id) { state.user_label = items[0].user_name || ''; renderChips(); }
    const columns = [
      { label: 'Time', render: (r) => html`<div class="nowrap">${fmtDateTime(r.created_at)}</div><div class="cell-sub">${fmtRelative(r.created_at)}</div>` },
      { label: 'User', render: (r) => (r.user_name
        ? html`<button type="button" class="btn btn--ghost btn--sm" data-filter-user="${r.user_id}" data-user-name="${r.user_name}" title="Show only this user">${r.user_name}</button>`
        : html`<span class="text-muted">System / anonymous</span>`) },
      { label: 'Action', render: (r) => badge(r.action, actionTone(r.action)) },
      { label: 'Entity', render: (r) => (r.entity ? html`<span class="mono">${r.entity}${r.entity_id ? `#${r.entity_id}` : ''}</span>` : '—') },
      { label: 'Details', render: (r) => { const t = metaText(r.meta); return t ? html`<button type="button" class="btn btn--ghost btn--sm" data-meta="${r.id}" title="${t}"><span class="code-meta">${t}</span></button>` : html`<span class="text-muted">—</span>`; } },
      { label: 'IP', render: (r) => html`<span class="mono">${r.ip || '—'}</span>` },
    ];
    setHtml(list, html`${renderTable({ columns, rows: items, caption: 'Audit log', compact: true,
      empty: { icon: 'activity', title: filtered() ? 'No matching entries' : 'No activity recorded yet', text: filtered() ? 'Try a wider date range or clear the filters.' : '' } })}${renderPagination(meta)}`);
  });
}

delegate(content, 'click', '[data-filter-user]', (e, el) => {
  state.user_id = el.dataset.filterUser;
  state.user_label = el.dataset.userName || '';
  reload();
});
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
delegate(content, 'click', '#a-export', () => toast('Preparing the CSV export… (this download is recorded in the audit log)', 'info', { timeout: 3500 }));
delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

// today's IST date as the max selectable day
for (const id of ['#a-from', '#a-to']) $(id).max = istDateKey(new Date());
loadFacets();
load();
