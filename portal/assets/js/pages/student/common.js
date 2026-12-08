// Student helpers: enrolled courses (for filters / doubt form) and their subjects.
import { api } from '../../core/api.js';
import { pick } from '../../core/ui.js';

let enrolledPromise = null;
export function enrolledBatches() {
  if (!enrolledPromise) enrolledPromise = api.get('/student/courses').then((d) => (Array.isArray(d) ? d : (d && d.items) || [])).catch((e) => { enrolledPromise = null; throw e; });
  return enrolledPromise;
}

/** Unique courses (id, title, subjects[]) from the student's enrolments. */
export async function enrolledCourses() {
  const batches = await enrolledBatches();
  const map = new Map();
  batches.forEach((b) => {
    const id = pick(b, 'course_id');
    if (!id) return;
    const key = String(id);
    const existing = map.get(key);
    const subjects = Array.isArray(b.subjects) ? b.subjects : (Array.isArray(b.course_subjects) ? b.course_subjects : []);
    if (existing) {
      subjects.forEach((s) => { if (!existing.subjects.some((x) => String(x.id) === String(s.id))) existing.subjects.push(s); });
    } else {
      map.set(key, { id, title: pick(b, 'course_title', 'title') || `Course #${id}`, slug: pick(b, 'course_slug'), subjects: [...subjects] });
    }
  });
  return [...map.values()];
}

/** Subjects for an enrolled course: from /student/courses, falling back to the public course API. */
export async function subjectsFor(course) {
  if (!course) return [];
  if (course.subjects && course.subjects.length) return course.subjects;
  if (course.slug) {
    try {
      const c = await api.get(`/public/courses/${encodeURIComponent(course.slug)}`);
      course.subjects = (c && c.subjects) || [];
      return course.subjects;
    } catch { /* ignore */ }
  }
  return [];
}
