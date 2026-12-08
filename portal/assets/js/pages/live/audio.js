// Shared AudioContext for the live room: speaking levels (active-speaker highlight) and the recording mix.

let ctx = null;

/** The page's AudioContext (created lazily; call resumeAudio() inside a user gesture). */
export function audioContext() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

export function resumeAudio() {
  const c = audioContext();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}

/**
 * Level meter for many streams. track(id, stream) / untrack(id); onLevels(Map id → 0..1) is called ~6×/s.
 */
export function createLevelMonitor(onLevels, { intervalMs = 160 } = {}) {
  const nodes = new Map();
  let timer = null;
  const buf = new Float32Array(1024);

  function tick() {
    const levels = new Map();
    for (const [id, n] of nodes) {
      n.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      n.level = n.level * 0.5 + Math.min(1, rms * 4) * 0.5; // smooth
      levels.set(id, n.level);
    }
    onLevels(levels);
  }

  return {
    track(id, stream) {
      const c = audioContext();
      const at = stream && stream.getAudioTracks()[0];
      const prev = nodes.get(id);
      if (prev && prev.trackId === (at && at.id)) return;
      this.untrack(id);
      if (!c || !at) return;
      try {
        const src = c.createMediaStreamSource(new MediaStream([at]));
        const analyser = c.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        nodes.set(id, { src, analyser, level: 0, trackId: at.id });
        if (!timer) timer = setInterval(tick, intervalMs);
      } catch { /* stream without audio */ }
    },
    untrack(id) {
      const n = nodes.get(id);
      if (!n) return;
      try { n.src.disconnect(); } catch { /* ignore */ }
      nodes.delete(id);
      if (!nodes.size) { clearInterval(timer); timer = null; }
    },
    stop() {
      for (const id of [...nodes.keys()]) this.untrack(id);
    },
  };
}
