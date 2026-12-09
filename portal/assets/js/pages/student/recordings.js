// Student: recorded lessons library, grouped by course then subject.
import { bootPage, pageHeader } from '../../core/shell.js';
import { fetchAll } from '../../core/api.js';
import {
  html, setHtml, withStates, loadingState, icon, emptyState, fmtDate, debounce, getQuery, setQuery, setSelectOptions, pick, meter, badge,
} from '../../core/ui.js';
import { enrolledCourses } from './common.js';
import { fmtDuration, getPosition, isWatched } from '../shared/recording-utils.js';

const { content } = await bootPage({ area: 'student', page: 'recordings', permission: 'student.self', title: 'Recorded lessons' });
const q = getQuery();
const state = { course_id: q.course_id || '', search: q.search || '' };
let coursesLoaded = false;

setHtml(content, html`${pageHeader('Recorded lessons', 'Watch recordings of your classes any time. Your place in each video is remembered on this device.')}
  <div class="toolbar" role="search">
    <div class="field field--grow"><label for="sr-search">Search</label>
      <div class="input-icon">${icon('search', 16)}<input id="sr-search" class="input" type="search" placeholder="Search by title" value="${state.search}"></div></div>
    <div class="field"><label for="sr-course">Course</label><select id="sr-course" class="select"><option value="">All my courses</option></select></div>
  </div>
  <div id="sr-list" aria-live="polite"></div>`);

const list = content.querySelector('#sr-list');
const courseSel = content.querySelector('#sr-course');
content.querySelector('#sr-search').addEventListener('input', debounce((e) => { state.search = e.target.value.trim(); load(); }, 300));
courseSel.addEventListener('change', (e) => { state.course_id = e.target.value; load(); });

function progressOf(r) {
  if (isWatched(r.id)) return { watched: true, pct: 100 };
  const pos = getPosition(r.id);
  const dur = Number(r.duration_sec) || 0;
  if (!pos || !dur) return { watched: false, pct: 0 };
  return { watched: false, pct: Math.min(99, Math.round((pos / dur) * 100)) };
}

function card(r, deep = false) {
  const p = progressOf(r);
  const subject = pick(r, 'subject_name', 'subject_title');
  return html`<article class="card card--pad rec-card" data-recording-id="${r.id}">
    <div class="row row--between">
      <span class="rec-card__date text-xs text-muted">${fmtDate(pick(r, 'recorded_at', 'created_at'))}</span>
      ${p.watched ? html`<span data-watched="1">${badge('Watched', 'success')}</span>` : (r.source === 'external' ? badge('Link', 'info') : '')}
    </div>
    ${deep ? html`<h4 class="rec-card__title">${r.title || 'Untitled recording'}</h4>` : html`<h3 class="rec-card__title">${r.title || 'Untitled recording'}</h3>`}
    <div class="text-sm text-muted">${[subject, pick(r, 'batch_name'), pick(r, 'teacher_name', 'created_by_name') ? `by ${pick(r, 'teacher_name', 'created_by_name')}` : ''].filter(Boolean).join(' · ') || 'General'}</div>
    <div class="text-sm">${icon('clock', 14)} ${fmtDuration(r.duration_sec)}</div>
    ${!p.watched && p.pct > 0 ? html`<div class="rec-card__progress" data-progress="${p.pct}">${meter(p.pct, { label: `Watched ${p.pct}%`, tone: 'good' })}</div>` : ''}
    <div class="rec-card__foot">
      <a class="btn btn--primary btn--sm" href="/portal/recording.html?id=${encodeURIComponent(r.id)}" data-rec-watch="${r.id}">${icon('play', 15)} ${p.pct > 0 && !p.watched ? 'Continue' : 'Watch'}<span class="sr-only"> ${r.title}</span></a>
    </div>
  </article>`;
}

function group(items) {
  const courses = new Map();
  items.forEach((r) => {
    const cKey = String(pick(r, 'course_id') ?? pick(r, 'course_title') ?? '');
    if (!courses.has(cKey)) courses.set(cKey, { title: pick(r, 'course_title', 'course_name') || 'Other recordings', subjects: new Map() });
    const c = courses.get(cKey);
    const sName = pick(r, 'subject_name', 'subject_title') || 'General';
    if (!c.subjects.has(sName)) c.subjects.set(sName, []);
    c.subjects.get(sName).push(r);
  });
  return [...courses.values()];
}

function load() {
  setQuery(state);
  return withStates(list, async () => {
    if (!coursesLoaded) {
      const courses = await enrolledCourses().catch(() => []);
      setSelectOptions(courseSel, courses.map((c) => ({ value: c.id, label: c.title })), { placeholder: 'All my courses', value: state.course_id });
      coursesLoaded = true;
    }
    // Every page (the API pages at 20 by default) — the library is grouped by course/subject, not paginated.
    const items = await fetchAll('/student/recordings', { course_id: state.course_id, search: state.search }, 1000);
    return items.slice().sort((a, b) => new Date(pick(b, 'recorded_at', 'created_at') || 0) - new Date(pick(a, 'recorded_at', 'created_at') || 0));
  }, (items) => {
    if (!items.length) {
      setHtml(list, html`<div class="card" id="sr-empty">${emptyState({ icon: 'video', title: 'No recordings yet',
        text: state.search || state.course_id ? 'Try clearing the filters.' : 'When your teachers record a class, you can watch it here.' })}</div>`);
      return;
    }
    const groups = group(items);
    setHtml(list, html`${groups.map((c, ci) => html`<section class="rec-group" aria-labelledby="sr-c-${ci}">
      <h2 class="rec-group__title" id="sr-c-${ci}">${c.title}</h2>
      ${[...c.subjects.entries()].map(([name, recs]) => {
        const titled = c.subjects.size > 1 || name !== 'General';
        return html`<div class="rec-subgroup">
        ${titled ? html`<h3 class="rec-subgroup__title">${name} <span class="text-muted text-sm">(${recs.length})</span></h3>` : ''}
        <div class="grid grid-auto">${recs.map((r) => card(r, titled))}</div>
      </div>`;
      })}
    </section>`)}`);
  }, { skeleton: loadingState({ rows: 4 }) });
}

// Coming back from the player (bfcache): refresh the progress shown on the cards.
window.addEventListener('pageshow', (e) => { if (e.persisted) load(); });

load();
