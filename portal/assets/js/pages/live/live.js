// VIDYORA Live classroom (/portal/live.html?class=<id>) — §22–23, §27.
// Pre-join (camera/mic preview, device pickers, consent notice) → WebSocket signaling + WebRTC mesh → stage + tiles,
// chat, participants, hand raise, host moderation, shared whiteboard, in-browser recording (host).
import { requireAuth, hasPermission, homeUrl, getMe } from '../../core/auth.js';
import { api, loginUrl } from '../../core/api.js';
import {
  html, raw, setHtml, icon, toast, toastError, confirmDialog, openModal, fmtTime, fmtDate, initials, friendlyError,
} from '../../core/ui.js';
import { createSignaling } from './signaling.js';
import { PeerLink } from './peer.js';
import { createLevelMonitor, resumeAudio } from './audio.js';
import { createWhiteboard, cleanOp, WB_COLORS } from './whiteboard.js';
import { ClassRecorder, canRecord } from './recorder.js';
import { lvIcon } from './icons.js';

const app = document.getElementById('app');
const classId = Number(new URLSearchParams(window.location.search).get('class'));
const user = await requireAuth();
const home = homeUrl(user);
const MAX_TILES = 8;
const ROLE_LABEL = { host: 'Teacher', observer: 'Staff', staff: 'Staff', student: 'Student' };

/* ------------------------------------------------------------------ */
/* Status pages (not allowed / ended / left / errors)                 */
/* ------------------------------------------------------------------ */
function statusPage({ title, text = '', tone = 'info', actions = '' }) {
  document.title = `${title} · VIDYORA Live`;
  setHtml(app, html`<div class="lv-status-page"><main class="card card--pad lv-status-card" id="main" tabindex="-1">
    <div class="lv-status-card__icon lv-status-card__icon--${tone}" aria-hidden="true">${lvIcon(tone === 'danger' ? 'leave' : 'cam', 28)}</div>
    <h1>${title}</h1>
    ${text ? html`<p class="text-muted">${text}</p>` : ''}
    <div class="lv-status-card__actions">${actions || html`<a class="btn btn--primary" href="${home}">Back to dashboard</a>`}</div>
  </main></div>`);
  app.querySelector('#main')?.focus();
}

if (!Number.isInteger(classId) || classId <= 0) {
  statusPage({ title: 'Class not found', text: 'This live class link is not valid. Open the class from your timetable or classes page.', tone: 'danger' });
} else {
  start().catch((err) => {
    statusPage({ title: 'Could not open the class', text: friendlyError(err, 'Please try again.'), tone: 'danger',
      actions: html`<button type="button" class="btn btn--primary" data-reload>Try again</button> <a class="btn btn--secondary" href="${home}">Back to dashboard</a>` });
    app.querySelector('[data-reload]')?.addEventListener('click', () => window.location.reload());
  });
}

async function start() {
  let info;
  try {
    info = await api.get(`/live/classes/${classId}`);
  } catch (err) {
    if (err && (err.status === 403 || err.status === 404)) {
      statusPage({ title: err.status === 404 ? 'Class not found' : 'You can’t join this class', text: err.message, tone: 'danger' });
      return;
    }
    throw err;
  }
  if (!info.can_join) {
    notJoinable(info);
    return;
  }
  prejoin(info);
}

function notJoinable(info) {
  const opens = Date.parse(info.starts_at) - 15 * 60e3;
  const waiting = info.status === 'scheduled' && Date.now() < opens;
  statusPage({
    title: info.title || 'Live class',
    text: waiting
      ? `This class starts ${fmtDate(info.starts_at)} at ${fmtTime(info.starts_at)} IST. You can join from ${fmtTime(new Date(opens).toISOString())}. This page will open the class automatically.`
      : (info.reason || 'This class is not open right now.'),
    tone: waiting ? 'info' : 'danger',
    actions: html`${waiting ? html`<button type="button" class="btn btn--primary" data-reload>Check again</button>` : ''}
      <a class="btn btn--secondary" href="${home}">Back to dashboard</a>`,
  });
  app.querySelector('[data-reload]')?.addEventListener('click', () => window.location.reload());
  if (waiting && opens - Date.now() < 3 * 3600e3) setTimeout(() => window.location.reload(), Math.max(5000, opens - Date.now() + 2000));
}

/* ------------------------------------------------------------------ */
/* Media helpers                                                       */
/* ------------------------------------------------------------------ */
const stopStream = (s) => { if (s) s.getTracks().forEach((t) => t.stop()); };
const hasMediaDevices = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
const canShareScreen = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function mediaErrorMessage(err) {
  if (!hasMediaDevices()) return 'Camera and microphone need a secure connection (HTTPS). Ask your institute to open VIDYORA over https://.';
  switch (err && err.name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return 'Camera/microphone access is blocked. Click the camera icon in the address bar (or your browser’s site settings), choose “Allow”, then press “Try again”. You can also join without them.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'No camera or microphone was found. Connect one and press “Try again”, or join without them.';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'Your camera or microphone is being used by another app (for example Zoom or another browser tab). Close it and press “Try again”.';
    default:
      return 'Could not start your camera or microphone. Press “Try again”, or join without them.';
  }
}

const VIDEO_BASE = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } };
const AUDIO_BASE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

async function getCameraMic({ camId = '', micId = '', video = true, audio = true } = {}) {
  const v = video ? { ...VIDEO_BASE, ...(camId ? { deviceId: { exact: camId } } : {}) } : false;
  const a = audio ? { ...AUDIO_BASE, ...(micId ? { deviceId: { exact: micId } } : {}) } : false;
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ video: v, audio: a }), error: null };
  } catch (err) {
    // Fall back to whichever device works on its own.
    if (v && a && ['NotFoundError', 'OverconstrainedError', 'NotReadableError', 'DevicesNotFoundError'].includes(err.name)) {
      for (const c of [{ audio: a, video: false }, { audio: false, video: v }]) {
        try { return { stream: await navigator.mediaDevices.getUserMedia(c), error: err }; } catch { /* next */ }
      }
    }
    return { stream: null, error: err };
  }
}

