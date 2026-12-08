/**
 * Site settings (contact details, social links) from GET /api/v1/public/settings.
 *
 * Hooks:
 *   <a data-setting="contact_phone"></a>        → text + tel: link
 *   <a data-setting="whatsapp"></a>             → https://wa.me/<digits> (keeps its own text if it has any)
 *   <a data-setting="contact_email"></a>        → text + mailto: link
 *   <a data-setting="youtube_url|instagram_url"> → href (http/https only; keeps its own text)
 *   <span data-setting="contact_address|support_hours|org_name|tagline"> → text
 *   <x data-setting-show="contact_phone whatsapp"> → un-hidden only when ANY listed value is non-empty.
 * Elements with data-setting are also hidden when their value is empty. Nothing is invented:
 * if the API is unreachable or a value is blank, the element simply stays hidden.
 */
import { getSettings } from './api.js';

const CACHE_KEY = 'vidyora.settings.v1';
const KEYS = ['org_name', 'tagline', 'contact_phone', 'contact_email', 'contact_address', 'whatsapp', 'youtube_url', 'instagram_url', 'support_hours'];

function clean(raw) {
  const out = {};
  for (const k of KEYS) out[k] = raw && typeof raw[k] === 'string' ? raw[k].trim() : '';
  return out;
}

function digits(v) { return String(v || '').replace(/\D/g, ''); }

function telHref(v) {
  const d = digits(v);
  if (d.length < 6) return null;
  return `tel:${v.trim().startsWith('+') ? '+' : ''}${d}`;
}

function waHref(v) {
  let d = digits(v);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 ? `https://wa.me/${d}` : null;
}

function safeUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

function emailHref(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? `mailto:${v}` : null; }

/** Returns { href, text } or null when the value should not be shown. */
function resolve(key, value) {
  if (!value) return null;
  switch (key) {
    case 'contact_phone': { const href = telHref(value); return href ? { href, text: value } : null; }
    case 'whatsapp': { const href = waHref(value); return href ? { href, text: value } : null; }
    case 'contact_email': { const href = emailHref(value); return href ? { href, text: value } : null; }
    case 'youtube_url':
    case 'instagram_url': { const href = safeUrl(value); return href ? { href, text: value } : null; }
    default: return { href: null, text: value };
  }
}

export function applySettings(raw) {
  const s = clean(raw);
  const resolved = Object.fromEntries(KEYS.map((k) => [k, resolve(k, s[k])]));

  document.querySelectorAll('[data-setting]').forEach((node) => {
    const r = resolved[node.dataset.setting];
    if (!r) { node.hidden = true; return; }
    if (node.tagName === 'A') {
      if (!r.href) { node.hidden = true; return; }
      node.href = r.href;
      if (/^https?:/.test(r.href)) { node.target = '_blank'; node.rel = 'noopener noreferrer'; }
      if (!node.hasAttribute('data-keep-text')) node.textContent = r.text;
    } else {
      node.textContent = r.text;
    }
    node.hidden = false;
  });

  document.querySelectorAll('[data-setting-show]').forEach((node) => {
    const any = node.dataset.settingShow.split(/\s+/).some((k) => resolved[k]);
    node.hidden = !any;
  });
}

function readCache() {
  try { const v = sessionStorage.getItem(CACHE_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}
function writeCache(v) {
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(v)); } catch { /* storage unavailable */ }
}

export async function initSettings() {
  if (!document.querySelector('[data-setting], [data-setting-show]')) return;
  const cached = readCache();
  if (cached) applySettings(cached);
  try {
    const data = await getSettings();
    writeCache(clean(data));
    applySettings(data);
  } catch {
    if (!cached) applySettings({}); // keep everything hidden — never show placeholders
  }
}
