import { bootPage } from '../../core/shell.js';
import { testEditPage } from '../shared/test-edit.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'tests', permission: 'tests.read', title: 'Edit test' });
testEditPage({ user, content, area: 'teacher' });
