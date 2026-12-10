// Super admin: meeting provider integrations — Zoom, Google Meet, Microsoft Teams (ARCHITECTURE §38.8).
// One card per provider (#int-zoom, #int-google_meet, #int-teams, data-connected="1|0"): status, write-only
// credentials form, Save / Test connection / Connect (Google) / Disconnect, copyable URLs and a setup guide.
// Plus a "Recordings" card (auto import + auto YouTube privacy). Secrets are never rendered (only "•••• saved").
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, toast, toastError, confirmDialog, fmtDateTime, fmtNumber,
  bindCopy, getQuery, setQuery, withBusy, formAlert, renderField, bindForm, friendlyError, badge,
} from '../../core/ui.js';

const { content } = await bootPage({ area: 'admin', page: 'integrations', permission: 'settings.manage', title: 'Meeting integrations' });

const PROVIDERS = ['zoom', 'google_meet', 'teams'];
const NAMES = { zoom: 'Zoom', google_meet: 'Google Meet', teams: 'Microsoft Teams' };
// Identity fields: changing one disconnects the provider (§38.3).
const IDENTITY = { zoom: ['account_id', 'client_id'], google_meet: ['client_id'], teams: ['tenant_id', 'client_id'] };

const OAUTH_ERRORS = {
  invalid_state: 'The sign-in link expired or was already used. Click “Connect with Google” again.',
  access_denied: 'Access was not allowed on the Google screen. Click “Connect with Google” again and choose Allow.',
  google_error: 'Google reported an error during sign-in. Please try again.',
  missing_code: 'Google did not send a sign-in code back. Please try again.',
  no_refresh_token: 'Google did not give long-term access. Remove VIDYORA under “Third-party access” in the Google account, then connect again.',
  token_exchange_failed: 'Google refused the sign-in code. Check that the client ID and client secret are correct, save them, then connect again.',
  forbidden: 'Only a super admin can connect Google Meet.',
};

// Result of the Google OAuth round trip (?connected=google_meet / ?error=…), shown once, then the URL is cleaned.
const q = getQuery();
const oauthError = q.error ? (OAUTH_ERRORS[q.error] || String(q.error).slice(0, 300)) : '';
if (q.connected === 'google_meet') toast('Google Meet connected.');
if (q.connected !== undefined || q.error !== undefined) setQuery({});

setHtml(content, html`${pageHeader('Meeting integrations', 'Run classes on Zoom, Google Meet or Microsoft Teams. VIDYORA creates the meetings for you and brings the recordings back after class.')}
  ${oauthError ? html`<div class="alert alert--error rec-alert" role="alert" id="int-oauth-error">${icon('alert', 18)}<div><strong>Connecting Google Meet failed.</strong> ${oauthError}</div></div>` : ''}
  <div class="int-grid" id="int-grid"></div>
  <section class="card card--pad" id="int-settings" aria-labelledby="int-settings-title" hidden></section>`);

bindCopy(content);

let data = { providers: [], settings: {}, google_redirect_uri: '', zoom_webhook_url: '' };
const cardOf = (p) => content.querySelector(`#int-${p}`);
const statusOf = (p) => (data.providers || []).find((s) => s.provider === p) || { provider: p };

/* ---------- Status ---------- */
function stateBadge(s) {
  if (s.connected) return html`<span class="badge badge--success" data-int-state="connected">Connected</span>`;
  if (s.configured) return html`<span class="badge badge--warning" data-int-state="not_connected">Not connected</span>`;
  return html`<span class="badge" data-int-state="not_set_up">Not set up</span>`;
}

function statusBlock(p, s) {
  const st = s.stats || null;
  const testText = s.last_test_at
    ? html`${s.last_test_ok ? badge('OK', 'success') : badge('Failed', 'danger')} <span class="nowrap">${fmtDateTime(s.last_test_at)}</span>`
    : html`<span class="text-muted">Not tested yet</span>`;
  return html`<div class="int-card__head"><h2 id="int-${p}-title" class="yt-h2">${NAMES[p]}</h2>${stateBadge(s)}</div>
    <dl class="em-dl int-dl">
      <div><dt>Account</dt><dd id="int-${p}-account">${s.connected_account || html`<span class="text-muted">—</span>`}${s.connected_at ? html`<span class="text-xs text-muted"> · since ${fmtDateTime(s.connected_at)}</span>` : ''}</dd></div>
      <div><dt>Last test</dt><dd id="int-${p}-last-test">${testText}</dd></div>
      ${s.last_error ? html`<div><dt>Last error</dt><dd class="text-danger int-err" id="int-${p}-last-error">${s.last_error}</dd></div>` : ''}
      ${st ? html`<div><dt>Meetings</dt><dd>${fmtNumber(st.meetings_active || 0)} active · ${fmtNumber(st.meetings_pending || 0)} being created · ${fmtNumber(st.meetings_failed || 0)} failed</dd></div>
        <div><dt>Recordings</dt><dd>${fmtNumber(st.imported || 0)} imported · ${fmtNumber(st.imports_waiting || 0)} waiting · ${fmtNumber(st.imports_failed || 0)} failed</dd></div>` : ''}
    </dl>`;
}

