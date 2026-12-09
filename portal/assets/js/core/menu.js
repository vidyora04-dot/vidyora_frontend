// Sidebar menu configuration. Each item declares the permission needed to open it;
// the shell hides items the current user lacks. Keys match the `page` passed to bootPage().

export const MENUS = {
  admin: [
    {
      title: 'Overview',
      items: [
        { key: 'dashboard', label: 'Dashboard', href: '/portal/admin/index.html', icon: 'dashboard', permission: 'dashboard.admin' },
        { key: 'reports', label: 'Reports', href: '/portal/admin/reports.html', icon: 'chart', permission: 'reports.read' },
      ],
    },
    {
      title: 'Academics',
      items: [
        { key: 'courses', label: 'Courses', href: '/portal/admin/courses.html', icon: 'book', permission: 'courses.read' },
        { key: 'batches', label: 'Batches', href: '/portal/admin/batches.html', icon: 'layers', permission: 'batches.read' },
        { key: 'classes', label: 'Live classes', href: '/portal/admin/classes.html', icon: 'video', permission: 'classes.read' },
        { key: 'recordings', label: 'Recordings', href: '/portal/admin/recordings.html', icon: 'play', permission: 'recordings.read' },
        { key: 'materials', label: 'Materials', href: '/portal/admin/materials.html', icon: 'file', permission: 'materials.read' },
        { key: 'tests', label: 'Tests', href: '/portal/admin/tests.html', icon: 'clipboard', permission: 'tests.read' },
        { key: 'assignments', label: 'Assignments', href: '/portal/admin/assignments.html', icon: 'assignment', permission: 'assignments.read' },
        { key: 'assistant', label: 'AI study assistant', href: '/portal/ai.html', icon: 'sparkles', permission: 'ai.use' },
      ],
    },
    {
      title: 'People & leads',
      items: [
        { key: 'users', label: 'Users', href: '/portal/admin/users.html', icon: 'users', permission: 'users.read' },
        { key: 'enquiries', label: 'Enquiries', href: '/portal/admin/enquiries.html', icon: 'inbox', permission: 'enquiries.read' },
        { key: 'announcements', label: 'Announcements', href: '/portal/admin/announcements.html', icon: 'megaphone', permission: 'notifications.broadcast' },
      ],
    },
    {
      title: 'Administration',
      items: [
        { key: 'roles', label: 'Roles & permissions', href: '/portal/admin/roles.html', icon: 'shield', permission: 'roles.read' },
        { key: 'settings', label: 'Site settings', href: '/portal/admin/settings.html', icon: 'settings', permission: 'settings.manage' },
        { key: 'email', label: 'Email', href: '/portal/admin/email.html', icon: 'mail', permission: 'settings.manage' },
        { key: 'ai', label: 'AI assistant settings', href: '/portal/admin/ai.html', icon: 'sparkles', permission: 'ai.manage' },
        { key: 'youtube', label: 'YouTube channel', href: '/portal/admin/youtube.html', icon: 'video', permission: 'youtube.manage' },
        { key: 'audit', label: 'Audit log', href: '/portal/admin/audit.html', icon: 'activity', permission: 'audit.read' },
        { key: 'health', label: 'System health', href: '/portal/admin/system-health.html', icon: 'checkCircle', permission: 'settings.manage' }, // §36
      ],
    },
  ],
  teacher: [
    {
      title: 'Teaching',
      items: [
        { key: 'dashboard', label: 'Dashboard', href: '/portal/teacher/index.html', icon: 'dashboard', permission: 'dashboard.teacher' },
        { key: 'batches', label: 'My batches', href: '/portal/teacher/batches.html', icon: 'layers', permission: 'batches.read' },
        { key: 'classes', label: 'Classes', href: '/portal/teacher/classes.html', icon: 'video', permission: 'classes.read' },
        { key: 'recordings', label: 'Recordings', href: '/portal/teacher/recordings.html', icon: 'play', permission: 'recordings.read' },
        { key: 'materials', label: 'Materials', href: '/portal/teacher/materials.html', icon: 'file', permission: 'materials.read' },
        { key: 'tests', label: 'Tests', href: '/portal/teacher/tests.html', icon: 'clipboard', permission: 'tests.read' },
        { key: 'assignments', label: 'Assignments', href: '/portal/teacher/assignments.html', icon: 'assignment', permission: 'assignments.read' },
        { key: 'doubts', label: 'Doubts', href: '/portal/teacher/doubts.html', icon: 'message', permission: 'doubts.answer' },
        { key: 'announcements', label: 'Announcements', href: '/portal/teacher/announcements.html', icon: 'megaphone', permission: 'notifications.broadcast' },
        { key: 'assistant', label: 'AI study assistant', href: '/portal/ai.html', icon: 'sparkles', permission: 'ai.use' },
      ],
    },
  ],
  student: [
    {
      title: 'Learning',
      items: [
        { key: 'dashboard', label: 'Dashboard', href: '/portal/student/index.html', icon: 'dashboard', permission: 'student.self' },
        { key: 'courses', label: 'My courses', href: '/portal/student/courses.html', icon: 'grad', permission: 'student.self' },
        { key: 'timetable', label: 'Timetable', href: '/portal/student/timetable.html', icon: 'calendar', permission: 'student.self' },
        { key: 'materials', label: 'Study materials', href: '/portal/student/materials.html', icon: 'file', permission: 'student.self' },
        { key: 'recordings', label: 'Recorded classes', href: '/portal/student/recordings.html', icon: 'play', permission: 'student.self' },
        { key: 'tests', label: 'Tests', href: '/portal/student/tests.html', icon: 'clipboard', permission: 'tests.take' },
        { key: 'assignments', label: 'Assignments', href: '/portal/student/assignments.html', icon: 'assignment', permission: 'assignments.submit' },
        { key: 'doubts', label: 'Doubts', href: '/portal/student/doubts.html', icon: 'message', permission: 'student.self' },
        { key: 'assistant', label: 'AI study assistant', href: '/portal/ai.html', icon: 'sparkles', permission: 'ai.use' },
      ],
    },
    {
      title: 'My progress',
      items: [
        { key: 'progress', label: 'Progress', href: '/portal/student/progress.html', icon: 'trending', permission: 'student.self' },
        { key: 'attendance', label: 'Attendance', href: '/portal/student/attendance.html', icon: 'checkAll', permission: 'student.self' },
      ],
    },
  ],
  account: [
    {
      title: 'Account',
      items: [
        { key: 'notifications', label: 'Notifications', href: '/portal/notifications.html', icon: 'bell', permission: null },
        { key: 'profile', label: 'My profile', href: '/portal/profile.html', icon: 'user', permission: null },
      ],
    },
  ],
};
