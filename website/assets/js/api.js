/**
 * Tiny fetch wrapper for VIDYORA public API endpoints.
 * The website only uses public endpoints (see docs/ARCHITECTURE.md §1, §6).
 * Contract: success → { success: true, data, meta? }
 *           error   → { success: false, error: { code, message, details? } }
 */
const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 10000;

export class ApiError extends Error {
  constructor(message, { code = 'NETWORK_ERROR', status = 0, details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function request(path, { method = 'GET', body, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      signal: controller.signal,
    });
  } catch (err) {
    const timedOut = err && err.name === 'AbortError';
    throw new ApiError(
      timedOut ? 'The server took too long to respond. Please try again.' : 'We could not reach the server. Please check your connection and try again.',
      { code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR' }
    );
  } finally {
    clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON response (e.g. static server without API) */
  }

  if (!res.ok || !payload || payload.success !== true) {
    const e = (payload && payload.error) || {};
    throw new ApiError(e.message || `Request failed (${res.status}).`, {
      code: e.code || (res.status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR'),
      status: res.status,
      details: e.details || null,
    });
  }
  return payload.data;
}

export function getCategories() {
  return request('/public/categories');
}

export function getCourses(category) {
  const qs = category ? `?category=${encodeURIComponent(category)}` : '';
  return request(`/public/courses${qs}`);
}

export function getCourse(slug) {
  return request(`/public/courses/${encodeURIComponent(slug)}`);
}

/** → { org_name, tagline, contact_phone, contact_email, contact_address, whatsapp, youtube_url, instagram_url, support_hours } */
export function getSettings() {
  return request('/public/settings', { timeout: 6000 });
}

/** → [{ id, title, starts_at, duration_min, course_title, category_slug, subject_name }] (upcoming only) */
export function getFreeSessions() {
  return request('/public/free-sessions');
}

/** body: { name, phone, email?, course_interest?, message?, type: 'demo'|'contact'|'free_session', class_id? } */
export function createEnquiry(body) {
  return request('/public/enquiries', { method: 'POST', body });
}

/** → [{ id, name, headline, bio, qualification, experience_years, subjects[], avatar_url|null }] (public, active teachers only) */
export function getTeachers() {
  return request('/public/teachers');
}

/** → [{ id, title, description, youtube_video_id, course_title, category_slug, published_at }] (public YouTube lessons) */
export function getVideos() {
  return request('/public/videos');
}
