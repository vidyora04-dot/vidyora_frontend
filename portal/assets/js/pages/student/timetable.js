// Timetable: upcoming/past classes grouped by date (IST); Join for live/near classes, recording link for completed.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import {
  html, setHtml, withStates, loadingState, icon, emptyState, renderTabs, bindTabs, fmtTime, fmtWeekday,
  istDateKey, safeUrl, badge, getQuery, setQuery,
} from '../../core/ui.js';
import { joinButton, classMeta, classStatusBadge, classStart, bindStudentJoin } from '../shared/render.js';

const { content } = await bootPage({ area: 'student', page: 'timetable', permission: 'student.self', title: 'Timetable' });
const q = getQuery();
const state = { scope: q.scope === 'past' ? 'past' : 'upcoming' };

setHtml(content, html`${pageHeader('Timetable', 'All times are in IST. You can join a class from 15 minutes before it starts.',
  html`<a class="btn btn--secondary" href="${apiUrl('/student/calendar.ics')}" download="vidyora-classes.ics" title="Download an .ics file — import it into Google Calendar, Outlook or Apple Calendar">${icon('calendarPlus', 16)} Add to calendar (.ics)</a>`)}
  <p class="text-xs text-muted" style="margin-top:-8px">The calendar file lists your upcoming classes — import it into Google Calendar, Outlook or Apple Calendar. Download it again after new classes are scheduled.</p>
  <div id="tabs">${renderTabs([{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past & recordings' }], state.scope, 'Timetable')}</div>
  <div id="list" aria-live="polite"></div>`);
const list = content.querySelector('#list');
bindStudentJoin(list);
bindTabs(content.querySelector('#tabs'), (v) => { state.scope = v; load(); });

let lastItems = null;
function render(items) {
  lastItems = items;
  if (!items.length) {
    setHtml(list, html`<div class="card">${emptyState({ icon: 'calendar', title: state.scope === 'upcoming' ? 'No upcoming classes' : 'No past classes yet',
      text: state.scope === 'upcoming' ? 'When your teachers schedule classes, they’ll appear here.' : 'Completed classes and their recordings will appear here.' })}</div>`);
    return;
  }
  const groups = new Map();
  items.forEach((c) => { const k = istDateKey(c.starts_at); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); });
  const today = istDateKey(new Date());
  const tomorrow = istDateKey(new Date(Date.now() + 86400e3));
  setHtml(list, html`${[...groups.entries()].map(([key, cls]) => html`<section class="date-group" aria-label="${fmtWeekday(cls[0].starts_at)}">
    <h2 class="date-group__title ${key === today ? 'date-group__title--today' : ''}">${key === today ? 'Today · ' : key === tomorrow ? 'Tomorrow · ' : ''}${fmtWeekday(cls[0].starts_at)}</h2>
    <div class="card"><ul class="list">${cls.map((c) => {
      const rec = safeUrl(c.recording_url);
      return html`<li class="list__item">
        <div style="width:78px;flex:none"><div class="list__title">${fmtTime(c.starts_at)}</div><div class="text-xs text-muted">${c.duration_min || 60} min</div></div>
        <div class="list__main"><div class="list__title">${c.title} ${c.is_free ? badge('Free', 'teal') : ''}</div>
          <div class="list__meta">${classMeta(c).map((m) => html`<span>${m}</span>`)}</div></div>
        <div class="list__aside">${classStatusBadge(c)}
          ${state.scope === 'upcoming' ? joinButton(c, { student: true })
            : rec && /^\/portal\/recording(\.html)?\?/.test(String(c.recording_url)) ? html`<a class="btn btn--secondary btn--sm" href="${c.recording_url}" data-watch-recording>${icon('play', 15)} Watch recording</a>`
            : rec ? html`<a class="btn btn--secondary btn--sm" href="${rec}" target="_blank" rel="noopener noreferrer">${icon('play', 15)} Watch recording<span class="sr-only"> (new tab)</span></a>`
            : html`<span class="text-xs text-muted">${c.status === 'cancelled' ? 'Cancelled' : 'Recording not available'}</span>`}
        </div></li>`;
    })}</ul></div></section>`)}`);
}

function load() {
  setQuery({ scope: state.scope === 'past' ? 'past' : '' });
  return withStates(list, async () => {
    const d = await api.get('/student/classes', { scope: state.scope });
    const items = Array.isArray(d) ? d : (d && d.items) || [];
    return items.sort((a, b) => (state.scope === 'upcoming' ? classStart(a) - classStart(b) : classStart(b) - classStart(a)));
  }, render, { skeleton: loadingState({ rows: 5 }) });
}
load();
setInterval(() => { if (lastItems && state.scope === 'upcoming' && !document.body.classList.contains('has-modal')) render(lastItems); }, 30e3);
