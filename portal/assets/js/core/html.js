// Safe HTML templating. Every interpolated value is escaped unless wrapped in raw()
// (or produced by another html`` template / icon()). Use this for ALL DOM string building.

export class SafeHtml {
  constructor(value) { this.value = String(value); }
  toString() { return this.value; }
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

/** Escape any value for safe insertion into HTML text or a quoted attribute. */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"'`]/g, (c) => ESC[c]);
}

/** Mark a trusted, already-escaped string as safe HTML. Never pass user data here. */
export function raw(value) {
  return value instanceof SafeHtml ? value : new SafeHtml(value ?? '');
}

function render(v) {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof SafeHtml) return v.value;
  if (Array.isArray(v)) return v.map(render).join('');
  return escapeHtml(v);
}

/** Tagged template: html`<p>${userText}</p>` → SafeHtml with userText escaped. */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += render(values[i]);
  });
  return new SafeHtml(out);
}

/** Set an element's content from an html`` result (or plain text, which gets escaped). */
export function setHtml(el, content) {
  if (!el) return;
  el.innerHTML = render(content);
}
