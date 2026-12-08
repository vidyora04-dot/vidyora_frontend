// Super admin: email delivery — status (SMTP or dev outbox), send a test mail, browse the outbox (ARCHITECTURE §28.1/§28.3).
// Mail bodies are only ever rendered inside <iframe sandbox="" srcdoc> (no scripts, no same-origin) or as plain text.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, loadingState, inlineLoading, renderTable, renderPagination, fmtDateTime, fmtRelative,
  delegate, getQuery, setQuery, badge, openModal, withBusy, friendlyError, titleCase, errorState, normalizeDetails,
} from '../../core/ui.js';

const { user, content } = await bootPage({ area: 'admin', page: 'email', permission: 'settings.manage', title: 'Email' });

const KINDS = [
  { value: 'password_reset', label: 'Password reset' },
  { value: 'welcome', label: 'Welcome' },
  { value: 'enquiry_received', label: 'Enquiry received' },
  { value: 'password_changed', label: 'Password changed' },
  { value: 'test', label: 'Test' },
];
const kindLabel = (k) => KINDS.find((x) => x.value === k)?.label || titleCase(String(k || '').replace(/_/g, ' ')) || '—';
const STATUS = {
  sent: ['Sent', 'success'], queued: ['Queued', 'info'], failed: ['Failed', 'danger'], outbox: ['Outbox', 'navy'],
};
const statusBadge = (s) => { const [label, tone] = STATUS[s] || [titleCase(s || '—'), '']; return badge(label, tone); };

const q = getQuery();
const state = {
  kind: KINDS.some((k) => k.value === q.kind) ? q.kind : '',
  status: STATUS[q.status] ? q.status : '',
  page: Number(q.page) || 1, limit: 20,
};
let rowsById = new Map();
let status = null;

setHtml(content, html`${pageHeader('Email', 'How the portal sends email, a test sender, and a log of every mail sent in the last 30 days.')}
  <div class="yt-layout">
    <section class="card card--pad" id="em-status" aria-labelledby="em-status-title" aria-live="polite"></section>
    <section class="card card--pad" id="em-test" aria-labelledby="em-test-title"></section>
  </div>
  <section class="card card--pad em-guide" id="em-guide" aria-labelledby="em-guide-title"></section>
  <section class="card" aria-labelledby="em-outbox-title">
    <div class="card__header em-outbox-head"><h2 id="em-outbox-title" class="yt-h2">Outbox</h2>
      <div class="em-filters">
        <div class="field"><label for="em-kind">Kind</label>
          <select id="em-kind" class="select">
            <option value="">All kinds</option>
            ${KINDS.map((k) => html`<option value="${k.value}" ${k.value === state.kind ? html`selected` : ''}>${k.label}</option>`)}
          </select></div>
        <div class="field"><label for="em-filter-status">Status</label>
          <select id="em-filter-status" class="select">
            <option value="">All statuses</option>
            ${Object.entries(STATUS).map(([v, [label]]) => html`<option value="${v}" ${v === state.status ? html`selected` : ''}>${label}</option>`)}
          </select></div>
        <button type="button" class="btn btn--secondary" id="em-refresh">${icon('refresh', 16)} Refresh</button>
      </div></div>
    <div id="em-list" aria-live="polite"></div>
  </section>`);

const statusEl = content.querySelector('#em-status');
const testEl = content.querySelector('#em-test');
const guideEl = content.querySelector('#em-guide');
const listEl = content.querySelector('#em-list');

/* ---------- Status ---------- */
function renderStatus(s) {
  status = s || {};
  const smtp = status.mode === 'smtp';
  setHtml(statusEl, html`<h2 id="em-status-title" class="yt-h2">Delivery</h2>
    <p class="mb-0" id="em-mode" data-mode="${status.mode || ''}">
      ${smtp ? html`<span class="badge badge--success">SMTP — mails are sent</span>` : html`<span class="badge badge--warning">Outbox only — nothing is sent</span>`}</p>
    <dl class="em-dl">
      <div><dt>From</dt><dd class="mono" id="em-from">${status.from || '—'}</dd></div>
      ${smtp ? html`<div><dt>SMTP server</dt><dd class="mono" id="em-host">${status.host || '—'}</dd></div>` : ''}
    </dl>
    <p class="text-sm text-muted mb-0">${smtp
      ? 'Password resets, welcome mails, enquiry alerts and security notices go out through this server. Every mail is also recorded in the outbox below.'
      : html`No <code>SMTP_HOST</code> is set, so mails are only stored in the outbox below (development mode). Users will <strong>not</strong> receive password-reset or welcome mails until SMTP is configured.`}</p>`);
  renderGuide();
}

