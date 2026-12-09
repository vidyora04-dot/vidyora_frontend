// Two-step verification (TOTP, §35) building blocks shared by Profile → Security and /portal/security-setup.html:
//  · enrollFlow(): password → QR code + secret → 6-digit code → recovery codes (+ "I have saved my codes")
//  · recoveryCodesView()/wireRecoveryCodes(): list + Download (.txt) / Print / Copy
//  · code field helpers and friendly 2FA error messages.
import { api } from '../../core/api.js';
import {
  html, setHtml, icon, renderField, formAlert, bindForm, copyText, toast,
} from '../../core/ui.js';
import { qrSvg } from './qr.js';

/** 6-digit authenticator code input (numeric keyboard on phones, OS one-time-code autofill). */
export function codeFieldDef(extra = {}) {
  return {
    name: 'code', label: 'Authenticator code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code',
    pattern: '[0-9]{6}', minlength: 6, maxlength: 6, placeholder: '123456',
    help: 'The 6-digit code shown in your authenticator app.', ...extra,
  };
}
/** Recovery code input (format xxxxx-xxxxx; case, spaces and dashes are ignored by the server). */
export function recoveryFieldDef(extra = {}) {
  return {
    name: 'recovery_code', label: 'Recovery code', required: true, autocomplete: 'off', maxlength: 40,
    placeholder: 'xxxxx-xxxxx', help: 'One of the recovery codes you saved. Each code works once.', ...extra,
  };
}

/** Keep only digits in a code input while typing / pasting ("123 456" → "123456"). */
export function digitsOnly(input) {
  if (!input) return;
  input.addEventListener('input', () => {
    const v = input.value.replace(/\D/g, '').slice(0, 6);
    if (v !== input.value) input.value = v;
  });
}

/** Message for 2FA-specific API errors (lockout etc.). Mutates and returns err so showFormError shows it. */
export function explain2faError(err) {
  if (!err) return err;
  if (err.status === 429 || err.code === 'RATE_LIMITED') {
    const base = err.message || 'Too many attempts.';
    err.message = /minute/i.test(base) ? base : `${base} Two-step verification is locked for 15 minutes after 5 wrong codes — please wait and try again.`;
    err.details = undefined;
  }
  return err;
}

/** "ABCDEFGH…" → "ABCD EFGH …" for manual entry. */
export function groupSecret(secret) {
  return String(secret || '').replace(/\s+/g, '').match(/.{1,4}/g)?.join(' ') || '';
}

/* ------------------------------------------------------------------ */
/* Recovery codes                                                      */
/* ------------------------------------------------------------------ */
export function recoveryCodesView(codes, { title = 'Your recovery codes' } = {}) {
  return html`<div class="tf-codes tf-print" data-tf-codes>
    <p class="tf-print-only"><strong>VIDYORA — ${title}</strong><br>Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST. Each code can be used once.</p>
    <ol class="tf-codes__list" id="tf-codes" aria-label="${title}">${codes.map((c) => html`<li><code>${c}</code></li>`)}</ol>
    <div class="btn-group tf-no-print">
      <button type="button" class="btn btn--secondary btn--sm" data-codes-download>${icon('download', 15)} Download .txt</button>
      <button type="button" class="btn btn--secondary btn--sm" data-codes-print>${icon('file', 15)} Print</button>
      <button type="button" class="btn btn--secondary btn--sm" data-codes-copy>${icon('copy', 15)} Copy</button>
    </div>
  </div>`;
}

function codesText(codes) {
  return [
    'VIDYORA — two-step verification recovery codes',
    `Generated: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`,
    '',
    'Each code can be used once to sign in if you lose your authenticator app.',
    'Keep them somewhere safe and private.',
    '',
    ...codes.map((c, i) => `${String(i + 1).padStart(2, ' ')}. ${c}`),
    '',
  ].join('\n');
}