/* ------------------------------------------------------------------ */
/* Pre-join                                                            */
/* ------------------------------------------------------------------ */
function prejoin(info) {
  document.title = `${info.title} · VIDYORA Live`;
  const pre = { stream: null, mic: true, cam: true, camId: '', micId: '', busy: false };
  const isStaff = info.role !== 'student';
  const meta = [info.course_title, info.batch_name, info.subject_name, info.teacher_name ? `with ${info.teacher_name}` : ''].filter(Boolean);

  setHtml(app, html`<div class="lv-pre">
    <header class="lv-pre__head">
      <span class="brand-mark" aria-hidden="true">V</span><span class="lv-pre__brand">VIDYORA <strong>Live</strong></span>
      <span class="lv-spacer"></span><a class="btn btn--ghost btn--sm" href="${home}">Back to dashboard</a>
    </header>
    <main class="lv-pre__main" id="main" tabindex="-1">
      <section class="lv-pre__preview" aria-label="Camera and microphone check">
        <div class="lv-pre__video">
          <video id="pre-video" autoplay playsinline muted></video>
          <div class="lv-pre__off" id="pre-off"><span class="lv-avatar" aria-hidden="true">${initials(user.name)}</span><span id="pre-off-text">Camera is off</span></div>
          <div class="lv-pre__toggles">
            <button type="button" class="lv-round" id="pre-mic" aria-pressed="true" aria-label="Microphone on — click to mute">${lvIcon('mic')}</button>
            <button type="button" class="lv-round" id="pre-cam" aria-pressed="true" aria-label="Camera on — click to turn off">${lvIcon('cam')}</button>
          </div>
        </div>
        <div class="lv-level" aria-hidden="true"><span id="pre-level"></span></div>
        <div id="pre-error" class="alert alert--error" role="alert" hidden><span id="pre-error-text"></span>
          <button type="button" class="btn btn--secondary btn--sm" id="pre-retry">Try again</button></div>
        <div class="lv-pre__devices">
          <div class="field"><label for="pre-cam-select">Camera</label><select id="pre-cam-select" class="select"><option value="">Default camera</option></select></div>
          <div class="field"><label for="pre-mic-select">Microphone</label><select id="pre-mic-select" class="select"><option value="">Default microphone</option></select></div>
        </div>
      </section>
      <section class="card card--pad lv-pre__side" aria-labelledby="pre-title">
        <p class="lv-eyebrow">${info.status === 'live' ? html`<span class="badge badge--live">Live now</span>` : html`<span class="badge badge--info">Not started yet</span>`}</p>
        <h1 id="pre-title">${info.title}</h1>
        <p class="text-muted text-sm">${meta.join(' · ')}</p>
        <p class="text-sm">${fmtDate(info.starts_at)} · ${fmtTime(info.starts_at)} IST · ${info.duration_min || 60} min</p>
        <div class="field"><label for="pre-name">Your name in class</label>
          <input id="pre-name" class="input" value="${user.name}" readonly aria-describedby="pre-name-help">
          <p class="field__help" id="pre-name-help">Others see only your name — never your email or phone number.</p></div>
        <div class="alert alert--info lv-consent">${icon('info', 16)}<div>
          <strong>Recording notice.</strong> Your teacher may record this class for students of this batch to watch later.
          If recording starts you will see a red <strong>REC</strong> sign and a notice. Your video, voice and chat messages
          can then appear in the recording. You can keep your camera and microphone off at any time.</div></div>
        ${info.role === 'host' ? html`<p class="text-sm text-muted">You are the <strong>host</strong>: start the class, manage students${hasPermission(user, 'recordings.record') ? ' and record it' : ''} from inside the room.</p>` : ''}
        ${info.role === 'observer' ? html`<p class="text-sm text-muted">You are joining as <strong>staff</strong> with host controls.</p>` : ''}
        ${!isStaff && info.status !== 'live' ? html`<p class="text-sm text-muted">The class hasn’t started yet — you’ll wait in the room until your teacher starts it.</p>` : ''}
        <button type="button" class="btn btn--primary btn--block" id="pre-join">${lvIcon('cam', 18)} Join class</button>
        <button type="button" class="btn btn--ghost btn--block" id="pre-join-bare">Join without camera and microphone</button>
      </section>
    </main>
  </div>`);

  const $ = (s) => app.querySelector(s);
  const video = $('#pre-video');
  const levelBar = $('#pre-level');
  const meter = createLevelMonitor((levels) => {
    const l = levels.get('pre') || 0;
    levelBar.style.width = `${Math.round((pre.mic ? l : 0) * 100)}%`;
  });

  function showError(msg) {
    $('#pre-error').hidden = !msg;
    $('#pre-error-text').textContent = msg || '';
  }

  function paint() {
    const v = pre.stream && pre.stream.getVideoTracks()[0];
    const a = pre.stream && pre.stream.getAudioTracks()[0];
    if (v) v.enabled = pre.cam;
    if (a) a.enabled = pre.mic;
    const showVideo = !!(v && pre.cam);
    video.hidden = !showVideo;
    $('#pre-off').hidden = showVideo;
    $('#pre-off-text').textContent = !v ? 'No camera' : 'Camera is off';
    setToggle($('#pre-mic'), pre.mic && !!a, 'mic', a ? 'Microphone' : 'No microphone');
    setToggle($('#pre-cam'), pre.cam && !!v, 'cam', v ? 'Camera' : 'No camera');
    $('#pre-mic').disabled = !a;
    $('#pre-cam').disabled = !v;
  }

  async function fillDevices() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const fill = (sel, kind, label, current) => {
        const list = devs.filter((d) => d.kind === kind);
        setHtml(sel, html`<option value="">${label}</option>${list.map((d, i) => html`<option value="${d.deviceId}" ${d.deviceId === current ? raw('selected') : ''}>${d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${i + 1}`}</option>`)}`);
      };
      const v = pre.stream && pre.stream.getVideoTracks()[0];
      const a = pre.stream && pre.stream.getAudioTracks()[0];
      fill($('#pre-cam-select'), 'videoinput', 'Default camera', pre.camId || (v && v.getSettings().deviceId) || '');
      fill($('#pre-mic-select'), 'audioinput', 'Default microphone', pre.micId || (a && a.getSettings().deviceId) || '');
    } catch { /* enumerateDevices unavailable */ }
  }

  async function open() {
    if (!hasMediaDevices()) { showError(mediaErrorMessage(null)); paint(); return; }
    pre.busy = true;
    meter.untrack('pre');
    stopStream(pre.stream);
    pre.stream = null;
    const { stream, error } = await getCameraMic({ camId: pre.camId, micId: pre.micId });
    pre.stream = stream;
    pre.busy = false;
    showError(error ? mediaErrorMessage(error) : '');
    video.srcObject = stream;
    if (stream) meter.track('pre', stream);
    paint();
    fillDevices();
  }

  $('#pre-mic').addEventListener('click', () => { resumeAudio(); pre.mic = !pre.mic; paint(); });
  $('#pre-cam').addEventListener('click', () => { pre.cam = !pre.cam; paint(); });
  $('#pre-retry').addEventListener('click', () => open());
  $('#pre-cam-select').addEventListener('change', (e) => { pre.camId = e.target.value; open(); });
  $('#pre-mic-select').addEventListener('change', (e) => { pre.micId = e.target.value; open(); });

  const go = (withMedia) => {
    resumeAudio();
    meter.stop();
    let stream = pre.stream;
    if (!withMedia) { stopStream(stream); stream = null; }
    video.srcObject = null;
    enterRoom(info, { stream, mic: withMedia && pre.mic, cam: withMedia && pre.cam });
  };
  $('#pre-join').addEventListener('click', () => go(true));
  $('#pre-join-bare').addEventListener('click', () => go(false));
  paint();
  open();
  $('#pre-join').focus();
}

function setToggle(btn, on, kind, label) {
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('is-off', !on);
  const names = { mic: ['mic', 'micOff'], cam: ['cam', 'camOff'] };
  setHtml(btn, lvIcon(on ? names[kind][0] : names[kind][1]));
  btn.setAttribute('aria-label', on ? `${label} on — click to turn off` : `${label} off — click to turn on`);
  btn.title = btn.getAttribute('aria-label');
}

/* ------------------------------------------------------------------ */
/* The room                                                            */
/* ------------------------------------------------------------------ */
function enterRoom(info, { stream, mic, cam }) {
  const S = {
    info,
    self: { user_id: user.id, name: user.name, role: info.role || 'student' },
    room: { status: info.status, locked: false, recording: false, wb_students_allowed: false, host_present: false },
    peers: new Map(),
    ice: [],
    local: { stream: stream || new MediaStream(), screen: null },
    mic: !!mic && !!(stream && stream.getAudioTracks().length),
    cam: !!cam && !!(stream && stream.getVideoTracks().length),
    hand: false,
    panel: window.innerWidth >= 1100 ? 'chat' : null,
    unread: 0,
    pinned: '',
    wbOpen: false,
    wbStage: false,
    speaker: null,
    rec: null,
    recNoticeShown: false,
    ended: false,
    welcomed: false,
    sig: null,
  };
  const isMod = () => S.self.role === 'host' || S.self.role === 'observer';
  const canRec = () => isMod() && hasPermission(user, 'recordings.record') && canRecord();

  document.title = `${info.title} · VIDYORA Live`;
  setHtml(app, html`<div class="lv" id="lv">
    <header class="lv-top">
      <span class="brand-mark" aria-hidden="true">V</span>
      <div class="lv-top__title"><h1 class="truncate" title="${info.title}">${info.title}</h1>
        <span class="lv-top__meta truncate">${[info.course_title, info.batch_name].filter(Boolean).join(' · ')}</span></div>
      <span id="lv-status"></span>
      <span id="lv-rec" class="lv-rec" hidden><span class="lv-rec__dot" aria-hidden="true"></span>REC<span class="sr-only"> — this class is being recorded</span> <span id="lv-rec-time" class="lv-rec__time"></span></span>
      <span class="lv-spacer"></span>
      <span id="lv-conn" class="lv-conn" role="status" aria-live="polite"></span>
      <button type="button" class="btn btn--primary btn--sm" id="lv-start" hidden>${lvIcon('play', 16)} Start class</button>
    </header>
    <div id="lv-notice" class="lv-notice" role="alert" hidden>
      ${lvIcon('rec', 18)}<p><strong>This class is being recorded.</strong> Your video, voice and chat messages may appear in the recording, which students of this batch can watch later. You can turn your camera and microphone off at any time.</p>
      <button type="button" class="btn btn--sm btn--secondary" id="lv-notice-ok">OK, got it</button>
    </div>
    <div id="lv-banner" class="lv-banner" hidden></div>
    <div class="lv-body">
      <main class="lv-main" id="main" tabindex="-1">
        <section class="lv-stage" id="lv-stage" aria-label="Stage">
          <video id="lv-stage-video" autoplay playsinline muted></video>
          <div class="lv-wb" id="lv-wb" hidden>
            <div class="lv-wb__tools" id="lv-wb-tools" role="toolbar" aria-label="Whiteboard tools"></div>
            <div class="lv-wb__paper"><canvas id="lv-wb-canvas" role="img" aria-label="Shared whiteboard"></canvas></div>
          </div>
          <div class="lv-stage__ph" id="lv-stage-ph"></div>
          <div class="lv-stage__label" id="lv-stage-label"></div>
          <div class="lv-wait" id="lv-wait" hidden></div>
        </section>
        <section class="lv-tiles" id="lv-tiles" aria-label="Participants’ video"></section>
      </main>
      <aside class="lv-panel" id="lv-panel" hidden aria-label="Chat and participants">
        <div class="lv-panel__head">
          <div class="lv-panel__tabs" role="tablist" aria-label="Side panel">
            <button type="button" role="tab" id="lv-tab-chat" aria-controls="lv-chat" data-panel="chat">Chat</button>
            <button type="button" role="tab" id="lv-tab-people" aria-controls="lv-people" data-panel="people">People <span id="lv-people-count" class="count"></span></button>
          </div>
          <button type="button" class="btn btn--ghost btn--icon btn--sm" id="lv-panel-close" aria-label="Close panel">${lvIcon('x', 18)}</button>
        </div>
        <div id="lv-chat" class="lv-chat" role="tabpanel" aria-labelledby="lv-tab-chat">
          <ol id="lv-chat-log" class="lv-chat__log" aria-live="polite" aria-label="Chat messages"></ol>
          <form id="lv-chat-form" class="lv-chat__form" autocomplete="off">
            <label for="lv-chat-input" class="sr-only">Message everyone</label>
            <input id="lv-chat-input" class="input" maxlength="1000" placeholder="Message everyone…">
            <button type="submit" class="btn btn--primary btn--icon" aria-label="Send message">${lvIcon('send', 18)}</button>
          </form>
        </div>
        <div id="lv-people" class="lv-people" role="tabpanel" aria-labelledby="lv-tab-people" hidden></div>
      </aside>
    </div>
    <div id="lv-recbar" class="lv-recbar" role="status" aria-live="polite" hidden></div>
    <footer class="lv-controls" role="toolbar" aria-label="Class controls">
      <button type="button" class="lv-ctl" id="ctl-mic" data-ctl="mic"></button>
      <button type="button" class="lv-ctl" id="ctl-cam" data-ctl="cam"></button>
      ${canShareScreen() ? html`<button type="button" class="lv-ctl" id="ctl-screen" data-ctl="screen" aria-pressed="false">${lvIcon('screen')}<span>Share screen</span></button>` : ''}
      <button type="button" class="lv-ctl" id="ctl-hand" data-ctl="hand" aria-pressed="false">${lvIcon('hand')}<span>Raise hand</span></button>
      <button type="button" class="lv-ctl" id="ctl-board" data-ctl="board" aria-pressed="false">${lvIcon('board')}<span>Whiteboard</span></button>
      <button type="button" class="lv-ctl" id="ctl-chat" data-ctl="chat" aria-expanded="false" aria-controls="lv-panel">${lvIcon('chat')}<span>Chat</span><span class="lv-ctl__badge" id="ctl-chat-badge" hidden></span></button>
      <button type="button" class="lv-ctl" id="ctl-people" data-ctl="people" aria-expanded="false" aria-controls="lv-panel">${lvIcon('people')}<span>People</span></button>
      <button type="button" class="lv-ctl" id="ctl-rec" data-ctl="rec" hidden>${lvIcon('rec')}<span>Record</span></button>
      <button type="button" class="lv-ctl lv-ctl--danger" id="ctl-leave" data-ctl="leave">${lvIcon('leave')}<span>Leave</span></button>
      <button type="button" class="lv-ctl lv-ctl--danger" id="ctl-end" data-ctl="end" hidden>${lvIcon('x')}<span>End class</span></button>
    </footer>
    <p class="sr-only" id="lv-live" role="status" aria-live="polite"></p>
  </div>`);

  const $ = (s) => app.querySelector(s);
  const tilesEl = $('#lv-tiles');
  const stageVideo = $('#lv-stage-video');
  const announce = (t) => { $('#lv-live').textContent = t; };

  /* ---------------- tiles ---------------- */
  function tileFor(key, { name, self = false, screen = false }) {
    let el = tilesEl.querySelector(`[data-tile="${CSS.escape(key)}"]`);
    if (el) return el;
    el = document.createElement('div');
    el.className = `lv-tile${self ? ' is-self' : ''}${screen ? ' is-screen' : ''}`;
    el.dataset.tile = key;
    const label = screen ? `${name} — screen` : `${name}${self ? ' (you)' : ''}`;
    setHtml(el, html`<video autoplay playsinline></video>
      <div class="lv-tile__ph" aria-hidden="true"><span class="lv-avatar">${initials(name)}</span></div>
      <div class="lv-tile__bar"><span class="lv-tile__name truncate">${label}</span><span class="lv-tile__icons"></span></div>
      <button type="button" class="lv-tile__pin" data-pin="${key}" aria-pressed="false" aria-label="Show ${label} on the stage" title="Show on stage">${lvIcon('pin', 16)}</button>`);
    const v = el.querySelector('video');
    v.muted = self || screen; // remote camera tiles play the participant's audio
    tilesEl.appendChild(el);
    return el;
  }
  function removeTile(key) { tilesEl.querySelector(`[data-tile="${CSS.escape(key)}"]`)?.remove(); }

  function paintTile(key, { stream, videoOn, audioOn, hand, name, self, screen }) {
    const el = tileFor(key, { name, self, screen });
    const v = el.querySelector('video');
    if (v.srcObject !== stream) v.srcObject = stream || null;
    const hasVideo = !!(stream && videoOn && stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled !== false));
    el.classList.toggle('has-video', hasVideo);
    el.classList.toggle('is-hand', !!hand);
    if (!screen) {
      setHtml(el.querySelector('.lv-tile__icons'), html`${hand ? html`<span class="lv-tile__hand" title="Hand raised">${lvIcon('hand', 15)}<span class="sr-only">Hand raised</span></span>` : ''}
        ${audioOn ? '' : html`<span title="Microphone off">${lvIcon('micOff', 15)}<span class="sr-only">Microphone off</span></span>`}`);
    }
    const pin = el.querySelector('.lv-tile__pin');
    pin.setAttribute('aria-pressed', String(S.pinned === key));
    el.classList.toggle('is-pinned', S.pinned === key);
  }

  function paintSelf() {
    const key = `u${S.self.user_id}`;
    paintTile(key, { stream: S.local.stream, videoOn: S.cam, audioOn: S.mic, hand: S.hand, name: S.self.name, self: true });
    const sk = `${key}-screen`;
    if (S.local.screen) paintTile(sk, { stream: S.local.screen, videoOn: true, audioOn: false, name: S.self.name, screen: true });
    else removeTile(sk);
  }

  function paintPeer(p) {
    const key = `u${p.user_id}`;
    paintTile(key, { stream: p.cam, videoOn: p.media.video, audioOn: p.media.audio, hand: p.hand, name: p.name });
    const sk = `${key}-screen`;
    if (p.screen) paintTile(sk, { stream: p.screen, videoOn: true, audioOn: false, name: p.name, screen: true });
    else removeTile(sk);
  }

  function paintAll() {
    paintSelf();
    S.peers.forEach(paintPeer);
    // keep host first, self second, then by name; cap visible tiles (extra tiles still play audio)
    const order = [...tilesEl.children].sort((a, b) => rank(a) - rank(b));
    order.forEach((el, i) => { tilesEl.appendChild(el); el.classList.toggle('is-overflow', i >= MAX_TILES); });
    updateStage();
    paintControls();
    paintPeople();
  }
  function rank(el) {
    const key = el.dataset.tile;
    const uid = Number(key.replace(/^u/, '').replace(/-screen$/, ''));
    const p = uid === S.self.user_id ? S.self : S.peers.get(uid);
    const base = key.endsWith('-screen') ? 0 : (p && p.role === 'host' ? 1 : uid === S.self.user_id ? 2 : 3);
    return base * 1e6 + (p ? (p.name || '').charCodeAt(0) || 0 : 0);
  }

  /* ---------------- stage ---------------- */
  function hostEntry() {
    if (S.self.role === 'host') return { key: `u${S.self.user_id}`, stream: S.local.stream, video: S.cam, name: S.self.name };
    const h = [...S.peers.values()].find((p) => p.role === 'host');
    return h ? { key: `u${h.user_id}`, stream: h.cam, video: h.media.video, name: h.name } : null;
  }
  function screenEntry() {
    const host = [...S.peers.values()].find((p) => p.screen && p.role === 'host');
    const any = host || [...S.peers.values()].find((p) => p.screen);
    if (S.local.screen && (!any || S.self.role === 'host')) return { key: `u${S.self.user_id}-screen`, stream: S.local.screen, name: S.self.name, self: true };
    return any ? { key: `u${any.user_id}-screen`, stream: any.screen, name: any.name } : null;
  }
  function entryByKey(key) {
    const m = /^u(\d+)(-screen)?$/.exec(key || '');
    if (!m) return null;
    const uid = Number(m[1]);
    const screen = !!m[2];
    if (uid === S.self.user_id) return screen ? (S.local.screen ? { key, stream: S.local.screen, name: S.self.name, self: true } : null) : { key, stream: S.local.stream, video: S.cam, name: S.self.name, self: true };
    const p = S.peers.get(uid);
    if (!p) return null;
    return screen ? (p.screen ? { key, stream: p.screen, name: p.name } : null) : { key, stream: p.cam, video: p.media.video, name: p.name };
  }

  /** What the stage shows for this viewer. Order: pinned > own whiteboard view > screen share > shared whiteboard > teacher camera. */
  function stageChoice() {
    if (S.pinned) {
      const e = entryByKey(S.pinned);
      if (e) return { ...e, kind: 'video' };
      S.pinned = '';
    }
    if (S.wbOpen) return { kind: 'wb' };
    const scr = screenEntry();
    if (scr) return { ...scr, kind: 'video', screen: true };
    if (S.wbStage) return { kind: 'wb' };
    const h = hostEntry();
    if (h) return { ...h, kind: 'video' };
    const withVideo = [...S.peers.values()].find((p) => p.cam && p.media.video);
    if (withVideo) return { key: `u${withVideo.user_id}`, stream: withVideo.cam, video: true, name: withVideo.name, kind: 'video' };
    return { key: `u${S.self.user_id}`, stream: S.local.stream, video: S.cam, name: S.self.name, self: true, kind: 'video' };
  }

  function updateStage() {
    const c = stageChoice();
    const wb = $('#lv-wb');
    const ph = $('#lv-stage-ph');
    wb.hidden = c.kind !== 'wb';
    $('#lv-stage').classList.toggle('is-wb', c.kind === 'wb');
    if (c.kind === 'wb') {
      stageVideo.hidden = true;
      ph.hidden = true;
      $('#lv-stage-label').textContent = 'Whiteboard';
    } else {
      const live = !!(c.stream && (c.screen || c.video !== false) && c.stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled !== false));
      if (stageVideo.srcObject !== c.stream) stageVideo.srcObject = c.stream || null;
      stageVideo.hidden = !live;
      stageVideo.classList.toggle('is-mirror', !!(c.self && !c.screen));
      stageVideo.classList.toggle('is-screen', !!c.screen);
      ph.hidden = live;
      setHtml(ph, html`<span class="lv-avatar lv-avatar--lg" aria-hidden="true">${initials(c.name || '')}</span><span>${c.name || ''}${c.self ? ' (you)' : ''}${live ? '' : ' — camera off'}</span>`);
      $('#lv-stage-label').textContent = c.screen ? `${c.name} is presenting` : (c.name ? `${c.name}${c.self ? ' (you)' : ''}` : '');
    }
    S.stageKey = c.kind === 'wb' ? 'wb' : c.key;
    tilesEl.querySelectorAll('.lv-tile').forEach((t) => t.classList.toggle('is-stage', t.dataset.tile === S.stageKey));
    $('#ctl-board')?.setAttribute('aria-pressed', String(c.kind === 'wb'));
  }

  /** Layout the recorder draws (host view): screen share > whiteboard > teacher camera, plus participant tiles. */
  function recordingLayout() {
    let stage;
    const scr = screenEntry();
    if (scr) stage = { source: tilesEl.querySelector(`[data-tile="${scr.key}"] video`), label: `${scr.name} — screen` };
    else if (S.wbOpen || S.wbStage) stage = { source: $('#lv-wb-canvas'), label: 'Whiteboard', whiteboard: true };
    else {
      const h = hostEntry();
      stage = h ? { source: h.video ? tilesEl.querySelector(`[data-tile="${h.key}"] video`) : null, label: h.name } : { source: null, label: S.info.title };
    }
    const tiles = [];
    const push = (key, name, on) => tiles.push({ source: on ? tilesEl.querySelector(`[data-tile="${key}"] video`) : null, label: name, initials: initials(name) });
    push(`u${S.self.user_id}`, S.self.name, S.cam);
    S.peers.forEach((p) => push(`u${p.user_id}`, p.name, p.media.video && !!p.cam));
    // the stage person is not repeated as a tile when the stage is their camera
    const stageName = stage.label;
    return { stage, tiles: tiles.filter((t) => !(stage.source && !stage.whiteboard && !scr && t.label === stageName)) };
  }

  /* ---------------- active speaker ---------------- */
  const levels = createLevelMonitor((map) => {
    let best = null;
    let bestLevel = 0.06;
    map.forEach((lvl, id) => {
      const audioOn = id === `u${S.self.user_id}` ? S.mic : S.peers.get(Number(id.slice(1)))?.media.audio;
      if (audioOn && lvl > bestLevel) { best = id; bestLevel = lvl; }
    });
    if (best !== S.speaker) {
      S.speaker = best;
      tilesEl.querySelectorAll('.lv-tile').forEach((t) => t.classList.toggle('is-speaking', t.dataset.tile === best));
    }
  });
  levels.track(`u${S.self.user_id}`, S.local.stream);

  /* ---------------- local media ---------------- */
  function applyLocalEnabled() {
    S.local.stream.getAudioTracks().forEach((t) => { t.enabled = S.mic; });
    S.local.stream.getVideoTracks().forEach((t) => { t.enabled = S.cam; });
  }
  applyLocalEnabled();

  function sendMediaState() {
    S.sig?.send({ type: 'media_state', audio: S.mic, video: S.cam, screen: !!S.local.screen });
  }

  async function ensureTrack(kind) {
    const have = kind === 'audio' ? S.local.stream.getAudioTracks()[0] : S.local.stream.getVideoTracks()[0];
    if (have && have.readyState === 'live') return have;
    if (!hasMediaDevices()) { toast(mediaErrorMessage(null), 'error'); return null; }
    const { stream: s, error } = await getCameraMic({ audio: kind === 'audio', video: kind === 'video' });
    const t = s && (kind === 'audio' ? s.getAudioTracks()[0] : s.getVideoTracks()[0]);
    if (!t) { toast(mediaErrorMessage(error), 'error', { timeout: 8000 }); return null; }
    if (have) S.local.stream.removeTrack(have);
    S.local.stream.addTrack(t);
    S.peers.forEach((p) => p.link && p.link.setTrack(kind, t, S.local.stream));
    if (kind === 'audio') { levels.track(`u${S.self.user_id}`, S.local.stream); S.rec?.refreshAudio(); }
    return t;
  }

  async function setMic(on) {
    if (on && !(await ensureTrack('audio'))) return;
    S.mic = on;
    applyLocalEnabled();
    sendMediaState();
    paintSelf(); paintControls(); paintPeople();
  }
  async function setCam(on) {
    if (on && !(await ensureTrack('video'))) return;
    S.cam = on;
    applyLocalEnabled();
    sendMediaState();
    paintSelf(); paintControls(); updateStage(); paintPeople();
  }

  async function toggleScreen() {
    if (S.local.screen) { stopScreen(); return; }
    let s;
    try {
      s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    } catch (err) {
      if (err && err.name !== 'NotAllowedError' && err.name !== 'AbortError') toast('Screen sharing could not start. Please try again.', 'error');
      return;
    }
    const track = s.getVideoTracks()[0];
    if (!track) { stopStream(s); return; }
    try { track.contentHint = 'detail'; } catch { /* old browser */ }
    track.addEventListener('ended', () => { if (S.local.screen === s) stopScreen(); });
    S.local.screen = s;
    S.peers.forEach((p) => p.link && p.link.setScreen(track, s));
    sendMediaState();
    S.pinned = '';
    paintAll();
    announce('You are sharing your screen.');
  }
  function stopScreen() {
    const s = S.local.screen;
    if (!s) return;
    S.local.screen = null;
    stopStream(s);
    S.peers.forEach((p) => p.link && p.link.setScreen(null));
    sendMediaState();
    paintAll();
    announce('Screen sharing stopped.');
  }

  /* ---------------- peers ---------------- */
  const canPeer = (p) => !(S.self.role === 'student' && p.role === 'student' && S.room.status !== 'live');

  function createLink(p) {
    const link = new PeerLink({
      selfId: S.self.user_id,
      peerId: p.user_id,
      iceServers: S.ice,
      send: (data) => S.sig?.send({ type: 'signal', to: p.user_id, data: JSON.parse(JSON.stringify(data)) }),
      onStream: (kind, stream) => {
        if (p.link !== link) return;
        if (kind === 'screen') p.screen = stream;
        else { p.cam = stream; levels.track(`u${p.user_id}`, stream); S.rec?.refreshAudio(); }
        paintPeer(p);
        paintAll();
      },
      onState: (st) => {
        const el = tilesEl.querySelector(`[data-tile="u${p.user_id}"]`);
        if (el) el.dataset.conn = st;
      },
    });
    p.link = link;
    const a = S.local.stream.getAudioTracks()[0];
    const v = S.local.stream.getVideoTracks()[0];
    if (a) link.setTrack('audio', a, S.local.stream);
    if (v) link.setTrack('video', v, S.local.stream);
    if (S.local.screen) link.setScreen(S.local.screen.getVideoTracks()[0], S.local.screen);
    return link;
  }

  function addPeer(info2) {
    const p = S.peers.get(info2.user_id) || { user_id: info2.user_id, link: null, cam: null, screen: null };
    Object.assign(p, {
      name: info2.name || 'Participant',
      role: info2.role || 'student',
      hand: !!info2.hand,
      media: { audio: !!(info2.media && info2.media.audio), video: !!(info2.media && info2.media.video), screen: !!(info2.media && info2.media.screen) },
    });
    S.peers.set(p.user_id, p);
    if (!p.link && canPeer(p)) createLink(p);
    return p;
  }

  function dropPeer(uid) {
    const p = S.peers.get(uid);
    if (!p) return;
    p.link?.close();
    p.link = null;
    levels.untrack(`u${uid}`);
    removeTile(`u${uid}`);
    removeTile(`u${uid}-screen`);
    S.peers.delete(uid);
    if (S.pinned && S.pinned.startsWith(`u${uid}`)) S.pinned = '';
    S.rec?.refreshAudio();
  }

  function resetPeers() {
    [...S.peers.keys()].forEach(dropPeer);
  }

  /* ---------------- room state ---------------- */
  function applyRoomState(rs) {
    if (!rs) return;
    const was = S.room.status;
    const wasRec = S.room.recording;
    S.room = { ...S.room, ...rs };
    if (was !== 'live' && S.room.status === 'live') {
      if (S.welcomed && was) { toast('The class has started.'); announce('The class has started.'); }
      S.peers.forEach((p) => { if (!p.link && canPeer(p)) createLink(p); });
    }
    if (S.room.recording && !wasRec) showRecordingNotice();
    if (!S.room.recording) { $('#lv-notice').hidden = true; S.recNoticeShown = false; }
    S.wb.setEnabled(isMod() || !!S.room.wb_students_allowed);
    paintHeader();
    paintWbTools();
    paintControls();
    paintPeople();
  }

  function showRecordingNotice() {
    if (S.recNoticeShown) return;
    S.recNoticeShown = true;
    if (S.rec && S.rec.active) return; // the person recording doesn't need the notice
    $('#lv-notice').hidden = false;
    announce('This class is being recorded.');
  }
  $('#lv-notice-ok').addEventListener('click', () => { $('#lv-notice').hidden = true; $('#ctl-mic')?.focus(); });

  function paintHeader() {
    const st = S.room.status;
    setHtml($('#lv-status'), st === 'live' ? html`<span class="badge badge--live">Live</span>` : html`<span class="badge badge--info">${st === 'scheduled' ? 'Not started' : st}</span>`);
    $('#lv-rec').hidden = !S.room.recording;
    $('#lv-start').hidden = !(isMod() && st !== 'live');
    const wait = $('#lv-wait');
    const waiting = S.self.role === 'student' && st !== 'live';
    wait.hidden = !waiting;
    if (waiting) {
      setHtml(wait, html`<div class="lv-wait__card"><span class="spinner" aria-hidden="true"></span>
        <h2>Waiting for ${S.info.teacher_name || 'your teacher'} to start the class</h2>
        <p>${S.room.host_present ? 'Your teacher is in the room and will start soon.' : 'You’ll be connected automatically when the class starts.'} Keep this page open.</p></div>`);
    }
  }

  function setBanner(content, tone = 'warning') {
    const b = $('#lv-banner');
    if (!content) { b.hidden = true; setHtml(b, ''); return; }
    b.className = `lv-banner lv-banner--${tone}`;
    setHtml(b, content);
    b.hidden = false;
  }

  /* ---------------- controls ---------------- */
  function paintControls() {
    const hasA = S.local.stream.getAudioTracks().length > 0;
    const hasV = S.local.stream.getVideoTracks().length > 0;
    const mic = $('#ctl-mic');
    mic.setAttribute('aria-pressed', String(S.mic));
    mic.classList.toggle('is-off', !S.mic);
    setHtml(mic, html`${lvIcon(S.mic ? 'mic' : 'micOff')}<span>${S.mic ? 'Mute' : (hasA ? 'Unmute' : 'Mic off')}</span>`);
    mic.setAttribute('aria-label', S.mic ? 'Microphone on — mute' : 'Microphone off — unmute');
    const cam = $('#ctl-cam');
    cam.setAttribute('aria-pressed', String(S.cam));
    cam.classList.toggle('is-off', !S.cam);
    setHtml(cam, html`${lvIcon(S.cam ? 'cam' : 'camOff')}<span>${S.cam ? 'Stop video' : (hasV ? 'Start video' : 'Camera off')}</span>`);
    cam.setAttribute('aria-label', S.cam ? 'Camera on — turn off' : 'Camera off — turn on');
    const scr = $('#ctl-screen');
    if (scr) {
      scr.setAttribute('aria-pressed', String(!!S.local.screen));
      scr.classList.toggle('is-active', !!S.local.screen);
      scr.querySelector('span').textContent = S.local.screen ? 'Stop sharing' : 'Share screen';
    }
    const hand = $('#ctl-hand');
    hand.setAttribute('aria-pressed', String(S.hand));
    hand.classList.toggle('is-active', S.hand);
    hand.querySelector('span').textContent = S.hand ? 'Lower hand' : 'Raise hand';
    $('#ctl-end').hidden = !isMod();
    const rec = $('#ctl-rec');
    const recActive = !!(S.rec && S.rec.active);
    rec.hidden = !canRec();
    rec.classList.toggle('is-rec', recActive);
    rec.setAttribute('aria-pressed', String(recActive));
    rec.disabled = !!(S.rec && (S.rec.state === 'stopping' || S.rec.state === 'uploading'));
    setHtml(rec, html`${lvIcon(recActive ? 'stopRec' : 'rec')}<span>${recActive ? 'Stop recording' : 'Record'}</span>`);
    const panelOpen = (k) => S.panel === k;
    $('#ctl-chat').setAttribute('aria-expanded', String(panelOpen('chat')));
    $('#ctl-people').setAttribute('aria-expanded', String(panelOpen('people')));
    $('#ctl-chat').classList.toggle('is-active', panelOpen('chat'));
    $('#ctl-people').classList.toggle('is-active', panelOpen('people'));
    const badge = $('#ctl-chat-badge');
    badge.hidden = !S.unread;
    badge.textContent = S.unread > 9 ? '9+' : String(S.unread);
    $('#lv-people-count').textContent = String(S.peers.size + 1);
  }

  function setPanel(k) {
    S.panel = k;
    const panel = $('#lv-panel');
    panel.hidden = !k;
    $('#lv').classList.toggle('has-panel', !!k);
    if (k) {
      $('#lv-chat').hidden = k !== 'chat';
      $('#lv-people').hidden = k !== 'people';
      $('#lv-tab-chat').setAttribute('aria-selected', String(k === 'chat'));
      $('#lv-tab-people').setAttribute('aria-selected', String(k === 'people'));
      if (k === 'chat') { S.unread = 0; scrollChat(); }
    }
    paintControls();
    if (k === 'people') paintPeople();
  }
  app.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', () => setPanel(b.dataset.panel)));
  $('#lv-panel-close').addEventListener('click', () => { const from = S.panel; setPanel(null); $(`#ctl-${from}`)?.focus(); });
  $('#lv-panel').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && window.innerWidth < 900) { const from = S.panel; setPanel(null); $(`#ctl-${from}`)?.focus(); }
  });

  app.querySelector('.lv-controls').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ctl]');
    if (!b || b.disabled) return;
    switch (b.dataset.ctl) {
      case 'mic': return setMic(!S.mic);
      case 'cam': return setCam(!S.cam);
      case 'screen': return toggleScreen();
      case 'hand': S.hand = !S.hand; S.sig?.send({ type: 'hand', raised: S.hand }); paintSelf(); paintControls(); paintPeople(); return announce(S.hand ? 'Hand raised.' : 'Hand lowered.');
      case 'board': S.wbOpen = !S.wbOpen; if (S.wbOpen) S.pinned = ''; paintAll(); paintWbTools(); return undefined;
      case 'chat': setPanel(S.panel === 'chat' ? null : 'chat'); if (S.panel === 'chat') $('#lv-chat-input').focus(); return undefined;
      case 'people': return setPanel(S.panel === 'people' ? null : 'people');
      case 'rec': return (S.rec && S.rec.active) ? stopRecording() : startRecording();
      case 'leave': return leave();
      case 'end': return endClass();
      default: return undefined;
    }
  });

  tilesEl.addEventListener('click', (e) => {
    const pin = e.target.closest('[data-pin]');
    if (!pin) return;
    S.pinned = S.pinned === pin.dataset.pin ? '' : pin.dataset.pin;
    if (S.pinned) S.wbOpen = false;
    paintAll();
  });
  $('#lv-start').addEventListener('click', () => S.sig?.send({ type: 'start_class' }));

  // Keyboard shortcuts (when not typing): Alt+A mic, Alt+V camera, Alt+H hand, Alt+C chat.
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || S.ended) return;
    const k = e.code;
    const map = { KeyA: 'mic', KeyV: 'cam', KeyH: 'hand', KeyC: 'chat' };
    if (!map[k]) return;
    e.preventDefault();
    $(`#ctl-${map[k]}`)?.click();
  });

  /* ---------------- chat ---------------- */
  const chatLog = $('#lv-chat-log');
  function scrollChat() { chatLog.scrollTop = chatLog.scrollHeight; }
  function chatItem(m) {
    const mine = m.user_id === S.self.user_id;
    const role = m.role && m.role !== 'student' ? ROLE_LABEL[m.role] || 'Staff' : '';
    return html`<li class="lv-msg${mine ? ' is-mine' : ''}">
      <div class="lv-msg__head"><span class="lv-msg__name">${mine ? 'You' : m.name}</span>${role ? html`<span class="lv-msg__role">${role}</span>` : ''}
        <time datetime="${m.created_at}">${fmtTime(m.created_at)}</time></div>
      <div class="lv-msg__text">${m.text}</div></li>`;
  }
  function renderChat(list) {
    setHtml(chatLog, list.length ? html`${list.map(chatItem)}` : html`<li class="lv-chat__empty">No messages yet. Say hello!</li>`);
    scrollChat();
  }
  function appendChat(m) {
    chatLog.querySelector('.lv-chat__empty')?.remove();
    const nearBottom = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 80;
    chatLog.insertAdjacentHTML('beforeend', String(chatItem(m)));
    while (chatLog.children.length > 300) chatLog.firstElementChild.remove();
    if (nearBottom || m.user_id === S.self.user_id) scrollChat();
    if (S.panel !== 'chat' && m.user_id !== S.self.user_id) { S.unread += 1; paintControls(); }
  }
  $('#lv-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#lv-chat-input');
    const text = input.value.trim();
    if (!text) return;
    if (!S.sig || !S.sig.send({ type: 'chat', text: text.slice(0, 1000) })) { toast('Not connected — your message was not sent.', 'error'); return; }
    input.value = '';
  });

  /* ---------------- participants ---------------- */
  function paintPeople() {
    const box = $('#lv-people');
    const everyone = [{ ...S.self, hand: S.hand, media: { audio: S.mic, video: S.cam }, self: true }, ...S.peers.values()];
    everyone.sort((a, b) => (a.role === 'host' ? -1 : b.role === 'host' ? 1 : 0) || (b.hand - a.hand) || String(a.name).localeCompare(String(b.name)));
    const mod = isMod();
    setHtml(box, html`
      ${mod ? html`<div class="lv-people__host" role="group" aria-label="Host controls">
        <button type="button" class="btn btn--secondary btn--sm" data-host="mute_all">${lvIcon('micOff', 16)} Mute all</button>
        <button type="button" class="btn btn--secondary btn--sm" data-host="lock" aria-pressed="${String(!!S.room.locked)}">${lvIcon(S.room.locked ? 'lock' : 'unlock', 16)} ${S.room.locked ? 'Unlock room' : 'Lock room'}</button>
        <button type="button" class="btn btn--secondary btn--sm" data-host="wb_allow" aria-pressed="${String(!!S.room.wb_students_allowed)}">${lvIcon('pen', 16)} ${S.room.wb_students_allowed ? 'Stop student drawing' : 'Let students draw'}</button>
      </div>` : ''}
      ${S.room.locked ? html`<p class="text-xs text-muted lv-people__note">${lvIcon('lock', 13)} The room is locked — new students can’t join.</p>` : ''}
      <ul class="lv-people__list">${everyone.map((p) => html`<li class="lv-person">
        <span class="lv-avatar lv-avatar--sm" aria-hidden="true">${initials(p.name)}</span>
        <div class="lv-person__main"><span class="lv-person__name truncate">${p.name}${p.self ? ' (you)' : ''}</span>
          <span class="lv-person__role">${ROLE_LABEL[p.role] || 'Participant'}</span></div>
        <span class="lv-person__icons">
          ${p.hand ? html`<span class="lv-person__hand" title="Hand raised">${lvIcon('hand', 16)}<span class="sr-only">Hand raised</span></span>` : ''}
          <span title="${p.media.audio ? 'Microphone on' : 'Microphone off'}">${lvIcon(p.media.audio ? 'mic' : 'micOff', 16)}<span class="sr-only">${p.media.audio ? 'Microphone on' : 'Microphone off'}</span></span>
          <span title="${p.media.video ? 'Camera on' : 'Camera off'}">${lvIcon(p.media.video ? 'cam' : 'camOff', 16)}<span class="sr-only">${p.media.video ? 'Camera on' : 'Camera off'}</span></span>
        </span>
        ${mod && !p.self ? html`<span class="lv-person__actions">
          <button type="button" class="btn btn--ghost btn--sm btn--icon" data-mute="${p.user_id}" ${p.media.audio ? '' : raw('disabled')} aria-label="Mute ${p.name}" title="Mute">${lvIcon('micOff', 16)}</button>
          ${p.role === 'student' ? html`<button type="button" class="btn btn--danger-ghost btn--sm btn--icon" data-kick="${p.user_id}" aria-label="Remove ${p.name} from the class" title="Remove">${lvIcon('userX', 16)}</button>` : ''}
        </span>` : ''}
      </li>`)}</ul>`);
    $('#lv-people-count').textContent = String(everyone.length);
  }
  $('#lv-people').addEventListener('click', async (e) => {
    const h = e.target.closest('[data-host]');
    if (h) {
      if (h.dataset.host === 'mute_all') { S.sig?.send({ type: 'mute_all' }); toast('Everyone else has been muted.'); }
      if (h.dataset.host === 'lock') S.sig?.send({ type: 'lock', locked: !S.room.locked });
      if (h.dataset.host === 'wb_allow') S.sig?.send({ type: 'wb_allow', allowed: !S.room.wb_students_allowed });
      return;
    }
    const m = e.target.closest('[data-mute]');
    if (m) { S.sig?.send({ type: 'mute', user_id: Number(m.dataset.mute) }); return; }
    const k = e.target.closest('[data-kick]');
    if (k) {
      const p = S.peers.get(Number(k.dataset.kick));
      if (!p) return;
      if (await confirmDialog({ title: `Remove ${p.name}?`, message: 'They will leave the class now and cannot rejoin this class.', confirmText: 'Remove', danger: true })) {
        S.sig?.send({ type: 'kick', user_id: p.user_id });
      }
    }
  });

  /* ---------------- whiteboard ---------------- */
  S.wb = createWhiteboard($('#lv-wb-canvas'), { onOp: (op) => S.sig?.send({ type: 'wb', op }) });
  function paintWbTools() {
    const tools = $('#lv-wb-tools');
    const can = S.wb.enabled;
    const t = S.wb.tool;
    setHtml(tools, can ? html`
      ${WB_COLORS.map((c) => html`<button type="button" class="lv-swatch" data-wb-color="${c.value}" style="--swatch:${c.value}" aria-pressed="${String(!t.erase && t.color === c.value)}" aria-label="Pen colour ${c.label}" title="${c.label}"></button>`)}
      <label class="sr-only" for="lv-wb-size">Pen size</label>
      <select id="lv-wb-size" class="select lv-wb__size">${[[3, 'Thin'], [6, 'Medium'], [12, 'Thick']].map(([v, l]) => html`<option value="${v}" ${t.size === v ? raw('selected') : ''}>${l}</option>`)}</select>
      <button type="button" class="btn btn--ghost btn--sm" data-wb-tool="eraser" aria-pressed="${String(!!t.erase)}">${lvIcon('eraser', 16)} Eraser</button>
      ${isMod() ? html`<button type="button" class="btn btn--ghost btn--sm" data-wb-tool="clear">${lvIcon('trash', 16)} Clear</button>
        <button type="button" class="btn btn--ghost btn--sm" data-wb-tool="stage" aria-pressed="${String(S.wbStage)}">${lvIcon('expand', 16)} ${S.wbStage ? 'Stop showing to everyone' : 'Show to everyone'}</button>` : ''}
    ` : html`<span class="text-sm">${lvIcon('board', 16)} View only — the teacher can let students draw.</span>`);
  }
  $('#lv-wb-tools').addEventListener('click', async (e) => {
    const c = e.target.closest('[data-wb-color]');
    if (c) { S.wb.setTool({ color: c.dataset.wbColor, erase: false }); paintWbTools(); return; }
    const tb = e.target.closest('[data-wb-tool]');
    if (!tb) return;
    if (tb.dataset.wbTool === 'eraser') { S.wb.setTool({ erase: !S.wb.tool.erase }); paintWbTools(); }
    if (tb.dataset.wbTool === 'clear') {
      if (await confirmDialog({ title: 'Clear the whiteboard?', message: 'This clears the board for everyone.', confirmText: 'Clear', danger: true })) {
        S.wb.clear();
        S.sig?.send({ type: 'wb', op: { kind: 'clear' } });
      }
    }
    if (tb.dataset.wbTool === 'stage') {
      S.wbStage = !S.wbStage;
      S.sig?.send({ type: 'wb', op: { kind: 'stage', on: S.wbStage } });
      paintWbTools();
      updateStage();
    }
  });
  $('#lv-wb-tools').addEventListener('change', (e) => {
    if (e.target.id === 'lv-wb-size') { S.wb.setTool({ size: Number(e.target.value) || 4 }); }
  });

  /* ---------------- recording (host) ---------------- */
  function paintRecbar(st) {
    const bar = $('#lv-recbar');
    const t = st.elapsed || 0;
    const mmss = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    $('#lv-rec-time').textContent = st.state === 'recording' ? mmss : '';
    if (st.state === 'idle') { bar.hidden = true; return; }
    bar.hidden = false;
    const mb = (st.bytes / 1048576).toFixed(1);
    let text;
    let tone = 'rec';
    if (st.state === 'recording') text = html`<span class="lv-rec__dot" aria-hidden="true"></span> Recording ${mmss} · uploaded ${st.uploaded} part${st.uploaded === 1 ? '' : 's'} (${mb} MB)${st.retrying ? ' · connection problem, retrying…' : ''}`;
    else if (st.state === 'stopping' || st.state === 'uploading') { text = html`<span class="spinner" aria-hidden="true"></span> Saving recording… ${st.pending ? `${st.pending} part${st.pending === 1 ? '' : 's'} left to upload` : 'finishing'} (${mb} MB)${st.retrying ? ' · retrying…' : ''}. Keep this page open.`; tone = 'info'; }
    else if (st.state === 'done') { text = html`${icon('checkCircle', 16)} Recording saved (${mb} MB). <a href="/portal/recording.html?id=${st.recording && st.recording.id}" target="_blank" rel="noopener">Watch it</a>`; tone = 'ok'; }
    else if (st.state === 'failed') { text = html`${icon('alert', 16)} Recording failed: ${st.error || 'upload error'}`; tone = 'error'; }
    else { bar.hidden = true; return; }
    bar.className = `lv-recbar lv-recbar--${tone}`;
    setHtml(bar, text);
  }

  async function startRecording() {
    if (!canRec()) return;
    if (S.room.recording && !(S.rec && S.rec.active)) { toast('Someone else is already recording this class.', 'warning'); return; }
    const m = openModal({
      title: 'Record this class',
      description: 'The recording includes the stage, everyone’s video tiles, all voices and is saved to this course’s recordings.',
      body: html`<div class="alert alert--warning">${icon('alert', 16)}<div>Everyone in the room will see a red <strong>REC</strong> sign and a recording notice for as long as you record.</div></div>
        <label class="check lv-consent-check"><input type="checkbox" id="rec-consent"> <span>I have told everyone in this class that it is being recorded, and recording is allowed for this class.</span></label>`,
      footer: html`<button type="button" class="btn btn--secondary" data-close>Cancel</button>
        <button type="button" class="btn btn--danger" id="rec-go" disabled>${lvIcon('rec', 16)} Start recording</button>`,
    });
    const chk = m.el.querySelector('#rec-consent');
    const go = m.el.querySelector('#rec-go');
    chk.addEventListener('change', () => { go.disabled = !chk.checked; });
    go.addEventListener('click', async () => {
      if (!chk.checked) return;
      m.setBusy(true);
      go.disabled = true;
      const rec = new ClassRecorder({
        classId: S.info.id || classId,
        title: S.info.title,
        getLayout: recordingLayout,
        getAudioTracks: () => [
          ...S.local.stream.getAudioTracks().filter((t) => t.enabled),
          ...[...S.peers.values()].flatMap((p) => (p.cam ? p.cam.getAudioTracks() : [])),
        ],
        onStatus: (st) => { paintRecbar(st); if (st.state === 'failed') { S.sig?.send({ type: 'recording', state: 'stopped' }); paintControls(); } },
      });
      try {
        await rec.start();
        S.rec = rec;
        S.recNoticeShown = true;
        S.sig?.send({ type: 'recording', state: 'started' });
        m.setBusy(false);
        m.close(true);
        toast('Recording started.');
        paintControls();
      } catch (err) {
        m.setBusy(false);
        go.disabled = false;
        rec.abort();
        toastError(err, 'Could not start recording.');
      }
    });
  }

  async function stopRecording() {
    const rec = S.rec;
    if (!rec || !rec.active) return null;
    S.sig?.send({ type: 'recording', state: 'stopped' });
    paintControls();
    try {
      const r = await rec.stop();
      toast('Recording saved. Students of this batch can watch it now.');
      return r;
    } catch (err) {
      toastError(err, 'The recording could not be saved.');
      return null;
    } finally {
      paintControls();
    }
  }

  // Tab close while recording/uploading: warn, and abort the capture if the page really unloads.
  window.addEventListener('beforeunload', (e) => {
    if (S.rec && S.rec.busy) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('pagehide', () => {
    if (S.rec && S.rec.busy) S.rec.abort();
    S.sig?.close();
    stopStream(S.local.stream);
    stopStream(S.local.screen);
  });

  /* ---------------- leave / end ---------------- */
  function teardown() {
    S.ended = true;
    S.sig?.close();
    resetPeers();
    levels.stop();
    stopStream(S.local.stream);
    stopStream(S.local.screen);
    stageVideo.srcObject = null;
  }

  async function leave() {
    if (S.rec && S.rec.active) {
      if (!await confirmDialog({ title: 'Stop recording and leave?', message: 'The recording is stopped and saved before you leave.', confirmText: 'Stop and leave', danger: true })) return;
      await stopRecording();
    } else if (!await confirmDialog({ title: 'Leave the class?', message: 'You can rejoin while the class is running.', confirmText: 'Leave', danger: true })) {
      return;
    }
    teardown();
    finalPage('You left the class', 'You can rejoin while the class is still running.', true);
  }

  async function endClass() {
    if (!await confirmDialog({ title: 'End the class for everyone?', message: `Everyone is disconnected and the class is marked completed.${S.rec && S.rec.active ? ' The recording is stopped and saved first.' : ''}`, confirmText: 'End class', danger: true })) return;
    if (S.rec && S.rec.active) await stopRecording();
    if (!S.sig || !S.sig.send({ type: 'end_class' })) toast('Not connected — please try again.', 'error');
  }

  async function finalPage(title, text, rejoin = false, back = null) {
    if (S.rec && S.rec.busy && S.rec.state !== 'aborted') {
      statusPage({ title: 'Saving the recording…', text: 'Keep this page open until the upload finishes.' });
      try { await (S.rec.active ? stopRecording() : S.rec.pumping); } catch { /* shown by toast */ }
    }
    const recLink = S.rec && S.rec.state === 'done' && S.rec.recording ? `/portal/recording.html?id=${S.rec.recording.id}` : '';
    statusPage({ title, text, tone: rejoin ? 'info' : 'danger',
      actions: html`${rejoin ? html`<a class="btn btn--primary" href="${window.location.pathname}${window.location.search}">Rejoin class</a>` : ''}
        ${recLink ? html`<a class="btn btn--secondary" href="${recLink}">Watch the recording</a>` : ''}
        ${back ? html`<a class="btn btn--primary" href="${back.href}" data-live-back>${back.label}</a>` : ''}
        <a class="btn ${rejoin || back ? 'btn--secondary' : 'btn--primary'}" href="${home}">Back to dashboard</a>` });
  }

  /* ---------------- signaling ---------------- */
  function onMessage(msg) {
    switch (msg.type) {
      case 'welcome': {
        S.welcomed = false;
        resetPeers();
        S.self = { ...S.self, ...msg.self };
        S.ice = Array.isArray(msg.ice_servers) ? msg.ice_servers : [];
        applyRoomState(msg.room_state);
        (msg.peers || []).forEach(addPeer);
        renderChat(Array.isArray(msg.chat_history) ? msg.chat_history : []);
        const hist = Array.isArray(msg.wb_history) ? msg.wb_history : [];
        S.wb.replay(hist);
        const stageOps = hist.filter((o) => o && o.kind === 'stage');
        S.wbStage = stageOps.length ? !!stageOps[stageOps.length - 1].on : false;
        S.welcomed = true;
        setBanner(null);
        sendMediaState();
        if (S.hand) S.sig.send({ type: 'hand', raised: true });
        if (S.rec && S.rec.active) S.sig.send({ type: 'recording', state: 'started' });
        paintAll();
        paintWbTools();
        break;
      }
      case 'peer_joined': {
        const p = addPeer(msg.peer || {});
        paintAll();
        announce(`${p.name} joined.`);
        break;
      }
      case 'peer_left': {
        const p = S.peers.get(msg.user_id);
        dropPeer(msg.user_id);
        paintAll();
        if (p) announce(`${p.name} left.`);
        break;
      }
      case 'signal': {
        const p = S.peers.get(msg.from);
        if (!p) return;
        if (!p.link) createLink(p);
        p.link.handle(msg.data);
        break;
      }
      case 'media_state': {
        const p = S.peers.get(msg.user_id);
        if (!p) return;
        p.media = { audio: !!msg.audio, video: !!msg.video, screen: !!msg.screen };
        paintPeer(p);
        paintAll();
        break;
      }
      case 'hand': {
        if (msg.user_id === S.self.user_id) { S.hand = !!msg.raised; paintSelf(); paintControls(); paintPeople(); return; }
        const p = S.peers.get(msg.user_id);
        if (!p) return;
        p.hand = !!msg.raised;
        paintPeer(p);
        paintPeople();
        if (p.hand && isMod()) toast(`${p.name} raised a hand.`, 'info');
        if (p.hand) announce(`${p.name} raised a hand.`);
        break;
      }
      case 'chat':
        appendChat(msg);
        break;
      case 'mute':
        if (msg.user_id === S.self.user_id && S.mic) { setMic(false); toast('The host muted your microphone.', 'info'); }
        break;
      case 'mute_all':
        if (S.self.role !== 'host' && S.mic) { setMic(false); toast('The host muted everyone.', 'info'); }
        break;
      case 'room_state':
        applyRoomState(msg.room_state);
        break;
      case 'recording':
        applyRoomState(msg.room_state || { recording: msg.state === 'started' });
        break;
      case 'wb': {
        const op = cleanOp(msg.op);
        if (!op) return;
        if (op.kind === 'stage') {
          S.wbStage = op.on;
          if (op.on && !isMod()) toast('The teacher is showing the whiteboard.', 'info');
          paintWbTools();
          updateStage();
        } else {
          S.wb.apply(op);
        }
        break;
      }
      case 'kicked':
        S.kicked = msg.message || 'You were removed from this class by the host.';
        break;
      case 'class_ended':
        S.classEnded = true;
        applyRoomState(msg.room_state);
        break;
      case 'error':
        if (msg.fatal) return;
        if (['PEER_NOT_FOUND', 'NOT_LIVE', 'SESSION_ENDED', 'REPLACED', 'FORBIDDEN', 'KICKED'].includes(msg.code)) return; // the close page explains it
        toast(msg.message || 'Something went wrong.', msg.code === 'RATE_LIMITED' ? 'warning' : 'error');
        break;
      default:
        break;
    }
  }

  let reconnectChecks = 0;
  function onStatus(status, data) {
    const conn = $('#lv-conn');
    if (status === 'connecting') {
      conn.textContent = S.welcomed ? '' : 'Connecting…';
    } else if (status === 'open') {
      conn.textContent = '';
      reconnectChecks = 0;
    } else if (status === 'reconnecting') {
      S.welcomed = false;
      resetPeers();
      paintAll();
      setBanner(html`<span class="spinner" aria-hidden="true"></span> Connection lost — reconnecting in ${Math.ceil(data.delay / 1000)} s…
        <button type="button" class="btn btn--secondary btn--sm" id="lv-retry-now">Retry now</button>`);
      $('#lv-retry-now')?.addEventListener('click', () => S.sig.reconnectNow());
      // Refusals before the WebSocket upgrade are opaque (no close code): check whether the session is still valid.
      if (data.attempt >= 2 && reconnectChecks < 3) {
        reconnectChecks += 1;
        getMe({ force: true }).then((u) => {
          if (!u) { teardown(); window.location.assign(loginUrl()); }
        }).catch(() => {});
      }
    } else if (status === 'closed') {
      const err = data.error || {};
      const fin = () => {
        teardown();
        if (S.kicked || err.code === 'KICKED') return finalPage('You were removed from the class', S.kicked || err.message);
        // §32: 4001 after error SESSION_ENDED = signed out / suspended / password changed elsewhere → sign in again.
        if (data.code === 4001 && err.code === 'SESSION_ENDED') {
          statusPage({ title: 'Your session has ended', text: `${err.message || 'You were signed out (for example from another device or by an administrator).'} Taking you to the sign-in page…`, tone: 'danger',
            actions: html`<a class="btn btn--primary" href="${loginUrl()}" data-live-relogin>Sign in again</a>` });
          setTimeout(() => window.location.assign(loginUrl()), 2500);
          return undefined;
        }
        // §32: 4403 after error FORBIDDEN (not a kick) = no longer enrolled in this batch → no rejoin / reconnect.
        if (data.code === 4403 && err.code !== 'KICKED') {
          return finalPage('You can’t join this class any more', err.message || 'You are no longer enrolled in this batch. Please contact your teacher or the office.', false,
            user.role === 'student' ? { href: '/portal/student/timetable.html', label: 'Back to my timetable' } : null);
        }
        switch (data.code) {
          case 4000: return finalPage('The class has ended', 'Thank you for joining. Recordings, if any, appear in your recordings list.');
          case 4001: return finalPage('Opened in another window', 'You joined this class from another window or tab, so this one was disconnected.', true);
          case 4008: return finalPage('The class room is full', err.message || 'Please contact your teacher.');
          case 4423: return finalPage('The room is locked', err.message || 'The host has locked this room. Please ask your teacher to unlock it.', true);
          default: return finalPage('You can’t join this class right now', err.message || 'Please try again later.', data.code === 4409);
        }
      };
      fin();
    }
  }

  S.sig = createSignaling(classId, { onMessage, onStatus });
  paintHeader();
  paintAll();
  paintWbTools();
  setPanel(S.panel);
  $('#main').focus({ preventScroll: true });
}
