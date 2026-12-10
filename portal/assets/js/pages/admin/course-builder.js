import { bootPage } from '../../core/shell.js';
import { courseBuilderPage } from '../shared/course-builder.js';

// §39: course managers see every course; holders of curriculum.edit only courses they teach (the API decides).
const { user, content } = await bootPage({ area: 'admin', page: 'course-builder', permission: ['courses.manage', 'curriculum.edit'], title: 'Course builder' });
courseBuilderPage({ user, content, area: 'admin' });
