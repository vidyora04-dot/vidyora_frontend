import { bootPage } from '../../core/shell.js';
import { announcementsPage } from '../shared/announcements.js';

const { user, content } = await bootPage({ area: 'admin', page: 'announcements', permission: 'notifications.broadcast', title: 'Announcements' });
announcementsPage({ user, content, area: 'admin' });
