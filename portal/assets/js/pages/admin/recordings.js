import { bootPage } from '../../core/shell.js';
import { recordingsPage } from '../shared/recordings.js';

const { user, content } = await bootPage({ area: 'admin', page: 'recordings', permission: 'recordings.read', title: 'Recordings' });
recordingsPage({ user, content, area: 'admin' });
