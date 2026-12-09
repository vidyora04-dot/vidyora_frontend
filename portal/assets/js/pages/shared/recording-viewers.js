// §36 Recording analytics on the player page (staff with recordings.read / recordings.manage, in scope):
// GET /recordings/:id/views → who watched, how often (one view per viewer per IST/UTC day), last viewed; plus
// "X of N enrolled students watched" and who has not watched yet when the recording belongs to a batch the
// viewer can open (GET /batches/:id, batches.read).
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, inlineLoading, renderTable, roleLabel, fmtDateTime, fmtRelative, fmtNumber, fmtPercent,
} from '../../core/ui.js';

export function canSeeViewers(user) {
  return hasPermission(user, 'recordings.read') || hasPermission(user, 'recordings.manage');
}

/** Render the viewers card into `el` (a <section>) for recording `r`. */
export function mountViewers(el, user, r) {
  const load = () => withStates(el, async () => {
    const [views, batch] = await Promise.all([
      api.get(`/recordings/${encodeURIComponent(r.id)}/views`),
      r.batch_id && hasPermission(user, 'batches.read') ? api.get(`/batches/${encodeURIComponent(r.batch_id)}`).catch(() => null) : Promise.resolve(null),
    ]);
    return { views: Array.isArray(views) ? views : [], batch };
  }, ({ views, batch }) => {
    const total = views.reduce((s, v) => s + (Number(v.views) || 0), 0);
    const last = views.reduce((m, v) => (v.last_viewed_at && (!m || v.last_viewed_at > m) ? v.last_viewed_at : m), null);
    const roster = batch && Array.isArray(batch.students) ? batch.students.filter((s) => s.status === 'active') : null;
    const watched = new Set(views.map((v) => String(v.user_id)));
    const missing = roster ? roster.filter((s) => !watched.has(String(s.id))) : [];
    const studentsWatched = roster ? roster.length - missing.length : null;
    const columns = [
      { label: 'Viewer', render: (v) => html`<div class="cell-title">${v.name || 'Former user'}</div>` },
      { label: 'Role', render: (v) => (v.role ? roleLabel(v.role) : '—') },
      { label: 'Views', render: (v) => fmtNumber(v.views) },
      { label: 'Last viewed', render: (v) => html`<div class="nowrap">${fmtDateTime(v.last_viewed_at)}</div><div class="cell-sub">${fmtRelative(v.last_viewed_at)}</div>` },
    ];
    setHtml(el, html`<div class="card__header"><h2 id="rec-viewers-h">${icon('eye', 16)} Viewers</h2>
        <button type="button" class="btn btn--ghost btn--sm" data-viewers-refresh>${icon('refresh', 15)} Refresh</button></div>
      <div class="card__body">
        <ul class="mini-stats" id="rec-viewers-summary">
          <li><strong>${fmtNumber(views.length)}</strong> unique viewer${views.length === 1 ? '' : 's'}</li>
          <li><strong>${fmtNumber(total)}</strong> view${total === 1 ? '' : 's'}</li>
          ${roster ? html`<li><strong>${studentsWatched}</strong> of ${roster.length} enrolled students watched (${fmtPercent(roster.length ? (studentsWatched / roster.length) * 100 : null)})</li>` : ''}
          <li><span class="text-muted">Last viewed:</span>&nbsp;${last ? fmtDateTime(last) : 'never'}</li>
        </ul>
        ${renderTable({ columns, rows: views, caption: `Viewers of ${r.title || 'this recording'}`, compact: true,
          empty: { icon: 'eye', title: 'No views yet', text: 'Views appear here once someone plays the recording.' } })}
        ${missing.length ? html`<details class="mt-4" id="rec-not-watched"><summary>Not watched yet (${missing.length})</summary>
          <ul class="text-sm" style="margin:8px 0 0;padding-left:18px">${missing.map((s) => html`<li>${s.name}</li>`)}</ul></details>` : ''}
        <p class="text-xs text-muted mb-0 mt-4">A view is counted once per person per day when playback starts. Times in IST.</p>
      </div>`);
    el.querySelector('[data-viewers-refresh]')?.addEventListener('click', load, { once: true });
  }, { skeleton: html`<div class="card__header"><h2>${icon('eye', 16)} Viewers</h2></div><div class="card__body">${inlineLoading(3)}</div>`, compact: true });
  load();
}
