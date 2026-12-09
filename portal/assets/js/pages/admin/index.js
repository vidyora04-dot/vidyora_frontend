// Admin dashboard: stat tiles, recent enquiries, upcoming classes.
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { hasPermission } from '../../core/auth.js';
import { firstName, html, setHtml, withStates, loadingState, icon, fmtNumber, fmtPercent } from '../../core/ui.js';
import { classList, enquiryList, statTile } from '../shared/render.js';
import { mountInsights } from '../shared/insights.js';

const { user, content } = await bootPage({ area: 'admin', page: 'dashboard', permission: 'dashboard.admin', title: 'Dashboard' });

const first = firstName(user.name);
setHtml(content, html`${pageHeader(`Hello, ${first}`, 'Here’s what’s happening at VIDYORA today.')}<div id="dash"></div>
  ${hasPermission(user, 'reports.read') ? html`<section id="insights" class="insights"></section>` : ''}`);
const root = content.querySelector('#dash');
const insightsEl = content.querySelector('#insights');
if (insightsEl) mountInsights(insightsEl, user); // §36 attendance trend, scores, submissions, active students, doubts

const can = (p) => hasPermission(user, p);
const LINKS = [
  { href: '/portal/admin/reports.html', perm: 'reports.read', icon: 'chart', title: 'Reports', text: 'Registrations, leads, attendance and test performance.' },
  { href: '/portal/admin/tests.html', perm: 'tests.read', icon: 'clipboard', title: 'Tests', text: 'Create MCQ tests and review results.' },
  { href: '/portal/admin/announcements.html', perm: 'notifications.broadcast', icon: 'megaphone', title: 'Announcements', text: 'Notify students, teachers or a batch.' },
  { href: '/portal/admin/enquiries.html?status=new', perm: 'enquiries.read', icon: 'inbox', title: 'New leads', text: 'Follow up and convert enquiries to students.' },
  { href: '/portal/admin/settings.html', perm: 'settings.manage', icon: 'settings', title: 'Site settings', text: 'Contact details and social links on the website.' },
];

withStates(root, async () => {
  const [d, rep] = await Promise.all([
    api.get('/dashboard/admin'),
    can('reports.read') ? api.get('/reports/overview', { days: 30 }).catch(() => null) : Promise.resolve(null),
  ]);
  return { ...(d || {}), _report: rep };
}, (d) => {
  const c = (d && d.counts) || {};
  const rep = d._report;
  const links = LINKS.filter((l) => can(l.perm));
  setHtml(root, html`
    <div class="stats">
      ${statTile({ label: 'Students', value: fmtNumber(c.students), icon: 'grad', href: can('users.read') ? '/portal/admin/users.html?tab=student' : '' })}
      ${statTile({ label: 'Teachers', value: fmtNumber(c.teachers), icon: 'users', tone: 'navy', href: can('users.read') ? '/portal/admin/users.html?tab=teacher' : '' })}
      ${statTile({ label: 'Active courses', value: fmtNumber(c.courses), icon: 'book', tone: 'navy', href: can('courses.read') ? '/portal/admin/courses.html' : '' })}
      ${statTile({ label: 'Batches', value: fmtNumber(c.batches), icon: 'layers', href: can('batches.read') ? '/portal/admin/batches.html' : '' })}
      ${statTile({ label: 'Upcoming classes', value: fmtNumber(c.upcoming_classes), icon: 'video', href: can('classes.read') ? '/portal/admin/classes.html' : '' })}
      ${statTile({ label: 'Open doubts', value: fmtNumber(c.open_doubts), icon: 'message', tone: 'warning' })}
      ${statTile({ label: 'New enquiries', value: fmtNumber(c.new_enquiries), icon: 'inbox', tone: 'danger', href: can('enquiries.read') ? '/portal/admin/enquiries.html?status=new' : '' })}
      ${rep ? html`${statTile({ label: 'Attendance (30 days)', value: fmtPercent(rep.attendance_rate, 1), icon: 'checkAll', tone: 'success', href: '/portal/admin/reports.html' })}
        ${statTile({ label: 'Avg test score (30 days)', value: fmtPercent(rep.average_test_percentage, 1), icon: 'award', tone: 'info', href: '/portal/admin/reports.html' })}` : ''}
    </div>
    ${links.length ? html`<section class="mb-4" aria-labelledby="ql-h" style="margin-bottom:24px">
      <h2 id="ql-h" class="date-group__title">Quick links</h2>
      <div class="link-tiles">${links.map((l) => html`<a class="link-tile" href="${l.href}"><span class="stat__icon" aria-hidden="true">${icon(l.icon, 20)}</span>
        <span><span class="link-tile__title">${l.title}</span><span class="link-tile__text">${l.text}</span></span></a>`)}</div>
    </section>` : ''}
    <div class="grid grid-2" style="align-items:start">
      <section class="card" aria-labelledby="up-h">
        <div class="card__header"><h2 id="up-h">Upcoming classes</h2>
          ${can('classes.read') ? html`<a class="btn btn--ghost btn--sm" href="/portal/admin/classes.html">View schedule ${icon('chevronRight', 14)}</a>` : ''}</div>
        <div class="card__body--flush">${classList(d.upcoming_classes || [])}</div>
      </section>
      <section class="card" aria-labelledby="enq-h">
        <div class="card__header"><h2 id="enq-h">Recent enquiries</h2>
          ${can('enquiries.read') ? html`<a class="btn btn--ghost btn--sm" href="/portal/admin/enquiries.html">All enquiries ${icon('chevronRight', 14)}</a>` : ''}</div>
        <div class="card__body--flush">${enquiryList(d.recent_enquiries || [])}</div>
      </section>
    </div>`);
}, { skeleton: loadingState({ tiles: 8, rows: 4 }) });
