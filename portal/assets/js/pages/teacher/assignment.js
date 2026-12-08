import { bootPage } from '../../core/shell.js';
import { assignmentDetailPage } from '../shared/assignment-detail.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'assignments', permission: 'assignments.read', title: 'Assignment' });
assignmentDetailPage({ user, content, area: 'teacher' });
