// AI assistant settings (ai.manage): status, on/off switch + daily limits (GET/PUT /ai/settings), usage chart + top users.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, renderField, formAlert, bindForm, toast, toastError, badge, fmtNumber,
  getQuery, setQuery, pick, renderTable, roleBadge, delegate,
} from '../../core/ui.js';
import { statTile } from '../shared/render.js';
import { columnChart } from '../shared/charts.js';

const { user, content } = await bootPage({ area: 'admin', page: 'ai', permission: 'ai.manage', title: 'AI assistant settings' });
const PERIODS = [7, 30, 90];
const q = getQuery();
let days = PERIODS.includes(Number(q.days)) ? Number(q.days) : 30;

setHtml(content, html`${pageHeader('AI study assistant', 'Switch the assistant on or off, set daily question limits and see how it is used.',
  html`<a class="btn btn--secondary" href="/portal/ai.html">${icon('sparkles', 16)} Open assistant</a>`)}
  <div class="grid grid-2" style="align-items:start">
    <section class="card" aria-labelledby="ai-st-h"><div class="card__header"><h2 id="ai-st-h">Status</h2></div><div class="card__body" id="ai-status"></div></section>
    <section class="card" aria-labelledby="ai-set-h"><div class="card__header"><h2 id="ai-set-h">Settings</h2></div><div class="card__body" id="ai-settings"></div></section>
  </div>
  <section class="card mt-4" aria-labelledby="ai-use-h">
    <div class="card__header row row--between"><h2 id="ai-use-h">Usage</h2>
      <div class="seg-switch period" role="group" aria-label="Usage period">
        ${PERIODS.map((p) => html`<button type="button" data-days="${p}" aria-pressed="${String(p === days)}">${p} days</button>`)}</div></div>
    <div class="card__body" id="ai-usage-box" aria-live="polite"></div>
  </section>`);

const statusBox = content.querySelector('#ai-status');
const settingsBox = content.querySelector('#ai-settings');
const usageBox = content.querySelector('#ai-usage-box');

const REASONS = {
  not_configured: 'No AI key is configured on the server (ANTHROPIC_API_KEY in backend/.env).',
  disabled_by_admin: 'Switched off in the settings below.',
};

function loadStatus() {
  return withStates(statusBox, () => api.get('/ai/status'), (s) => {
    const enabled = !!(s && s.enabled);
    const reason = s && s.reason ? (REASONS[s.reason] || s.reason) : '';
    setHtml(statusBox, html`<div class="ai-admin-status mb-4">
        ${enabled ? badge('On', 'success', false) : badge('Off', 'danger', false)}
        <span class="text-sm">${enabled ? 'Users with the “ai.use” permission can use the assistant.' : 'Everyone sees “AI assistant is not switched on yet”.'}</span>
      </div>
      <dl class="kv">
        ${!enabled && reason ? html`<dt>Reason</dt><dd>${reason}</dd>` : ''}
        <dt>Model</dt><dd>${pick(s, 'model') || '—'}</dd>
        <dt>Your usage today</dt><dd>${fmtNumber(pick(s, 'used_today') ?? 0)}${s && s.daily_limit !== undefined ? ` of ${fmtNumber(s.daily_limit)}` : ''}</dd>
      </dl>
      <p class="text-xs text-muted mt-4 mb-0">${icon('lock', 12)} The API key lives only in the server environment — it is never stored in the database or sent to browsers.
        Every answer is labelled “AI-generated”; students can forward any answer to their teacher.</p>`);
  }, { skeleton: loadingState({ rows: 2 }), compact: true });
}

const FIELDS = [
  { name: 'ai_enabled', type: 'checkbox' },
  { name: 'ai_daily_limit_student', label: 'Daily questions per student', type: 'number', min: 0, max: 1000, step: 1, required: true, help: 'Default 20. 0 blocks students. Resets at 05:30 IST (UTC midnight).' },
  { name: 'ai_daily_limit_staff', label: 'Daily questions per staff member', type: 'number', min: 0, max: 1000, step: 1, required: true, help: 'Teachers and admins. Default 50. 0 blocks staff.' },
];

