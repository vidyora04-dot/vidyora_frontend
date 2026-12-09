// §36 System health (settings.manage — super admin by default): one operations overview built only from existing
// endpoints — GET /health/ready + /health, /email/status + outbox failures, /youtube/status + failed uploads,
// /recordings/storage + failed recordings, /ai/status. Each check is green / amber / red (or grey = not set up /
// not visible to you), always with a text label + icon, never colour alone. Auto-refreshes every 60 s.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, API_BASE } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import { html, setHtml, icon, fmtNumber, fmtPercent, fmtTime, fmtDateTime, inlineLoading, titleCase } from '../../core/ui.js';

const { user, content } = await bootPage({ area: 'admin', page: 'health', permission: 'settings.manage', title: 'System health' });
const can = (p) => hasPermission(user, p);
const REFRESH_MS = 60_000;

const RAG = {
  green: { label: 'Healthy', icon: 'checkCircle' },
  amber: { label: 'Needs attention', icon: 'alert' },
  red: { label: 'Down', icon: 'ban' },
  grey: { label: 'Not set up', icon: 'info' },
};
const RANK = { grey: 0, green: 1, amber: 2, red: 3 };
const ragBadge = (rag, label) => html`<span class="rag rag--${rag}" data-rag-badge="${rag}">${icon(RAG[rag].icon, 14)} ${label || RAG[rag].label}</span>`;

setHtml(content, html`
  ${pageHeader('System health', 'Live status of the server, email, recordings, YouTube and the AI assistant. Times are IST.',
    html`<label class="row text-sm" style="gap:6px;align-items:center"><input type="checkbox" id="h-auto" checked> Auto-refresh</label>
      <button type="button" class="btn btn--secondary" id="h-refresh">${icon('refresh', 16)} Check now</button>`)}
  <div id="h-overall" class="health-overall" role="status" aria-live="polite">${inlineLoading(1)}</div>
  <div class="health-grid" id="h-grid"></div>`);

const grid = content.querySelector('#h-grid');
const overall = content.querySelector('#h-overall');

