// Safe "markdown-lite" renderer for AI answers.
// The whole input is HTML-escaped FIRST; only then are a few patterns turned into fixed tags:
// **bold**, `inline code`, ``` fenced code blocks ```, "- " / "* " bullet lists, "1. " numbered lists,
// paragraphs and line breaks. No links, images or raw HTML are ever produced (no attributes at all).
import { escapeHtml, raw } from '../../core/html.js';

function inline(escaped) {
  // Split out inline code first so ** inside code stays literal.
  // escapeHtml turns ` into &#96;, so inline code is delimited by that entity.
  return escaped.split(/(&#96;(?:(?!&#96;)[^\n])+&#96;)/g).map((part) => {
    if (/^&#96;(?:(?!&#96;)[^\n])+&#96;$/.test(part)) return `<code>${part.slice(5, -5)}</code>`;
    return part.replace(/\*\*([^*\n](?:[^*\n]|\*(?!\*))*?)\*\*/g, '<strong>$1</strong>');
  }).join('');
}

/** Markdown-lite → HTML string (already safe). */
export function markdownToHtml(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const out = [];
  const lines = src.split('\n');
  let para = [];
  let list = null; // { type: 'ul'|'ol', items: [] }

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map((l) => inline(escapeHtml(l))).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(escapeHtml(i))}</li>`).join('')}</${list.type}>`);
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```/.exec(line);
    if (fence) {
      flushPara(); flushList();
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { code.push(lines[i]); i += 1; }
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue; // closing fence (or end of text while streaming) consumed
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const type = ul ? 'ul' : 'ol';
      if (list && list.type !== type) flushList();
      if (!list) list = { type, items: [] };
      list.items.push((ul || ol)[1]);
      continue;
    }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) { flushPara(); flushList(); out.push(`<p><strong>${inline(escapeHtml(heading[1]))}</strong></p>`); continue; }
    if (list) flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return out.join('');
}

/** SafeHtml for use inside html`` templates. */
export function renderMarkdown(text) {
  return raw(markdownToHtml(text));
}
