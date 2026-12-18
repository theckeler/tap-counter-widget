// Tap counter API. D1 holds one row per tap.
//   POST /tap    {"taps":[{"at":<ms>,"day":<days since 1970, in the phone's time zone>}]}   open: the widget has no key
//   POST /undo   {"at":<ms>}                                                                   open
//   GET  /count  header "Authorization: Bearer <READ_KEY>"                                    needs the key you set
//                optional ?limit=100 (most recent taps to list, up to 1000) and ?days=30
// READ_KEY is a Worker secret that you set yourself. It is never in this code.

const DAY = 86400000;
const json = (data, status = 200) => new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json" } });
const dateOf = day => new Date(day * DAY).toISOString().slice(0, 10);

let ready;
const setup = env => (ready ??= env.DB.batch([
  env.DB.prepare("CREATE TABLE IF NOT EXISTS taps (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL UNIQUE, day INTEGER NOT NULL, received_at INTEGER NOT NULL)"),
  env.DB.prepare("CREATE INDEX IF NOT EXISTS taps_day ON taps (day)"),
]));

const same = (a, b) => { // compare without stopping at the first wrong letter
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
};

async function addTaps(request, env) {
  const body = await request.json().catch(() => null), now = Date.now();
  const taps = Array.isArray(body?.taps) ? body.taps.slice(0, 50) : [];
  const ok = taps.filter(t => Number.isFinite(t?.at) && Number.isInteger(t?.day) && Math.abs(t.at - now) < 7 * DAY && Math.abs(t.day * DAY - now) < 9 * DAY);
  if (!ok.length) return json({ error: "no valid taps" }, 400);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM taps WHERE received_at > ?").bind(now - 60000).first();
  if (recent.n >= 200) return json({ error: "slow down" }, 429); // an open address needs a brake
  await env.DB.batch(ok.map(t => env.DB.prepare("INSERT OR IGNORE INTO taps (at, day, received_at) VALUES (?, ?, ?)").bind(Math.round(t.at), t.day, now)));
  return json({ saved: ok.length });
}

async function undo(request, env) {
  const body = await request.json().catch(() => null);
  if (!Number.isFinite(body?.at)) return json({ error: "need at" }, 400);
  await env.DB.prepare("DELETE FROM taps WHERE at = ?").bind(Math.round(body.at)).run();
  return json({ removed: true });
}

async function count(request, env, url) {
  if (!env.READ_KEY) return json({ error: "READ_KEY is not set" }, 503);
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!same(given, env.READ_KEY)) return json({ error: "no" }, 401);
  const limit = Math.min(1000, Math.max(0, +url.searchParams.get("limit") || 100)), days = Math.min(365, Math.max(1, +url.searchParams.get("days") || 30));
  const [total, byDay, recent] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM taps").first(),
    env.DB.prepare("SELECT day, COUNT(*) AS n FROM taps GROUP BY day ORDER BY day DESC LIMIT ?").bind(days).all(),
    env.DB.prepare("SELECT at FROM taps ORDER BY at DESC LIMIT ?").bind(limit).all(),
  ]);
  return json({
    total: total.n,
    byDay: byDay.results.map(r => ({ date: dateOf(r.day), count: r.n })),
    recent: recent.results.map(r => ({ at: r.at, iso: new Date(r.at).toISOString() })),
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), { pathname: path } = url, m = request.method;
    await setup(env);
    if (path === "/tap" && m === "POST") return addTaps(request, env);
    if (path === "/undo" && m === "POST") return undo(request, env);
    if (path === "/count" && m === "GET") return count(request, env, url);
    return json({ error: "not found" }, 404);
  },
};
