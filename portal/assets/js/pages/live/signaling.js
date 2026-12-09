// VIDYORA Live signaling client: one WebSocket to /api/v1/live/ws?class_id= (§22), JSON messages,
// automatic reconnect with exponential backoff + jitter, keep-alive pings.
// Close codes the server uses for "do not come back" situations stop the reconnect loop.

const FATAL_CLOSE = new Set([
  4000, // room closed (class ended)
  4001, // replaced by another window (error REPLACED) or session ended (error SESSION_ENDED → login)
  4008, // room full
  4403, // forbidden (no longer enrolled) / kicked
  4404, // class not found
  4409, // outside the join window / cancelled / completed
  4423, // room locked
]);
const MAX_DELAY = 15000;

/**
 * createSignaling(classId, { onMessage(msg), onStatus(status, info) })
 * status: 'connecting' | 'open' | 'reconnecting' {delay, attempt} | 'closed' {code, reason, error}
 * Returns { send(obj) → boolean, close(), reconnectNow(), get attempt() }.
 */
export function createSignaling(classId, { onMessage, onStatus }) {
  let ws = null;
  let attempt = 0;
  let stopped = false;
  let retryTimer = null;
  let pingTimer = null;
  let lastError = null;

  const url = () => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/api/v1/live/ws?class_id=${encodeURIComponent(classId)}`;
  };

  function connect() {
    clearTimeout(retryTimer);
    if (stopped) return;
    lastError = null;
    onStatus('connecting', { attempt });
    try {
      ws = new WebSocket(url());
    } catch (err) {
      schedule();
      return;
    }
    const sock = ws;
    sock.addEventListener('open', () => {
      if (sock !== ws) return;
      attempt = 0;
      onStatus('open', {});
      clearInterval(pingTimer);
      pingTimer = setInterval(() => send({ type: 'ping' }), 25000);
    });
    sock.addEventListener('message', (e) => {
      if (sock !== ws) return;
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (!msg || typeof msg.type !== 'string') return;
      // Remember the error frame that explains the close that follows (§32: 4001 REPLACED vs SESSION_ENDED, 4403 FORBIDDEN).
      if (msg.type === 'error' && (msg.fatal || ['SESSION_ENDED', 'REPLACED', 'FORBIDDEN', 'KICKED'].includes(msg.code))) lastError = msg;
      if (msg.type === 'pong') return;
      onMessage(msg);
    });
    sock.addEventListener('close', (e) => {
      if (sock !== ws) return;
      clearInterval(pingTimer);
      if (stopped) return;
      if (FATAL_CLOSE.has(e.code)) {
        stopped = true;
        onStatus('closed', { code: e.code, reason: e.reason, error: lastError });
        return;
      }
      schedule();
    });
    // 'error' is always followed by 'close'; nothing to do here (and nothing to log).
    sock.addEventListener('error', () => {});
  }

  function schedule() {
    if (stopped) return;
    const delay = Math.min(MAX_DELAY, 1000 * 2 ** attempt) + Math.floor(Math.random() * 400);
    attempt += 1;
    onStatus('reconnecting', { delay, attempt });
    retryTimer = setTimeout(connect, delay);
  }

  function send(obj) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }

  connect();

  return {
    send,
    get attempt() { return attempt; },
    reconnectNow() { if (!stopped && (!ws || ws.readyState >= WebSocket.CLOSING)) { attempt = 0; connect(); } },
    close() {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, 'leave');
    },
  };
}
