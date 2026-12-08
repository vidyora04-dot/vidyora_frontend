import { bootPage } from '../../core/shell.js';
import { batchesPage } from '../shared/batches.js';

const { user, content } = await bootPage({ area: 'teacher', page: 'batches', permission: 'batches.read', title: 'My batches' });
batchesPage({ user, content, area: 'teacher' });
