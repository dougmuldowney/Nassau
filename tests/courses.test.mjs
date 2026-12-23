// Exercises the shared course store against Netlify's own local blob server.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import { validate, listCourses, saveCourse, hideCourse, archiveScan, CATALOG } from "../netlify/lib/course-store.mjs";
import { withGroupCode } from "../netlify/lib/access.mjs";

const up = Array.from({ length: 18 }, (_, i) => i + 1);
const down = up.slice().reverse();
const course = (name, more = {}) => ({ name, si: up, par: Array(18).fill(4), ladiesSi: null, ...more });

let server, dir, address, store, n = 0;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "nassau-"));
  server = new BlobsServer({ directory: dir, token: "t" });
  address = `http://localhost:${(await server.start()).port}`;
});
after(async () => {
  await server.stop();
  await rm(dir, { recursive: true });
});
beforeEach(() => {
  store = getStore({ name: `s${n++}`, siteID: "x", token: "t", edgeURL: address, uncachedEdgeURL: address, consistency: "strong" });
});
const names = async () => (await listCourses(store)).map((c) => c.name).sort();
const keys = async (prefix) => (await store.list({ prefix })).blobs.map((b) => b.key);

test("an empty store lists nothing and accepts the first course", async () => {
  assert.deepEqual(await names(), []);
  await saveCourse(store, course("Sahalee"));
  assert.deepEqual(await names(), ["Sahalee"]);
});

test("the catalog written by the previous version still works", async () => {
  await store.setJSON(CATALOG, { courses: [{ ...course("Old"), updatedAt: 5 }] });
  await saveCourse(store, course("New"));
  assert.deepEqual(await names(), ["New", "Old"]);
});

test("every version is kept, and resending one is not a new version", async () => {
  await saveCourse(store, course("Sahalee", { savedAt: 1000 }));
  await saveCourse(store, course("Sahalee", { savedAt: 1000 }));
  await saveCourse(store, course("sahalee ", { si: down, savedAt: 2000 }));
  assert.equal((await keys("history/")).length, 2);
  assert.deepEqual((await listCourses(store))[0].si, down);
});

test("an old edit arriving late does not undo a newer one", async () => {
  await saveCourse(store, course("Sahalee", { si: down, savedAt: 2000 }));
  await saveCourse(store, course("Sahalee", { savedAt: 1000 }));
  assert.deepEqual((await listCourses(store))[0].si, down);
  assert.equal((await keys("history/")).length, 2);
});

test("a deleted course is hidden, kept, and can come back", async () => {
  await saveCourse(store, course("Sahalee", { savedAt: 1000 }));
  await hideCourse(store, "sahalee");
  assert.deepEqual(await names(), []);
  assert.equal((await store.get(CATALOG, { type: "json" })).courses.length, 1);
  await saveCourse(store, course("Sahalee", { savedAt: 1000 }));
  assert.deepEqual(await names(), [], "a late retry does not undo the delete");
  await saveCourse(store, course("Sahalee"));
  assert.deepEqual(await names(), ["Sahalee"]);
});

test("names that differ only in punctuation are one course, and neither copy is lost", async () => {
  await store.setJSON(CATALOG, { courses: [
    { ...course("Pronghorn Club - Nicklaus Course"), updatedAt: 5 },
    { ...course("Pronghorn Club \u2013 Nicklaus  Course", { si: down }), updatedAt: 9 }
  ] });
  assert.equal((await names()).length, 1);
  assert.deepEqual((await listCourses(store))[0].si, down, "newest wins");
  await saveCourse(store, course("Other"));
  assert.equal((await store.get(CATALOG, { type: "json" })).courses.length, 2);
  const kept = await Promise.all((await keys("history/pronghorn")).map((k) => store.get(k, { type: "json" })));
  assert.deepEqual(kept.map((c) => c.si), [up]);
});

test("a rename replaces the old name, unless the old one was edited since", async () => {
  await saveCourse(store, course("Prong", { savedAt: 1000 }));
  await saveCourse(store, course("Edited", { savedAt: 3000 }));
  await saveCourse(store, course("Pronghorn", { savedAt: 2000, replaces: ["prong", "edited", "pronghorn"] }));
  assert.deepEqual(await names(), ["Edited", "Pronghorn"]);
});

test("a save that loses the race is redone on top of the winner", async () => {
  await saveCourse(store, course("First"));
  let raced = false;
  const racing = new Proxy(store, {
    get(target, prop) {
      if (prop !== "setJSON") return target[prop].bind(target);
      return async (key, ...rest) => {
        if (key === CATALOG && !raced) {
          raced = true;
          await saveCourse(store, course("Winner"));
        }
        return target.setJSON(key, ...rest);
      };
    }
  });
  await saveCourse(racing, course("Loser"));
  assert.deepEqual(await names(), ["First", "Loser", "Winner"]);
});

test("a failed read is an error, never an empty list", async () => {
  await assert.rejects(listCourses({ getWithMetadata: async () => { throw new Error("down"); } }), /down/);
});

test("scans are archived", async () => {
  await archiveScan(store, { courseName: "X" });
  assert.equal((await keys("scans/")).length, 1);
});

test("bad courses are refused", () => {
  assert.equal(validate(course("Ok")), null);
  assert.match(validate(course(" ")), /name/);
  assert.match(validate(course("X", { si: Array(18).fill(1) })), /Stroke index/);
  assert.match(validate(course("X", { par: [4] })), /Par/);
});

test("the group code guards writes, and is remembered by cookie", async () => {
  const guarded = withGroupCode(async () => Response.json({ ok: true }), (r) => r.method === "GET");
  const call = (method, headers = {}) => guarded(new Request("https://x.test/", { method, headers }));
  delete process.env.NASSAU_CODE;
  assert.equal((await call("POST")).status, 200);
  process.env.NASSAU_CODE = "dormie 18";
  assert.equal((await call("GET")).status, 200);
  assert.equal((await call("POST")).status, 401);
  assert.equal((await call("POST", { "x-nassau-code": "nope" })).status, 401);
  const ok = await call("POST", { "x-nassau-code": encodeURIComponent("dormie 18") });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get("set-cookie").split(";")[0];
  assert.equal((await call("POST", { cookie })).status, 200);
  assert.equal((await call("POST", { cookie: cookie.slice(0, -1) })).status, 401);
  delete process.env.NASSAU_CODE;
});
