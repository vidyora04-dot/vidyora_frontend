import { bootPage } from '../../core/shell.js';
import { courseBuilderPage } from '../shared/course-builder.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'course-builder', permission: ['curriculum.edit', 'courses.manage'], title: 'Course builder' });
courseBuilderPage({ user, content, area: 'teacher' });
