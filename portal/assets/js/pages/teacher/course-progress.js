import { bootPage } from '../../core/shell.js';
import { courseProgressPage } from '../shared/course-progress.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'course-progress', permission: 'batches.read', title: 'Course progress' });
courseProgressPage({ user, content, area: 'teacher' });
