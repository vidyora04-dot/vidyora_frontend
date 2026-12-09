// Tiny inline-SVG / CSS charts (no libraries). Every chart has an accessible name and a data-table fallback.
// Single-hue (teal) marks; identity is carried by text labels, never by colour alone.
import { html, raw, escapeHtml, fmtNumber, fmtPercent } from '../../core/ui.js';

let seq = 0;

function tableFallback(caption, rows, { labelHead = 'Label', valueHead = 'Value', fmt = fmtNumber } = {}) {
  return html`<details class="chart-table"><summary>Show as table</summary>
    <div class="table-wrap"><table class="table table--compact"><caption class="sr-only">${caption}</caption>
      <thead><tr><th scope="col">${labelHead}</th><th scope="col">${valueHead}</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><td>${r.label}</td><td>${fmt(r.value)}</td></tr>`)}</tbody></table></div></details>`;
}

function niceMax(v) {
  if (v <= 0) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

/** Rounded-top bar path anchored to the baseline. */
function barPath(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/**
 * Vertical column chart (e.g. registrations by day).
 * data: [{ label, value, full? (tooltip label) }]
 */
export function columnChart({ title, data = [], valueLabel = 'Count', height = 200, fmt = fmtNumber, labelHead = 'Date' }) {
  const id = `chart-${++seq}`;
  const W = 640;
  const H = height;
  const pad = { t: 14, r: 8, b: 26, l: 34 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const max = niceMax(Math.max(0, ...data.map((d) => Number(d.value) || 0)));
  const n = Math.max(1, data.length);
  const slot = iw / n;
  const bw = Math.max(2, Math.min(28, slot - 2)); // 2px gap between neighbours
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const labelEvery = Math.max(1, Math.ceil(n / 8));
  const total = data.reduce((s, d) => s + (Number(d.value) || 0), 0);

  let svg = '';
  ticks.forEach((t) => {
    const y = pad.t + ih - (t / max) * ih;
    svg += `<line class="chart__grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>`;
    svg += `<text x="${pad.l - 6}" y="${y + 4}" text-anchor="end">${escapeHtml(fmt(t))}</text>`;
  });
  data.forEach((d, i) => {
    const v = Number(d.value) || 0;
    const h = (v / max) * ih;
    const x = pad.l + i * slot + (slot - bw) / 2;
    const y = pad.t + ih - h;
    const tip = `${d.full || d.label}: ${fmt(v)} ${valueLabel.toLowerCase()}`;
    // Hit target is the whole column slot (bigger than the mark).
    svg += `<g><title>${escapeHtml(tip)}</title><rect x="${pad.l + i * slot}" y="${pad.t}" width="${slot}" height="${ih}" fill="transparent"/>`;
    if (h > 0) svg += `<path class="chart__bar" d="${barPath(x, y, bw, h)}"/>`;
    svg += '</g>';
    if (i % labelEvery === 0 || i === n - 1) {
      svg += `<text x="${pad.l + i * slot + slot / 2}" y="${H - 8}" text-anchor="middle">${escapeHtml(d.label)}</text>`;
    }
  });
  svg += `<line class="chart__axis" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ih}" y2="${pad.t + ih}"/>`;

  return html`<figure class="mb-0" style="margin:0">
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-t ${id}-d" preserveAspectRatio="xMidYMid meet">
      <title id="${id}-t">${title}</title><desc id="${id}-d">${data.length} values, total ${fmt(total)}. Use “Show as table” for exact numbers.</desc>
      ${raw(svg)}
    </svg>
    ${tableFallback(title, data.map((d) => ({ label: d.full || d.label, value: d.value })), { labelHead, valueHead: valueLabel, fmt })}
  </figure>`;
}

/**
 * Horizontal bars (categories: status, type, course, subject). Labels are text, bars single-hue.
 * rows: [{ label, value }]; percent=true → value is 0..100 and the scale is fixed to 100.
 */
export function hBars({ title, rows = [], percent = false, fmt, valueHead = 'Value', labelHead = 'Category', empty = 'No data yet.' }) {
  const f = fmt || (percent ? (v) => fmtPercent(v) : fmtNumber);
  if (!rows.length) return html`<p class="text-muted text-sm mb-0">${empty}</p>`;
  const max = percent ? 100 : Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  return html`<div role="group" aria-label="${title}">
    <ul class="hbars">${rows.map((r) => {
      const v = Number(r.value) || 0;
      return html`<li class="hbars__row"><span class="hbars__label" title="${r.label}">${r.label}</span>
        <span class="hbars__track" aria-hidden="true"><span class="hbars__fill" style="width:${Math.max(0, Math.min(100, (v / max) * 100))}%"></span></span>
        <span class="hbars__value">${f(r.value)}</span></li>`;
    })}</ul>
    ${tableFallback(title, rows, { labelHead, valueHead, fmt: f })}
  </div>`;
}

