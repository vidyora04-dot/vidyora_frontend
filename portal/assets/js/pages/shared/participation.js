// §36 Live participation of one class (GET /classes/:id/participation merged with the attendance roster of
// GET /classes/:id/attendance): who joined the live room, first join / last leave (IST), time in class, sessions and
// the attendance mark. CSV via GET /exports/participation.csv. Used by the admin + teacher classes pages and the
// attendance modal (attendance.manage).
import { api, apiUrl } from '../../core/api.js';
import {
  html, setHtml, icon, openModal, inlineLoading, errorState, emptyState, renderTable, badge, fmtDate, fmtTime, fmtDateTime,
  roleLabel, fmtPercent,
} from '../../core/ui.js';

const ATT_TONE = { present: 'success', late: 'warning', absent: 'danger' };

/** Seconds → "<1 min" / "18 min" / "1 h 05 min". */
export function fmtMinutes(seconds) {
  const s = Number(seconds) || 0;
  if (s <= 0) return '—';
  if (s < 60) return '<1 min';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** Merge the roster (students of the batch) with live participation (anyone who joined). Students first, by name. */
export function mergeParticipation(records = [], participants = []) {
  const byUser = new Map(participants.map((p) => [String(p.user_id), p]));
  const rows = records.map((r) => {
    const p = byUser.get(String(r.student_id));
    byUser.delete(String(r.student_id));
    return { user_id: r.student_id, name: r.name, role: 'student', attendance: r.status || null, ...pickLive(p) };
  });
  const others = [...byUser.values()].map((p) => ({ user_id: p.user_id, name: p.name, role: p.role || '', attendance: null, ...pickLive(p) }));
  others.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return [...others, ...rows];
}

function pickLive(p) {
  if (!p) return { joined: false, first_joined_at: null, last_left_at: null, seconds: 0, sessions: 0, online: false };
  return { joined: true, first_joined_at: p.first_joined_at, last_left_at: p.last_left_at, seconds: Number(p.seconds) || 0, sessions: Number(p.sessions) || 0, online: !!p.online };
}

function timeCell(iso) {
  return iso ? html`<span class="nowrap" title="${fmtDateTime(iso)}">${fmtTime(iso)}</span>` : html`<span class="text-muted">—</span>`;
}

export function openParticipation(cls) {
  const m = openModal({
    title: 'Live participation',
    description: `${cls.title} · ${fmtDate(cls.starts_at)} ${fmtTime(cls.starts_at)} (IST)`,
    size: 'lg',
    body: html`<div id="part-body" aria-live="polite">${inlineLoading(4)}</div>`,
    footer: html`<a class="btn btn--ghost" id="part-csv" href="${apiUrl('/exports/participation.csv', { class_id: cls.id })}" download>${icon('download', 16)} Export CSV</a>
      <button type="button" class="btn btn--ghost" data-refresh>${icon('refresh', 16)} Refresh</button>
      <button type="button" class="btn btn--secondary" data-close>Close</button>`,
  });
  const body = m.el.querySelector('#part-body');

  async function load() {
    setHtml(body, inlineLoading(4));
    try {
      const [p, a] = await Promise.all([
        api.get(`/classes/${encodeURIComponent(cls.id)}/participation`),
        api.get(`/classes/${encodeURIComponent(cls.id)}/attendance`).catch(() => ({ records: [] })),
      ]);
      render(mergeParticipation((a && a.records) || [], (p && p.participants) || []));
    } catch (err) {
      setHtml(body, errorState(err, { compact: true }));
      body.querySelector('[data-retry]')?.addEventListener('click', load, { once: true });
    }
  }

  function render(rows) {
    const students = rows.filter((r) => r.role === 'student');
    const joined = students.filter((r) => r.joined);
    const avg = joined.length ? joined.reduce((s, r) => s + r.seconds, 0) / joined.length : 0;
    const online = rows.filter((r) => r.online).length;
    if (!rows.length) {
      setHtml(body, emptyState({ icon: 'users', title: 'No participants yet', text: 'Nobody has joined the live room, and the batch has no students.', compact: true }));
      return;
    }
    const columns = [
      { label: 'Name', render: (r) => html`<div class="cell-title">${r.name}</div>${r.role !== 'student' ? html`<div class="cell-sub">${roleLabel(r.role)}</div>` : ''}` },
      { label: 'Attendance', render: (r) => (r.role !== 'student' ? html`<span class="text-muted">—</span>` : r.attendance ? badge(r.attendance[0].toUpperCase() + r.attendance.slice(1), ATT_TONE[r.attendance] || '') : badge('Not marked', '')) },
      { label: 'Joined live', render: (r) => (r.joined ? timeCell(r.first_joined_at) : html`<span class="text-muted">Did not join</span>`) },
      { label: 'Left', render: (r) => (r.online ? badge('In the room now', 'live') : r.joined ? timeCell(r.last_left_at) : html`<span class="text-muted">—</span>`) },
      { label: 'Time in class', render: (r) => html`<span class="nowrap">${fmtMinutes(r.seconds)}</span>` },
      { label: 'Sessions', render: (r) => (r.sessions ? String(r.sessions) : '—') },
    ];
    setHtml(body, html`
      <ul class="mini-stats" id="part-summary">
        <li><strong>${joined.length}</strong> of ${students.length} students joined live (${fmtPercent(students.length ? (joined.length / students.length) * 100 : null)})</li>
        <li><strong>${fmtMinutes(avg)}</strong> average time in class</li>
        ${online ? html`<li><strong>${online}</strong> in the room now</li>` : ''}
      </ul>
      ${renderTable({ columns, rows, caption: `Live participation — ${cls.title}`, compact: true })}
      <p class="text-xs text-muted mb-0">Times are IST. “Sessions” counts reconnects. Attendance marks come from the attendance sheet (students who join are marked automatically; a teacher’s mark wins).</p>`);
  }

  m.el.querySelector('[data-refresh]').addEventListener('click', load);
  load();
  return m;
}
