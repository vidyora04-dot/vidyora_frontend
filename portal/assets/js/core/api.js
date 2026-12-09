// The ONLY place the portal talks to the backend. Base /api/v1, JSON in/out,
// auth via the httpOnly `vid_token` cookie (sent automatically with same-origin credentials).

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor({ status = 0, code = 'NETWORK_ERROR', message = 'Request failed', details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Build a query string, skipping empty values. */
export function toQuery(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    qs.append(k, String(v));
  });
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export function loginUrl(next = window.location.pathname + window.location.search) {
  return `/portal/login.html?next=${encodeURIComponent(next)}`;
}

let redirecting = false;

/** §35.3 forced 2FA enrollment page (with ?next= back to where the user was). */
export function securitySetupUrl(next = window.location.pathname + window.location.search) {
  return `/portal/security-setup.html?next=${encodeURIComponent(next)}`;
}
/** 403 TWO_FACTOR_REQUIRED → send the user to enrol once (never from the setup page itself). */
function maybeTwoFactorRedirect(status, code) {
  if (status !== 403 || code !== 'TWO_FACTOR_REQUIRED' || redirecting || typeof window === 'undefined') return;
  if (/\/security-setup\.html$/.test(window.location.pathname)) return;
  redirecting = true;
  window.location.assign(securitySetupUrl());
}

/* ------------------------------------------------------------------ */
/* Overload / transient-failure retry (§33)                            */
/* ------------------------------------------------------------------ */
// GET/HEAD are always retried; writes only when the caller passes `retry: true` (idempotent upserts such as
// PUT /student/tests/:id/answers). Never set it on a create/POST that is not idempotent.
export const RETRY = { attempts: 4, baseMs: 500, maxDelayMs: 8000, maxRetryAfterMs: 15000 };
const RETRYABLE_CODES = new Set(['OVERLOADED', 'SERVICE_UNAVAILABLE']);

/**
 * Transient = worth retrying: network error; 503/502/504 that is load shedding / DB busy (OVERLOADED,
 * SERVICE_UNAVAILABLE) or has no API envelope (proxy page); 429 only with a short Retry-After. Semantic errors such as
 * 503 AI_DISABLED or a 429 daily limit / login lockout are final and never retried.
 */
export function isTransient(err) {
  if (!err) return false;
  if (err.code === 'NETWORK_ERROR') return true;
  if ([502, 503, 504].includes(err.status)) return RETRYABLE_CODES.has(err.code) || !err.enveloped;
  if (err.status === 429) return !!err.retryAfter && !tooLong(err.retryAfter);
  return false;
}

/** Delay before retry n (1-based): Retry-After (seconds or HTTP date) when given, else exp. backoff + full jitter. */
export function retryDelay(n, retryAfter) {
  if (retryAfter !== null && retryAfter !== undefined && retryAfter !== '') {
    const secs = Number(retryAfter);
    const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(ms) && ms >= 0) return Math.min(ms, RETRY.maxRetryAfterMs) + Math.random() * 250;
  }
  const cap = Math.min(RETRY.maxDelayMs, RETRY.baseMs * 2 ** (n - 1));
  return cap / 2 + Math.random() * (cap / 2);
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); return; }
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(t); reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

let retryToastAt = 0;
/** One friendly, non-blocking notice per burst (not one per request). ui.js is loaded lazily to keep api.js standalone. */
function noticeRetrying(kind) {
  if (typeof document === 'undefined' || Date.now() - retryToastAt < 8000) return;
  retryToastAt = Date.now();
  const msg = kind === 'network' ? 'Connection problem — retrying…' : 'High traffic — retrying…';
  import('./ui.js').then(({ toast }) => toast(msg, 'info', { timeout: 3500 })).catch(() => {});
}

/** Whether a Retry-After is too long to wait for silently (e.g. a 15-minute login lockout). */
function tooLong(retryAfter) {
  if (!retryAfter) return false;
  const secs = Number(retryAfter);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(retryAfter) - Date.now();
  return Number.isFinite(ms) && ms > RETRY.maxRetryAfterMs;
}

