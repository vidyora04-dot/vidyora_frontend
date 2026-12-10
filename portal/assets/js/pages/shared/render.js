// Rendering helpers shared by several pages (class lists, join button logic, enquiry list).
import { html, icon, safeLink, fmtTime, fmtDate, fmtRelative, dateParts, statusBadge, badge, safeUrl, pick, emptyState, titleCase, delegate, toast, friendlyError } from '../../core/ui.js';
import { api } from '../../core/api.js';

const JOIN_WINDOW_MIN = 15;

export function classStart(c) { return new Date(c.starts_at).getTime(); }
export function classEnd(c) { return classStart(c) + (Number(c.duration_min) || 60) * 60e3; }

/**
 * Whether a student/teacher can join now: status not cancelled/completed, and either status is `live`, the API's
 * `can_join` is true, or now is between `join_opens_at` (default 15 min before start) and the end of the class.
 * Staff need a link (join_url / meeting_url); students always get theirs from POST /student/classes/:id/join.
 */
/** v4: true when "Join" opens the built-in VIDYORA Live room (same tab) instead of an external meeting link. */
export function isLiveRoom(c) {
  if (!c) return false;
  if (c.meeting_provider) return c.meeting_provider === 'vidyora_live';
  return /^\/portal\/live(\.html)?\?/.test(String(c.join_url || ''));
}

/** §38 provider keys whose meetings VIDYORA creates at Zoom / Google Meet / Microsoft Teams. */
export const PROVIDER_MEETINGS = ['zoom', 'google_meet', 'teams'];
const PROVIDER_NAMES = { vidyora_live: 'VIDYORA Live', jitsi: 'Jitsi Meet', zoom: 'Zoom', google_meet: 'Google Meet', teams: 'Microsoft Teams', external: 'Other link' };
export function providerName(key) { return PROVIDER_NAMES[key] || (key ? titleCase(key) : ''); }
/** True when the class runs on a connected provider (Zoom / Meet / Teams). */
export function isProviderMeeting(c) { return !!c && (PROVIDER_MEETINGS.includes(c.meeting_provider) || !!(c.meeting && PROVIDER_MEETINGS.includes(c.meeting.provider))); }

export function joinState(c, now = Date.now(), { student = false } = {}) {
  const url = safeLink(c.join_url) || safeUrl(c.meeting_url);
  const status = String(c.status || 'scheduled');
  if (status === 'cancelled') return { can: false, reason: 'Cancelled' };
  if (status === 'completed' || now > classEnd(c)) return { can: false, reason: 'Class ended' };
  // Student class shapes (§21) carry join_opens_at + can_join (computed at fetch time); the clock check keeps a
  // list that stays open for a while up to date. Staff lists fall back to the 15-minute window.
  const opensAt = c.join_opens_at ? Date.parse(c.join_opens_at) : classStart(c) - JOIN_WINDOW_MIN * 60e3;
  const inWindow = status === 'live' || c.can_join === true || Number(c.can_join) === 1 || (now >= opensAt && now <= classEnd(c));
  if (!inWindow) return { can: false, reason: c.join_opens_at ? `Opens ${fmtTime(c.join_opens_at)}` : `Starts ${fmtTime(c.starts_at)}` };
  // Students join through POST /student/classes/:id/join (records attendance, returns the link).
  if (student) return { can: true, url: '', live: status === 'live' || now >= classStart(c) };
  if (!url) return { can: false, reason: 'Link not added yet' };
  return { can: true, url, live: status === 'live' || now >= classStart(c) };
}

export function joinButton(c, { size = 'sm', student = false } = {}) {
  const st = joinState(c, Date.now(), { student });
  if (st.can && student) {
    const live = isLiveRoom(c);
    return html`<button type="button" class="btn btn--primary ${size === 'sm' ? 'btn--sm' : ''}" data-join-class="${c.id}" data-title="${c.title}" data-live="${live ? '1' : ''}">${icon('video', 16)} Join class${live ? '' : html`<span class="sr-only"> (opens in new tab)</span>`}</button>`;
  }
  if (st.can && isLiveRoom(c)) {
    return html`<a class="btn btn--primary ${size === 'sm' ? 'btn--sm' : ''}" href="${st.url}" data-live-room="${c.id}">${icon('video', 16)} ${st.live ? 'Join live room' : 'Open live room'}</a>`;
  }
  if (st.can) {
    return html`<a class="btn btn--primary ${size === 'sm' ? 'btn--sm' : ''}" href="${st.url}" target="_blank" rel="noopener noreferrer">${icon('video', 16)} Join class<span class="sr-only"> (opens in new tab)</span></a>`;
  }
  return html`<button type="button" class="btn btn--secondary ${size === 'sm' ? 'btn--sm' : ''}" disabled title="${st.reason}">${icon('clock', 16)} ${st.reason}</button>`;
}

export function classMeta(c) {
  return [
    pick(c, 'course_title', 'course_name'),
    pick(c, 'batch_name'),
    pick(c, 'subject_name', 'subject'),
    pick(c, 'teacher_name') ? `with ${c.teacher_name}` : null,
    PROVIDER_MEETINGS.includes(c.meeting_provider) ? `on ${providerName(c.meeting_provider)}` : null, // §38
  ].filter(Boolean);
}