/* ---------- Credentials form ---------- */
function fieldsFor(p, s) {
  const hasSecret = !!s.has_client_secret;
  const secret = (name, label, has, { required = true, help = '' } = {}) => ({
    id: `int-${p}-${name}`, name, label, type: 'password', maxlength: 500, autocomplete: 'new-password', full: true,
    required: required && !has, placeholder: has ? '•••• saved' : '',
    help: has ? `Leave empty to keep the saved value. ${help}`.trim() : `Stored encrypted and never shown again. ${help}`.trim(),
  });
  const text = (name, label, value, extra = {}) => ({ id: `int-${p}-${name}`, name, label, value: value || '', required: true, maxlength: 200, autocomplete: 'off', full: true, ...extra });
  if (p === 'zoom') {
    return [
      text('account_id', 'Account ID', s.account_id),
      text('client_id', 'Client ID', s.client_id),
      secret('client_secret', 'Client secret', hasSecret),
      text('host_user', 'Host user (email)', s.host_user, { type: 'email', maxlength: 254, placeholder: 'classes@your-school.in', help: 'Email of the licensed Zoom user that hosts the meetings.' }),
      secret('webhook_secret', 'Webhook secret token (optional)', !!s.has_webhook_secret, { required: false, help: 'Recordings arrive faster with it.' }),
    ];
  }
  if (p === 'google_meet') {
    return [
      text('client_id', 'Client ID', s.client_id, { placeholder: '1234567890-abc.apps.googleusercontent.com' }),
      secret('client_secret', 'Client secret', hasSecret),
    ];
  }
  return [
    text('tenant_id', 'Directory (tenant) ID', s.tenant_id),
    text('client_id', 'Application (client) ID', s.client_id),
    secret('client_secret', 'Client secret value', hasSecret),
    text('organizer', 'Organizer (Object ID or user name)', s.organizer, { maxlength: 320, help: 'The Teams user who owns the meetings: Object ID from Entra → Users (or their sign-in name).' }),
  ];
}

function urlBox(id, label, value, msg) {
  if (!value) return '';
  return html`<div class="int-url"><div class="text-xs text-muted">${label}</div>
    <div class="secret yt-redirect"><code id="${id}">${value}</code>
      <button type="button" class="btn btn--secondary btn--sm" data-copy="${value}" data-copy-msg="${msg}" aria-label="Copy ${label}">${icon('copy', 15)} Copy</button></div></div>`;
}