/**
 * Low-level request. Returns the full envelope { data, meta }.
 * Options: { method, body, params, redirectOn401 = true, signal, retry }
 *  retry: undefined → GET/HEAD retried on network error / 429 / 502 / 503 / 504; true → also for this write
 *  (caller guarantees it is idempotent); false → never.
 */
export async function request(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const canRetry = opts.retry === undefined ? (method === 'GET' || method === 'HEAD') : !!opts.retry;
  const max = canRetry ? RETRY.attempts : 1;
  for (let n = 1; ; n++) {
    try {
      return await requestOnce(path, opts);
    } catch (err) {
      if (!err || err.name === 'AbortError' || n >= max) throw err;
      if (!isTransient(err) || tooLong(err.retryAfter)) throw err;
      if (err.code === 'NETWORK_ERROR' && typeof navigator !== 'undefined' && navigator.onLine === false) throw err; // offline: fail fast
      noticeRetrying(err.code === 'NETWORK_ERROR' ? 'network' : 'busy');
      await sleepAbortable(retryDelay(n, err.retryAfter), opts.signal);
    }
  }
}

async function requestOnce(path, { method = 'GET', body, params, redirectOn401 = true, signal, keepalive, rawBody, contentType } = {}) {
  const url = API_BASE + path + toQuery(params);
  const init = {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  };
  if (keepalive) init.keepalive = true; // v4: survives page unload (live recording abort)
  if (rawBody !== undefined) { // v4: binary body (live recording chunks)
    init.headers['Content-Type'] = contentType || 'application/octet-stream';
    init.body = rawBody;
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check your connection and try again.' });
  }

  let payload = null;
  const text = await res.text();
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }

  if (res.ok && (!payload || payload.success !== false)) {
    return { data: payload ? payload.data : null, meta: payload ? payload.meta : undefined };
  }

  const e = (payload && payload.error) || {};
  const error = new ApiError({
    status: res.status,
    code: e.code || httpCode(res.status),
    message: e.message || defaultMessage(res.status),
    details: e.details,
  });
  error.retryAfter = res.headers.get('Retry-After');
  error.enveloped = !!(payload && payload.error && payload.error.code);

  if (res.status === 401 && redirectOn401 && !redirecting) {
    redirecting = true;
    window.location.assign(loginUrl());
  }
  maybeTwoFactorRedirect(res.status, error.code);
  throw error;
}

function httpCode(status) {
  return ({ 400: 'VALIDATION_ERROR', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 429: 'RATE_LIMITED', 503: 'OVERLOADED' })[status] || 'INTERNAL_ERROR';
}
function defaultMessage(status) {
  return ({
    400: 'Some details are invalid.',
    401: 'Please sign in to continue.',
    403: 'You do not have permission to do this.',
    404: 'Not found.',
    409: 'This conflicts with existing data.',
    429: 'Too many attempts. Please wait a few minutes and try again.',
    503: 'The server is very busy right now. Please try again in a moment.',
  })[status] || 'Something went wrong on the server. Please try again.';
}

/** Convenience helpers. get/post/patch/put/del resolve to `data`; list resolves to { items, meta }. */
export const api = {
  get: (path, params, opts) => request(path, { ...opts, params }).then((r) => r.data),
  list: (path, params, opts) => request(path, { ...opts, params }).then((r) => ({
    items: Array.isArray(r.data) ? r.data : (r.data && Array.isArray(r.data.items) ? r.data.items : []),
    meta: r.meta,
  })),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body: body ?? {} }).then((r) => r.data),
  patch: (path, body, opts) => request(path, { ...opts, method: 'PATCH', body: body ?? {} }).then((r) => r.data),
  put: (path, body, opts) => request(path, { ...opts, method: 'PUT', body: body ?? {} }).then((r) => r.data),
  del: (path, opts) => request(path, { ...opts, method: 'DELETE' }).then((r) => r.data),
  /** v4: PUT/POST a Blob/ArrayBuffer as the raw request body (recording chunks). */
  raw: (path, blob, opts) => request(path, { method: 'PUT', ...opts, rawBody: blob }).then((r) => r.data),
};

