import { bootPage } from '../../core/shell.js';
import { classesPage } from '../shared/classes.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'classes', permission: 'classes.read', title: 'Classes' });
classesPage({ user, content, area: 'teacher' });
