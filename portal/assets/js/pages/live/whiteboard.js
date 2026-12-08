// Shared whiteboard: a fixed 1600×900 canvas (scaled by CSS), coordinates sent normalised to 0..1.
// Ops travel as `wb{op}` messages and are replayed from the server's history on (re)join:
//   { kind:'stroke', id, c:'#rrggbb', w:1..60, e:boolean(erase), p:[x0,y0,x1,y1,…] }   (≤ 600 points per op)
//   { kind:'clear' }                                                                       (host only)
//   { kind:'stage', on:boolean }                                                           (host: show board to everyone)

export const WB_W = 1600;
export const WB_H = 900;
export const WB_COLORS = [
  { value: '#1F2933', label: 'Black' },
  { value: '#C0392B', label: 'Red' },
  { value: '#2563A6', label: 'Blue' },
  { value: '#1E8E5A', label: 'Green' },
  { value: '#C98A12', label: 'Orange' },
];
const FLUSH_MS = 70;
const MAX_POINTS = 600;

const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

/** Validate an op from the network; returns a clean op or null. */
export function cleanOp(op) {
  if (!op || typeof op !== 'object') return null;
  if (op.kind === 'clear') return { kind: 'clear' };
  if (op.kind === 'stage') return { kind: 'stage', on: !!op.on };
  if (op.kind === 'stroke' && Array.isArray(op.p) && op.p.length >= 2 && op.p.length <= MAX_POINTS * 2) {
    return {
      kind: 'stroke',
      c: isColor(op.c) ? op.c : '#1F2933',
      w: Math.max(1, Math.min(60, Number(op.w) || 4)),
      e: !!op.e,
      p: op.p.map(clamp01),
    };
  }
  return null;
}

/**
 * createWhiteboard(canvas, { onOp(op) }) → { setTool({color, size, erase}), setEnabled(bool), apply(op), replay(ops), clear() }
 */
export function createWhiteboard(canvas, { onOp }) {
  canvas.width = WB_W;
  canvas.height = WB_H;
  const g = canvas.getContext('2d');
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const tool = { color: WB_COLORS[0].value, size: 4, erase: false };
  let enabled = false;
  let drawing = null;

  function drawStroke(op) {
    const p = op.p;
    g.save();
    g.globalCompositeOperation = op.e ? 'destination-out' : 'source-over';
    g.strokeStyle = op.c;
    g.fillStyle = op.c;
    g.lineWidth = op.e ? op.w * 4 : op.w;
    g.beginPath();
    g.moveTo(p[0] * WB_W, p[1] * WB_H);
    if (p.length === 2) {
      g.arc(p[0] * WB_W, p[1] * WB_H, g.lineWidth / 2, 0, Math.PI * 2);
      g.fill();
    } else {
      for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] * WB_W, p[i + 1] * WB_H);
      g.stroke();
    }
    g.restore();
  }

  function apply(op) {
    if (!op) return;
    if (op.kind === 'clear') g.clearRect(0, 0, WB_W, WB_H);
    else if (op.kind === 'stroke') drawStroke(op);
  }

  const toPoint = (e) => {
    const r = canvas.getBoundingClientRect();
    const x = Math.round(clamp01((e.clientX - r.left) / r.width) * 10000) / 10000;
    const y = Math.round(clamp01((e.clientY - r.top) / r.height) * 10000) / 10000;
    return [x, y];
  };

  function flush(final = false) {
    if (!drawing) return;
    const pts = drawing.pending;
    if (pts.length >= 2 && (pts.length > 2 || final || drawing.sent === 0)) {
      const op = { kind: 'stroke', c: tool.color, w: tool.size, e: tool.erase, p: pts.slice() };
      drawing.sent += 1;
      onOp(op);
      drawing.pending = pts.slice(-2); // keep the joint so segments connect
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!enabled || e.button > 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const pt = toPoint(e);
    drawing = { pending: [...pt], last: pt, sent: 0, timer: setInterval(() => flush(), FLUSH_MS) };
    drawStroke({ c: tool.color, w: tool.size, e: tool.erase, p: pt });
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const pt = toPoint(e);
    drawStroke({ c: tool.color, w: tool.size, e: tool.erase, p: [...drawing.last, ...pt] });
    drawing.last = pt;
    drawing.pending.push(...pt);
    if (drawing.pending.length >= MAX_POINTS * 2) flush();
  });
  const end = () => {
    if (!drawing) return;
    clearInterval(drawing.timer);
    flush(true);
    drawing = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);

  return {
    canvas,
    tool,
    setTool(t) { Object.assign(tool, t); },
    setEnabled(v) { enabled = !!v; canvas.classList.toggle('is-drawable', enabled); if (!enabled) end(); },
    get enabled() { return enabled; },
    apply,
    replay(ops) { g.clearRect(0, 0, WB_W, WB_H); (ops || []).forEach((o) => apply(cleanOp(o))); },
    clear() { g.clearRect(0, 0, WB_W, WB_H); },
  };
}