/* ---------- Test mail ---------- */
function renderTest() {
  setHtml(testEl, html`<h2 id="em-test-title" class="yt-h2">Send a test email</h2>
    <form class="form" id="em-test-form" novalidate>
      <div class="field" data-field="to">
        <label for="em-test-to">Send to<span class="req" aria-hidden="true">*</span></label>
        <input class="input" id="em-test-to" name="to" type="email" required maxlength="254" autocomplete="email" inputmode="email"
          value="${user.email || ''}" aria-describedby="em-test-help em-test-err">
        <span class="field__help" id="em-test-help">Up to 10 test mails per hour.</span>
        <span class="field__error" id="em-test-err"></span>
      </div>
      <div class="form-actions"><button type="submit" class="btn btn--primary" id="em-test-send">${icon('send', 16)} Send test email</button></div>
      <div id="em-test-result" role="status" aria-live="polite"></div>
    </form>`);
  const form = testEl.querySelector('#em-test-form');
  const input = form.elements.to;
  const err = form.querySelector('#em-test-err');
  const result = form.querySelector('#em-test-result');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    input.removeAttribute('aria-invalid');
    setHtml(result, '');
    const to = input.value.trim();
    if (!to || !input.checkValidity()) {
      err.textContent = to ? 'Enter a valid email address.' : 'Enter an email address.';
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    try {
      await withBusy(form.querySelector('[type="submit"]'), () => api.post('/email/test', { to }));
      const smtp = status && status.mode === 'smtp';
      setHtml(result, html`<div class="alert alert--success em-result">${icon('checkCircle', 18)}<div>${smtp
        ? html`Test email queued for <strong>${to}</strong>. It should arrive within a minute — check the outbox below for its status.`
        : html`Test email for <strong>${to}</strong> stored in the outbox (no SMTP configured, so it was not sent).`}</div></div>`);
      state.page = 1;
      loadList();
    } catch (ex) {
      const fieldMsg = normalizeDetails(ex && ex.details).find((d) => d.field === 'to')?.message;
      if (fieldMsg) { err.textContent = fieldMsg; input.setAttribute('aria-invalid', 'true'); input.focus(); }
      setHtml(result, html`<div class="alert alert--error em-result">${icon('alert', 18)}<div>${ex && ex.status === 429
        ? 'Too many test emails. You can send up to 10 per hour — please try again later.' : friendlyError(ex, 'The test email could not be sent.')}</div></div>`);
    }
  });
}

/* ---------- SMTP guide ---------- */
const ENV_SAMPLE = `SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=0
SMTP_USER=no-reply@vidyora.in
SMTP_PASS=your-smtp-password
MAIL_FROM="VIDYORA <no-reply@vidyora.in>"`;
function renderGuide() {
  const smtp = status && status.mode === 'smtp';
  setHtml(guideEl, html`<details class="em-details" ${smtp ? '' : html`open`}>
    <summary><h2 id="em-guide-title" class="yt-h2 em-summary">How to configure SMTP</h2></summary>
    <ol class="yt-steps">
      <li>Get SMTP credentials from your mail provider (Google Workspace, Zoho Mail, Amazon SES, Brevo, Mailgun…). Use a dedicated sender address such as <code>no-reply@your-domain</code>.</li>
      <li>On the server, open <code>backend/.env</code> and add:
        <pre class="em-env" tabindex="0" aria-label="Example SMTP settings for backend/.env"><code>${ENV_SAMPLE}</code></pre></li>
      <li>Port <code>587</code> uses STARTTLS (<code>SMTP_SECURE=0</code>); port <code>465</code> uses TLS from the start (<code>SMTP_SECURE=1</code>).</li>
      <li>Restart the backend. This page should then show <strong>SMTP — mails are sent</strong>; send a test email to confirm.</li>
      <li>Set your domain’s SPF and DKIM records as your provider describes, so mails don’t land in spam.</li>
    </ol>
    <p class="text-sm text-muted mb-0">The SMTP password is never shown here or written to the logs. Without <code>SMTP_HOST</code>, mails are kept in the outbox only.</p>
  </details>`);
}

