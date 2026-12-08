import { bootPage } from '../../core/shell.js';
import { batchesPage } from '../shared/batches.js';

const { user, content } = await bootPage({ area: 'admin', page: 'batches', permission: 'batches.read', title: 'Batches' });
batchesPage({ user, content, area: 'admin' });
