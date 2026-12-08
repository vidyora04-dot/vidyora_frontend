import { bootPage } from '../../core/shell.js';
import { testsPage } from '../shared/tests.js';

const { user, content } = await bootPage({ area: 'admin', page: 'tests', permission: 'tests.read', title: 'Tests' });
testsPage({ user, content, area: 'admin' });