/**
 * Fetch every page of a list endpoint (used for small lookup lists such as select options).
 * Stops at `max` items to stay safe.
 */
export async function fetchAll(path, params = {}, max = 500) {
  const limit = 100;
  let page = 1;
  const all = [];
  for (;;) {
    const { items, meta } = await api.list(path, { ...params, page, limit });
    all.push(...items);
    if (!meta || !meta.total || all.length >= meta.total || items.length < limit || all.length >= max) break;
    page += 1;
  }
  return all;
}

/** Absolute API URL for a path (for links such as file downloads). Same origin, cookie auth. */
export function apiUrl(path, params) {
  return API_BASE + path + toQuery(params);
}

/**
 * Multipart upload with progress (XMLHttpRequest, since fetch has no upload progress).
 * opts: { onProgress(fraction 0..1), signal (AbortSignal) }. Resolves to `data`, rejects with ApiError.
 */
export function upload(path, formData, { onProgress, signal, method = 'POST', maxLabel = '25 MB' } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, API_BASE + path);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
    }
    xhr.addEventListener('load', () => {
      let payload = null;
      try { payload = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { payload = null; }
      if (xhr.status >= 200 && xhr.status < 300 && (!payload || payload.success !== false)) {
        resolve(payload ? payload.data : null);
        return;
      }
      const e = (payload && payload.error) || {};
      const err = new ApiError({
        status: xhr.status,
        code: e.code || httpCode(xhr.status),
        message: e.message || (xhr.status === 413 ? `The file is too large (max ${maxLabel}).` : defaultMessage(xhr.status)),
        details: e.details,
      });
      if (xhr.status === 401 && !redirecting) { redirecting = true; window.location.assign(loginUrl()); }
      maybeTwoFactorRedirect(xhr.status, err.code);
      reject(err);
    });
    xhr.addEventListener('error', () => reject(new ApiError({ code: 'NETWORK_ERROR', message: 'Upload failed — cannot reach the server.' })));
    xhr.addEventListener('abort', () => reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' })));
    if (signal) signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(formData);
  });
}

/**
 * POST JSON and read a Server-Sent Events response (fetch + ReadableStream; EventSource cannot POST).
 * onEvent(eventName, data) is called for every event (data JSON-parsed when possible).
 * Non-2xx responses (JSON envelope) reject with ApiError before any event. Pass `signal` to stop.
 * Resolves when the stream ends.
 */
export async function streamSSE(path, body, { signal, onEvent } = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check your connection and try again.' });
  }
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !type.includes('text/event-stream')) {
    let payload = null;
    try { payload = await res.json(); } catch { payload = null; }
    if (res.ok && payload && payload.success !== false) return; // unexpected non-stream success
    const e = (payload && payload.error) || {};
    const error = new ApiError({ status: res.status, code: e.code || httpCode(res.status), message: e.message || defaultMessage(res.status), details: e.details });
    if (res.status === 401 && !redirecting) { redirecting = true; window.location.assign(loginUrl()); }
    maybeTwoFactorRedirect(res.status, error.code);
    throw error;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const dispatch = (block) => {
    let event = 'message';
    const data = [];
    block.split('\n').forEach((line) => {
      if (!line || line.startsWith(':')) return;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      let value = i < 0 ? '' : line.slice(i + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    });
    if (!data.length) return;
    const text = data.join('\n');
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* plain text */ }
    if (onEvent) onEvent(event, parsed);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      dispatch(block);
    }
  }
  buf += decoder.decode();
  if (buf.trim()) dispatch(buf.replace(/\r\n?/g, '\n'));
}