/** Ring gauge for a single percentage (attendance rate, average score). */
export function ring(value, { label = '', size = 120 } = {}) {
  const n = Number(value);
  const has = Number.isFinite(n);
  const pct = has ? Math.max(0, Math.min(100, n)) : 0;
  const r = 50;
  const c = 2 * Math.PI * r;
  return html`<div class="gauge">
    <svg class="ring" viewBox="0 0 120 120" width="${size}" height="${size}" role="img" aria-label="${label ? `${label}: ` : ''}${has ? fmtPercent(n, 1) : 'no data'}">
      <circle class="ring__track" cx="60" cy="60" r="${r}" fill="none" stroke-width="12"/>
      ${has ? raw(`<circle class="ring__fill" cx="60" cy="60" r="${r}" fill="none" stroke-width="12" stroke-dasharray="${(pct / 100) * c} ${c}" transform="rotate(-90 60 60)"/>`) : ''}
      <text class="ring__text" x="60" y="67" text-anchor="middle">${has ? fmtPercent(n) : '—'}</text>
    </svg>
    ${label ? html`<span class="text-sm text-muted">${label}</span>` : ''}
  </div>`;
}

/** Object map {key: count} → sorted rows [{label, value}] with nice labels. */
export function mapToRows(obj, labeler = (k) => k) {
  if (!obj) return [];
  if (Array.isArray(obj)) return obj;
  return Object.entries(obj).map(([k, v]) => ({ label: labeler(k), value: Number(v) || 0 })).sort((a, b) => b.value - a.value);
}

/**
 * §36 Line chart for a rate over time (e.g. attendance %). data: [{ label, full?, value|null }] — null = no data that
 * period (the line breaks there; the table says "No classes"). Fixed 0..max scale (default 100 for percentages).
 */
export function lineChart({ title, data = [], valueLabel = 'Rate', height = 200, max = 100, fmt = (v) => fmtPercent(v, 1), labelHead = 'Period', emptyText = 'No data' }) {
  const id = `chart-${++seq}`;
  const W = 640;
  const H = height;
  const pad = { t: 14, r: 12, b: 26, l: 40 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const n = Math.max(1, data.length);
  const step = n > 1 ? iw / (n - 1) : 0;
  const xAt = (i) => pad.l + (n > 1 ? i * step : iw / 2);
  const yAt = (v) => pad.t + ih - (Math.max(0, Math.min(max, v)) / max) * ih;
  const labelEvery = Math.max(1, Math.ceil(n / 8));
  const known = data.filter((d) => d.value !== null && d.value !== undefined && Number.isFinite(Number(d.value)));
  const avg = known.length ? known.reduce((s, d) => s + Number(d.value), 0) / known.length : null;

  let svg = '';
  [0, 0.5, 1].forEach((f) => {
    const y = pad.t + ih - f * ih;
    svg += `<line class="chart__grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>`;
    svg += `<text x="${pad.l - 6}" y="${y + 4}" text-anchor="end">${escapeHtml(fmt(max * f).replace(/\.0%$/, '%'))}</text>`;
  });
  // contiguous runs of known values → one path each
  let run = [];
  const flush = () => {
    if (run.length > 1) svg += `<path class="chart__line" d="${run.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')}"/>`;
    run = [];
  };
  data.forEach((d, i) => {
    const has = d.value !== null && d.value !== undefined && Number.isFinite(Number(d.value));
    if (has) run.push([xAt(i), yAt(Number(d.value))]); else flush();
  });
  flush();
  data.forEach((d, i) => {
    const has = d.value !== null && d.value !== undefined && Number.isFinite(Number(d.value));
    const tip = `${d.full || d.label}: ${has ? fmt(Number(d.value)) : emptyText}`;
    const slot = n > 1 ? step : iw;
    svg += `<g><title>${escapeHtml(tip)}</title><rect x="${xAt(i) - slot / 2}" y="${pad.t}" width="${slot}" height="${ih}" fill="transparent"/>`;
    if (has) svg += `<circle class="chart__dot" cx="${xAt(i).toFixed(1)}" cy="${yAt(Number(d.value)).toFixed(1)}" r="${n > 40 ? 2 : 3.5}"/>`;
    svg += '</g>';
    if (i % labelEvery === 0 || i === n - 1) svg += `<text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${escapeHtml(d.label)}</text>`;
  });
  svg += `<line class="chart__axis" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ih}" y2="${pad.t + ih}"/>`;

  return html`<figure style="margin:0">
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-t ${id}-d" preserveAspectRatio="xMidYMid meet">
      <title id="${id}-t">${title}</title><desc id="${id}-d">${known.length} of ${data.length} periods with data${avg === null ? '' : `, average ${fmt(avg)}`}. Use “Show as table” for exact numbers.</desc>
      ${raw(svg)}
    </svg>
    ${tableFallback(title, data.map((d) => ({ label: d.full || d.label, value: d.value })), { labelHead, valueHead: valueLabel, fmt: (v) => (v === null || v === undefined ? emptyText : fmt(v)) })}
  </figure>`;
}