function renderCard(p) {
  const s = statusOf(p);
  const card = cardOf(p);
  card.dataset.connected = s.connected ? '1' : '0';
  card.dataset.configured = s.configured ? '1' : '0';
  const canConnect = !!(s.client_id && s.has_client_secret);
  const fields = fieldsFor(p, s);
  setHtml(card, html`<div id="int-${p}-status">${statusBlock(p, s)}</div>
    ${p === 'google_meet' ? urlBox('int-google-redirect', 'Authorised redirect URI (paste into Google Cloud)', data.google_redirect_uri, 'Redirect URI copied.') : ''}
    ${p === 'zoom' ? urlBox('int-zoom-webhook', 'Event notification URL (paste into Zoom)', data.zoom_webhook_url, 'Webhook URL copied.') : ''}
    <form class="form int-form" id="int-${p}-form" novalidate autocomplete="off" aria-label="${NAMES[p]} credentials">
      ${formAlert()}
      ${fields.map(renderField)}
      ${p === 'zoom' && s.has_webhook_secret ? html`<label class="check"><input type="checkbox" name="remove_webhook_secret" id="int-zoom-remove-webhook"> <span>Remove the saved webhook secret</span></label>` : ''}
      <div class="btn-group int-actions">
        <button type="submit" class="btn btn--primary" id="int-${p}-save">${icon('save', 16)} Save</button>
        <button type="button" class="btn btn--secondary" id="int-${p}-test" data-int-test="${p}" ${s.configured ? '' : html`disabled title="Save the details first"`}>${icon('activity', 16)} Test connection</button>
        ${p === 'google_meet' ? (canConnect
          ? html`<a class="btn ${s.connected ? 'btn--ghost' : 'btn--primary'}" id="int-google_meet-connect" href="${apiUrl('/integrations/google_meet/connect')}">${icon('link', 16)} ${s.connected ? 'Reconnect' : 'Connect with Google'}</a>`
          : html`<button type="button" class="btn btn--ghost" id="int-google_meet-connect" disabled title="Save the client ID and secret first">${icon('link', 16)} Connect with Google</button>`) : ''}
        ${s.configured || s.connected ? html`<button type="button" class="btn btn--danger-ghost" id="int-${p}-disconnect" data-int-disconnect="${p}">${icon('power', 16)} Disconnect</button>` : ''}
      </div>
    </form>
    <div id="int-${p}-result" class="int-result" role="status" aria-live="polite"></div>
    <details class="em-details int-guide" id="int-${p}-guide" ${s.configured ? '' : html`open`}>
      <summary class="em-summary"><strong>How to set up ${NAMES[p]}</strong></summary>
      ${guide(p)}
    </details>`);

  const form = card.querySelector('form');
  bindForm(form, {
    fields,
    onSubmit: async (values) => {
      // Changing an account / tenant / client ID disconnects (tokens dropped) — ask first.
      const changed = IDENTITY[p].filter((k) => s[k] && values[k] !== undefined && String(values[k]) !== String(s[k]));
      if (s.connected && changed.length) {
        const ok = await confirmDialog({ title: `Change the ${NAMES[p]} app?`, message: `${NAMES[p]} will be disconnected and you will need to test or connect it again.`, confirmText: 'Change and disconnect', danger: true });
        if (!ok) return;
      }
      const body = { ...values };
      if (p === 'zoom' && form.elements.remove_webhook_secret?.checked) body.webhook_secret = null;
      await api.put(`/integrations/${p}/config`, body);
      toast(`${NAMES[p]} details saved.`);
      await reloadProvider(p);
      const res = cardOf(p).querySelector(`#int-${p}-result`);
      if (res) setHtml(res, html`<p class="text-sm text-muted mb-0">Saved. ${p === 'google_meet' ? 'Now click “Connect with Google”.' : 'Now click “Test connection”.'}</p>`);
    },
  });
}

async function reloadProvider(p) {
  const s = await api.get(`/integrations/${p}`);
  data.providers = [...(data.providers || []).filter((x) => x.provider !== p), s];
  renderCard(p);
  return s;
}

/* ---------- Test / disconnect (delegated) ---------- */
content.addEventListener('click', async (e) => {
  const testBtn = e.target.closest('[data-int-test]');
  if (testBtn && !testBtn.disabled) {
    const p = testBtn.dataset.intTest;
    const result = cardOf(p).querySelector(`#int-${p}-result`);
    setHtml(result, '');
    try {
      const r = await withBusy(testBtn, () => api.post(`/integrations/${p}/test`, {}));
      if (r && r.provider) data.providers = [...data.providers.filter((x) => x.provider !== p), r.provider];
      const msg = r && r.ok
        ? html`<div class="alert alert--success em-result" data-test-ok="1">${icon('checkCircle', 18)}<div><strong>Connection works.</strong> ${r.message || ''}</div></div>`
        : html`<div class="alert alert--error em-result" data-test-ok="0">${icon('alert', 18)}<div><strong>The test failed.</strong> ${(r && r.message) || ''}</div></div>`;
      // The connected state changes the badge and buttons (e.g. Disconnect) — re-render the card, then show the result.
      if (r && r.provider) renderCard(p);
      setHtml(cardOf(p).querySelector(`#int-${p}-result`), msg);
    } catch (err) {
      if (err && err.status === 401) return;
      setHtml(result, html`<div class="alert alert--error em-result" data-test-ok="0">${icon('alert', 18)}<div><strong>The test could not run.</strong> ${friendlyError(err)}</div></div>`);
    }
    return;
  }
  const discBtn = e.target.closest('[data-int-disconnect]');
  if (discBtn && !discBtn.disabled) {
    const p = discBtn.dataset.intDisconnect;
    const ok = await confirmDialog({
      title: `Disconnect ${NAMES[p]}?`,
      message: p === 'google_meet'
        ? 'VIDYORA’s access to the Google account is removed. Meetings already created stay in Google Calendar, but new classes can’t use Google Meet until you connect again.'
        : `The saved secret is removed. Meetings already created stay in ${NAMES[p]}, but new classes can’t use ${NAMES[p]} until you enter the secret again.`,
      confirmText: 'Disconnect', danger: true,
    });
    if (!ok) return;
    try {
      await withBusy(discBtn, () => api.post(`/integrations/${p}/disconnect`, {}));
      toast(`${NAMES[p]} disconnected.`);
      await reloadProvider(p);
    } catch (err) { toastError(err); }
  }
});

