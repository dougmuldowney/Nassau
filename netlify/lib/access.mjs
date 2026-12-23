import { createHash, timingSafeEqual } from "node:crypto";

// Set NASSAU_CODE in the Netlify environment and anything that changes the
// shared list, or spends money on a scan, needs that code. Leave it unset and
// the endpoints are open. Reading the course list never needs it.
//
// The phone sends the code once and gets a cookie back. A cookie set by the
// server outlives the seven days after which iOS Safari clears what a page
// stored for itself, so nobody has to retype the code every round.
const COOKIE = "nassau_code";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
}

// Wraps a handler. `isOpen(req)` says which requests need no code.
export function withGroupCode(handler, isOpen = () => false) {
  return async (req) => {
    const code = (process.env.NASSAU_CODE || "").trim();
    if (!code || isOpen(req)) return handler(req);

    const want = hash(code);
    const cookie = (req.headers.get("cookie") || "")
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(COOKIE + "="));
    if (cookie && same(cookie.slice(COOKIE.length + 1), want)) return handler(req);

    const sent = req.headers.get("x-nassau-code");
    if (sent && same(hash(decode(sent).trim()), want)) {
      const res = await handler(req);
      res.headers.append(
        "Set-Cookie",
        `${COOKIE}=${want}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict`
      );
      return res;
    }
    return Response.json(
      { error: sent ? "That group code is not right." : "This needs the group code." },
      { status: 401 }
    );
  };
}
