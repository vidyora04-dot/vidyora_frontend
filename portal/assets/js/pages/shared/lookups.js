// Cached lookups shared across management pages.
import { api, fetchAll } from '../../core/api.js';

const subjectCache = new Map();

/** Subjects for a course via GET /courses/:id (cached). Returns [] on failure. */
export async function subjectsForCourse(courseId) {
  if (!courseId) return [];
  const key = String(courseId);
  if (!subjectCache.has(key)) {
    subjectCache.set(key, api.get(`/courses/${courseId}`).then((c) => (c && c.subjects) || []).catch(() => {
      subjectCache.delete(key);
      return [];
    }));
  }
  return subjectCache.get(key);
}

let batchesPromise = null;
/** All batches visible to the user (teacher: own). */
export function allBatches() {
  if (!batchesPromise) batchesPromise = fetchAll('/batches').catch((e) => { batchesPromise = null; throw e; });
  return batchesPromise;
}

let coursesPromise = null;
export function allCourses() {
  if (!coursesPromise) coursesPromise = fetchAll('/courses').catch((e) => { coursesPromise = null; throw e; });
  return coursesPromise;
}

/** Courses reachable from the teacher's own batches (deduplicated). */
export async function coursesFromBatches() {
  const batches = await allBatches();
  const map = new Map();
  batches.forEach((b) => { if (b.course_id && !map.has(String(b.course_id))) map.set(String(b.course_id), { id: b.course_id, title: b.course_title || `Course #${b.course_id}` }); });
  return [...map.values()];
}