/** Status badge for a class (shows LIVE if within its time window even if status still `scheduled`). */
export function classStatusBadge(c) {
  const now = Date.now();
  if (c.status === 'live' || (c.status === 'scheduled' && now >= classStart(c) && now <= classEnd(c))) return statusBadge('live', 'Live');
  return statusBadge(c.status || 'scheduled');
}

/** Compact list of classes (dashboards). opts: { join: bool, empty: {...} } */
export function classList(items, { join = false, student = false, empty = {}, actions } = {}) {
  if (!items || !items.length) {
    return emptyState({ icon: 'calendar', title: 'No upcoming classes', text: 'Scheduled classes will show up here.', compact: true, ...empty });
  }
  return html`<ul class="list">${items.map((c) => {
    const d = dateParts(c.starts_at);
    return html`<li class="list__item">
      <span class="date-chip" aria-hidden="true"><span class="date-chip__d">${d.day}</span><span class="date-chip__m">${d.month}</span></span>
      <div class="list__main">
        <div class="list__title">${c.title} ${c.is_free ? badge('Free', 'teal') : ''}</div>
        <div class="list__meta"><span>${fmtDate(c.starts_at)} · ${fmtTime(c.starts_at)} (${fmtRelative(c.starts_at)})</span>
          ${classMeta(c).map((m) => html`<span>${m}</span>`)}</div>
      </div>
      <div class="list__aside">${classStatusBadge(c)}${join ? joinButton(c, { student }) : ''}${actions ? actions(c) : ''}</div>
    </li>`;
  })}</ul>`;
}

export function enquiryList(items) {
  if (!items || !items.length) return emptyState({ icon: 'inbox', title: 'No enquiries yet', text: 'New leads from the website appear here.', compact: true });
  return html`<ul class="list">${items.map((e) => html`<li class="list__item">
    <span class="avatar" aria-hidden="true">${icon(e.type === 'contact' ? 'phone' : 'video', 16)}</span>
    <div class="list__main">
      <div class="list__title">${e.name} <span class="text-muted text-sm">· ${titleCase(e.type || 'contact')}</span></div>
      <div class="list__meta"><span>${e.phone}</span>${e.course_interest ? html`<span>${e.course_interest}</span>` : ''}<span>${fmtRelative(e.created_at)}</span></div>
    </div>
    <div class="list__aside">${statusBadge(e.status || 'new')}</div>
  </li>`)}</ul>`;
}

export function statTile({ label, value, icon: ic, tone = '', href }) {
  const inner = html`<span class="stat__icon ${tone ? `stat__icon--${tone}` : ''}" aria-hidden="true">${icon(ic, 22)}</span>
    <span><span class="stat__value">${value ?? '—'}</span><br><span class="stat__label">${label}</span></span>`;
  return href ? html`<a class="stat" href="${href}">${inner}</a>` : html`<div class="stat">${inner}</div>`;
}


/**
 * Wire student "Join class" buttons inside root: POST /student/classes/:id/join → open join_url (VIDYORA Live room or
 * external link; falls back to meeting_url) in a new tab. Students never get meeting links from class lists.
 * A blank tab is opened synchronously (inside the click) so popup blockers allow it, then pointed at the link.
 * 409 (outside the join window) shows the server message.
 */
export function bindStudentJoin(root) {
  delegate(root, 'click', '[data-join-class]', async (e, el) => {
    if (el.disabled) return;
    const liveRoom = el.dataset.live === '1'; // v4: VIDYORA Live opens in this tab — no blank popup needed
    const tab = liveRoom ? null : window.open('', '_blank');
    el.disabled = true;
    try {
      const res = await api.post(`/student/classes/${el.dataset.joinClass}/join`, {});
      // v4: join_url is the VIDYORA Live room (/portal/live?class=…) or an external link; meeting_url is the v2 field.
      const url = safeLink(res && res.join_url) || safeUrl(res && res.meeting_url);
      if (!url) throw Object.assign(new Error('The meeting link for this class isn’t available yet. Please try again in a minute.'), { code: 'NO_LINK' });
      if (res && (res.meeting_provider === 'vidyora_live' || /^\/portal\/live(\.html)?\?/.test(String(res.join_url || '')))) {
        if (tab && !tab.closed) tab.close();
        window.location.assign(url);
        return;
      }
      if (liveRoom) {
        const w = window.open(url, '_blank');
        if (w) { try { w.opener = null; } catch { /* ignore */ } } else window.location.assign(url);
      } else if (tab && !tab.closed) {
        try { tab.opener = null; } catch { /* ignore */ }
        tab.location.href = url;
      } else {
        window.open(url, '_blank', 'noopener');
      }
      toast(`Joining “${el.dataset.title || 'class'}” — your attendance is recorded.`);
    } catch (err) {
      if (tab && !tab.closed) tab.close();
      toast(err && err.status === 409 ? (err.message || 'You can’t join this class right now.') : friendlyError(err, 'Could not join the class.'), err && err.status === 409 ? 'warning' : 'error');
    } finally {
      el.disabled = false;
    }
  });
}
