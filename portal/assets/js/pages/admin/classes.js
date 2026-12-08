import { bootPage } from '../../core/shell.js';
import { classesPage } from '../shared/classes.js';

const { user, content } = await bootPage({ area: 'admin', page: 'classes', permission: 'classes.read', title: 'Live classes' });
classesPage({ user, content, area: 'admin' });
