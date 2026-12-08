// Live class capture in the host's browser (§23): composes the stage (screen share > whiteboard > teacher camera)
// plus small participant tiles onto a 1280×720 canvas at 25 fps, mixes every participant's audio with WebAudio,
// records with MediaRecorder (WebM VP9/VP8 + Opus — whatever the browser supports) and uploads 5-second chunks
// strictly in order: POST /recordings → PUT /recordings/:id/chunks/:index … → POST /recordings/:id/complete.
import { api } from '../../core/api.js';
import { audioContext, resumeAudio } from './audio.js';

export const REC_W = 1280;
export const REC_H = 720;
const FPS = 25;
const TIMESLICE_MS = 5000;
const MAX_TRIES = 8;

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
];

export function pickMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  return MIME_CANDIDATES.find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
}

export function canRecord() {
  return typeof MediaRecorder !== 'undefined' && !!pickMime()
    && typeof HTMLCanvasElement.prototype.captureStream === 'function' && !!(window.AudioContext || window.webkitAudioContext);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * new ClassRecorder({ classId, title, getLayout, getAudioTracks, onStatus })
 *  getLayout() → { stage: { source: HTMLVideoElement|HTMLCanvasElement|null, label, whiteboard }, tiles: [{ source, label }] }
 *  getAudioTracks() → MediaStreamTrack[] (local mic + every remote participant)
 *  onStatus({ state, elapsed, uploaded, pending, bytes, retrying, error, recording })
 */
export class ClassRecorder {
  constructor({ classId, title = '', getLayout, getAudioTracks, onStatus }) {
    Object.assign(this, { classId, title, getLayout, getAudioTracks, onStatus });
    this.state = 'idle';
    this.queue = [];
    this.nextIndex = 0;
    this.uploaded = 0;
    this.bytes = 0;
    this.retrying = false;
    this.error = null;
    this.audioSources = new Map();
    this.pumping = null;
  }

  get active() { return this.state === 'recording' || this.state === 'stopping'; }
  get busy() { return this.active || this.queue.length > 0 || !!this.pumping; }

  emit() {
    this.onStatus({
      state: this.state,
      elapsed: this.startedAt ? Math.round(((this.stoppedAt || Date.now()) - this.startedAt) / 1000) : 0,
      uploaded: this.uploaded,
      pending: this.queue.length + (this.pumping ? 1 : 0),
      bytes: this.bytes,
      retrying: this.retrying,
      error: this.error,
      recording: this.recording,
    });
  }

  async start() {
    const mime = pickMime();
    if (!mime) throw new Error('This browser cannot record video. Use the latest Chrome, Edge or Firefox on a computer.');
    resumeAudio();
    this.recording = await api.post('/recordings', { class_id: this.classId, consent_confirmed: true, mime });

    // Canvas compositor
    this.canvas = document.createElement('canvas');
    this.canvas.width = REC_W;
    this.canvas.height = REC_H;
    this.g = this.canvas.getContext('2d', { alpha: false });
    this.draw();
    const videoStream = this.canvas.captureStream(FPS);

    // Audio mix
    const ac = audioContext();
    this.dest = ac.createMediaStreamDestination();
    // A silent source keeps the audio track producing samples even when nobody has a microphone.
    this.silence = ac.createConstantSource ? ac.createConstantSource() : null;
    if (this.silence) {
      const mute = ac.createGain();
      mute.gain.value = 0;
      this.silence.connect(mute).connect(this.dest);
      this.silence.start();
    }
    this.refreshAudio();

    const stream = new MediaStream([...videoStream.getVideoTracks(), ...this.dest.stream.getAudioTracks()]);
    this.mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
    this.mr.addEventListener('dataavailable', (e) => {
      if (e.data && e.data.size > 0) { this.queue.push(e.data); this.pump(); }
    });
    this.stopped = new Promise((resolve) => this.mr.addEventListener('stop', resolve, { once: true }));
    this.mr.addEventListener('error', () => { this.error = 'The browser stopped recording unexpectedly.'; this.emit(); });

    this.state = 'recording';
    this.startedAt = Date.now();
    this.mr.start(TIMESLICE_MS);
    this.loop();
    this.ticker = setInterval(() => this.emit(), 1000);
    this.emit();
    return this.recording;
  }

  /** Draw at ~25 fps with requestAnimationFrame; fall back to a timer while the tab is hidden (rAF pauses). */
  loop() {
    const frame = 1000 / FPS;
    let last = 0;
    const step = (t) => {
      if (this.state !== 'recording' && this.state !== 'stopping') return;
      if (t - last >= frame - 2) { last = t; this.draw(); }
      if (document.hidden) this.timer = setTimeout(() => step(performance.now()), frame);
      else this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
    this.onVis = () => { if (!document.hidden) { clearTimeout(this.timer); cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(step); } else { cancelAnimationFrame(this.raf); this.timer = setTimeout(() => step(performance.now()), frame); } };
    document.addEventListener('visibilitychange', this.onVis);
  }

  /** Connect every current audio track to the mix (idempotent; call when participants change). */
  refreshAudio() {
    if (!this.dest) return;
    const ac = audioContext();
    const tracks = (this.getAudioTracks() || []).filter((t) => t && t.readyState === 'live');
    const ids = new Set(tracks.map((t) => t.id));
    for (const [id, src] of this.audioSources) {
      if (!ids.has(id)) { try { src.disconnect(); } catch { /* ignore */ } this.audioSources.delete(id); }
    }
    for (const t of tracks) {
      if (this.audioSources.has(t.id)) continue;
      try {
        const src = ac.createMediaStreamSource(new MediaStream([t]));
        src.connect(this.dest);
        this.audioSources.set(t.id, src);
      } catch { /* ignore */ }
    }
  }

  draw() {
    const g = this.g;
    if (!g) return;
    const layout = this.getLayout() || {};
    g.fillStyle = '#0f1c26';
    g.fillRect(0, 0, REC_W, REC_H);
    const stage = layout.stage || {};
    if (stage.whiteboard) {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, REC_W, REC_H);
    }
    if (!this.drawSource(stage.source, 0, 0, REC_W, REC_H, !stage.whiteboard)) {
      g.fillStyle = '#e6f2f1';
      g.font = '600 34px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
      g.textAlign = 'center';
      g.fillText(stage.label || this.title || 'VIDYORA Live', REC_W / 2, REC_H / 2);
      g.textAlign = 'left';
    }
    if (stage.label) this.label(stage.label, 16, 16, true);

    // Participant tiles along the bottom-right edge
    const tiles = (layout.tiles || []).slice(0, 6);
    const tw = 192;
    const th = 108;
    const gap = 8;
    let x = REC_W - gap - tw;
    const y = REC_H - gap - th;
    for (const t of tiles) {
      g.fillStyle = '#1b2f3e';
      g.fillRect(x, y, tw, th);
      if (!this.drawSource(t.source, x, y, tw, th, false)) {
        g.fillStyle = '#9fb3c4';
        g.font = '600 28px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        g.textAlign = 'center';
        g.fillText(t.initials || '•', x + tw / 2, y + th / 2 + 10);
        g.textAlign = 'left';
      }
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 1;
      g.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);
      this.label(t.label, x + 4, y + th - 24, false, tw - 8);
      x -= tw + gap;
    }
  }

  /** Draw a video/canvas "contain"-fitted into a box. Returns false when there is nothing to draw. */
  drawSource(src, bx, by, bw, bh, letterbox) {
    if (!src) return false;
    const sw = src.videoWidth ?? src.width;
    const sh = src.videoHeight ?? src.height;
    if (!sw || !sh) return false;
    if (src instanceof HTMLVideoElement && (src.readyState < 2)) return false;
    const scale = letterbox ? Math.min(bw / sw, bh / sh) : Math.max(bw / sw, bh / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(bx, by, bw, bh);
    g.clip();
    try { g.drawImage(src, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh); } catch { g.restore(); return false; }
    g.restore();
    return true;
  }

  label(text, x, y, big, maxW = 600) {
    if (!text) return;
    const g = this.g;
    g.font = `${big ? '600 20px' : '500 13px'} -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
    let s = String(text);
    while (s.length > 3 && g.measureText(s).width > maxW - 12) s = `${s.slice(0, -2)}…`;
    const w = g.measureText(s).width + 12;
    const h = big ? 30 : 20;
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#ffffff';
    g.fillText(s, x + 6, y + (big ? 21 : 14));
  }

  /** Upload queued chunks one by one, in order, with retry + backoff. */
  pump() {
    if (this.pumping) return this.pumping;
    this.pumping = (async () => {
      while (this.queue.length) {
        if (this.state === 'aborted') { this.queue.length = 0; break; }
        const blob = this.queue[0];
        const index = this.nextIndex;
        let done = false;
        for (let attempt = 0; attempt < MAX_TRIES && !done; attempt++) {
          try {
            await api.raw(`/recordings/${this.recording.id}/chunks/${index}`, blob, { contentType: 'application/octet-stream', redirectOn401: false });
            done = true;
          } catch (err) {
            // A retried chunk the server already stored → "expected index N" with N > index: treat as done.
            const m = err && err.status === 409 && /expected index (\d+)/i.exec(err.message || '');
            if (m && Number(m[1]) > index) { done = true; break; }
            if (err && [401, 403, 404].includes(err.status)) { this.fail(err.message || 'Upload refused by the server.'); return; }
            if (err && err.status === 409 && /already|not recording|is (ready|failed|processing)/i.test(err.message || '')) { this.fail(err.message); return; }
            this.retrying = true;
            this.emit();
            await sleep(Math.min(15000, 1000 * 2 ** attempt));
          }
        }
        if (!done) { this.fail('Could not upload the recording — check your connection.'); return; }
        this.retrying = false;
        this.queue.shift();
        this.nextIndex += 1;
        this.uploaded += 1;
        this.bytes += blob.size;
        this.emit();
      }
    })().finally(() => { this.pumping = null; this.emit(); });
    return this.pumping;
  }

  fail(message) {
    this.error = message;
    this.queue.length = 0;
    this.stopMedia();
    this.state = 'failed';
    this.emit();
  }

  stopMedia() {
    clearInterval(this.ticker);
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    if (this.onVis) document.removeEventListener('visibilitychange', this.onVis);
    try { if (this.mr && this.mr.state !== 'inactive') this.mr.stop(); } catch { /* ignore */ }
    try { this.silence && this.silence.stop(); } catch { /* ignore */ }
    for (const src of this.audioSources.values()) { try { src.disconnect(); } catch { /* ignore */ } }
    this.audioSources.clear();
  }

  /** Stop recording, flush the last chunk, finish the upload and mark it ready. Resolves to the recording. */
  async stop() {
    if (this.state !== 'recording') return this.recording;
    this.state = 'stopping';
    this.stoppedAt = Date.now();
    this.emit();
    try { this.mr.requestData(); } catch { /* ignore */ }
    try { this.mr.stop(); } catch { /* ignore */ }
    await Promise.race([this.stopped, sleep(4000)]);
    this.stopMedia();
    this.state = 'uploading';
    this.emit();
    while (this.queue.length || this.pumping) {
      await (this.pumping || this.pump());
      if (this.state === 'failed') throw new Error(this.error || 'Upload failed');
    }
    if (this.state === 'failed') throw new Error(this.error || 'Upload failed');
    const duration = Math.max(1, Math.round((this.stoppedAt - this.startedAt) / 1000));
    const res = await api.post(`/recordings/${this.recording.id}/complete`, { duration_sec: duration });
    this.state = 'done';
    this.recording = res || this.recording;
    this.emit();
    return this.recording;
  }

  /** Abandon the capture (tab closing / fatal error). Uses keepalive so it survives page unload. */
  abort() {
    if (!this.recording || this.state === 'done' || this.state === 'aborted') return;
    this.state = 'aborted';
    this.queue.length = 0;
    this.stopMedia();
    api.post(`/recordings/${this.recording.id}/abort`, {}, { keepalive: true, redirectOn401: false }).catch(() => {});
  }
}
