// Roles & permissions — access-control matrix (permissions grouped by module × roles).
// super_admin column is locked (always all permissions, enforced server-side).
// Each role is saved independently via PUT /roles/:id/permissions. Read-only without roles.manage.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission, getMe } from '../../core/auth.js';
import {
  html, setHtml, icon, withStates, loadingState, toast, toastError, confirmDialog, withBusy, titleCase, debounce, fmtNumber,
} from '../../core/ui.js';

const { user, content } = await bootPage({ area: 'admin', page: 'roles', permission: 'roles.read', title: 'Roles & permissions' });
const canManage = hasPermission(user, 'roles.manage');

const ROLE_ORDER = ['super_admin', 'admin', 'teacher', 'student'];
const MODULE_ORDER = ['dashboard', 'users', 'roles', 'catalog', 'batches', 'classes', 'materials', 'doubts', 'enquiries', 'audit', 'student'];
const MODULE_LABELS = { catalog: 'Catalog (courses & subjects)', batches: 'Batches & enrolments', classes: 'Live classes', student: 'Student self-service', roles: 'Roles & access control', audit: 'Audit' };
// Permissions whose removal can lock people out of this screen — warn before saving.
const SENSITIVE = ['roles.read', 'roles.manage', 'users.read'];

let roles = [];
let permissions = [];
const original = new Map(); // roleId → Set
const draft = new Map(); // roleId → Set
let filter = '';

const isLocked = (r) => r.key === 'super_admin';
const editable = (r) => canManage && !isLocked(r);

setHtml(content, html`
  ${pageHeader('Roles & permissions', 'Control exactly what each role can see and do. Changes apply on the user’s next request.')}
  <div id="intro"></div>
  <div id="matrix-root"></div>`);

const introEl = content.querySelector('#intro');
const root = content.querySelector('#matrix-root');

setHtml(introEl, html`
  <div class="grid grid-2 mb-4">
    <div class="alert alert--info">${icon('lock', 18)}<div><strong>Super Admin is locked.</strong> It always has every permission — this is enforced by the server, so it can never be edited or locked out.</div></div>
    ${canManage
      ? html`<div class="alert alert--warning">${icon('alert', 18)}<div><strong>Be careful.</strong> Permissions are re-checked on every request, so saving takes effect immediately for every user with that role.</div></div>`
      : html`<div class="alert alert--warning">${icon('eye', 18)}<div><strong>Read-only view.</strong> You need the <code>roles.manage</code> permission to change role permissions.</div></div>`}
  </div>`);

