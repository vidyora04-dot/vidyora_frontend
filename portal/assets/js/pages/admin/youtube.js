// Super admin: connect the institute's YouTube channel (OAuth), and watch the publish queue (ARCHITECTURE §24).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTable, toast, toastError, confirmDialog, fmtDateTime, fmtDate,
  bindCopy, getQuery, setQuery, safeUrl, pick, withBusy, formAlert, clearFormErrors, showFormError,
} from '../../core/ui.js';
import { youtubeCell, isActive, visiblePoller, recContext } from '../shared/recording-utils.js';

const { content } = await bootPage({ area: 'admin', page: 'youtube', permission: 'youtube.manage', title: 'YouTube channel' });

// Result of the OAuth round trip (?connected=1 / ?error=...), shown once, then the URL is cleaned.
const q = getQuery();
const oauthError = q.error ? String(q.error).slice(0, 300) : '';
if (q.connected === '1') toast('YouTube channel connected.');
if (q.connected !== undefined || q.error !== undefined) setQuery({});

setHtml(content, html`${pageHeader('YouTube channel', 'Connect the institute’s YouTube channel so admins can publish class recordings to it.')}
  ${oauthError ? html`<div class="alert alert--error rec-alert" role="alert" id="yt-oauth-error">${icon('alert', 18)}<div><strong>Connecting to YouTube failed.</strong> ${oauthError}</div></div>` : ''}
  <div class="yt-layout">
    <section class="card card--pad" id="yt-status" aria-labelledby="yt-status-title"></section>
    <section class="card card--pad" id="yt-config" aria-labelledby="yt-config-title"></section>
  </div>
  <section class="card card--pad yt-guide" aria-labelledby="yt-guide-title" id="yt-guide"></section>
  <section class="card" aria-labelledby="yt-queue-title">
    <div class="card__header"><h2 id="yt-queue-title" class="yt-h2">Publish queue</h2>
      <a class="btn btn--ghost btn--sm" href="/portal/admin/recordings.html">${icon('video', 15)} All recordings</a></div>
    <div id="yt-queue" aria-live="polite"></div>
  </section>`);

const statusEl = content.querySelector('#yt-status');
const configEl = content.querySelector('#yt-config');
const guideEl = content.querySelector('#yt-guide');
const queueEl = content.querySelector('#yt-queue');
bindCopy(content);

let status = {};
setHtml(configEl, html`<h2 id="yt-config-title" class="yt-h2">Google app details</h2>${loadingState({ rows: 2 })}`);

/* ---------- Status + channel ---------- */
function renderStatus(s) {
  status = s || {};
  const ch = status.channel || null;
  const thumb = ch ? safeUrl(ch.thumbnail_url) : '';
  const connectHref = apiUrl('/youtube/connect');
  setHtml(statusEl, html`<h2 id="yt-status-title" class="yt-h2">Connection</h2>
    <p class="mb-0" id="yt-state" data-configured="${status.configured ? '1' : '0'}" data-connected="${status.connected ? '1' : '0'}">
      ${status.connected ? html`<span class="badge badge--success">Connected</span>`
        : status.configured ? html`<span class="badge badge--warning">Not connected</span>` : html`<span class="badge">Not set up</span>`}
    </p>
    ${status.connected && ch ? html`<div class="yt-channel" id="yt-channel">
      ${thumb && thumb.startsWith('https://') ? html`<img class="yt-channel__img" src="${thumb}" alt="" width="56" height="56" referrerpolicy="no-referrer" loading="lazy">` : html`<span class="yt-channel__img yt-channel__img--empty" aria-hidden="true">${icon('video', 24)}</span>`}
      <div class="yt-channel__meta">
        <div class="list__title" id="yt-channel-title">${ch.title || 'YouTube channel'}</div>
        <div class="text-xs text-muted mono" id="yt-channel-id">${ch.id || ''}</div>
        ${status.connected_at ? html`<div class="text-xs text-muted">Connected ${fmtDateTime(status.connected_at)}</div>` : ''}
      </div>
    </div>` : html`<p class="text-sm text-muted">${status.configured
      ? 'The app details are saved. Click Connect and sign in with the Google account that owns the channel.'
      : 'Follow the steps below, save the client ID and secret, then connect.'}</p>`}
    <div class="btn-group yt-actions">
      ${status.configured ? html`<a class="btn ${status.connected ? 'btn--secondary' : 'btn--primary'}" href="${connectHref}" id="yt-connect">${icon('link', 16)} ${status.connected ? 'Reconnect' : 'Connect YouTube channel'}</a>`
        : html`<button type="button" class="btn btn--primary" id="yt-connect" disabled title="Save the client ID and secret first">${icon('link', 16)} Connect YouTube channel</button>`}
      ${status.connected ? html`<button type="button" class="btn btn--danger-ghost" id="yt-disconnect">${icon('power', 16)} Disconnect</button>` : ''}
    </div>`);
  statusEl.querySelector('#yt-disconnect')?.addEventListener('click', disconnect);
  renderConfig();
  renderGuide();
}

