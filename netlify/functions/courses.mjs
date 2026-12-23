import { getStore } from "@netlify/blobs";
import { STORE, validate, listCourses, saveCourse, hideCourse } from "../lib/course-store.mjs";
import { withGroupCode } from "../lib/access.mjs";

async function handler(req) {
  try {
    // Strong consistency costs a little latency and buys the thing that matters
    // here: scan a card, and it is in the list on the next screen rather than up
    // to a minute later.
    const store = getStore({ name: STORE, consistency: "strong" });

    if (req.method === "GET") {
      return Response.json({ courses: await listCourses(store) });
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      const err = validate(body && body.course);
      if (err) return Response.json({ error: err }, { status: 400 });
      return Response.json({ courses: await saveCourse(store, body.course) });
    }

    if (req.method === "DELETE") {
      const body = await req.json().catch(() => null);
      const key = body && typeof body.key === "string" ? body.key : "";
      if (!key) return Response.json({ error: "key is required." }, { status: 400 });
      return Response.json({ courses: await hideCourse(store, key) });
    }

    return Response.json({ error: "Use GET, POST or DELETE." }, { status: 405 });
  } catch (e) {
    return Response.json({ error: e.message || "Course store unavailable." }, { status: 500 });
  }
}

export default withGroupCode(handler, (req) => req.method === "GET");
