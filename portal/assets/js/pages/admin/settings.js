// Site settings (settings.manage): contact details and social links shown on the public website.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { html, setHtml, icon, renderField, formAlert, bindForm, toast, withStates, loadingState } from '../../core/ui.js';

const { content } = await bootPage({ area: 'admin', page: 'settings', permission: 'settings.manage', title: 'Site settings' });

const GROUPS = [
  { title: 'Organisation', fields: [
    { name: 'org_name', label: 'Organisation name', maxlength: 120, placeholder: 'VIDYORA' },
    { name: 'tagline', label: 'Tagline', maxlength: 160, placeholder: 'Learn. Grow. Achieve.' },
  ] },
  { title: 'Contact', fields: [
    { name: 'contact_phone', label: 'Phone', type: 'tel', maxlength: 30, placeholder: '+91 98765 43210' },
    { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', maxlength: 30, placeholder: '+91 98765 43210', help: 'Used for the “Chat on WhatsApp” button.' },
    { name: 'contact_email', label: 'Email', type: 'email', maxlength: 160, placeholder: 'hello@example.com' },
    { name: 'support_hours', label: 'Support hours', maxlength: 120, placeholder: 'Mon–Sat, 9 am – 7 pm IST' },
    { name: 'contact_address', label: 'Address', type: 'textarea', rows: 3, maxlength: 400, full: true },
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
      ALL.forEach((f) => { body[f.name] = (form.elements[f.name].value || '').trim(); });
      await api.put('/settings', body);
      toast('Settings saved.');
      root.querySelector('#saved-at').textContent = `Saved at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}`;
    },
  });
}, { skeleton: loadingState({ rows: 6 }) });