/** Raw fetch (no retry: a 503 from /health/ready is the answer, not a transient error). */
async function probe(path) {
  const t0 = performance.now();
  try {
    const res = await fetch(API_BASE + path, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' });
    const ms = Math.round(performance.now() - t0);
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return { ok: res.ok, status: res.status, ms, body: body && (body.data || body) };
  } catch {
    return { ok: false, status: 0, ms: Math.round(performance.now() - t0), body: null };
  }
}
/** API call that never throws: { data, meta } or { error }. */
const safe = (p) => p.then((r) => r, (error) => ({ error }));
const total = (path, params) => safe(api.list(path, { ...params, page: 1, limit: 1 }).then((r) => (r.meta ? Number(r.meta.total) || 0 : r.items.length)));

// ---------- checks: each returns { key, title, icon, rag, summary, rows:[[label, value]], href, linkText } ----------
async function serverCheck() {
  const [ready, live] = await Promise.all([probe('/health/ready'), probe('/health')]);
  const checks = (ready.body && ready.body.checks) || {};
  const failing = Object.entries(checks).filter(([, v]) => v !== 'ok');
  let rag = 'green';
  let summary = `Ready — answered in ${ready.ms} ms.`;
  if (!ready.status) { rag = 'red'; summary = 'The server could not be reached.'; }
  else if (!ready.ok) { rag = 'red'; summary = checks.shutdown ? 'The server is shutting down (draining).' : `Not ready: ${failing.map(([k]) => k).join(', ') || `HTTP ${ready.status}`}.`; }
  else if (ready.ms > 1500) { rag = 'amber'; summary = `Ready, but slow to answer (${ready.ms} ms).`; }
  const rows = Object.entries(checks).map(([k, v]) => [k === 'db' ? 'Database' : titleCase(k), v === 'ok' ? ragBadge('green', 'OK') : ragBadge(k === 'shutdown' ? 'amber' : 'red', String(v))]);
  rows.push(['Liveness', live.ok ? ragBadge('green', 'OK') : ragBadge('red', live.status ? `HTTP ${live.status}` : 'Unreachable')]);
  if (ready.body && ready.body.version) rows.push(['Version', ready.body.version]);
  if (ready.body && ready.body.instance) rows.push(['Instance', ready.body.instance]);
  rows.push(['Response time', `${ready.ms} ms`]);
  return { key: 'server', title: 'Server & database', icon: 'activity', rag, summary, rows };
}

async function emailCheck() {
  if (!can('settings.manage')) return null;
  const [st, failed, queued] = await Promise.all([safe(api.get('/email/status')), total('/email/outbox', { status: 'failed' }), total('/email/outbox', { status: 'queued' })]);
  if (st.error) return { key: 'email', title: 'Email', icon: 'mail', rag: 'red', summary: `Status unavailable: ${st.error.message}`, rows: [], href: '/portal/admin/email.html', linkText: 'Open email settings' };
  const nFailed = typeof failed === 'number' ? failed : null;
  const nQueued = typeof queued === 'number' ? queued : null;
  let rag = 'green';
  let summary = `Sending through SMTP (${st.host || 'configured host'}).`;
  if (st.mode !== 'smtp') { rag = 'amber'; summary = 'SMTP is not configured — emails are only stored in the outbox, never delivered.'; }
  if (nFailed) { rag = 'amber'; summary += ` ${nFailed} failed delivery${nFailed === 1 ? '' : 'ies'} in the last 30 days.`; }
  if (nQueued !== null && nQueued > 20) { rag = 'amber'; summary += ` ${nQueued} emails waiting in the queue.`; }
  return {
    key: 'email', title: 'Email', icon: 'mail', rag, summary,
    rows: [['Mode', st.mode === 'smtp' ? 'SMTP' : 'Outbox only'], ['From', st.from || '—'], ['Failed (30 days)', nFailed === null ? '—' : fmtNumber(nFailed)], ['Queued', nQueued === null ? '—' : fmtNumber(nQueued)]],
    href: '/portal/admin/email.html', linkText: 'Open email outbox',
  };
}

async function storageCheck() {
  if (!can('recordings.read') && !can('recordings.manage')) return null;
  const [st, failed, processing] = await Promise.all([safe(api.get('/recordings/storage')), total('/recordings', { status: 'failed' }), total('/recordings', { status: 'processing' })]);
  if (st.error) return { key: 'storage', title: 'Recordings storage', icon: 'video', rag: 'red', summary: `Status unavailable: ${st.error.message}`, rows: [] };
  const pct = st.quota_bytes ? (st.bytes / st.quota_bytes) * 100 : 0;
  const rag = pct >= 90 ? 'red' : pct >= 75 || (typeof failed === 'number' && failed > 0) ? 'amber' : 'green';
  const gb = (b) => `${(Number(b || 0) / 1024 ** 3).toFixed(2)} GB`;
  let summary = `${fmtPercent(pct, 1)} of the quota used.`;
  if (pct >= 90) summary = `Almost full: ${fmtPercent(pct, 1)} of the quota used — new uploads and captures will be refused soon.`;
  else if (pct >= 75) summary = `${fmtPercent(pct, 1)} of the quota used — plan a clean-up or raise the quota.`;
  if (typeof failed === 'number' && failed > 0) summary += ` ${failed} failed recording${failed === 1 ? '' : 's'}.`;
  return {
    key: 'storage', title: 'Recordings storage', icon: 'video', rag, summary, meter: pct,
    rows: [['Used', `${gb(st.bytes)} of ${gb(st.quota_bytes)}`], ['Free', gb(st.free_bytes)], ['Recordings', fmtNumber(st.count)],
      ['Failed', typeof failed === 'number' ? fmtNumber(failed) : '—'], ['Processing', typeof processing === 'number' ? fmtNumber(processing) : '—']],
    href: area('recordings'), linkText: 'Manage recordings',
  };
}

async function youtubeCheck() {
  if (!can('youtube.manage')) return null;
  const [st, failed] = await Promise.all([safe(api.get('/youtube/status')), can('recordings.read') || can('recordings.manage') ? total('/recordings', { youtube_status: 'failed' }) : Promise.resolve(null)]);
  if (st.error) return { key: 'youtube', title: 'YouTube', icon: 'play', rag: 'red', summary: `Status unavailable: ${st.error.message}`, rows: [], href: '/portal/admin/youtube.html', linkText: 'Open YouTube settings' };
  let rag = 'green';
  let summary = st.channel ? `Connected to “${st.channel.title}”.` : 'Connected.';
  if (!st.configured) { rag = 'grey'; summary = 'Not set up — publishing to YouTube is unavailable (optional).'; }
  else if (!st.connected) { rag = 'amber'; summary = 'OAuth client saved but no channel connected.'; }
  if (rag !== 'grey' && typeof failed === 'number' && failed > 0) { rag = rag === 'green' ? 'amber' : rag; summary += ` ${failed} failed upload${failed === 1 ? '' : 's'}.`; }
  return {
    key: 'youtube', title: 'YouTube', icon: 'play', rag, summary,
    rows: [['Configured', st.configured ? 'Yes' : 'No'], ['Channel', st.channel ? st.channel.title : '—'], ['Connected since', st.connected_at ? fmtDateTime(st.connected_at) : '—'],
      ['Upload queue', fmtNumber(st.queue ?? 0)], ['Failed uploads', typeof failed === 'number' ? fmtNumber(failed) : '—']],
    href: '/portal/admin/youtube.html', linkText: 'Open YouTube channel',
  };
}

async function aiCheck() {
  const st = await safe(api.get('/ai/status'));
  if (st.error) return { key: 'ai', title: 'AI study assistant', icon: 'sparkles', rag: st.error.status === 403 ? 'grey' : 'red', summary: st.error.status === 403 ? 'Not visible to you.' : `Status unavailable: ${st.error.message}`, rows: [] };
  let rag = 'green';
  let summary = 'Enabled and answering students.';
  if (!st.enabled) {
    if (st.reason === 'disabled_by_admin') { rag = 'grey'; summary = 'Turned off by an administrator.'; } else { rag = 'amber'; summary = 'Not configured — no API key on the server.'; }
  }
  return {
    key: 'ai', title: 'AI study assistant', icon: 'sparkles', rag, summary,
    rows: [['State', st.enabled ? 'Enabled' : titleCase(String(st.reason || 'off').replace(/_/g, ' '))], ...(st.model ? [['Model', st.model]] : [])],
    href: can('ai.manage') ? '/portal/admin/ai.html' : '', linkText: 'Open AI settings',
  };
}

function area(page) { return `/portal/admin/${page}.html`; }

function renderCard(c) {
  return html`<section class="card health-card" data-rag="${c.rag}" data-check="${c.key}" aria-labelledby="h-${c.key}">
    <div class="card__header"><h2 id="h-${c.key}">${icon(c.icon, 18)} ${c.title}</h2>${ragBadge(c.rag)}</div>
    <div class="card__body">
      <p class="health-card__summary">${c.summary}</p>
      ${c.meter !== undefined ? html`<div class="hbars__track" role="meter" aria-label="Storage used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(c.meter)}" style="margin-bottom:12px"><span class="hbars__fill" style="width:${Math.min(100, c.meter)}%"></span></div>` : ''}
      ${c.rows.length ? html`<dl class="kv">${c.rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>` : ''}
      ${c.href ? html`<div class="health-card__link"><a class="btn btn--ghost btn--sm" href="${c.href}">${c.linkText || 'Open'} ${icon('chevronRight', 14)}</a></div>` : ''}
    </div></section>`;
}

let timer = null;
let running = false;
async function run() {
  if (running) return;
  running = true;
  const btn = content.querySelector('#h-refresh');
  btn.disabled = true;
  try {
    const results = (await Promise.all([serverCheck(), emailCheck(), storageCheck(), youtubeCheck(), aiCheck()].map((p) => p.catch((err) => ({
      key: 'error', title: 'Check failed', icon: 'alert', rag: 'red', summary: (err && err.message) || 'Unexpected error', rows: [],
    }))))).filter(Boolean);
    const worst = results.reduce((w, r) => (RANK[r.rag] > RANK[w] ? r.rag : w), 'green');
    const attention = results.filter((r) => r.rag === 'amber' || r.rag === 'red');
    const now = new Date();
    overall.dataset.rag = worst;
    setHtml(overall, html`${ragBadge(worst, worst === 'green' ? 'All systems operational' : worst === 'amber' ? 'Degraded' : 'Outage')}
      <p class="health-overall__title">${worst === 'green' ? 'Everything is working.' : `${attention.length} check${attention.length === 1 ? ' needs' : 's need'} attention: ${attention.map((r) => r.title).join(', ')}.`}</p>
      <span class="health-overall__meta" id="h-checked">Last checked ${fmtTime(now)} IST${content.querySelector('#h-auto').checked ? ' · refreshes every minute' : ''}</span>`);
    setHtml(grid, html`${results.map(renderCard)}`);
  } finally {
    running = false;
    btn.disabled = false;
  }
}

function schedule() {
  clearInterval(timer);
  timer = content.querySelector('#h-auto').checked ? setInterval(() => { if (document.visibilityState === 'visible') run(); }, REFRESH_MS) : null;
}
content.querySelector('#h-refresh').addEventListener('click', run);
content.querySelector('#h-auto').addEventListener('change', () => { schedule(); run(); });
schedule();
run();