/* ---------- Outbox ---------- */
function loadList() {
  setQuery({ kind: state.kind, status: state.status, page: state.page > 1 ? state.page : '' });
  return withStates(listEl, () => api.list('/email/outbox', { page: state.page, limit: state.limit, kind: state.kind || undefined, status: state.status || undefined }), ({ items, meta }) => {
    rowsById = new Map(items.map((r) => [String(r.id), r]));
    const columns = [
      { label: 'Time', render: (r) => html`<div class="nowrap">${fmtDateTime(r.created_at)}</div><div class="cell-sub">${fmtRelative(r.created_at)}</div>` },
      { label: 'To', render: (r) => html`<span class="em-to">${r.to_email || '—'}</span>` },
      { label: 'Subject', render: (r) => html`<span class="em-subject">${r.subject || '(no subject)'}</span>` },
      { label: 'Kind', render: (r) => badge(kindLabel(r.kind), r.kind === 'test' ? 'teal' : '') },
      { label: 'Status', render: (r) => html`${statusBadge(r.status)}${r.error ? html`<div class="cell-sub em-err">${r.error}</div>` : ''}` },
      { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (r) => html`<button type="button" class="btn btn--ghost btn--sm" data-view="${r.id}">${icon('eye', 15)} View<span class="sr-only"> email to ${r.to_email || ''}: ${r.subject || ''}</span></button>` },
    ];
    const smtp = status && status.mode === 'smtp';
    setHtml(listEl, html`${renderTable({ columns, rows: items, caption: 'Email outbox', compact: true,
      empty: { icon: 'mail', title: state.kind || state.status ? 'No matching emails' : 'No emails yet',
        text: state.kind || state.status ? 'Try another filter, or show all kinds and statuses.' : smtp ? 'Mails the portal sends will appear here.' : 'Send a test email, or use “Forgot password” on the login page — the mail will appear here instead of being sent.' } })}
      ${renderPagination(meta)}`);
  }, { skeleton: loadingState({ rows: 4 }) });
}

async function viewMail(id, trigger) {
  const summary = rowsById.get(String(id)) || {};
  const m = openModal({
    title: summary.subject || 'Email',
    description: `${kindLabel(summary.kind)} · to ${summary.to_email || '—'}`,
    size: 'lg',
    body: inlineLoading(4),
    footer: html`<button type="button" class="btn btn--secondary" data-close>Close</button>`,
  });
  try {
    const r = await api.get(`/email/outbox/${encodeURIComponent(id)}`);
    const hasHtml = typeof r.body_html === 'string' && r.body_html.trim() !== '';
    const hasText = typeof r.body_text === 'string' && r.body_text.trim() !== '';
    setHtml(m.body, html`<dl class="em-dl em-dl--meta">
        <div><dt>To</dt><dd>${r.to_email || '—'}</dd></div>
        <div><dt>Status</dt><dd>${statusBadge(r.status)}</dd></div>
        <div><dt>Created</dt><dd>${fmtDateTime(r.created_at)}</dd></div>
        ${r.sent_at ? html`<div><dt>Sent</dt><dd>${fmtDateTime(r.sent_at)}</dd></div>` : ''}
      </dl>
      ${r.error ? html`<div class="alert alert--error em-result" role="note">${icon('alert', 18)}<div><strong>Delivery error:</strong> ${r.error}</div></div>` : ''}
      ${r.redacted ? html`<div class="alert alert--info em-result" id="em-redacted">${icon('shield', 18)}<div>The body of this mail is hidden because it contains a one-time password-reset link. It is only shown on development servers.</div></div>`
        : !hasHtml && !hasText ? html`<p class="text-muted">This mail has no body.</p>`
        : html`${hasHtml ? html`<iframe class="em-frame" id="em-frame" sandbox="" referrerpolicy="no-referrer" title="Email body (HTML preview)" srcdoc="${r.body_html}"></iframe>` : ''}
          ${hasText ? (hasHtml
            ? html`<details class="em-details em-text"><summary>Plain-text version</summary><pre class="em-pre" tabindex="0">${r.body_text}</pre></details>`
            : html`<pre class="em-pre" id="em-text" tabindex="0" aria-label="Email body (plain text)">${r.body_text}</pre>`) : ''}`}`);
  } catch (err) {
    setHtml(m.body, errorState(err, { compact: true }));
    m.body.querySelector('[data-retry]')?.addEventListener('click', () => { m.close(); viewMail(id, trigger); }, { once: true });
  }
}

content.querySelector('#em-kind').addEventListener('change', (e) => { state.kind = e.target.value; state.page = 1; loadList(); });
content.querySelector('#em-filter-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; loadList(); });
content.querySelector('#em-refresh').addEventListener('click', (e) => withBusy(e.currentTarget, () => Promise.all([loadStatus(), loadList()])));
delegate(content, 'click', '[data-view]', (e, el) => viewMail(el.dataset.view, el));
delegate(listEl, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); loadList(); });

function loadStatus() {
  return withStates(statusEl, () => api.get('/email/status'), renderStatus, { skeleton: html`<h2 id="em-status-title" class="yt-h2">Delivery</h2>${inlineLoading(3)}`, compact: true });
}

renderTest();
renderGuide();
loadStatus();
loadList();
