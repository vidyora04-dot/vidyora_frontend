/** Entry point for every page of the VIDYORA website. */
import { initNav } from './nav.js';
import { initSettings } from './settings.js';
import { initForms } from './forms.js';
import { initCourses } from './courses.js';
import { initFreeSessions } from './free-sessions.js';
import { initTeachers } from './teachers.js';
import { initVideos } from './videos.js';

initNav();
initSettings();
initForms();
initCourses();
initFreeSessions();
initTeachers();
initVideos();

document.querySelectorAll('[data-year]').forEach((n) => { n.textContent = String(new Date().getFullYear()); });
