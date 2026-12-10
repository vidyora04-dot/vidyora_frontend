// Session helpers. The token lives in an httpOnly cookie — JS never sees or stores it.
// Frontend permission checks are only for UX; the backend enforces the real rules.
import { api, request, loginUrl, securitySetupUrl } from './api.js';

let mePromise = null;

/** GET /auth/me, cached for the lifetime of the page. Resolves to the user or null (not logged in). */
export function getMe({ force = false } = {}) {
  if (!mePromise || force) {
    mePromise = request('/auth/me', { redirectOn401: false })
      .then((r) => r.data)
      .catch((err) => {
        if (err && err.status === 401) return null;
        mePromise = null; // allow retry on network/server errors
        throw err;
      });
  }
  return mePromise;
}

/** Update the cached user (e.g. after editing the profile). */
export function setMe(user) {
  mePromise = Promise.resolve(user);
}

export function isSuperAdmin(user) {
  return !!user && user.role === 'super_admin';
}

/** super_admin always has every permission (mirrors the backend rule). */
export function hasPermission(user, permission) {
  if (!user) return false;
  if (!permission) return true;
  if (isSuperAdmin(user)) return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

export function hasAny(user, permissions = []) {
  return permissions.some((p) => hasPermission(user, p));
}

/** Home area for the user: admin | teacher | student. Based on role, falling back to dashboard permissions. */
export function homeArea(user) {
  if (!user) return null;
  if (user.role === 'super_admin' || user.role === 'admin') return 'admin';
  if (user.role === 'teacher') return 'teacher';
  if (user.role === 'student') return 'student';
  if (hasPermission(user, 'dashboard.admin')) return 'admin';
  if (hasPermission(user, 'dashboard.teacher')) return 'teacher';
  if (hasPermission(user, 'dashboard.student')) return 'student';
  return null;
}

export function homeUrl(user) {
  const area = homeArea(user);
  return area ? `/portal/${area}/` : '/portal/profile';
}

/**
 * Guard for every protected page.
 *  - not logged in        → /portal/login?next=<current>
 *  - lacks the permission → /portal/403
 *  - role requires 2FA but none is set up (§35.3) → /portal/security-setup?next=<current>
 * `permission` may be a string or an array (any-of).
 * Resolves to the user, or never resolves when redirecting.
 */
export async function requireAuth({ permission } = {}) {
  const user = await getMe();
  if (!user) {
    window.location.replace(loginUrl());
    return new Promise(() => {});
  }
  if (user.two_factor_setup_required && !/\/security-setup(\.html)?$/.test(window.location.pathname)) {
    window.location.replace(securitySetupUrl());
    return new Promise(() => {});
  }
  const perms = Array.isArray(permission) ? permission : (permission ? [permission] : []);
  if (perms.length && !hasAny(user, perms)) {
    const from = encodeURIComponent(window.location.pathname);
    window.location.replace(`/portal/403?from=${from}`);
    return new Promise(() => {});
  }
  return user;
}

/** Remove local exam answer backups (vid-exam:* and legacy vid-test-*) — called on logout. */
export function clearExamBackups() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('vid-exam:') || k.startsWith('vid-test-'))) localStorage.removeItem(k);
    }
  } catch { /* storage unavailable */ }
}

export async function logout() {
  try {
    await api.post('/auth/logout', {}, { redirectOn401: false });
  } catch { /* cookie may already be gone — continue */ }
  mePromise = null;
  clearExamBackups();
  window.location.replace('/portal/login');
}

/**
 * Validate a `?next=` value: only same-origin paths under /portal/ are allowed
 * (prevents open redirects such as //evil.com or https://evil.com).
 * §37: legacy `.html` values (old bookmarks / emails) are accepted and normalised to the clean URL
 * (/portal/admin/users.html → /portal/admin/users, /portal/admin/index.html → /portal/admin/).
 */
export function safeNext(next) {
  if (!next || typeof next !== 'string') return null;
  if (!next.startsWith('/portal/')) return null;
  if (next.startsWith('//') || next.includes('\\') || /[\u0000-\u001F]/.test(next)) return null;
  try {
    const url = new URL(next, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (!url.pathname.startsWith('/portal/')) return null;
    let path = url.pathname;
    if (path.includes('/.') || path.includes('//')) return null;
    if (/\.html$/.test(path)) path = path.slice(0, -'.html'.length);
    if (/\/index$/.test(path)) path = path.slice(0, -'index'.length);
    if (/^\/portal\/(login|register)\/?$/.test(path)) return null;
    return path + url.search + url.hash;
  } catch {
    return null;
  }
}
