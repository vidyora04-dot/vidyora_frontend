// Site settings (settings.manage): contact details and social links shown on the public website.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { html, setHtml, icon, renderField, formAlert, bindForm, toast, withStates, loadingState } from '../../core/ui.js';

const { content } = await bootPage({ area: 'admin', page: 'settings', permission: 'settings.manage', title: 'Site settings' });

const GROUPS = [
  { title: 'Organisation', fields: [
    { name: 'org_name', label: 'Organisation name', minlength: 2, maxlength: 100, placeholder: 'VIDYORA' },
    { name: 'tagline', label: 'Tagline', maxlength: 150, placeholder: 'Learn. Grow. Achieve.' },
  ] },
  { title: 'Contact', fields: [
    { name: 'contact_phone', label: 'Phone', type: 'tel', maxlength: 30, placeholder: '+91 98765 43210' },
    { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', maxlength: 30, placeholder: '+91 98765 43210', help: 'Used for the “Chat on WhatsApp” button.' },
    { name: 'contact_email', label: 'Email', type: 'email', maxlength: 160, placeholder: 'hello@example.com' },
    { name: 'support_hours', label: 'Support hours', maxlength: 100, placeholder: 'Mon–Sat, 9 am – 7 pm IST' },
    { name: 'contact_address', label: 'Address', type: 'textarea', rows: 3, maxlength: 300, full: true },
  ] },
  { title: 'Class reminders', fields: [
    { name: 'reminder_minutes_before', label: 'Remind before a class (minutes)', type: 'number', min: 0, max: 1440, step: 1, placeholder: '30',
      help: 'In-app (and email, when configured) reminder sent to students and the teacher before each class. 0 turns reminders off. Not shown on the website.' },
  ] },
  { title: 'Social links', fields: [
    { name: 'youtube_url', label: 'YouTube channel URL', type: 'url', maxlength: 300, placeholder: 'https://youtube.com/@…' },
    { name: 'instagram_url', label: 'Instagram URL', type: 'url', maxlength: 300, placeholder: 'https://instagram.com/…' },
  ] },
];
const ALL = GROUPS.flatMap((g) => g.fields);

setHtml(content, html`${pageHeader('Site settings', 'Contact details and links shown on the public website. Changes go live immediately.',
  html`<a class="btn btn--secondary" href="/" target="_blank" rel="noopener">${icon('external', 16)} View website</a>`)}<div id="root"></div>`);
const root = content.querySelector('#root');

withStates(root, () => api.get('/settings'), (s) => {
  const values = s || {};
  const fields = ALL.map((f) => ({ ...f, value: values[f.name] ?? '' }));
  setHtml(root, html`<form class="form" id="settings-form">${formAlert()}
    ${GROUPS.map((g) => html`<section class="card" aria-labelledby="g-${g.title.replace(/\W+/g, '')}">
      <div class="card__header"><h2 id="g-${g.title.replace(/\W+/g, '')}">${g.title}</h2></div>
      <div class="card__body form-grid">${g.fields.map((f) => renderField(fields.find((x) => x.name === f.name)))}</div>
    </section>`)}
    <div class="form-actions"><span class="text-sm text-muted" id="saved-at" aria-live="polite" style="margin-right:auto"></span>
      <button type="submit" class="btn btn--primary">${icon('save', 16)} Save settings</button></div>
  </form>`);
  const form = root.querySelector('#settings-form');
  bindForm(form, {
    fields,
    onSubmit: async () => {
      // Send every key; empty fields clear the value.
      const body = {};
      ALL.forEach((f) => {
        const v = (form.elements[f.name].value || '').trim();
        if (f.type === 'number') { if (v !== '') body[f.name] = Number(v); return; } // numbers can't be blank
        body[f.name] = v;
      });
      await api.put('/settings', body);
      toast('Settings saved.');
      root.querySelector('#saved-at').textContent = `Saved at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}`;
    },
  });
}, { skeleton: loadingState({ rows: 6 }) });

/* ---------- Live classes & recordings (GET/PUT /settings/media) ---------- */
const mediaRoot = document.createElement('div');
mediaRoot.id = 'media-root';
mediaRoot.className = 'mt-4';
content.appendChild(mediaRoot);
const MEDIA_FIELDS = [
  { name: 'meeting_provider', label: 'Live class room', type: 'select', required: true,
    options: [{ value: 'vidyora_live', label: 'VIDYORA Live (built-in classroom)' }, { value: 'jitsi', label: 'Jitsi Meet (external link)' }],
    help: 'Used for newly scheduled classes.' },
  { name: 'recording_quota_gb', label: 'Recording storage quota (GB)', type: 'number', required: true, min: 1, max: 100000, step: 1 },
  { name: 'recording_retention_days', label: 'Keep recordings for (days)', type: 'number', required: true, min: 0, max: 3650, step: 1,
    help: '0 keeps recordings until they are deleted.' },
];
withStates(mediaRoot, () => api.get('/settings/media'), (m) => {
  const fields = MEDIA_FIELDS.map((f) => ({ ...f, value: (m || {})[f.name] ?? '' }));
  setHtml(mediaRoot, html`<form class="form" id="media-form">${formAlert()}
    <section class="card" aria-labelledby="g-media">
      <div class="card__header"><h2 id="g-media">Live classes &amp; recordings</h2></div>
      <div class="card__body form-grid">${fields.map(renderField)}</div>
    </section>
    <div class="form-actions"><span class="text-sm text-muted" id="media-saved-at" aria-live="polite" style="margin-right:auto"></span>
      <button type="submit" class="btn btn--primary">${icon('save', 16)} Save live &amp; recording settings</button></div>
  </form>`);
  const form = mediaRoot.querySelector('#media-form');
  bindForm(form, {
    fields,
    onSubmit: async (values) => {
      await api.put('/settings/media', values);
      toast('Live class & recording settings saved.');
      mediaRoot.querySelector('#media-saved-at').textContent = `Saved at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}`;
    },
  });
}, { skeleton: loadingState({ rows: 2 }) });
