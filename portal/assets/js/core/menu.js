// Sidebar menu configuration. Each item declares the permission needed to open it;
// the shell hides items the current user lacks. Keys match the `page` passed to bootPage().

export const MENUS = {
  admin: [
    {
      title: 'Overview',
      items: [
        { key: 'dashboard', label: 'Dashboard', href: '/portal/admin/', icon: 'dashboard', permission: 'dashboard.admin' },
        { key: 'reports', label: 'Reports', href: '/portal/admin/reports', icon: 'chart', permission: 'reports.read' },
      ],
    },
    {
      title: 'Academics',
      items: [
        { key: 'courses', label: 'Courses', href: '/portal/admin/courses', icon: 'book', permission: 'courses.read' },
        { key: 'course-builder', label: 'Course builder', href: '/portal/admin/course-builder', icon: 'list', permission: 'courses.manage' }, // §39
        { key: 'course-progress', label: 'Course progress', href: '/portal/admin/course-progress', icon: 'trending', permission: 'batches.read' }, // §39
        { key: 'batches', label: 'Batches', href: '/portal/admin/batches', icon: 'layers', permission: 'batches.read' },
        { key: 'classes', label: 'Live classes', href: '/portal/admin/classes', icon: 'video', permission: 'classes.read' },
        { key: 'recordings', label: 'Recordings', href: '/portal/admin/recordings', icon: 'play', permission: 'recordings.read' },
        { key: 'materials', label: 'Materials', href: '/portal/admin/materials', icon: 'file', permission: 'materials.read' },
        { key: 'tests', label: 'Tests', href: '/portal/admin/tests', icon: 'clipboard', permission: 'tests.read' },
        { key: 'assignments', label: 'Assignments', href: '/portal/admin/assignments', icon: 'assignment', permission: 'assignments.read' },
        { key: 'assistant', label: 'AI study assistant', href: '/portal/ai', icon: 'sparkles', permission: 'ai.use' },
      ],
    },
    {
      title: 'People & leads',
      items: [
        { key: 'users', label: 'Users', href: '/portal/admin/users', icon: 'users', permission: 'users.read' },
        { key: 'enquiries', label: 'Enquiries', href: '/portal/admin/enquiries', icon: 'inbox', permission: 'enquiries.read' },
        { key: 'announcements', label: 'Announcements', href: '/portal/admin/announcements', icon: 'megaphone', permission: 'notifications.broadcast' },
      ],
    },
    {
      title: 'Administration',
      items: [
        { key: 'roles', label: 'Roles & permissions', href: '/portal/admin/roles', icon: 'shield', permission: 'roles.read' },
        { key: 'settings', label: 'Site settings', href: '/portal/admin/settings', icon: 'settings', permission: 'settings.manage' },
        { key: 'email', label: 'Email', href: '/portal/admin/email', icon: 'mail', permission: 'settings.manage' },
        { key: 'ai', label: 'AI assistant settings', href: '/portal/admin/ai', icon: 'sparkles', permission: 'ai.manage' },
        { key: 'youtube', label: 'YouTube channel', href: '/portal/admin/youtube', icon: 'video', permission: 'youtube.manage' },
        { key: 'integrations', label: 'Meeting integrations', href: '/portal/admin/integrations', icon: 'link', permission: 'settings.manage' }, // §38
        { key: 'audit', label: 'Audit log', href: '/portal/admin/audit', icon: 'activity', permission: 'audit.read' },
        { key: 'health', label: 'System health', href: '/portal/admin/system-health', icon: 'checkCircle', permission: 'settings.manage' }, // §36
      ],
    },
  ],
  teacher: [
    {
      title: 'Teaching',
      items: [
        { key: 'dashboard', label: 'Dashboard', href: '/portal/teacher/', icon: 'dashboard', permission: 'dashboard.teacher' },
        { key: 'batches', label: 'My batches', href: '/portal/teacher/batches', icon: 'layers', permission: 'batches.read' },
        { key: 'classes', label: 'Classes', href: '/portal/teacher/classes', icon: 'video', permission: 'classes.read' },
        { key: 'recordings', label: 'Recordings', href: '/portal/teacher/recordings', icon: 'play', permission: 'recordings.read' },
        { key: 'materials', label: 'Materials', href: '/portal/teacher/materials', icon: 'file', permission: 'materials.read' },
        { key: 'tests', label: 'Tests', href: '/portal/teacher/tests', icon: 'clipboard', permission: 'tests.read' },
        { key: 'assignments', label: 'Assignments', href: '/portal/teacher/assignments', icon: 'assignment', permission: 'assignments.read' },
        { key: 'course-builder', label: 'Course builder', href: '/portal/teacher/course-builder', icon: 'list', permission: 'curriculum.edit' }, // §39
        { key: 'course-progress', label: 'Course progress', href: '/portal/teacher/course-progress', icon: 'trending', permission: 'batches.read' }, // §39
        { key: 'doubts', label: 'Doubts', href: '/portal/teacher/doubts', icon: 'message', permission: 'doubts.answer' },
        { key: 'announcements', label: 'Announcements', href: '/portal/teacher/announcements', icon: 'megaphone', permission: 'notifications.broadcast' },
        { key: 'assistant', label: 'AI study assistant', href: '/portal/ai', icon: 'sparkles', permission: 'ai.use' },
      ],
    },
  ],
  student: [
    {
      title: 'Learning',
      items: [
        { key: 'dashboard', label: 'Dashboard', href: '/portal/student/', icon: 'dashboard', permission: 'student.self' },
        { key: 'courses', label: 'My courses', href: '/portal/student/courses', icon: 'grad', permission: 'student.self' },
        { key: 'timetable', label: 'Timetable', href: '/portal/student/timetable', icon: 'calendar', permission: 'student.self' },
        { key: 'materials', label: 'Study materials', href: '/portal/student/materials', icon: 'file', permission: 'student.self' },
        { key: 'recordings', label: 'Recorded classes', href: '/portal/student/recordings', icon: 'play', permission: 'student.self' },
        { key: 'tests', label: 'Tests', href: '/portal/student/tests', icon: 'clipboard', permission: 'tests.take' },
        { key: 'assignments', label: 'Assignments', href: '/portal/student/assignments', icon: 'assignment', permission: 'assignments.submit' },
        { key: 'doubts', label: 'Doubts', href: '/portal/student/doubts', icon: 'message', permission: 'student.self' },
        { key: 'assistant', label: 'AI study assistant', href: '/portal/ai', icon: 'sparkles', permission: 'ai.use' },
      ],
    },
    {
      title: 'My progress',
      items: [
        { key: 'progress', label: 'Progress', href: '/portal/student/progress', icon: 'trending', permission: 'student.self' },
        { key: 'attendance', label: 'Attendance', href: '/portal/student/attendance', icon: 'checkAll', permission: 'student.self' },
      ],
    },
  ],
  account: [
    {
      title: 'Account',
      items: [
        { key: 'notifications', label: 'Notifications', href: '/portal/notifications', icon: 'bell', permission: null },
        { key: 'profile', label: 'My profile', href: '/portal/profile', icon: 'user', permission: null },
      ],
    },
  ],
};
