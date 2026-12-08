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

/**
 * Low-level request. Returns the full envelope { data, meta }.
 * Options: { method, body, params, redirectOn401 = true, signal }
 */
export async function request(path, { method = 'GET', body, params, redirectOn401 = true, signal, keepalive, rawBody, contentType } = {}) {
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

  if (res.status === 401 && redirectOn401 && !redirecting) {
    redirecting = true;
    window.location.assign(loginUrl());
  }
  throw error;
}

function httpCode(status) {
  return ({ 400: 'VALIDATION_ERROR', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 429: 'RATE_LIMITED' })[status] || 'INTERNAL_ERROR';
}
function defaultMessage(status) {
  return ({
    400: 'Some details are invalid.',
    401: 'Please sign in to continue.',
    403: 'You do not have permission to do this.',
    404: 'Not found.',
    409: 'This conflicts with existing data.',
    429: 'Too many attempts. Please wait a few minutes and try again.',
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
