// Helpers shared by the recordings pages (manage list, player, student library, YouTube queue).
import { html, badge, fmtBytes, safeUrl, pick, icon } from '../../core/ui.js';

export const REC_STATUSES = ['recording', 'processing', 'ready', 'failed'];
export const REC_SOURCES = ['live_capture', 'upload', 'external'];
export const VISIBILITIES = ['enrolled', 'staff', 'public'];
export const YT_STATUSES = ['queued', 'uploading', 'published', 'failed'];

const STATUS_LABEL = { recording: 'Recording', processing: 'Processing', ready: 'Ready', failed: 'Failed' };
const STATUS_TONE = { recording: 'live', processing: 'warning', ready: 'success', failed: 'danger' };
const SOURCE_LABEL = { live_capture: 'Live class', upload: 'Upload', external: 'External link' };
const VIS_LABEL = { enrolled: 'Enrolled students', staff: 'Staff only', public: 'Public' };
const YT_LABEL = { queued: 'Queued', uploading: 'Uploading', published: 'Published', failed: 'Failed' };
const YT_TONE = { queued: 'info', uploading: 'warning', published: 'success', failed: 'danger' };

export const statusLabel = (s) => STATUS_LABEL[s] || (s ? String(s) : '—');
export const sourceLabel = (s) => SOURCE_LABEL[s] || (s ? String(s) : '—');
export const visibilityLabel = (v) => VIS_LABEL[v] || (v ? String(v) : '—');
export const ytLabel = (s) => YT_LABEL[s] || (s ? String(s) : '—');

export function recStatusBadge(s) {
  if (!s) return html`<span class="badge">—</span>`;
  return html`<span class="badge ${STATUS_TONE[s] ? `badge--${STATUS_TONE[s]}` : ''}" data-rec-status="${s}">${statusLabel(s)}</span>`;
}
export function visibilityBadge(v) {
  return badge(visibilityLabel(v), { enrolled: 'teal', staff: 'navy', public: 'info' }[v] || '');
}

/** Public YouTube watch link for a recording (pasted youtube_url, or built from the video id). '' when none. */
export function youtubeLink(r) {
  const pasted = safeUrl(pick(r, 'youtube_url'));
  if (pasted && pasted.startsWith('https://')) return pasted;
  const vid = pick(r, 'youtube_video_id');
  if (vid && /^[\w-]{6,20}$/.test(String(vid))) return `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`;
  return '';
}

/** YouTube status cell: badge (error as tooltip + visible text) and a link when published/pasted. */
export function youtubeCell(r) {
  const s = pick(r, 'youtube_status');
  const link = youtubeLink(r);
  const err = pick(r, 'youtube_error');
  if (!s && !link) return html`<span class="text-muted">—</span>`;
  return html`<div class="yt-cell">
    ${s ? html`<span class="badge ${YT_TONE[s] ? `badge--${YT_TONE[s]}` : ''}" data-yt-status="${s}" ${err ? html`title="${err}"` : ''}>${ytLabel(s)}</span>` : ''}
    ${s === 'failed' && err ? html`<div class="cell-sub text-danger yt-cell__err">${err}</div>` : ''}
    ${link ? html`<a href="${link}" target="_blank" rel="noopener noreferrer" class="text-sm">${icon('external', 13)} YouTube<span class="sr-only"> (opens in new tab)</span></a>` : ''}
  </div>`;
}

/** Bytes → B / KB / MB / GB. */
export function fmtSize(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  return fmtBytes(n);
}

/** Seconds → m:ss or h:mm:ss. */
export function fmtDuration(sec) {
  const n = Math.round(Number(sec));
  if (!Number.isFinite(n) || n <= 0) return '—';
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "Course · Batch · Subject · Class" line for a recording. */
export function recContext(r) {
  return [
    pick(r, 'course_title', 'course_name'),
    pick(r, 'batch_name', 'batch_title'),
    pick(r, 'subject_name', 'subject_title'),
    pick(r, 'class_title', 'class_name'),
  ].filter(Boolean);
}

/** A row that is still changing on the server (worth polling). */
export function isActive(r) {
  return ['recording', 'processing'].includes(r.status) || ['queued', 'uploading'].includes(r.youtube_status);
}

/* ---------- Playback progress in localStorage (numbers / ids only, no personal data) ---------- */
const POS_KEY = (id) => `vid:rec-pos:${id}`;
const WATCHED_KEY = 'vid:rec-watched';

function ls() {
  try { return window.localStorage; } catch { return null; }
}
export function getPosition(id) {
  const s = ls();
  const n = s ? Number(s.getItem(POS_KEY(id))) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
export function setPosition(id, sec) {
  const s = ls();
  if (!s) return;
  const n = Math.floor(Number(sec));
  try {
    if (Number.isFinite(n) && n > 0) s.setItem(POS_KEY(id), String(n));
    else s.removeItem(POS_KEY(id));
  } catch { /* quota / private mode */ }
}
export function clearPosition(id) {
  try { ls()?.removeItem(POS_KEY(id)); } catch { /* ignore */ }
}
export function watchedIds() {
  try {
    const arr = JSON.parse(ls()?.getItem(WATCHED_KEY) || '[]');
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch { return []; }
}
export function isWatched(id) { return watchedIds().includes(String(id)); }
export function markWatched(id) {
  const ids = watchedIds();
  if (ids.includes(String(id))) return;
  ids.push(String(id));
  try { ls()?.setItem(WATCHED_KEY, JSON.stringify(ids.slice(-1000))); } catch { /* ignore */ }
}

/** Run `fn` every `ms` while the tab is visible. Returns { stop() }. */
export function visiblePoller(fn, ms) {
  let timer = null;
  let stopped = false;
  const tick = async () => {
    timer = null;
    if (stopped) return;
    if (document.visibilityState === 'visible') {
      try { await fn(); } catch { /* next tick retries */ }
    }
    if (!stopped) timer = setTimeout(tick, ms);
  };
  timer = setTimeout(tick, ms);
  return { stop() { stopped = true; if (timer) clearTimeout(timer); timer = null; } };
}
