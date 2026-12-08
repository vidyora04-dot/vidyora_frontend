// App shell: guards the page, renders sidebar (filtered by permissions) + topbar, returns the content element.
import { requireAuth, hasPermission, homeArea, homeUrl, logout } from './auth.js';
import { MENUS } from './menu.js';
import { html, setHtml, icon, avatar, roleLabel, errorState } from './ui.js';
import { bellButton, wireBell } from './notifications.js';
import { initPwa } from './pwa.js';

/**
 * Boot a protected page.
 * opts: { area: 'admin'|'teacher'|'student'|'account', page: menu key, permission, title }
 * Resolves to { user, content } where `content` is the <main> content container.
 */
export async function bootPage({ area, page, permission, title } = {}) {
  const app = document.getElementById('app');
  let user;
  try {
    user = await requireAuth({ permission });
  } catch (err) {
    // Network / server error while checking the session.
    setHtml(app, html`<div class="status-page"><div class="card card--pad" style="max-width:440px">${errorState(err)}</div></div>`);
    app.querySelector('[data-retry]')?.addEventListener('click', () => window.location.reload());
    return new Promise(() => {});
  }

  const menuArea = area === 'account' ? (homeArea(user) || 'student') : area;
  const sections = [...(MENUS[menuArea] || []), ...MENUS.account]
    .map((s) => ({ ...s, items: s.items.filter((i) => hasPermission(user, i.permission)) }))
    .filter((s) => s.items.length);
  const isActive = (item) => (area === 'account' ? item.href === `/portal/${page}.html` : item.key === page && !item.href.startsWith('/portal/profile') && !item.href.startsWith('/portal/notifications'));

  document.title = `${title ? `${title} · ` : ''}VIDYORA Portal`;

  setHtml(app, html`
    <a class="skip-link" href="#main">Skip to content</a>
    <div class="app" id="app-shell">
      <aside class="sidebar" id="sidebar" aria-label="Main navigation">
        <a class="sidebar__brand" href="${homeUrl(user)}">
          <span class="brand-mark" aria-hidden="true">V</span>
          <span class="brand-text"><span class="brand-name">VIDYORA</span><span class="brand-tag">Learn. Grow. Achieve.</span></span>
        </a>
        <nav class="sidebar__nav">
          ${sections.map((s) => html`<div class="nav-section">
            <div class="nav-section__title" id="nav-${s.title.replace(/\W+/g, '-').toLowerCase()}">${s.title}</div>
            <ul class="nav-list" aria-labelledby="nav-${s.title.replace(/\W+/g, '-').toLowerCase()}">
              ${s.items.map((i) => html`<li><a class="nav-link" href="${i.href}" ${isActive(i) ? html`aria-current="page"` : ''}>${icon(i.icon, 18)}<span>${i.label}</span></a></li>`)}
            </ul></div>`)}
        </nav>
        <div class="sidebar__footer">Small live classes · max 6 per batch</div>
      </aside>
      <div class="sidebar-backdrop" data-nav-close></div>
      <div class="main">
        <header class="topbar">
          <button type="button" class="btn btn--ghost btn--icon topbar__toggle" aria-controls="sidebar" aria-expanded="false" aria-label="Open menu" data-nav-toggle>${icon('menu', 20)}</button>
          <p class="topbar__title truncate">${title || ''}</p>
          <span class="topbar__spacer"></span>
          ${bellButton()}
          <div class="user-menu">
            <button type="button" class="user-menu__btn" aria-haspopup="true" aria-expanded="false" aria-controls="user-menu-panel" data-user-toggle>
              ${avatar(user, { className: 'topbar__avatar' })}
              <span class="user-menu__meta"><span class="user-menu__name truncate">${user.name}</span><span class="user-menu__role">${user.role_name || roleLabel(user.role)}</span></span>
              ${icon('chevronDown', 16)}
            </button>
            <div class="user-menu__panel" id="user-menu-panel" hidden>
              <div class="user-menu__head"><div class="list__title truncate">${user.name}</div><div class="text-sm text-muted truncate">${user.email}</div></div>
              <a class="user-menu__item" href="/portal/profile.html">${icon('user', 16)} My profile</a>
              <a class="user-menu__item" href="/portal/notifications.html">${icon('bell', 16)} Notifications</a>
              <button type="button" class="user-menu__item" data-install hidden>${icon('smartphone', 16)} Install app</button>
              <button type="button" class="user-menu__item user-menu__item--danger" data-logout>${icon('logout', 16)} Sign out</button>
            </div>
          </div>
        </header>
        <main class="content" id="main" tabindex="-1"></main>
      </div>
    </div>`);

  wireShell(app);
  return { user, content: app.querySelector('#main') };
}

function wireShell(app) {
  const shell = app.querySelector('#app-shell');
  const navToggle = app.querySelector('[data-nav-toggle]');
  const setNav = (open) => {
    shell.classList.toggle('is-nav-open', open);
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (open) app.querySelector('.sidebar .nav-link')?.focus();
  };
  navToggle.addEventListener('click', () => setNav(!shell.classList.contains('is-nav-open')));
  app.querySelector('[data-nav-close]').addEventListener('click', () => setNav(false));

  const userBtn = app.querySelector('[data-user-toggle]');
  const panel = app.querySelector('#user-menu-panel');
  const setMenu = (open) => { panel.hidden = !open; userBtn.setAttribute('aria-expanded', String(open)); };
  userBtn.addEventListener('click', () => setMenu(panel.hidden));
  document.addEventListener('click', (e) => { if (!panel.hidden && !e.target.closest('.user-menu')) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.body.classList.contains('has-modal')) return;
    if (!panel.hidden) { setMenu(false); userBtn.focus(); }
    if (shell.classList.contains('is-nav-open')) { setNav(false); navToggle.focus(); }
  });
  app.querySelector('[data-logout]').addEventListener('click', () => logout());
  wireBell(app);
  initPwa({ installButton: app.querySelector('[data-install]'), onInstallClick: () => setMenu(false) });
}

/** Standard page header. actions: html */
export function pageHeader(title, subtitle = '', actions = '') {
  return html`<div class="page-header"><div><h1>${title}</h1>${subtitle ? html`<p class="page-header__sub">${subtitle}</p>` : ''}</div>
    ${actions ? html`<div class="page-header__actions">${actions}</div>` : ''}</div>`;
}
