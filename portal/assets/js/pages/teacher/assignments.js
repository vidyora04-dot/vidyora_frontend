import { bootPage } from '../../core/shell.js';
import { assignmentsPage } from '../shared/assignments.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'assignments', permission: 'assignments.read', title: 'Assignments' });
assignmentsPage({ user, content, area: 'teacher' });