function loadSettings() {
  return withStates(settingsBox, () => api.get('/ai/settings'), (s) => {
    const enabled = !!(s && (s.ai_enabled === true || s.ai_enabled === 1 || s.ai_enabled === '1'));
    const keyOk = !!(s && s.key_configured);
    const fields = [
      FIELDS[0],
      { ...FIELDS[1], value: s.ai_daily_limit_student ?? 20 },
      { ...FIELDS[2], value: s.ai_daily_limit_staff ?? 50 },
    ];
    setHtml(settingsBox, html`<form class="form" id="ai-form">${formAlert()}
      ${keyOk ? '' : html`<div class="alert alert--warning">${icon('alert', 18)}<div>No API key is configured on the server, so the assistant stays off even when switched on here. Add <code>ANTHROPIC_API_KEY</code> to the server environment and restart it.</div></div>`}
      <div class="field" data-field="ai_enabled"><label class="ai-toggle"><input type="checkbox" name="ai_enabled" role="switch" ${enabled ? html`checked` : ''} aria-describedby="ai-en-help">
        <span>AI assistant switched on</span></label>
        <span class="field__help" id="ai-en-help">When off, every AI request is refused and everyone is pointed to their teachers.</span><span class="field__error" aria-live="polite"></span></div>
      <div class="form-grid">${fields.slice(1).map(renderField)}</div>
      ${s.model ? html`<p class="text-xs text-muted mb-0">Model: ${s.model}${s.effort ? ` · effort ${s.effort}` : ''} (set in the server environment)</p>` : ''}
      <div class="form-actions"><button type="submit" class="btn btn--primary">${icon('save', 16)} Save AI settings</button></div>
    </form>`);
    const form = settingsBox.querySelector('#ai-form');
    bindForm(form, {
      fields,
      onSubmit: async (v) => {
        const saved = await api.put('/ai/settings', {
          ai_enabled: !!v.ai_enabled,
          ai_daily_limit_student: Math.round(Number(v.ai_daily_limit_student)),
          ai_daily_limit_staff: Math.round(Number(v.ai_daily_limit_staff)),
        });
        const on = saved ? !!saved.ai_enabled : !!v.ai_enabled;
        toast(on ? (keyOk ? 'AI settings saved. The assistant is switched on.' : 'AI settings saved. It stays off until an API key is configured.') : 'AI settings saved. The assistant is switched off.');
        loadStatus();
      },
    });
  }, { skeleton: loadingState({ rows: 3 }), compact: true });
}

/* ---------------- Usage ---------------- */
const arr = (...vals) => vals.find((v) => Array.isArray(v)) || [];

/** Server buckets are UTC days (`per_day`, zero-filled); labels show that date. */
function dayRows(rows) {
  return rows.map((r) => {
    const key = String(pick(r, 'day', 'date') || '').slice(0, 10);
    const d = new Date(`${key}T00:00:00Z`);
    const ok = !Number.isNaN(d.getTime());
    return {
      label: ok ? d.toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }) : key,
      full: ok ? d.toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : key,
      value: Number(pick(r, 'requests', 'count')) || 0,
      input: Number(r.input_tokens) || 0,
      output: Number(r.output_tokens) || 0,
    };
  });
}

function loadUsage() {
  setQuery({ days: days === 30 ? '' : days });
  content.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
  return withStates(usageBox, () => api.get('/ai/usage', { days }).catch((err) => {
    if (err && (err.status === 503 || err.code === 'AI_DISABLED')) return { _off: err.message };
    throw err;
  }), (u) => {
    if (u && u._off !== undefined) {
      setHtml(usageBox, html`<p class="text-sm text-muted mb-0">${icon('info', 14)} Usage history isn’t available while the assistant is switched off.</p>`);
      return;
    }
    const data = u || {};
    const rowsIn = arr(data.per_day, data.days, data.by_day, data.daily, data.per_day, Array.isArray(data) ? data : null);
    const rows = dayRows(rowsIn);
    const top = arr(data.top_users, data.users, data.top);
    const t = data.totals || {};
    const requests = Number(pick(t, 'requests')) || rows.reduce((s, r) => s + r.value, 0);
    const input = Number(pick(t, 'input_tokens')) || rows.reduce((s, r) => s + r.input, 0);
    const output = Number(pick(t, 'output_tokens')) || rows.reduce((s, r) => s + r.output, 0);
    const users = Number(pick(t, 'users', 'active_users')) || top.length;
    const usersLabel = !pick(t, 'users', 'active_users') && top.length >= 10 ? '10+' : fmtNumber(users);
    setHtml(usageBox, html`<div class="stats">
        ${statTile({ label: `Questions (${days} days)`, value: fmtNumber(requests), icon: 'sparkles' })}
        ${statTile({ label: 'Active users', value: usersLabel, icon: 'users', tone: 'navy' })}
        ${statTile({ label: 'Input tokens', value: fmtNumber(input), icon: 'arrowUp', tone: 'info' })}
        ${statTile({ label: 'Output tokens', value: fmtNumber(output), icon: 'arrowDown', tone: 'info' })}
      </div>
      <div class="chart-card mb-4">${columnChart({ title: `AI questions per day, last ${days} days`, data: rows, valueLabel: 'Questions' })}</div>
      <h3 class="text-sm" style="margin:0 0 8px">Top users</h3>
      ${renderTable({
        caption: 'Top AI users',
        rows: top.slice(0, 10),
        compact: true,
        columns: [
          { label: 'User', render: (r) => html`<div class="cell-title">${pick(r, 'name', 'user_name') || `User #${pick(r, 'user_id', 'id') || '?'}`}</div>` },
          { label: 'Role', render: (r) => (pick(r, 'role') ? roleBadge(r.role) : '—') },
          { label: 'Questions', render: (r) => fmtNumber(pick(r, 'requests', 'count') ?? 0) },
          { label: 'Tokens (in / out)', render: (r) => html`<span class="nowrap">${fmtNumber(r.input_tokens ?? 0)} / ${fmtNumber(r.output_tokens ?? 0)}</span>` },
        ],
        empty: { icon: 'sparkles', title: 'No usage yet', text: 'Questions asked in this period will appear here.' },
      })}`);
  }, { skeleton: loadingState({ rows: 4, tiles: 4 }) });
}

delegate(content, 'click', '[data-days]', (e, el) => {
  const d = Number(el.dataset.days);
  if (d === days) return;
  days = d;
  loadUsage().catch(toastError);
});

loadStatus();
loadSettings();
loadUsage();
