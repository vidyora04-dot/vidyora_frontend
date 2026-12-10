// Live class schedule manager shared by admin and teacher pages.
import { pageHeader } from '../../core/shell.js';
import { api, apiUrl } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, loadingState, renderTable, renderPagination, renderTabs, bindTabs,
  formDialog, confirmDialog, toast, toastError, badge, fmtDate, fmtTime, delegate, getQuery, setQuery,
  isoToIstInput, safeUrl, setSelectOptions, titleCase, pick, bindCopy, withBusy,
} from '../../core/ui.js';
import { openAttendance } from './attendance.js';
import { openParticipation } from './participation.js';
import { classStatusBadge, classStart, classEnd, isLiveRoom, providerName, PROVIDER_MEETINGS } from './render.js';
import { visiblePoller } from './recording-utils.js';
import { CLASS_STATUSES } from './constants.js';
import { allBatches, subjectsForCourse } from './lookups.js';

export function classesPage({ user, content, area }) {
  const canManage = hasPermission(user, 'classes.manage');
  const canAttendance = hasPermission(user, 'attendance.manage');
  const q = getQuery();
  const state = { scope: q.scope === 'past' ? 'past' : 'upcoming', batch_id: q.batch_id || '', page: Number(q.page) || 1, limit: 20 };
  let batches = [];
  let rowsById = new Map();
  let available = null; // §38 GET /integrations/available (cached after the first success)
  let poller = null;
  let loadSeq = 0;
  let burstUntil = 0; // poll for a short while after Retry / Check now even when nothing is pending yet

  setHtml(content, html`
    ${pageHeader(area === 'teacher' ? 'My classes' : 'Live classes', 'All times are in IST (Asia/Kolkata).',
      html`<a class="btn btn--secondary" href="${apiUrl('/classes/calendar.ics')}" download="vidyora-classes.ics" title="Download an .ics file — import it into Google Calendar, Outlook or Apple Calendar">${icon('calendarPlus', 16)} Add to calendar (.ics)</a>
        ${canManage ? html`<button type="button" class="btn btn--primary" data-action="create">${icon('plus', 16)} Schedule class</button>` : ''}`)}
    <div id="tabs">${renderTabs([{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }], state.scope, 'Schedule')}</div>
    <div class="toolbar">
      <div class="field"><label for="cl-batch">Batch</label><select id="cl-batch" class="select"><option value="">All batches</option></select></div>
    </div>
    <section class="card" id="list" aria-live="polite"></section>`);

  const list = content.querySelector('#list');
  const batchSel = content.querySelector('#cl-batch');
  bindTabs(content.querySelector('#tabs'), (v) => { state.scope = v; state.page = 1; load(); });
  batchSel.addEventListener('change', (e) => { state.batch_id = e.target.value; state.page = 1; load(); });

  async function fetchClasses() {
    if (!batches.length) {
      batches = await allBatches().catch(() => []);
      setSelectOptions(batchSel, batches.map((b) => ({ value: b.id, label: `${b.name}${b.course_title ? ` — ${b.course_title}` : ''}` })), { placeholder: 'All batches', value: state.batch_id });
    }
    const now = new Date().toISOString();
    const params = { batch_id: state.batch_id, page: state.page, limit: state.limit };
    if (state.scope === 'upcoming') params.from = new Date(Date.now() - 3 * 3600e3).toISOString(); // include classes in progress
    else params.to = now;
    // Past: newest first across pages (sort=desc, §31), so page 1 holds the most recent classes.
    if (state.scope !== 'upcoming') params.sort = 'desc';
    const res = await api.list('/classes', params);
    let items = res.items;
    const t = Date.now();
    if (state.scope === 'upcoming') {
      items = items.filter((c) => classStart(c) + (Number(c.duration_min) || 60) * 60e3 >= t || c.status === 'live');
      items.sort((a, b) => classStart(a) - classStart(b));
    } else {
      items = items.filter((c) => classStart(c) < t);
      items.sort((a, b) => classStart(b) - classStart(a));
    }
    return { items, meta: res.meta };
  }

  const batchOf = (c) => batches.find((b) => String(b.id) === String(c.batch_id));

  /* §38 provider meeting state (Zoom / Google Meet / Teams): badge, Retry, recording import + Check now. */
  const REC_LABEL = { importing: 'Importing recording…', imported: 'Recording imported', not_found: 'No recording found', failed: 'Import failed' };
  const REC_TONE = { waiting: 'info', importing: 'warning', imported: 'success', not_found: '', failed: 'danger' };
  function meetingCell(c) {
    const m = c.meeting;
    if (!m) return '';
    const name = providerName(m.provider || c.meeting_provider);
    const st = m.status || 'pending';
    const cancelled = c.status === 'cancelled';
    const stateBadge = cancelled ? ''
      : st === 'ready' ? html`<span class="badge badge--success" data-meeting-status="ready">Meeting ready</span>`
        : st === 'failed' ? html`<span class="badge badge--danger" data-meeting-status="failed" title="${m.error || 'The meeting could not be created.'}">Meeting failed</span>`
          : html`<span class="badge badge--warning" data-meeting-status="pending">Creating meeting…</span>`;
    const rs = m.recording_status || 'none';
    const ended = c.status === 'completed' || classEnd(c) <= Date.now();
    const recLabel = rs === 'waiting' ? `Recording: waiting for ${name}` : REC_LABEL[rs];
    const recHtml = !recLabel ? ''
      : rs === 'imported' && m.recording_id
        ? html`<a class="badge badge--success" data-recording-status="imported" href="/portal/recording?id=${encodeURIComponent(m.recording_id)}">${icon('play', 12)} Recording imported</a>`
        : html`<span class="badge ${REC_TONE[rs] ? `badge--${REC_TONE[rs]}` : ''}" data-recording-status="${rs}" ${m.recording_error ? html`title="${m.recording_error}"` : ''}>${recLabel}</span>`;
    const canCheck = canManage && !cancelled && st === 'ready' && (['waiting', 'not_found', 'failed'].includes(rs) || (rs === 'none' && ended));
    return html`<div class="meet-state" data-meeting="${c.id}">
        <span class="badge badge--navy" data-provider="${m.provider || c.meeting_provider || ''}">${name}</span>${stateBadge}
        ${canManage && !cancelled && st === 'failed' ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="meeting-retry" data-id="${c.id}" aria-label="Retry creating the ${name} meeting for ${c.title}">${icon('refresh', 14)} Retry</button>` : ''}
      </div>
      ${!cancelled && st === 'failed' && m.error ? html`<div class="cell-sub text-danger meet-state__err">${m.error}</div>` : ''}
      ${recHtml || canCheck ? html`<div class="meet-state">${recHtml}
        ${canCheck ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="recording-check" data-id="${c.id}" aria-label="Check now for the ${name} recording of ${c.title}">${icon('refresh', 14)} Check now</button>` : ''}</div>` : ''}
      ${rs === 'failed' && m.recording_error ? html`<div class="cell-sub text-danger meet-state__err">${m.recording_error}</div>` : ''}`;
  }
  const isBusyRow = (c) => !!c.meeting && c.status !== 'cancelled' && (c.meeting.status === 'pending' || c.meeting.recording_status === 'importing');

  function schedulePoll(items) {
    if (poller) { poller.stop(); poller = null; }
    if (!items.some(isBusyRow) && Date.now() >= burstUntil) return;
    poller = visiblePoller(async () => {
      if (document.body.classList.contains('has-modal')) return; // don't re-render under an open dialog
      const seq = loadSeq;
      const next = await fetchClasses();
      if (seq === loadSeq) renderList(next);
    }, 5000);
  }
  window.addEventListener('pagehide', () => { if (poller) poller.stop(); });

  function load() {
    setQuery({ scope: state.scope === 'past' ? 'past' : '', batch_id: state.batch_id, page: state.page > 1 ? state.page : '' });
    loadSeq += 1;
    if (poller) { poller.stop(); poller = null; }
    return withStates(list, fetchClasses, renderList);
  }

  function renderList({ items, meta }) {
      rowsById = new Map(items.map((c) => [String(c.id), c]));
      const columns = [
        { label: 'When', render: (c) => html`<div class="cell-title nowrap">${fmtDate(c.starts_at)}</div><div class="cell-sub nowrap">${fmtTime(c.starts_at)} · ${c.duration_min || 60} min</div>` },
        { label: 'Class', render: (c) => html`<div class="cell-title">${c.title} ${c.is_free ? badge('Free demo', 'teal') : ''}</div><div class="cell-sub">${pick(c, 'subject_name') || 'General'}</div>` },
        { label: 'Batch', render: (c) => html`<div>${pick(c, 'batch_name') || batchOf(c)?.name || '—'}</div><div class="cell-sub">${pick(c, 'course_title') || batchOf(c)?.course_title || ''}</div>` },
        { label: 'Status', render: (c) => classStatusBadge(c) },
        { label: 'Links', render: (c) => {
          const liveRoom = isLiveRoom(c) && !['completed', 'cancelled'].includes(c.status) ? `/portal/live?class=${c.id}` : '';
          const meet = isLiveRoom(c) ? '' : safeUrl(c.join_url || c.meeting_url);
          const rec = safeUrl(c.recording_url);
          return html`<div style="display:grid;gap:4px;min-width:0">
            ${meetingCell(c)}
            ${liveRoom ? html`<div><a class="btn btn--ghost btn--sm" href="${liveRoom}" data-live-room="${c.id}">${icon('video', 15)} ${c.status === 'live' ? 'Join live room' : 'Live room'}</a></div>` : ''}
            ${meet ? html`<div class="link-box">
              <a class="btn btn--ghost btn--sm" href="${meet}" target="_blank" rel="noopener noreferrer" title="${meet}">${icon('video', 15)} ${c.status === 'live' ? 'Join meeting' : 'Meeting'}<span class="sr-only"> (opens in new tab)</span></a>
              <button type="button" class="btn btn--ghost btn--sm btn--icon" data-copy="${meet}" data-copy-msg="Meeting link copied." aria-label="Copy meeting link for ${c.title}" title="Copy link">${icon('copy', 15)}</button></div>` : ''}
            ${rec ? html`<div><a class="btn btn--ghost btn--sm" href="${rec}" target="_blank" rel="noopener noreferrer">${icon('play', 15)} Recording</a></div>` : ''}
            ${!meet && !rec && !liveRoom && !c.meeting ? html`<span class="text-muted text-sm">—</span>` : ''}</div>`;
        } },
        ...(canManage || canAttendance ? [{ label: 'Actions', srOnlyLabel: true, className: 'actions', render: (c) => html`<div class="btn-group">
          ${canManage && (c.status || 'scheduled') === 'scheduled' ? html`<button type="button" class="btn btn--primary btn--sm" data-action="start" data-id="${c.id}">${icon('play', 15)} Start</button>` : ''}
          ${canManage && c.status === 'live' ? html`<button type="button" class="btn btn--danger btn--sm" data-action="end" data-id="${c.id}">${icon('stop', 15)} End</button>` : ''}
          ${canManage && c.meeting && c.meeting.status === 'ready' && !['completed', 'cancelled'].includes(c.status) ? html`<button type="button" class="btn btn--secondary btn--sm" data-action="host" data-id="${c.id}" aria-label="Start ${c.title} as host (opens in new tab)">${icon('external', 15)} Start as host</button>` : ''}
          ${canAttendance && c.status !== 'cancelled' ? (c.status === 'live' || c.status === 'completed' || classStart(c) <= Date.now()
            ? html`<button type="button" class="btn btn--secondary btn--sm" data-action="attendance" data-id="${c.id}">${icon('checkAll', 15)} Attendance</button>
              <button type="button" class="btn btn--ghost btn--sm" data-action="participation" data-id="${c.id}" aria-label="Live participation for ${c.title}">${icon('activity', 15)} Participation</button>`
            : html`<span class="text-xs text-muted nowrap" data-attendance-later title="Attendance can be taken once the class has started">Attendance opens at start</span>`) : ''}
          ${canManage ? html`<button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${c.id}">${icon('edit', 15)} Edit</button>
          <button type="button" class="btn btn--ghost btn--sm" data-action="status" data-id="${c.id}">${icon('activity', 15)} Status</button>
          <button type="button" class="btn btn--ghost btn--sm" data-action="recording" data-id="${c.id}">${icon('play', 15)} Recording</button>
          <button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-action="delete" data-id="${c.id}" aria-label="Delete ${c.title}" title="Delete">${icon('trash', 15)}</button>` : ''}
        </div>` }] : []),
      ];
      setHtml(list, html`${renderTable({ columns, rows: items, caption: `${titleCase(state.scope)} classes`,
        empty: { icon: 'calendar', title: state.scope === 'upcoming' ? 'No upcoming classes' : 'No past classes', text: canManage && state.scope === 'upcoming' ? 'Schedule a class to see it here.' : '' } })}${renderPagination(meta)}`);
      schedulePoll(items);
  }

  /** §38 "Where will the class happen?" choices; falls back to VIDYORA Live + Other link when the API is unavailable. */
  async function loadAvailable() {
    if (available) return available;
    try {
      const r = await api.get('/integrations/available');
      const items = Array.isArray(r) ? r : (r && Array.isArray(r.items) ? r.items : []);
      if (items.length) { available = items; return available; }
    } catch { /* fall back below */ }
    return [{ provider: 'vidyora_live', name: 'VIDYORA Live', connected: true, fallback: true }, { provider: 'external', name: 'Other link', connected: true, fallback: true }];
  }
  const PROVIDER_ORDER = ['vidyora_live', 'zoom', 'google_meet', 'teams', 'external'];
  /** The provider choice of an existing class: Zoom/Meet/Teams/external as is; Jitsi / VIDYORA Live → vidyora_live. */
  function currentProvider(c) {
    if (!c) return 'vidyora_live';
    const mp = (c.meeting && c.meeting.provider) || c.meeting_provider;
    return [...PROVIDER_MEETINGS, 'external'].includes(mp) ? mp : 'vidyora_live';
  }

  async function editClass(c) {
    let choices;
    try {
      if (!batches.length) batches = await allBatches();
      choices = await loadAvailable();
    } catch (err) { toastError(err, 'Could not load batches.'); return; }
    if (!batches.length) { toastError({ message: area === 'teacher' ? 'You have no batches assigned yet.' : 'Create a batch first.' }); return; }
    if (!c && !batches.some((b) => b.status !== 'completed')) { toastError({ message: 'All batches are completed — classes can only be scheduled in planned or active batches.' }); return; }
    const initialProvider = currentProvider(c);
    if (!choices.some((o) => o.provider === initialProvider)) choices = [...choices, { provider: initialProvider, name: providerName(initialProvider), connected: true }];
    const fields = [
      { name: 'batch_id', label: 'Batch', type: 'select', required: true, numeric: true, placeholder: 'Select batch', value: c ? c.batch_id : (state.batch_id || ''), full: true,
        // §31: completed batches take no new classes (409) — only offered when it is this class's current batch.
        options: batches.filter((b) => b.status !== 'completed' || (c && String(c.batch_id) === String(b.id)))
          .map((b) => ({ value: b.id, label: `${b.name}${b.course_title ? ` — ${b.course_title}` : ''}${b.status === 'completed' ? ' (completed)' : ''}` })) },
      { name: 'subject_id', label: 'Subject', type: 'select', numeric: true, nullable: !!c, placeholder: 'General / none', value: c ? (c.subject_id ?? '') : '', options: [] },
      { name: 'title', label: 'Title', required: true, maxlength: 150, value: c ? c.title : '', placeholder: 'e.g. Laws of Motion — Part 2' },
      { name: 'starts_at', label: 'Starts at (IST)', type: 'datetime-local', required: true, value: c ? isoToIstInput(c.starts_at) : '' },
      { name: 'duration_min', label: 'Duration (minutes)', type: 'number', required: true, min: 15, max: 300, step: 5, value: c ? c.duration_min : 60 },
      // §38: where the class happens. Providers that are not connected are shown but disabled.
      { name: 'meeting_provider', label: 'Where will the class happen?', type: 'select', required: true, value: initialProvider, full: true,
        options: choices.slice().sort((a, b) => PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider)).map((o) => {
          const off = o.connected === false && o.provider !== initialProvider;
          const label = o.provider === 'external' ? 'Other link' : (o.provider === 'vidyora_live' ? (o.name || 'VIDYORA Live') : providerName(o.provider));
          return { value: o.provider, label: off ? `${label} (not connected)` : label, disabled: off };
        }),
        help: 'Zoom, Google Meet and Teams meetings are created for you. A super admin connects them under Meeting integrations.' },
      { name: 'meeting_url', label: 'Meeting link', type: 'url', nullable: !!c, value: initialProvider === 'external' ? (c.meeting_url || c.join_url || '') : '', placeholder: 'https://…', full: true,
        help: 'Paste the full meeting link (any service). Students can join from 15 minutes before start.' },
      { name: 'is_free', label: 'Free demo class (open to prospective students)', type: 'checkbox', value: c ? !!c.is_free : false, full: true },
    ];
    const saved = await formDialog({
      title: c ? 'Edit class' : 'Schedule a class',
      fields,
      size: 'lg',
      submitText: c ? 'Save changes' : 'Schedule',
      onOpen: ({ form }) => {
        const bSel = form.elements.batch_id;
        const sSel = form.elements.subject_id;
        const fill = async (keep) => {
          const b = batches.find((x) => String(x.id) === bSel.value);
          sSel.disabled = true;
          const subjects = b ? await subjectsForCourse(b.course_id) : [];
          setSelectOptions(sSel, subjects.map((s) => ({ value: s.id, label: s.name })), { placeholder: subjects.length ? 'General / none' : 'No subjects for this course', value: keep });
          sSel.disabled = false;
        };
        bSel.addEventListener('change', () => fill(''));
        fill(c ? String(c.subject_id ?? '') : '');
        // The meeting link field is only for "Other link" (then required).
        const pSel = form.elements.meeting_provider;
        const urlInput = form.elements.meeting_url;
        const urlWrap = urlInput.closest('[data-field]');
        const syncUrl = () => {
          const ext = pSel.value === 'external';
          urlWrap.hidden = !ext;
          urlInput.disabled = !ext;
          urlInput.required = ext;
          const lab = urlWrap.querySelector('label');
          if (lab && !lab.querySelector('.req')) lab.insertAdjacentHTML('beforeend', '<span class="req" aria-hidden="true">*</span>');
          if (lab) lab.querySelector('.req').hidden = !ext;
        };
        pSel.addEventListener('change', syncUrl);
        syncUrl();
      },
      onSubmit: (v) => {
        const body = { ...v };
        const provider = body.meeting_provider;
        // Only send meeting_provider on create or when it changed; the link only for "Other link".
        if (c && provider === initialProvider) delete body.meeting_provider;
        // Integrations API unavailable (fallback choices): keep the pre-§38 request shape for VIDYORA Live.
        else if (!c && provider === 'vidyora_live' && choices.some((o) => o.fallback)) delete body.meeting_provider;
        if (provider !== 'external') delete body.meeting_url;
        return c ? api.patch(`/classes/${c.id}`, body) : api.post('/classes', body);
      },
    });
    if (saved) {
      const res = saved && typeof saved === 'object' ? saved : {};
      const link = !c ? safeUrl(res.meeting_url) : '';
      if (res.meeting && res.meeting.status === 'pending') {
        const name = providerName(res.meeting.provider || res.meeting_provider);
        toast(c ? `Class updated. Updating the ${name} meeting…` : `Class scheduled. Creating the ${name} meeting…`);
        burstUntil = Date.now() + 60e3;
      } else {
        toast(c ? 'Class updated.' : (link && !res.meeting ? 'Class scheduled. A meeting link was created — copy it from the Links column.' : 'Class scheduled.'));
      }
      load();
    }
  }

  async function changeStatus(c) {
    const saved = await formDialog({
      title: 'Change class status',
      description: `${c.title} · ${fmtDate(c.starts_at)} ${fmtTime(c.starts_at)}`,
      size: 'sm',
      fields: [{ name: 'status', label: 'Status', type: 'select', required: true, value: c.status || 'scheduled', options: CLASS_STATUSES.map((s) => ({ value: s, label: titleCase(s) })),
        help: 'Cancelled classes are shown to students as cancelled.' }],
      submitText: 'Update status',
      onSubmit: (v) => api.patch(`/classes/${c.id}`, v),
    });
    if (saved) { toast('Status updated.'); load(); }
  }

  async function addRecording(c) {
    const saved = await formDialog({
      title: c.recording_url ? 'Update recording link' : 'Add recording link',
      description: c.title,
      fields: [
        { name: 'recording_url', label: 'Recording URL', type: 'url', required: true, value: c.recording_url || '', placeholder: 'https://…', full: true },
        { name: 'mark_completed', label: 'Also mark the class as completed', type: 'checkbox', value: c.status !== 'completed', skip: true, full: true },
      ],
      submitText: 'Save recording',
      onSubmit: (v, { form }) => {
        const body = { recording_url: v.recording_url };
        if (form.elements.mark_completed?.checked) body.status = 'completed';
        return api.patch(`/classes/${c.id}`, body);
      },
    });
    if (saved) { toast('Recording saved. Students can now watch it from their timetable.'); load(); }
  }

  /** §38: open the provider's host link (Zoom start_url is fetched fresh). The tab is opened inside the click. */
  async function openHost(c, tab, btn) {
    try {
      const res = await withBusy(btn, () => api.get(`/classes/${c.id}/meeting/host`));
      const url = safeUrl(res && res.host_url);
      if (!url) throw Object.assign(new Error('The host link is not available yet. Please try again in a minute.'), { status: 409 });
      if (tab && !tab.closed) { try { tab.opener = null; } catch { /* ignore */ } tab.location.href = url; } else {
        const w = window.open(url, '_blank');
        if (w) { try { w.opener = null; } catch { /* ignore */ } }
      }
      return true;
    } catch (err) {
      if (tab && !tab.closed) tab.close();
      if (err && err.status === 409) toast(err.message || 'The meeting is not ready yet.', 'warning'); else toastError(err);
      return false;
    }
  }
  function hostMeeting(c, btn) {
    const tab = window.open('', '_blank');
    return openHost(c, tab, btn);
  }

  async function startClass(c, btn) {
    if (c.meeting && PROVIDER_MEETINGS.includes(c.meeting.provider)) { // §38: mark live, then open the provider host link
      const name = providerName(c.meeting.provider);
      if (!await confirmDialog({ title: `Start “${c.title}” now?`, message: `The class is marked LIVE and students in the batch are notified. The ${name} meeting opens in a new tab as host.`, confirmText: 'Start class' })) return;
      const tab = window.open('', '_blank');
      try {
        await withBusy(btn, () => api.post(`/classes/${c.id}/start`, {}));
      } catch (err) {
        if (tab && !tab.closed) tab.close();
        toastError(err);
        return;
      }
      toast('Class is live. Students can join now.');
      await openHost(c, tab, null);
      load();
      return;
    }
    if (isLiveRoom(c)) { // v4: VIDYORA Live — mark live (students notified), then open the room in this tab
      if (!await confirmDialog({ title: `Start “${c.title}” now?`, message: 'The class is marked LIVE, students in the batch are notified, and your VIDYORA Live room opens.', confirmText: 'Start class' })) return;
      try {
        await withBusy(btn, () => api.post(`/classes/${c.id}/start`, {}));
        window.location.assign(`/portal/live?class=${c.id}`);
      } catch (err) { toastError(err); }
      return;
    }
    if (!await confirmDialog({ title: `Start “${c.title}” now?`, message: 'The class is marked LIVE and students in the batch are notified. The meeting opens in a new tab.', confirmText: 'Start class' })) return;
    const tab = safeUrl(c.meeting_url) ? window.open('', '_blank') : null;
    try {
      const res = await withBusy(btn, () => api.post(`/classes/${c.id}/start`, {}));
      const url = safeUrl((res && res.meeting_url) || c.meeting_url);
      if (tab && !tab.closed) { if (url) { try { tab.opener = null; } catch { /* ignore */ } tab.location.href = url; } else tab.close(); }
      toast('Class is live. Students can join now.');
      load();
    } catch (err) {
      if (tab && !tab.closed) tab.close();
      toastError(err);
    }
  }

  async function endClass(c, btn) {
    if (!await confirmDialog({ title: `End “${c.title}”?`, message: 'The class is marked completed and students can no longer join. You can take attendance and add a recording afterwards.', confirmText: 'End class', danger: true })) return;
    try {
      await withBusy(btn, () => api.post(`/classes/${c.id}/end`, {}));
      toast('Class ended.');
      load();
      if (canAttendance) openAttendance(c);
    } catch (err) { toastError(err); }
  }

  /** §38 POST /classes/:id/meeting/retry | /meeting/recording/check → 202; then watch the list for a while. */
  async function meetingAction(c, btn, what) {
    try {
      const res = await withBusy(btn, () => api.post(`/classes/${c.id}/meeting/${what}`, {}));
      toast(what === 'retry' ? `Trying to create the ${providerName(c.meeting && c.meeting.provider)} meeting again…`
        : (res && res.recording_status === 'imported' ? 'Recording imported.' : 'Checking for the recording…'));
      burstUntil = Date.now() + 60e3;
      load();
    } catch (err) { toastError(err); }
  }

  async function deleteClass(c) {
    if (!await confirmDialog({ title: 'Delete this class?', message: `“${c.title}” on ${fmtDate(c.starts_at)} will be removed from every student’s timetable. To keep a record, mark it cancelled instead.`, confirmText: 'Delete class', danger: true })) return;
    try { await api.del(`/classes/${c.id}`); toast('Class deleted.'); load(); } catch (err) { toastError(err); }
  }

  delegate(content, 'click', '[data-action]', (e, el) => {
    const c = rowsById.get(el.dataset.id);
    switch (el.dataset.action) {
      case 'create': return editClass(null);
      case 'edit': return c && editClass(c);
      case 'status': return c && changeStatus(c);
      case 'recording': return c && addRecording(c);
      case 'delete': return c && deleteClass(c);
      case 'start': return c && startClass(c, el);
      case 'end': return c && endClass(c, el);
      case 'attendance': return c && openAttendance(c);
      case 'participation': return c && openParticipation(c); // §36
      case 'host': return c && hostMeeting(c, el); // §38
      case 'meeting-retry': return c && meetingAction(c, el, 'retry');
      case 'recording-check': return c && meetingAction(c, el, 'recording/check');
      default: return null;
    }
  });
  bindCopy(content);
  delegate(content, 'click', '[data-page]', (e, el) => { state.page = Number(el.dataset.page); load(); });

  load();
}