async function disconnect(e) {
  const ok = await confirmDialog({
    title: 'Disconnect YouTube?',
    message: 'Access to the channel is revoked. Videos already on YouTube stay there, but new recordings can’t be published until you connect again.',
    confirmText: 'Disconnect', danger: true,
  });
  if (!ok) return;
  try {
    await withBusy(e.target.closest('button'), () => api.post('/youtube/disconnect'));
    toast('YouTube channel disconnected.');
    loadStatus();
  } catch (err) { toastError(err); }
}

/* ---------- Config form (secret is write-only) ---------- */
function renderConfig() {
  // The client ID is not a secret (the API returns it) and is required on every save; the secret is write-only.
  const hasSecret = !!(status.has_client_secret ?? status.configured);
  const savedId = typeof status.client_id === 'string' ? status.client_id : '';
  setHtml(configEl, html`<h2 id="yt-config-title" class="yt-h2">Google app details</h2>
    <form class="form" id="yt-config-form" novalidate autocomplete="off">
      ${formAlert()}
      <div class="field" data-field="client_id">
        <label for="yt-client-id">Client ID<span class="req" aria-hidden="true">*</span></label>
        <input class="input" id="yt-client-id" name="client_id" type="text" minlength="10" maxlength="200" spellcheck="false" autocomplete="off" required
          value="${savedId}" placeholder="1234567890-abc.apps.googleusercontent.com" aria-describedby="yt-client-id-help yt-client-id-err">
        <span class="field__help" id="yt-client-id-help">${status.connected ? 'Changing the client ID disconnects the channel; you will need to connect again.' : 'Ends with .apps.googleusercontent.com'}</span>
        <span class="field__error" id="yt-client-id-err" aria-live="polite"></span>
      </div>
      <div class="field" data-field="client_secret">
        <label for="yt-client-secret">Client secret${hasSecret ? '' : html`<span class="req" aria-hidden="true">*</span>`}</label>
        <input class="input" id="yt-client-secret" name="client_secret" type="password" maxlength="200" spellcheck="false" autocomplete="new-password"
          placeholder="${hasSecret ? '•••• saved' : 'GOCSPX-…'}" aria-describedby="yt-client-secret-help yt-client-secret-err" ${hasSecret ? '' : html`required`}>
        <span class="field__help" id="yt-client-secret-help">${hasSecret ? 'Leave empty to keep the saved secret. It is stored encrypted and never shown again.' : 'Stored encrypted. It is never shown again after saving.'}</span>
        <span class="field__error" id="yt-client-secret-err" aria-live="polite"></span>
      </div>
      <div class="form-actions"><button type="submit" class="btn btn--primary" id="yt-config-save">${icon('save', 16)} Save</button></div>
    </form>`);
  const form = configEl.querySelector('#yt-config-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormErrors(form);
    const cid = form.elements.client_id.value.trim();
    const sec = form.elements.client_secret.value.trim();
    const problems = [];
    if (cid.length < 10) problems.push(['client_id', 'yt-client-id-err', cid ? 'This does not look like a client ID.' : 'Enter the client ID.']);
    if (!sec && !hasSecret) problems.push(['client_secret', 'yt-client-secret-err', 'Enter the client secret.']);
    if (problems.length) {
      problems.forEach(([k, errId, msg]) => { form.querySelector(`#${errId}`).textContent = msg; form.elements[k].setAttribute('aria-invalid', 'true'); });
      form.querySelector('[aria-invalid="true"]').focus();
      return;
    }
    if (status.connected && savedId && cid !== savedId) {
      const ok = await confirmDialog({ title: 'Change the client ID?', message: 'The YouTube channel will be disconnected and you will need to connect it again.', confirmText: 'Change and disconnect', danger: true });
      if (!ok) return;
    }
    const body = { client_id: cid };
    if (sec) body.client_secret = sec; // empty secret = keep the saved one
    try {
      await withBusy(form.querySelector('[type="submit"]'), () => api.put('/youtube/config', body));
      form.elements.client_secret.value = '';
      toast('Google app details saved.');
      loadStatus();
    } catch (err) { showFormError(form, err); }
  });
}

