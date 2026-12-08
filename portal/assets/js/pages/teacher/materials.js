import { bootPage } from '../../core/shell.js';
import { materialsPage } from '../shared/materials.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'materials', permission: 'materials.read', title: 'Materials' });
materialsPage({ user, content, area: 'teacher' });
