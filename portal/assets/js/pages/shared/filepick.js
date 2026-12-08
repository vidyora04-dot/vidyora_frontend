// Reusable single-file picker: drag & drop or browse, client-side type/size checks, optional image preview
// (data: URL — the CSP allows data: images but not blob:), and an upload progress bar.
// Used by assignments (attachment / submission) and doubts (image / answer attachment).
import { html, setHtml, icon, fmtBytes } from '../../core/ui.js';

let seq = 0;

/**
 * Markup for a picker. opts: { name, label, exts[], maxBytes, required, hint, compact }
 * Wire it with wireFilePicker(root.querySelector(`[data-filepick="${name}"]`), opts).
 */
export function filePicker({ name = 'file', label = 'File', exts = [], maxBytes = 25 * 1024 * 1024, required = false, hint = '', compact = false } = {}) {
  const id = `fp-${name}-${++seq}`;
  return html`<div class="field filepick ${compact ? 'filepick--compact' : ''}" data-field="${name}" data-filepick="${name}">
    <span class="label" id="${id}-label">${label}${required ? html`<span class="req" aria-hidden="true">*</span>` : ''}</span>
    <label class="dropzone" data-drop>
      ${icon('upload', compact ? 20 : 28)}
      <span><strong>Drag & drop</strong> or <span class="filepick__browse">browse</span></span>
      <span class="text-xs">Max ${fmtBytes(maxBytes)} · ${exts.join(', ')}${hint ? ` · ${hint}` : ''}</span>
      <input type="file" class="sr-only" name="${name}" id="${id}" accept="${exts.map((e) => `.${e}`).join(',')}"
        aria-labelledby="${id}-label" aria-describedby="${id}-info ${id}-err">
    </label>
    <div class="filepick__chosen" id="${id}-info" aria-live="polite" hidden></div>
    <span class="field__error" id="${id}-err" aria-live="polite"></span>
    <div class="filepick__progress" hidden>
      <div class="row row--between text-sm"><span data-plabel>Uploading…</span><span data-ppct>0%</span></div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Upload progress"><div class="progress__fill"></div></div>
    </div>
  </div>`;
}

/** Validate a file against allowed extensions + size. Returns an error message or ''. */
export function checkFile(file, { exts = [], maxBytes = 25 * 1024 * 1024, required = false } = {}) {
  if (!file) return required ? 'Choose a file.' : '';
  const ext = String(file.name).split('.').pop().toLowerCase();
  if (exts.length && !exts.includes(ext)) return `“.${ext}” files aren’t allowed. Allowed: ${exts.join(', ')}.`;
  if (file.size > maxBytes) return `This file is larger than ${fmtBytes(maxBytes)}. Please choose a smaller file.`;
  if (file.size === 0) return 'This file is empty.';
  return '';
}

const isImage = (file) => /^image\/(png|jpe?g|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);

/**
 * Wire a picker. Returns { file, validate(), reset(), setProgress(fraction|null), onChange(fn) }.
 */
export function wireFilePicker(wrap, opts = {}) {
  const input = wrap.querySelector('input[type=file]');
  const drop = wrap.querySelector('[data-drop]');
  const info = wrap.querySelector('.filepick__chosen');
  const err = wrap.querySelector('.field__error');
  const prog = wrap.querySelector('.filepick__progress');
  const listeners = [];
  const api = {
    file: null,
    validate() {
      const problem = checkFile(api.file, opts);
      err.textContent = problem;
      if (problem) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      return problem;
    },
    reset() { api.file = null; input.value = ''; render(); },
    setProgress(f) {
      if (f === null || f === undefined) { prog.hidden = true; return; }
      prog.hidden = false;
      const p = Math.round(f * 100);
      prog.querySelector('.progress__fill').style.width = `${p}%`;
      prog.querySelector('[data-ppct]').textContent = `${p}%`;
      prog.querySelector('[role=progressbar]').setAttribute('aria-valuenow', String(p));
      prog.querySelector('[data-plabel]').textContent = p >= 100 ? 'Processing…' : 'Uploading…';
    },
    onChange(fn) { listeners.push(fn); },
  };

  function render() {
    const f = api.file;
    if (!f) { info.hidden = true; setHtml(info, ''); err.textContent = ''; input.removeAttribute('aria-invalid'); return; }
    info.hidden = false;
    setHtml(info, html`<span class="filepick__thumb" data-thumb>${icon(isImage(f) ? 'image' : 'file', 18)}</span>
      <span class="filepick__name">${f.name} <span class="text-muted text-sm">(${fmtBytes(f.size)})</span></span>
      <button type="button" class="btn btn--ghost btn--sm btn--icon" data-clear aria-label="Remove ${f.name}" title="Remove">${icon('x', 15)}</button>`);
    const problem = api.validate();
    if (!problem && isImage(f) && opts.preview !== false) {
      const reader = new FileReader();
      reader.onload = () => {
        if (api.file !== f || typeof reader.result !== 'string' || !reader.result.startsWith('data:image/')) return;
        const thumb = info.querySelector('[data-thumb]');
        if (!thumb) return;
        const img = document.createElement('img');
        img.alt = 'Preview of the selected image';
        img.src = reader.result;
        thumb.replaceChildren(img);
        thumb.classList.add('filepick__thumb--img');
      };
      reader.readAsDataURL(f);
    }
  }
  const set = (f) => { api.file = f || null; render(); listeners.forEach((fn) => fn(api.file)); };
  input.addEventListener('change', () => set(input.files[0]));
  info.addEventListener('click', (e) => { if (e.target.closest('[data-clear]')) { api.reset(); listeners.forEach((fn) => fn(null)); drop.focus?.(); } });
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) set(f); });
  return api;
}

/** Link (and thumbnail for images) to a protected file URL. opts: { name, mime, label } */
export function fileLink(url, { name = 'Attachment', mime = '', label = '', thumb = true } = {}) {
  if (!url || !/^\/api\/v1\//.test(url)) return '';
  const image = /^image\//.test(mime) || /\.(png|jpe?g|webp)$/i.test(name);
  return html`<a class="file-link ${image && thumb ? 'file-link--img' : ''}" href="${url}" target="_blank" rel="noopener">
    ${image && thumb ? html`<img src="${url}" alt="${label || name}" loading="lazy">` : icon(image ? 'image' : 'paperclip', 15)}
    <span class="file-link__name">${label || name}<span class="sr-only"> (opens in new tab)</span></span></a>`;
}