/* ---------- Setup guides (simple English, exact console steps) ---------- */
const ext = (href, label) => html`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}<span class="sr-only"> (opens in new tab)</span></a>`;

function guide(p) {
  if (p === 'zoom') {
    return html`<ol class="yt-steps">
      <li>Open the ${ext('https://marketplace.zoom.us/', 'Zoom App Marketplace')} and sign in as a Zoom <strong>admin</strong>.</li>
      <li>Click <strong>Develop → Build App</strong>. Choose <strong>Server-to-Server OAuth app</strong> and give it a name, e.g. “VIDYORA”.</li>
      <li>On <strong>App Credentials</strong>, copy the <strong>Account ID</strong>, <strong>Client ID</strong> and <strong>Client secret</strong> into the form above.</li>
      <li>On <strong>Scopes</strong>, click <strong>Add Scopes</strong> and add: <code>meeting:read:admin</code>, <code>meeting:write:admin</code>, <code>recording:read:admin</code>, <code>report:read:admin</code>.</li>
      <li>On <strong>Feature</strong>, turn on <strong>Event Subscriptions</strong>, click <strong>Add Event Subscription</strong> and paste the <strong>Event notification URL</strong> shown above.</li>
      <li>Click <strong>Add Events</strong> and choose <strong>Recording → All Recordings have completed</strong> (<code>recording.completed</code>). Save.</li>
      <li>Copy the <strong>Secret Token</strong> from the same page into <em>Webhook secret token</em> above.</li>
      <li>Go to <strong>Activation</strong> and click <strong>Activate your app</strong>.</li>
      <li>In <em>Host user</em>, enter the email of a <strong>licensed</strong> Zoom user. All class meetings are created under this user.</li>
      <li>Click <strong>Save</strong>, then <strong>Test connection</strong>. When it says “Connected”, teachers can choose Zoom for a class.</li>
    </ol>
    <p class="text-sm text-muted mb-0">Cloud recording needs a <strong>paid</strong> Zoom plan (Pro or higher). One licensed user can host one meeting at a time — add more licences for classes at the same time.</p>`;
  }
  if (p === 'google_meet') {
    return html`<ol class="yt-steps">
      <li>Open the ${ext('https://console.cloud.google.com/', 'Google Cloud Console')} with your Google Workspace admin account and create a project, e.g. “VIDYORA”.</li>
      <li>Go to <strong>APIs &amp; Services → Library</strong> and click <strong>Enable</strong> for each of: <strong>Google Calendar API</strong>, <strong>Google Drive API</strong>, <strong>Google Meet REST API</strong>.</li>
      <li>Go to <strong>OAuth consent screen</strong>. Choose <strong>Internal</strong> (for a Workspace organisation), enter the app name and support email, and save.</li>
      <li>Go to <strong>Credentials → Create credentials → OAuth client ID</strong> and choose <strong>Web application</strong>.</li>
      <li>Under <strong>Authorised redirect URIs</strong>, add exactly the <strong>redirect URI</strong> shown above.</li>
      <li>Copy the <strong>Client ID</strong> and <strong>Client secret</strong> into the form above and click <strong>Save</strong>.</li>
      <li>Click <strong>Connect with Google</strong> and sign in with the Workspace account that will <strong>own the meetings</strong>. Allow access. You come back here when it is done.</li>
    </ol>
    <p class="text-sm text-muted mb-0">Meet recording needs a Workspace edition with recording (for example Business Standard or higher, or Education Plus). Students outside your domain may have to “ask to join”.</p>`;
  }
  return html`<ol class="yt-steps">
    <li>Open the ${ext('https://entra.microsoft.com/', 'Microsoft Entra admin center')} as an admin. Go to <strong>App registrations → New registration</strong>, give it a name, e.g. “VIDYORA”, and click <strong>Register</strong>.</li>
    <li>On the app’s <strong>Overview</strong>, copy the <strong>Directory (tenant) ID</strong> and the <strong>Application (client) ID</strong> into the form above.</li>
    <li>Go to <strong>Certificates &amp; secrets → New client secret</strong>. Copy the secret’s <strong>Value</strong> (not the Secret ID) into <em>Client secret value</em>.</li>
    <li>Go to <strong>API permissions → Add a permission → Microsoft Graph → Application permissions</strong> and add: <code>OnlineMeetings.ReadWrite.All</code>, <code>OnlineMeetingRecording.Read.All</code>, <code>OnlineMeetingArtifact.Read.All</code>. Then click <strong>Grant admin consent</strong>.</li>
    <li>Open <strong>Teams PowerShell</strong> as a Teams admin and run (put your Application (client) ID and the organizer’s sign-in name in place of the &lt;…&gt; parts):
      <pre class="em-env" tabindex="0">New-CsApplicationAccessPolicy -Identity Vidyora-Meetings -AppIds &lt;client id&gt;
Grant-CsApplicationAccessPolicy -PolicyName Vidyora-Meetings -Identity &lt;organizer UPN&gt;</pre></li>
    <li>In <em>Organizer</em>, enter the <strong>Object ID</strong> of the user who will own the meetings (Entra → <strong>Users</strong> → the user → Object ID).</li>
    <li>Click <strong>Save</strong>, then <strong>Test connection</strong>. The policy can take up to 30 minutes to start working.</li>
  </ol>
  <p class="text-sm text-muted mb-0">Needs Microsoft 365 with Teams. Recording must be allowed by the organizer’s meeting policy.</p>`;
}

