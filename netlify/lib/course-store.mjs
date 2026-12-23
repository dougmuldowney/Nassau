// The shared course library, kept apart from the HTTP function so it can be
// tested against a local blob server.
//
// Three kinds of blob live in the "nassau" store:
//
//   courses                     The catalog: every course, in one blob. This is
//                               what phones download, so it is a single read.
//   history/<course>/<time>-id  One blob per saved version. Written before the
//                               catalog and never changed or deleted, so a bad
//                               edit, or losing the catalog, is recoverable.
//   scans/<time>-id             The raw result of every scorecard scan, written
//                               by the scan function, reviewed or not.
//
// Deleting a course only marks it hidden in the catalog. Nothing here ever
// calls store.delete().
export const STORE = "nassau";
export const CATALOG = "courses";

const MAX_COURSES = 500;
const MAX_NAME = 80;

function isPermutation(arr) {
  if (!Array.isArray(arr) || arr.length !== 18) return false;
  const seen = new Set();
  for (const v of arr) {
    if (!Number.isInteger(v) || v < 1 || v > 18 || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

// Nothing from the request is trusted. A malformed course is rejected outright
// rather than stored and left to break someone's match later: a bad stroke
// index is invisible until it silently misallocates a shot on the course.
export function validate(course) {
  if (!course || typeof course !== "object") return "Course must be an object.";
  const name = typeof course.name === "string" ? course.name.trim() : "";
  if (!name) return "Course name is required.";
  if (name.length > MAX_NAME) return `Course name must be ${MAX_NAME} characters or fewer.`;
  if (!isPermutation(course.si)) return "Stroke index must be the numbers 1-18, each exactly once.";
  if (!Array.isArray(course.par) || course.par.length !== 18) return "Par must have 18 values.";
  if (!course.par.every((v) => Number.isInteger(v) && v >= 0 && v <= 8)) return "Par values are out of range.";
  if (course.ladiesSi != null && !isPermutation(course.ladiesSi))
    return "Ladies' stroke index must be the numbers 1-18, each exactly once.";
  return null;
}

// Must match courseKey() in index.html exactly. The tee is not part of it:
// stroke index is a property of the course, not of where you tee off, so
// keying on it would file one course as several.
export const keyOf = (c) => (c.name || "").trim().toLowerCase();

const visible = (list) => list.filter((c) => !c.hiddenAt);
const lastChange = (c) => Math.max(c.updatedAt || 0, c.hiddenAt || 0);
const sameCourse = (a, b) =>
  JSON.stringify([a.name, a.si, a.par, a.ladiesSi || null]) ===
  JSON.stringify([b.name, b.si, b.par, b.ladiesSi || null]);

const stamp = () =>
  new Date().toISOString().replace(/[:.]/g, "-") + "-" + crypto.randomUUID().slice(0, 8);

// getWithMetadata resolves to null when the key has never been written, which
// is an ordinary empty library. A failed read is a different thing and must
// throw: reporting it as an empty list would tell every phone to replace its
// offline copy with nothing.
async function readAll(store) {
  const entry = await store.getWithMetadata(CATALOG, { consistency: "strong", type: "json" });
  const data = entry ? entry.data : null;
  return {
    courses: data && Array.isArray(data.courses) ? data.courses : [],
    etag: entry ? entry.etag : null
  };
}

// Read-modify-write under the etag we read. On a conflict someone else wrote
// between our read and our write, so re-read and re-apply rather than overwrite
// their change. `apply` returns null when there is nothing to do.
async function mutate(store, apply) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { courses, etag } = await readAll(store);
    const next = apply(courses);
    if (next === null) return visible(courses);
    const opts = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
    const res = await store.setJSON(CATALOG, { courses: next }, opts);
    // `modified: false` means the precondition failed: someone beat us to it.
    if (!res || res.modified !== false) return visible(next);
  }
  throw new Error("Could not save: the shared list is being updated by someone else. Try again.");
}

export async function listCourses(store) {
  return visible((await readAll(store)).courses);
}

// Expects a course that has passed validate().
export async function saveCourse(store, course) {
  const now = Date.now();
  // A phone may be sending an edit it made hours ago with no signal, so order
  // edits by when they were made, not by when they arrived. Never in the future,
  // or one phone with a wrong clock could lock everyone else's edits out.
  const madeAt = Number.isFinite(course.savedAt) && course.savedAt > 0 ? course.savedAt : now;
  const entry = {
    name: course.name.trim(),
    si: course.si.slice(),
    par: course.par.slice(),
    ladiesSi: course.ladiesSi ? course.ladiesSi.slice() : null,
    updatedAt: Math.min(now, madeAt)
  };
  const key = keyOf(entry);

  const { courses } = await readAll(store);
  const known = courses.find((c) => keyOf(c) === key);
  if (!known && courses.length >= MAX_COURSES) throw new Error("The shared course list is full.");
  // Resending the same course is normal (a retry after a dropped reply) and is
  // not a new version.
  if (!known || !sameCourse(known, entry)) {
    await store.setJSON(`history/${encodeURIComponent(key).slice(0, 300)}/${stamp()}`, entry);
  }

  return mutate(store, (list) => {
    const at = list.findIndex((c) => keyOf(c) === key);
    if (at < 0) return list.concat([entry]);
    if (entry.updatedAt < lastChange(list[at])) return null;
    if (sameCourse(list[at], entry) && !list[at].hiddenAt) return null;
    const next = list.slice();
    next[at] = entry;
    return next;
  });
}

export async function hideCourse(store, key) {
  return mutate(store, (list) => {
    const at = list.findIndex((c) => keyOf(c) === key && !c.hiddenAt);
    if (at < 0) return null;
    const next = list.slice();
    next[at] = { ...list[at], hiddenAt: Date.now() };
    return next;
  });
}

export async function archiveScan(store, result) {
  await store.setJSON(`scans/${stamp()}`, { ...result, scannedAt: Date.now() });
}