/* ---------- Setup guide ---------- */
function renderGuide() {
  const redirect = status.redirect_uri || `${window.location.origin}/api/v1/youtube/callback`;
  setHtml(guideEl, html`<h2 id="yt-guide-title" class="yt-h2">How to set it up</h2>
    <ol class="yt-steps">
      <li>Open the <a href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">Google Cloud Console<span class="sr-only"> (opens in new tab)</span></a> with the Google account that owns (or manages) the YouTube channel, and create a project, e.g. “VIDYORA”.</li>
      <li>Go to <strong>APIs &amp; Services → Library</strong>, search for <strong>YouTube Data API v3</strong> and click <strong>Enable</strong>.</li>
      <li>Go to <strong>OAuth consent screen</strong>. Choose <strong>External</strong>, enter the app name and support email, and add yourself as a test user (or publish the app).</li>
      <li>Go to <strong>Credentials → Create credentials → OAuth client ID</strong> and choose <strong>Web application</strong>.</li>
      <li>Under <strong>Authorised redirect URIs</strong>, add exactly this address:
        <div class="secret yt-redirect"><code id="yt-redirect-uri">${redirect}</code>
          <button type="button" class="btn btn--secondary btn--sm" data-copy="${redirect}" data-copy-msg="Redirect URI copied." id="yt-copy-redirect">${icon('copy', 15)} Copy</button></div></li>
      <li>Copy the <strong>Client ID</strong> and <strong>Client secret</strong> that Google shows, paste them into <em>Google app details</em> above and click <strong>Save</strong>.</li>
      <li>Click <strong>Connect YouTube channel</strong>, sign in with the channel’s Google account and allow access. You come back here when it is done.</li>
    </ol>
    <p class="text-sm text-muted mb-0">VIDYORA only asks for permission to upload videos and read the channel name. Videos are uploaded as <strong>private</strong> unless you choose otherwise when publishing.</p>`);
}

function loadStatus() {
  return withStates(statusEl, () => api.get('/youtube/status'), renderStatus, { skeleton: loadingState({ rows: 2 }) });
}

/* ---------- Publish queue ---------- */
let poller = null;
let queueSeq = 0;
async function fetchQueue() {
  // Only recordings that have a YouTube status (server-side filter), newest 100 of each.
  const lists = await Promise.all(['queued', 'uploading', 'published', 'failed'].map((youtube_status) => api.list('/recordings', { youtube_status, limit: 100 })));
  const items = lists.flatMap((l) => l.items);
  return items.filter((r) => ['queued', 'uploading', 'published', 'failed'].includes(r.youtube_status))
    .sort((a, b) => new Date(pick(b, 'youtube_published_at', 'updated_at', 'created_at') || 0) - new Date(pick(a, 'youtube_published_at', 'updated_at', 'created_at') || 0));
}
function renderQueue(items) {
  const columns = [
    { label: 'Recording', render: (r) => html`<div class="rec-cell"><div class="cell-title"><a href="/portal/recording.html?id=${encodeURIComponent(r.id)}">${r.title || 'Untitled recording'}</a></div>
      ${recContext(r).length ? html`<div class="cell-sub">${recContext(r).join(' · ')}</div>` : ''}</div>` },
    { label: 'Privacy', render: (r) => (r.youtube_privacy ? html`<span class="badge badge--plain">${{ private: 'Private', unlisted: 'Unlisted', public: 'Public' }[r.youtube_privacy] || r.youtube_privacy}</span>` : '—') },
    { label: 'YouTube', render: (r) => youtubeCell(r) },
    { label: 'Published', render: (r) => html`<span class="nowrap">${r.youtube_published_at ? fmtDate(r.youtube_published_at) : '—'}</span>` },
  ];
  setHtml(queueEl, renderTable({ columns, rows: items, caption: 'YouTube publish queue',
    empty: { icon: 'send', title: 'Nothing published yet', text: 'Use “Publish to YouTube” on a ready recording.' } }));
  if (poller) { poller.stop(); poller = null; }
  if (items.some(isActive)) {
    poller = visiblePoller(async () => {
      const seq = queueSeq;
      const next = await fetchQueue();
      if (seq === queueSeq) renderQueue(next);
    }, 5000);
  }
}
function loadQueue() {
  queueSeq += 1;
  return withStates(queueEl, fetchQueue, renderQueue, { skeleton: loadingState({ rows: 3 }) });
}
window.addEventListener('pagehide', () => { if (poller) poller.stop(); });

renderGuide();
loadStatus();
loadQueue();

