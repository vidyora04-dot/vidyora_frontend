// My progress: attendance, tests, per-subject averages and recent results (GET /student/progress).
import { bootPage, pageHeader } from '../../core/shell.js';
import { api } from '../../core/api.js';
import { html, setHtml, withStates, loadingState, icon } from '../../core/ui.js';
import { progressView } from '../shared/progress.js';

const { content } = await bootPage({ area: 'student', page: 'progress', permission: 'student.self', title: 'Progress' });
setHtml(content, html`${pageHeader('My progress', 'Your attendance and test performance across all your courses.',
  html`<a class="btn btn--secondary" href="/portal/student/tests.html">${icon('clipboard', 16)} Tests</a>`)}<div id="root"></div>`);
const root = content.querySelector('#root');
withStates(root, () => api.get('/student/progress'), (p) => setHtml(root, progressView(p, { links: true })),
  { skeleton: loadingState({ tiles: 4, rows: 4 }) });