function sortRoles(list) {
  return [...list].sort((a, b) => {
    const ia = ROLE_ORDER.indexOf(a.key); const ib = ROLE_ORDER.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || String(a.name).localeCompare(String(b.name));
  });
}
function groupPermissions() {
  const groups = new Map();
  permissions.forEach((p) => {
    const m = p.module || p.key.split('.')[0];
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(p);
  });
  return [...groups.entries()].sort(([a], [b]) => {
    const ia = MODULE_ORDER.indexOf(a); const ib = MODULE_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}
function hasPerm(role, key) {
  return isLocked(role) || draft.get(role.id).has(key);
}
function diffCount(role) {
  const a = original.get(role.id); const b = draft.get(role.id);
  let n = 0;
  permissions.forEach((p) => { if (a.has(p.key) !== b.has(p.key)) n++; });
  return n;
}
function totalDirty() {
  return roles.reduce((sum, r) => sum + (isLocked(r) ? 0 : diffCount(r)), 0);
}
function matches(p) {
  if (!filter) return true;
  const s = filter.toLowerCase();
  return `${p.key} ${p.description || ''} ${p.module || ''}`.toLowerCase().includes(s);
}

async function loadData() {
  const [r, p] = await Promise.all([api.get('/roles'), api.get('/permissions')]);
  roles = sortRoles(r || []);
  permissions = p || [];
  original.clear(); draft.clear();
  roles.forEach((role) => {
    const set = new Set(isLocked(role) ? permissions.map((x) => x.key) : (role.permissions || []));
    original.set(role.id, set);
    draft.set(role.id, new Set(set));
  });
}

function render() {
  const groups = groupPermissions();
  const visibleGroups = groups.map(([m, perms]) => [m, perms.filter(matches)]).filter(([, perms]) => perms.length);
  setHtml(root, html`
    <div class="toolbar">
      <div class="field field--grow"><label for="perm-filter">Filter permissions</label>
        <div class="input-icon">${icon('search', 16)}<input id="perm-filter" class="input" type="search" placeholder="e.g. users, classes.manage, enquiries" value="${filter}"></div></div>
      <div class="legend" aria-hidden="true" style="padding-bottom:10px">
        <span><span class="legend__swatch" style="background:#FFF8E6"></span>Unsaved change</span>
        <span><span class="legend__swatch" style="background:#F4F7F9"></span>Locked</span>
      </div>
    </div>
    <div class="alert alert--warning mb-4" id="dirty-bar" role="status" aria-live="polite" hidden></div>
    <section class="card">
      <div class="matrix-wrap">
        <table class="matrix" aria-describedby="matrix-caption">
          <caption id="matrix-caption" class="sr-only">Permissions by module (rows) and role (columns). ${canManage ? 'Use the checkboxes to grant or revoke, then save each role.' : 'Read-only.'}</caption>
          <thead><tr>
            <th scope="col">Permission</th>
            ${roles.map((r) => html`<th scope="col" title="${r.description || ''}">
              <div class="role-head__name">${r.name} ${isLocked(r) ? icon('lock', 13) : ''}</div>
              <div class="role-head__meta">${fmtNumber(r.user_count ?? 0)} user${Number(r.user_count) === 1 ? '' : 's'} · <span data-count="${r.id}">${draft.get(r.id).size}</span>/${permissions.length}</div>
            </th>`)}
          </tr></thead>
          <tbody>
            ${visibleGroups.length ? visibleGroups.map(([module, perms]) => html`
              <tr class="matrix__module">
                <th scope="rowgroup">${MODULE_LABELS[module] || titleCase(module)}</th>
                ${roles.map((r) => html`<td>${editable(r) ? html`<button type="button" class="module-toggle" data-module="${module}" data-role="${r.id}" aria-label="Toggle all ${module} permissions for ${r.name}">toggle all</button>` : ''}</td>`)}
              </tr>
              ${perms.map((p) => html`<tr>
                <th scope="row"><span class="perm-desc">${p.description || p.key}</span><span class="perm-key">${p.key}</span></th>
                ${roles.map((r) => {
                  const on = hasPerm(r, p.key);
                  const changed = !isLocked(r) && original.get(r.id).has(p.key) !== draft.get(r.id).has(p.key);
                  return html`<td class="${isLocked(r) ? 'is-locked' : ''} ${changed ? 'is-changed' : ''}" data-cell="${r.id}|${p.key}">
                    <input type="checkbox" data-role="${r.id}" data-perm="${p.key}" ${on ? html`checked` : ''} ${editable(r) ? '' : html`disabled`}
                      aria-label="${r.name}: ${p.description || p.key}${isLocked(r) ? ' (locked)' : ''}">
                  </td>`;
                })}
              </tr>`)}`)
            : html`<tr><td colspan="${roles.length + 1}" class="text-muted" style="text-align:center;padding:24px">No permissions match “${filter}”.</td></tr>`}
          </tbody>
          ${canManage ? html`<tfoot><tr>
            <th scope="row" class="text-sm text-muted" style="background:#FAFBFC">Save per role</th>
            ${roles.map((r) => html`<td>${isLocked(r)
              ? html`<span class="text-xs text-muted">${icon('lock', 13)} Always all</span>`
              : html`<div class="role-head__actions">
                  <button type="button" class="btn btn--primary btn--sm" data-save="${r.id}" disabled>${icon('save', 14)} Save</button>
                  <button type="button" class="btn btn--ghost btn--sm btn--icon" data-reset="${r.id}" disabled aria-label="Discard changes for ${r.name}" title="Discard changes">${icon('undo', 14)}</button>
                </div><div class="text-xs text-muted" data-diff="${r.id}" style="margin-top:4px"></div>`}</td>`)}
          </tr></tfoot>` : ''}
        </table>
      </div>
    </section>
    <section class="grid grid-auto mt-6" aria-label="Role summaries">
      ${roles.map((r) => html`<div class="card card--pad">
        <div class="row row--between"><h3 class="mb-0" style="font-size:1rem">${r.name}</h3>${isLocked(r) ? html`<span class="badge badge--navy badge--plain">${icon('lock', 12)} Locked</span>` : r.is_system ? html`<span class="badge badge--plain">System role</span>` : ''}</div>
        <p class="text-sm text-muted mt-0" style="margin:6px 0 0">${r.description || '—'}</p>
        <p class="text-sm mb-0" style="margin-top:8px"><strong>${fmtNumber(r.user_count ?? 0)}</strong> user${Number(r.user_count) === 1 ? '' : 's'} · <code>${r.key}</code></p>
      </div>`)}
    </section>`);

  const f = root.querySelector('#perm-filter');
  f.addEventListener('input', debounce((e) => {
    filter = e.target.value.trim();
    const pos = e.target.selectionStart;
    render();
    const nf = root.querySelector('#perm-filter');
    nf.focus(); try { nf.setSelectionRange(pos, pos); } catch { /* ignore */ }
  }, 200));
  refreshStatus();
}

/** Update counters, highlights and save buttons without re-rendering (keeps focus). */
function refreshStatus() {
  roles.forEach((r) => {
    const countEl = root.querySelector(`[data-count="${r.id}"]`);
    if (countEl) countEl.textContent = String(isLocked(r) ? permissions.length : draft.get(r.id).size);
    if (isLocked(r)) return;
    const n = diffCount(r);
    const save = root.querySelector(`[data-save="${r.id}"]`);
    const reset = root.querySelector(`[data-reset="${r.id}"]`);
    const diff = root.querySelector(`[data-diff="${r.id}"]`);
    if (save) { save.disabled = n === 0; save.setAttribute('aria-label', n ? `Save ${n} change${n === 1 ? '' : 's'} for ${r.name}` : `No changes for ${r.name}`); }
    if (reset) reset.disabled = n === 0;
    if (diff) diff.textContent = n ? `${n} unsaved` : '';
  });
  root.querySelectorAll('[data-cell]').forEach((td) => {
    const [rid, key] = td.dataset.cell.split('|');
    const r = roles.find((x) => String(x.id) === rid);
    if (!r || isLocked(r)) return;
    td.classList.toggle('is-changed', original.get(r.id).has(key) !== draft.get(r.id).has(key));
  });
  const bar = root.querySelector('#dirty-bar');
  const total = totalDirty();
  if (bar) {
    bar.hidden = total === 0;
    const dirtyRoles = roles.filter((r) => !isLocked(r) && diffCount(r) > 0).map((r) => r.name);
    setHtml(bar, total ? html`${icon('alert', 18)}<div><strong>${total} unsaved change${total === 1 ? '' : 's'}</strong> for ${dirtyRoles.join(', ')}. Save each role to apply.</div>` : '');
  }
}

function roleById(id) { return roles.find((r) => String(r.id) === String(id)); }

root.addEventListener('change', (e) => {
  const cb = e.target.closest('input[type="checkbox"][data-perm]');
  if (!cb) return;
  const r = roleById(cb.dataset.role);
  if (!r || !editable(r)) { cb.checked = !cb.checked; return; }
  const set = draft.get(r.id);
  if (cb.checked) set.add(cb.dataset.perm); else set.delete(cb.dataset.perm);
  refreshStatus();
});

root.addEventListener('click', async (e) => {
  const mt = e.target.closest('[data-module]');
  const saveBtn = e.target.closest('[data-save]');
  const resetBtn = e.target.closest('[data-reset]');
  if (mt) {
    const r = roleById(mt.dataset.role);
    if (!r || !editable(r)) return;
    const keys = permissions.filter((p) => (p.module || p.key.split('.')[0]) === mt.dataset.module).map((p) => p.key);
    const set = draft.get(r.id);
    const allOn = keys.every((k) => set.has(k));
    keys.forEach((k) => (allOn ? set.delete(k) : set.add(k)));
    keys.forEach((k) => {
      const cb = root.querySelector(`input[data-role="${r.id}"][data-perm="${CSS.escape(k)}"]`);
      if (cb) cb.checked = !allOn;
    });
    refreshStatus();
  } else if (resetBtn) {
    const r = roleById(resetBtn.dataset.reset);
    if (!r) return;
    draft.set(r.id, new Set(original.get(r.id)));
    root.querySelectorAll(`input[data-role="${r.id}"]`).forEach((cb) => { cb.checked = draft.get(r.id).has(cb.dataset.perm); });
    refreshStatus();
  } else if (saveBtn) {
    const r = roleById(saveBtn.dataset.save);
    if (r) await saveRole(r, saveBtn);
  }
});

async function saveRole(r, btn) {
  const before = original.get(r.id);
  const after = draft.get(r.id);
  const removed = [...before].filter((k) => !after.has(k));
  const added = [...after].filter((k) => !before.has(k));
  const ownRole = r.key === user.role;
  const risky = ownRole && removed.some((k) => SENSITIVE.includes(k));
  const summary = html`${added.length ? html`<strong>Grant:</strong> ${added.join(', ')}<br>` : ''}${removed.length ? html`<strong>Revoke:</strong> ${removed.join(', ')}` : ''}`;
  const ok = await confirmDialog({
    title: `Save permissions for ${r.name}?`,
    message: risky
      ? html`${summary}<br><br><strong class="text-danger">Warning:</strong> this is your own role. Revoking these may remove your access to this screen.`
      : html`${summary}<br><br>This affects ${fmtNumber(r.user_count ?? 0)} user${Number(r.user_count) === 1 ? '' : 's'} immediately.`,
    confirmText: 'Save permissions',
    danger: risky || removed.length > 0,
  });
  if (!ok) return;
  try {
    await withBusy(btn, () => api.put(`/roles/${r.id}/permissions`, { permissions: [...after].sort() }));
    original.set(r.id, new Set(after));
    r.permissions = [...after];
    refreshStatus();
    toast(`Permissions saved for ${r.name}.`);
    if (ownRole) {
      const me = await getMe({ force: true }).catch(() => null);
      if (me && !hasPermission(me, 'roles.read')) window.location.replace('/portal/');
      else if (me && !hasPermission(me, 'roles.manage')) window.location.reload();
    }
  } catch (err) {
    toastError(err);
  }
}

window.addEventListener('beforeunload', (e) => {
  if (roles.length && totalDirty() > 0) { e.preventDefault(); e.returnValue = ''; }
});

withStates(root, loadData, render, { skeleton: loadingState({ rows: 8 }) });