export function wireRecoveryCodes(root, codes) {
  root.querySelector('[data-codes-download]')?.addEventListener('click', () => {
    const blob = new Blob([codesText(codes)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vidyora-recovery-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Recovery codes downloaded.');
  });
  root.querySelector('[data-codes-print]')?.addEventListener('click', () => {
    const area = root.querySelector('[data-tf-codes]');
    document.body.classList.add('tf-printing');
    area?.classList.add('tf-print--active');
    const done = () => {
      document.body.classList.remove('tf-printing');
      area?.classList.remove('tf-print--active');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1000);
  });
  root.querySelector('[data-codes-copy]')?.addEventListener('click', async () => {
    const ok = await copyText(codes.join('\n'));
    toast(ok ? 'Recovery codes copied.' : 'Could not copy — please copy them manually.', ok ? 'success' : 'error');
  });
}

/* ------------------------------------------------------------------ */
/* Enrollment flow                                                     */
/* ------------------------------------------------------------------ */
/**
 * Render the 3-step enrollment into `root`.
 * opts: { onDone({ enabled, alreadyEnabled }) — after the user confirmed saving the codes,
 *         doneText — label of the final button, headingLevel — 2 (page) or 3 (inside a card/modal) }
 * Returns { destroy() }.
 */
export function enrollFlow(root, { onDone, doneText = 'Continue', headingLevel = 2 } = {}) {
  let setup = null;
  const H = (text, id) => (headingLevel === 3
    ? html`<h3 class="tf-step__title" id="${id}" tabindex="-1">${text}</h3>`
    : html`<h2 class="tf-step__title" id="${id}" tabindex="-1">${text}</h2>`);
  const steps = (n) => html`<ol class="tf-steps" aria-label="Progress">
    ${['Confirm password', 'Scan the code', 'Save recovery codes'].map((t, i) => html`<li class="${i + 1 === n ? 'is-current' : (i + 1 < n ? 'is-done' : '')}" ${i + 1 === n ? html`aria-current="step"` : ''}>
      <span class="tf-steps__n" aria-hidden="true">${i + 1 < n ? icon('check', 12) : i + 1}</span><span>${t}</span></li>`)}
  </ol>`;
  const focusHeading = () => setTimeout(() => root.querySelector('.tf-step__title')?.focus(), 0);

  function stepPassword(notice = '') {
    const fields = [{ name: 'password', label: 'Your password', type: 'password', required: true, autocomplete: 'current-password', full: true }];
    setHtml(root, html`<div class="tf-step" data-step="password">
      ${steps(1)}
      ${H('Confirm your password', 'tf-h-password')}
      <p class="text-muted text-sm">You’ll need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password or Authy.</p>
      ${notice ? html`<div class="alert alert--info mb-4" role="status">${icon('info', 18)}<div>${notice}</div></div>` : ''}
      <form class="form" id="tf-password-form">
        ${formAlert()}
        ${fields.map(renderField)}
        <div class="form-actions"><button type="submit" class="btn btn--primary">${icon('lock', 16)} Continue</button></div>
      </form>
    </div>`);
    const form = root.querySelector('#tf-password-form');
    bindForm(form, {
      fields,
      onSubmit: async (v) => {
        try {
          setup = await api.post('/auth/2fa/setup', { password: v.password });
        } catch (err) {
          if (err && err.status === 409) { finish({ enabled: true, alreadyEnabled: true }); return; }
          throw explain2faError(err);
        }
        stepScan();
      },
    });
    if (notice) focusHeading(); else setTimeout(() => form.elements.password.focus(), 0);
  }

  function stepScan() {
    const fields = [codeFieldDef({ full: true })];
    const secret = setup.secret || '';
    setHtml(root, html`<div class="tf-step" data-step="scan">
      ${steps(2)}
      ${H('Scan the QR code', 'tf-h-scan')}
      <p class="text-sm">Open your authenticator app, add an account and scan this code.</p>
      <div class="tf-qr">
        <div class="tf-qr__code" id="tf-qr">${qrSvg(setup.otpauth_uri || '', { label: 'QR code to add your VIDYORA account to an authenticator app', px: 208 })}</div>
        <div class="tf-qr__manual">
          <p class="text-sm mb-0"><strong>Can’t scan it?</strong> Enter this key manually (time-based, 6 digits):</p>
          <code class="tf-secret" id="tf-secret" aria-label="Setup key">${groupSecret(secret)}</code>
          <button type="button" class="btn btn--secondary btn--sm" data-copy-secret>${icon('copy', 15)} Copy key</button>
          <dl class="kv text-sm mt-2">
            <dt>Account</dt><dd>${setup.account || '—'}</dd>
            <dt>Issuer</dt><dd>${setup.issuer || 'VIDYORA'}</dd>
          </dl>
        </div>
      </div>
      <form class="form mt-4" id="tf-code-form">
        ${formAlert()}
        ${fields.map(renderField)}
        <div class="form-actions">
          <button type="button" class="btn btn--ghost" data-tf-back>${icon('chevronLeft', 16)} Back</button>
          <button type="submit" class="btn btn--primary">${icon('check', 16)} Verify and turn on</button>
        </div>
      </form>
    </div>`);
    root.querySelector('[data-copy-secret]').addEventListener('click', async () => {
      const ok = await copyText(secret);
      toast(ok ? 'Setup key copied.' : 'Could not copy — please type it manually.', ok ? 'success' : 'error');
    });
    root.querySelector('[data-tf-back]').addEventListener('click', () => { setup = null; stepPassword(); });
    const form = root.querySelector('#tf-code-form');
    digitsOnly(form.elements.code);
    bindForm(form, {
      fields,
      onSubmit: async (v) => {
        let res;
        try {
          res = await api.post('/auth/2fa/enable', { code: v.code });
        } catch (err) {
          if (err && err.status === 409) {
            // Setup expired/replaced (or already enabled elsewhere): start over.
            setup = null;
            stepPassword(err.message || 'Please start the setup again.');
            return;
          }
          form.elements.code.value = '';
          throw explain2faError(err);
        }
        setup = null; // the secret is no longer kept in memory
        stepCodes((res && res.recovery_codes) || []);
      },
    });
    focusHeading();
  }

  function stepCodes(codes) {
    setHtml(root, html`<div class="tf-step" data-step="codes">
      ${steps(3)}
      <div class="alert alert--success mb-4" role="status">${icon('checkCircle', 18)}<div><strong>Two-step verification is on.</strong> Other devices were signed out.</div></div>
      ${H('Save your recovery codes', 'tf-h-codes')}
      <p class="text-sm">If you lose your phone, each of these codes lets you sign in once. They are shown <strong>only now</strong> — download, print or copy them and keep them somewhere safe.</p>
      ${recoveryCodesView(codes)}
      <label class="check mt-4"><input type="checkbox" id="tf-saved"> <span>I have saved my recovery codes</span></label>
      <div class="form-actions"><button type="button" class="btn btn--primary" data-tf-done disabled>${doneText}</button></div>
    </div>`);
    wireRecoveryCodes(root, codes);
    const cb = root.querySelector('#tf-saved');
    const done = root.querySelector('[data-tf-done]');
    cb.addEventListener('change', () => { done.disabled = !cb.checked; });
    done.addEventListener('click', () => finish({ enabled: true }));
    focusHeading();
  }

  function finish(result) {
    setup = null;
    if (onDone) onDone(result);
  }

  stepPassword();
  return { destroy() { setup = null; setHtml(root, ''); } };
}

/** Small "2FA" badge for tables. */
export function twoFactorBadge(on) {
  return on ? html`<span class="badge badge--plain badge--success" title="Two-step verification is on">${icon('shield', 12)} 2FA</span>` : '';
}

