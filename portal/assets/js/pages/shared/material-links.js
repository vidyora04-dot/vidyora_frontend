// Links for materials: uploaded files are served by GET /materials/:id/file (cookie auth, same origin);
// link-type materials use their http(s) URL.
import { apiUrl } from '../../core/api.js';
import { safeUrl } from '../../core/ui.js';

export const hasFile = (m) => !!(m && (m.has_file === true || Number(m.has_file) === 1 || m.file_name || m.file_path));

/** URL to open/view a material (file inline, or the external link). '' when none. */
export function materialOpenUrl(m) {
  if (!m) return '';
  if (hasFile(m)) return apiUrl(`/materials/${encodeURIComponent(m.id)}/file`);
  return safeUrl(m.url);
}
/** Forced-download URL for uploaded files ('' for links). */
export function materialDownloadUrl(m) {
  return hasFile(m) ? apiUrl(`/materials/${encodeURIComponent(m.id)}/file`, { download: 1 }) : '';
}
export const isDownloadable = (m) => !(m && (m.is_downloadable === false || Number(m.is_downloadable) === 0));

export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const UPLOAD_EXTENSIONS = ['pdf', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'mp4'];
export const UPLOAD_ACCEPT = UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',');

/** Material type inferred from the file extension (mirrors the backend rule). */
export function inferType(fileName = '') {
  const ext = String(fileName).split('.').pop().toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'ppt' || ext === 'pptx') return 'ppt';
  if (ext === 'mp4') return 'recording';
  return 'worksheet';
}

/** Client-side validation; returns an error message or ''. */
export function validateUpload(file) {
  if (!file) return 'Choose a file to upload.';
  const ext = String(file.name).split('.').pop().toLowerCase();
  if (!UPLOAD_EXTENSIONS.includes(ext)) return `“.${ext}” files aren’t allowed. Allowed: ${UPLOAD_EXTENSIONS.join(', ')}.`;
  if (file.size > UPLOAD_MAX_BYTES) return 'This file is larger than 25 MB. Compress it or share it as a link instead.';
  if (file.size === 0) return 'This file is empty.';
  return '';
}

const INLINE_EXT = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'mp4', 'txt'];
/** Whether the backend serves this uploaded file inline (viewable in the browser). Office files are attachments. */
export function isInline(m) {
  if (!hasFile(m)) return true;
  const ext = String(m.file_name || '').split('.').pop().toLowerCase();
  if (ext && INLINE_EXT.includes(ext)) return true;
  return /^(application\/pdf|image\/|video\/mp4|text\/plain)/.test(String(m.mime_type || ''));
}