/* ---------- Recordings settings ---------- */
function renderSettings() {
  const el = content.querySelector('#int-settings');
  const st = data.settings || {};
  el.hidden = false;
  setHtml(el, html`<h2 id="int-settings-title" class="yt-h2">Recordings</h2>
    <form class="form" id="int-settings-form" novalidate>
      ${formAlert()}
      ${renderField({ id: 'int-auto-import', name: 'auto_import_recordings', type: 'checkbox', value: st.auto_import_recordings !== false, label: 'Bring cloud recordings into VIDYORA automatically after class',
        help: 'Students in the batch can watch them on the Recordings page. You can still upload a recording by hand.' })}
      ${renderField({ id: 'int-auto-youtube', name: 'auto_youtube_privacy', type: 'select', label: 'Also publish imported recordings to YouTube', value: st.auto_youtube_privacy || 'off',
        options: [{ value: 'off', label: 'No (default)' }, { value: 'private', label: 'Yes, as private videos' }, { value: 'unlisted', label: 'Yes, as unlisted videos' }],
        help: 'Only works when the YouTube channel is connected. Videos are never made public automatically.' })}
      <div class="form-actions"><button type="submit" class="btn btn--primary" id="int-settings-save">${icon('save', 16)} Save</button></div>
    </form>`);
  const form = el.querySelector('form');
  bindForm(form, {
    fields: [{ name: 'auto_import_recordings', type: 'checkbox' }, { name: 'auto_youtube_privacy', type: 'select' }],
    onSubmit: async (v) => {
      const res = await api.put('/integrations/settings', { auto_import_recordings: !!v.auto_import_recordings, auto_youtube_privacy: v.auto_youtube_privacy || 'off' });
      if (res && typeof res === 'object' && 'auto_import_recordings' in res) data.settings = res;
      else data.settings = { auto_import_recordings: !!v.auto_import_recordings, auto_youtube_privacy: v.auto_youtube_privacy || 'off' };
      toast('Recording settings saved.');
    },
  });
}

/* ---------- Load ---------- */
function load() {
  return withStates(content.querySelector('#int-grid'), () => api.get('/integrations'), (d) => {
    data = { providers: [], settings: {}, ...(d || {}) };
    setHtml(content.querySelector('#int-grid'), html`${PROVIDERS.map((p) => html`<section class="card card--pad int-card" id="int-${p}" data-provider="${p}" data-connected="0" aria-labelledby="int-${p}-title"></section>`)}`);
    PROVIDERS.forEach(renderCard);
    renderSettings();
  }, { skeleton: loadingState({ rows: 3 }) });
}
load().catch((err) => toastError(err));
