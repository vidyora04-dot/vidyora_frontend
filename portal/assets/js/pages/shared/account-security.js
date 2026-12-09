// Profile → Security (§35): two-step verification status / enable / disable / new recovery codes, and the
// caller's active sessions (this device badge, revoke one, sign out all other sessions).
import { api, ApiError } from '../../core/api.js';
import {
  html, setHtml, icon, withStates, inlineLoading, renderTable, openModal, formDialog, confirmDialog, withBusy, toast,
  toastError, fmtDateTime, fmtRelative, badge, delegate,
} from '../../core/ui.js';
import {
  enrollFlow, recoveryCodesView, wireRecoveryCodes, codeFieldDef, recoveryFieldDef, digitsOnly, explain2faError,
} from './twofactor.js';

const METHOD_LABELS = {
  password: 'Password',
  'password+totp': 'Password + authenticator',
  'password+recovery': 'Password + recovery code',
  register: 'New account',
};

/** Render both cards into `root` (an empty element) for the signed-in user `me`. */
export function mountAccountSecurity(root, me) {
  setHtml(root, html`
    <section class="card" aria-labelledby="sec2fa-h" id="sec-2fa-card">
      <div class="card__header"><h2 id="sec2fa-h">${icon('shield', 18)} Two-step verification</h2></div>
      <div class="card__body" id="sec-2fa" aria-live="polite">${inlineLoading(3)}</div>
    </section>
    <section class="card" aria-labelledby="sess-h" id="sec-sessions-card">
      <div class="card__header row row--between">
        <h2 id="sess-h">${icon('smartphone', 18)} Where you’re signed in</h2>
        <button type="button" class="btn btn--secondary btn--sm" data-revoke-others hidden>${icon('logout', 15)} Sign out all other sessions</button>
      </div>
      <div class="card__body" id="sec-sessions"></div>
    </section>`);

  const box2fa = root.querySelector('#sec-2fa');
  const boxSess = root.querySelector('#sec-sessions');
  const othersBtn = root.querySelector('[data-revoke-others]');

  /* ---------------- 2FA ---------------- */
  function load2fa() {
    return withStates(box2fa, () => api.get('/auth/2fa/status'), render2fa, { skeleton: inlineLoading(3), compact: true });
  }

  function render2fa(s) {
    const st = s || {};
    const left = Number(st.recovery_codes_remaining);
    setHtml(box2fa, html`
      <div class="row row--between mb-2" style="gap:var(--sp-3)">
        <div id="sec-2fa-status" data-enabled="${st.enabled ? 'true' : 'false'}">
          ${st.enabled ? badge('On', 'success', false) : badge('Off', 'navy', false)}
          ${st.enabled && st.enabled_at ? html`<span class="text-sm text-muted">since ${fmtDateTime(st.enabled_at)}</span>` : ''}
        </div>
      </div>
      <p class="text-sm">${st.enabled
        ? 'When you sign in, VIDYORA also asks for a 6-digit code from your authenticator app (or a recovery code).'
        : 'Add a second step to signing in: a 6-digit code from an authenticator app on your phone. A stolen password alone is then not enough.'}</p>
      ${st.required ? html`<div class="alert alert--info mb-4">${icon('info', 18)}<div>Two-step verification is <strong>required</strong> for your role.${st.enabled ? ' If you turn it off you will have to set it up again before you can continue.' : ''}</div></div>` : ''}
      ${st.enabled ? html`<dl class="kv mb-4"><dt>Recovery codes left</dt><dd id="sec-codes-left">${Number.isFinite(left) ? left : '—'}
        ${Number.isFinite(left) && left <= 3 ? html` <span class="badge badge--warning badge--plain">Generate new codes</span>` : ''}</dd></dl>` : ''}
      <div class="btn-group">
        ${st.enabled
          ? html`<button type="button" class="btn btn--secondary btn--sm" data-2fa-regen>${icon('refresh', 15)} New recovery codes</button>
            <button type="button" class="btn btn--danger-ghost btn--sm" data-2fa-disable>${icon('ban', 15)} Turn off</button>`
          : html`<button type="button" class="btn btn--primary btn--sm" data-2fa-enable>${icon('shield', 15)} Turn on two-step verification</button>`}
      </div>`);
    box2fa.querySelector('[data-2fa-enable]')?.addEventListener('click', openEnroll);
    box2fa.querySelector('[data-2fa-disable]')?.addEventListener('click', () => disable2fa(st));
    box2fa.querySelector('[data-2fa-regen]')?.addEventListener('click', regenerate);
  }

  function openEnroll() {
    let finished = false;
    const m = openModal({
      title: 'Turn on two-step verification',
      description: 'Three short steps. Turning it on signs you out on your other devices.',
      body: html`<div id="tf-flow"></div>`,
      onClose: () => { load2fa(); if (finished) loadSessions(); },
    });
    enrollFlow(m.el.querySelector('#tf-flow'), {
      headingLevel: 3,
      doneText: 'Done',
      onDone: (r) => {
        finished = true;
        m.close();
        toast(r && r.alreadyEnabled ? 'Two-step verification is already on.' : 'Two-step verification is on.');
      },
    });
  }

  /** Password + (code | recovery code) dialog. */
  async function disable2fa(st) {
    const ok = await formDialog({
      title: 'Turn off two-step verification?',
      description: 'Your password alone will be enough to sign in. Your recovery codes stop working.',
      intro: st.required ? html`<div class="alert alert--warning mb-4">${icon('alert', 18)}<div>Your role requires two-step verification — you will be asked to set it up again straight away.</div></div>` : '',
      fields: [
        { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password', full: true },
        codeFieldDef({ required: false, full: true, help: 'From your authenticator app — or leave empty and use a recovery code.' }),
        recoveryFieldDef({ required: false, full: true, help: 'Only if you can’t use the app.' }),
      ],
      grid: false,
      danger: true,
      submitText: 'Turn off',
      onOpen: ({ form }) => digitsOnly(form.elements.code),
      onSubmit: async (v) => {
        const body = { password: v.password, ...secondFactor(v) };
        try { return await api.post('/auth/2fa/disable', body); } catch (err) { throw explain2faError(err); }
      },
    });
    if (!ok) return;
    toast('Two-step verification is off.');
    if (st.required) { window.location.assign(`/portal/security-setup.html?next=${encodeURIComponent('/portal/profile.html')}`); return; }
    load2fa();
  }

  async function regenerate() {
    const res = await formDialog({
      title: 'Generate new recovery codes',
      description: 'Your old recovery codes stop working.',
      fields: [
        { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password', full: true },
        codeFieldDef({ full: true }),
      ],
      grid: false,
      submitText: 'Generate codes',
      onOpen: ({ form }) => digitsOnly(form.elements.code),
      onSubmit: async (v) => {
        try { return await api.post('/auth/2fa/recovery-codes', { password: v.password, code: v.code }); } catch (err) { throw explain2faError(err); }
      },
    });
    if (!res || !Array.isArray(res.recovery_codes)) return;
    const codes = res.recovery_codes;
    const m = openModal({
      title: 'Your new recovery codes',
      description: 'Shown only now. Each code works once. Your old codes no longer work.',
      body: html`${recoveryCodesView(codes)}<label class="check mt-4"><input type="checkbox" id="rc-saved"> <span>I have saved my recovery codes</span></label>`,
      footer: html`<button type="button" class="btn btn--primary" data-rc-done disabled>Done</button>`,
      dismissible: false,
      onClose: () => load2fa(),
    });
    wireRecoveryCodes(m.el, codes);
    const cb = m.el.querySelector('#rc-saved');
    const done = m.el.querySelector('[data-rc-done]');
    cb.addEventListener('change', () => { done.disabled = !cb.checked; });
    done.addEventListener('click', () => m.close());
  }

  /* ---------------- Sessions ---------------- */
  function loadSessions() {
    return withStates(boxSess, () => api.get('/auth/sessions'), renderSessions, { skeleton: inlineLoading(3), compact: true });
  }

  function renderSessions(rows) {
    const list = Array.isArray(rows) ? rows : [];
    othersBtn.hidden = !list.some((s) => !s.current);
    setHtml(boxSess, html`<p class="text-sm text-muted">Devices and browsers that are signed in to your account. Sign out any you don’t recognise.</p>
      ${sessionsTable(list, { mine: true })}`);
  }

  delegate(boxSess, 'click', '[data-session-revoke]', async (e, el) => {
    const id = el.dataset.sessionRevoke;
    const current = el.dataset.current === 'true';
    const yes = await confirmDialog(current
      ? { title: 'Sign out of this device?', message: 'You will be signed out here and taken to the sign-in page.', confirmText: 'Sign out', danger: true }
      : { title: 'Sign out this session?', message: 'That device will have to sign in again.', confirmText: 'Sign out session', danger: true });
    if (!yes) return;
    try {
      const r = await withBusy(el, () => api.del(`/auth/sessions/${encodeURIComponent(id)}`, { redirectOn401: false }));
      if (current || (r && r.current)) { window.location.replace('/portal/login.html'); return; }
      toast('Session signed out.');
      loadSessions();
    } catch (err) {
      if (err && err.status === 404) { toast('That session had already ended.', 'info'); loadSessions(); return; }
      toastError(err);
    }
  });

  othersBtn.addEventListener('click', async () => {
    const yes = await confirmDialog({ title: 'Sign out all other sessions?', message: 'Every other device and browser will have to sign in again. This device stays signed in.', confirmText: 'Sign out others', danger: true });
    if (!yes) return;
    try {
      const r = await withBusy(othersBtn, () => api.post('/auth/sessions/revoke-others', {}));
      const n = Number(r && r.revoked) || 0;
      toast(n ? `Signed out ${n} other session${n === 1 ? '' : 's'}.` : 'No other sessions were signed in.');
      loadSessions();
    } catch (err) { toastError(err); }
  });

  load2fa();
  loadSessions();
}

/** Exactly one of code / recovery_code (validated client-side to give a clear message). */
function secondFactor(v) {
  if (v.code && v.recovery_code) throw new ApiError({ status: 400, code: 'VALIDATION_ERROR', message: 'Enter either the authenticator code or a recovery code, not both.', details: [{ field: 'recovery_code', message: 'Leave this empty when you enter a code.' }] });
  if (v.code) return { code: v.code };
  if (v.recovery_code) return { recovery_code: v.recovery_code };
  throw new ApiError({ status: 400, code: 'VALIDATION_ERROR', message: 'Enter the 6-digit code from your app, or a recovery code.', details: [{ field: 'code', message: 'Enter the 6-digit code (or a recovery code below).' }] });
}

/**
 * Sessions table shared by Profile (mine: true → "This device" badge + Revoke incl. current) and the admin users page.
 * Rows: [{id, created_at, last_seen_at, expires_at, ip, user_agent, auth_method, current}]. All values escaped by html``.
 */
export function sessionsTable(rows, { mine = false } = {}) {
  return renderTable({
    caption: 'Active sessions',
    compact: true,
    rows,
    empty: { icon: 'smartphone', title: 'No active sessions' },
    columns: [
      { label: 'Device', render: (s) => html`<div class="session-device">${icon('smartphone', 16)}<div style="min-width:0">
        <div class="cell-title">${s.user_agent || 'Unknown device'}${mine && s.current ? html` <span class="badge badge--plain badge--teal" data-this-device>This device</span>` : ''}</div>
        <div class="cell-sub">${METHOD_LABELS[s.auth_method] || s.auth_method || ''}</div></div></div>` },
      { label: 'IP (approx.)', render: (s) => html`<span class="mono">${s.ip || '—'}</span>` },
      { label: 'Signed in', render: (s) => fmtDateTime(s.created_at) },
      { label: 'Last active', render: (s) => (s.last_seen_at ? html`<span title="${fmtDateTime(s.last_seen_at)}">${fmtRelative(s.last_seen_at)}</span>` : '—') },
      { label: 'Actions', srOnlyLabel: true, className: 'actions', render: (s) => html`<button type="button" class="btn btn--danger-ghost btn--sm" data-session-revoke="${s.id}" data-current="${mine && s.current ? 'true' : 'false'}" aria-label="${mine && s.current ? 'Sign out of this device' : `Sign out session on ${s.user_agent || 'unknown device'}`}">${icon('logout', 14)} ${mine && s.current ? 'Sign out' : 'Revoke'}</button>` },
    ],
  });
}
